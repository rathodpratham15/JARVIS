import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, Laptop, Loader2, Smartphone, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { API_BASE, api } from '../../lib/api';

type Status = Awaited<ReturnType<typeof api.desktopStatus>>;

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
const IS_PHONE = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
const IS_WINDOWS = /Windows/i.test(ua);
const IS_MAC = /Macintosh|Mac OS X/i.test(ua) && !IS_PHONE;

/**
 * "SAKHA for your computer" - an optional add-on. Computer Use controls a real screen, so each
 * user installs the SAKHA desktop app on their own Mac or Windows computer and signs in there.
 */
export function DesktopConnectCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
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

  const accept = async () => {
    setBusy(true);
    try {
      await api.desktopConsent();
      await refresh();
    } catch {
      toast.error('Could not save your choice. Please try again.');
    } finally {
      setBusy(false);
    }
  };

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

  const remove = async (id: string) => {
    try {
      await api.desktopRemoveAgent(id);
      void refresh();
    } catch {
      toast.error('Could not disconnect that computer.');
    }
  };

  if (!status) return null;
  const connected = status.online;
  const server = API_BASE || window.location.origin;
  const terminal = code ? `curl -fsSL ${server}/api/desktop/agent/install.sh | sh -s -- ${code}` : '';
  const { mac, windows } = status.downloads;
  const muted = 'text-xs text-[#676767] dark:text-[#9b9b9b]';
  const dlBtn = (primary: boolean) =>
    `inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full ${
      primary
        ? 'bg-black text-white dark:bg-white dark:text-black'
        : 'border border-black/15 dark:border-white/15'
    }`;

  return (
    <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#212121] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Laptop className="w-5 h-5" />
          <div>
            <p className="text-sm font-semibold">
              SAKHA for your computer <span className="font-normal text-[#676767]">(optional)</span>
            </p>
            <p className={muted}>
              {connected
                ? 'Connected. SAKHA can use this computer when you ask.'
                : 'Lets SAKHA use your Mac or Windows computer, such as opening apps and typing, when you ask.'}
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

      <div className="flex items-start gap-2 rounded-xl bg-black/5 dark:bg-white/10 px-3 py-2">
        <Smartphone className="w-4 h-4 mt-0.5 shrink-0" />
        <p className={muted}>
          Works on Mac and Windows computers only. <strong>Phones and tablets can't be controlled</strong>; the
          app needs a desktop or laptop. Everything else in SAKHA works on any device.
        </p>
      </div>

      {!connected && IS_PHONE && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          You're on a phone or tablet. Open SAKHA on the computer you want to connect.
        </p>
      )}

      {!connected && !status.consented && (
        <div className="space-y-2">
          <p className="text-xs font-semibold">Before you connect a computer</p>
          <p className={`${muted} leading-relaxed`}>{status.consent_text}</p>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I understand
            and agree
          </label>
          <button
            type="button"
            disabled={!agree || busy}
            onClick={accept}
            className="px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-black disabled:opacity-40"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Continue'}
          </button>
        </div>
      )}

      {!connected && status.consented && (
        <div className="space-y-3">
          <ol className={`${muted} list-decimal pl-5 space-y-1`}>
            <li>Download the SAKHA app for your computer and open it.</li>
            <li>Sign in with your SAKHA account. That's it, no codes.</li>
            <li>
              Allow <strong>Screen Recording</strong> and <strong>Accessibility</strong> if macOS asks.
              They'll be listed as "SAKHA".
            </li>
          </ol>
          <div className="flex flex-wrap gap-2">
            {mac ? (
              <a href={mac} className={dlBtn(IS_MAC || !IS_WINDOWS)}>
                <Download className="w-3.5 h-3.5" /> Download for Mac
              </a>
            ) : null}
            {windows ? (
              <a href={windows} className={dlBtn(IS_WINDOWS)}>
                <Download className="w-3.5 h-3.5" /> Download for Windows
              </a>
            ) : null}
            {!mac && !windows && (
              <p className={muted}>
                The download links aren't set up on this server yet. Use the command below, or ask your
                administrator.
              </p>
            )}
          </div>

          <details className={muted}>
            <summary className="cursor-pointer">I sign in with Google, or I'd rather use Terminal</summary>
            <div className="mt-2 space-y-2">
              <p>
                Google sign-in can't be typed into the app, so generate a pairing code and paste it into the app
                ("I sign in with Google"), or run the command below in Terminal (Mac/Linux, Python 3.9+).
              </p>
              {!code ? (
                <button
                  type="button"
                  onClick={makeCode}
                  disabled={busy}
                  className="px-3 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Get a pairing code'}
                </button>
              ) : (
                <div className="space-y-2">
                  <p>
                    Pairing code: <code className="font-mono font-semibold">{code}</code> (works once, expires in
                    10 minutes)
                  </p>
                  <div className="flex items-center gap-2 rounded-xl bg-black/5 dark:bg-white/10 px-3 py-2">
                    <code className="flex-1 text-xs font-mono break-all">{terminal}</code>
                    <button
                      type="button"
                      aria-label="Copy command"
                      className="shrink-0"
                      onClick={async () => {
                        await navigator.clipboard.writeText(terminal);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }}
                    >
                      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </details>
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
