import { useEffect, useRef } from "react";

const DURATION_MS = 600;
const COLORS = ["#f5c542", "#a6d2f9", "#4ba1e4", "#00ff9d", "#ffffff"];

/**
 * One-shot 600 ms spark burst over its positioned parent (a confirmed bet).
 * Remount with a new `key` to fire again; skipped under prefers-reduced-motion.
 */
export function SparkBurst({ originX = 0.08, originY = 0.35 }: { originX?: number; originY?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.scale(dpr, dpr);
    const ox = w * originX;
    const oy = h * originY;
    const sparks = Array.from({ length: 34 }, (_, i) => {
      const a = (i / 34) * Math.PI * 2 + Math.random() * 0.4;
      const v = 120 + Math.random() * 260;
      return { vx: Math.cos(a) * v, vy: Math.sin(a) * v, c: COLORS[i % COLORS.length], s: 1.5 + Math.random() * 2 };
    });
    const t0 = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = Math.min(1, (now - t0) / DURATION_MS);
      const sec = (t * DURATION_MS) / 1000;
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = 1 - t;
      for (const p of sparks) {
        const x = ox + p.vx * sec;
        const y = oy + p.vy * sec + 220 * sec * sec;
        ctx.fillStyle = p.c;
        ctx.beginPath();
        ctx.arc(x, y, p.s * (1 - t * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
      if (t < 1) raf = requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [originX, originY]);
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 z-[2] h-full w-full" />;
}
