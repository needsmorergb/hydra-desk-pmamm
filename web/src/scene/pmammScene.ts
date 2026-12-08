import { clamp, lookAt, multiply, perspective, probit } from "./math";
import { SURFACE_FRAG, SURFACE_VERT } from "./shaders";

/** Inputs the widget renders: pool odds, spot vs strike (-1..1) and how much time is left (0..1). */
export interface SurfaceState {
  yesProb: number;
  spotDelta: number;
  tauNow: number;
}

export interface SurfaceWidgetController {
  setState(next: Partial<SurfaceState>): void;
  triggerTradePulse(side: "yes" | "no", intensity?: number): void;
  /** Stops (true) or resumes (false) the animation loop, e.g. when offscreen or the tab is hidden. */
  setPaused(paused: boolean): void;
  /** Orbit by a delta in radians (keyboard control). */
  orbitBy(dYaw: number, dPitch: number): void;
  readonly mode: "webgl2" | "canvas2d";
  destroy(): void;
}

export interface SurfaceWidgetOptions {
  initial?: Partial<SurfaceState>;
}

const YAW_LIMIT = 0.9;
const PITCH_MIN = -0.35;
const PITCH_MAX = 0.6;
const MAX_DPR = 1.5;

function dprNow(): number {
  return Math.min(window.devicePixelRatio || 1, MAX_DPR);
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error("pm-AMM surface: createShader failed");
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s) ?? "";
    gl.deleteShader(s);
    throw new Error(`pm-AMM surface: ${type === gl.VERTEX_SHADER ? "vertex" : "fragment"} shader failed: ${log}`);
  }
  return s;
}

function link(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  let fs: WebGLShader;
  try {
    fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  } catch (e) {
    gl.deleteShader(vs);
    throw e;
  }
  const p = gl.createProgram();
  if (!p) throw new Error("pm-AMM surface: createProgram failed");
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p) ?? "";
    gl.deleteProgram(p);
    throw new Error(`pm-AMM surface: program link failed: ${log}`);
  }
  return p;
}

