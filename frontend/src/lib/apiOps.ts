// Operational endpoints (dashboard, vision, faces, research, system actions, OS control).
// Kept separate from lib/api.ts. Every function works in USE_MOCKS mode with sample data.
import { API_BASE, ApiError, apiFetch, USE_MOCKS } from './api';
import { DESKTOP_SCREENSHOT } from './mockStore';

const delay = (ms = 160) => new Promise((r) => setTimeout(r, ms));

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
  if (/^(data:|blob:)/i.test(path) || USE_MOCKS) return path;
  const isAbsolute = /^https?:/i.test(path);
  if (isAbsolute && !(API_BASE && path.startsWith(API_BASE))) return path;
  const res = await apiFetch(isAbsolute ? path.slice(API_BASE.length) : path);
  if (!res.ok) throw new ApiError(`Asset unavailable (${res.status})`, res.status);
  return URL.createObjectURL(await res.blob());
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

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
  if (USE_MOCKS) {
    await delay();
    return { interactions: 148, notes: 23, plugins: 6, people: 12 };
  }
  const r = await json<Partial<DashboardStats>>('/api/dashboard/stats');
  return {
    interactions: r.interactions ?? 0,
    notes: r.notes ?? 0,
    plugins: r.plugins ?? 0,
    people: r.people ?? 0,
  };
}

export async function getDashboardHistory(limit = 8): Promise<DashboardHistoryItem[]> {
  if (USE_MOCKS) {
    await delay();
    return [
      {
        id: 1,
        user_input: 'Summarise my unread email',
        response: 'You have 4 unread messages, 2 from the Helios team.',
        timestamp: ago(12 * 60_000),
        intent_type: 'email',
      },
      {
        id: 2,
        user_input: 'Remind me to call Marcus at 4pm',
        response: 'Reminder set for 4:00 PM.',
        timestamp: ago(95 * 60_000),
        intent_type: 'reminder',
      },
      {
        id: 3,
        user_input: 'What is the weather in Berlin?',
        response: 'Berlin: 11C, light rain.',
        timestamp: ago(6 * 3_600_000),
        tool_used: 'weather',
      },
    ].slice(0, limit);
  }
  const r = await json<{ history?: DashboardHistoryItem[] }>(
    `/api/dashboard/history?limit=${limit}`,
  );
  return r.history ?? [];
}

export async function runQuickCommand(
  command: string,
): Promise<{ response: string; intent?: string | null }> {
  if (USE_MOCKS) {
    await delay(500);
    return {
      response: `Done. (mock) I handled: "${command}".`,
      intent: 'chat',
    };
  }
  return post('/api/dashboard/quick-commands', { command });
}

export async function getSystemInfo(): Promise<SystemInfo> {
  if (USE_MOCKS) {
    await delay();
    return {
      system: 'Darwin',
      release: '25.1.0',
      machine: 'arm64',
      python: '3.12.4',
      hostname: 'jarvis-host',
      cpu_count: 10,
      cpu_percent: 18.4,
      memory_total: 34359738368,
      memory_available: 17179869184,
      disk_total: 994662584320,
      disk_free: 412316860416,
    };
  }
  const r = await json<{ info?: SystemInfo }>('/api/system/info');
  return r.info ?? {};
}

export async function getSystemApplications(): Promise<string[]> {
  if (USE_MOCKS) {
    await delay();
    return ['Calendar', 'Notes', 'Safari', 'Slack', 'Terminal', 'Visual Studio Code'];
  }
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
  if (USE_MOCKS) {
    await delay();
    return [
      {
        id: 'vh_1',
        timestamp: ago(40 * 60_000),
        image_url: null,
        results: {
          description: 'A modern conference room with a whiteboard and six chairs.',
          confidence: 0.93,
          objects: ['whiteboard', 'chairs', 'laptop'],
          model_used: 'gemini-flash',
        },
      },
      {
        id: 'vh_2',
        timestamp: ago(5 * 3_600_000),
        image_url: null,
        results: {
          description: 'Outdoor cafe terrace, two people seated at a table.',
          confidence: 0.88,
          objects: ['table', 'coffee cup', 'people'],
          model_used: 'gemini-flash',
        },
      },
    ].slice(0, limit);
  }
  const r = await json<{ history?: VisionHistoryEntry[] }>(`/api/vision/history?limit=${limit}`);
  return r.history ?? [];
}

