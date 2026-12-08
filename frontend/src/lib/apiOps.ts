// Operational endpoints (dashboard, vision, faces, research, system actions, OS control).
// Kept separate from lib/api.ts.
import { API_BASE, ApiError, apiFetch } from './api';

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const parsed = JSON.parse(text) as { error?: string; message?: string };
    return parsed.error || parsed.message || text || `Request failed (${res.status})`;
  } catch {
    return text || `Request failed (${res.status})`;
  }
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) throw new ApiError(await readError(res), res.status);
  return (await res.json()) as T;
}

function post<T>(path: string, body: unknown): Promise<T> {
  return json<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

/** Resolve a backend-relative asset path (e.g. /api/face/image?name=x) to a browser URL. */
export function resolveAssetUrl(path?: string | null): string {
  if (!path) return '';
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  if (path.startsWith('/')) return `${API_BASE}${path}`;
  return path;
}

/** Public endpoint (no auth header needed for <img>). */
export function faceImageUrl(name: string): string {
  return resolveAssetUrl(`/api/face/image?name=${encodeURIComponent(name)}`);
}

/** Fetch an authenticated asset (e.g. /api/captures/x.jpg) and return an object URL. */
export async function fetchAssetBlobUrl(path: string): Promise<string> {
  if (/^(data:|blob:)/i.test(path)) return path;
  const isAbsolute = /^https?:/i.test(path);
  if (isAbsolute && !(API_BASE && path.startsWith(API_BASE))) return path;
  const res = await apiFetch(isAbsolute ? path.slice(API_BASE.length) : path);
  if (!res.ok) throw new ApiError(`Asset unavailable (${res.status})`, res.status);
  return URL.createObjectURL(await res.blob());
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
export interface DashboardStats {
  interactions: number;
  notes: number;
  plugins: number;
  people: number;
}
export interface DashboardHistoryItem {
  id: string | number;
  user_input: string;
  response: string;
  timestamp: string;
  intent_type?: string | null;
  tool_used?: string | null;
}
export interface SystemInfo {
  system?: string;
  release?: string;
  machine?: string;
  processor?: string;
  python?: string;
  hostname?: string;
  cpu_count?: number | null;
  cpu_percent?: number;
  memory_total?: number | null;
  memory_available?: number | null;
  disk_total?: number | null;
  disk_free?: number | null;
}

export async function getDashboardStats(): Promise<DashboardStats> {
  const r = await json<Partial<DashboardStats>>('/api/dashboard/stats');
  return {
    interactions: r.interactions ?? 0,
    notes: r.notes ?? 0,
    plugins: r.plugins ?? 0,
    people: r.people ?? 0,
  };
}

export async function getDashboardHistory(limit = 8): Promise<DashboardHistoryItem[]> {
  const r = await json<{ history?: DashboardHistoryItem[] }>(
    `/api/dashboard/history?limit=${limit}`,
  );
  return r.history ?? [];
}

export async function runQuickCommand(
  command: string,
): Promise<{ response: string; intent?: string | null }> {
  return post('/api/dashboard/quick-commands', { command });
}

export async function getSystemInfo(): Promise<SystemInfo> {
  const r = await json<{ info?: SystemInfo }>('/api/system/info');
  return r.info ?? {};
}

export async function getSystemApplications(): Promise<string[]> {
  const r = await json<{ applications?: string[] }>('/api/system/applications');
  return r.applications ?? [];
}

export function formatBytes(n?: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

// ---------------------------------------------------------------------------
// Vision / faces
// ---------------------------------------------------------------------------
export interface VisionHistoryEntry {
  id: string;
  timestamp: string;
  image_url?: string | null;
  type?: string;
  results: {
    description?: string;
    scene_description?: string;
    confidence?: number;
    objects?: string[];
    model_used?: string;
  };
}
export interface VisionStats {
  total_analyses: number;
  scene_analyses: number;
  object_detections: number;
  text_recognitions: number;
  average_confidence: number;
}
export interface FaceStatistics {
  total_people: number;
  successful_matches: number;
  failed_matches: number;
  average_processing_time: number;
}
export interface GlassesPhotoResult {
  id?: string | null;
  timestamp?: string;
  image_url?: string;
  source?: string;
  model_used?: string;
  processing_time?: number;
  results: {
    description?: string;
    confidence?: number;
    objects?: string[];
    scene_type?: string;
    colors?: string[];
    mood?: string;
    model_used?: string;
  };
}

export async function getVisionHistory(limit = 12): Promise<VisionHistoryEntry[]> {
  const r = await json<{ history?: VisionHistoryEntry[] }>(`/api/vision/history?limit=${limit}`);
  return r.history ?? [];
}

export async function getVisionStats(): Promise<VisionStats> {
  const r = await json<{ stats?: VisionStats }>('/api/vision/stats');
  return (
    r.stats ?? {
      total_analyses: 0,
      scene_analyses: 0,
      object_detections: 0,
      text_recognitions: 0,
      average_confidence: 0,
    }
  );
}

export async function getFaceStatistics(): Promise<FaceStatistics> {
  const r = await json<{ statistics?: FaceStatistics }>('/api/face/statistics');
  return (
    r.statistics ?? {
      total_people: 0,
      successful_matches: 0,
      failed_matches: 0,
      average_processing_time: 0,
    }
  );
}

export async function uploadGlassesPhoto(file: Blob, filename = 'wearable.jpg') {
  const form = new FormData();
  form.append('image', file, filename);
  return json<GlassesPhotoResult>('/api/glasses/photo', {
    method: 'POST',
    body: form,
  });
}

export async function saveFaceDossier(name: string, dossier: unknown): Promise<void> {
  await post(`/api/face/person/${encodeURIComponent(name)}/dossier`, {
    dossier,
  });
}

// ---------------------------------------------------------------------------
// People: excel import / export
// ---------------------------------------------------------------------------
export interface ExcelImportResult {
  success: boolean;
  message?: string;
  statistics?: FaceStatistics;
}
export interface FaceExportResult {
  success?: boolean;
  path?: string;
  count?: number;
  message?: string;
}

export async function processFaceExcel(
  file: File,
  opts: { imagesFolder?: string; tolerance?: string } = {},
): Promise<ExcelImportResult> {
  const form = new FormData();
  form.append('excel_file', file, file.name);
  if (opts.imagesFolder?.trim()) form.append('images_folder', opts.imagesFolder.trim());
  if (opts.tolerance?.trim()) form.append('tolerance', opts.tolerance.trim());
  return json<ExcelImportResult>('/api/face/process-excel', {
    method: 'POST',
    body: form,
  });
}

export async function exportFaceMetadata(): Promise<FaceExportResult> {
  return json<FaceExportResult>('/api/face/export', {
    method: 'POST',
    body: '{}',
  });
}

// ---------------------------------------------------------------------------
// Research
// ---------------------------------------------------------------------------
export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}
export interface WebSearchResponse {
  query: string;
  results: WebSearchResult[];
  summary: string | null;
}
export interface PersonProfile {
  name: string;
  summary: string;
  current_role?: string;
  company?: string;
  education?: string[] | string;
  notable_work?: string[] | string;
  public_links?: string[] | Record<string, string>;
  sources?: string[];
}
export interface CompanyProfile {
  name: string;
  summary: string;
  industry?: string;
  founded?: string;
  headquarters?: string;
  key_people?: string[];
  notable_products?: string[];
  sources?: string[];
}

export async function webSearch(
  q: string,
  limit = 6,
  summarize = true,
): Promise<WebSearchResponse> {
  const params = new URLSearchParams({
    q,
    limit: String(limit),
    summarize: String(summarize),
  });
  const r = await json<Partial<WebSearchResponse>>(`/api/search/web?${params.toString()}`);
  return {
    query: r.query ?? q,
    results: r.results ?? [],
    summary: r.summary ?? null,
  };
}

export async function researchPerson(input: {
  name: string;
  company?: string;
  role?: string;
}): Promise<PersonProfile> {
  const r = await post<{ profile: PersonProfile }>('/api/research/person', input);
  return r.profile;
}

export async function researchCompany(name: string): Promise<CompanyProfile> {
  const r = await post<{ profile: CompanyProfile }>('/api/research/company', {
    name,
  });
  return r.profile;
}

// ---------------------------------------------------------------------------
// System action center
// ---------------------------------------------------------------------------
export interface SystemAction {
  action_id: string;
  action_type: string;
  target: string;
  parameters?: Record<string, unknown>;
  timestamp: string;
  status: string;
  result?: Record<string, unknown> | null;
  error?: string | null;
}

export async function listPendingConfirmations(): Promise<SystemAction[]> {
  const r = await json<{ confirmations?: SystemAction[] }>('/api/system/pending-confirmations');
  return r.confirmations ?? [];
}

export async function confirmAction(actionId: string, confirmed: boolean): Promise<void> {
  await post('/api/system/confirm-action', { action_id: actionId, confirmed });
}

export async function requestOpenApplication(name: string, args: string[] = []) {
  return post<{ success: boolean; action_id: string }>('/api/system/open-application', {
    name,
    args,
  });
}

export async function requestControlFiles(input: {
  action: string;
  path: string;
  target_path?: string;
}) {
  return post<{ success: boolean; action_id: string }>('/api/system/control-files', input);
}

export async function requestSendMessage(input: { platform: string; to: string; message: string }) {
  return post<{ success: boolean; action_id: string }>('/api/system/send-message', input);
}

export async function listActionHistory(
  limit = 10,
  offset = 0,
): Promise<{ history: SystemAction[]; total: number }> {
  const r = await json<{ history?: SystemAction[]; total?: number }>(
    `/api/system/action-history?limit=${limit}&offset=${offset}`,
  );
  return { history: r.history ?? [], total: r.total ?? r.history?.length ?? 0 };
}

export async function deleteActionHistoryEntry(actionId: string): Promise<void> {
  const res = await apiFetch(`/api/system/action-history/${encodeURIComponent(actionId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new ApiError(await readError(res), res.status);
}

export async function bulkDeleteActionHistory(actionIds: string[]): Promise<number> {
  const r = await post<{ deleted_count?: number }>('/api/system/action-history/bulk-delete', {
    action_ids: actionIds,
  });
  return r.deleted_count ?? actionIds.length;
}

// ---------------------------------------------------------------------------
// OS control
// ---------------------------------------------------------------------------
export interface OsScreenshot {
  src: string;
  width?: number;
  height?: number;
}

export async function getOsScreenshot(): Promise<OsScreenshot> {
  const r = await json<{ image: string; width?: number; height?: number }>('/api/os/screenshot');
  return {
    src: `data:image/png;base64,${r.image}`,
    width: r.width,
    height: r.height,
  };
}

export async function getOsScreenSize(): Promise<{
  width: number;
  height: number;
} | null> {
  try {
    const r = await json<{ width?: number; height?: number; error?: string }>(
      '/api/os/screen-size',
    );
    return r.width && r.height ? { width: r.width, height: r.height } : null;
  } catch {
    return null;
  }
}

export async function osAction(
  payload: { action: string } & Record<string, unknown>,
): Promise<string> {
  const r = await post<{ result: string }>('/api/os/action', payload);
  return typeof r.result === 'string' ? r.result : JSON.stringify(r.result);
}

/** Permanently remove a finished computer-use task (plain DELETE only cancels). */
export async function purgeComputerUseTask(id: string): Promise<void> {
  const res = await apiFetch(`/api/computer-use/${encodeURIComponent(id)}?purge=1`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new ApiError(await readError(res), res.status);
}

export interface TwilioStatus {
  configured: boolean;
  sms: boolean;
  whatsapp: boolean;
  account_sid_hint?: string;
}

export async function getTwilioStatus(): Promise<TwilioStatus> {
  const res = await apiFetch('/api/twilio/status');
  if (!res.ok) throw new ApiError('Unable to load Twilio status', res.status);
  return (await res.json()) as TwilioStatus;
}

// ---- Per-user integration credentials (Home Assistant, Twilio) ----------------

export interface IntegrationSettings {
  ha_url: string;
  ha_token_set: boolean;
  twilio_account_sid: string;
  twilio_sms_from: string;
  twilio_whatsapp_from: string;
  twilio_token_set: boolean;
}

export async function getIntegrationSettings(): Promise<IntegrationSettings> {
  const data = await json<{ settings?: Record<string, unknown> }>('/api/settings');
  const s = data.settings ?? {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    ha_url: str(s.ha_url),
    ha_token_set: Boolean(s.ha_token_set),
    twilio_account_sid: str(s.twilio_account_sid),
    twilio_sms_from: str(s.twilio_sms_from),
    twilio_whatsapp_from: str(s.twilio_whatsapp_from),
    twilio_token_set: Boolean(s.twilio_token_set),
  };
}

/** Save integration fields for the signed-in user. Empty secret fields are omitted so a stored one is kept. */
export async function saveIntegrationSettings(patch: Record<string, string>): Promise<void> {
  await json('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}
