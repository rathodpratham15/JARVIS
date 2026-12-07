import { API_BASE, ApiError, USE_MOCKS, apiFetch } from './api';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

// ---------------------------------------------------------------- mock state

const iso = (offsetMin: number) => new Date(Date.now() + offsetMin * 60_000).toISOString();

const mock = {
  mail: [
    {
      id: 'm1',
      subject: 'Q3 roadmap review - agenda attached',
      from: 'Elena Rossi <elena@northwind.io>',
      to: 'you@jarvis.local',
      date: new Date(Date.now() - 40 * 60_000).toUTCString(),
      snippet: 'Hi, sharing the agenda for Thursday. Please add your items before EOD.',
      body: 'Hi,\n\nSharing the agenda for Thursday. Please add your items before end of day.\n\n1. Roadmap status\n2. Hiring plan\n3. Risks\n\nThanks,\nElena',
      unread: true,
    },
    {
      id: 'm2',
      subject: 'Your invoice from Cloudflare',
      from: 'billing@cloudflare.com',
      to: 'you@jarvis.local',
      date: new Date(Date.now() - 5 * 3600_000).toUTCString(),
      snippet: 'Your invoice for November is ready. Amount due: $24.00.',
      body: 'Your invoice for November is ready.\n\nAmount due: $24.00\nDue date: Dec 15',
      unread: false,
    },
    {
      id: 'm3',
      subject: 'Lunch tomorrow?',
      from: 'Marcus Chen <marcus@example.com>',
      to: 'you@jarvis.local',
      date: new Date(Date.now() - 26 * 3600_000).toUTCString(),
      snippet: 'Are you free around 1pm? That new ramen place just opened.',
      body: 'Are you free around 1pm? That new ramen place just opened.\n\n- Marcus',
      unread: true,
    },
  ] as MailDetail[],
  events: [
    {
      id: 'e1',
      title: 'Team standup',
      start: iso(90),
      end: iso(120),
      location: 'Google Meet',
      description: 'Daily sync',
      attendees: ['elena@northwind.io', 'marcus@example.com'],
    },
    {
      id: 'e2',
      title: 'Design review',
      start: iso(60 * 26),
      end: iso(60 * 27),
      location: 'Room 4B',
      description: 'Review the new workspace UI.',
      attendees: [],
    },
  ] as WsCalendarEvent[],
  files: [
    {
      id: 'f1',
      name: 'Product vision.gdoc',
      type: 'application/vnd.google-apps.document',
      modified: iso(-180),
      size: '',
      link: '#',
    },
    {
      id: 'f2',
      name: 'Budget 2027.xlsx',
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      modified: iso(-60 * 30),
      size: '48211',
      link: '#',
    },
    {
      id: 'f3',
      name: 'notes.txt',
      type: 'text/plain',
      modified: iso(-60 * 80),
      size: '1204',
      link: '#',
    },
  ] as WsDriveFile[],
  haDevices: [
    { id: 'light.living_room', name: 'Living Room Light', state: 'on', domain: 'light' },
    { id: 'switch.desk_fan', name: 'Desk Fan', state: 'off', domain: 'switch' },
    { id: 'climate.hallway', name: 'Hallway Thermostat', state: 'heat', domain: 'climate' },
  ] as WsHaDevice[],
  sync: {
    notes: iso(-12),
    reminders: iso(-45),
    memory: iso(-5),
  } as SyncStatus,
};

let mockSeq = 100;

// ---------------------------------------------------------------- Gmail

export async function listMail(query = '', limit = 15): Promise<MailSummary[]> {
  if (USE_MOCKS) {
    await delay(200);
    const q = query.trim().toLowerCase();
    return mock.mail
      .filter((m) => !q || `${m.subject} ${m.from} ${m.snippet}`.toLowerCase().includes(q))
      .map(({ id, subject, from, date, snippet, unread }) => ({
        id,
        subject,
        from,
        date,
        snippet,
        unread,
      }));
  }
  const qs = new URLSearchParams({ limit: String(limit) });
  if (query.trim()) qs.set('q', query.trim());
  const data = await wsJson<{ messages?: MailSummary[] }>(`/api/gmail/messages?${qs}`);
  return data.messages || [];
}

export async function getMail(id: string): Promise<MailDetail> {
  if (USE_MOCKS) {
    await delay(150);
    const m = mock.mail.find((x) => x.id === id);
    if (!m) throw new ApiError('Message not found', 404);
    m.unread = false;
    return { ...m };
  }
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
  if (USE_MOCKS) {
    await delay(300);
    return { id: `sent_${++mockSeq}`, status: 'sent' };
  }
  return wsJson(`/api/gmail/send`, jsonBody('POST', input));
}

