import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  ExternalLink,
  FileText,
  FolderOpen,
  Inbox,
  Loader2,
  Mail,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useAppContext } from '../hooks/useAppContext';
import {
  type MailDetail,
  type MailSummary,
  type WsCalendarEvent,
  type WsDriveFile,
  createEvent,
  createFile,
  deleteEvent,
  getMail,
  listEvents,
  listFiles,
  listMail,
  renameFile,
  sendMail,
  updateEvent,
} from '../lib/apiWorkspace';
import { formatDateTime, formatRelativeTime } from '../lib/utils';

type WsTab = 'mail' | 'calendar' | 'drive';

const INPUT =
  'w-full px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent';
const CARD = 'rounded-2xl border border-black/10 dark:border-white/10';
const BTN_PRIMARY =
  'inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50 whitespace-nowrap';
const BTN_GHOST =
  'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap';
const MUTED = 'text-[#676767] dark:text-[#9b9b9b]';

const errMsg = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

function toLocalInput(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function mailDate(raw: string): string {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : formatRelativeTime(d.toISOString());
}

function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, k) => (
        <div key={k} className="h-16 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse" />
      ))}
    </div>
  );
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between gap-3">
      <span className="text-sm text-red-600 dark:text-red-300">{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
      >
        Retry
      </button>
    </div>
  );
}

function EmptyBox({ title, hint }: { title: string; hint: string }) {
  return (
    <div className={`p-10 ${CARD} text-center space-y-1.5`}>
      <p className="text-sm font-medium">{title}</p>
      <p className={`text-xs ${MUTED}`}>{hint}</p>
    </div>
  );
}

