import React from 'react';

export const CARD =
  'p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10';
export const INPUT =
  'px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent';
export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50 whitespace-nowrap';
export const BTN_OUTLINE =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50 whitespace-nowrap';
export const MUTED = 'text-[#676767] dark:text-[#9b9b9b]';

export function StatTile({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="p-4 rounded-2xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10">
      <p className={`text-xs ${MUTED}`}>{label}</p>
      <p className="mt-1.5 text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="p-4 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between gap-3">
      <span className="text-sm text-red-600 dark:text-red-300">{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function errMsg(e: unknown, fallback: string): string {
  if (e instanceof Error && e.message) {
    try {
      const p = JSON.parse(e.message) as { error?: string };
      if (p.error) return p.error;
    } catch {
      /* not json */
    }
    return e.message.length < 200 ? e.message : fallback;
  }
  return fallback;
}
