/**
 * Eye-candy win celebrations — lightweight 60fps HTML5 Canvas particle engine
 * (spinning gold coins, sparkles, confetti ribbons, radiant rays) paired with
 * a crisp floating non-blocking callout banner.
 *
 * `pointer-events: none` everywhere so fast players never lose keyboard or
 * click responsiveness during big wins.
 */
import { useEffect, useRef } from 'react';
import { duckMusic } from './music';

export type WinTier = 'small' | 'medium' | 'big' | 'mega';

export interface CelebrationEvent {
  id: number;
  tier: WinTier;
  title: string;
  amountText?: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  size: number;
  kind: 'coin' | 'sparkle' | 'confetti';
  color: string;
  life: number;
  maxLife: number;
  spinPhase: number;
}

const CONFETTI_COLORS = ['#ffd76a', '#ff5e7e', '#5ef2d6', '#7fd4ff', '#b58cff', '#fff4b8'];

export default function WinCelebration({
  event,
  hideCallout = false,
}: {
  event: CelebrationEvent | null;
  hideCallout?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!event) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const count =
      event.tier === 'mega'
        ? 140
        : event.tier === 'big'
          ? 85
          : event.tier === 'medium'
            ? 42
            : 18;

    if (event.tier === 'big' || event.tier === 'mega') {
      duckMusic(event.tier === 'mega' ? 2400 : 1400);
    }

    const originX = w * 0.5;
    const originY = event.tier === 'mega' ? h * 0.45 : h * 0.54;

    for (let i = 0; i < count; i++) {
      const angle =
        event.tier === 'small'
          ? -Math.PI / 2 + (Math.random() - 0.5) * 1.4
          : Math.random() * Math.PI * 2;
      const speed =
        event.tier === 'mega'
          ? 4 + Math.random() * 12
          : event.tier === 'big'
            ? 3.5 + Math.random() * 10
            : 2.5 + Math.random() * 6.5;

      const roll = Math.random();
      const kind: Particle['kind'] =
        event.tier === 'small'
          ? roll < 0.6
            ? 'sparkle'
            : 'coin'
          : roll < 0.42
            ? 'coin'
            : roll < 0.72
              ? 'confetti'
              : 'sparkle';

      const maxLife =
        event.tier === 'mega'
          ? 105 + Math.random() * 55
          : event.tier === 'big'
            ? 75 + Math.random() * 40
            : 45 + Math.random() * 28;

      particlesRef.current.push({
        x: originX + (Math.random() - 0.5) * (event.tier === 'mega' ? w * 0.35 : 90),
        y: originY + (Math.random() - 0.5) * 40,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (event.tier === 'small' ? 3.5 : 5.2),
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.22,
        size: kind === 'coin' ? 8 + Math.random() * 5 : kind === 'confetti' ? 6 + Math.random() * 6 : 4 + Math.random() * 5,
        kind,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
        life: 0,
        maxLife,
        spinPhase: Math.random() * Math.PI * 2,
      });
    }

    function frame() {
      if (!canvas || !ctx) return;
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw / dpr, ch / dpr);

      const alive: Particle[] = [];
      for (const p of particlesRef.current) {
        p.life += 1;
        if (p.life >= p.maxLife) continue;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.kind === 'sparkle' ? 0.08 : 0.24;
        p.vx *= 0.992;
        p.rot += p.vrot;
        p.spinPhase += 0.22;

        const alpha = Math.max(0, 1 - Math.pow(p.life / p.maxLife, 1.8));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);

        if (p.kind === 'coin') {
          const sx = Math.max(0.2, Math.abs(Math.cos(p.spinPhase)));
          ctx.scale(sx, 1);
          const grad = ctx.createRadialGradient(-p.size * 0.3, -p.size * 0.3, 1, 0, 0, p.size);
          grad.addColorStop(0, '#fff7c2');
          grad.addColorStop(0.5, '#f2c144');
          grad.addColorStop(1, '#a67414');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, p.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffe999';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        } else if (p.kind === 'confetti') {
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size * 0.5, -p.size * 0.28, p.size, p.size * 0.56);
        } else {
          ctx.fillStyle = '#fff5b8';
          ctx.beginPath();
          const s = p.size;
          ctx.moveTo(0, -s);
          ctx.quadraticCurveTo(0, 0, s, 0);
          ctx.quadraticCurveTo(0, 0, 0, s);
          ctx.quadraticCurveTo(0, 0, -s, 0);
          ctx.quadraticCurveTo(0, 0, 0, -s);
          ctx.fill();
        }
        ctx.restore();
        alive.push(p);
      }

      particlesRef.current = alive;
      if (alive.length > 0) {
        rafRef.current = window.requestAnimationFrame(frame);
      } else {
        rafRef.current = null;
        ctx.clearRect(0, 0, cw / dpr, ch / dpr);
      }
    }

    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(frame);
    }
  }, [event]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return (
    <div className="win-fx-layer" aria-hidden="true">
      <canvas ref={canvasRef} className="win-fx-canvas" />
      {event && !hideCallout && (
        <div key={event.id} className={`win-callout win-callout-${event.tier}`}>
          {(event.tier === 'big' || event.tier === 'mega') && <div className="win-rays" />}
          <div className="win-callout-title">{event.title}</div>
          {event.amountText && <div className="win-callout-amount">{event.amountText}</div>}
        </div>
      )}
    </div>
  );
}
