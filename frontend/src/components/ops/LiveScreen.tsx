import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { getOsScreenshot, getOsScreenSize, osAction, type OsScreenshot } from '../../lib/apiOps';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { BTN_OUTLINE, BTN_PRIMARY, CARD, errMsg, INPUT, MUTED } from './ui';

type ManualAction = 'click' | 'double_click' | 'move' | 'scroll' | 'type' | 'press' | 'hotkey';
const NEEDS_XY: ManualAction[] = ['click', 'double_click', 'move', 'scroll'];

export function LiveScreen({
  hasPermission,
  latestFrame,
}: {
  hasPermission: boolean;
  /** Most recent frame captured by the Computer Use agent; shown until you capture manually. */
  latestFrame?: string;
}) {
  const [shot, setShot] = useState<OsScreenshot | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [capturedAt, setCapturedAt] = useState<Date | null>(null);
  const busyRef = useRef(false);

  const [action, setAction] = useState<ManualAction>('click');
  const [x, setX] = useState('');
  const [y, setY] = useState('');
  const [button, setButton] = useState('left');
  const [clicks, setClicks] = useState('3');
  const [text, setText] = useState('');
  const [key, setKey] = useState('');
  const [keys, setKeys] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const capture = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    try {
      const s = await getOsScreenshot();
      setShot(s);
      setCapturedAt(new Date());
      setError(null);
    } catch (e) {
      setError(errMsg(e, 'Screen capture unavailable on this host.'));
      setAuto(false);
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    getOsScreenSize().then(setSize);
  }, []);

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(capture, 3000);
    return () => clearInterval(t);
  }, [auto, capture]);

  // Use the logical screen size (what mouse coordinates use). On Retina the
  // screenshot itself is 2x larger, so its pixel size would misplace clicks.
  const screenW = size?.width ?? shot?.width;
  const screenH = size?.height ?? shot?.height;
  const previewSrc = shot?.src ?? latestFrame;

  const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!screenW || !screenH) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setX(String(Math.round(((e.clientX - rect.left) / rect.width) * screenW)));
    setY(String(Math.round(((e.clientY - rect.top) / rect.height) * screenH)));
  };

  const buildPayload = (): ({ action: string } & Record<string, unknown>) | null => {
    const p: { action: string } & Record<string, unknown> = { action };
    if (NEEDS_XY.includes(action)) {
      if (x === '' || y === '') return null;
      p.x = Number(x);
      p.y = Number(y);
    }
    if (action === 'click') p.button = button;
    if (action === 'scroll') p.clicks = Number(clicks) || 3;
    if (action === 'type') {
      if (!text) return null;
      p.text = text;
    }
    if (action === 'press') {
      if (!key.trim()) return null;
      p.key = key.trim();
    }
    if (action === 'hotkey') {
      const list = keys
        .split('+')
        .map((k) => k.trim())
        .filter(Boolean);
      if (list.length === 0) return null;
      p.keys = list;
    }
    return p;
  };

  const payload = buildPayload();

  const run = async () => {
    const p = buildPayload();
    if (!p) return;
    setRunning(true);
    try {
      const result = await osAction(p);
      setLastResult(result);
      toast.success('Action sent.');
      await capture();
    } catch (e) {
      toast.error(errMsg(e, 'Desktop action failed.'));
    } finally {
      setRunning(false);
      setConfirmOpen(false);
    }
  };

  return (
    <div className={`${CARD} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Live screen</h2>
          <p className={`text-xs ${MUTED} tabular-nums`}>
            {screenW && screenH ? `${screenW} × ${screenH}` : 'Screen size unknown'}
            {capturedAt
              ? ` · captured ${capturedAt.toLocaleTimeString()}`
              : latestFrame
                ? ' · latest agent frame'
                : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <span>Auto-refresh (3s)</span>
          </label>
          <button type="button" onClick={capture} disabled={loading} className={BTN_OUTLINE}>
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{shot ? 'Refresh' : 'Capture now'}</span>
          </button>
        </div>
      </div>

      {error ? (
        <div className="p-4 rounded-xl border border-red-500/30 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      ) : previewSrc ? (
        <img
          src={previewSrc}
          alt="Live desktop preview"
          onClick={hasPermission ? handleImageClick : undefined}
          className={`w-full rounded-xl border border-black/10 dark:border-white/10 ${
            hasPermission ? 'cursor-crosshair' : ''
          }`}
        />
      ) : (
        <div className="aspect-video rounded-xl border border-dashed border-black/15 dark:border-white/15 flex items-center justify-center text-xs text-[#676767] dark:text-[#9b9b9b]">
          Capture the host screen to preview it here.
        </div>
      )}

      <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-500" />
          <h3 className="text-sm font-semibold">Manual control</h3>
        </div>
        {!hasPermission ? (
          <p className={`text-xs ${MUTED}`}>
            Grant the Computer Use permission to send manual mouse and keyboard actions.
          </p>
        ) : (
          <>
            <p className={`text-xs ${MUTED}`}>
              Actions run immediately on the host machine. Click the preview to fill coordinates.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <select
                value={action}
                onChange={(e) => setAction(e.target.value as ManualAction)}
                className={INPUT}
                aria-label="Action"
              >
                {(
                  ['click', 'double_click', 'move', 'scroll', 'type', 'press', 'hotkey'] as const
                ).map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              {NEEDS_XY.includes(action) && (
                <>
                  <input
                    value={x}
                    onChange={(e) => setX(e.target.value)}
                    inputMode="numeric"
                    placeholder="x"
                    className={INPUT}
                  />
                  <input
                    value={y}
                    onChange={(e) => setY(e.target.value)}
                    inputMode="numeric"
                    placeholder="y"
                    className={INPUT}
                  />
                </>
              )}
              {action === 'click' && (
                <select
                  value={button}
                  onChange={(e) => setButton(e.target.value)}
                  className={INPUT}
                >
                  {['left', 'right', 'middle'].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              )}
              {action === 'scroll' && (
                <input
                  value={clicks}
                  onChange={(e) => setClicks(e.target.value)}
                  inputMode="numeric"
                  placeholder="ticks (+up / -down)"
                  className={INPUT}
                />
              )}
              {action === 'type' && (
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Text to type"
                  className={`${INPUT} col-span-2 sm:col-span-3`}
                />
              )}
              {action === 'press' && (
                <input
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder="Key, e.g. enter"
                  className={`${INPUT} col-span-2`}
                />
              )}
              {action === 'hotkey' && (
                <input
                  value={keys}
                  onChange={(e) => setKeys(e.target.value)}
                  placeholder="Keys joined by +, e.g. command+space"
                  className={`${INPUT} col-span-2 sm:col-span-3`}
                />
              )}
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className={`text-xs ${MUTED} truncate`}>
                {lastResult ? `Last: ${lastResult}` : ''}
              </p>
              <button
                type="button"
                disabled={!payload || running}
                onClick={() => setConfirmOpen(true)}
                className={BTN_PRIMARY}
              >
                {running && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Send action</span>
              </button>
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Send desktop action?"
        description={`This will perform "${action}" on the host machine right now, with no further confirmation. Make sure the target window is what you expect.`}
        confirmLabel="Send action"
        destructive
        loading={running}
        onConfirm={run}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
