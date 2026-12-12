import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  Pencil,
  Send,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { MarkdownRenderer } from '../components/chat/MarkdownRenderer';
import { OpenAllLinks } from '../components/chat/OpenAllLinks';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { getTaskRaw } from '../lib/apiChatExtras';
import { formatRelativeTime, humanizeTaskStep } from '../lib/utils';
import type { AgentTask, TaskStatus } from '../types';

const PRESETS = [
  {
    label: 'Web news summary note',
    goal: 'Scan top technology and AI news sources today and save a concise summary note.',
  },
  {
    label: 'Quantum computing research',
    goal: 'Research recent breakthroughs in fault-tolerant quantum computing and compile key metrics.',
  },
  {
    label: 'Trending GitHub repos',
    goal: 'Find today’s top trending open-source GitHub repositories in AI and TypeScript.',
  },
  {
    label: 'Company news report',
    goal: 'Compile a brief on recent announcements and hiring activity for this company: ',
  },
];

type FilterTab = 'all' | 'running' | 'done' | 'pending' | 'failed' | 'cancelled';
const PAGE_SIZE = 5;

/**
 * "N/8" is steps used out of a ceiling, not progress. Show the ceiling only while
 * it still matters (not finished yet) or when it was hit; a finished task just
 * reports how many steps it took.
 */
function stepsLabel(used: number, max: number, status: TaskStatus): string {
  if (status === 'running' || status === 'pending') return `${used}/${max} steps`;
  if (used >= max) return `${used}/${max} steps (limit reached)`;
  return `${used} ${used === 1 ? 'step' : 'steps'}`;
}

