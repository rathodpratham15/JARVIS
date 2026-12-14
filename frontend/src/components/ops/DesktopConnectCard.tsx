import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Laptop, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { API_BASE, api } from '../../lib/api';

/**
 * Computer Use controls a real computer. A hosted server has no screen, so each user connects
 * their own computer through the small SAKHA desktop agent. This card pairs it and shows status.
 */
export function DesktopConnectCard() {
  const [status, setStatus] = useState<{
    online: boolean;
    agents: { id: string; name: string }[];
    server_has_screen: boolean;
  } | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await api.desktopStatus());
    } catch {
      /* status is best effort */
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    if (status?.online) setCode(null);
  }, [status?.online]);

  const server = API_BASE || window.location.origin;
  const command = code ? `curl -fsSL ${server}/api/desktop/agent/install.sh | sh -s -- ${code}` : '';

  const makeCode = async () => {
    setBusy(true);
    try {
      setCode((await api.desktopPairCode()).code);
    } catch {
      toast.error('Could not create a pairing code.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const remove = async (id: string) => {
    try {
      await api.desktopRemoveAgent(id);
      void refresh();
    } catch {
      toast.error('Could not disconnect that computer.');
    }
  };

  if (!status) return null;
  // The server's own screen is usable (self-hosted admin): the card is only an option there.
  const connected = status.online;

  return (
    <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#212121] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Laptop className="w-5 h-5" />
          <div>
            <p className="text-sm font-semibold">Your computer</p>
            <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
              {connected
                ? 'Connected. SAKHA can control this computer when you ask.'
                : 'SAKHA controls your own computer through a small desktop app. Not connected yet.'}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${
            connected
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-black/5 dark:bg-white/10 text-[#676767] dark:text-[#9b9b9b]'
          }`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-gray-400'}`} />
          {connected ? 'Online' : 'Offline'}
        </span>
      </div>

      {!connected && (
        <div className="space-y-3 text-sm">
          {!code ? (
            <button
              type="button"
              onClick={makeCode}
              disabled={busy}
              className="px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-black disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Connect this computer'}
            </button>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                On the Mac (or Linux computer) you want SAKHA to control, open Terminal and paste this. The
                code works once and expires in 10 minutes. It needs Python 3.9+.
              </p>
              <div className="flex items-center gap-2 rounded-xl bg-black/5 dark:bg-white/10 px-3 py-2">
                <code className="flex-1 text-xs font-mono break-all">{command}</code>
                <button type="button" onClick={copy} aria-label="Copy command" className="shrink-0">
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                When macOS asks, allow Python under Privacy &amp; Security (Screen Recording and
                Accessibility). The agent starts at login. This page updates when it connects. Windows
                support is coming; for now use <code className="font-mono">pip install</code> from the repo.
              </p>
            </div>
          )}
          <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
            While a Computer Use task runs, screenshots of that computer's screen are sent to SAKHA's server
            and to the AI provider. Risky steps (sending messages, deleting) always ask you first, on that
            computer. You can disconnect at any time.
          </p>
        </div>
      )}

      {status.agents.length > 0 && (
        <ul className="space-y-1">
          {status.agents.map((a) => (
            <li key={a.id} className="flex items-center justify-between text-xs">
              <span>{a.name}</span>
              <button
                type="button"
                onClick={() => remove(a.id)}
                className="inline-flex items-center gap-1 text-red-600 hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" /> Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
