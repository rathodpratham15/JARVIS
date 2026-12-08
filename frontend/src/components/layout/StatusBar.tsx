import { useEffect, useState } from 'react';
import { useAppContext } from '../../hooks/useAppContext';
import { api } from '../../lib/api';

/** Slim footer: backend health, running tasks, enabled schedules, due reminders and permission grants. */
export function StatusBar() {
  const { badges, user } = useAppContext();
  const [health, setHealth] = useState<'ok' | 'degraded' | 'offline'>('ok');
  const [perms, setPerms] = useState<{ granted: number; total: number } | null>(null);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    const tick = async () => {
      try {
        const h = await api.getHealth();
        if (alive) setHealth(h.status === 'ok' ? 'ok' : 'degraded');
      } catch {
        if (alive) setHealth('offline');
      }
      try {
        const { permissions } = await api.listPermissions();
        if (alive) setPerms({ granted: permissions.filter((p) => p.granted).length, total: permissions.length });
      } catch {
        // permissions count is optional
      }
    };
    void tick();
    const t = setInterval(tick, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [user]);

  const dot =
    health === 'ok' ? 'bg-emerald-500' : health === 'degraded' ? 'bg-amber-500' : 'bg-red-500';
  const label = health === 'ok' ? 'Online' : health === 'degraded' ? 'Degraded' : 'Offline';

  return (
    <footer className="shrink-0 flex items-center justify-between gap-4 px-4 py-1.5 border-t border-black/10 dark:border-white/10 text-[11px] text-[#676767] dark:text-[#9b9b9b] bg-white dark:bg-[#212121]">
      <span className="inline-flex items-center gap-1.5">
        <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
        {label}
      </span>
      <span className="flex items-center gap-4 tabular-nums">
        <span>{badges.runningTasks} running tasks</span>
        <span className="hidden sm:inline">{badges.activeSchedules} schedules</span>
        <span className="hidden sm:inline">{badges.dueReminders} due reminders</span>
        {perms && (
          <span className="hidden md:inline">
            {perms.granted}/{perms.total} permissions
          </span>
        )}
      </span>
    </footer>
  );
}