function buildGrid(nx: number, nz: number): { verts: Float32Array; indices: Uint16Array } {
  const verts = new Float32Array((nx + 1) * (nz + 1) * 2);
  let k = 0;
  for (let iz = 0; iz <= nz; iz++) {
    const tau = 0.06 + (iz / nz) * 0.94;
    for (let ix = 0; ix <= nx; ix++) {
      verts[k++] = -3.2 + (ix / nx) * 6.4;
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

function makeCanvas(container: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  // Fill the bounded box without feeding the backing-store size back into layout.
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.touchAction = "pan-y";
  canvas.style.cursor = "grab";
  container.appendChild(canvas);
  return canvas;
}

/** Sizes the backing store to the canvas's CSS box × capped DPR. Returns true if it changed. */
function fitCanvas(canvas: HTMLCanvasElement, scale = 1): boolean {
  const dpr = dprNow() * scale;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w;
  canvas.height = h;
  return true;
}

interface Orbit {
  yaw: number;
  pitch: number;
}

/** Drag-to-orbit on the canvas only (pointer capture; no window-wide listeners). */
function attachOrbit(canvas: HTMLCanvasElement, orbit: Orbit, onChange: () => void): () => void {
  let dragId: number | null = null;
  let lastX = 0;
  let lastY = 0;
  const down = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    dragId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = "grabbing";
  };
  const move = (e: PointerEvent) => {
    if (dragId !== e.pointerId) return;
    const w = Math.max(canvas.clientWidth, 1);
    const h = Math.max(canvas.clientHeight, 1);
    orbit.yaw = clamp(orbit.yaw + ((e.clientX - lastX) / w) * 2.2, -YAW_LIMIT, YAW_LIMIT);
    orbit.pitch = clamp(orbit.pitch + ((e.clientY - lastY) / h) * 1.2, PITCH_MIN, PITCH_MAX);
    lastX = e.clientX;
    lastY = e.clientY;
    onChange();
  };
  const end = (e: PointerEvent) => {
    if (dragId !== e.pointerId) return;
    dragId = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    canvas.style.cursor = "grab";
  };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("lostpointercapture", end);
  return () => {
    canvas.removeEventListener("pointerdown", down);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerup", end);
    canvas.removeEventListener("pointercancel", end);
    canvas.removeEventListener("lostpointercapture", end);
  };
}

/** Static 2D wireframe of the same manifold, used when WebGL2 is unavailable or the shader fails. */
function mountCanvas2D(container: HTMLElement, state: SurfaceState): SurfaceWidgetController {
  const canvas = makeCanvas(container);
  const ctx = canvas.getContext("2d");
  const orbit: Orbit = { yaw: 0, pitch: 0 };
  const draw = () => {
    if (!ctx) return;
    fitCanvas(canvas);
    const dpr = dprNow();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const ammU = probit(clamp(state.yesProb, 0.02, 0.98));
    const skewX = orbit.yaw * 0.25;
    ctx.lineWidth = 1;
    for (let iz = 0; iz <= 14; iz++) {
      const tau = 0.08 + (iz / 14) * 0.9;
      const lDecay = Math.sqrt(tau);
      const sig = 0.72 + 0.42 * lDecay;
      const depth = 1 - iz / 14;
      ctx.strokeStyle = `rgba(75,161,228,${(0.12 + 0.3 * depth).toFixed(3)})`;
      ctx.beginPath();
      for (let ix = 0; ix <= 48; ix++) {
        const u = -3.0 + (ix / 48) * 6.0;
        const z = (u - ammU * 0.35) / sig;
        const elev = 2.2 * lDecay * 0.39894228 * Math.exp(-0.5 * z * z);
        const sx = w * 0.5 + u * w * (0.1 + 0.06 * depth) + skewX * w * (depth - 0.5);
        const sy = h * (0.22 + (0.62 + orbit.pitch * 0.1) * depth) - elev * h * 0.32;
        if (ix === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }
  };
  const detachOrbit = attachOrbit(canvas, orbit, draw);
  const ro = new ResizeObserver(draw);
  ro.observe(canvas);
  draw();
  return {
    mode: "canvas2d",
    setState(next) {
      Object.assign(state, next);
      draw();
    },
    triggerTradePulse() {},
    setPaused() {},
    orbitBy(dYaw, dPitch) {
      orbit.yaw = clamp(orbit.yaw + dYaw, -YAW_LIMIT, YAW_LIMIT);
      orbit.pitch = clamp(orbit.pitch + dPitch, PITCH_MIN, PITCH_MAX);
      draw();
    },
    destroy() {
      ro.disconnect();
      detachOrbit();
      canvas.remove();
    },
  };
}

const UNIFORMS = [
  "uViewProj",
  "uTime",
  "uYesProb",
  "uAmmU",
  "uSpotDelta",
  "uTauNow",
  "uTradePulse",
  "uPulseSide",
  "uReducedMotion",
  "uCamPos",
] as const;
type UniformName = (typeof UNIFORMS)[number];

/**
 * Mounts the pm-AMM surface inside `container` (a bounded box; the widget fills it).
 * Owns its canvas: creates it on mount, removes it and frees every GPU object on destroy.
 */
export function createSurfaceWidget(container: HTMLElement, opts: SurfaceWidgetOptions = {}): SurfaceWidgetController {
  const target: SurfaceState = { yesProb: 0.5, spotDelta: 0, tauNow: 0.45, ...opts.initial };
  target.yesProb = clamp(target.yesProb, 0.02, 0.98);
  target.spotDelta = clamp(target.spotDelta, -1, 1);
  target.tauNow = clamp(target.tauNow, 0.08, 0.96);
  const cur: SurfaceState = { ...target };

  const canvas = makeCanvas(container);
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, depth: true, premultipliedAlpha: true });
  if (!gl) {
    canvas.remove();
    return mountCanvas2D(container, cur);
  }

  const lowPower =
    window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768 || (navigator.hardwareConcurrency || 4) <= 4;
  const reducedMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = reducedMQ.matches;

  let prog: WebGLProgram | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let vbo: WebGLBuffer | null = null;
  let ibo: WebGLBuffer | null = null;
  let indexCount = 0;
  let loc = {} as Record<UniformName, WebGLUniformLocation | null>;

  const releaseGL = () => {
    if (vao) gl.deleteVertexArray(vao);
    if (vbo) gl.deleteBuffer(vbo);
    if (ibo) gl.deleteBuffer(ibo);
    if (prog) gl.deleteProgram(prog);
    vao = vbo = ibo = prog = null;
  };

  const setupGL = () => {
    prog = link(gl, SURFACE_VERT, SURFACE_FRAG);
    const { verts, indices } = buildGrid(lowPower ? 56 : 96, lowPower ? 36 : 64);
    indexCount = indices.length;
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const p = prog;
    loc = Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(p, n)])) as typeof loc;
  };

  try {
    setupGL();
  } catch (e) {
    // Shader/link failure: report it, free what was made, and fall back to the 2D wireframe.
    console.warn(e);
    releaseGL();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
    return mountCanvas2D(container, cur);
  }

  const orbit: Orbit = { yaw: 0.18, pitch: 0 };
  let renderScale = 1;
  let dirtySize = true;
  let simTime = 0;
  let pulseVal = 0;
  let pulseSide = 0;
  let rafId: number | null = null;
  let lastTs = 0;
  let emaMs = 16;
  let slowFrames = 0;
  let downgraded = false;
  let paused = false;
  let destroyed = false;
  let contextLost = false;

  const renderFrame = (dt: number) => {
    if (destroyed || contextLost || !prog || !vao) return;
    if (dirtySize) {
      fitCanvas(canvas, renderScale);
      dirtySize = false;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);

    if (reduced || dt === 0) {
      // Static frame (reduced motion, paused or idle redraw): jump straight to the target.
      Object.assign(cur, target);
      if (reduced) pulseVal = 0;
    } else {
      const damp = 1 - Math.exp(-dt * 4.0);
      cur.yesProb += (target.yesProb - cur.yesProb) * damp;
      cur.spotDelta += (target.spotDelta - cur.spotDelta) * damp;
      cur.tauNow += (target.tauNow - cur.tauNow) * damp;
      simTime += dt;
      pulseVal = pulseVal > 0.002 ? pulseVal * Math.exp(-2.8 * dt) : 0;
    }

    const aspect = canvas.width / Math.max(canvas.height, 1);
    const dist = 4.9;
    const camPos: [number, number, number] = [
      Math.sin(orbit.yaw) * dist * Math.cos(orbit.pitch * 0.5),
      2.35 + orbit.pitch * 2.2,
      Math.cos(orbit.yaw) * dist * Math.cos(orbit.pitch * 0.5),
    ];
    const vp = multiply(perspective((40 * Math.PI) / 180, aspect, 0.1, 40), lookAt(camPos, [0, 0.08, -0.35], [0, 1, 0]));
    const ammU = probit(clamp(cur.yesProb, 0.015, 0.985));

    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.uniformMatrix4fv(loc.uViewProj, false, vp);
    gl.uniform1f(loc.uTime, reduced ? 0 : simTime);
    gl.uniform1f(loc.uYesProb, cur.yesProb);
    gl.uniform1f(loc.uAmmU, ammU);
    gl.uniform1f(loc.uSpotDelta, cur.spotDelta);
    gl.uniform1f(loc.uTauNow, cur.tauNow);
    gl.uniform1f(loc.uTradePulse, pulseVal);
    gl.uniform1f(loc.uPulseSide, pulseSide);
    gl.uniform1f(loc.uReducedMotion, reduced ? 1 : 0);
    gl.uniform3f(loc.uCamPos, camPos[0], camPos[1], camPos[2]);

    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.colorMask(true, true, true, true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    // Pass 1: depth only, so the translucent surface never blends over its own hidden folds.
    gl.disable(gl.BLEND);
    gl.colorMask(false, false, false, false);
    gl.depthFunc(gl.LESS);
    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);

    // Pass 2: colour for the front-most fragment only, premultiplied over the cleared background.
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);

    gl.depthMask(true);
    gl.bindVertexArray(null);
  };

  const shouldAnimate = () => !destroyed && !paused && !reduced && !contextLost && !document.hidden;

  const loop = (ts: number) => {
    rafId = null;
    if (!shouldAnimate()) return;
    const rawMs = lastTs ? ts - lastTs : 16;
    lastTs = ts;
    const dt = Math.min(rawMs * 0.001, 0.05);
    if (!downgraded && rawMs < 120) {
      emaMs = emaMs * 0.92 + rawMs * 0.08;
      if (emaMs > 24) {
        if (++slowFrames > 30) {
          downgraded = true;
          renderScale = 0.75;
          dirtySize = true;
        }
      } else {
        slowFrames = 0;
      }
    }
    renderFrame(dt);
    rafId = requestAnimationFrame(loop);
  };

  const stop = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
  /** Animate when allowed; otherwise draw one static frame so the widget is never blank. */
  const kick = () => {
    if (shouldAnimate()) {
      if (rafId === null) {
        lastTs = 0;
        rafId = requestAnimationFrame(loop);
      }
    } else {
      stop();
      if (!destroyed && !contextLost) renderFrame(0);
    }
  };
  /** Redraw after an input change when the loop isn't running. */
  const redrawIfIdle = () => {
    if (rafId === null && !destroyed && !contextLost) renderFrame(0);
  };

  const ro = new ResizeObserver(() => {
    dirtySize = true;
    redrawIfIdle();
  });
  ro.observe(canvas);

  const detachOrbit = attachOrbit(canvas, orbit, redrawIfIdle);
  const onVis = () => kick();
  const onReduced = () => {
    reduced = reducedMQ.matches;
    kick();
  };
  const onCtxLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    stop();
  };
  const onCtxRestored = () => {
    contextLost = false;
    try {
      setupGL();
    } catch (err) {
      console.warn(err);
      return;
    }
    dirtySize = true;
    kick();
  };
  document.addEventListener("visibilitychange", onVis);
  reducedMQ.addEventListener("change", onReduced);
  canvas.addEventListener("webglcontextlost", onCtxLost);
  canvas.addEventListener("webglcontextrestored", onCtxRestored);

  kick();

  return {
    mode: "webgl2",
    setState(next) {
      if (next.yesProb !== undefined) target.yesProb = clamp(next.yesProb, 0.02, 0.98);
      if (next.spotDelta !== undefined) target.spotDelta = clamp(next.spotDelta, -1, 1);
      if (next.tauNow !== undefined) target.tauNow = clamp(next.tauNow, 0.08, 0.96);
      redrawIfIdle();
    },
    triggerTradePulse(side, intensity = 1) {
      if (reduced) return;
      pulseSide = side === "yes" ? 1 : -1;
      pulseVal = clamp(intensity, 0.4, 1);
      kick();
    },
    setPaused(next) {
      paused = next;
      kick();
    },
    orbitBy(dYaw, dPitch) {
      orbit.yaw = clamp(orbit.yaw + dYaw, -YAW_LIMIT, YAW_LIMIT);
      orbit.pitch = clamp(orbit.pitch + dPitch, PITCH_MIN, PITCH_MAX);
      redrawIfIdle();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stop();
      ro.disconnect();
      detachOrbit();
      document.removeEventListener("visibilitychange", onVis);
      reducedMQ.removeEventListener("change", onReduced);
      canvas.removeEventListener("webglcontextlost", onCtxLost);
      canvas.removeEventListener("webglcontextrestored", onCtxRestored);
      releaseGL();
      // The widget owns this canvas and removes it, so dropping its context is safe.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    },
  };
}
