import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { createSurfaceWidget, type SurfaceState, type SurfaceWidgetController } from "../scene/pmammScene";
import type { PmAmmFxEvent } from "../fx/events";
import { pushesYesUp } from "../lib/marketView";
import { fmtPct } from "../lib/format";

export interface Surface3DProps {
  marketKey: string;
  /** pool YES odds now */
  yesProb: number;
  /** spot vs strike, normalised to -1..1 (0 when unknown) */
  spotDelta: number;
  /** fraction of the market's lifetime still left, 0..1 */
  tauNow: number;
  /** CSS height of the bounded stage */
  height?: number;
}

const ORBIT_STEP = 0.12;

/**
 * Bounded WebGL2 pm-AMM manifold. Pauses when scrolled offscreen or the tab is hidden,
 * draws one static frame under prefers-reduced-motion, and frees all GPU objects on unmount.
 */
export default function Surface3D({ marketKey, yesProb, spotDelta, tauNow, height = 250 }: Surface3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const ctrlRef = useRef<SurfaceWidgetController | null>(null);
  const stateRef = useRef<SurfaceState>({ yesProb, spotDelta, tauNow });
  stateRef.current = { yesProb, spotDelta, tauNow };
  const hintId = useId();

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const ctrl = createSurfaceWidget(host, { initial: stateRef.current });
    ctrlRef.current = ctrl;
    const io = new IntersectionObserver((entries) => {
      const visible = entries.some((e) => e.isIntersecting);
      ctrl.setPaused(!visible);
    });
    io.observe(host);
    return () => {
      io.disconnect();
      ctrl.destroy();
      ctrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    ctrlRef.current?.setState({ yesProb, spotDelta, tauNow });
  }, [yesProb, spotDelta, tauNow]);

  useEffect(() => {
    const onFx = (e: Event) => {
      const d = (e as CustomEvent<PmAmmFxEvent>).detail;
      if (d?.type === "trade:confirmed" && d.marketPda === marketKey) {
        ctrlRef.current?.triggerTradePulse(pushesYesUp(d.dir) ? "yes" : "no");
      }
    };
    window.addEventListener("pmamm:fx", onFx);
    return () => window.removeEventListener("pmamm:fx", onFx);
  }, [marketKey]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const c = ctrlRef.current;
    if (!c) return;
    if (e.key === "ArrowLeft") c.orbitBy(-ORBIT_STEP, 0);
    else if (e.key === "ArrowRight") c.orbitBy(ORBIT_STEP, 0);
    else if (e.key === "ArrowUp") c.orbitBy(0, -ORBIT_STEP);
    else if (e.key === "ArrowDown") c.orbitBy(0, ORBIT_STEP);
    else return;
    e.preventDefault();
  };

  const desc = `3D pm-AMM pool surface. Pool odds ${fmtPct(yesProb)} YES; ${Math.round(
    tauNow * 100,
  )}% of the market's time left. The ridge is the pool's price across price spread and time left; it flattens as pool depth shrinks toward expiry.`;

  return (
    <div
      className="relative overflow-hidden rounded-[10px] border border-line bg-ground"
      style={{ height }}
    >
      <div
        ref={hostRef}
        role="img"
        aria-label={desc}
        aria-describedby={hintId}
        tabIndex={0}
        onKeyDown={onKey}
        className="absolute inset-0"
      />
      <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-[6px] bg-ground/80 px-2 py-0.5 text-[11px] text-fg-muted">
        Price Spread →
      </span>
      <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 rounded-[6px] bg-ground/80 px-2 py-0.5 text-[11px] text-fg-muted">
        ↑ Pool Depth
      </span>
      <span className="pointer-events-none absolute top-2 left-2 rounded-[6px] bg-ground/80 px-2 py-0.5 text-[11px] text-fg-muted">
        Time Left ↗
      </span>
      <span
        id={hintId}
        className="pointer-events-none absolute top-2 right-2 rounded-[6px] bg-ground/80 px-2 py-0.5 text-[11px] text-fg-muted"
      >
        Drag to orbit · arrow keys
      </span>
    </div>
  );
}
