import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Clock, Plus, Timer, Trash2, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { listReminderIds } from '../lib/apiChatExtras';
import { formatDateTime, formatRelativeTime, playChime } from '../lib/utils';
import type { ChimeSound, PriorityLevel, ReminderItem, TimerItem } from '../types';

type ReminderTab = 'all' | 'active' | 'due' | 'dismissed';

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatTimer(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function RemindersPage() {
  const { refreshBadges, syncVersion } = useAppContext();

  const [tab, setTab] = useState<ReminderTab>('active');
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [timers, setTimers] = useState<TimerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<string[] | null>(null);
  const [dueIds, setDueIds] = useState<string[] | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  // New alarm form
  const [title, setTitle] = useState('');
  const [dateTime, setDateTime] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000))
  );
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [chime, setChime] = useState<ChimeSound>('Default');
  const [creating, setCreating] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [remList, timerList] = await Promise.all([api.listReminders(), api.listTimers()]);
      setReminders(remList);
      setTimers(timerList);
      refreshBadges();
    } catch {
      setError('Unable to load reminders and timers.');
    } finally {
      setLoading(false);
    }
  }, [refreshBadges]);

  useEffect(() => {
    if (syncVersion.reminders > 0) void loadAll();
  }, [syncVersion.reminders, loadAll]);

  const loadServerFilters = useCallback(async () => {
    const [p, d] = await Promise.all([listReminderIds('pending'), listReminderIds('due')]);
    setPendingIds(p);
    setDueIds(d);
  }, []);

  useEffect(() => {
    loadAll();
    void loadServerFilters();
    const t = setInterval(() => void loadServerFilters(), 30_000);
    return () => clearInterval(t);
  }, [loadAll, loadServerFilters]);

  // Tick running timers locally every second
  useEffect(() => {
    const interval = setInterval(() => {
      setTimers((prev) =>
        prev.map((t) =>
          t.status === 'running' && t.remaining_seconds > 0
            ? { ...t, remaining_seconds: t.remaining_seconds - 1 }
            : t
        )
      );
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const applyPreset = (preset: '15m' | '1h' | '4h' | 'tomorrow') => {
    const d = new Date();
    if (preset === '15m') d.setMinutes(d.getMinutes() + 15);
    else if (preset === '1h') d.setHours(d.getHours() + 1);
    else if (preset === '4h') d.setHours(d.getHours() + 4);
    else {
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
    }
    setDateTime(toLocalDateTimeInput(d));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !dateTime) return;
    setCreating(true);
    try {
      const created = await api.createReminder({
        title: title.trim(),
        target_time: new Date(dateTime).toISOString(),
        priority,
        chime,
      });
      setReminders((prev) => [created, ...prev]);
      setTitle('');
      refreshBadges();
      void loadServerFilters();
      toast.success(`Alarm set: ${created.title}`);
    } catch {
      toast.error('Failed to schedule alarm.');
    } finally {
      setCreating(false);
    }
  };

  const handleSnooze = async (item: ReminderItem) => {
    const nextIso = new Date(
      Math.max(Date.now(), new Date(item.target_time).getTime()) + 15 * 60_000
    ).toISOString();
    const updated = await api.updateReminder(item.id, { target_time: nextIso, dismissed: false });
    setReminders((prev) => prev.map((r) => (r.id === item.id ? updated : r)));
    void loadServerFilters();
    toast.info(`Snoozed "${item.title}" by 15 minutes.`);
  };

  const handleDismiss = async (item: ReminderItem) => {
    const updated = await api.updateReminder(item.id, { dismissed: true });
    setReminders((prev) => prev.map((r) => (r.id === item.id ? updated : r)));
    refreshBadges();
    void loadServerFilters();
    toast.success('Reminder dismissed.');
  };

  const nowMs = Date.now();
  const isPending = (r: ReminderItem) =>
    pendingIds ? pendingIds.includes(r.id) && !r.dismissed : !r.dismissed;
  const isDue = (r: ReminderItem) =>
    dueIds ? dueIds.includes(r.id) : !r.dismissed && new Date(r.target_time).getTime() <= nowMs;
  const pendingCount = reminders.filter(isPending).length;
  const dueCount = reminders.filter(isDue).length;

  const filtered = reminders.filter((r) => {
    if (tab === 'active') return isPending(r);
    if (tab === 'due') return isDue(r);
    if (tab === 'dismissed') return r.dismissed;
    return true;
  });

  const priorityTone = (p: PriorityLevel) => {
    if (p === 'critical') return 'text-red-500';
    if (p === 'high') return 'text-amber-500';
    if (p === 'medium') return 'text-accent';
    return 'text-[#676767] dark:text-[#9b9b9b]';
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Reminders List + Active Timers */}
        <div className="lg:col-span-7 space-y-6">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Reminders</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Scheduled alarms, chimes, and live countdown timers.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'active', label: 'Active', count: pendingCount },
                { id: 'due', label: 'Due', count: dueCount },
                { id: 'dismissed', label: 'Dismissed' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                    : 'text-[#676767] dark:text-[#9b9b9b]'
                }`}
              >
                {t.label}
                {'count' in t && t.count > 0 && (
                  <span
                    className={`ml-1.5 inline-flex min-w-[18px] justify-center rounded-full px-1.5 text-[10px] font-semibold ${
                      t.id === 'due' ? 'bg-red-500 text-white' : 'bg-accent/15 text-accent'
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="space-y-3">
              {[1, 2].map((k) => (
                <div
                  key={k}
                  className="h-24 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
                />
              ))}
            </div>
          ) : error ? (
            <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between">
              <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
              <button
                type="button"
                onClick={loadAll}
                className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
              >
                Retry
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-1.5">
              <p className="text-sm font-medium">No reminders in this tab</p>
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                Create a new alarm on the right with quick presets and chime alerts.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  className="p-4 sm:p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#676767] dark:text-[#9b9b9b]">
                        <span className={`font-medium capitalize ${priorityTone(item.priority)}`}>
                          {item.priority}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatDateTime(item.target_time)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatRelativeTime(item.target_time)}</span>
                        <span aria-hidden="true">·</span>
                        <span>Chime: {item.chime}</span>
                      </div>
                      <h2
                        className={`text-sm font-semibold ${
                          item.dismissed ? 'line-through text-[#676767] dark:text-[#9b9b9b]' : ''
                        }`}
                      >
                        {item.title}
                      </h2>
                    </div>

                    <button
                      type="button"
                      onClick={() => setDeleteId(item.id)}
                      aria-label={`Delete ${item.title}`}
                      className="p-1.5 rounded-lg text-[#676767] hover:text-red-500 hover:bg-red-500/10 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {!item.dismissed && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/5 dark:border-white/5">
                      <button
                        type="button"
                        onClick={() => handleSnooze(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Snooze +15m</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDismiss(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Dismiss</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Active Timers */}
          <div className="space-y-3 pt-2">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Timer className="w-4 h-4 text-accent" />
              <span>Timers</span>
            </h2>
            {timers.length === 0 ? (
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">No active timers.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {timers.map((tm) => (
                  <div
                    key={tm.id}
                    className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{tm.label}</p>
                        <p className="text-xs text-[#676767] dark:text-[#9b9b9b] capitalize">
                          {tm.remaining_seconds <= 0 ? 'done' : tm.status}
                        </p>
                      </div>
                      <span
                        className={`font-mono text-lg font-semibold tabular-nums ${
                          tm.remaining_seconds <= 0 ? 'text-emerald-500' : 'text-accent'
                        }`}
                      >
                        {tm.remaining_seconds <= 0 ? 'Done' : formatTimer(tm.remaining_seconds)}
                      </span>
                    </div>
                    {tm.total_seconds > 0 && (
                      <div className="h-1 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear"
                          style={{
                            width: `${Math.max(0, Math.min(100, (1 - tm.remaining_seconds / tm.total_seconds) * 100))}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: New Alarm Form */}
        <form
          onSubmit={handleCreate}
          className="lg:col-span-5 p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-accent" />
            <h2 className="text-base font-semibold">New alarm</h2>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">Title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Join investor call"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
              Date & time
            </label>
            <input
              type="datetime-local"
              required
              value={dateTime}
              onChange={(e) => setDateTime(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: '15m', label: '+15m' },
                  { id: '1h', label: '+1h' },
                  { id: '4h', label: '+4h' },
                  { id: 'tomorrow', label: 'Tomorrow 09:00' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className="px-2.5 py-1 rounded-full text-xs bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">Chime</label>
              <select
                value={chime}
                onChange={(e) => setChime(e.target.value as ChimeSound)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
              >
                <option value="Default">Default</option>
                <option value="Siren">Siren</option>
                <option value="Pulse">Pulse</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                playChime(chime, `Reminder chime test: ${title || 'JARVIS alarm active.'}`);
                toast.info(`Playing ${chime} chime + TTS.`);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Test chime</span>
            </button>

            <button
              type="submit"
              disabled={creating || !title.trim()}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{creating ? 'Setting…' : 'Set alarm'}</span>
            </button>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete reminder?"
        description="This permanently removes the scheduled alarm."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteId) return;
          await api.deleteReminder(deleteId);
          setReminders((prev) => prev.filter((r) => r.id !== deleteId));
          refreshBadges();
          setDeleteId(null);
          toast.success('Reminder deleted.');
        }}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}
