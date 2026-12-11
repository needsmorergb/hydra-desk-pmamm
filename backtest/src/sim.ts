/**
 * Backtest of the desk on resolved hourly "COIN > strike at HH:00Z?" markets.
 *
 * For every hour in the price series it opens a market the way `pnpm agent create`
 * does (strike near spot, pool opened at the model's fair value, SEED_USDC deep),
 * then every `decisionStepSecs` it asks the same decision rule and risk cage the
 * live agent uses (shared/desk.ts) what to do, replays any trade on the pm-AMM
 * curve (shared/pmamm.ts), and settles at expiry on the price known then.
 *
 * Nobody else trades in these pools, so the pool price only moves when the desk
 * trades. That makes the P&L a test of the fair-value model against a pool that
 * stopped updating, not a forecast of live returns. The calibration numbers do
 * not depend on the pool at all.
 */
import { afterSwap, cdf, marketState, pdf, quote, type RawMarket } from "../../shared/pmamm.ts";
import { cage, decide, type CageLimits, type DecideParams, type Observation } from "../../shared/desk.ts";
import { fairYes } from "../../shared/pmamm.ts";
import type { Series } from "./series.ts";

export interface SigmaModel {
  name: string;
  /** Annualised sigma to use at `ts` (data known at `ts` only), or null to skip. */
  sigma(series: Series, ts: number): number | null;
}

export const fixedSigma = (sigmaAnnual: number): SigmaModel => ({
  name: `fixed-${sigmaAnnual}`,
  sigma: () => sigmaAnnual,
});

export const trailingSigma = (windowSecs: number, floor = 0.1, cap = 5): SigmaModel => ({
  name: `trailing-${Math.round(windowSecs / 3600)}h`,
  sigma: (s, ts) => {
    const v = s.realizedVol(ts, windowSecs);
    return v === null ? null : Math.min(cap, Math.max(floor, v));
  },
});

export interface BacktestParams extends DecideParams, CageLimits {
  marketSecs: number; // 3600
  decisionStepSecs: number; // 300
  seedUsdc: number; // pool depth at open
  /** One market per offset per hour, strike = spot * (1 + offset/100). The live desk uses 0. */
  strikeOffsetsPct: number[];
  /** A reading older than this is treated as missing (no decision, or no resolution). */
  maxLagSecs: number;
  /** Minutes-left checkpoints scored for calibration. */
  checkpointsMin: number[];
}

export const defaultParams: BacktestParams = {
  sigmaAnnual: 0.7,
  edgeMargin: 0.02,
  maxTradeUsdc: 10,
  maxOpenUsdcPerMarket: 30,
  minPrice: 0.02,
  maxPrice: 0.98,
  slippageBps: 100,
  noTradeLastSecs: 60,
  marketSecs: 3600,
  decisionStepSecs: 300,
  seedUsdc: 100,
  strikeOffsetsPct: [-1, 0, 1],
  maxLagSecs: 600,
  checkpointsMin: [60, 30, 15, 5],
};

/** Strike on a grid of 4 significant figures (the live desk rounds SOL to $0.25). */
export function roundStrike(x: number): number {
  const grid = 10 ** (Math.floor(Math.log10(x)) - 3);
  return Math.round(x / grid) * grid;
}

