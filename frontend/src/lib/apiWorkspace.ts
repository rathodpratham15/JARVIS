import { API_BASE, ApiError, apiFetch } from './api';

async function wsJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = text;
    try {
      const j = JSON.parse(text) as { error?: string; message?: string };
      msg = j.error || j.message || text;
    } catch {
      // keep raw text
    }
    throw new ApiError(msg || `Request failed (${res.status})`, res.status);
  }
  return (await res.json().catch(() => ({}))) as T;
}

const jsonBody = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

// ---------------------------------------------------------------- types

export interface WsGoogleStatus {
  connected: boolean;
  gmail: boolean;
  calendar: boolean;
  drive: boolean;
  contacts?: boolean;
  email?: string | null;
}

export interface MailSummary {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  unread?: boolean;
}

export interface MailDetail extends MailSummary {
  to: string;
  body: string;
}

export interface WsCalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  location: string;
  description: string;
  attendees: string[];
}

export interface CalendarEventInput {
  title: string;
  start: string;
  end: string;
  description?: string;
  location?: string;
  attendees?: string[];
}

export interface WsDriveFile {
  id: string;
  name: string;
  type: string;
  modified: string;
  size: string;
  link: string;
}

export interface WsHaStatus {
  connected: boolean;
  entityCount: number;
  url?: string;
}

export interface WsHaDevice {
  id: string;
  name: string;
  state: string;
  domain: string;
}

export interface SyncStatus {
  notes?: string;
  reminders?: string;
  memory?: string;
  [key: string]: string | undefined;
}

// ---------------------------------------------------------------- Gmail

export async function listMail(query = '', limit = 15): Promise<MailSummary[]> {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (query.trim()) qs.set('q', query.trim());
  const data = await wsJson<{ messages?: MailSummary[] }>(`/api/gmail/messages?${qs}`);
  return data.messages || [];
}

export async function getMail(id: string): Promise<MailDetail> {
  const data = await wsJson<{ message: MailDetail }>(
    `/api/gmail/messages/${encodeURIComponent(id)}`
  );
  return data.message;
}

export async function sendMail(input: {
  to: string;
  subject: string;
  body: string;
}): Promise<{ id: string; status: string }> {
  return wsJson(`/api/gmail/send`, jsonBody('POST', input));
}

// ---------------------------------------------------------------- Calendar

export async function listEvents(timeMin?: string, timeMax?: string): Promise<WsCalendarEvent[]> {
  const qs = new URLSearchParams({ limit: '50' });
  if (timeMin) qs.set('time_min', timeMin);
  if (timeMax) qs.set('time_max', timeMax);
  const data = await wsJson<{ events?: WsCalendarEvent[] }>(`/api/calendar/events?${qs}`);
  return data.events || [];
}

export async function createEvent(input: CalendarEventInput): Promise<void> {
  await wsJson(`/api/calendar/events`, jsonBody('POST', input));
}

export async function updateEvent(id: string, input: Partial<CalendarEventInput>): Promise<void> {
  await wsJson(`/api/calendar/events/${encodeURIComponent(id)}`, jsonBody('PATCH', input));
}

export async function deleteEvent(id: string): Promise<void> {
  await wsJson(`/api/calendar/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------- Drive

export async function listFiles(query = ''): Promise<WsDriveFile[]> {
  const qs = new URLSearchParams({ limit: '40' });
  if (query.trim()) qs.set('q', query.trim());
  const data = await wsJson<{ files?: WsDriveFile[] }>(`/api/drive/files?${qs}`);
  return data.files || [];
}

export async function createFile(input: { name: string; content: string }): Promise<void> {
  await wsJson(`/api/drive/files`, jsonBody('POST', input));
}

export async function renameFile(id: string, name: string): Promise<void> {
  await wsJson(`/api/drive/files/${encodeURIComponent(id)}`, jsonBody('PATCH', { name }));
}

// ---------------------------------------------------------------- Home Assistant

export async function getHaStatus(): Promise<WsHaStatus> {
  const d = await wsJson<Record<string, unknown>>('/api/ha/status');
  const connected = Boolean(d.connected ?? d.available);
  const count = Number(d.entity_count ?? d.entities_count ?? 0) || 0;
  return { connected, entityCount: count, url: typeof d.url === 'string' ? d.url : undefined };
}

export async function getHaDevices(): Promise<WsHaDevice[]> {
  const d = await wsJson<{ devices?: Array<Record<string, unknown>> }>('/api/ha/devices');
  return (d.devices || []).map((x) => {
    const id = String(x.id ?? x.entity_id ?? '');
    return {
      id,
      name: String(x.name ?? id),
      state: String(x.state ?? ''),
      domain: String(x.domain ?? id.split('.')[0] ?? ''),
    };
  });
}

// ---------------------------------------------------------------- Spotify

/** Resolve the Spotify OAuth URL (JSON form first, direct navigation fallback). */
export async function getSpotifyConnectUrl(): Promise<string> {
  const fallback = `${API_BASE}/api/spotify/connect`;
  try {
    const res = await apiFetch('/api/spotify/connect?format=json', {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { url?: string };
      if (data.url) return data.url;
    } else if (res.status === 503) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(data.error || 'Spotify is not configured on the server', 503);
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
  }
  return fallback;
}

// ---------------------------------------------------------------- Admin / sync

export async function makeAdmin(secret: string): Promise<{ message: string }> {
  const d = await wsJson<Record<string, unknown>>(
    '/api/auth/make-admin',
    jsonBody('POST', { secret })
  );
  const msg =
    (typeof d.message === 'string' && d.message) ||
    (d.ok || d.success ? 'Account promoted to admin. Log in again to refresh your role.' : 'Done.');
  return { message: msg };
}

export async function getSyncStatus(): Promise<SyncStatus> {
  return wsJson<SyncStatus>('/api/sync/status');
}
