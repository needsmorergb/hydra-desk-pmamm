// Delegated CSS 3D tactical tilt + specular sheen for market cards (zero extra WebGL contexts).
import { emitFx } from "../fx/events";

export function initCardTilt(): () => void {
  if (window.matchMedia("(hover: none)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return () => {};
  }

  let activeCard: HTMLElement | null = null;
  const reset = (el: HTMLElement | null) => {
    if (!el) return;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--mx", "50%");
    el.style.setProperty("--my", "0%");
  };

  const onMove = (e: PointerEvent) => {
    const card = (e.target as HTMLElement | null)?.closest<HTMLElement>(".mcard.is-live");
    if (card !== activeCard) {
      reset(activeCard);
      activeCard = card || null;
      if (activeCard) {
        const prob = Number(activeCard.dataset.prob);
        const delta = Number(activeCard.dataset.spotDelta);
        const tau = Number(activeCard.dataset.tau);
        if (Number.isFinite(prob)) {
          emitFx({
            type: "market:state",
            yesProb: prob,
            liveCount: 1,
            resolvedMap: {},
            spotDelta: Number.isFinite(delta) ? delta : 0,
            tauNow: Number.isFinite(tau) ? tau : 0.45,
          });
        }
      }
    }
    if (!activeCard) return;
    const r = activeCard.getBoundingClientRect();
    const nx = (e.clientX - r.left) / Math.max(r.width, 1);
    const ny = (e.clientY - r.top) / Math.max(r.height, 1);
    const rx = (0.5 - ny) * 5.0;
    const ry = (nx - 0.5) * 5.0;
    activeCard.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
    activeCard.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
    activeCard.style.setProperty("--mx", `${(nx * 100).toFixed(1)}%`);
    activeCard.style.setProperty("--my", `${(ny * 100).toFixed(1)}%`);
  };

  const onLeave = () => { reset(activeCard); activeCard = null; };
  document.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("pointerleave", onLeave);
  return () => {
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerleave", onLeave);
  };
}
