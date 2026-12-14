import type {
  AddressContact,
  AgentTask,
  AuthConfig,
  AuthResponse,
  CalendarEvent,
  ComputerUseStep,
  ComputerUseTask,
  DiscoveriesResponse,
  DiscoveryPerson,
  DriveFile,
  FaceIdentifyResponse,
  FacePerson,
  GmailMessage,
  GoogleStatus,
  HealthResponse,
  HistoryInteraction,
  HomeAssistantDevice,
  HomeAssistantStatus,
  JarvisSettings,
  JarvisUser,
  JwtUserPayload,
  KnowledgeEntry,
  MemoryCategory,
  MemoryImportance,
  MemoryItem,
  NoteItem,
  PermissionItem,
  PermissionLedgerEntry,
  PluginItem,
  PriorityLevel,
  ReminderItem,
  ResearchDossier,
  ReverseSearchResponse,
  ScannerTokenResponse,
  ScheduledJob,
  SpotifyStatus,
  StreamEvent,
  TimerItem,
  VisionSceneAnalysis,
} from '../types';

export const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) || '').replace(
  /\/+$/,
  ''
);

export const STORAGE_KEYS = {
  ACCESS_TOKEN: 'jarvis_access_token',
  REFRESH_TOKEN: 'jarvis_refresh_token',
  USER: 'jarvis_user',
  WEARABLE_MODE: 'jarvis_wearable_mode',
  HIDE_VOICE_TRANSCRIPT: 'jarvis_hide_voice_transcript',
  SIDEBAR_COLLAPSED: 'jarvis-sidebar-collapsed',
  THEME: 'theme',
} as const;

let refreshPromise: Promise<string | null> | null = null;

export function decodeJwtPayload(token: string | null): JwtUserPayload | null {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = decodeURIComponent(escape(atob(padded)));
    return JSON.parse(json) as JwtUserPayload;
  } catch {
    return null;
  }
}

export function getJwtUserPayload(): JwtUserPayload | null {
  return decodeJwtPayload(localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN));
}

export function getStoredUser(): JarvisUser | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.USER);
    if (raw) {
      const parsed = JSON.parse(raw) as JarvisUser;
      const jwt = getJwtUserPayload();
      if (jwt) {
        return {
          ...parsed,
          display_name: parsed.display_name || jwt.display_name || parsed.username,
          role: parsed.role || jwt.role || 'Owner',
          onboarding_complete: parsed.onboarding_complete ?? jwt.onboarding_complete,
          onboarding_step: parsed.onboarding_step ?? jwt.onboarding_step,
          use_case: parsed.use_case ?? jwt.use_case,
        };
      }
      return parsed;
    }
    const jwt = getJwtUserPayload();
    if (jwt && jwt.username) {
      return {
        id: jwt.sub || 'usr_jwt',
        username: jwt.username,
        display_name: jwt.display_name || jwt.username,
        email: jwt.email,
        role: jwt.role || 'Owner',
        onboarding_complete: jwt.onboarding_complete,
        onboarding_step: jwt.onboarding_step,
        use_case: jwt.use_case,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function setAuthSession(data: Partial<AuthResponse> & { user?: JarvisUser }) {
  if (data.access_token) {
    localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN, data.access_token);
  }
  if (data.refresh_token) {
    localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, data.refresh_token);
  }
  if (data.user) {
    localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(data.user));
  }
}

export function clearAuthSession() {
  localStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);
  localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
  localStorage.removeItem(STORAGE_KEYS.USER);
}

async function performTokenRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const refreshToken = localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
    if (!refreshToken) return null;
    try {
      const res = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        access_token: string;
        refresh_token?: string;
        user?: JarvisUser;
      };
      localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN, data.access_token);
      if (data.user) localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(normalizeUser(data.user)));
      if (data.refresh_token) {
        localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, data.refresh_token);
      }
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const NO_SESSION_CLEAR_PATHS = [
  '/api/auth/login',
  '/api/auth/signup',
  '/api/auth/google',
  '/api/auth/refresh',
];

/** Turn a backend-relative asset path (e.g. /api/face/image?...) into an absolute URL. */
export function resolveAssetUrl(url?: string | null): string {
  if (!url) return '';
  if (/^(https?:|data:|blob:)/i.test(url)) return url;
  if (url.startsWith('//')) return url;
  if (url.startsWith('/')) return `${API_BASE}${url}`;
  return url;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v === null || v === undefined ? fallback : String(v);
}

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function pick<T>(data: unknown, ...keys: string[]): T[] {
  if (Array.isArray(data)) return data as T[];
  const r = rec(data);
  for (const k of keys) {
    if (Array.isArray(r[k])) return r[k] as T[];
  }
  return [];
}

function unwrap(data: unknown, key: string): Record<string, unknown> {
  const r = rec(data);
  return rec(r[key] && typeof r[key] === 'object' ? r[key] : r);
}

function normalizeAbsoluteDataUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  if (/^(data:|https?:|blob:|\/)/i.test(v)) return resolveAssetUrl(v);
  return `data:image/png;base64,${v}`;
}

function parseErrorBody(text: string, status: number): string {
  if (!text) return `Request failed (${status})`;
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    const msg = j.error ?? j.message ?? j.detail;
    if (typeof msg === 'string' && msg) return msg;
  } catch {
    // not JSON
  }
  return text.length > 300 ? `Request failed (${status})` : text;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN);
  const headers = new Headers(init.headers || {});
  const callerAuth = headers.has('Authorization');
  if (token && !callerAuth) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(`${API_BASE}${path}`, { ...init, headers });

  const skipSession = callerAuth || NO_SESSION_CLEAR_PATHS.some((p) => path.startsWith(p));
  if (res.status === 401 && !skipSession) {
    const newToken = await performTokenRefresh();
    if (newToken) {
      headers.set('Authorization', `Bearer ${newToken}`);
      res = await fetch(`${API_BASE}${path}`, { ...init, headers });
    } else {
      clearAuthSession();
      window.dispatchEvent(new CustomEvent('jarvis:unauthenticated'));
    }
  }

  // The token is valid but its user no longer exists server-side (account row
  // removed / database reset). Nothing can succeed with this session, so sign
  // out instead of letting every write fail with an unrelated error toast.
  if (res.status === 404 && !callerAuth && path.startsWith('/api/user/')) {
    const body = await res.clone().json().catch(() => null);
    if (body && body.error === 'user not found') {
      clearAuthSession();
      window.dispatchEvent(new CustomEvent('jarvis:unauthenticated'));
    }
  }

  return res;
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ApiError(parseErrorBody(text, res.status), res.status);
  }
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

async function ensureOk(res: Response, fallback: string): Promise<void> {
  if (res.ok) return;
  const text = await res.text().catch(() => '');
  const msg = parseErrorBody(text, res.status);
  throw new ApiError(msg.startsWith('Request failed') ? fallback : msg, res.status);
}

// ---- Normalisers (backend shape -> FE types) ----
const PRIORITY_MAP: Record<string, PriorityLevel> = {
  low: 'low',
  routine: 'medium',
  medium: 'medium',
  normal: 'medium',
  high: 'high',
  critical: 'critical',
  urgent: 'critical',
};

function normalizePriority(v: unknown, fallback: PriorityLevel = 'medium'): PriorityLevel {
  return PRIORITY_MAP[String(v ?? '').toLowerCase()] || fallback;
}

/** FE priority -> backend notes priority label. */
function notePriorityToBackend(p?: PriorityLevel): string | undefined {
  if (!p) return undefined;
  return p === 'low' || p === 'medium' ? 'Routine' : p === 'high' ? 'High' : 'Critical';
}