function ScopeMissing({ service }: { service: string }) {
  const { openSettingsModal } = useAppContext();
  return (
    <div className={`p-8 ${CARD} text-center space-y-3`}>
      <p className="text-sm font-medium">{service} access was not granted</p>
      <p className={`text-xs ${MUTED}`}>
        Your Google connection is missing the {service} permission. Reconnect Google in Settings
        and approve every requested scope.
      </p>
      <button type="button" onClick={() => openSettingsModal('integrations')} className={BTN_PRIMARY}>
        Open integration settings
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- Mail

function MailTab() {
  const [messages, setMessages] = useState<MailSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<MailDetail | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const [composing, setComposing] = useState(false);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [confirmSend, setConfirmSend] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      setMessages(await listMail(q));
    } catch (e) {
      setError(errMsg(e, 'Unable to load your inbox.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  const open = async (id: string) => {
    setOpening(id);
    try {
      const detail = await getMail(id);
      setActive(detail);
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, unread: false } : m)));
    } catch (e) {
      toast.error(errMsg(e, 'Unable to open message.'));
    } finally {
      setOpening(null);
    }
  };

  const canSend = to.trim() && subject.trim() && body.trim();

  const doSend = async () => {
    setSending(true);
    try {
      await sendMail({ to: to.trim(), subject: subject.trim(), body: body.trim() });
      toast.success(`Email sent to ${to.trim()}`);
      setConfirmSend(false);
      setComposing(false);
      setTo('');
      setSubject('');
      setBody('');
    } catch (e) {
      setConfirmSend(false);
      toast.error(errMsg(e, 'Failed to send email.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="flex-1 min-w-[200px] relative"
          onSubmit={(e) => {
            e.preventDefault();
            load(query);
          }}
        >
          <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${MUTED}`} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search mail (Gmail query syntax)"
            aria-label="Search mail"
            className={`${INPUT} pl-9`}
          />
        </form>
        <button type="button" onClick={() => load(query)} className={BTN_GHOST} aria-label="Refresh inbox">
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
        <button type="button" onClick={() => setComposing((v) => !v)} className={BTN_PRIMARY}>
          <Plus className="w-3.5 h-3.5" />
          <span>Compose</span>
        </button>
      </div>

      {composing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) setConfirmSend(true);
          }}
          className={`p-4 ${CARD} space-y-2.5`}
        >
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">New message</p>
            <button
              type="button"
              onClick={() => setComposing(false)}
              aria-label="Close composer"
              className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <input
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="To"
            type="email"
            aria-label="To"
            className={INPUT}
          />
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject"
            aria-label="Subject"
            className={INPUT}
          />
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write your message"
            aria-label="Message body"
            rows={6}
            className={`${INPUT} resize-y`}
          />
          <div className="flex justify-end">
            <button type="submit" disabled={!canSend} className={BTN_PRIMARY}>
              <Send className="w-3.5 h-3.5" />
              <span>Review and send</span>
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <Skeleton />
      ) : error ? (
        <ErrorBox message={error} onRetry={() => load(query)} />
      ) : messages.length === 0 ? (
        <EmptyBox title="No messages found" hint="Your inbox is empty or nothing matched the search." />
      ) : (
        <div className="space-y-2">
          {messages.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => open(m.id)}
              className={`w-full text-left p-4 ${CARD} hover:bg-black/[0.03] dark:hover:bg-white/[0.04] flex gap-3`}
            >
              <Mail className={`w-4 h-4 mt-0.5 shrink-0 ${m.unread ? 'text-accent' : MUTED}`} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <p className={`text-sm truncate ${m.unread ? 'font-semibold' : 'font-medium'}`}>
                    {m.subject}
                  </p>
                  <span className={`text-[11px] shrink-0 ${MUTED}`}>
                    {opening === m.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      mailDate(m.date)
                    )}
                  </span>
                </div>
                <p className={`text-xs truncate ${MUTED}`}>{m.from}</p>
                <p className={`text-xs truncate mt-0.5 ${MUTED}`}>{m.snippet}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {active && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Message"
          onClick={() => setActive(null)}
        >
          <div
            className="w-full sm:max-w-2xl max-h-[85vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 p-6 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-base font-semibold">{active.subject}</h2>
              <button
                type="button"
                onClick={() => setActive(null)}
                aria-label="Close message"
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className={`text-xs space-y-0.5 ${MUTED}`}>
              <p>From: {active.from}</p>
              <p>To: {active.to}</p>
              <p>{active.date}</p>
            </div>
            <pre className="whitespace-pre-wrap break-words text-sm font-sans border-t border-black/10 dark:border-white/10 pt-3">
              {active.body || active.snippet || '(No plain-text content)'}
            </pre>
            <div className="flex justify-end">
              <button
                type="button"
                className={BTN_GHOST}
                onClick={() => {
                  const addr = active.from.match(/<([^>]+)>/)?.[1] || active.from;
                  setTo(addr);
                  setSubject(/^re:/i.test(active.subject) ? active.subject : `Re: ${active.subject}`);
                  setBody('');
                  setComposing(true);
                  setActive(null);
                }}
              >
                <Send className="w-3.5 h-3.5" />
                <span>Reply</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmSend}
        title="Send this email?"
        description={`"${subject}" will be sent to ${to}. This cannot be undone.`}
        confirmLabel="Send"
        loading={sending}
        onConfirm={doSend}
        onCancel={() => setConfirmSend(false)}
      />
    </div>
  );
}

// ---------------------------------------------------------------- Calendar

function CalendarTab() {
  const [events, setEvents] = useState<WsCalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<WsCalendarEvent | 'new' | null>(null);
  const [deleting, setDeleting] = useState<WsCalendarEvent | null>(null);

  const [title, setTitle] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [attendees, setAttendees] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const max = new Date(Date.now() + 30 * 86_400_000).toISOString();
      setEvents(await listEvents(new Date().toISOString(), max));
    } catch (e) {
      setError(errMsg(e, 'Unable to load calendar events.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const startEdit = (ev: WsCalendarEvent | 'new') => {
    setEditing(ev);
    if (ev === 'new') {
      const s = new Date(Date.now() + 3600_000);
      s.setMinutes(0, 0, 0);
      setTitle('');
      setStart(toLocalInput(s));
      setEnd(toLocalInput(new Date(s.getTime() + 3600_000)));
      setLocation('');
      setDescription('');
      setAttendees('');
    } else {
      setTitle(ev.title);
      setStart(toLocalInput(ev.start));
      setEnd(toLocalInput(ev.end));
      setLocation(ev.location);
      setDescription(ev.description);
      setAttendees(ev.attendees.join(', '));
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !start || !end) return;
    if (new Date(end) <= new Date(start)) {
      toast.error('End time must be after the start time.');
      return;
    }
    setSaving(true);
    const payload = {
      title: title.trim(),
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      location: location.trim(),
      description: description.trim(),
      attendees: attendees
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
    };
    try {
      if (editing && editing !== 'new') {
        await updateEvent(editing.id, payload);
        toast.success('Event updated.');
      } else {
        await createEvent(payload);
        toast.success('Event created.');
      }
      setEditing(null);
      await load();
    } catch (err) {
      toast.error(errMsg(err, 'Failed to save event.'));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteEvent(deleting.id);
      setEvents((prev) => prev.filter((e) => e.id !== deleting.id));
      toast.success('Event deleted.');
    } catch (err) {
      toast.error(errMsg(err, 'Failed to delete event.'));
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className={`text-xs ${MUTED}`}>Upcoming events, next 30 days.</p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={load} className={BTN_GHOST} aria-label="Refresh events">
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button type="button" onClick={() => startEdit('new')} className={BTN_PRIMARY}>
            <Plus className="w-3.5 h-3.5" />
            <span>New event</span>
          </button>
        </div>
      </div>

      {editing && (
        <form onSubmit={submit} className={`p-4 ${CARD} space-y-2.5`}>
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">{editing === 'new' ? 'New event' : 'Edit event'}</p>
            <button
              type="button"
              onClick={() => setEditing(null)}
              aria-label="Close event form"
              className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Title" className={INPUT} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className={`text-xs ${MUTED} space-y-1`}>
              <span>Starts</span>
              <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className={INPUT} />
            </label>
            <label className={`text-xs ${MUTED} space-y-1`}>
              <span>Ends</span>
              <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} className={INPUT} />
            </label>
          </div>
          <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location" aria-label="Location" className={INPUT} />
          <input value={attendees} onChange={(e) => setAttendees(e.target.value)} placeholder="Attendees (comma-separated emails)" aria-label="Attendees" className={INPUT} />
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" aria-label="Description" rows={3} className={`${INPUT} resize-y`} />
          <div className="flex justify-end">
            <button type="submit" disabled={saving || !title.trim() || !start || !end} className={BTN_PRIMARY}>
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{editing === 'new' ? 'Create event' : 'Save changes'}</span>
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <Skeleton />
      ) : error ? (
        <ErrorBox message={error} onRetry={load} />
      ) : events.length === 0 ? (
        <EmptyBox title="No upcoming events" hint="Create an event to see it here." />
      ) : (
        <div className="space-y-2">
          {events.map((ev) => (
            <div key={ev.id} className={`p-4 ${CARD} flex items-start gap-3`}>
              <CalendarIcon className="w-4 h-4 mt-0.5 shrink-0 text-accent" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{ev.title}</p>
                <p className={`text-xs tabular-nums ${MUTED}`}>
                  {formatDateTime(ev.start)} to {formatDateTime(ev.end)}
                </p>
                {ev.location && (
                  <p className={`text-xs flex items-center gap-1 mt-0.5 ${MUTED}`}>
                    <MapPin className="w-3 h-3" />
                    <span className="truncate">{ev.location}</span>
                  </p>
                )}
                {ev.attendees.length > 0 && (
                  <p className={`text-xs truncate mt-0.5 ${MUTED}`}>{ev.attendees.join(', ')}</p>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => startEdit(ev)}
                  aria-label={`Edit ${ev.title}`}
                  className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleting(ev)}
                  aria-label={`Delete ${ev.title}`}
                  className="p-2 rounded-xl text-red-600 dark:text-red-400 hover:bg-red-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete event?"
        description={`"${deleting?.title ?? ''}" will be removed from your Google Calendar.`}
        confirmLabel="Delete"
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

// ---------------------------------------------------------------- Drive

function formatSize(size: string): string {
  const n = Number(size);
  if (!size || Number.isNaN(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function DriveTab() {
  const [files, setFiles] = useState<WsDriveFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      setFiles(await listFiles(q));
    } catch (e) {
      setError(errMsg(e, 'Unable to load Drive files.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await createFile({ name: name.trim(), content });
      toast.success(`Created ${name.trim()}`);
      setCreating(false);
      setName('');
      setContent('');
      await load(query);
    } catch (err) {
      toast.error(errMsg(err, 'Failed to create file.'));
    } finally {
      setSaving(false);
    }
  };

  const submitRename = async (f: WsDriveFile) => {
    const next = renameValue.trim();
    setRenamingId(null);
    if (!next || next === f.name) return;
    try {
      await renameFile(f.id, next);
      setFiles((prev) => prev.map((x) => (x.id === f.id ? { ...x, name: next } : x)));
      toast.success('File renamed.');
    } catch (err) {
      toast.error(errMsg(err, 'Failed to rename file.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="flex-1 min-w-[200px] relative"
          onSubmit={(e) => {
            e.preventDefault();
            load(query);
          }}
        >
          <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${MUTED}`} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search files by name"
            aria-label="Search files"
            className={`${INPUT} pl-9`}
          />
        </form>
        <button type="button" onClick={() => load(query)} className={BTN_GHOST} aria-label="Refresh files">
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
        <button type="button" onClick={() => setCreating((v) => !v)} className={BTN_PRIMARY}>
          <Plus className="w-3.5 h-3.5" />
          <span>New file</span>
        </button>
      </div>

      {creating && (
        <form onSubmit={submitCreate} className={`p-4 ${CARD} space-y-2.5`}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="File name (e.g. notes.txt)" aria-label="File name" className={INPUT} />
          <textarea value={content} onChange={(e) => setContent(e.target.value)} placeholder="Initial content (optional)" aria-label="File content" rows={4} className={`${INPUT} resize-y`} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreating(false)} className={BTN_GHOST}>
              Cancel
            </button>
            <button type="submit" disabled={saving || !name.trim()} className={BTN_PRIMARY}>
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>Create file</span>
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <Skeleton />
      ) : error ? (
        <ErrorBox message={error} onRetry={() => load(query)} />
      ) : files.length === 0 ? (
        <EmptyBox title="No files found" hint="Create a file or adjust your search." />
      ) : (
        <div className="space-y-2">
          {files.map((f) => (
            <div key={f.id} className={`p-4 ${CARD} flex items-center gap-3`}>
              <FileText className={`w-4 h-4 shrink-0 ${MUTED}`} />
              <div className="min-w-0 flex-1">
                {renamingId === f.id ? (
                  <input
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => submitRename(f)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') submitRename(f);
                      else if (e.key === 'Escape') setRenamingId(null);
                    }}
                    aria-label="New file name"
                    className="w-full bg-white dark:bg-[#171717] px-1.5 py-0.5 rounded-md text-sm border border-accent focus:outline-none"
                  />
                ) : (
                  <p className="text-sm font-medium truncate">{f.name}</p>
                )}
                <p className={`text-xs truncate ${MUTED}`}>
                  {[f.type.split('/').pop(), formatSize(f.size), `Modified ${formatRelativeTime(f.modified)}`]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {f.link && f.link !== '#' && (
                  <a
                    href={f.link}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${f.name} in Drive`}
                    className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRenamingId(f.id);
                    setRenameValue(f.name);
                  }}
                  aria-label={`Rename ${f.name}`}
                  className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Page

export function WorkspacePage() {
  const { googleStatus, refreshGoogleStatus, openSettingsModal } = useAppContext();
  const [tab, setTab] = useState<WsTab>('mail');
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let alive = true;
    refreshGoogleStatus().finally(() => alive && setChecking(false));
    return () => {
      alive = false;
    };
  }, [refreshGoogleStatus]);

  const tabs: { id: WsTab; label: string; icon: typeof Inbox; ok: boolean; service: string }[] = [
    { id: 'mail', label: 'Mail', icon: Inbox, ok: googleStatus.gmail, service: 'Gmail' },
    { id: 'calendar', label: 'Calendar', icon: CalendarIcon, ok: googleStatus.calendar, service: 'Calendar' },
    { id: 'drive', label: 'Drive', icon: FolderOpen, ok: googleStatus.drive, service: 'Drive' },
  ];
  const current = tabs.find((t) => t.id === tab)!;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Workspace</h1>
          <p className={`text-sm ${MUTED}`}>
            Your Gmail, Google Calendar, and Drive in one place
            {googleStatus.connected && googleStatus.email ? ` (${googleStatus.email})` : ''}.
          </p>
        </div>

        {checking && !googleStatus.connected ? (
          <Skeleton rows={2} />
        ) : !googleStatus.connected ? (
          <div className={`p-10 ${CARD} text-center space-y-3`}>
            <p className="text-sm font-medium">Connect Google in Settings</p>
            <p className={`text-xs ${MUTED}`}>
              Link your Google account to read mail, manage events, and browse Drive files.
            </p>
            <button type="button" onClick={() => openSettingsModal('integrations')} className={BTN_PRIMARY}>
              Open Settings
            </button>
          </div>
        ) : (
          <>
            <div
              role="tablist"
              aria-label="Workspace sections"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]"
            >
              {tabs.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                      tab === t.id
                        ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                        : MUTED
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                    {!t.ok && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="Permission missing" />}
                  </button>
                );
              })}
            </div>

            <div role="tabpanel">
              {!current.ok ? (
                <ScopeMissing service={current.service} />
              ) : tab === 'mail' ? (
                <MailTab />
              ) : tab === 'calendar' ? (
                <CalendarTab />
              ) : (
                <DriveTab />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
