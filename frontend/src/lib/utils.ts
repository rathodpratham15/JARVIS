import type { ChimeSound } from '../types';

export function formatRelativeTime(isoDate: string | null | undefined): string {
  if (!isoDate) return 'Never';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  const diffMs = date.getTime() - Date.now();
  const absSec = Math.round(Math.abs(diffMs) / 1000);
  const isFuture = diffMs > 0;

  if (absSec < 45) return isFuture ? 'in a moment' : 'just now';
  const mins = Math.round(absSec / 60);
  if (mins < 60) return isFuture ? `in ${mins}m` : `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return isFuture ? `in ${hours}h` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return isFuture ? `in ${days}d` : `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatDateTime(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'J';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export interface ParsedScannerJwt {
  valid: boolean;
  expired: boolean;
  scopeOk: boolean;
  event?: string;
  exp?: number;
  reason?: string;
}

export function validateScannerJwt(token: string | null): ParsedScannerJwt {
  if (!token) {
    return { valid: false, expired: false, scopeOk: false, reason: 'Missing scanner token.' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, expired: false, scopeOk: false, reason: 'Malformed access token.' };
  }
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded)) as {
      exp?: number;
      scope?: string;
      event?: string;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    const expired = typeof payload.exp !== 'number' || payload.exp <= nowSec;
    const scopeOk = payload.scope === 'identify';
    if (!scopeOk) {
      return {
        valid: false,
        expired,
        scopeOk: false,
        event: payload.event,
        exp: payload.exp,
        reason: 'Token scope does not permit face identification.',
      };
    }
    if (expired) {
      return {
        valid: false,
        expired: true,
        scopeOk: true,
        event: payload.event,
        exp: payload.exp,
        reason: 'Scanner link has expired. Request a new event link.',
      };
    }
    return {
      valid: true,
      expired: false,
      scopeOk: true,
      event: payload.event,
      exp: payload.exp,
    };
  } catch {
    return { valid: false, expired: false, scopeOk: false, reason: 'Unable to verify scanner token.' };
  }
}

export function playChime(chime: ChimeSound, speakText?: string) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const scheduleTone = (freq: number, startOffset: number, duration: number, type: OscillatorType = 'sine', gainPeak = 0.16) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };

      if (chime === 'Default') {
        scheduleTone(587.33, 0, 0.22, 'sine');
        scheduleTone(880, 0.16, 0.35, 'sine');
      } else if (chime === 'Siren') {
        scheduleTone(640, 0, 0.18, 'triangle', 0.2);
        scheduleTone(920, 0.18, 0.18, 'triangle', 0.2);
        scheduleTone(640, 0.36, 0.18, 'triangle', 0.2);
        scheduleTone(920, 0.54, 0.25, 'triangle', 0.2);
      } else {
        scheduleTone(523.25, 0, 0.14, 'sine', 0.18);
        scheduleTone(523.25, 0.2, 0.14, 'sine', 0.18);
        scheduleTone(783.99, 0.4, 0.28, 'sine', 0.18);
      }
      setTimeout(() => {
        ctx.close().catch(() => {});
      }, 1200);
    }
  } catch {
    // Ignore audio context errors in restricted environments
  }

  if (speakText && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(speakText.slice(0, 300));
      utterance.rate = 1.02;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore speech synthesis errors
    }
  }
}

export function humanizeTaskStep(tool: string, args: Record<string, unknown>, result: string): string {
  const lower = tool.toLowerCase();
  if (lower.includes('search') || lower.includes('web')) {
    const query = String(args.query ?? args.q ?? 'web sources');
    return `Searched for: "${query}"`;
  }
  if (lower.includes('note') || lower.includes('save')) {
    const chars = typeof args.content === 'string' ? args.content.length : result.length;
    return `Saved note (${chars} chars)`;
  }
  if (lower.includes('fetch') || lower.includes('scrape') || lower.includes('browse')) {
    const url = String(args.url ?? 'source page');
    return `Read source: ${url}`;
  }
  if (lower.includes('gmail') || lower.includes('mail')) {
    return `Checked mailbox: ${result}`;
  }
  if (lower.includes('calendar')) {
    return `Reviewed schedule: ${result}`;
  }
  if (lower.includes('synth') || lower.includes('summar') || lower.includes('report')) {
    return `Synthesised findings: ${result}`;
  }
  return `${tool.replace(/_/g, ' ')}: ${result}`;
}