export async function getVisionStats(): Promise<VisionStats> {
  if (USE_MOCKS) {
    await delay();
    return {
      total_analyses: 31,
      scene_analyses: 31,
      object_detections: 31,
      text_recognitions: 0,
      average_confidence: 0.9,
    };
  }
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
  if (USE_MOCKS) {
    await delay();
    return {
      total_people: 12,
      successful_matches: 47,
      failed_matches: 9,
      average_processing_time: 0.42,
    };
  }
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
  if (USE_MOCKS) {
    await delay(900);
    const res: GlassesPhotoResult = {
      id: 'glasses_' + Date.now(),
      timestamp: new Date().toISOString(),
      image_url: URL.createObjectURL(file),
      source: 'glasses',
      model_used: 'gemini-flash',
      processing_time: 1.2,
      results: {
        description: 'A busy street market with fruit stalls and several shoppers.',
        confidence: 0.91,
        objects: ['stall', 'fruit', 'person', 'awning'],
        scene_type: 'Outdoor market',
        colors: ['red', 'green', 'yellow'],
        mood: 'lively',
      },
    };
    return res;
  }
  const form = new FormData();
  form.append('image', file, filename);
  return json<GlassesPhotoResult>('/api/glasses/photo', {
    method: 'POST',
    body: form,
  });
}

export async function saveFaceDossier(name: string, dossier: unknown): Promise<void> {
  if (USE_MOCKS) {
    await delay(100);
    return;
  }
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
  if (USE_MOCKS) {
    await delay(1000);
    return {
      success: true,
      message: 'Imported 8 people.',
      statistics: {
        total_people: 20,
        successful_matches: 47,
        failed_matches: 9,
        average_processing_time: 0.42,
      },
    };
  }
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
  if (USE_MOCKS) {
    await delay(500);
    return { success: true, path: 'data/faces_export.json', count: 12 };
  }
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
  if (USE_MOCKS) {
    await delay(700);
    return {
      query: q,
      summary: `Mock summary for "${q}": several reputable sources agree on the main points below.`,
      results: [
        {
          title: `${q} - Overview`,
          url: 'https://example.com/overview',
          snippet: 'A concise overview of the topic with background and key facts.',
        },
        {
          title: `Latest news on ${q}`,
          url: 'https://example.com/news',
          snippet: 'Recent developments and commentary from industry observers.',
        },
      ].slice(0, limit),
    };
  }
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
  if (USE_MOCKS) {
    await delay(1000);
    return {
      name: input.name,
      summary: `${input.name} is a senior technology leader with a track record in applied AI.`,
      current_role: input.role || 'VP of Engineering',
      company: input.company || 'Helios Robotics',
      education: ['MSc Computer Science, ETH Zurich', 'BSc Mathematics, University of Edinburgh'],
      notable_work: [
        'Led the Atlas perception platform',
        'Open-source contributor to vision tooling',
      ],
      public_links: ['https://linkedin.com/in/example', 'https://github.com/example'],
      sources: ['https://example.com/profile', 'https://example.com/interview'],
    };
  }
  const r = await post<{ profile: PersonProfile }>('/api/research/person', input);
  return r.profile;
}

