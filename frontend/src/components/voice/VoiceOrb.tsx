import React, { useEffect, useRef } from 'react';

export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface VoiceOrbProps {
  state: OrbState;
  size?: number;
  onClick?: () => void;
  interactive?: boolean;
}

const STATE_PALETTE: Record<OrbState, { core: string; mid: string; glow: string }> = {
  idle: { core: '#60a5fa', mid: '#3b82f6', glow: 'rgba(59, 130, 246, 0.35)' },
  listening: { core: '#ffffff', mid: '#e2e8f0', glow: 'rgba(255, 255, 255, 0.38)' },
  thinking: { core: '#fcd34d', mid: '#f59e0b', glow: 'rgba(245, 158, 11, 0.35)' },
  speaking: { core: '#34d399', mid: '#10b981', glow: 'rgba(16, 185, 129, 0.38)' },
};

export function VoiceOrb({ state, size = 220, onClick, interactive = true }: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    let rafId = 0;
    let phase = 0;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const render = () => {
      const palette = STATE_PALETTE[state];
      const speed =
        state === 'speaking' ? 0.06 : state === 'listening' ? 0.045 : state === 'thinking' ? 0.05 : 0.02;
      phase += reducedMotion ? 0 : speed;

      ctx.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2;
      const baseRadius = size * 0.31;
      const pulse =
        state === 'speaking'
          ? Math.sin(phase * 2.2) * 7 + Math.cos(phase * 3.7) * 4
          : state === 'listening'
            ? Math.sin(phase * 1.8) * 5
            : Math.sin(phase) * 3;
      const r = baseRadius + pulse;

      // Ambient outer glow
      const glowGrad = ctx.createRadialGradient(cx, cy, r * 0.5, cx, cy, size * 0.49);
      glowGrad.addColorStop(0, palette.glow);
      glowGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glowGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
      ctx.fill();

      // Organic cloud layers
      for (let i = 0; i < 3; i++) {
        const angle = phase * (0.7 + i * 0.3) + (i * Math.PI * 2) / 3;
        const ox = Math.cos(angle) * (state === 'idle' ? 5 : 10);
        const oy = Math.sin(angle * 1.2) * (state === 'idle' ? 5 : 10);
        const grad = ctx.createRadialGradient(cx + ox, cy + oy, 4, cx, cy, r * 1.05);
        grad.addColorStop(0, palette.core);
        grad.addColorStop(0.55, palette.mid);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = 0.72 - i * 0.14;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Crisp specular core
      const coreGrad = ctx.createRadialGradient(
        cx - r * 0.25,
        cy - r * 0.25,
        r * 0.08,
        cx,
        cy,
        r
      );
      coreGrad.addColorStop(0, 'rgba(255,255,255,0.85)');
      coreGrad.addColorStop(0.35, palette.core);
      coreGrad.addColorStop(1, palette.mid);
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
      ctx.fill();

      if (!reducedMotion) {
        rafId = requestAnimationFrame(render);
      }
    };

    render();
    return () => cancelAnimationFrame(rafId);
  }, [state, size]);

  if (!interactive) {
    return (
      <canvas
        ref={canvasRef}
        style={{ width: size, height: size }}
        aria-hidden="true"
        className="block select-none"
      />
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Voice orb (${state}). Tap to start, interrupt, or stop.`}
      className="relative rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3b82f6] active:scale-[0.97] transition-transform cursor-pointer"
      style={{ width: size, height: size }}
    >
      <canvas
        ref={canvasRef}
        style={{ width: size, height: size }}
        className="block select-none"
      />
    </button>
  );
}
