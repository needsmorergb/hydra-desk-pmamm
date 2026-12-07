// Zero-GC Struct-of-Arrays (SoA) TypedArray particle pools (<45 KB total RAM).

export const MODE_BALLISTIC = 0;
export const MODE_BEZIER_STREAM = 1;
export const MODE_BEZIER_EMBER = 2;
export const MODE_RADIAL_TO_TARGET = 3;

export class AmbientPool {
  readonly cap: number;
  activeCount: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly radius: Float32Array;
  readonly baseAlpha: Float32Array;
  readonly phase: Float32Array;
  readonly slotU: Float32Array;
  readonly colorIdx: Uint8Array;

  constructor(cap = 160, initialActive = 110) {
    this.cap = cap;
    this.activeCount = Math.min(initialActive, cap);
    this.x = new Float32Array(cap);
    this.y = new Float32Array(cap);
    this.z = new Float32Array(cap);
    this.radius = new Float32Array(cap);
    this.baseAlpha = new Float32Array(cap);
    this.phase = new Float32Array(cap);
    this.slotU = new Float32Array(cap);
    this.colorIdx = new Uint8Array(cap);
  }
}

export class BurstPool {
  readonly cap: number;
  activeCount = 0;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly sx: Float32Array;
  readonly sy: Float32Array;
  readonly cx: Float32Array;
  readonly cy: Float32Array;
  readonly tx: Float32Array;
  readonly ty: Float32Array;
  readonly age: Float32Array;
  readonly maxAge: Float32Array;
  readonly size: Float32Array;
  readonly alpha: Float32Array;
  readonly drag: Float32Array;
  readonly seed: Float32Array;
  readonly mode: Uint8Array;
  readonly colorIdx: Uint8Array;
  readonly hasStreak: Uint8Array;

  constructor(cap = 256) {
    this.cap = cap;
    this.x = new Float32Array(cap); this.y = new Float32Array(cap);
    this.px = new Float32Array(cap); this.py = new Float32Array(cap);
    this.vx = new Float32Array(cap); this.vy = new Float32Array(cap);
    this.sx = new Float32Array(cap); this.sy = new Float32Array(cap);
    this.cx = new Float32Array(cap); this.cy = new Float32Array(cap);
    this.tx = new Float32Array(cap); this.ty = new Float32Array(cap);
    this.age = new Float32Array(cap); this.maxAge = new Float32Array(cap);
    this.size = new Float32Array(cap); this.alpha = new Float32Array(cap);
    this.drag = new Float32Array(cap); this.seed = new Float32Array(cap);
    this.mode = new Uint8Array(cap); this.colorIdx = new Uint8Array(cap);
    this.hasStreak = new Uint8Array(cap);
  }

  alloc(): number {
    if (this.activeCount >= this.cap) return -1;
    return this.activeCount++;
  }

  swapRemove(i: number): void {
    const last = --this.activeCount;
    if (i === last) return;
    this.x[i] = this.x[last]; this.y[i] = this.y[last];
    this.px[i] = this.px[last]; this.py[i] = this.py[last];
    this.vx[i] = this.vx[last]; this.vy[i] = this.vy[last];
    this.sx[i] = this.sx[last]; this.sy[i] = this.sy[last];
    this.cx[i] = this.cx[last]; this.cy[i] = this.cy[last];
    this.tx[i] = this.tx[last]; this.ty[i] = this.ty[last];
    this.age[i] = this.age[last]; this.maxAge[i] = this.maxAge[last];
    this.size[i] = this.size[last]; this.alpha[i] = this.alpha[last];
    this.drag[i] = this.drag[last]; this.seed[i] = this.seed[last];
    this.mode[i] = this.mode[last]; this.colorIdx[i] = this.colorIdx[last];
    this.hasStreak[i] = this.hasStreak[last];
  }
}

export class RingPool {
  readonly cap: number;
  activeCount = 0;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly startR: Float32Array;
  readonly maxR: Float32Array;
  readonly age: Float32Array;
  readonly maxAge: Float32Array;
  readonly startAngle: Float32Array;
  readonly arcSpan: Float32Array;
  readonly lineWidth: Float32Array;
  readonly colorIdx: Uint8Array;

  constructor(cap = 16) {
    this.cap = cap;
    this.x = new Float32Array(cap); this.y = new Float32Array(cap);
    this.startR = new Float32Array(cap); this.maxR = new Float32Array(cap);
    this.age = new Float32Array(cap); this.maxAge = new Float32Array(cap);
    this.startAngle = new Float32Array(cap); this.arcSpan = new Float32Array(cap);
    this.lineWidth = new Float32Array(cap); this.colorIdx = new Uint8Array(cap);
  }

  alloc(): number {
    if (this.activeCount >= this.cap) return -1;
    return this.activeCount++;
  }

  swapRemove(i: number): void {
    const last = --this.activeCount;
    if (i === last) return;
    this.x[i] = this.x[last]; this.y[i] = this.y[last];
    this.startR[i] = this.startR[last]; this.maxR[i] = this.maxR[last];
    this.age[i] = this.age[last]; this.maxAge[i] = this.maxAge[last];
    this.startAngle[i] = this.startAngle[last]; this.arcSpan[i] = this.arcSpan[last];
    this.lineWidth[i] = this.lineWidth[last]; this.colorIdx[i] = this.colorIdx[last];
  }
}