export async function researchCompany(name: string): Promise<CompanyProfile> {
  if (USE_MOCKS) {
    await delay(1000);
    return {
      name,
      summary: `${name} builds autonomous robotics systems for logistics and manufacturing.`,
      industry: 'Robotics',
      founded: '2016',
      headquarters: 'Munich, Germany',
      key_people: ['Elena Vance (CEO)', 'Marcus Chen (CTO)'],
      notable_products: ['Atlas Fleet', 'Helios Vision SDK'],
      sources: ['https://example.com/company'],
    };
  }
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

const mockPending: SystemAction[] = [
  {
    action_id: 'act_mock_1',
    action_type: 'open_application',
    target: 'Safari',
    parameters: { args: [] },
    timestamp: ago(3 * 60_000),
    status: 'pending',
  },
];
const mockHistory: SystemAction[] = [
  {
    action_id: 'act_mock_h1',
    action_type: 'control_files',
    target: '~/Documents/report.pdf',
    parameters: { op: 'read' },
    timestamp: ago(2 * 3_600_000),
    status: 'completed',
    result: { ok: true },
  },
  {
    action_id: 'act_mock_h2',
    action_type: 'send_message',
    target: 'slack:#general',
    timestamp: ago(26 * 3_600_000),
    status: 'cancelled',
  },
  {
    action_id: 'act_mock_h3',
    action_type: 'open_application',
    target: 'Terminal',
    timestamp: ago(50 * 3_600_000),
    status: 'failed',
    error: 'Application not found',
  },
];

export async function listPendingConfirmations(): Promise<SystemAction[]> {
  if (USE_MOCKS) {
    await delay(120);
    return mockPending.map((a) => ({ ...a }));
  }
  const r = await json<{ confirmations?: SystemAction[] }>('/api/system/pending-confirmations');
  return r.confirmations ?? [];
}

export async function confirmAction(actionId: string, confirmed: boolean): Promise<void> {
  if (USE_MOCKS) {
    await delay(200);
    const i = mockPending.findIndex((a) => a.action_id === actionId);
    if (i >= 0) {
      const [a] = mockPending.splice(i, 1);
      mockHistory.unshift({
        ...a,
        status: confirmed ? 'completed' : 'cancelled',
      });
    }
    return;
  }
  await post('/api/system/confirm-action', { action_id: actionId, confirmed });
}

function mockQueue(action_type: string, target: string, parameters: Record<string, unknown>) {
  const id = 'act_mock_' + Math.random().toString(36).slice(2, 8);
  mockPending.unshift({
    action_id: id,
    action_type,
    target,
    parameters,
    timestamp: new Date().toISOString(),
    status: 'pending',
  });
  return { success: true, action_id: id };
}

export async function requestOpenApplication(name: string, args: string[] = []) {
  if (USE_MOCKS) {
    await delay(200);
    return mockQueue('open_application', name, { args });
  }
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
  if (USE_MOCKS) {
    await delay(200);
    return mockQueue('control_files', input.path, {
      op: input.action,
      target_path: input.target_path,
    });
  }
  return post<{ success: boolean; action_id: string }>('/api/system/control-files', input);
}

export async function requestSendMessage(input: { platform: string; to: string; message: string }) {
  if (USE_MOCKS) {
    await delay(200);
    return mockQueue('send_message', `${input.platform}:${input.to}`, {
      message: input.message,
    });
  }
  return post<{ success: boolean; action_id: string }>('/api/system/send-message', input);
}

export async function listActionHistory(
  limit = 10,
  offset = 0,
): Promise<{ history: SystemAction[]; total: number }> {
  if (USE_MOCKS) {
    await delay(120);
    return {
      history: mockHistory.slice(offset, offset + limit),
      total: mockHistory.length,
    };
  }
  const r = await json<{ history?: SystemAction[]; total?: number }>(
    `/api/system/action-history?limit=${limit}&offset=${offset}`,
  );
  return { history: r.history ?? [], total: r.total ?? r.history?.length ?? 0 };
}

export async function deleteActionHistoryEntry(actionId: string): Promise<void> {
  if (USE_MOCKS) {
    await delay(150);
    const i = mockHistory.findIndex((a) => a.action_id === actionId);
    if (i >= 0) mockHistory.splice(i, 1);
    return;
  }
  const res = await apiFetch(`/api/system/action-history/${encodeURIComponent(actionId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new ApiError(await readError(res), res.status);
}

export async function bulkDeleteActionHistory(actionIds: string[]): Promise<number> {
  if (USE_MOCKS) {
    await delay(200);
    let n = 0;
    for (const id of actionIds) {
      const i = mockHistory.findIndex((a) => a.action_id === id);
      if (i >= 0) {
        mockHistory.splice(i, 1);
        n++;
      }
    }
    return n;
  }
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
  if (USE_MOCKS) {
    await delay(400);
    return { src: DESKTOP_SCREENSHOT, width: 1920, height: 1080 };
  }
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
  if (USE_MOCKS) {
    await delay(100);
    return { width: 1920, height: 1080 };
  }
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
  if (USE_MOCKS) {
    await delay(300);
    return `Mock: executed ${payload.action}.`;
  }
  const r = await post<{ result: string }>('/api/os/action', payload);
  return typeof r.result === 'string' ? r.result : JSON.stringify(r.result);
}

/** Permanently remove a finished computer-use task (plain DELETE only cancels). */
export async function purgeComputerUseTask(id: string): Promise<void> {
  if (USE_MOCKS) return; // caller handles mock removal via api.deleteComputerUseTask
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
  if (USE_MOCKS) return { configured: false, sms: false, whatsapp: false };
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

const EMPTY_INTEGRATION_SETTINGS: IntegrationSettings = {
  ha_url: '',
  ha_token_set: false,
  twilio_account_sid: '',
  twilio_sms_from: '',
  twilio_whatsapp_from: '',
  twilio_token_set: false,
};

export async function getIntegrationSettings(): Promise<IntegrationSettings> {
  if (USE_MOCKS) return EMPTY_INTEGRATION_SETTINGS;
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
  if (USE_MOCKS) return;
  await json('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}
