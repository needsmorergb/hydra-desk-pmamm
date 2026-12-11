/**
 * A price series sampled on a fixed step, read only "as of" a time so the
 * backtest can never look ahead.
 */

/** One reading: `t` is the unix second the price was known (a candle's close time). */
export interface Point {
  t: number;
  p: number;
}

export interface SeriesFile {
  /** CoinGecko coin id, e.g. "solana". */
  coinId: string;
  symbol: string;
  /** Where the readings came from, e.g. "coingecko onchain ohlcv (solana pool ...)". */
  source: string;
  /** Seconds between readings. */
  stepSecs: number;
  points: Point[];
  /** Optional hourly CoinGecko aggregated prices used to cross-check the pool series. */
  reference?: Point[];
  fetchedAt?: string;
}

export class Series {
  readonly t: Float64Array;
  readonly p: Float64Array;
  /** prefix sums of squared log returns between consecutive readings */
  private readonly r2: Float64Array;

  readonly stepSecs: number;

  constructor(points: Point[], stepSecs: number) {
    this.stepSecs = stepSecs;
    const pts = points
      .filter((x) => Number.isFinite(x.t) && Number.isFinite(x.p) && x.p > 0)
      .sort((a, b) => a.t - b.t)
      .filter((x, i, a) => i === 0 || x.t !== a[i - 1].t);
    this.t = Float64Array.from(pts, (x) => x.t);
    this.p = Float64Array.from(pts, (x) => x.p);
    this.r2 = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      const r = Math.log(this.p[i] / this.p[i - 1]);
      this.r2[i] = this.r2[i - 1] + r * r;
    }
  }

  get length() {
    return this.t.length;
  }
  get start() {
    return this.t[0];
  }
  get end() {
    return this.t[this.t.length - 1];
  }

  /** Index of the latest reading at or before `ts`, or -1. */
  indexAt(ts: number): number {
    let lo = 0;
    let hi = this.t.length - 1;
    if (hi < 0 || this.t[0] > ts) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.t[mid] <= ts) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Latest price known at `ts`, with how stale it was. Never reads a later point. */
  at(ts: number): { price: number; at: number; lagSecs: number } | null {
    const i = this.indexAt(ts);
    if (i < 0) return null;
    return { price: this.p[i], at: this.t[i], lagSecs: ts - this.t[i] };
  }

  /**
   * Annualised realised volatility from readings in (ts - windowSecs, ts],
   * using only data known at `ts`. Null when there are too few readings.
   */
  realizedVol(ts: number, windowSecs: number, minReturns = 24): number | null {
    const j = this.indexAt(ts);
    const i = this.indexAt(ts - windowSecs);
    if (j < 0 || i < 0 || j - i < minReturns) return null;
    const span = this.t[j] - this.t[i];
    const variancePerSec = (this.r2[j] - this.r2[i]) / span;
    return Math.sqrt(variancePerSec * 365 * 24 * 3600);
  }
}