function normalizeTags(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((t) => String(t)).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return v.split(',').map((t) => t.trim()).filter(Boolean);
  return [];
}

function normalizeUser(raw: unknown): JarvisUser {
  const r = rec(raw);
  const u = rec(r.user && typeof r.user === 'object' ? r.user : r);
  const username = str(u.username, str(u.email, 'user'));
  return {
    ...(u as unknown as JarvisUser),
    id: str(u.id ?? u.sub, 'usr_unknown'),
    username,
    display_name: str(u.display_name) || username,
    email: u.email === undefined ? undefined : str(u.email),
    role: str(u.role, 'user'),
    onboarding_complete:
      u.onboarding_complete === undefined ? undefined : Boolean(u.onboarding_complete),
    onboarding_step: u.onboarding_step === undefined ? undefined : Number(u.onboarding_step) || 0,
    use_case: u.use_case === undefined || u.use_case === null ? undefined : str(u.use_case),
  };
}

function normalizeAuthResponse(raw: unknown): AuthResponse {
  const r = rec(raw);
  return {
    access_token: str(r.access_token),
    refresh_token: str(r.refresh_token),
    user: normalizeUser(r.user ?? r),
  };
}

function normalizeReminder(raw: unknown): ReminderItem {
  const r = rec(raw);
  const chime = str(r.chime, 'Default');
  return {
    id: str(r.id),
    title: str(r.title ?? r.text),
    target_time: str(r.target_time ?? r.due_at),
    priority: normalizePriority(r.priority),
    chime: (['Default', 'Siren', 'Pulse'].includes(chime) ? chime : 'Default') as ReminderItem['chime'],
    dismissed: r.dismissed !== undefined ? Boolean(r.dismissed) : Boolean(r.fired),
    created_at: str(r.created_at, new Date().toISOString()),
  };
}

function normalizeTimer(raw: unknown): TimerItem {
  const r = rec(raw);
  const due = Date.parse(str(r.due_at ?? r.target_time));
  const remaining =
    typeof r.remaining_seconds === 'number'
      ? r.remaining_seconds
      : Number.isNaN(due)
        ? 0
        : Math.max(0, Math.round((due - Date.now()) / 1000));
  const created = Date.parse(str(r.created_at));
  const total =
    typeof r.total_seconds === 'number'
      ? r.total_seconds
      : !Number.isNaN(due) && !Number.isNaN(created)
        ? Math.max(remaining, Math.round((due - created) / 1000))
        : remaining;
  const status = str(r.status);
  return {
    id: str(r.id),
    label: str(r.label ?? r.title ?? r.text, 'Timer'),
    remaining_seconds: remaining,
    total_seconds: total,
    status: (status === 'paused' || status === 'done' || status === 'running'
      ? status
      : remaining <= 0 || r.fired
        ? 'done'
        : 'running') as TimerItem['status'],
  };
}

function normalizeNote(raw: unknown): NoteItem {
  const r = rec(unwrap(raw, 'note'));
  const created = str(r.created_at, new Date().toISOString());
  return {
    id: str(r.id),
    title: str(r.title),
    content: str(r.content),
    priority: normalizePriority(r.priority, 'medium'),
    tags: normalizeTags(r.tags),
    completed: Boolean(r.completed),
    created_at: created,
    updated_at: str(r.updated_at, created),
  };
}

function normalizeContact(raw: unknown): AddressContact {
  const r = unwrap(raw, 'contact');
  return {
    id: str(r.id),
    name: str(r.name),
    phone_sms: str(r.phone_sms ?? r.phone),
    whatsapp: str(r.whatsapp),
    email: str(r.email),
    notes: str(r.notes),
    updated_at: r.updated_at ? str(r.updated_at) : undefined,
  };
}

function contactToBackend(c: Partial<AddressContact>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...c };
  if (c.phone_sms !== undefined) out.phone = c.phone_sms;
  return out;
}

function normalizeSchedule(raw: unknown): ScheduledJob {
  const r = unwrap(raw, 'job');
  const rawStatus = str(r.status ?? r.last_status, 'idle').toLowerCase();
  const status: ScheduledJob['status'] =
    rawStatus === 'running'
      ? 'running'
      : rawStatus === 'failed' || rawStatus === 'error'
        ? 'failed'
        : rawStatus === 'done' || rawStatus === 'ok' || rawStatus === 'success'
          ? 'done'
          : 'idle';
  return {
    id: str(r.id),
    name: str(r.name),
    goal: str(r.goal),
    schedule_expr: str(r.schedule_expr),
    enabled: r.enabled === undefined ? true : Boolean(r.enabled),
    status,
    last_run: (r.last_run ?? r.last_run_at ?? null) as string | null,
    next_run: (r.next_run ?? r.next_run_at ?? null) as string | null,
    last_result: str(r.last_result),
  };
}

function normalizeTask(raw: unknown): AgentTask {
  const r = rec(raw);
  const goal = str(r.goal);
  const status = str(r.status, 'pending');
  const steps = Array.isArray(r.steps) ? (r.steps as Record<string, unknown>[]) : [];
  const maxSteps = typeof r.max_steps === 'number' ? r.max_steps : undefined;
  let progress = typeof r.progress === 'number' ? r.progress : undefined;
  if (progress === undefined) {
    progress =
      status === 'done' || status === 'failed' || status === 'cancelled'
        ? 100
        : status === 'running'
          ? Math.min(90, 10 + Math.round((steps.length / (maxSteps || 10)) * 80))
          : 5;
  }
  return {
    id: str(r.id),
    label: str(r.label) || (goal.length > 48 ? goal.slice(0, 48).trim() + '…' : goal) || 'Task',
    goal,
    status: (['pending', 'running', 'done', 'failed', 'cancelled'].includes(status)
      ? status
      : 'pending') as AgentTask['status'],
    progress,
    max_steps: maxSteps,
    steps: steps.map((s, i) => ({
      step: typeof s.step === 'number' ? s.step : i + 1,
      tool: str(s.tool ?? s.action),
      args: rec(s.args ?? s.arguments),
      result: typeof s.result === 'string' ? s.result : s.result ? JSON.stringify(s.result) : '',
    })),
    final_answer: str(r.final_answer),
    error: r.error ? str(r.error) : undefined,
    created_at: str(r.created_at, new Date().toISOString()),
    updated_at: r.updated_at ? str(r.updated_at) : undefined,
  };
}

function normalizeDiscovery(raw: unknown): DiscoveryPerson {
  const r = unwrap(raw, 'discovery');
  const photo = str(r.image_url ?? r.photo_url);
  return {
    id: str(r.id),
    name: str(r.name),
    profession: str(r.profession ?? r.role),
    organization: str(r.organization),
    event_name: str(r.event_name),
    image_url: resolveAssetUrl(photo),
    photo_url: resolveAssetUrl(photo),
    scanned_at: str(r.scanned_at ?? r.created_at ?? r.last_scanned, new Date().toISOString()),
    notes: str(r.notes),
    confidence: typeof r.confidence === 'number' ? r.confidence : undefined,
  };
}

function normalizeFacePerson(raw: unknown): FacePerson {
  const r = rec(raw);
  const org = str(r.organization ?? rec(r.additional_data).organization);
  return {
    id: r.id === undefined || r.id === null ? undefined : str(r.id),
    name: str(r.name),
    role: str(r.role ?? r.profession),
    image_url: resolveAssetUrl(str(r.image_url ?? r.photo_url)),
    age: typeof r.age === 'number' ? r.age : undefined,
    additional_data: {
      ...(rec(r.additional_data) as FacePerson['additional_data']),
      ...(org ? { organization: org } : {}),
    },
  };
}

