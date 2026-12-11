/**
 * Synthetic price paths for the demo and tests: geometric Brownian motion with
 * a fixed seed, so `pnpm demo` runs end to end with no API key and no network.
 * Results from synthetic data say nothing about real markets.
 */
import type { SeriesFile } from "./series.ts";

/** Small seeded PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(r: () => number) {
  let u = 0;
  while (u === 0) u = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

export function gbm(opts: { start: number; days: number; stepSecs: number; p0: number; sigmaAnnual: number; seed: number }): SeriesFile {
  const r = rng(opts.seed);
  const dt = opts.stepSecs / (365 * 24 * 3600);
  const n = Math.floor((opts.days * 86400) / opts.stepSecs);
  const points = [];
  let p = opts.p0;
  for (let i = 0; i <= n; i++) {
    points.push({ t: opts.start + i * opts.stepSecs, p });
    p *= Math.exp(-0.5 * opts.sigmaAnnual ** 2 * dt + opts.sigmaAnnual * Math.sqrt(dt) * gaussian(r));
  }
  return { coinId: `synthetic-${opts.sigmaAnnual}`, symbol: "SYN", source: `synthetic GBM sigma ${opts.sigmaAnnual}, seed ${opts.seed}`, stepSecs: opts.stepSecs, points };
}
