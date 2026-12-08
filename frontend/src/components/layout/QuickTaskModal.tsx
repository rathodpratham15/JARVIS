import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bot, Loader2, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../../hooks/useAppContext';
import { api } from '../../lib/api';

const QUICK_PRESETS = [
  'Scan top AI news today and save a concise summary note.',
  'Research recent breakthroughs in quantum computing error correction.',
  'Collect today’s top trending GitHub repositories and save a note.',
  'Compile a news report on a company (name it in your goal).',
];

export function QuickTaskModal() {
  const navigate = useNavigate();
  const { quickTaskOpen, setQuickTaskOpen, refreshBadges } = useAppContext();
  const [goal, setGoal] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!quickTaskOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickTaskOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickTaskOpen, setQuickTaskOpen]);

  if (!quickTaskOpen) return null;

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim()) return;
    setSubmitting(true);
    try {
      await api.createTask(goal.trim());
      setGoal('');
      refreshBadges();
      toast.success('Background agent task dispatched.');
      setQuickTaskOpen(false);
      navigate('/tasks');
    } catch {
      toast.error('Failed to dispatch agent task.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Launch background agent"
      onClick={() => setQuickTaskOpen(false)}
    >
      <form
        onSubmit={handleDispatch}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-[#3b82f6]" />
            <h2 className="text-base font-semibold">Launch background agent</h2>
          </div>
          <button
            type="button"
            onClick={() => setQuickTaskOpen(false)}
            aria-label="Close modal"
            className="p-1.5 rounded-full text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <textarea
          autoFocus
          rows={3}
          required
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="Describe a multi-step goal for JARVIS to execute in the background…"
          className="w-full resize-none px-3.5 py-2.5 text-sm rounded-xl bg-[#f4f4f4] dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6]"
        />

        <div className="flex flex-wrap gap-1.5">
          {QUICK_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setGoal(preset)}
              className="text-left text-xs px-3 py-1.5 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[#404040] dark:text-[#d4d4d4]"
            >
              {preset.slice(0, 38)}…
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={() => {
              setQuickTaskOpen(false);
              navigate('/tasks');
            }}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#3b82f6] hover:underline"
          >
            <span>Open Agent Tasks</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQuickTaskOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-full border border-black/15 dark:border-white/15"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !goal.trim()}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium rounded-full bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Dispatch</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