function normalizePlugin(raw: unknown): PluginItem {
  const r = rec(raw);
  return {
    name: str(r.name),
    version: str(r.version, '1.0.0'),
    author: str(r.author, 'Unknown'),
    description: str(r.description),
    keywords: normalizeTags(r.keywords),
    priority: typeof r.priority === 'number' ? r.priority : 50,
    enabled: r.enabled === undefined ? true : Boolean(r.enabled),
  };
}

function normalizeThreat(v: unknown): VisionSceneAnalysis['threat_level'] {
  const s = String(v ?? '').toLowerCase();
  if (s === 'high' || s === 'elevated') return 'elevated';
  if (s === 'medium' || s === 'moderate') return 'moderate';
  return 'low';
}

export const SETTINGS_DEFAULTS: JarvisSettings = {
  model: '',
  llm_model: '',
  language: 'auto',
  personality: 'Standard',
  speak_replies: false,
  tts_voice: '',
  wake_word_enabled: false,
  semantic_memory_enabled: true,
  accent: '#0a0a0a',
  browser_notifications: false,
  web_push_enabled: false,
} as JarvisSettings;

/** Backend settings -> FE settings (key mapping both ways handled here). */
function normalizeSettings(raw: unknown): JarvisSettings {
  const s = unwrap(raw, 'settings');
  const model = str(s.llm_model ?? s.model, SETTINGS_DEFAULTS.model);
  const personality = str(s.personality_mode ?? s.personality, SETTINGS_DEFAULTS.personality);
  const out: JarvisSettings = {
    ...SETTINGS_DEFAULTS,
    model,
    llm_model: model,
    language: str(s.preferred_language ?? s.language, SETTINGS_DEFAULTS.language),
    personality: (['Standard', 'Tactical', 'Formal', 'Concise'].includes(personality)
      ? personality
      : 'Standard') as JarvisSettings['personality'],
    speak_replies: Boolean(s.auto_speak_responses ?? s.speak_replies ?? SETTINGS_DEFAULTS.speak_replies),
    tts_voice: str(s.tts_voice, SETTINGS_DEFAULTS.tts_voice),
    wake_word_enabled: Boolean(s.wake_word_enabled ?? SETTINGS_DEFAULTS.wake_word_enabled),
    semantic_memory_enabled: Boolean(
      s.semantic_memory_enabled ?? SETTINGS_DEFAULTS.semantic_memory_enabled
    ),
    accent: str(s.accent, SETTINGS_DEFAULTS.accent),
    browser_notifications: Boolean(
      s.browser_notifications ?? SETTINGS_DEFAULTS.browser_notifications
    ),
    web_push_enabled: Boolean(s.web_push_enabled ?? false),
  };
  return out;
}

function settingsToBackend(patch: Partial<JarvisSettings>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    switch (k) {
      case 'language':
        out.preferred_language = v;
        out.language = v;
        break;
      case 'speak_replies':
        out.auto_speak_responses = v;
        out.speak_replies = v;
        break;
      case 'personality':
        out.personality_mode = v;
        out.personality = v;
        break;
      case 'model':
      case 'llm_model':
        out.llm_model = v;
        break;
      default:
        out[k] = v;
    }
  }
  return out;
}

function normalizeImportance(val: unknown): MemoryImportance {
  if (val === 'High' || val === 'Medium' || val === 'Low') return val;
  const n = Number(val);
  if (!Number.isNaN(n)) {
    if (n >= 8) return 'High';
    if (n >= 4) return 'Medium';
    return 'Low';
  }
  return 'Medium';
}

function normalizeMemory(raw: Record<string, unknown>): MemoryItem {
  const created =
    (raw.createdAt as string) || (raw.created_at as string) || new Date().toISOString();
  return {
    id: String(raw.id || 'mem_' + Math.random().toString(36).slice(2, 7)),
    title: String(raw.title || 'Untitled memory'),
    content: String(raw.content || ''),
    category: (raw.category as MemoryCategory) || 'Personal',
    importance: normalizeImportance(raw.importance),
    tags: Array.isArray(raw.tags) ? (raw.tags as string[]) : [],
    createdAt: created,
    created_at: created,
    score: typeof raw.score === 'number' ? raw.score : undefined,
  };
}

function stepToLegacyAction(s: ComputerUseStep) {
  const a = s.action;
  let detail = a.reason || a.action;
  if (a.action === 'click' || a.action === 'double_click') {
    detail = `${a.action === 'double_click' ? 'Double-clicked' : 'Clicked'} (${a.x ?? 0}, ${a.y ?? 0})${a.reason ? ` — ${a.reason}` : ''}`;
  } else if (a.action === 'type') {
    detail = `Typed "${a.text || ''}"`;
  } else if (a.action === 'key') {
    detail = `Pressed ${a.key || 'Enter'}`;
  } else if (a.action === 'hotkey') {
    detail = `Hotkey ${(a.keys || []).join('+')}`;
  } else if (a.action === 'scroll') {
    detail = `Scrolled ${a.direction || 'down'}${a.reason ? ` — ${a.reason}` : ''}`;
  } else if (a.action === 'screenshot') {
    detail = a.reason || 'Captured desktop screenshot';
  } else if (a.action === 'done') {
    detail = a.result || s.result || 'Goal completed cleanly';
  } else if (a.action === 'fail') {
    detail = a.reason || s.result || 'Execution halted';
  }
  return {
    step: s.step,
    type: a.action,
    detail,
    result: s.result || a.result,
    reason: a.reason,
    timestamp: s.timestamp || new Date().toISOString(),
  };
}

function normalizeComputerTask(input: ComputerUseTask): ComputerUseTask {
  const r0 = input as unknown as Record<string, unknown>;
  const rawSteps = Array.isArray(r0.steps) ? (r0.steps as Record<string, unknown>[]) : [];
  const status = str(r0.status, 'pending');
  const raw: ComputerUseTask = {
    ...input,
    id: str(r0.id ?? r0.task_id),
    goal: str(r0.goal),
    status: ([
      'pending',
      'running',
      'awaiting_confirmation',
      'done',
      'failed',
      'cancelled',
    ].includes(status)
      ? status
      : 'running') as ComputerUseTask['status'],
    created_at: str(r0.created_at, new Date().toISOString()),
    steps: rawSteps.map((s, i) => {
      const action = rec(s.action);
      return {
        step: typeof s.step === 'number' ? s.step : i + 1,
        action: (Object.keys(action).length > 0
          ? action
          : { action: str(s.type ?? s.action_type, 'screenshot') }) as unknown as ComputerUseStep['action'],
        result: s.result === undefined || s.result === null ? undefined : str(s.result),
        screenshot: normalizeAbsoluteDataUrl(s.screenshot),
        timestamp: s.timestamp === undefined ? undefined : str(s.timestamp),
      };
    }),
    screenshot_url: normalizeAbsoluteDataUrl(r0.screenshot_url ?? r0.screenshot),
    error: r0.error === undefined || r0.error === null ? null : str(r0.error),
    pending_confirmation: (r0.pending_confirmation ?? null) as ComputerUseTask['pending_confirmation'],
  };
  const steps = raw.steps || [];
  const actions =
    raw.actions && raw.actions.length > 0 ? raw.actions : steps.map((s) => stepToLegacyAction(s));
  const latestStepScreenshot = [...steps].reverse().find((s) => s.screenshot)?.screenshot;
  return {
    ...raw,
    steps,
    actions,
    step_count: raw.step_count ?? steps.length ?? actions.length,
    screenshot_url: raw.screenshot_url || latestStepScreenshot,
  };
}

