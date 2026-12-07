import { apiFetch, ApiError, USE_MOCKS } from './api';

// Local helpers + types for chat/voice/search/knowledge extras.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function json<T>(res: Response, msg: string): Promise<T> {
  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.clone().json()) as { error?: string };
      detail = body?.error || '';
    } catch {
      /* ignore */
    }
    throw new ApiError(detail || msg, res.status);
  }
  return (await res.json()) as T;
}

export interface EmotionResult {
  emotion: string;
  sentiment: string;
  confidence: number;
}

export interface SearchHit {
  id: string;
  text: string;
  title?: string;
  source: 'memory' | 'history' | 'semantic' | 'knowledge';
  score?: number;
  created_at?: string;
}

export interface SearchResponse {
  results: SearchHit[];
  mode: string;
  summary?: string;
}

export interface KnowledgeHit {
  id: string;
  title: string;
  content: string;
  tags: string[];
  created_at: string;
}

export interface VoiceChatResult {
  id?: string | number;
  response: string;
  tool_used?: string;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

function normaliseHit(raw: Record<string, unknown>, fallback: SearchHit['source'], mode?: string): SearchHit {
  const text = str(raw.text ?? raw.content ?? raw.response ?? raw.user_input ?? raw.summary);
  const userInput = str(raw.user_input);
  const response = str(raw.response);
  return {
    id: str(raw.id ?? raw.interaction_id ?? Math.random().toString(36).slice(2)),
    title: userInput || str(raw.title) || undefined,
    text: userInput && response ? response : text,
    source: mode === 'semantic' ? 'semantic' : fallback,
    score: typeof raw.score === 'number' ? raw.score : typeof raw.similarity === 'number' ? raw.similarity : undefined,
    created_at: str(raw.created_at ?? raw.timestamp) || undefined,
  };
}

const MOCK_MEMORY = [
  { id: 'm1', title: 'Prefers morning meetings', text: 'You said you prefer meetings before 11am and focus time after lunch.', score: 0.82 },
  { id: 'm2', title: 'Flight to Berlin', text: 'Flight LH 402 to Berlin departs Friday 07:45 from Terminal 2.', score: 0.71 },
  { id: 'm3', title: 'Project Atlas', text: 'Atlas launch review moved to next Tuesday; Priya owns the rollout checklist.', score: 0.64 },
];

function mockSearch(q: string, mode: string): SearchResponse {
  const needle = q.toLowerCase();
  const hits = MOCK_MEMORY.filter(
    (m) => m.text.toLowerCase().includes(needle) || m.title.toLowerCase().includes(needle)
  );
  const list = (hits.length ? hits : MOCK_MEMORY.slice(0, 2)).map<SearchHit>((m) => ({
    id: m.id,
    title: m.title,
    text: m.text,
    source: mode === 'semantic' ? 'semantic' : 'memory',
    score: mode === 'semantic' ? m.score : undefined,
  }));
  return {
    results: list,
    mode,
    summary: mode === 'semantic' ? `Found ${list.length} related memories about "${q}".` : undefined,
  };
}

export async function analyzeEmotion(text: string): Promise<EmotionResult | null> {
  const t = text.trim();
  if (!t) return null;
  if (USE_MOCKS) {
    await wait(150);
    const neg = /(bad|angry|hate|terrible|sad|upset|annoy)/i.test(t);
    const pos = /(great|love|thanks|awesome|happy|good|amazing)/i.test(t);
    return {
      emotion: neg ? 'frustrated' : pos ? 'happy' : 'neutral',
      sentiment: neg ? 'negative' : pos ? 'positive' : 'neutral',
      confidence: 0.78,
    };
  }
  try {
    const res = await apiFetch('/api/analyze-emotion', {
      method: 'POST',
      body: JSON.stringify({ text: t }),
    });
    if (!res.ok) return null;
    const d = (await res.json()) as Partial<EmotionResult>;
    return { emotion: str(d.emotion), sentiment: str(d.sentiment), confidence: Number(d.confidence) || 0 };
  } catch {
    return null;
  }
}

async function searchEndpoint(path: string, q: string, mode: string): Promise<SearchResponse> {
  if (USE_MOCKS) {
    await wait(250);
    return mockSearch(q, mode);
  }
  const res = await apiFetch(`${path}?q=${encodeURIComponent(q)}`);
  const d = await json<{ results?: Record<string, unknown>[]; mode?: string; summary?: string }>(
    res,
    'Search failed'
  );
  const m = d.mode || mode;
  return {
    mode: m,
    summary: d.summary,
    results: (d.results || []).map((r) => normaliseHit(r, 'memory', m)),
  };
}

/** GET /api/search?q= (semantic when available, else substring). */
export const searchServer = (q: string) => searchEndpoint('/api/search', q, 'substring');

/** GET /api/search/semantic?q= (503 when embeddings unavailable). */
export const searchSemantic = (q: string) => searchEndpoint('/api/search/semantic', q, 'semantic');

// ---- Knowledge ----

const mockKnowledge: KnowledgeHit[] = [
  {
    id: 'kb-1',
    title: 'Onboarding checklist',
    content: 'Laptop setup, VPN access, security training, and a 30-minute intro with your manager.',
    tags: ['hr', 'process'],
    created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
  {
    id: 'kb-2',
    title: 'Release process',
    content: 'Cut a release branch on Thursday, run smoke tests, and ship on Friday morning.',
    tags: ['engineering'],
    created_at: new Date(Date.now() - 86400000).toISOString(),
  },
];

function normaliseKnowledge(r: Record<string, unknown>): KnowledgeHit {
  const tags = r.tags;
  return {
    id: str(r.id),
    title: str(r.title),
    content: str(r.content ?? r.summary),
    tags: Array.isArray(tags)
      ? tags.map(str)
      : typeof tags === 'string'
        ? tags.split(',').map((x) => x.trim()).filter(Boolean)
        : [],
    created_at: str(r.created_at),
  };
}

export async function searchKnowledge(q: string): Promise<KnowledgeHit[]> {
  const query = q.trim();
  if (USE_MOCKS) {
    await wait(200);
    const n = query.toLowerCase();
    return mockKnowledge.filter(
      (k) => !n || k.title.toLowerCase().includes(n) || k.content.toLowerCase().includes(n) || k.tags.some((t) => t.includes(n))
    );
  }
  const res = await apiFetch(`/api/knowledge/search?q=${encodeURIComponent(query)}`);
  const d = await json<{ results?: Record<string, unknown>[] }>(res, 'Knowledge search failed');
  return (d.results || []).map(normaliseKnowledge);
}

/** GET /api/knowledge; falls back to search with empty q on 404/405. */
export async function listKnowledge(): Promise<KnowledgeHit[]> {
  if (USE_MOCKS) return searchKnowledge('');
  try {
    const res = await apiFetch('/api/knowledge');
    if (res.status === 404 || res.status === 405) return searchKnowledge('');
    const d = await json<{ entries?: Record<string, unknown>[]; results?: Record<string, unknown>[] } | Record<string, unknown>[]>(
      res,
      'Failed to load knowledge'
    );
    const arr = Array.isArray(d) ? d : d.entries || d.results || [];
    return arr.map(normaliseKnowledge);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return searchKnowledge('');
    throw e;
  }
}

export async function addKnowledge(input: { title: string; content: string; tags: string[] }): Promise<KnowledgeHit> {
  if (USE_MOCKS) {
    await wait(300);
    const entry: KnowledgeHit = {
      id: `kb-${Date.now()}`,
      ...input,
      created_at: new Date().toISOString(),
    };
    mockKnowledge.unshift(entry);
    return entry;
  }
  const res = await apiFetch('/api/knowledge/add', { method: 'POST', body: JSON.stringify(input) });
  const d = await json<{ entry?: Record<string, unknown> }>(res, 'Failed to add knowledge');
  return normaliseKnowledge(d.entry || {});
}

// ---- Contacts / tasks ----

export async function searchContactsServer(q: string): Promise<Record<string, unknown>[]> {
  if (USE_MOCKS) return [];
  const res = await apiFetch(`/api/contacts/search?q=${encodeURIComponent(q)}`);
  const d = await json<{ contacts?: Record<string, unknown>[] }>(res, 'Contact search failed');
  return d.contacts || [];
}

export async function getTaskRaw(id: string): Promise<Record<string, unknown> | null> {
  if (USE_MOCKS) return null;
  const res = await apiFetch(`/api/tasks/${encodeURIComponent(id)}`);
  if (!res.ok) return null;
  return (await res.json()) as Record<string, unknown>;
}

// ---- Reminders ----

export async function listReminderIds(kind: 'pending' | 'due'): Promise<string[] | null> {
  if (USE_MOCKS) return null;
  try {
    const res = await apiFetch(`/api/reminders/${kind}`);
    if (!res.ok) return null;
    const d = (await res.json()) as { reminders?: { id?: unknown }[] };
    return (d.reminders || []).map((r) => str(r.id));
  } catch {
    return null;
  }
}

// ---- Voice ----

export async function transcribeAudio(blob: Blob): Promise<string> {
  if (USE_MOCKS) {
    await wait(600);
    return 'This is a sample server transcription of your recording.';
  }
  const fd = new FormData();
  const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
  fd.append('audio', blob, `recording.${ext}`);
  const res = await apiFetch('/api/voice/transcribe', { method: 'POST', body: fd });
  const d = await json<{ text?: string }>(res, 'Transcription failed');
  return (d.text || '').trim();
}

export async function voiceChat(message: string, wearableMode = false): Promise<VoiceChatResult> {
  if (USE_MOCKS) {
    await wait(500);
    return { response: `Sure. You said: ${message}`, tool_used: undefined };
  }
  const res = await apiFetch('/api/voice-chat', {
    method: 'POST',
    body: JSON.stringify({ message, wearable_mode: wearableMode }),
  });
  return json<VoiceChatResult>(res, 'Voice chat failed');
}

/** Returns an object URL for the synthesized audio (caller must revoke). */
export async function speakServer(text: string, language = 'en'): Promise<string> {
  if (USE_MOCKS) {
    await wait(200);
    throw new ApiError('Server TTS is not available in demo mode.', 503);
  }
  const res = await apiFetch('/api/voice/speak', {
    method: 'POST',
    body: JSON.stringify({ text, language }),
  });
  if (!res.ok) await json(res, 'Server TTS failed');
  return URL.createObjectURL(await res.blob());
}
