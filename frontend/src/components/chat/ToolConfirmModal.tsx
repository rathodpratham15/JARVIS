import React, { useEffect } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import type { ToolConfirmationRequest } from '../../types';

interface ToolConfirmModalProps {
  request: ToolConfirmationRequest | null;
  submitting: boolean;
  onDecision: (confirmed: boolean) => void;
}

export function ToolConfirmModal({ request, submitting, onDecision }: ToolConfirmModalProps) {
  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onDecision(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request, submitting, onDecision]);

  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tool-confirm-title"
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 p-6 text-[#0d0d0d] dark:text-[#ececec]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 id="tool-confirm-title" className="text-base font-semibold">
                Confirmation required — {request.tool}
              </h2>
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                Review the action payload before JARVIS executes it.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onDecision(false)}
            aria-label="Deny and close"
            className="p-1.5 rounded-full text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <pre className="mt-4 p-3.5 rounded-xl bg-white shadow-sm dark:bg-[#171717] border border-black/10 dark:border-white/10 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-[#0d0d0d] dark:text-[#ececec]">
          {request.description}
        </pre>

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={() => onDecision(false)}
            className="px-4 py-2 text-sm font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap"
          >
            Deny
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onDecision(true)}
            className="px-5 py-2 text-sm font-medium rounded-full bg-accent hover:bg-accent-hover text-white whitespace-nowrap disabled:opacity-50"
          >
            {submitting ? 'Executing…' : 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}