// ---------------------------------------------------------------------------
// Unified API object (talks to the real backend via VITE_API_BASE)
// ---------------------------------------------------------------------------
export const api = {
  // ---- Auth & User Profile ----
  async getAuthConfig(): Promise<AuthConfig> {
    return apiJson<AuthConfig>('/api/auth/config');
  },

  async login(username: string, password: string): Promise<AuthResponse> {
    const res = normalizeAuthResponse(
      await apiJson<unknown>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      })
    );
    setAuthSession(res);
    return res;
  },

  async signup(username: string, email: string, password: string): Promise<AuthResponse> {
    const res = normalizeAuthResponse(
      await apiJson<unknown>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({ username, email, password }),
      })
    );
    setAuthSession(res);
    return res;
  },

  async loginWithGoogle(token: string): Promise<AuthResponse> {
    const res = normalizeAuthResponse(
      await apiJson<unknown>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ token }),
      })
    );
    setAuthSession(res);
    return res;
  },

  async getMe(): Promise<JarvisUser> {
    const user = normalizeUser(await apiJson<unknown>('/api/auth/me'));
    localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
    return user;
  },

  async updateUserProfile(patch: {
    display_name?: string;
    use_case?: string;
    onboarding_complete?: boolean;
    onboarding_step?: number;
  }): Promise<{ user: JarvisUser; access_token?: string; refresh_token?: string }> {
    const raw = await apiJson<Record<string, unknown>>('/api/user/profile', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    const res = {
      user: normalizeUser(raw.user ?? raw),
      access_token: raw.access_token as string | undefined,
      refresh_token: raw.refresh_token as string | undefined,
    };
    setAuthSession(res);
    return res;
  },

  async updateOnboardingStep(
    step: number,
    extra?: { first_name?: string; last_name?: string; use_case?: string }
  ): Promise<{ ok: boolean; onboarding_step: number; user?: JarvisUser }> {
    const raw = await apiJson<Record<string, unknown>>('/api/user/onboarding-step', {
      method: 'PATCH',
      body: JSON.stringify({ step, ...(extra || {}) }),
    });
    const user = raw.user ? normalizeUser(raw.user) : undefined;
    setAuthSession({
      access_token: raw.access_token as string | undefined,
      refresh_token: raw.refresh_token as string | undefined,
      user,
    });
    return { ok: raw.ok !== false, onboarding_step: Number(raw.onboarding_step ?? step), user };
  },

  async logout(): Promise<void> {
    const refresh_token = localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
    await apiFetch('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refresh_token }),
    }).catch(() => {});
    clearAuthSession();
  },

  // ---- Health ----
  async getHealth(): Promise<HealthResponse> {
    const raw = await apiJson<Record<string, unknown>>('/api/health');
    if (Array.isArray(raw.subsystems)) {
      const subs = (raw.subsystems as Record<string, unknown>[]).map((s) => ({
        name: str(s.name, 'Subsystem'),
        status: (['ok', 'degraded', 'down'].includes(str(s.status)) ? s.status : 'degraded') as
          | 'ok'
          | 'degraded'
          | 'down',
        detail: s.detail === undefined ? undefined : str(s.detail),
        latency_ms: typeof s.latency_ms === 'number' ? s.latency_ms : undefined,
      }));
      return {
        status: raw.status === 'ok' && !subs.some((s) => s.status !== 'ok') ? 'ok' : 'degraded',
        version: typeof raw.version === 'string' ? raw.version : undefined,
        uptime_seconds: typeof raw.uptime_seconds === 'number' ? raw.uptime_seconds : undefined,
        subsystems: subs,
      };
    }
    const subsystems = Object.entries(raw)
      .filter(([k]) => !['status', 'version', 'uptime_seconds', 'interactions'].includes(k))
      .map(([name, val]) => ({
        name,
        status: (val === true || val === 'ok' || val === 'healthy' ? 'ok' : 'degraded') as
          | 'ok'
          | 'degraded',
        detail: typeof val === 'string' ? val : val ? 'Operational' : 'Offline',
      }));
    return {
      status: raw.status === 'ok' ? 'ok' : 'degraded',
      version: typeof raw.version === 'string' ? raw.version : undefined,
      subsystems:
        subsystems.length > 0
          ? subsystems
          : [{ name: 'Core API', status: 'ok', detail: 'Connected' }],
    };
  },

  // ---- Chat History ----
  async getHistory(limit = 200): Promise<{ interactions: HistoryInteraction[] }> {
    return apiJson<{ interactions: HistoryInteraction[] }>(`/api/history?limit=${limit}`);
  },

  async deleteConversation(conversationId: string): Promise<{ ok: boolean; deleted: number }> {
    return apiJson<{ ok: boolean; deleted: number }>(
      `/api/history/${encodeURIComponent(conversationId)}`,
      { method: 'DELETE' }
    );
  },

  // ---- Chat Streaming ----
  async streamChat(
    params: {
      message: string;
      wearable_mode: boolean;
      conversation_id?: string;
      personality?: string;
      attachments?: { name: string; mime_type: string; data_url: string }[];
      signal?: AbortSignal;
    },
    onEvent: (event: StreamEvent) => void
  ): Promise<void> {

    const res = await apiFetch('/api/chat/stream', {
      method: 'POST',
      body: JSON.stringify({
        message: params.message,
        wearable_mode: params.wearable_mode,
        ...(params.conversation_id ? { conversation_id: params.conversation_id } : {}),
        ...(params.personality
          ? { personality: params.personality, personality_mode: params.personality }
          : {}),
        timezone: (() => {
          try {
            return Intl.DateTimeFormat().resolvedOptions().timeZone;
          } catch {
            return 'UTC';
          }
        })(),
        ...(params.attachments && params.attachments.length > 0
          ? { attachments: params.attachments }
          : {}),
      }),
      signal: params.signal,
    });

    if (!res.ok || !res.body) {
      const text = res.ok ? '' : await res.text().catch(() => '');
      const msg = parseErrorBody(text, res.status);
      throw new ApiError(
        msg.startsWith('Request failed') ? `Stream failed (${res.status})` : msg,
        res.status
      );
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as StreamEvent;
          onEvent(parsed);
        } catch {
          // Skip malformed SSE chunks
        }
      }
    }
  },

  async confirmTool(
    actionId: string,
    confirmed: boolean
  ): Promise<{ response: string; tool_used?: string }> {
    const res = await apiFetch('/api/chat/confirm-tool', {
      method: 'POST',
      body: JSON.stringify({ action_id: actionId, confirmed }),
    });
    if (res.status === 404) {
      throw new ApiError('This request already expired or was handled.', 404);
    }
    await ensureOk(res, `Confirmation failed (${res.status})`);
    const raw = (await res.json()) as Record<string, unknown>;
    return {
      response: str(raw.response ?? raw.message ?? raw.result),
      tool_used: raw.tool_used === undefined ? undefined : str(raw.tool_used),
    };
  },

  async synthesizeTts(text: string, voice?: string): Promise<Blob | null> {
    // "Browser Default" means: use the browser's own speech synthesis, not the server.
    if (voice && /^browser/i.test(voice)) return null;
    const res = await apiFetch('/api/tts', {
      method: 'POST',
      body: JSON.stringify({ text: text.slice(0, 300), voice: voice || undefined }),
    });
    if (!res.ok) return null;
    return res.blob();
  },

  // ---- Vision & Faces ----
  async identifyFace(
    imageFile: Blob | File,
    options?: { bearerToken?: string }
  ): Promise<FaceIdentifyResponse> {
    const form = new FormData();
    form.append('image', imageFile, 'frame.jpg');
    const headers: Record<string, string> = {};
    if (options?.bearerToken) {
      headers.Authorization = `Bearer ${options.bearerToken}`;
    }
    const res = await apiFetch('/api/face/identify', {
      method: 'POST',
      body: form,
      headers,
    });
    await ensureOk(res, 'Face identification failed');
    const raw = rec(await res.json());
    const matched = Boolean(raw.matched ?? raw.person);
    return {
      matched,
      person: matched && raw.person ? normalizeFacePerson(raw.person) : undefined,
      confidence: typeof raw.confidence === 'number' ? raw.confidence : undefined,
      saved_to_db: raw.saved_to_db === undefined ? undefined : Boolean(raw.saved_to_db),
    };
  },

  async analyzeScene(imageFile: Blob | File): Promise<VisionSceneAnalysis> {
    const form = new FormData();
    form.append('image', imageFile, 'scene.jpg');
    const res = await apiFetch('/api/vision/analyze', { method: 'POST', body: form });
    await ensureOk(res, 'Scene analysis failed');
    const raw = rec(await res.json());
    const results = rec(raw.results);
    const objects = (Array.isArray(raw.objects) ? raw.objects : Array.isArray(results.objects) ? results.objects : []) as unknown[];
    const colors = Array.isArray(results.colors) ? (results.colors as unknown[]).join(', ') : '';
    const sceneType = str(raw.scene_type ?? results.scene_type, 'Unknown scene');
    const mood = str(results.mood);
    return {
      description: str(
        raw.description ?? results.description ?? results.scene_description,
        'No description available.'
      ),
      scene_type: sceneType,
      environment: str(
        raw.environment,
        [sceneType, mood, colors].filter(Boolean).join(' · ') || 'Unspecified'
      ),
      threat_level: normalizeThreat(raw.threat_level ?? results.threat_level),
      objects: objects.map((o) => (typeof o === 'string' ? o : str(rec(o).name ?? rec(o).label))).filter(Boolean),
    };
  },

  async reverseImageSearch(imageFile: Blob | File): Promise<ReverseSearchResponse> {
    const form = new FormData();
    form.append('image', imageFile, 'query.jpg');
    const res = await apiFetch('/api/vision/reverse-search', { method: 'POST', body: form });
    await ensureOk(res, 'Reverse search failed');
    const raw = rec(await res.json());
    return {
      available: raw.available !== false,
      candidates: pick<Record<string, unknown>>(raw, 'candidates', 'results').map((c) => ({
        name: str(c.name),
        score: typeof c.score === 'number' ? c.score : Number(c.confidence) || 0,
        company: c.company === undefined ? undefined : str(c.company),
        role: c.role === undefined ? undefined : str(c.role),
        source: c.source === undefined ? undefined : str(c.source),
      })),
    };
  },

  async listEnrolledFaces(): Promise<{ people: FacePerson[] }> {
    const raw = await apiJson<unknown>('/api/face/list');
    return { people: pick<unknown>(raw, 'people').map(normalizeFacePerson) };
  },

  async enrollFace(name: string, organization: string, files: File[]): Promise<FacePerson> {
    const form = new FormData();
    form.append('name', name);
    form.append('organization', organization);
    files.forEach((f) => form.append('image', f));
    const res = await apiFetch('/api/face/add-person', { method: 'POST', body: form });
    await ensureOk(res, 'Failed to enroll person');
    const raw = rec(await res.json());
    const person = normalizeFacePerson(raw.person ?? raw);
    if (!person.name) person.name = name;
    if (!person.additional_data?.organization && organization) {
      person.additional_data = { ...(person.additional_data || {}), organization };
    }
    if (!person.role && organization) person.role = organization;
    return person;
  },

  async deleteEnrolledFace(name: string): Promise<void> {
    const res = await apiFetch(`/api/face/person/${encodeURIComponent(name)}`, { method: 'DELETE' });
    await ensureOk(res, 'Failed to remove person');
  },

  async reencodeAllFaces(): Promise<{ count: number }> {
    const raw = await apiJson<Record<string, unknown>>('/api/face/reencode-all', { method: 'POST' });
    return { count: Number(raw.count ?? raw.reencoded ?? 0) };
  },

  async createScannerToken(eventName: string, durationHours: number): Promise<ScannerTokenResponse> {
    const raw = await apiJson<Record<string, unknown>>('/api/scanner-token', {
      method: 'POST',
      body: JSON.stringify({ event_name: eventName, duration_hours: durationHours }),
    });
    const token = str(raw.token);
    let scanUrl = str(raw.scan_url);
    if (!scanUrl || scanUrl.startsWith('/')) {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      scanUrl = scanUrl || `/scan?token=${encodeURIComponent(token)}`;
      scanUrl = `${origin}${scanUrl}`;
    }
    if (!/[?&]event=/.test(scanUrl)) {
      scanUrl += `${scanUrl.includes('?') ? '&' : '?'}event=${encodeURIComponent(eventName)}`;
    }
    return { token, scan_url: scanUrl, expires_at: str(raw.expires_at) };
  },

  // ---- Discoveries (My Contacts) ----
  async listDiscoveries(): Promise<DiscoveriesResponse> {
    const raw = rec(await apiJson<unknown>('/api/discoveries'));
    const grouped: Record<string, DiscoveryPerson[]> = {};
    const rawGrouped = rec(raw.grouped);
    for (const [event, items] of Object.entries(rawGrouped)) {
      grouped[event] = (Array.isArray(items) ? items : []).map(normalizeDiscovery);
    }
    if (Object.keys(grouped).length === 0) {
      for (const d of pick<unknown>(raw, 'discoveries', 'items').map(normalizeDiscovery)) {
        (grouped[d.event_name] ||= []).push(d);
      }
    }
    const eventNames = Array.isArray(raw.events)
      ? (raw.events as unknown[]).map((e) => (typeof e === 'string' ? e : str(rec(e).event_name)))
      : [];
    const events = Array.from(new Set([...eventNames, ...Object.keys(grouped)].filter(Boolean)));
    const total =
      typeof raw.total === 'number'
        ? raw.total
        : Object.values(grouped).reduce((n, l) => n + l.length, 0);
    return { grouped, events, total };
  },

  async listDiscoveryEvents(): Promise<string[]> {
    const data = await apiJson<unknown>('/api/discoveries/events');
    return Array.from(
      new Set(
        pick<unknown>(data, 'events')
          .map((e) => (typeof e === 'string' ? e : str(rec(e).event_name)))
          .filter(Boolean)
      )
    );
  },

  async saveDiscovery(payload: {
    name: string;
    profession: string;
    organization?: string;
    event_name: string;
    image_url?: string;
    photo_url?: string;
    notes?: string;
  }): Promise<DiscoveryPerson> {
    const photoUrl = payload.photo_url || payload.image_url || '';
    const raw = await apiJson<unknown>('/api/discoveries', {
      method: 'POST',
      body: JSON.stringify({
        name: payload.name,
        profession: payload.profession,
        photo_url: photoUrl,
        event_name: payload.event_name,
        ...(payload.organization ? { organization: payload.organization } : {}),
        ...(payload.notes ? { notes: payload.notes } : {}),
      }),
    });
    const d = normalizeDiscovery(raw);
    return {
      ...d,
      name: d.name || payload.name,
      profession: d.profession || payload.profession,
      event_name: d.event_name || payload.event_name,
      image_url: d.image_url || photoUrl,
    };
  },

  async updateDiscoveryNotes(id: string, notes: string): Promise<DiscoveryPerson> {
    const raw = rec(
      await apiJson<unknown>(`/api/discoveries/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ notes }),
      })
    );
    const d = normalizeDiscovery(raw.discovery ?? raw);
    return { ...d, id: d.id || id, notes: raw.notes === undefined && !raw.discovery ? notes : d.notes };
  },

  async deleteDiscovery(id: string): Promise<void> {
    await ensureOk(await apiFetch(`/api/discoveries/${encodeURIComponent(id)}`, { method: 'DELETE' }), 'Failed to delete');
  },

  // ---- Contacts (Address Book) ----
  async listContacts(): Promise<AddressContact[]> {
    const data = await apiJson<unknown>('/api/contacts');
    return pick<unknown>(data, 'contacts').map(normalizeContact);
  },

  async createContact(contact: Omit<AddressContact, 'id'>): Promise<AddressContact> {
    return normalizeContact(
      await apiJson<unknown>('/api/contacts', {
        method: 'POST',
        body: JSON.stringify(contactToBackend(contact)),
      })
    );
  },

  async updateContact(id: string, contact: Partial<AddressContact>): Promise<AddressContact> {
    return normalizeContact(
      await apiJson<unknown>(`/api/contacts/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(contactToBackend(contact)),
      })
    );
  },

  async deleteContact(id: string): Promise<void> {
    await ensureOk(await apiFetch(`/api/contacts/${encodeURIComponent(id)}`, { method: 'DELETE' }), 'Failed to delete contact');
  },

  // ---- Research ----
  async compileResearch(payload: {
    subject: string;
    kind: 'person' | 'company' | 'topic';
    company?: string;
  }): Promise<ResearchDossier> {
    return apiJson<ResearchDossier>('/api/research', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- Agent Tasks ----
  async listTasks(): Promise<AgentTask[]> {
    const data = await apiJson<unknown>('/api/tasks');
    return pick<unknown>(data, 'tasks').map(normalizeTask);
  },

  async getTask(id: string): Promise<AgentTask> {
    return normalizeTask(await apiJson<unknown>(`/api/tasks/${encodeURIComponent(id)}`));
  },

  async createTask(goal: string): Promise<{ task_id: string; status: string }> {
    const raw = await apiJson<Record<string, unknown>>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ goal }),
    });
    return { task_id: str(raw.task_id ?? raw.id), status: str(raw.status, 'pending') };
  },

  async renameTask(id: string, label: string): Promise<void> {
    await apiFetch(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ label }),
    });
  },

  async deleteTask(id: string): Promise<void> {
    await ensureOk(await apiFetch(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }), 'Failed to delete task');
  },

  // ---- Schedules ----
  async listSchedules(): Promise<{ jobs: ScheduledJob[] }> {
    const data = await apiJson<unknown>('/api/schedules');
    return { jobs: pick<unknown>(data, 'jobs', 'schedules').map(normalizeSchedule) };
  },

  async createSchedule(payload: {
    name: string;
    goal: string;
    schedule_expr: string;
    enabled: boolean;
  }): Promise<ScheduledJob> {
    const job = normalizeSchedule(
      await apiJson<unknown>('/api/schedules', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    );
    return { ...job, name: job.name || payload.name, goal: job.goal || payload.goal };
  },

  async toggleSchedule(id: string, enabled: boolean): Promise<void> {
    await ensureOk(
      await apiFetch(`/api/schedules/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }),
      'Failed to update schedule'
    );
  },

  async runScheduleNow(id: string): Promise<void> {
    await ensureOk(
      await apiFetch(`/api/schedules/${encodeURIComponent(id)}/run`, { method: 'POST' }),
      'Failed to run schedule'
    );
  },

  async deleteSchedule(id: string): Promise<void> {
    await ensureOk(await apiFetch(`/api/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' }), 'Failed to delete schedule');
  },

  // ---- Permissions ----
  async listPermissions(): Promise<{
    permissions: PermissionItem[];
    ledger?: PermissionLedgerEntry[];
  }> {
    const raw = rec(await apiJson<unknown>('/api/permissions'));
    const permissions = pick<Record<string, unknown>>(raw, 'permissions').map((p) => ({
      id: str(p.id),
      label: str(p.label ?? p.name ?? p.id),
      desc: str(p.desc ?? p.description),
      risk: (['low', 'medium', 'high'].includes(str(p.risk)) ? p.risk : 'medium') as PermissionItem['risk'],
      granted: Boolean(p.granted),
    }));
    const ledger = Array.isArray(raw.ledger)
      ? (raw.ledger as Record<string, unknown>[]).map((e) => {
          const status = str(e.status ?? e.decision);
          return {
            id: str(e.id),
            permission_id: str(e.permission_id),
            action: str(e.action),
            decision: (status === 'allowed' || status === 'granted' ? 'allowed' : 'denied') as
              | 'allowed'
              | 'denied',
            timestamp: str(e.timestamp, new Date().toISOString()),
          };
        })
      : undefined;
    return { permissions, ledger };
  },

  async updatePermission(id: string, granted: boolean): Promise<void> {
    const res = await apiFetch('/api/permissions', {
      method: 'PATCH',
      body: JSON.stringify({ id, granted }),
    });
    if (!res.ok) throw new ApiError('Permission update failed', res.status);
  },

  async grantAllPermissions(): Promise<void> {
    await apiFetch('/api/permissions/grant-all', { method: 'POST' });
  },

  async revokeAllPermissions(): Promise<void> {
    await apiFetch('/api/permissions/revoke-all', { method: 'POST' });
  },

  // ---- Computer Use (with awaiting_confirmation gate + /confirm endpoint) ----
  async listComputerUseTasks(): Promise<{ tasks: ComputerUseTask[] }> {
    const res = await apiJson<unknown>('/api/computer-use');
    return { tasks: pick<ComputerUseTask>(res, 'tasks').map(normalizeComputerTask) };
  },

  async getComputerUseTask(id: string): Promise<ComputerUseTask> {
    const raw = await apiJson<ComputerUseTask>(`/api/computer-use/${encodeURIComponent(id)}`);
    return normalizeComputerTask(raw);
  },

  async desktopStatus(): Promise<{
    online: boolean;
    agents: { id: string; name: string }[];
    server_has_screen: boolean;
    consented: boolean;
    consent_text: string;
    downloads: { mac: string; windows: string };
  }> {
    return apiJson('/api/desktop/status');
  },

  async desktopConsent(): Promise<void> {
    await apiJson('/api/desktop/consent', { method: 'POST', body: JSON.stringify({ accept: true }) });
  },

  async desktopPairCode(): Promise<{ code: string; expires_in: number }> {
    return apiJson('/api/desktop/pair-code', { method: 'POST' });
  },

  async desktopRemoveAgent(id: string): Promise<void> {
    await apiJson(`/api/desktop/agents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async startComputerUse(goal: string): Promise<ComputerUseTask> {
    const raw = await apiJson<Record<string, unknown>>('/api/computer-use', {
      method: 'POST',
      body: JSON.stringify({ goal }),
    });
    const id = str(raw.id ?? raw.task_id);
    if (raw.goal !== undefined && raw.id !== undefined) {
      return normalizeComputerTask(raw as unknown as ComputerUseTask);
    }
    try {
      return await api.getComputerUseTask(id);
    } catch {
      return normalizeComputerTask({
        id,
        goal,
        status: (str(raw.status, 'pending') as ComputerUseTask['status']),
        step_count: 0,
        actions: [],
        created_at: new Date().toISOString(),
      });
    }
  },

  async confirmComputerUse(id: string, approved: boolean): Promise<ComputerUseTask> {
    const raw = await apiJson<Record<string, unknown>>(
      `/api/computer-use/${encodeURIComponent(id)}/confirm`,
      {
        method: 'POST',
        body: JSON.stringify({ approved }),
      }
    );
    if (raw.goal !== undefined && raw.id !== undefined) {
      return normalizeComputerTask(raw as unknown as ComputerUseTask);
    }
    return api.getComputerUseTask(id);
  },

  async deleteComputerUseTask(id: string): Promise<void> {
    // Cancel (if still active) then purge the finished task from the list.
    await apiFetch(`/api/computer-use/${encodeURIComponent(id)}?purge=1`, { method: 'DELETE' });
  },

  async cancelComputerUseTask(id: string): Promise<ComputerUseTask | null> {
    await apiFetch(`/api/computer-use/${encodeURIComponent(id)}`, { method: 'DELETE' });
    try {
      return await api.getComputerUseTask(id);
    } catch {
      return null;
    }
  },

  // ---- Notes & Knowledge Base ----
  async listNotes(): Promise<NoteItem[]> {
    const data = await apiJson<unknown>('/api/notes');
    return pick<unknown>(data, 'notes').map(normalizeNote);
  },

  async createNote(payload: {
    title: string;
    content: string;
    priority?: PriorityLevel;
    tags?: string[];
  }): Promise<NoteItem> {
    return normalizeNote(
      await apiJson<unknown>('/api/notes', {
        method: 'POST',
        body: JSON.stringify({
          title: payload.title,
          content: payload.content,
          priority: notePriorityToBackend(payload.priority) || 'Routine',
          tags: payload.tags || [],
        }),
      })
    );
  },

  async updateNote(id: string, patch: Partial<NoteItem>): Promise<NoteItem> {
    const note = normalizeNote(
      await apiJson<unknown>(`/api/notes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.content !== undefined ? { content: patch.content } : {}),
          ...(patch.priority !== undefined ? { priority: notePriorityToBackend(patch.priority) } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
          ...(patch.completed !== undefined ? { completed: patch.completed } : {}),
        }),
      })
    );
    return { ...note, id: note.id || id };
  },

  async deleteNote(id: string): Promise<void> {
    await ensureOk(await apiFetch(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }), 'Failed to delete note');
  },

  async listKnowledgeBase(): Promise<KnowledgeEntry[]> {
    const res = await apiFetch('/api/knowledge');
    if (res.status === 404) return [];
    if (!res.ok) throw new ApiError('Failed to load knowledge base', res.status);
    const data = await res.json();
    return pick<Record<string, unknown>>(data, 'entries', 'documents').map((k) => ({
      id: str(k.id),
      title: str(k.title, 'Untitled'),
      source: str(k.source, 'manual'),
      summary: str(k.summary ?? k.content).slice(0, 400),
      chunks: typeof k.chunks === 'number' ? k.chunks : 1,
      created_at: str(k.created_at, new Date().toISOString()),
    }));
  },

  async deleteKnowledgeEntry(id: string): Promise<{ supported: boolean }> {
    const res = await apiFetch(`/api/knowledge/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.status === 404) return { supported: false };
    if (!res.ok) throw new ApiError('Failed to delete knowledge entry', res.status);
    return { supported: true };
  },

  // ---- Reminders & Timers ----
  async listReminders(): Promise<ReminderItem[]> {
    const data = await apiJson<unknown>('/api/reminders');
    return pick<Record<string, unknown>>(data, 'reminders')
      .filter((r) => r.kind !== 'timer')
      .map(normalizeReminder);
  },

  async listTimers(): Promise<TimerItem[]> {
    const data = await apiJson<unknown>('/api/timers');
    return pick<unknown>(data, 'timers').map(normalizeTimer);
  },

  async createReminder(payload: {
    title: string;
    target_time: string;
    priority: PriorityLevel;
    chime?: 'Default' | 'Siren' | 'Pulse';
  }): Promise<ReminderItem> {
    const res = await apiFetch('/api/reminders', {
      method: 'POST',
      body: JSON.stringify({
        title: payload.title,
        target_time: payload.target_time,
        priority: payload.priority,
        chime: payload.chime || 'Default',
      }),
    });
    if (res.status === 404 || res.status === 405) {
      // Fallback: send chat message through /api/chat/stream
      const readableTime = new Date(payload.target_time).toLocaleString();
      await api.streamChat(
        {
          message: `Remind me to ${payload.title} at ${readableTime}`,
          wearable_mode: true,
        },
        () => {}
      );
      return {
        id: 'rem_chat_' + Date.now().toString(36),
        title: payload.title,
        target_time: payload.target_time,
        priority: payload.priority,
        chime: payload.chime || 'Default',
        dismissed: false,
        created_at: new Date().toISOString(),
      };
    }
    await ensureOk(res, 'Failed to create reminder');
    const created = normalizeReminder(unwrap(await res.json(), 'reminder'));
    return {
      ...created,
      title: created.title || payload.title,
      target_time: created.target_time || payload.target_time,
    };
  },

  async updateReminder(id: string, patch: Partial<ReminderItem>): Promise<ReminderItem> {
    const updated = normalizeReminder(
      unwrap(
        await apiJson<unknown>(`/api/reminders/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),
        'reminder'
      )
    );
    return { ...updated, id: updated.id || id };
  },

  async deleteReminder(id: string): Promise<void> {
    await ensureOk(await apiFetch(`/api/reminders/${encodeURIComponent(id)}`, { method: 'DELETE' }), 'Failed to delete reminder');
  },

  // ---- Semantic Memory (/api/memories) ----
  async listMemories(): Promise<MemoryItem[]> {
    const data = await apiJson<{ memories?: Record<string, unknown>[] } | Record<string, unknown>[]>(
      '/api/memories'
    );
    const list = Array.isArray(data) ? data : data.memories || [];
    return list.map(normalizeMemory);
  },

  async searchSemanticMemory(query: string): Promise<{ summary: string; results: MemoryItem[] }> {
    const raw = await apiJson<{ summary?: string; results?: Record<string, unknown>[] }>(
      `/api/search/semantic?q=${encodeURIComponent(query)}`
    );
    return {
      summary: raw.summary || '',
      results: (raw.results || []).map(normalizeMemory),
    };
  },

  async storeMemory(payload: {
    title: string;
    content: string;
    category: MemoryCategory;
    importance: MemoryImportance | number;
    tags?: string[];
  }): Promise<MemoryItem> {
    const normalizedImp = normalizeImportance(payload.importance);
    const raw = await apiJson<Record<string, unknown>>('/api/memories', {
      method: 'POST',
      body: JSON.stringify({
        title: payload.title,
        content: payload.content,
        category: payload.category,
        importance: normalizedImp,
        tags: payload.tags || [],
      }),
    });
    return normalizeMemory(raw);
  },

  async deleteMemory(id: string): Promise<void> {
    await apiFetch(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async clearAllMemories(): Promise<void> {
    await apiFetch('/api/memories', { method: 'DELETE' });
  },

  // ---- Plugins ----
  async listPlugins(): Promise<PluginItem[]> {
    const data = await apiJson<unknown>('/api/plugins');
    return pick<unknown>(data, 'plugins').map(normalizePlugin);
  },

  async togglePlugin(name: string, enabled: boolean): Promise<void> {
    await apiFetch(`/api/plugins/${encodeURIComponent(name)}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  },

  async installPlugin(file: File): Promise<{ message: string; plugin?: PluginItem }> {
    const form = new FormData();
    form.append('file', file);
    const res = await apiFetch('/api/plugins/install', { method: 'POST', body: form });
    await ensureOk(res, 'Plugin installation failed');
    const raw = rec(await res.json());
    const plugins = pick<unknown>(raw, 'plugins').map(normalizePlugin);
    const baseName = file.name.replace(/\.py$/i, '').toLowerCase();
    const plugin =
      raw.plugin && typeof raw.plugin === 'object'
        ? normalizePlugin(raw.plugin)
        : plugins.find((p) => p.name.toLowerCase() === baseName);
    return {
      message: str(raw.message, `Installed plugin "${plugin?.name || file.name}" successfully.`),
      plugin,
    };
  },

  async deletePlugin(name: string): Promise<void> {
    await apiFetch(`/api/plugins/${encodeURIComponent(name)}`, { method: 'DELETE' });
  },

  async reloadPlugins(): Promise<{ count: number }> {
    const raw = rec(await apiJson<unknown>('/api/plugins/reload', { method: 'POST' }));
    return { count: typeof raw.count === 'number' ? raw.count : pick<unknown>(raw, 'plugins').length };
  },

  async getPluginTemplate(): Promise<string> {
    const res = await apiFetch('/api/plugins/template');
    await ensureOk(res, 'Failed to load plugin template');
    const text = await res.text();
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      if (typeof j.template === 'string') return j.template;
    } catch {
      // plain text template
    }
    return text;
  },

  // ---- Settings & Integrations ----
  async getSettings(): Promise<JarvisSettings> {
    return normalizeSettings(await apiJson<unknown>('/api/settings'));
  },

  async saveSettings(patch: Partial<JarvisSettings>): Promise<JarvisSettings> {
    const syncedPatch: Partial<JarvisSettings> = { ...patch };
    if (patch.llm_model && !patch.model) syncedPatch.model = patch.llm_model;
    if (patch.model && !patch.llm_model) syncedPatch.llm_model = patch.model;
    const updated = await apiJson<unknown>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(settingsToBackend(syncedPatch)),
    });
    return normalizeSettings(updated);
  },

  async getGoogleStatus(): Promise<GoogleStatus> {
    const g = rec(await apiJson<unknown>('/api/google/status'));
    return {
      connected: Boolean(g.connected),
      gmail: Boolean(g.gmail),
      calendar: Boolean(g.calendar),
      drive: Boolean(g.drive),
      contacts: Boolean(g.contacts),
      email: g.email ? str(g.email) : undefined,
      scopes: Array.isArray(g.scopes) ? (g.scopes as string[]) : undefined,
    };
  },

  async connectGoogle(): Promise<{ url?: string; connected: boolean }> {
    const res = await apiJson<{ url?: string; auth_url?: string }>('/api/google/connect');
    return { url: res.url || res.auth_url, connected: false };
  },

  async getUnownedData(): Promise<{ notes: number; reminders: number }> {
    return apiJson('/api/admin/unowned-data');
  },

  async assignUnownedData(): Promise<{ notes: number; reminders: number }> {
    return apiJson('/api/admin/unowned-data/assign', { method: 'POST' });
  },

  async diagnoseGoogle(): Promise<{
    ok: boolean;
    steps: { step: string; ok: boolean; detail: string }[];
  }> {
    return apiJson('/api/google/diagnose');
  },

  async disconnectGoogle(): Promise<void> {
    await apiFetch('/api/google/disconnect', { method: 'DELETE' });
  },

  async getSpotifyStatus(): Promise<SpotifyStatus> {
    const sp = rec(await apiJson<unknown>('/api/spotify/status'));
    const t = rec(sp.track && typeof sp.track === 'object' ? sp.track : sp.current_track);
    const hasTrack = Object.keys(t).length > 0;
    return {
      connected: Boolean(sp.connected),
      account: sp.account ? str(sp.account) : undefined,
      current_track: hasTrack
        ? {
            title: str(t.title ?? t.name),
            artist: str(t.artist),
            album: str(t.album),
            playing: Boolean(t.playing ?? t.is_playing),
          }
        : null,
    };
  },

  async connectSpotify(): Promise<{ url?: string; connected: boolean }> {
    const res = await apiJson<{ url?: string; auth_url?: string }>(
      '/api/spotify/connect?format=json',
      { headers: { Accept: 'application/json' } }
    );
    return { url: res.url || res.auth_url, connected: false };
  },

  async disconnectSpotify(): Promise<void> {
    await apiFetch('/api/spotify/disconnect', { method: 'DELETE' });
  },

  async getHomeAssistantStatus(): Promise<HomeAssistantStatus> {
    const h = rec(await apiJson<unknown>('/api/ha/status'));
    return {
      connected: Boolean(h.connected ?? h.available),
      url: h.url ? str(h.url) : undefined,
      entity_count: Number(h.entity_count ?? h.entities_count ?? 0),
    };
  },

  async getHomeAssistantDevices(): Promise<HomeAssistantDevice[]> {
    const data = await apiJson<unknown>('/api/ha/devices');
    return pick<Record<string, unknown>>(data, 'devices').map((d) => {
      const id = str(d.id ?? d.entity_id);
      return {
        id,
        name: str(d.name ?? d.friendly_name, id),
        state: str(d.state),
        domain: str(d.domain, id.split('.')[0] || ''),
      };
    });
  },

  // ---- Workspace tool data previews ----
  async getGmailMessages(): Promise<GmailMessage[]> {
    const data = await apiJson<unknown>('/api/gmail/messages');
    return pick<Record<string, unknown>>(data, 'messages').map((m) => ({
      id: str(m.id),
      from: str(m.from ?? m.sender),
      subject: str(m.subject, '(no subject)'),
      snippet: str(m.snippet),
      date: str(m.date),
      unread: Boolean(m.unread),
    }));
  },

  async getCalendarEvents(): Promise<CalendarEvent[]> {
    const data = await apiJson<unknown>('/api/calendar/events');
    return pick<Record<string, unknown>>(data, 'events').map((e) => {
      const start = rec(e.start);
      const end = rec(e.end);
      return {
        id: str(e.id),
        title: str(e.title ?? e.summary, '(untitled)'),
        start: str(start.dateTime ?? start.date ?? e.start),
        end: str(end.dateTime ?? end.date ?? e.end),
        location: e.location ? str(e.location) : undefined,
      };
    });
  },

  async getDriveFiles(): Promise<DriveFile[]> {
    const data = await apiJson<unknown>('/api/drive/files');
    return pick<Record<string, unknown>>(data, 'files').map((f) => ({
      id: str(f.id),
      name: str(f.name),
      mimeType: str(f.mimeType ?? f.type),
      modifiedTime: str(f.modifiedTime ?? f.modified),
    }));
  },

  // ---- Push Notifications ----
  async getVapidPublicKey(): Promise<{ public_key: string }> {
    const raw = await apiJson<{ public_key?: string; publicKey?: string }>(
      '/api/push/vapid-public-key'
    );
    return { public_key: raw.public_key || raw.publicKey || '' };
  },

  async registerPush(payload: {
    token: string;
    platform: string;
    subscription: unknown;
  }): Promise<void> {
    const sub = payload.subscription as { toJSON?: () => unknown } | null | undefined;
    const subscription =
      sub && typeof sub.toJSON === 'function' ? sub.toJSON() : (payload.subscription as unknown);
    const endpoint = str(rec(subscription).endpoint);
    await ensureOk(
      await apiFetch('/api/push/register', {
        method: 'POST',
        body: JSON.stringify({
          token: endpoint || payload.token,
          platform: 'webpush',
          subscription,
          endpoint,
        }),
      }),
      'Failed to register push notifications'
    );
  },

  async unregisterPush(endpoint?: string): Promise<void> {
    let ep = endpoint;
    if (!ep && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        ep = sub?.endpoint;
      } catch {
        // no active subscription
      }
    }
    await apiFetch('/api/push/unregister', {
      method: 'DELETE',
      body: JSON.stringify(ep ? { endpoint: ep, token: ep } : {}),
    });
  },
};
