import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ToolConfirmModal } from '../chat/ToolConfirmModal';
import { confirmAction, listPendingConfirmations } from '../../lib/apiOps';
import type { SystemAction } from '../../lib/apiOps';

/** Surfaces system actions that need approval (queued by voice, schedules or agents) on any page. */
export function GlobalConfirmations() {
  const [queue, setQueue] = useState<SystemAction[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const poll = useCallback(async () => {
    try {
      setQueue(await listPendingConfirmations());
    } catch {
      // polling is best-effort
    }
  }, []);

  useEffect(() => {
    void poll();
    const t = setInterval(poll, 8000);
    return () => clearInterval(t);
  }, [poll]);

  const current = queue[0];
  if (!current) return null;

  const params = current.parameters ? JSON.stringify(current.parameters) : '';
  const request = {
    action_id: current.action_id,
    tool: current.action_type,
    description: `${current.action_type.replace(/_/g, ' ')}: ${current.target}${params && params !== '{}' ? ` ${params}` : ''}`,
  };

  const decide = async (confirmed: boolean) => {
    setSubmitting(true);
    try {
      await confirmAction(current.action_id, confirmed);
      toast.info(confirmed ? 'Action approved.' : 'Action denied.');
      setQueue((q) => q.filter((a) => a.action_id !== current.action_id));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit decision.');
    } finally {
      setSubmitting(false);
    }
  };

  return <ToolConfirmModal request={request} submitting={submitting} onDecision={decide} />;
}