export function TasksPage() {
  const { refreshBadges } = useAppContext();

  const [goal, setGoal] = useState('');
  const [dispatching, setDispatching] = useState(false);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const loadTasks = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const list = await api.listTasks();
      setTasks(list);
      refreshBadges();
    } catch {
      if (!silent) setError('Could not load agent tasks.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [refreshBadges]);

  useEffect(() => {
    loadTasks(false);
    const interval = setInterval(() => loadTasks(true), 10_000);
    return () => clearInterval(interval);
  }, [loadTasks]);

  // Refresh a single task from GET /api/tasks/<id> when it is expanded
  const refreshTask = async (id: string) => {
    setRefreshingId(id);
    try {
      const raw = await getTaskRaw(id);
      if (!raw) return;
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t;
          const status = String(raw.status || t.status);
          const steps = Array.isArray(raw.steps)
            ? (raw.steps as Record<string, unknown>[]).map((st, i) => ({
                step: typeof st.step === 'number' ? st.step : i + 1,
                tool: String(st.tool ?? st.action ?? ''),
                args: (st.args ?? st.arguments ?? {}) as Record<string, unknown>,
                result:
                  typeof st.result === 'string' ? st.result : st.result ? JSON.stringify(st.result) : '',
              }))
            : t.steps;
          return {
            ...t,
            status: (['pending', 'running', 'done', 'failed', 'cancelled'].includes(status)
              ? status
              : t.status) as TaskStatus,
            steps,
            final_answer: typeof raw.final_answer === 'string' ? raw.final_answer : t.final_answer,
          };
        })
      );
    } catch {
      /* silent: list polling still keeps data fresh */
    } finally {
      setRefreshingId(null);
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim()) return;
    setDispatching(true);
    try {
      await api.createTask(goal.trim());
      setGoal('');
      toast.success('Background agent task dispatched.');
      await loadTasks(true);
    } catch {
      toast.error('Failed to dispatch task.');
    } finally {
      setDispatching(false);
    }
  };

  const filtered = tasks.filter((t) => {
    if (filter === 'all') return true;
    return t.status === filter;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const statusTone = (status: TaskStatus) => {
    if (status === 'done') return 'text-emerald-600 dark:text-emerald-400';
    if (status === 'running') return 'text-accent';
    if (status === 'failed') return 'text-red-500';
    if (status === 'cancelled') return 'text-[#676767] dark:text-[#9b9b9b]';
    return 'text-amber-500';
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Agent Tasks</h1>
          <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
            Dispatch autonomous background research and multi-step tool jobs. Auto-refreshes every 10s.
          </p>
        </div>

        {/* Launch Box */}
        <form
          onSubmit={handleDispatch}
          className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3"
        >
          <textarea
            rows={3}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Describe a goal for a background agent to execute autonomously…"
            className="w-full resize-none px-4 py-3 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setGoal(p.goal)}
                  className="px-3 py-1.5 text-xs rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[#404040] dark:text-[#d4d4d4] whitespace-nowrap"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={dispatching || !goal.trim()}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50 whitespace-nowrap"
            >
              {dispatching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>Dispatch</span>
            </button>
          </div>
        </form>

        {/* Filter Tabs */}
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a] overflow-x-auto">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'running', label: 'Running' },
                { id: 'done', label: 'Completed' },
                { id: 'pending', label: 'Pending' },
                { id: 'failed', label: 'Failed' },
                { id: 'cancelled', label: 'Cancelled' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id);
                  setPage(1);
                }}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                    : 'text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-[#676767] dark:text-[#9b9b9b] tabular-nums">
            {filtered.length} {filtered.length === 1 ? 'task' : 'tasks'}
          </span>
        </div>

        {/* Queue */}
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-24 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between gap-4">
            <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
            <button
              type="button"
              onClick={() => loadTasks(false)}
              className="px-3.5 py-1.5 text-xs font-medium rounded-full bg-red-600 text-white"
            >
              Retry
            </button>
          </div>
        ) : paged.length === 0 ? (
          <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-2.5">
            <svg
              className="w-12 h-12 mx-auto text-[#676767] dark:text-[#9b9b9b] opacity-60"
              viewBox="0 0 48 48"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <rect x="8" y="10" width="32" height="28" rx="6" />
              <path d="M16 20h16M16 26h10M16 32h12" strokeLinecap="round" />
            </svg>
            <p className="text-sm font-medium">No tasks in this view</p>
            <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
              Use the launch box above or pick a preset to dispatch a background agent.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {paged.map((task) => {
              const isOpen = Boolean(expanded[task.id]);
              const stepPct =
                task.max_steps && task.max_steps > 0
                  ? Math.min(95, Math.max(12, Math.round((task.steps.length / task.max_steps) * 100)))
                  : undefined;
              const pct =
                task.status === 'done'
                  ? 100
                  : task.status === 'failed' || task.status === 'cancelled'
                    ? 100
                    : task.progress ?? stepPct ?? (task.status === 'running' ? 45 : 10);

              return (
                <div
                  key={task.id}
                  className="rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 overflow-hidden"
                >
                  <div className="p-4 flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#676767] dark:text-[#9b9b9b]">
                        <span className="font-mono">{task.id}</span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-medium capitalize ${statusTone(task.status)}`}>
                          {task.status === 'done' ? 'Completed' : task.status}
                        </span>
                        {task.max_steps ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {stepsLabel(task.steps.length, task.max_steps, task.status)}
                            </span>
                          </>
                        ) : null}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatRelativeTime(task.created_at)}</span>
                      </div>

                      {renamingId === task.id ? (
                        <input
                          autoFocus
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onBlur={async () => {
                            if (renameText.trim()) {
                              await api.renameTask(task.id, renameText.trim());
                              setTasks((prev) =>
                                prev.map((t) =>
                                  t.id === task.id ? { ...t, label: renameText.trim() } : t
                                )
                              );
                            }
                            setRenamingId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="w-full max-w-md px-2.5 py-1 text-sm rounded-lg bg-white dark:bg-[#171717] border border-accent focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (!expanded[task.id]) void refreshTask(task.id);
                            setExpanded((prev) => ({ ...prev, [task.id]: !prev[task.id] }));
                          }}
                          className="flex items-center gap-2 text-left text-sm font-semibold hover:text-accent"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 shrink-0" />
                          )}
                          <span className="truncate">{task.label}</span>
                        </button>
                      )}

                      <div className="w-full max-w-md h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full transition-[width] duration-300 ${
                            task.status === 'failed'
                              ? 'bg-red-500'
                              : task.status === 'cancelled'
                                ? 'bg-[#676767]/50'
                              : task.status === 'done'
                                ? 'bg-emerald-500'
                                : 'bg-accent'
                          }`}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(task.id);
                          setRenameText(task.label);
                        }}
                        aria-label={`Rename ${task.label}`}
                        className="p-2 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteId(task.id)}
                        aria-label={`Delete ${task.label}`}
                        className="p-2 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:text-red-500 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="px-4 pb-4 pt-2 border-t border-black/10 dark:border-white/10 space-y-4">
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b] flex items-center gap-2">
                        <span>Goal: {task.goal}</span>
                        {refreshingId === task.id && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                      </p>

                      {task.steps.length > 0 && (
                        <div className="space-y-1.5">
                          <h3 className="text-xs font-semibold text-[#676767] dark:text-[#9b9b9b]">
                            Execution steps
                          </h3>
                          <ol className="space-y-1.5">
                            {task.steps.map((s) => (
                              <li
                                key={s.step}
                                className="flex items-start gap-2.5 text-xs text-[#0d0d0d] dark:text-[#ececec]"
                              >
                                <span className="font-mono text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                                  {s.step}.
                                </span>
                                <span>{humanizeTaskStep(s.tool, s.args, s.result)}</span>
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {task.final_answer && (
                        <div className="p-4 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10">
                          <h3 className="text-xs font-semibold text-[#676767] dark:text-[#9b9b9b] mb-2">
                            Final answer
                          </h3>
                          <MarkdownRenderer content={task.final_answer} />
                          <OpenAllLinks content={task.final_answer} />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination (by 5) */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-[#676767] dark:text-[#9b9b9b] tabular-nums">
              Page {safePage} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete task?"
        description="This removes the agent task record and its execution steps."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteId) return;
          try {
            await api.deleteTask(deleteId);
            setTasks((prev) => prev.filter((t) => t.id !== deleteId));
            refreshBadges();
            toast.success('Task deleted.');
          } catch {
            toast.error('Unable to delete task.');
          } finally {
            setDeleteId(null);
          }
        }}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}
