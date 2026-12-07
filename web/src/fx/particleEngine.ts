import { evalCurl } from "./flowField";
import { createSpriteAtlas, FX_COLORS } from "./palette";
import { AmbientPool, BurstPool, MODE_BALLISTIC, MODE_BEZIER_EMBER, MODE_BEZIER_STREAM, MODE_RADIAL_TO_TARGET, RingPool } from "./pools";
import type { PmAmmFxEvent, RectSnapshot } from "./events";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function centerOf(rect?: RectSnapshot, fallbackEl?: Element | null): [number, number] {
  if (rect && rect.width > 0) return [rect.left + rect.width * 0.5, rect.top + rect.height * 0.5];
  if (fallbackEl) {
    const r = fallbackEl.getBoundingClientRect();
    if (r.width > 0) return [r.left + r.width * 0.5, r.top + r.height * 0.5];
  }
  return [window.innerWidth * 0.5, window.innerHeight * 0.4];
}

export function initParticleEngine(): () => void {
  const mkCanvas = (id: string, zIndex: string): HTMLCanvasElement => {
    let c = document.getElementById(id) as HTMLCanvasElement | null;
    if (!c) {
      c = document.createElement("canvas");
      c.id = id;
      c.setAttribute("aria-hidden", "true");
      c.style.cssText = `position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:${zIndex};`;
      document.body.appendChild(c);
    }
    return c;
  };

  const ambCanvas = mkCanvas("hydra-fx-ambient", "1");
  const burstCanvas = mkCanvas("hydra-fx-burst", "50");
  const ambCtx = ambCanvas.getContext("2d");
  const burstCtx = burstCanvas.getContext("2d");
  if (!ambCtx || !burstCtx) return () => {};

  const atlas = createSpriteAtlas();
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const mobile = window.innerWidth < 768 || coarse;
  const tablet = !mobile && (window.innerWidth < 1024 || (navigator.hardwareConcurrency || 4) < 4);
  const maxDpr = mobile ? 1.5 : tablet ? 1.75 : 2.0;

  const amb = new AmbientPool(160, mobile ? 44 : tablet ? 72 : 110);
  const bursts = new BurstPool(mobile ? 128 : tablet ? 160 : 256);
  const rings = new RingPool(mobile ? 8 : tablet ? 12 : 16);

  const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = reducedMQ.matches;
  let w = window.innerWidth;
  let h = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  let simTime = 0;
  let yesProbTarget = 0.5;
  let yesProbSmooth = 0.5;
  let emaDt = 0.016;
  let slowAccum = 0;
  let downgraded = false;
  let burstDirty = false;
  let rafId: number | null = null;
  let lastTs = 0;
  const curlOut: [number, number] = [0, 0];
  const knownResolved = new Map<string, boolean>();

  const colorForSlot = (u: number, skew: number): number => {
    const yesShare = 0.14 + Math.max(0, skew) * 0.34;
    const noShare = 0.14 + Math.max(0, -skew) * 0.34;
    if (u < yesShare) return 1;
    if (u < yesShare + noShare) return 2;
    return 0;
  };

  const seedAmbient = () => {
    for (let i = 0; i < amb.cap; i++) {
      amb.x[i] = Math.random() * w;
      amb.y[i] = Math.random() * h;
      amb.z[i] = 0.35 + Math.random() * 0.65;
      amb.radius[i] = (0.9 + Math.random() * 1.4) * (0.65 + 0.5 * amb.z[i]);
      amb.baseAlpha[i] = 0.08 + Math.random() * 0.24;
      amb.phase[i] = Math.random() * Math.PI * 2;
      amb.slotU[i] = Math.random();
      amb.colorIdx[i] = colorForSlot(amb.slotU[i], 0);
    }
  };

  const resize = () => {
    w = window.innerWidth;
    h = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, downgraded ? 1.25 : maxDpr);
    for (const c of [ambCanvas, burstCanvas]) {
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
    }
    ambCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    burstCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (reduced) drawStaticAmbient();
  };

  const drawStaticAmbient = () => {
    ambCtx.clearRect(0, 0, w, h);
    ambCtx.globalCompositeOperation = "lighter";
    for (let i = 0; i < amb.activeCount; i++) {
      const r = amb.radius[i] * 3.2;
      ambCtx.globalAlpha = amb.baseAlpha[i] * 0.35;
      ambCtx.drawImage(atlas, amb.colorIdx[i] * 32, 0, 32, 32, amb.x[i] - r, amb.y[i] - r, r * 2, r * 2);
    }
    ambCtx.globalAlpha = 1;
    ambCtx.globalCompositeOperation = "source-over";
  };

  const addRing = (x: number, y: number, startR: number, maxR: number, delay: number, maxAge: number, startAngle: number, arcSpan: number, lineWidth: number, colorIdx: number) => {
    const i = rings.alloc();
    if (i < 0) return;
    rings.x[i] = x; rings.y[i] = y;
    rings.startR[i] = startR; rings.maxR[i] = maxR;
    rings.age[i] = -delay; rings.maxAge[i] = maxAge;
    rings.startAngle[i] = startAngle; rings.arcSpan[i] = arcSpan;
    rings.lineWidth[i] = lineWidth; rings.colorIdx[i] = colorIdx;
    burstDirty = true;
  };

  const spawnFaucetBurst = (originRect?: RectSnapshot) => {
    if (reduced) return;
    const [sx, sy] = centerOf(originRect, document.getElementById("fund"));
    const [tx, ty] = centerOf(undefined, document.querySelector("[data-fx-wallet-pill]"));
    addRing(tx, ty, 8, 68, 0, 0.48, 0, Math.PI * 2, 1.3, 3);
    addRing(tx, ty, 8, 94, 0.09, 0.52, 0, Math.PI * 2, 1.1, 0);
    const count = mobile ? 18 : 32;
    for (let k = 0; k < count; k++) {
      const i = bursts.alloc();
      if (i < 0) break;
      bursts.mode[i] = MODE_BEZIER_STREAM;
      bursts.sx[i] = sx; bursts.sy[i] = sy;
      bursts.tx[i] = tx + (Math.random() - 0.5) * 18;
      bursts.ty[i] = ty + (Math.random() - 0.5) * 10;
      bursts.cx[i] = (sx + tx) * 0.5 + (Math.random() - 0.5) * 48;
      bursts.cy[i] = Math.min(sy, ty) - 42 - Math.random() * 28;
      bursts.x[i] = sx; bursts.y[i] = sy; bursts.px[i] = sx; bursts.py[i] = sy;
      bursts.age[i] = -(Math.random() * 0.14);
      bursts.maxAge[i] = 0.48 + Math.random() * 0.22;
      bursts.size[i] = 2.0 + Math.random() * 1.4;
      bursts.alpha[i] = 0.72 + Math.random() * 0.25;
      bursts.seed[i] = Math.random() * Math.PI * 2;
      bursts.colorIdx[i] = Math.random() < 0.55 ? 3 : 0;
      bursts.hasStreak[i] = 1;
    }
    burstDirty = true;
  };

  const spawnTradeBurst = (ev: Extract<PmAmmFxEvent, { type: "trade:confirmed" }>) => {
    if (reduced) return;
    const isBuyYes = ev.dir === "usdcToYes";
    const isBuyNo = ev.dir === "usdcToNo";
    const isSell = ev.dir === "yesToUsdc" || ev.dir === "noToUsdc";
    const colorIdx = isBuyYes || ev.dir === "yesToUsdc" ? 1 : 2;
    const bar = document.querySelector<HTMLElement>(`[data-fx-prob-bar="${ev.marketPda}"]`);
    const walletPill = document.querySelector<HTMLElement>("[data-fx-wallet-pill]");
    let sx: number, sy: number, tx: number, ty: number;
    if (isSell) {
      [sx, sy] = centerOf(ev.originRect, bar);
      [tx, ty] = centerOf(undefined, walletPill);
    } else {
      [sx, sy] = centerOf(ev.originRect, bar);
      if (bar) {
        const br = bar.getBoundingClientRect();
        tx = br.left + br.width * clamp(ev.priceAfter, 0.04, 0.96);
        ty = br.top + br.height * 0.5;
        bar.style.setProperty("--fx-impact-x", `${(ev.priceAfter * 100).toFixed(1)}%`);
        bar.classList.remove("fx-impact");
        void bar.offsetWidth;
        bar.classList.add("fx-impact");
      } else {
        tx = sx; ty = sy - 80;
      }
    }

    const amountUsdc = ev.amountRaw / 1e6;
    const intensity = clamp(0.75 + Math.log10(Math.max(1, amountUsdc)) * 0.32, 0.75, 1.45);
    const theta = Math.atan2(ty - sy, tx - sx);
    addRing(sx, sy, 10, 88 * intensity, 0, 0.34, theta, 1.9, 2.0, colorIdx);

    const count = isSell ? (mobile ? 12 : 20) : Math.round((mobile ? 22 : 38) * intensity);
    for (let k = 0; k < count; k++) {
      const i = bursts.alloc();
      if (i < 0) break;
      bursts.mode[i] = MODE_BEZIER_EMBER;
      bursts.sx[i] = sx; bursts.sy[i] = sy;
      bursts.tx[i] = tx + (Math.random() - 0.5) * 10;
      bursts.ty[i] = ty + (Math.random() - 0.5) * 8;
      bursts.cx[i] = (sx + tx) * 0.5 + (Math.random() - 0.5) * 70;
      bursts.cy[i] = (sy + ty) * 0.5 - 24 + (Math.random() - 0.5) * 40;
      bursts.x[i] = sx; bursts.y[i] = sy; bursts.px[i] = sx; bursts.py[i] = sy;
      bursts.age[i] = -(Math.random() * 0.15);
      bursts.maxAge[i] = 0.44 + Math.random() * 0.24;
      bursts.size[i] = 2.0 + Math.random() * 1.6;
      bursts.alpha[i] = 0.8 + Math.random() * 0.2;
      bursts.seed[i] = Math.random() * Math.PI * 2;
      bursts.colorIdx[i] = isBuyYes || isBuyNo ? colorIdx : (Math.random() < 0.5 ? 0 : colorIdx);
      bursts.hasStreak[i] = 1;
    }
    burstDirty = true;
  };

  const spawnClaimBurst = (ev: Extract<PmAmmFxEvent, { type: "market:claimed" }>) => {
    if (reduced) return;
    const [sx, sy] = centerOf(ev.originRect, document.querySelector(`[data-fx-card="mkt:${ev.marketPda}"]`));
    const [tx, ty] = centerOf(undefined, document.querySelector("[data-fx-wallet-pill]"));
    const winCol = ev.winner === "no" ? 2 : 1;
    addRing(sx, sy, 10, 115, 0, 0.58, 0, Math.PI * 2, 1.8, 3);
    addRing(sx, sy, 10, 175, 0.095, 0.72, 0, Math.PI * 2, 1.4, winCol);
    const count = mobile ? 24 : 44;
    for (let k = 0; k < count; k++) {
      const i = bursts.alloc();
      if (i < 0) break;
      const ang = (k / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 95 + Math.random() * 95;
      bursts.mode[i] = MODE_RADIAL_TO_TARGET;
      bursts.x[i] = sx; bursts.y[i] = sy; bursts.px[i] = sx; bursts.py[i] = sy;
      bursts.vx[i] = Math.cos(ang) * spd;
      bursts.vy[i] = Math.sin(ang) * spd;
      bursts.tx[i] = tx; bursts.ty[i] = ty;
      bursts.age[i] = 0;
      bursts.maxAge[i] = 0.95 + Math.random() * 0.22;
      bursts.size[i] = 2.0 + Math.random() * 1.5;
      bursts.alpha[i] = 0.85;
      bursts.drag[i] = 4.2;
      bursts.colorIdx[i] = k % 2 === 0 ? 3 : winCol;
      bursts.hasStreak[i] = 1;
    }
    burstDirty = true;
  };

  const spawnResolvedBurst = (marketPda: string, winner: "yes" | "no") => {
    if (reduced) return;
    const [sx, sy] = centerOf(undefined, document.querySelector(`[data-fx-card="mkt:${marketPda}"]`));
    const col = winner === "yes" ? 1 : 2;
    addRing(sx, sy, 12, 120, 0, 0.68, 0, Math.PI * 2, 1.5, col);
    for (let k = 0; k < 18; k++) {
      const i = bursts.alloc();
      if (i < 0) break;
      bursts.mode[i] = MODE_BALLISTIC;
      bursts.x[i] = sx + (Math.random() - 0.5) * 80;
      bursts.y[i] = sy + (Math.random() - 0.5) * 20;
      bursts.px[i] = bursts.x[i]; bursts.py[i] = bursts.y[i];
      bursts.vx[i] = (Math.random() - 0.5) * 26;
      bursts.vy[i] = -22 - Math.random() * 26;
      bursts.age[i] = 0; bursts.maxAge[i] = 0.8 + Math.random() * 0.4;
      bursts.size[i] = 1.8 + Math.random() * 1.2;
      bursts.alpha[i] = 0.72; bursts.drag[i] = 1.8;
      bursts.colorIdx[i] = col; bursts.hasStreak[i] = 0;
    }
    burstDirty = true;
  };

  const stepAmbient = (dt: number) => {
    yesProbSmooth += (yesProbTarget - yesProbSmooth) * (1 - Math.exp(-dt * 1.6));
    const skew = (yesProbSmooth - 0.5) * 2;
    const biasX = skew * 14;
    const biasY = -Math.abs(skew) * 3 - skew * 6;
    const pad = 24;

    ambCtx.clearRect(0, 0, w, h);
    ambCtx.globalCompositeOperation = "lighter";

    for (let i = 0; i < amb.activeCount; i++) {
      let x = amb.x[i];
      let y = amb.y[i];
      const z = amb.z[i];
      evalCurl(x, y, simTime, curlOut);
      x += (curlOut[0] * 16 + biasX) * z * dt;
      y += (curlOut[1] * 16 + biasY) * z * dt;

      let wrapped = false;
      if (x < -pad) { x = w + pad; wrapped = true; }
      else if (x > w + pad) { x = -pad; wrapped = true; }
      if (y < -pad) { y = h + pad; wrapped = true; }
      else if (y > h + pad) { y = -pad; wrapped = true; }
      if (wrapped) amb.colorIdx[i] = colorForSlot(amb.slotU[i], skew);

      amb.x[i] = x;
      amb.y[i] = y;

      const edgeX = clamp(Math.min(x, w - x) / 36, 0, 1);
      const edgeY = clamp(Math.min(y, h - y) / 36, 0, 1);
      const breath = 0.72 + 0.28 * Math.sin(simTime * 0.9 + amb.phase[i]);
      const a = amb.baseAlpha[i] * breath * edgeX * edgeY;
      if (a < 0.01) continue;
      const r = amb.radius[i] * 3.1;
      ambCtx.globalAlpha = a;
      ambCtx.drawImage(atlas, amb.colorIdx[i] * 32, 0, 32, 32, x - r, y - r, r * 2, r * 2);
    }
    ambCtx.globalAlpha = 1;
    ambCtx.globalCompositeOperation = "source-over";
  };

  const stepBursts = (dt: number) => {
    if (bursts.activeCount === 0 && rings.activeCount === 0) {
      if (burstDirty) {
        burstCtx.clearRect(0, 0, w, h);
        burstDirty = false;
      }
      return;
    }

    burstCtx.clearRect(0, 0, w, h);
    burstCtx.globalCompositeOperation = "lighter";

    // Rings
    for (let i = rings.activeCount - 1; i >= 0; i--) {
      rings.age[i] += dt;
      if (rings.age[i] < 0) continue;
      const u = rings.age[i] / rings.maxAge[i];
      if (u >= 1) { rings.swapRemove(i); continue; }
      const ease = 1 - Math.pow(1 - u, 3);
      const rad = rings.startR[i] + (rings.maxR[i] - rings.startR[i]) * ease;
      const alpha = Math.pow(1 - u, 2);
      const span = rings.arcSpan[i];
      const sa = span >= Math.PI * 1.99 ? 0 : rings.startAngle[i] - span * 0.5;
      const ea = span >= Math.PI * 1.99 ? Math.PI * 2 : rings.startAngle[i] + span * 0.5;
      burstCtx.strokeStyle = FX_COLORS[rings.colorIdx[i]].stroke;
      burstCtx.lineWidth = Math.max(0.4, rings.lineWidth[i] * (1 - u * 0.7));
      burstCtx.globalAlpha = alpha;
      burstCtx.beginPath();
      burstCtx.arc(rings.x[i], rings.y[i], rad, sa, ea);
      burstCtx.stroke();
    }

    // Particles
    for (let i = bursts.activeCount - 1; i >= 0; i--) {
      bursts.age[i] += dt;
      if (bursts.age[i] < 0) continue;
      const age = bursts.age[i];
      const maxAge = bursts.maxAge[i];
      const u = age / maxAge;
      if (u >= 1) {
        // Impact micro-sparks on bezier ember arrival
        if (bursts.mode[i] === MODE_BEZIER_EMBER && Math.random() < 0.25) {
          const j = bursts.alloc();
          if (j >= 0) {
            bursts.mode[j] = MODE_BALLISTIC;
            bursts.x[j] = bursts.tx[i]; bursts.y[j] = bursts.ty[i];
            bursts.px[j] = bursts.tx[i]; bursts.py[j] = bursts.ty[i];
            bursts.vx[j] = (Math.random() - 0.5) * 110;
            bursts.vy[j] = (Math.random() - 0.5) * 40;
            bursts.age[j] = 0; bursts.maxAge[j] = 0.24;
            bursts.size[j] = 1.3; bursts.alpha[j] = 0.75;
            bursts.drag[j] = 5.5; bursts.colorIdx[j] = bursts.colorIdx[i]; bursts.hasStreak[j] = 0;
          }
        }
        bursts.swapRemove(i);
        continue;
      }

      bursts.px[i] = bursts.x[i];
      bursts.py[i] = bursts.y[i];
      const mode = bursts.mode[i];
      let a = bursts.alpha[i];

      if (mode === MODE_BEZIER_STREAM || mode === MODE_BEZIER_EMBER) {
        const t = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        const inv = 1 - t;
        let nx = inv * inv * bursts.sx[i] + 2 * inv * t * bursts.cx[i] + t * t * bursts.tx[i];
        let ny = inv * inv * bursts.sy[i] + 2 * inv * t * bursts.cy[i] + t * t * bursts.ty[i];
        if (mode === MODE_BEZIER_EMBER) {
          const sway = Math.sin(u * Math.PI * 2 + bursts.seed[i]) * 14 * (1 - u);
          ny += sway;
        }
        bursts.x[i] = nx; bursts.y[i] = ny;
        a *= Math.sin(Math.min(1, u * 4) * Math.PI * 0.5) * (1 - Math.pow(u, 3));
      } else if (mode === MODE_RADIAL_TO_TARGET) {
        if (age < 0.36) {
          const d = Math.exp(-bursts.drag[i] * dt);
          bursts.vx[i] *= d; bursts.vy[i] *= d;
          bursts.x[i] += bursts.vx[i] * dt;
          bursts.y[i] += bursts.vy[i] * dt;
        } else {
          const pull = 1 - Math.exp(-dt * 8.5);
          bursts.x[i] += (bursts.tx[i] - bursts.x[i]) * pull;
          bursts.y[i] += (bursts.ty[i] - bursts.y[i]) * pull;
        }
        a *= (1 - Math.pow(u, 2.5));
      } else {
        const d = Math.exp(-bursts.drag[i] * dt);
        bursts.vx[i] *= d; bursts.vy[i] *= d;
        bursts.x[i] += bursts.vx[i] * dt;
        bursts.y[i] += bursts.vy[i] * dt;
        a *= (1 - u);
      }

      if (a < 0.01) continue;
      const col = bursts.colorIdx[i];
      if (bursts.hasStreak[i]) {
        burstCtx.strokeStyle = FX_COLORS[col].stroke;
        burstCtx.lineWidth = 1.35;
        burstCtx.globalAlpha = a * 0.45;
        burstCtx.beginPath();
        burstCtx.moveTo(bursts.px[i], bursts.py[i]);
        burstCtx.lineTo(bursts.x[i], bursts.y[i]);
        burstCtx.stroke();
      }
      const r = bursts.size[i] * 3.0;
      burstCtx.globalAlpha = a;
      burstCtx.drawImage(atlas, col * 32, 0, 32, 32, bursts.x[i] - r, bursts.y[i] - r, r * 2, r * 2);
    }

    burstCtx.globalAlpha = 1;
    burstCtx.globalCompositeOperation = "source-over";
  };

  const loop = (ts: number) => {
    rafId = null;
    if (document.hidden || reduced) return;
    const dt = lastTs ? Math.min((ts - lastTs) * 0.001, 0.05) : 0.016;
    lastTs = ts;
    simTime += dt;

    if (!downgraded) {
      emaDt = emaDt * 0.94 + dt * 0.06;
      if (emaDt > 0.022) {
        slowAccum += dt;
        if (slowAccum > 1.5) {
          downgraded = true;
          amb.activeCount = Math.max(24, Math.round(amb.activeCount * 0.65));
          resize();
        }
      } else {
        slowAccum = 0;
      }
    }

    stepAmbient(dt);
    stepBursts(dt);
    rafId = requestAnimationFrame(loop);
  };

  const start = () => {
    if (reduced) { drawStaticAmbient(); return; }
    if (!document.hidden && rafId === null) {
      lastTs = 0;
      rafId = requestAnimationFrame(loop);
    }
  };
  const stop = () => {
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  };

  const onVis = () => {
    if (document.hidden) { stop(); bursts.activeCount = 0; rings.activeCount = 0; }
    else start();
  };
  const onReduced = () => {
    reduced = reducedMQ.matches;
    if (reduced) { stop(); bursts.activeCount = 0; rings.activeCount = 0; burstCtx.clearRect(0, 0, w, h); drawStaticAmbient(); }
    else start();
  };
  const onFx = (e: Event) => {
    const d = (e as CustomEvent<PmAmmFxEvent>).detail;
    if (!d) return;
    if (d.type === "market:state") {
      yesProbTarget = clamp(d.yesProb, 0.02, 0.98);
      for (const [pda, win] of Object.entries(d.resolvedMap)) {
        const was = knownResolved.get(pda);
        const nowRes = win !== null;
        if (was === false && nowRes && win) spawnResolvedBurst(pda, win);
        knownResolved.set(pda, nowRes);
      }
    } else if (d.type === "faucet:funded") {
      spawnFaucetBurst(d.originRect);
    } else if (d.type === "trade:confirmed") {
      spawnTradeBurst(d);
    } else if (d.type === "market:claimed") {
      spawnClaimBurst(d);
    } else if (d.type === "market:resolved") {
      spawnResolvedBurst(d.marketPda, d.winner);
    }
  };

  seedAmbient();
  resize();
  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", onVis);
  reducedMQ.addEventListener("change", onReduced);
  window.addEventListener("pmamm:fx", onFx);
  start();

  return () => {
    stop();
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", onVis);
    reducedMQ.removeEventListener("change", onReduced);
    window.removeEventListener("pmamm:fx", onFx);
  };
}
