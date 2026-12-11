/** Scoring for probability forecasts of a yes/no outcome. */

export interface Forecast {
  p: number; // forecast probability of YES
  y: 0 | 1; // what happened
}

const clampP = (p: number) => Math.min(1 - 1e-6, Math.max(1e-6, p));

export function brier(f: Forecast[]): number {
  if (f.length === 0) return NaN;
  return f.reduce((s, x) => s + (x.p - x.y) ** 2, 0) / f.length;
}

export function logLoss(f: Forecast[]): number {
  if (f.length === 0) return NaN;
  return -f.reduce((s, x) => s + (x.y ? Math.log(clampP(x.p)) : Math.log(1 - clampP(x.p))), 0) / f.length;
}

export interface Bucket {
  lo: number;
  hi: number;
  n: number;
  meanForecast: number;
  observed: number;
}

/** Reliability table: forecasts grouped into `bins` equal-width bins. Empty bins are left out. */
export function calibration(f: Forecast[], bins = 10): Bucket[] {
  const out: Bucket[] = [];
  for (let b = 0; b < bins; b++) {
    const lo = b / bins;
    const hi = (b + 1) / bins;
    const inBin = f.filter((x) => (b === bins - 1 ? x.p >= lo && x.p <= hi : x.p >= lo && x.p < hi));
    if (inBin.length === 0) continue;
    out.push({
      lo,
      hi,
      n: inBin.length,
      meanForecast: inBin.reduce((s, x) => s + x.p, 0) / inBin.length,
      observed: inBin.reduce((s, x) => s + x.y, 0) / inBin.length,
    });
  }
  return out;
}

/** Brier skill against always saying 0.5 (Brier 0.25): 1 is perfect, 0 is no better, below 0 is worse. */
export const brierSkill = (b: number) => 1 - b / 0.25;
