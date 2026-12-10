import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CalendarClock,
  Camera,
  FolderOpen,
  Globe,
  Monitor,
  Shield,
  Terminal,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { api } from '../lib/api';
import { ActionCenter } from '../components/ops/ActionCenter';
import { formatRelativeTime } from '../lib/utils';
import type { PermissionItem, PermissionLedgerEntry, RiskLevel } from '../types';

const PERM_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  system_control: Terminal,
  file_access: FolderOpen,
  web_access: Globe,
  camera_vision: Camera,
  scheduler: CalendarClock,
  computer_use: Monitor,
  reminders: Bell,
};

export function PermissionsPage() {
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [ledger, setLedger] = useState<PermissionLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bulkAction, setBulkAction] = useState<'grant' | 'revoke' | null>(null);

  const loadPermissions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listPermissions();
      setPermissions(res.permissions);
      setLedger(res.ledger || []);
    } catch {
      setError('Failed to load capability permissions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPermissions();
  }, [loadPermissions]);

  const handleToggle = async (perm: PermissionItem) => {
    const previous = perm.granted;
    const next = !previous;
    // Optimistic update
    setPermissions((prev) => prev.map((p) => (p.id === perm.id ? { ...p, granted: next } : p)));
    try {
      await api.updatePermission(perm.id, next);
      const updated = await api.listPermissions();
      if (updated.ledger) setLedger(updated.ledger);
      toast.info(`${perm.label} ${next ? 'granted' : 'revoked'}.`);
    } catch {
      // Rollback on error
      setPermissions((prev) =>
        prev.map((p) => (p.id === perm.id ? { ...p, granted: previous } : p)),
      );
      toast.error(`Failed to update ${perm.label}. Reverted change.`);
    }
  };

  const handleBulkConfirm = async () => {
    if (!bulkAction) return;
    if (bulkAction === 'grant') {
      await api.grantAllPermissions();
      toast.success('All capabilities granted.');
    } else {
      await api.revokeAllPermissions();
      toast.info('All capabilities revoked.');
    }
    setBulkAction(null);
    await loadPermissions();
  };

  const riskTone = (risk: RiskLevel) => {
    if (risk === 'high') return 'text-red-500';
    if (risk === 'medium') return 'text-amber-500';
    return 'text-emerald-600 dark:text-emerald-400';
  };

  const grantedCount = permissions.filter((p) => p.granted).length;
  const highRiskGranted = permissions.filter((p) => p.risk === 'high' && p.granted).length;
  const postureLabel =
    highRiskGranted > 0 ? 'Elevated exposure' : grantedCount === 0 ? 'Locked down' : 'Balanced';

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Permissions</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Control which host and tool capabilities JARVIS is permitted to invoke.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBulkAction('grant')}
              className="px-4 py-2 rounded-full text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
            >
              Grant all
            </button>
            <button
              type="button"
              onClick={() => setBulkAction('revoke')}
              className="px-4 py-2 rounded-full text-xs font-medium border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 whitespace-nowrap"
            >
              Revoke all
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* 7 Capability Cards */}
          <div className="lg:col-span-8 space-y-3">
            {loading ? (
              [1, 2, 3, 4].map((k) => (
                <div
                  key={k}
                  className="h-24 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
                />
              ))
            ) : error ? (
              <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between">
                <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
                <button
                  type="button"
                  onClick={loadPermissions}
                  className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
                >
                  Retry
                </button>
              </div>
            ) : (
              permissions.map((perm) => {
                const Icon = PERM_ICONS[perm.id] || Shield;
                return (
                  <div
                    key={perm.id}
                    className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex items-start justify-between gap-4"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-black/5 dark:bg-white/10 flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5 text-accent" />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-sm font-semibold text-[#0d0d0d] dark:text-[#ececec]">
                            {perm.label}
                          </span>
                          <span className="text-[#676767]" aria-hidden="true">
                            ·
                          </span>
                          <span className={`font-medium capitalize ${riskTone(perm.risk)}`}>
                            {perm.risk} risk
                          </span>
                        </div>
                        <p className="text-xs text-[#676767] dark:text-[#9b9b9b] leading-relaxed">
                          {perm.desc}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={perm.granted}
                      aria-label={`Toggle ${perm.label}`}
                      onClick={() => handleToggle(perm)}
                      className={`w-11 h-6 rounded-full p-0.5 shrink-0 ${
                        perm.granted ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                          perm.granted ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Side Card: Security posture + Invocation ledger */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3">
              <h2 className="text-base font-semibold">Security posture</h2>
              <div className="space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-[#676767] dark:text-[#9b9b9b]">Status</span>
                  <span
                    className={`font-medium ${
                      highRiskGranted > 0
                        ? 'text-amber-500'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {postureLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between tabular-nums">
                  <span className="text-[#676767] dark:text-[#9b9b9b]">Capabilities active</span>
                  <span className="font-medium">
                    {grantedCount} / {permissions.length}
                  </span>
                </div>
                <div className="flex items-center justify-between tabular-nums">
                  <span className="text-[#676767] dark:text-[#9b9b9b]">High-risk active</span>
                  <span className="font-medium">{highRiskGranted}</span>
                </div>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3">
              <h2 className="text-base font-semibold">Invocation ledger</h2>
              {ledger.length === 0 ? (
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b] py-4">
                  No recent capability invocations recorded.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {ledger.map((entry) => (
                    <div
                      key={entry.id}
                      className="p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[#676767] dark:text-[#9b9b9b]">
                          {entry.permission_id}
                        </span>
                        <span
                          className={`font-medium capitalize ${
                            entry.decision === 'allowed'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-500'
                          }`}
                        >
                          {entry.decision}
                        </span>
                      </div>
                      <p className="text-[#0d0d0d] dark:text-[#ececec]">{entry.action}</p>
                      <p className="text-[11px] text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                        {formatRelativeTime(entry.timestamp)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>

        <ActionCenter />
      </div>

      <ConfirmDialog
        open={Boolean(bulkAction)}
        title={bulkAction === 'grant' ? 'Grant all capabilities?' : 'Revoke all capabilities?'}
        description={
          bulkAction === 'grant'
            ? 'This enables high-risk capabilities including Camera Vision and Computer Use.'
            : 'JARVIS will not be able to run tools, schedules, or reminders until re-enabled.'
        }
        confirmLabel={bulkAction === 'grant' ? 'Grant all' : 'Revoke all'}
        destructive={bulkAction === 'revoke'}
        onConfirm={handleBulkConfirm}
        onCancel={() => setBulkAction(null)}
      />
    </div>
  );
}
