import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Play,
  Plus,
  Timer,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { formatDateTime, formatRelativeTime } from '../lib/utils';
import type { PriorityLevel, ReminderItem, ScheduledJob, TimerItem } from '../types';

const FREQUENCY_PRESETS = [
  'every 15 minutes',
  'every 30 minutes',
  'every 1 hours',
  'every 6 hours',
  'every day at 09:00',
  'every day at 20:00',
  'every monday at 09:00',
  'every month on the 1st at 09:00',
  'every month on the 15th at 09:00',
  'every year on january 1st at 09:00',
  'Custom…',
];

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function playTestChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.11 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.3);
    });
  } catch {
    // Ignore audio context restriction
  }
}

function formatTimerClock(secs: number): string {
  const clamped = Math.max(0, Math.floor(secs));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function SchedulesPage() {
  const { refreshBadges } = useAppContext();

  const [section, setSection] = useState<'agents' | 'reminders'>('agents');

  // Scheduled agents state
  const [jobs, setJobs] = useState<ScheduledJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedResults, setExpandedResults] = useState<Record<string, boolean>>({});
  const [deleteId, setDeleteId] = useState<string | null>(null);

  // Side sheet state (scheduled agent)
  const [sheetOpen, setSheetOpen] = useState(false);
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [freq, setFreq] = useState(FREQUENCY_PRESETS[4]);
  const [customExpr, setCustomExpr] = useState('');
  const [creating, setCreating] = useState(false);

  // Reminders & Timers state
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [timers, setTimers] = useState<TimerItem[]>([]);
  const [remTitle, setRemTitle] = useState('');
  const [remTime, setRemTime] = useState(() =>
    toDatetimeLocalValue(new Date(Date.now() + 60 * 60_000))
  );
  const [remPriority, setRemPriority] = useState<PriorityLevel>('medium');
  const [creatingRem, setCreatingRem] = useState(false);
  const [deleteRemId, setDeleteRemId] = useState<string | null>(null);

  const loadJobs = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const [res, remList, timerList] = await Promise.all([
          api.listSchedules(),
          api.listReminders().catch(() => []),
          api.listTimers().catch(() => []),
        ]);
        setJobs(res.jobs);
        setReminders(remList);
        setTimers(timerList);
        refreshBadges();
      } catch {
        if (!silent) setError('Unable to load scheduled agents.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [refreshBadges]
  );

  useEffect(() => {
    loadJobs(false);
    const interval = setInterval(() => loadJobs(true), 30_000);
    return () => clearInterval(interval);
  }, [loadJobs]);

  // Tick active timers smoothly every second
  useEffect(() => {
    if (timers.every((t) => t.status !== 'running')) return;
    const t = setInterval(() => {
      setTimers((prev) =>
        prev.map((item) =>
          item.status === 'running' && item.remaining_seconds > 0
            ? {
                ...item,
                remaining_seconds: item.remaining_seconds - 1,
                status: item.remaining_seconds - 1 <= 0 ? 'done' : 'running',
              }
            : item
        )
      );
    }, 1000);
    return () => clearInterval(t);
  }, [timers.length]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const expr = freq === 'Custom…' ? customExpr.trim() : freq;
    if (!name.trim() || !goal.trim() || !expr) return;
    setCreating(true);
    try {
      const created = await api.createSchedule({
        name: name.trim(),
        goal: goal.trim(),
        schedule_expr: expr,
        enabled: true,
      });
      setJobs((prev) => [created, ...prev]);
      setName('');
      setGoal('');
      setCustomExpr('');
      setSheetOpen(false);
      refreshBadges();
      toast.success(`Scheduled "${created.name}".`);
    } catch {
      toast.error('Failed to create scheduled agent.');
    } finally {
      setCreating(false);
    }
  };

  const handleCreateReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remTitle.trim() || !remTime) return;
    setCreatingRem(true);
    try {
      const targetIso = new Date(remTime).toISOString();
      await api.createReminder({
        title: remTitle.trim(),
        target_time: targetIso,
        priority: remPriority,
      });
      setRemTitle('');
      const refreshed = await api.listReminders().catch(() => []);
      setReminders(refreshed);
      refreshBadges();
      toast.success('Reminder scheduled.');
    } catch {
      toast.error('Unable to create reminder.');
    } finally {
      setCreatingRem(false);
    }
  };

  const applyTimePreset = (kind: '15m' | '1h' | '4h' | 'tomorrow9') => {
    const d = new Date();
    if (kind === '15m') d.setMinutes(d.getMinutes() + 15);
    else if (kind === '1h') d.setHours(d.getHours() + 1);
    else if (kind === '4h') d.setHours(d.getHours() + 4);
    else {
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
    }
    setRemTime(toDatetimeLocalValue(d));
  };

  const handleSnoozeReminder = async (rem: ReminderItem) => {
    const nextIso = new Date(
      Math.max(Date.now(), new Date(rem.target_time).getTime()) + 15 * 60_000
    ).toISOString();
    try {
      const updated = await api.updateReminder(rem.id, { target_time: nextIso, dismissed: false });
      setReminders((prev) => prev.map((r) => (r.id === rem.id ? updated : r)));
      toast.info(`Snoozed "${rem.title}" by 15 minutes.`);
    } catch {
      toast.error('Unable to snooze reminder.');
    }
  };

  const handleDismissReminder = async (rem: ReminderItem) => {
    try {
      const updated = await api.updateReminder(rem.id, { dismissed: true });
      setReminders((prev) => prev.map((r) => (r.id === rem.id ? updated : r)));
      refreshBadges();
      toast.success(`Dismissed "${rem.title}".`);
    } catch {
      toast.error('Unable to dismiss reminder.');
    }
  };

  const handleRunNow = async (job: ScheduledJob) => {
    try {
      await api.runScheduleNow(job.id);
      setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, status: 'running' } : j)));
      toast.info(`Running "${job.name}" now…`);
      setTimeout(() => loadJobs(true), 3600);
    } catch {
      toast.error('Failed to trigger run.');
    }
  };

  const statusColor = (status: ScheduledJob['status']) => {
    if (status === 'running') return 'text-accent';
    if (status === 'done') return 'text-emerald-600 dark:text-emerald-400';
    if (status === 'failed') return 'text-red-500';
    return 'text-[#676767] dark:text-[#9b9b9b]';
  };

  const activeReminders = reminders.filter((r) => !r.dismissed);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Schedules &amp; Reminders</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Autonomous background agents, time-sensitive reminders, and countdown timers.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {section === 'agents' ? (
              <button
                type="button"
                onClick={() => setSheetOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>New background agent</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  playTestChime();
                  toast.info('Played reminder chime.');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
              >
                <Volume2 className="w-4 h-4" />
                <span>Test chime</span>
              </button>
            )}
          </div>
        </div>

        {/* Section Tabs */}
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]">
          <button
            type="button"
            onClick={() => setSection('agents')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
              section === 'agents'
                ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                : 'text-[#676767] dark:text-[#9b9b9b]'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            <span>Scheduled agents ({jobs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('reminders')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
              section === 'reminders'
                ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                : 'text-[#676767] dark:text-[#9b9b9b]'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Reminders &amp; Timers ({activeReminders.length})</span>
          </button>
        </div>

        {section === 'agents' ? (
          loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="h-32 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
                />
              ))}
            </div>
          ) : error ? (
            <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between gap-4">
              <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
              <button
                type="button"
                onClick={() => loadJobs(false)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-full bg-red-600 text-white"
              >
                Retry
              </button>
            </div>
          ) : jobs.length === 0 ? (
            <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-2">
              <p className="text-sm font-medium">No scheduled agents yet</p>
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                Create a recurring agent for morning briefings, inbox summaries, or monitoring.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {jobs.map((job) => {
                const expanded = Boolean(expandedResults[job.id]);
                return (
                  <div
                    key={job.id}
                    className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span className={`font-medium capitalize ${statusColor(job.status)}`}>
                            {job.status}
                          </span>
                          <span className="text-[#676767] dark:text-[#9b9b9b]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[#676767] dark:text-[#9b9b9b]">
                            {job.schedule_expr}
                          </span>
                        </div>
                        <h2 className="text-base font-semibold">{job.name}</h2>
                        <p className="text-sm text-[#404040] dark:text-[#d4d4d4]">{job.goal}</p>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={job.enabled}
                        aria-label={`Toggle ${job.name}`}
                        onClick={async () => {
                          const next = !job.enabled;
                          await api.toggleSchedule(job.id, next);
                          setJobs((prev) =>
                            prev.map((j) => (j.id === job.id ? { ...j, enabled: next } : j))
                          );
                          refreshBadges();
                        }}
                        className={`w-11 h-6 rounded-full p-0.5 shrink-0 ${
                          job.enabled ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'
                        }`}
                      >
                        <span
                          className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                            job.enabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-black/10 dark:border-white/10 text-xs text-[#676767] dark:text-[#9b9b9b]">
                      <div className="flex flex-wrap items-center gap-3 tabular-nums">
                        <span>Last run: {formatRelativeTime(job.last_run)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Next run: {job.enabled ? formatDateTime(job.next_run) : 'Paused'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={job.status === 'running'}
                          onClick={() => handleRunNow(job)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[#0d0d0d] dark:text-[#ececec] disabled:opacity-40 whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          <span>Run now</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteId(job.id)}
                          aria-label={`Delete ${job.name}`}
                          className="p-1.5 rounded-lg hover:text-red-500 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {job.last_result && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedResults((prev) => ({ ...prev, [job.id]: !prev[job.id] }))
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-accent"
                        >
                          {expanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          <span>Last result</span>
                        </button>
                        {expanded && (
                          <p className="mt-2 p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-xs text-[#0d0d0d] dark:text-[#ececec] leading-relaxed">
                            {job.last_result}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-6">
            {/* New reminder form */}
            <form
              onSubmit={handleCreateReminder}
              className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3"
            >
              <h2 className="text-sm font-semibold">New reminder</h2>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <input
                  required
                  value={remTitle}
                  onChange={(e) => setRemTitle(e.target.value)}
                  placeholder="What should JARVIS remind you about?"
                  className="sm:col-span-6 px-3.5 py-2 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
                <input
                  type="datetime-local"
                  required
                  value={remTime}
                  onChange={(e) => setRemTime(e.target.value)}
                  className="sm:col-span-4 px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
                <select
                  value={remPriority}
                  onChange={(e) => setRemPriority(e.target.value as PriorityLevel)}
                  aria-label="Reminder priority"
                  className="sm:col-span-2 px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: '15m', label: '+15m' },
                      { id: '1h', label: '+1h' },
                      { id: '4h', label: '+4h' },
                      { id: 'tomorrow9', label: 'Tomorrow 09:00' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyTimePreset(p.id)}
                      className="px-3 py-1 text-xs rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={creatingRem || !remTitle.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{creatingRem ? 'Adding…' : 'Add reminder'}</span>
                </button>
              </div>
            </form>

            {/* Active Timers */}
            {timers.length > 0 && (
              <div className="space-y-2.5">
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <Timer className="w-4 h-4 text-accent" />
                  <span>Active timers</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {timers.map((timer) => (
                    <div
                      key={timer.id}
                      className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-sm font-medium">{timer.label}</p>
                        <p className="text-xs text-[#676767] dark:text-[#9b9b9b] capitalize">
                          {timer.status}
                        </p>
                      </div>
                      <span className="font-mono text-lg font-semibold tabular-nums text-accent">
                        {formatTimerClock(timer.remaining_seconds)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Reminders list */}
            <div className="space-y-2.5">
              <h2 className="text-sm font-semibold">Reminders ({activeReminders.length} active)</h2>
              {activeReminders.length === 0 ? (
                <div className="p-8 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-1.5">
                  <Bell className="w-8 h-8 mx-auto text-[#676767] dark:text-[#9b9b9b] opacity-60" />
                  <p className="text-sm font-medium">No upcoming reminders</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Use the form above or ask JARVIS in chat to set a reminder.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {activeReminders.map((rem) => (
                    <div
                      key={rem.id}
                      className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 text-xs text-[#676767] dark:text-[#9b9b9b]">
                          <span className="capitalize font-medium text-accent">
                            {rem.priority}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatDateTime(rem.target_time)}</span>
                        </div>
                        <p className="text-sm font-semibold">{rem.title}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSnoozeReminder(rem)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15"
                        >
                          <Clock className="w-3 h-3" />
                          <span>Snooze +15m</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDismissReminder(rem)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25"
                        >
                          <Check className="w-3 h-3" />
                          <span>Dismiss</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteRemId(rem.id)}
                          aria-label={`Delete ${rem.title}`}
                          className="p-1.5 rounded-lg text-[#676767] hover:text-red-500 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* New Background Agent Side Sheet */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="New background agent"
          onClick={() => setSheetOpen(false)}
        >
          <form
            onSubmit={handleCreate}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-white dark:bg-[#212121] border-l border-black/10 dark:border-white/10 p-6 flex flex-col justify-between overflow-y-auto"
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">New background agent</h2>
                <button
                  type="button"
                  onClick={() => setSheetOpen(false)}
                  aria-label="Close side sheet"
                  className="p-1.5 rounded-full text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Evening Inbox Digest"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Goal (prompt the agent runs autonomously)
                </label>
                <textarea
                  required
                  rows={4}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder="Check my unread messages, extract action items, and save them to Notes."
                  className="w-full resize-none px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Frequency
                </label>
                <select
                  value={freq}
                  onChange={(e) => setFreq(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10"
                >
                  {FREQUENCY_PRESETS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {freq === 'Custom…' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                    Custom schedule expression
                  </label>
                  <input
                    required
                    value={customExpr}
                    onChange={(e) => setCustomExpr(e.target.value)}
                    placeholder="every tuesday at 14:30"
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                  />
                  <p className="text-[11px] text-[#676767] dark:text-[#9b9b9b] leading-relaxed">
                    Grammar hints: <code className="font-mono">every N minutes/hours</code>,{' '}
                    <code className="font-mono">every day at HH:MM</code>,{' '}
                    <code className="font-mono">every weekday at HH:MM</code>, or cron{' '}
                    <code className="font-mono">0 9 * * 1-5</code>.
                  </p>
                </div>
              )}
            </div>

            <div className="pt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-full border border-black/15 dark:border-white/15"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-5 py-2 text-sm font-medium rounded-full bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
              >
                {creating ? 'Creating…' : 'Create agent'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete scheduled agent?"
        description="This stops all future runs for this background schedule."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteId) return;
          try {
            await api.deleteSchedule(deleteId);
            setJobs((prev) => prev.filter((j) => j.id !== deleteId));
            refreshBadges();
            toast.success('Schedule deleted.');
          } catch {
            toast.error('Failed to delete schedule.');
          } finally {
            setDeleteId(null);
          }
        }}
        onCancel={() => setDeleteId(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteRemId)}
        title="Delete reminder?"
        description="This removes the scheduled reminder permanently."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteRemId) return;
          try {
            await api.deleteReminder(deleteRemId);
            setReminders((prev) => prev.filter((r) => r.id !== deleteRemId));
            refreshBadges();
            toast.success('Reminder deleted.');
          } catch {
            toast.error('Failed to delete reminder.');
          } finally {
            setDeleteRemId(null);
          }
        }}
        onCancel={() => setDeleteRemId(null)}
      />
    </div>
  );
}
