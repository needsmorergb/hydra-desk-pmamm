import { clamp, lookAt, multiply, perspective, probit } from "./math";
import { NODES_FRAG, NODES_VERT, SURFACE_FRAG, SURFACE_VERT } from "./shaders";
import type { PmAmmFxEvent } from "../fx/events";

export interface PmAmmSceneState {
  yesProb: number;
  spotDelta: number;
  tauNow: number;
}

export interface PmAmmSceneController {
  setState(next: Partial<PmAmmSceneState>): void;
  triggerTradePulse(side: "yes" | "no", intensity?: number): void;
  destroy(): void;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function link(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const p = gl.createProgram();
  if (!p) return null;
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    gl.deleteProgram(p);
    return null;
  }
  return p;
}

function buildGrid(nx: number, nz: number): { verts: Float32Array; indices: Uint16Array } {
  const verts = new Float32Array((nx + 1) * (nz + 1) * 2);
  let k = 0;
  for (let iz = 0; iz <= nz; iz++) {
    const tau = 0.06 + (iz / nz) * 0.94;
    for (let ix = 0; ix <= nx; ix++) {
      const u = -3.2 + (ix / nx) * 6.4;
      verts[k++] = u;
      verts[k++] = tau;
    }
  }
  const indices = new Uint16Array(nx * nz * 6);
  let p = 0;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * (nx + 1) + ix;
      const b = a + 1;
      const c = a + (nx + 1);
      const d = c + 1;
      indices[p++] = a; indices[p++] = b; indices[p++] = c;
      indices[p++] = b; indices[p++] = d; indices[p++] = c;
    }
  }
  return { verts, indices };
}

function buildNodes(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  let seed = 4219;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let i = 0; i < count; i++) {
    out[i * 3] = -2.6 + rnd() * 5.2;
    out[i * 3 + 1] = 0.1 + rnd() * 0.82;
    out[i * 3 + 2] = rnd() * Math.PI * 2;
  }
  return out;
}

