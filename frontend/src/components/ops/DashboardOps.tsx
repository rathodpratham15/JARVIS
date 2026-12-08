import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import {
  formatBytes,
  getDashboardStats,
  getSystemApplications,
  getSystemInfo,
  runQuickCommand,
  type DashboardStats,
  type SystemInfo,
} from '../../lib/apiOps';
import { BTN_PRIMARY, CARD, errMsg, INPUT, InlineError, MUTED, StatTile } from './ui';

export function DashboardKpis() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    getDashboardStats()
      .then(setStats)
      .catch(() => setError(true));
  }, []);

  if (error) return null;
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <StatTile label="Interactions" value={stats ? stats.interactions : '—'} />
      <StatTile label="Notes" value={stats ? stats.notes : '—'} />
      <StatTile label="Plugins" value={stats ? stats.plugins : '—'} />
      <StatTile label="People enrolled" value={stats ? stats.people : '—'} />
    </div>
  );
}

export function QuickCommandBox({ onDone }: { onDone?: () => void }) {
  const [command, setCommand] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<{
    response: string;
    intent?: string | null;
  } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim() || busy) return;
    setBusy(true);
    try {
      const r = await runQuickCommand(command.trim());
      setReply(r);
      setCommand('');
      onDone?.();
    } catch (err) {
      toast.error(errMsg(err, 'Command failed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${CARD} space-y-3`}>
      <h2 className="text-base font-semibold">Quick command</h2>
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="Ask JARVIS anything, e.g. “what's on my calendar today?”"
          className={`${INPUT} flex-1`}
        />
        <button type="submit" disabled={busy || !command.trim()} className={BTN_PRIMARY}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span>Run</span>
        </button>
      </form>
      {reply && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-sm space-y-1">
          {reply.intent && (
            <p className={`text-[11px] uppercase tracking-wide ${MUTED}`}>{reply.intent}</p>
          )}
          <p className="whitespace-pre-wrap leading-relaxed">{reply.response}</p>
        </div>
      )}
    </div>
  );
}

export function SystemInfoPanel() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [apps, setApps] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    Promise.all([getSystemInfo(), getSystemApplications().catch(() => [] as string[])])
      .then(([i, a]) => {
        setInfo(i);
        setApps(a);
      })
      .catch(() => setError('Failed to load system information.'));
  }, []);

  useEffect(load, [load]);

  const rows: [string, string][] = info
    ? [
        ['Host', info.hostname || '—'],
        ['OS', [info.system, info.release].filter(Boolean).join(' ') || '—'],
        ['Architecture', info.machine || '—'],
        ['Python', info.python || '—'],
        ['CPU', `${info.cpu_count ?? '—'} cores · ${Math.round(info.cpu_percent ?? 0)}% used`],
        [
          'Memory',
          `${formatBytes(info.memory_available)} free of ${formatBytes(info.memory_total)}`,
        ],
        ['Disk', `${formatBytes(info.disk_free)} free of ${formatBytes(info.disk_total)}`],
      ]
    : [];

  return (
    <div className={`${CARD} space-y-3`}>
      <h2 className="text-base font-semibold">System information</h2>
      {error ? (
        <InlineError message={error} onRetry={load} />
      ) : !info ? (
        <div className="h-32 rounded-xl bg-black/5 dark:bg-white/10 animate-pulse" />
      ) : (
        <>
          <dl className="divide-y divide-black/5 dark:divide-white/5 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="py-2 flex items-center justify-between gap-3">
                <dt className={MUTED}>{k}</dt>
                <dd className="font-medium tabular-nums text-right">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="pt-1">
            <p className={`text-xs ${MUTED} mb-1.5`}>Installed applications ({apps.length})</p>
            {apps.length === 0 ? (
              <p className={`text-xs ${MUTED}`}>No application list available on this host.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {apps.slice(0, 60).map((a) => (
                  <span
                    key={a}
                    className="px-2.5 py-1 rounded-full text-[11px] bg-black/5 dark:bg-white/10"
                  >
                    {a}
                  </span>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
