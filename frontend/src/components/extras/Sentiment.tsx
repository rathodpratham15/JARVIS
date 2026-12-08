import React, { useEffect, useState } from 'react';
import { analyzeEmotion, type EmotionResult } from '../../lib/apiChatExtras';

const KEY = 'jarvis_show_sentiment';
const EVT = 'jarvis:sentiment-toggle';

export function getSentimentEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setSentimentEnabled(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVT));
}

export function useSentimentEnabled(): boolean {
  const [on, setOn] = useState(getSentimentEnabled);
  useEffect(() => {
    const h = () => setOn(getSentimentEnabled());
    window.addEventListener(EVT, h);
    window.addEventListener('storage', h);
    return () => {
      window.removeEventListener(EVT, h);
      window.removeEventListener('storage', h);
    };
  }, []);
  return on;
}

const cache = new Map<string, EmotionResult | null>();

const TONE: Record<string, string> = {
  positive: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  negative: 'bg-red-500/15 text-red-600 dark:text-red-400',
  neutral: 'bg-black/5 dark:bg-white/10 text-[#676767] dark:text-[#9b9b9b]',
};

/** Debounced, failure-silent sentiment chip for a user message. */
export function SentimentChip({ text }: { text: string }) {
  const [res, setRes] = useState<EmotionResult | null>(cache.get(text) ?? null);

  useEffect(() => {
    if (cache.has(text)) {
      setRes(cache.get(text) ?? null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      analyzeEmotion(text)
        .then((r) => {
          cache.set(text, r);
          if (!cancelled) setRes(r);
        })
        .catch(() => undefined);
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [text]);

  if (!res || !res.emotion) return null;
  return (
    <span
      title={`Sentiment: ${res.sentiment} (${Math.round(res.confidence * 100)}%)`}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${
        TONE[res.sentiment] || TONE.neutral
      }`}
    >
      {res.emotion}
    </span>
  );
}
