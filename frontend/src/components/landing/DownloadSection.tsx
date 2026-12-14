import React from 'react';
import { useDownloads } from './useDownloads';

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
const IS_PHONE = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
const IS_WINDOWS = /Windows/i.test(ua);
const IS_MAC = /Macintosh|Mac OS X/i.test(ua) && !IS_PHONE;

const Apple = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
    <path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9s-1.8-.8-3-.8c-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.8 3-.8s1.8.8 3 .7c1.3 0 2.1-1.1 2.8-2.2.9-1.3 1.2-2.5 1.3-2.6-.1 0-2.5-1-2.5-3.8zM14.2 5.8c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.8 1.4-.6.7-1.1 1.8-1 2.9 1.1.1 2.1-.5 2.8-1.3z" />
  </svg>
);
const Windows = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
    <path d="M3 5.5 10.5 4.5v7H3v-6zm8.5-1.1L21 3v8.5h-9.5V4.4zM3 12.5h7.5v7L3 18.5v-6zm8.5 0H21V21l-9.5-1.4v-7.1z" />
  </svg>
);

/** Landing-page section: "Get SAKHA for your computer". */
export const DownloadSection: React.FC = () => {
  const links = useDownloads();
  const btn =
    'inline-flex items-center justify-center gap-2.5 rounded-xl px-6 py-3 text-sm font-semibold transition-colors';
  const primary = `${btn} bg-black text-white hover:bg-neutral-800`;
  const outline = `${btn} border border-neutral-200 bg-white text-neutral-900 hover:bg-neutral-50`;
  const ready = Boolean(links && (links.mac || links.windows));

  return (
    <section id="download" className="px-5 py-16 lg:py-24 bg-neutral-50 border-y border-neutral-100">
      <div className="max-w-3xl mx-auto text-center space-y-6">
        <p className="font-mono text-xs uppercase tracking-widest text-neutral-500">Desktop app</p>
        <h2 className="text-4xl sm:text-5xl font-medium tracking-tight">Get SAKHA for your computer</h2>
        <p className="text-lg text-neutral-500 leading-relaxed">
          Let SAKHA open apps, type and click for you, with your approval for anything risky. Works on Mac
          and Windows. SAKHA also works in any browser with no download.
        </p>

        {ready ? (
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            {links?.mac && (
              <a href={links.mac} className={IS_WINDOWS ? outline : primary}>
                <Apple /> Download for Mac
              </a>
            )}
            {links?.windows && (
              <a href={links.windows} className={IS_WINDOWS || !IS_MAC ? primary : outline}>
                <Windows /> Download for Windows
              </a>
            )}
          </div>
        ) : (
          <p className="text-sm text-neutral-500 pt-2">The desktop app is coming soon.</p>
        )}

        {IS_PHONE && (
          <p className="text-sm text-neutral-500">
            You're on a phone or tablet. The desktop app is for Mac and Windows computers; open this page there
            to download it.
          </p>
        )}

        <details className="text-left text-sm text-neutral-500 max-w-xl mx-auto">
          <summary className="cursor-pointer text-center">Install help and what it can see</summary>
          <div className="mt-3 space-y-2">
            <p>
              <strong>Mac:</strong> open the .dmg and drag SAKHA to Applications. The first time, macOS says it
              "could not verify" the app. Click <em>Done</em> (not Move to Trash), then open System Settings →
              Privacy &amp; Security, scroll to Security and click <em>Open Anyway</em>. You only do this once.
              Allow Screen Recording and Accessibility when asked.
            </p>
            <p>
              <strong>Windows:</strong> run the installer. If Windows shows "Windows protected your PC", click
              More info, then Run anyway.
            </p>
            <p>
              <strong>Privacy:</strong> while a task you start is running, screenshots of your screen are sent to
              SAKHA and its AI provider. You approve the notice before connecting, and SAKHA asks before risky
              actions. See the{' '}
              <a href="/privacy-policy" className="underline">
                privacy policy
              </a>
              .
            </p>
          </div>
        </details>
      </div>
    </section>
  );
};