function mountCanvas2DFallback(canvas: HTMLCanvasElement, state: { yesProb: number }): PmAmmSceneController {
  const ctx = canvas.getContext("2d");
  const draw = () => {
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const ammU = probit(clamp(state.yesProb, 0.02, 0.98));
    ctx.lineWidth = 1;
    for (let iz = 0; iz <= 14; iz++) {
      const tau = 0.08 + (iz / 14) * 0.9;
      const lDecay = Math.sqrt(tau);
      const sig = 0.72 + 0.42 * lDecay;
      const depth = 1 - iz / 14;
      ctx.strokeStyle = `rgba(75,161,228,${(0.06 + 0.18 * depth).toFixed(3)})`;
      ctx.beginPath();
      for (let ix = 0; ix <= 36; ix++) {
        const u = -3.0 + (ix / 36) * 6.0;
        const z = (u - ammU * 0.35) / sig;
        const elev = 2.2 * lDecay * 0.39894228 * Math.exp(-0.5 * z * z);
        const sx = w * 0.5 + u * w * (0.14 + 0.09 * depth);
        const sy = h * (0.28 + 0.56 * depth) - elev * h * 0.22;
        if (ix === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }
  };
  const onResize = () => draw();
  window.addEventListener("resize", onResize);
  draw();
  return {
    setState(next) { if (next.yesProb !== undefined) state.yesProb = next.yesProb; draw(); },
    triggerTradePulse() { draw(); },
    destroy() { window.removeEventListener("resize", onResize); },
  };
}

export function initPmAmmScene(): PmAmmSceneController {
  let canvas = document.getElementById("pmamm-bg") as HTMLCanvasElement | null;
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.id = "pmamm-bg";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);
  }

  const target: PmAmmSceneState = { yesProb: 0.5, spotDelta: 0, tauNow: 0.45 };
  const cur: PmAmmSceneState = { ...target };
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    depth: true,
    powerPreference: window.innerWidth < 768 ? "default" : "high-performance",
    premultipliedAlpha: true,
  });
  if (!gl) return mountCanvas2DFallback(canvas, cur);

  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const lowPower = coarse || window.innerWidth < 768 || (navigator.hardwareConcurrency || 4) <= 4;
  const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = reducedMQ.matches;

  let surfProg: WebGLProgram | null = null;
  let nodeProg: WebGLProgram | null = null;
  let surfVao: WebGLVertexArrayObject | null = null;
  let nodeVao: WebGLVertexArrayObject | null = null;
  let indexCount = 0;
  let nodeCount = lowPower ? 0 : 140;
  let uLocs: Record<string, WebGLUniformLocation | null> = {};
  let nLocs: Record<string, WebGLUniformLocation | null> = {};

  const setupGL = () => {
    surfProg = link(gl, SURFACE_VERT, SURFACE_FRAG);
    nodeProg = lowPower ? null : link(gl, NODES_VERT, NODES_FRAG);
    if (!surfProg) return;
    const { verts, indices } = buildGrid(lowPower ? 48 : 96, lowPower ? 32 : 64);
    indexCount = indices.length;

    surfVao = gl.createVertexArray();
    gl.bindVertexArray(surfVao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    const names = ["uViewProj", "uTime", "uYesProb", "uAmmU", "uSpotDelta", "uTauNow", "uPointer", "uTradePulse", "uPulseSide", "uReducedMotion", "uCamPos"];
    uLocs = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(surfProg!, n)]));

    if (nodeProg && nodeCount > 0) {
      nodeVao = gl.createVertexArray();
      gl.bindVertexArray(nodeVao);
      const nb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, nb);
      gl.bufferData(gl.ARRAY_BUFFER, buildNodes(nodeCount), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      nLocs = {
        uViewProj: gl.getUniformLocation(nodeProg, "uViewProj"),
        uTime: gl.getUniformLocation(nodeProg, "uTime"),
        uAmmU: gl.getUniformLocation(nodeProg, "uAmmU"),
        uReducedMotion: gl.getUniformLocation(nodeProg, "uReducedMotion"),
      };
    }
    gl.bindVertexArray(null);
  };

  setupGL();

  let renderScale = 1.0;
  let dirtyResize = true;
  let ptrTargetX = 0, ptrTargetY = 0;
  let ptrX = 0, ptrY = 0;
  let simTime = 0;
  let pulseVal = 0;
  let pulseSide = 0;
  let rafId: number | null = null;
  let lastTs = 0;
  let emaMs = 16;
  let slowFrames = 0;
  let downgraded = false;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2.0) * renderScale;
    const w = Math.max(1, Math.round(window.innerWidth * dpr));
    const h = Math.max(1, Math.round(window.innerHeight * dpr));
    if (canvas!.width !== w || canvas!.height !== h) {
      canvas!.width = w;
      canvas!.height = h;
    }
    gl.viewport(0, 0, w, h);
    dirtyResize = false;
  };

  const renderFrame = (dt: number) => {
    if (!surfProg || !surfVao) return;
    if (dirtyResize) resize();

    const damp = 1 - Math.exp(-dt * 4.0);
    cur.yesProb += (target.yesProb - cur.yesProb) * damp;
    cur.spotDelta += (target.spotDelta - cur.spotDelta) * damp;
    cur.tauNow += (target.tauNow - cur.tauNow) * damp;

    const pDamp = 1 - Math.exp(-dt * 6.5);
    ptrX += (ptrTargetX - ptrX) * pDamp;
    ptrY += (ptrTargetY - ptrY) * pDamp;

    if (!reduced) {
      simTime += dt;
      if (pulseVal > 0.002) pulseVal *= Math.exp(-2.8 * dt);
      else pulseVal = 0;
    }

    const aspect = canvas!.width / Math.max(canvas!.height, 1);
    const yaw = (reduced ? 0 : ptrX) * 0.14;
    const pitch = (reduced ? 0 : ptrY) * 0.07;
    const camPos: [number, number, number] = [Math.sin(yaw) * 4.9, 2.35 + pitch * 1.4, Math.cos(yaw) * 4.9];
    const vp = multiply(perspective((38 * Math.PI) / 180, aspect, 0.1, 40), lookAt(camPos, [0, 0.08, -0.35], [0, 1, 0]));
    const ammU = probit(clamp(cur.yesProb, 0.015, 0.985));

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);

    gl.useProgram(surfProg);
    gl.bindVertexArray(surfVao);
    gl.uniformMatrix4fv(uLocs.uViewProj, false, vp);
    gl.uniform1f(uLocs.uTime, reduced ? 0 : simTime);
    gl.uniform1f(uLocs.uYesProb, cur.yesProb);
    gl.uniform1f(uLocs.uAmmU, ammU);
    gl.uniform1f(uLocs.uSpotDelta, cur.spotDelta);
    gl.uniform1f(uLocs.uTauNow, cur.tauNow);
    gl.uniform2f(uLocs.uPointer, ptrX, ptrY);
    gl.uniform1f(uLocs.uTradePulse, pulseVal);
    gl.uniform1f(uLocs.uPulseSide, pulseSide);
    gl.uniform1f(uLocs.uReducedMotion, reduced ? 1 : 0);
    gl.uniform3f(uLocs.uCamPos, camPos[0], camPos[1], camPos[2]);
    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);

    if (nodeProg && nodeVao && nodeCount > 0 && !downgraded) {
      gl.depthMask(false);
      gl.useProgram(nodeProg);
      gl.bindVertexArray(nodeVao);
      gl.uniformMatrix4fv(nLocs.uViewProj, false, vp);
      gl.uniform1f(nLocs.uTime, reduced ? 0 : simTime);
      gl.uniform1f(nLocs.uAmmU, ammU);
      gl.uniform1f(nLocs.uReducedMotion, reduced ? 1 : 0);
      gl.drawArrays(gl.POINTS, 0, nodeCount);
      gl.depthMask(true);
    }
    gl.bindVertexArray(null);
  };

  const loop = (ts: number) => {
    rafId = null;
    if (document.hidden || reduced) return;
    const rawMs = lastTs ? ts - lastTs : 16;
    lastTs = ts;
    const dt = Math.min(rawMs * 0.001, 0.05);

    if (!downgraded && rawMs < 120) {
      emaMs = emaMs * 0.92 + rawMs * 0.08;
      if (emaMs > 24) {
        if (++slowFrames > 30) {
          downgraded = true;
          renderScale = 0.75;
          dirtyResize = true;
        }
      } else {
        slowFrames = 0;
      }
    }

    renderFrame(dt);
    rafId = requestAnimationFrame(loop);
  };

  const start = () => {
    if (reduced) { renderFrame(0.016); return; }
    if (!document.hidden && rafId === null) {
      lastTs = 0;
      rafId = requestAnimationFrame(loop);
    }
  };
  const stop = () => {
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  };

  const ro = new ResizeObserver(() => {
    dirtyResize = true;
    if (reduced) renderFrame(0.016);
  });
  ro.observe(document.documentElement);

  const onPointer = (e: PointerEvent) => {
    if (coarse || reduced) return;
    ptrTargetX = clamp((e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1, -1, 1);
    ptrTargetY = clamp((e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1, -1, 1);
  };
  const onVis = () => { if (document.hidden) stop(); else start(); };
  const onReduced = () => { reduced = reducedMQ.matches; if (reduced) { stop(); renderFrame(0.016); } else start(); };
  const onCtxLost = (e: Event) => { e.preventDefault(); stop(); };
  const onCtxRestored = () => { setupGL(); dirtyResize = true; start(); };
  const onFx = (e: Event) => {
    const d = (e as CustomEvent<PmAmmFxEvent>).detail;
    if (!d) return;
    if (d.type === "market:state") {
      target.yesProb = clamp(d.yesProb, 0.02, 0.98);
      if (d.spotDelta !== undefined) target.spotDelta = clamp(d.spotDelta, -1, 1);
      if (d.tauNow !== undefined) target.tauNow = clamp(d.tauNow, 0.08, 0.96);
      if (reduced) renderFrame(0.016);
    } else if (d.type === "trade:confirmed") {
      pulseSide = d.dir === "usdcToYes" || d.dir === "noToUsdc" ? 1 : -1;
      pulseVal = 1.0;
      if (reduced) renderFrame(0.016);
    } else if (d.type === "market:claimed" && d.winner) {
      pulseSide = d.winner === "yes" ? 1 : -1;
      pulseVal = 1.0;
    }
  };

  window.addEventListener("pointermove", onPointer, { passive: true });
  document.addEventListener("visibilitychange", onVis);
  reducedMQ.addEventListener("change", onReduced);
  canvas.addEventListener("webglcontextlost", onCtxLost);
  canvas.addEventListener("webglcontextrestored", onCtxRestored);
  window.addEventListener("pmamm:fx", onFx);

  start();

  return {
    setState(next) {
      if (next.yesProb !== undefined) target.yesProb = clamp(next.yesProb, 0.02, 0.98);
      if (next.spotDelta !== undefined) target.spotDelta = clamp(next.spotDelta, -1, 1);
      if (next.tauNow !== undefined) target.tauNow = clamp(next.tauNow, 0.08, 0.96);
      if (reduced) renderFrame(0.016);
    },
    triggerTradePulse(side, intensity = 1) {
      pulseSide = side === "yes" ? 1 : -1;
      pulseVal = clamp(intensity, 0.4, 1);
      if (reduced) renderFrame(0.016);
    },
    destroy() {
      stop();
      ro.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVis);
      reducedMQ.removeEventListener("change", onReduced);
      canvas?.removeEventListener("webglcontextlost", onCtxLost);
      canvas?.removeEventListener("webglcontextrestored", onCtxRestored);
      window.removeEventListener("pmamm:fx", onFx);
    },
  };
}
