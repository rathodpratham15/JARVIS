import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Clock, Loader2, Monitor, Play, ShieldAlert, Square, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { SafeImage } from '../components/common/SafeImage';
import { api } from '../lib/api';
import { LiveScreen } from '../components/ops/LiveScreen';
import { DesktopConnectCard } from '../components/ops/DesktopConnectCard';
import { purgeComputerUseTask } from '../lib/apiOps';
import { formatRelativeTime } from '../lib/utils';
import type { ComputerUseTask } from '../types';

const PRESETS = [
  'Open terminal and run system diagnostics',
  'Open browser and search today’s top AI news',
  'Take a screenshot and describe what is currently on screen',
];

export function ComputerUsePage() {
  const [hasPermission, setHasPermission] = useState<boolean>(false);
  const [checkingPerm, setCheckingPerm] = useState(true);
  const [tasks, setTasks] = useState<ComputerUseTask[]>([]);
  const [activeTask, setActiveTask] = useState<ComputerUseTask | null>(null);
  const [goal, setGoal] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [countdown, setCountdown] = useState<number>(120);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const logEndRef = useRef<HTMLDivElement>(null);

  const loadInitial = useCallback(async () => {
    setCheckingPerm(true);
    try {
      const [permRes, cuRes] = await Promise.all([
        api.listPermissions(),
        api.listComputerUseTasks(),
      ]);
      const cuPerm = permRes.permissions.find((p) => p.id === 'computer_use');
      setHasPermission(Boolean(cuPerm?.granted));
      setTasks(cuRes.tasks);
      setActiveTask((current) => current ?? (cuRes.tasks.length > 0 ? cuRes.tasks[0] : null));
    } catch {
      toast.error('Failed to load Computer Use workspace.');
    } finally {
      setCheckingPerm(false);
    }
  }, []);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  // Poll active task every 1.5s while pending, running, or awaiting_confirmation
  useEffect(() => {
    if (
      !activeTask ||
      (activeTask.status !== 'running' &&
        activeTask.status !== 'pending' &&
        activeTask.status !== 'awaiting_confirmation')
    ) {
      return;
    }
    const interval = setInterval(async () => {
      try {
        const updated = await api.getComputerUseTask(activeTask.id);
        setActiveTask(updated);
        setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      } catch {
        // Ignore transient poll error
      }
    }, 1500);
    return () => clearInterval(interval);
  }, [activeTask?.id, activeTask?.status]);

  // 120s countdown timer when status === 'awaiting_confirmation'
  useEffect(() => {
    if (activeTask?.status !== 'awaiting_confirmation' || !activeTask.pending_confirmation) {
      setCountdown(120);
      return;
    }
    const initialSecs = activeTask.pending_confirmation.expires_in_seconds ?? 120;
    const requestedAt = activeTask.pending_confirmation.requested_at
      ? new Date(activeTask.pending_confirmation.requested_at).getTime()
      : Date.now();

    const computeLeft = () => {
      const elapsed = Math.floor((Date.now() - requestedAt) / 1000);
      return Math.max(0, initialSecs - Math.max(0, elapsed));
    };
    setCountdown(computeLeft());

    const timer = setInterval(() => {
      setCountdown(computeLeft());
    }, 1000);
    return () => clearInterval(timer);
  }, [
    activeTask?.id,
    activeTask?.status,
    activeTask?.pending_confirmation?.requested_at,
    activeTask?.pending_confirmation?.expires_in_seconds,
  ]);

  useEffect(() => {
    // Scroll only the log box. scrollIntoView would also scroll the whole page.
    const box = logEndRef.current?.parentElement;
    box?.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }, [activeTask?.actions.length]);

  // The approval card is on this tab, but the user is usually looking at the app being
  // controlled. Nudge them: a system notification, a flashing tab title and a short beep.
  useEffect(() => {
    if (activeTask?.status !== 'awaiting_confirmation') return;
    const baseTitle = document.title;
    let notification: Notification | undefined;
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        notification = new Notification('SAKHA needs your approval', {
          body: activeTask.pending_confirmation?.reason || 'Approve or deny the next action.',
          requireInteraction: true,
        });
        notification.onclick = () => window.focus();
      } catch {
        /* some browsers only allow notifications from a service worker */
      }
    }
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      osc.connect(ctx.destination);
      osc.frequency.value = 880;
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch {
      /* autoplay policy may block it; the other cues still work */
    }
    let on = false;
    const flash = setInterval(() => {
      on = !on;
      document.title = on ? '⚠ Approval needed – SAKHA' : baseTitle;
    }, 800);
    return () => {
      clearInterval(flash);
      document.title = baseTitle;
      notification?.close();
    };
  }, [activeTask?.id, activeTask?.status]);

  const handleExecute = async () => {
    if (!goal.trim() || !hasPermission) return;
    // Needs a user gesture, so ask now while we have one.
    if ('Notification' in window && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
    setSubmitting(true);
    try {
      const created = await api.startComputerUse(goal.trim());
      setActiveTask(created);
      setTasks((prev) => [created, ...prev]);
      setGoal('');
      toast.info('Computer Use session started.');
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Failed to start Computer Use.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDecision = async (approved: boolean) => {
    if (!activeTask) return;
    setConfirming(true);
    try {
      const updated = await api.confirmComputerUse(activeTask.id, approved);
      setActiveTask(updated);
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      toast.info(approved ? 'Desktop action approved — resuming.' : 'Desktop action denied.');
    } catch {
      toast.error('Failed to submit confirmation decision.');
    } finally {
      setConfirming(false);
    }
  };

  const handleCancelActive = async () => {
    if (!activeTask) return;
    const isActive =
      activeTask.status === 'running' ||
      activeTask.status === 'pending' ||
      activeTask.status === 'awaiting_confirmation';
    if (!isActive) return;

    try {
      const cancelled = await api.cancelComputerUseTask(activeTask.id);
      if (cancelled) {
        setActiveTask(cancelled);
        setTasks((prev) => prev.map((t) => (t.id === cancelled.id ? cancelled : t)));
      } else {
        setTasks((prev) => prev.filter((t) => t.id !== activeTask.id));
        setActiveTask(null);
      }
      toast.info('Computer Use session cancelled.');
    } catch {
      toast.error('Unable to cancel Computer Use session.');
    }
  };

  const handleGrantNow = async () => {
    try {
      await api.updatePermission('computer_use', true);
      setHasPermission(true);
      toast.success('Granted computer_use permission.');
    } catch {
      toast.error('Unable to update permission.');
    }
  };

  const isBusy =
    activeTask?.status === 'running' ||
    activeTask?.status === 'pending' ||
    activeTask?.status === 'awaiting_confirmation';

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Computer Use</h1>
          <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
            Observe your desktop display and automate mouse clicks, keystrokes, and hotkeys.
          </p>
        </div>

        <DesktopConnectCard />

        {/* High-risk capability notice */}
        <div className="p-4 rounded-2xl border border-amber-500/35 bg-amber-500/10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#0d0d0d] dark:text-[#ececec]">
                High-risk capability — requires the <code className="font-mono">computer_use</code>{' '}
                permission
              </p>
              <p className="text-xs text-[#404040] dark:text-[#d4d4d4]">
                Computer Use can control your active desktop session. Sensitive steps pause for
                explicit human approval before running.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!checkingPerm && !hasPermission && (
              <button
                type="button"
                onClick={handleGrantNow}
                className="px-4 py-1.5 text-xs font-medium rounded-full bg-amber-600 hover:bg-amber-500 text-white whitespace-nowrap"
              >
                Enable computer_use
              </button>
            )}
            <Link
              to="/permissions"
              className="text-xs font-medium text-accent hover:underline whitespace-nowrap"
            >
              Manage permissions
            </Link>
          </div>
        </div>

        {/* Blocking inline confirmation gate */}
        {activeTask?.status === 'awaiting_confirmation' && activeTask.pending_confirmation && (
          <div
            role="alert"
            className="p-5 rounded-2xl border-2 border-amber-500/50 bg-amber-500/10 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <span className="text-sm font-semibold">
                  Confirmation required before continuing
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                <Clock className="w-3.5 h-3.5" />
                <span>{countdown}s remaining</span>
              </span>
            </div>

            <p className="text-sm text-[#0d0d0d] dark:text-[#ececec]">
              <span className="font-semibold">SAKHA wants to:</span>{' '}
              {activeTask.pending_confirmation.reason}
            </p>

            {activeTask.pending_confirmation.text && (
              <pre className="p-2.5 rounded-xl bg-white/80 dark:bg-[#171717] border border-black/10 dark:border-white/10 font-mono text-xs overflow-x-auto">
                <code>{activeTask.pending_confirmation.text}</code>
              </pre>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={confirming || countdown === 0}
                onClick={() => handleConfirmDecision(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
              >
                {confirming ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Approve</span>
              </button>
              <button
                type="button"
                disabled={confirming}
                onClick={() => handleConfirmDecision(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-red-600 hover:bg-red-500 text-white disabled:opacity-50"
              >
                <X className="w-3.5 h-3.5" />
                <span>Deny</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Agent Display */}
          <div className="lg:col-span-7 space-y-3">
            <div className="rounded-2xl overflow-hidden bg-[#171717] border border-black/10 dark:border-white/10">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 text-xs text-[#d4d4d4]">
                <span className="font-medium flex items-center gap-2">
                  <Monitor className="w-3.5 h-3.5 text-accent" />
                  <span>Agent display</span>
                </span>
                <span className="tabular-nums text-[#9b9b9b]">
                  Steps: {activeTask?.step_count ?? 0} · Status:{' '}
                  {activeTask?.status?.replace('_', ' ') ?? 'idle'}
                </span>
              </div>

              <div className="aspect-video w-full bg-[#111111] flex items-center justify-center relative">
                {activeTask?.screenshot_url ? (
                  <SafeImage
                    src={activeTask.screenshot_url}
                    alt="Latest desktop agent frame"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="p-8 text-center font-mono text-xs text-[#9b9b9b] space-y-2">
                    <p>sakha@desktop:~$ awaiting display stream</p>
                    <p>Execute a desktop goal to capture frames and inspect live actions.</p>
                  </div>
                )}
              </div>
            </div>

            {activeTask?.final_result && (
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
                <span className="font-semibold">Result:</span> {activeTask.final_result}
              </div>
            )}

            {activeTask?.error && (
              <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/25 text-xs text-red-600 dark:text-red-300">
                <span className="font-semibold">Halted:</span> {activeTask.error}
              </div>
            )}

            {/* Task History */}
            <div className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-2.5">
              <h2 className="text-sm font-semibold">Session history</h2>
              {tasks.length === 0 ? (
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  No desktop sessions recorded yet.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {tasks.map((t) => (
                    <div
                      key={t.id}
                      onClick={() => setActiveTask(t)}
                      className={`flex items-center justify-between gap-3 p-2.5 rounded-xl cursor-pointer border ${
                        activeTask?.id === t.id
                          ? 'border-accent bg-accent/10'
                          : 'border-transparent hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">{t.goal}</p>
                        <p className="text-[11px] text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                          {t.status.replace('_', ' ')} · {t.step_count} steps ·{' '}
                          {formatRelativeTime(t.created_at)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteId(t.id);
                        }}
                        aria-label="Delete session"
                        className="p-1.5 rounded-lg text-[#676767] hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Goal Input + Action Log */}
          <div className="lg:col-span-5 space-y-4">
            <div className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3">
              <label className="block text-sm font-semibold">Desktop goal</label>
              <textarea
                rows={3}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleExecute();
                  }
                }}
                placeholder="Describe what SAKHA should do on the computer (Cmd+Enter to execute)…"
                className="w-full resize-none px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
              />

              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setGoal(p)}
                    className="text-left text-xs px-3 py-1.5 rounded-xl bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[#404040] dark:text-[#d4d4d4]"
                  >
                    {p}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={!hasPermission || submitting || !goal.trim() || isBusy}
                  onClick={handleExecute}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-40"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4" />
                  )}
                  <span>Execute</span>
                </button>

                {isBusy && (
                  <button
                    type="button"
                    onClick={handleCancelActive}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium bg-red-600 hover:bg-red-500 text-white"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
            </div>

            {/* Action Log */}
            <div className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Action log</h2>
                {isBusy && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-accent">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>
                      {activeTask?.status === 'awaiting_confirmation'
                        ? 'Awaiting confirmation'
                        : 'Polling 1.5s'}
                    </span>
                  </span>
                )}
              </div>

              <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
                {!activeTask || activeTask.actions.length === 0 ? (
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b] py-6 text-center">
                    Actions (click, double_click, type, key, hotkey, scroll, screenshot, done, fail)
                    will stream here.
                  </p>
                ) : (
                  activeTask.actions.map((act) => (
                    <div
                      key={act.step}
                      className="p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-medium text-accent">
                          #{act.step} · {act.type}
                        </span>
                        <span className="text-[11px] text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                          {formatRelativeTime(act.timestamp)}
                        </span>
                      </div>
                      <p className="text-[#0d0d0d] dark:text-[#ececec]">{act.detail}</p>
                      {(act.result || act.reason) && (
                        <p
                          className={`text-[11px] ${
                            act.type === 'fail'
                              ? 'text-red-500'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {act.result || act.reason}
                        </p>
                      )}
                    </div>
                  ))
                )}
                <div ref={logEndRef} />
              </div>
            </div>
          </div>
        </div>

        <LiveScreen hasPermission={hasPermission} latestFrame={activeTask?.screenshot_url} />
      </div>

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete desktop session?"
        description="This deletes the recorded action log and screenshot reference."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteId) return;
          const target = tasks.find((t) => t.id === deleteId);
          const finished =
            !target || !['running', 'pending', 'awaiting_confirmation'].includes(target.status);
          try {
            if (finished) {
              // Finished sessions are permanently purged; plain DELETE only cancels.
              await purgeComputerUseTask(deleteId);
              await api.deleteComputerUseTask(deleteId);
            } else {
              await api.cancelComputerUseTask(deleteId);
            }
          } catch {
            toast.error('Failed to delete session.');
            setDeleteId(null);
            return;
          }
          setTasks((prev) => prev.filter((t) => t.id !== deleteId));
          if (activeTask?.id === deleteId) setActiveTask(null);
          setDeleteId(null);
          toast.success('Deleted session.');
        }}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}
