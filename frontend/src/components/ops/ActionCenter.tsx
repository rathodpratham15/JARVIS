import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  bulkDeleteActionHistory,
  confirmAction,
  deleteActionHistoryEntry,
  listActionHistory,
  listPendingConfirmations,
  requestControlFiles,
  requestOpenApplication,
  requestSendMessage,
  type SystemAction,
} from '../../lib/apiOps';
import { formatRelativeTime } from '../../lib/utils';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { BTN_OUTLINE, BTN_PRIMARY, CARD, errMsg, INPUT, InlineError, MUTED } from './ui';

const PAGE_SIZE = 10;

function statusTone(status: string) {
  if (status === 'completed') return 'text-emerald-600 dark:text-emerald-400';
  if (status === 'failed') return 'text-red-500';
  if (status === 'cancelled') return 'text-amber-500';
  return 'text-[#3b82f6]';
}

type RequestKind = 'app' | 'files' | 'message';

export function ActionCenter() {
  const [pending, setPending] = useState<SystemAction[]>([]);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);

  const [history, setHistory] = useState<SystemAction[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<SystemAction | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState(false);

  const [kind, setKind] = useState<RequestKind>('app');
  const [appName, setAppName] = useState('');
  const [appArgs, setAppArgs] = useState('');
  const [fileOp, setFileOp] = useState('read');
  const [filePath, setFilePath] = useState('');
  const [fileTarget, setFileTarget] = useState('');
  const [platform, setPlatform] = useState('slack');
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadPending = useCallback(async () => {
    try {
      setPending(await listPendingConfirmations());
      setPendingError(null);
    } catch {
      setPendingError('Failed to load pending confirmations.');
    }
  }, []);

  const loadHistory = useCallback(async (p: number) => {
    try {
      const res = await listActionHistory(PAGE_SIZE, p * PAGE_SIZE);
      setHistory(res.history);
      setTotal(res.total);
      setHistoryError(null);
    } catch {
      setHistoryError('Failed to load action history.');
    }
  }, []);

  useEffect(() => {
    loadPending();
    const t = setInterval(loadPending, 8000);
    return () => clearInterval(t);
  }, [loadPending]);

  useEffect(() => {
    loadHistory(page);
    setSelected(new Set());
  }, [page, loadHistory]);

  const decide = async (a: SystemAction, confirmed: boolean) => {
    setDeciding(a.action_id);
    try {
      await confirmAction(a.action_id, confirmed);
      toast.info(confirmed ? 'Action approved.' : 'Action denied.');
      await Promise.all([loadPending(), loadHistory(page)]);
    } catch (e) {
      toast.error(errMsg(e, 'Failed to submit decision.'));
    } finally {
      setDeciding(null);
    }
  };

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (kind === 'app') {
        const args = appArgs.trim() ? appArgs.trim().split(/\s+/) : [];
        await requestOpenApplication(appName.trim(), args);
        setAppName('');
        setAppArgs('');
      } else if (kind === 'files') {
        await requestControlFiles({
          action: fileOp,
          path: filePath.trim(),
          target_path: fileTarget.trim() || undefined,
        });
        setFilePath('');
        setFileTarget('');
      } else {
        await requestSendMessage({ platform, to: to.trim(), message });
        setTo('');
        setMessage('');
      }
      toast.success('Request queued. Approve it under Pending confirmations.');
      await loadPending();
    } catch (err) {
      toast.error(errMsg(err, 'Request was rejected.'));
    } finally {
      setSubmitting(false);
    }
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allSelected = history.length > 0 && history.every((h) => selected.has(h.action_id));
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const afterDelete = async (removed: number) => {
    // Step back a page if we just emptied the current one.
    const nextPage = page > 0 && history.length <= removed ? page - 1 : page;
    if (nextPage !== page) setPage(nextPage);
    else await loadHistory(page);
  };

  const canSubmit =
    kind === 'app'
      ? Boolean(appName.trim())
      : kind === 'files'
        ? Boolean(filePath.trim())
        : Boolean(to.trim() && message.trim());

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Action Center</h2>
        <p className={`text-sm ${MUTED}`}>
          Host actions such as opening apps, file operations and messages wait here for your
          approval before they run.
        </p>
      </div>

      {/* Pending confirmations */}
      <div className={`${CARD} space-y-3`}>
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold">Pending confirmations ({pending.length})</h3>
          <button type="button" onClick={loadPending} className={BTN_OUTLINE} aria-label="Refresh">
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
        {pendingError ? (
          <InlineError message={pendingError} onRetry={loadPending} />
        ) : pending.length === 0 ? (
          <p className={`text-xs ${MUTED} py-4 text-center`}>Nothing is waiting for approval.</p>
        ) : (
          <div className="space-y-2.5">
            {pending.map((a) => (
              <div
                key={a.action_id}
                className="p-3.5 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 text-sm">
                  <p className="font-medium">
                    <span className="font-mono text-[#3b82f6]">{a.action_type}</span>
                    <span className={MUTED}> · </span>
                    <span className="break-all">{a.target}</span>
                  </p>
                  <p className={`text-[11px] ${MUTED} tabular-nums`}>
                    Requested {formatRelativeTime(a.timestamp)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deciding === a.action_id}
                    onClick={() => decide(a, true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                  >
                    {deciding === a.action_id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    disabled={deciding === a.action_id}
                    onClick={() => decide(a, false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Deny</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Request forms */}
      <form onSubmit={submitRequest} className={`${CARD} space-y-4`}>
        <h3 className="text-base font-semibold">Request an action</h3>
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/5 dark:bg-[#171717]">
          {(
            [
              { id: 'app', label: 'Open application' },
              { id: 'files', label: 'File operation' },
              { id: 'message', label: 'Send message' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setKind(t.id)}
              className={`px-3.5 py-1.5 text-sm font-medium rounded-lg whitespace-nowrap ${
                kind === t.id
                  ? 'bg-white dark:bg-[#2f2f2f] text-[#0d0d0d] dark:text-[#ececec]'
                  : `${MUTED} hover:text-[#0d0d0d] dark:hover:text-[#ececec]`
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {kind === 'app' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder="Application name (e.g. Safari)"
              className={INPUT}
            />
            <input
              value={appArgs}
              onChange={(e) => setAppArgs(e.target.value)}
              placeholder="Arguments (optional, space separated)"
              className={INPUT}
            />
          </div>
        )}
        {kind === 'files' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select value={fileOp} onChange={(e) => setFileOp(e.target.value)} className={INPUT}>
              {['read', 'list', 'create', 'write', 'copy', 'move', 'delete'].map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
            <input
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              placeholder="Path (e.g. ~/Documents/notes.txt)"
              className={`${INPUT} sm:col-span-2`}
            />
            {(fileOp === 'copy' || fileOp === 'move') && (
              <input
                value={fileTarget}
                onChange={(e) => setFileTarget(e.target.value)}
                placeholder="Target path"
                className={`${INPUT} sm:col-span-3`}
              />
            )}
          </div>
        )}
        {kind === 'message' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className={INPUT}
            >
              {['slack', 'whatsapp', 'sms', 'email', 'telegram'].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <input
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="Recipient"
              className={`${INPUT} sm:col-span-2`}
            />
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Message"
              rows={3}
              className={`${INPUT} sm:col-span-3 resize-none`}
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className={`text-xs ${MUTED}`}>Requests are queued and never run until approved.</p>
          <button type="submit" disabled={submitting || !canSubmit} className={BTN_PRIMARY}>
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Queue request</span>
          </button>
        </div>
      </form>

      {/* History */}
      <div className={`${CARD} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold">Action history ({total})</h3>
          <div className="flex items-center gap-2">
            {history.length > 0 && (
              <label className="inline-flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() =>
                    setSelected(allSelected ? new Set() : new Set(history.map((h) => h.action_id)))
                  }
                />
                <span>Select page</span>
              </label>
            )}
            <button
              type="button"
              disabled={selected.size === 0}
              onClick={() => setBulkConfirm(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete selected ({selected.size})</span>
            </button>
          </div>
        </div>

        {historyError ? (
          <InlineError message={historyError} onRetry={() => loadHistory(page)} />
        ) : history.length === 0 ? (
          <p className={`text-xs ${MUTED} py-6 text-center`}>No actions have been recorded.</p>
        ) : (
          <div className="space-y-2">
            {history.map((a) => (
              <div
                key={a.action_id}
                className="p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 flex items-start gap-3"
              >
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={selected.has(a.action_id)}
                  onChange={() => toggle(a.action_id)}
                  aria-label={`Select ${a.action_type} ${a.target}`}
                />
                <div className="min-w-0 flex-1 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium text-[#3b82f6]">{a.action_type}</span>
                    <span className={`font-medium capitalize ${statusTone(a.status)}`}>
                      {a.status}
                    </span>
                  </div>
                  <p className="break-all text-[#0d0d0d] dark:text-[#ececec]">{a.target}</p>
                  {a.error && <p className="text-red-500">{a.error}</p>}
                  <p className={`text-[11px] ${MUTED} tabular-nums`}>
                    {formatRelativeTime(a.timestamp)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(a)}
                  aria-label="Delete entry"
                  className="p-1.5 rounded-lg text-[#676767] hover:text-red-500 hover:bg-red-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between pt-1 text-xs">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className={BTN_OUTLINE}
            >
              Previous
            </button>
            <span className={`${MUTED} tabular-nums`}>
              Page {page + 1} of {pageCount}
            </span>
            <button
              type="button"
              disabled={page + 1 >= pageCount}
              onClick={() => setPage((p) => p + 1)}
              className={BTN_OUTLINE}
            >
              Next
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete history entry?"
        description="This permanently removes the entry from the action log."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await deleteActionHistoryEntry(deleteTarget.action_id);
            toast.success('Entry deleted.');
            await afterDelete(1);
          } catch (e) {
            toast.error(errMsg(e, 'Failed to delete entry.'));
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
      <ConfirmDialog
        open={bulkConfirm}
        title={`Delete ${selected.size} entries?`}
        description="The selected entries will be permanently removed from the action log."
        confirmLabel="Delete all selected"
        destructive
        onConfirm={async () => {
          try {
            const n = await bulkDeleteActionHistory([...selected]);
            toast.success(`Removed ${n} entries.`);
            const removed = selected.size;
            setSelected(new Set());
            await afterDelete(removed);
          } catch (e) {
            toast.error(errMsg(e, 'Bulk delete failed.'));
          }
          setBulkConfirm(false);
        }}
        onCancel={() => setBulkConfirm(false)}
      />
    </section>
  );
}