/** Inverse standard normal CDF (Acklam's rational approximation, ~1e-9 relative). */
export function invCdf(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) return -invCdf(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/**
 * A pool opened at YES price `price` holding `seedUsdc` of value. pm-AMM pool
 * value is L * phi(u) with u = PhiInv(price), so L = seed / phi(u). This is our
 * model of the on-chain initialisation; depth is what matters for slippage.
 */
export function openPool(price: number, seedUsdc: number, openTs: number, endTs: number): RawMarket {
  const u = invCdf(price);
  const L = (seedUsdc * 1e6) / pdf(u);
  const y = L * (u * cdf(u) + pdf(u));
  const x = y - L * u;
  return { lZero: L / Math.sqrt(endTs - openTs), reserveYes: x, reserveNo: y, endTs, lastAccrualTs: openTs, resolved: false, winningSide: 0 };
}

/** One line of the decision log. Everything needed to re-check a decision by hand. */
export interface Decision {
  kind: "decision";
  coin: string;
  model: string;
  market: string;
  ts: number;
  minutesLeft: number;
  spot: number;
  spotAt: number;
  spotLagSecs: number;
  strike: number;
  sigma: number;
  fair: number;
  pmPrice: number;
  proposal: string; // hold | buy-yes | sell-no ...
  reason: string;
  cage: "ok" | "rejected" | "n/a";
  cageReason?: string;
  amountIn?: number; // raw 6dp
  out?: number; // raw 6dp
  priceAfter?: number;
}

export interface MarketResult {
  kind: "market";
  coin: string;
  model: string;
  market: string;
  openTs: number;
  endTs: number;
  offsetPct: number;
  strike: number;
  spotOpen: number;
  spotClose: number;
  closeLagSecs: number;
  outcome: "yes" | "no";
  openPrice: number;
  /** Forecasts at each checkpoint (minutes left -> fair YES). */
  forecasts: Record<string, number>;
  trades: number;
  spentUsdc: number;
  receivedUsdc: number;
  payoutUsdc: number;
  feesUsdc: number;
  pnlUsdc: number;
}

export interface SkippedMarket {
  kind: "skipped";
  coin: string;
  model: string;
  openTs: number;
  offsetPct: number;
  reason: string;
}

export type LogLine = Decision | MarketResult | SkippedMarket;

const hhmm = (ts: number) => new Date(ts * 1000).toISOString().slice(11, 16) + "Z";

/** Run one coin's series through one sigma model. Pure: same inputs, same output. */
export function backtestSeries(
  coin: string,
  symbol: string,
  series: Series,
  model: SigmaModel,
  prm: BacktestParams = defaultParams,
): LogLine[] {
  const out: LogLine[] = [];
  const first = Math.ceil(series.start / 3600) * 3600;
  for (let openTs = first; openTs + prm.marketSecs <= series.end; openTs += 3600)
    for (const offsetPct of prm.strikeOffsetsPct) {
    const endTs = openTs + prm.marketSecs;
    const open = series.at(openTs);
    const sigmaOpen = model.sigma(series, openTs);
    if (!open || open.lagSecs > prm.maxLagSecs) {
      out.push({ kind: "skipped", coin, model: model.name, openTs, offsetPct, reason: "no fresh price at open" });
      continue;
    }
    if (sigmaOpen === null) {
      out.push({ kind: "skipped", coin, model: model.name, openTs, offsetPct, reason: "not enough history for sigma" });
      continue;
    }
    const close = series.at(endTs);
    if (!close || close.lagSecs > prm.maxLagSecs) {
      out.push({ kind: "skipped", coin, model: model.name, openTs, offsetPct, reason: "no fresh price at expiry" });
      continue;
    }
    const strike = roundStrike(open.price * (1 + offsetPct / 100));
    const name = `${symbol.toUpperCase()} > ${strike} at ${hhmm(endTs)}?`;
    const fair0 = fairYes(open.price, strike, prm.marketSecs, sigmaOpen);
    // the live desk opens the pool at fair, in whole bps within [1%, 99%]
    const openPrice = Math.min(9900, Math.max(100, Math.round(fair0 * 10_000))) / 10_000;
    let m = openPool(openPrice, prm.seedUsdc, openTs, endTs);
    const holding = { yes: 0, no: 0 };
    let spent = 0;
    let received = 0;
    let fees = 0;
    let open$ = 0; // the live agent's openUsdc: buys minus sells
    let trades = 0;
    const forecasts: Record<string, number> = {};

    for (let ts = openTs; ts < endTs; ts += prm.decisionStepSecs) {
      const secondsLeft = endTs - ts;
      const minutesLeft = Math.round(secondsLeft / 60);
      const spot = series.at(ts);
      const sigma = model.sigma(series, ts);
      if (!spot || spot.lagSecs > prm.maxLagSecs || sigma === null) continue;
      const fair = fairYes(spot.price, strike, secondsLeft, sigma);
      if (prm.checkpointsMin.includes(minutesLeft)) forecasts[minutesLeft] = fair;
      const s = marketState(m, ts);
      const obs: Observation = {
        marketPda: name,
        name,
        strike,
        spot: spot.price,
        spotSource: "coingecko",
        secondsLeft,
        pmPriceYes: s.price,
        holdingYes: holding.yes,
        holdingNo: holding.no,
      };
      const p = decide(obs, { ...prm, sigmaAnnual: sigma });
      const line: Decision = {
        kind: "decision",
        coin,
        model: model.name,
        market: name,
        ts,
        minutesLeft,
        spot: spot.price,
        spotAt: spot.at,
        spotLagSecs: spot.lagSecs,
        strike,
        sigma,
        fair,
        pmPrice: s.price,
        proposal: p.action === "hold" ? "hold" : `${p.action}-${p.side}`,
        reason: p.reason,
        cage: "n/a",
      };
      if (p.action !== "hold") {
        const v = cage(p, m, open$, holding, prm, ts);
        if (!v.ok) {
          line.cage = "rejected";
          line.cageReason = v.reason;
        } else {
          const { direction, amountIn } = v.order;
          const q = quote(m, direction, amountIn, ts);
          if (q.out < v.order.minOutput) {
            line.cage = "rejected";
            line.cageReason = "slippage";
          } else {
            m = afterSwap(m, direction, amountIn, ts);
            trades++;
            fees += q.fee / 1e6;
            if (direction === "usdcToYes") holding.yes += q.out;
            if (direction === "usdcToNo") holding.no += q.out;
            if (direction === "yesToUsdc") holding.yes -= amountIn;
            if (direction === "noToUsdc") holding.no -= amountIn;
            if (direction.startsWith("usdcTo")) {
              spent += amountIn / 1e6;
              open$ += amountIn / 1e6;
            } else {
              received += q.out / 1e6;
              open$ = Math.max(open$ - v.order.expectedOut / 1e6, 0);
            }
            line.cage = "ok";
            line.amountIn = amountIn;
            line.out = q.out;
            line.priceAfter = q.priceAfter;
          }
        }
      }
      out.push(line);
    }

    const outcome: "yes" | "no" = close.price > strike ? "yes" : "no";
    const payout = (outcome === "yes" ? holding.yes : holding.no) / 1e6;
    out.push({
      kind: "market",
      coin,
      model: model.name,
      market: name,
      openTs,
      endTs,
      offsetPct,
      strike,
      spotOpen: open.price,
      spotClose: close.price,
      closeLagSecs: close.lagSecs,
      outcome,
      openPrice,
      forecasts,
      trades,
      spentUsdc: spent,
      receivedUsdc: received,
      payoutUsdc: payout,
      feesUsdc: fees,
      pnlUsdc: received + payout - spent,
    });
    }
  return out;
}
