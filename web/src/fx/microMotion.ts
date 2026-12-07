// WAAPI micro-motions: tabular number roll/flash, one-shot staggered card reveals, live heartbeat dot, pending-tx shimmer reconciler.
import type { PmAmmFxEvent } from "./events";

function fmtVal(n: number, fmt: string): string {
  if (fmt === "usd2") return `$${n.toFixed(2)}`;
  if (fmt === "pct1") return `${n.toFixed(1)}%`;
  if (fmt === "sol4") return n.toFixed(4);
  if (fmt === "usdc2") return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return String(n);
}

export function initMicroMotion(): () => void {
  const prevNumeric = new Map<string, number>();
  const revealedCards = new Set<string>();
  const pendingKeys = new Set<string>();
  const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");

  const reconcile = () => {
    const reduced = reducedMQ.matches;

    // 1. One-shot staggered card reveal
    let batchIdx = 0;
    document.querySelectorAll<HTMLElement>("[data-fx-card]").forEach((el) => {
      const k = el.dataset.fxCard;
      if (!k || revealedCards.has(k)) return;
      revealedCards.add(k);
      if (reduced || typeof el.animate !== "function") return;
      el.animate(
        [
          { opacity: 0, transform: "translate3d(0, 12px, 0) scale(0.99)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { duration: 380, delay: Math.min(batchIdx++ * 50, 320), easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" },
      );
    });

    // 2. Tabular number roll + directional flash
    document.querySelectorAll<HTMLElement>("[data-fx-num]").forEach((el) => {
      const k = el.dataset.fxNum;
      const next = Number(el.dataset.fxVal);
      const fmt = el.dataset.fxFmt || "";
      if (!k || !Number.isFinite(next)) return;
      const prev = prevNumeric.get(k);
      prevNumeric.set(k, next);
      const eps = fmt === "sol4" ? 0.0001 : 0.005;
      if (prev === undefined || Math.abs(next - prev) < eps) return;

      const up = next > prev;
      if (typeof el.animate === "function") {
        el.animate(
          [
            { backgroundColor: up ? "rgba(0, 255, 157, 0.22)" : "rgba(255, 42, 95, 0.22)" },
            { backgroundColor: "rgba(0, 0, 0, 0)" },
          ],
          { duration: reduced ? 160 : 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }
      if (reduced || !fmt) return;

      const start = performance.now();
      const dur = 360;
      const step = (now: number) => {
        if (!el.isConnected) return;
        const u = Math.min(1, (now - start) / dur);
        const ease = u === 1 ? 1 : 1 - Math.pow(2, -10 * u);
        el.textContent = fmtVal(prev + (next - prev) * ease, fmt);
        if (u < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    // 3. Preserve pending-tx shimmer across DOM refreshes
    document.querySelectorAll<HTMLButtonElement>("[data-fx-btn]").forEach((btn) => {
      const k = btn.dataset.fxBtn;
      if (k && pendingKeys.has(k)) {
        btn.dataset.pending = "true";
        btn.disabled = true;
      }
    });
  };

  const setHeartbeat = (state: "idle" | "syncing" | "ok" | "error") => {
    const hb = document.querySelector<HTMLElement>("[data-fx-heartbeat]");
    if (!hb) return;
    hb.dataset.fxHeartbeat = state;
    if (state === "ok") setTimeout(() => { if (hb.dataset.fxHeartbeat === "ok") hb.dataset.fxHeartbeat = "idle"; }, 650);
  };

  const onFx = (e: Event) => {
    const d = (e as CustomEvent<PmAmmFxEvent>).detail;
    if (!d) return;
    if (d.type === "dom:rendered") reconcile();
    else if (d.type === "poll:start") setHeartbeat("syncing");
    else if (d.type === "poll:ok") setHeartbeat("ok");
    else if (d.type === "poll:error") setHeartbeat("error");
    else if (d.type === "tx:pending") {
      pendingKeys.add(d.key);
      const btn = document.querySelector<HTMLButtonElement>(`[data-fx-btn="${d.key}"]`);
      if (btn) { btn.dataset.pending = "true"; btn.disabled = true; }
    } else if (d.type === "tx:failed") {
      pendingKeys.delete(d.key);
      const btn = document.querySelector<HTMLButtonElement>(`[data-fx-btn="${d.key}"]`);
      if (btn) {
        delete btn.dataset.pending;
        btn.disabled = false;
        if (!reducedMQ.matches && typeof btn.animate === "function") {
          btn.animate(
            [{ transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "translateX(-2px)" }, { transform: "translateX(0)" }],
            { duration: 260, easing: "ease-out" },
          );
        }
      }
    } else if (d.type === "faucet:funded") {
      pendingKeys.delete("faucet");
      const pill = document.querySelector<HTMLElement>("[data-fx-wallet-pill]");
      if (pill) { pill.classList.remove("fx-pill-funded"); void pill.offsetWidth; pill.classList.add("fx-pill-funded"); }
    } else if (d.type === "trade:confirmed") {
      for (const k of [...pendingKeys]) if (k.endsWith(`:${d.marketPda}`)) pendingKeys.delete(k);
    } else if (d.type === "market:claimed") {
      pendingKeys.delete(`claim:${d.marketPda}`);
    }
  };

  window.addEventListener("pmamm:fx", onFx);
  reconcile();
  return () => window.removeEventListener("pmamm:fx", onFx);
}