// ---------------------------------------------------------------- Calendar

export async function listEvents(timeMin?: string, timeMax?: string): Promise<WsCalendarEvent[]> {
  if (USE_MOCKS) {
    await delay(200);
    return [...mock.events].sort((a, b) => a.start.localeCompare(b.start));
  }
  const qs = new URLSearchParams({ limit: '50' });
  if (timeMin) qs.set('time_min', timeMin);
  if (timeMax) qs.set('time_max', timeMax);
  const data = await wsJson<{ events?: WsCalendarEvent[] }>(`/api/calendar/events?${qs}`);
  return data.events || [];
}

export async function createEvent(input: CalendarEventInput): Promise<void> {
  if (USE_MOCKS) {
    await delay(250);
    mock.events.push({
      id: `e${++mockSeq}`,
      title: input.title,
      start: input.start,
      end: input.end,
      location: input.location || '',
      description: input.description || '',
      attendees: input.attendees || [],
    });
    return;
  }
  await wsJson(`/api/calendar/events`, jsonBody('POST', input));
}

export async function updateEvent(id: string, input: Partial<CalendarEventInput>): Promise<void> {
  if (USE_MOCKS) {
    await delay(250);
    const ev = mock.events.find((e) => e.id === id);
    if (!ev) throw new ApiError('Event not found', 404);
    Object.assign(ev, input);
    return;
  }
  await wsJson(`/api/calendar/events/${encodeURIComponent(id)}`, jsonBody('PATCH', input));
}

export async function deleteEvent(id: string): Promise<void> {
  if (USE_MOCKS) {
    await delay(200);
    mock.events = mock.events.filter((e) => e.id !== id);
    return;
  }
  await wsJson(`/api/calendar/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------- Drive

export async function listFiles(query = ''): Promise<WsDriveFile[]> {
  if (USE_MOCKS) {
    await delay(200);
    const q = query.trim().toLowerCase();
    return mock.files.filter((f) => !q || f.name.toLowerCase().includes(q));
  }
  const qs = new URLSearchParams({ limit: '40' });
  if (query.trim()) qs.set('q', query.trim());
  const data = await wsJson<{ files?: WsDriveFile[] }>(`/api/drive/files?${qs}`);
  return data.files || [];
}

export async function createFile(input: { name: string; content: string }): Promise<void> {
  if (USE_MOCKS) {
    await delay(250);
    mock.files.unshift({
      id: `f${++mockSeq}`,
      name: input.name,
      type: 'text/plain',
      modified: new Date().toISOString(),
      size: String(input.content.length),
      link: '#',
    });
    return;
  }
  await wsJson(`/api/drive/files`, jsonBody('POST', input));
}

export async function renameFile(id: string, name: string): Promise<void> {
  if (USE_MOCKS) {
    await delay(200);
    const f = mock.files.find((x) => x.id === id);
    if (!f) throw new ApiError('File not found', 404);
    f.name = name;
    f.modified = new Date().toISOString();
    return;
  }
  await wsJson(`/api/drive/files/${encodeURIComponent(id)}`, jsonBody('PATCH', { name }));
}

// ---------------------------------------------------------------- Home Assistant

export async function getHaStatus(): Promise<WsHaStatus> {
  if (USE_MOCKS) {
    await delay(100);
    return { connected: true, entityCount: mock.haDevices.length, url: 'homeassistant.local:8123' };
  }
  const d = await wsJson<Record<string, unknown>>('/api/ha/status');
  const connected = Boolean(d.connected ?? d.available);
  const count = Number(d.entity_count ?? d.entities_count ?? 0) || 0;
  return { connected, entityCount: count, url: typeof d.url === 'string' ? d.url : undefined };
}

export async function getHaDevices(): Promise<WsHaDevice[]> {
  if (USE_MOCKS) {
    await delay(120);
    return [...mock.haDevices];
  }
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
  if (USE_MOCKS) {
    await delay(300);
    if (secret !== 'jarvis-admin') throw new ApiError('invalid secret', 403);
    return { message: 'You are now an admin (mock).' };
  }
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
  if (USE_MOCKS) {
    await delay(120);
    mock.sync = { ...mock.sync, memory: new Date().toISOString() };
    return { ...mock.sync };
  }
  return wsJson<SyncStatus>('/api/sync/status');
}
