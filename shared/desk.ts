/**
 * The desk's decision rule and risk cage as pure functions, shared by the live
 * agent and the backtest so both run exactly the same logic. Everything that
 * depends on the clock takes `now`; everything tunable comes in as params.
 */
import { fairYes, marketState, minOut, nowSecs, quote, type Direction, type RawMarket } from "./pmamm.ts";

/** pm-AMM swap fee as a fraction. */
export const FEE = 0.02;

export interface DecideParams {
  /** Annualised volatility for the fair-value model. */
  sigmaAnnual: number;
  /** Edge needed beyond the fee before trading. */
  edgeMargin: number;
  maxTradeUsdc: number;
}

export interface CageLimits {
  maxTradeUsdc: number;
  maxOpenUsdcPerMarket: number;
  minPrice: number;
  maxPrice: number;
  slippageBps: number;
  noTradeLastSecs: number;
}

/** What the decision function sees. */
export interface Observation {
  marketPda: string;
  name: string;
  strike: number;
  spot: number;
  spotSource: string;
  secondsLeft: number;
  pmPriceYes: number;
  holdingYes: number; // raw units
  holdingNo: number;
}

/** A proposal. The cage decides whether (and how much of) it happens. */
export type Proposal =
  | { action: "hold"; reason: string; fair?: number }
  | { action: "buy"; side: "yes" | "no"; usdc: number; reason: string; fair: number }
  | { action: "sell"; side: "yes" | "no"; tokens: number; reason: string; fair: number };

export interface Order {
  direction: Direction;
  amountIn: number; // raw 6-dp units
  minOutput: number; // raw
  expectedOut: number;
  priceAfter: number;
}

export type CageResult = { ok: true; order: Order; notes: string[] } | { ok: false; reason: string };

/**
 * Default, deterministic signal: fair YES = P(spot > strike at expiry) under a
 * driftless lognormal with `sigmaAnnual`. Trade when the pm-AMM price differs
 * from fair by more than the 2% fee plus `edgeMargin`.
 */
export function decide(o: Observation, prm: DecideParams): Proposal {
  const fair = fairYes(o.spot, o.strike, o.secondsLeft, prm.sigmaAnnual);
  const need = FEE + prm.edgeMargin;
  const p = o.pmPriceYes;
  // unwind first when the edge has flipped against a held side
  if (o.holdingYes > 0 && p - fair > need) {
    return { action: "sell", side: "yes", tokens: o.holdingYes, fair, reason: `YES rich: pm ${p.toFixed(3)} > fair ${fair.toFixed(3)} + ${need}` };
  }
  if (o.holdingNo > 0 && fair - p > need) {
    return { action: "sell", side: "no", tokens: o.holdingNo, fair, reason: `NO rich: pm ${p.toFixed(3)} < fair ${fair.toFixed(3)} - ${need}` };
  }
  if (fair - p > need) {
    return { action: "buy", side: "yes", usdc: prm.maxTradeUsdc, fair, reason: `YES cheap: fair ${fair.toFixed(3)} vs pm ${p.toFixed(3)}` };
  }
  if (p - fair > need) {
    return { action: "buy", side: "no", usdc: prm.maxTradeUsdc, fair, reason: `NO cheap: fair ${fair.toFixed(3)} vs pm ${p.toFixed(3)}` };
  }
  return { action: "hold", fair, reason: `|pm ${p.toFixed(3)} - fair ${fair.toFixed(3)}| <= ${need}` };
}

/**
 * Deterministic risk cage. Whatever proposed the trade (rule or LLM), only
 * this decides what reaches the chain:
 *  - size clamped to maxTradeUsdc and to what is left of maxOpenUsdcPerMarket
 *  - no trades in the last noTradeLastSecs before expiry
 *  - the post-trade price must stay inside [minPrice, maxPrice]
 *  - minOutput from the exact pm-AMM quote minus slippageBps
 *  - sells limited to tokens actually held and to maxTradeUsdc worth
 *  - size halved until the trade does not push the price past the decider's fair value
 */
export function cage(
  p: Proposal,
  m: RawMarket,
  openUsdc: number,
  holding: { yes: number; no: number },
  lim: CageLimits,
  now = nowSecs(),
): CageResult {
  if (p.action === "hold") return { ok: false, reason: `hold: ${p.reason}` };
  const s = marketState(m, now);
  if (s.resolved || s.expired) return { ok: false, reason: "market closed" };
  if (s.secondsLeft < lim.noTradeLastSecs) return { ok: false, reason: `inside last ${lim.noTradeLastSecs}s` };
  const notes: string[] = [];
  let direction: Direction;
  let amountIn: number;
  if (p.action === "buy") {
    const room = lim.maxOpenUsdcPerMarket - openUsdc;
    const usdc = Math.min(p.usdc, lim.maxTradeUsdc, room);
    if (!(usdc >= 1)) return { ok: false, reason: `open cap reached (${openUsdc.toFixed(2)}/${lim.maxOpenUsdcPerMarket})` };
    if (usdc < p.usdc) notes.push(`size clamped ${p.usdc} -> ${usdc}`);
    direction = p.side === "yes" ? "usdcToYes" : "usdcToNo";
    amountIn = Math.floor(usdc * 1e6);
  } else {
    const held = p.side === "yes" ? holding.yes : holding.no;
    amountIn = Math.min(Math.floor(p.tokens), held);
    if (amountIn < 1e5) return { ok: false, reason: "nothing to sell" };
    direction = p.side === "yes" ? "yesToUsdc" : "noToUsdc";
  }
  if (p.action === "sell") {
    // sell at most maxTradeUsdc worth per trade
    const px = p.side === "yes" ? s.price : 1 - s.price;
    const cap = Math.floor((lim.maxTradeUsdc * 1e6) / Math.max(px, 0.01));
    if (amountIn > cap) {
      notes.push(`sell clamped ${amountIn} -> ${cap}`);
      amountIn = cap;
    }
  }
  // never push the pm-AMM price past the decider's fair value: halve until it doesn't
  const crosses = (after: number) =>
    direction === "usdcToYes" || direction === "noToUsdc" ? after > p.fair : after < p.fair;
  let q = quote(m, direction, amountIn, now);
  for (let i = 0; i < 8 && crosses(q.priceAfter); i++) {
    amountIn = Math.floor(amountIn / 2);
    q = quote(m, direction, amountIn, now);
  }
  if (crosses(q.priceAfter)) return { ok: false, reason: `trade would push price past fair ${p.fair.toFixed(3)}` };
  if (direction.startsWith("usdcTo") ? amountIn < 1e6 : amountIn < 1e5) return { ok: false, reason: "edge too small after overshoot clamp" };
  if (q.priceAfter < lim.minPrice || q.priceAfter > lim.maxPrice) {
    return { ok: false, reason: `price after ${q.priceAfter.toFixed(3)} outside [${lim.minPrice}, ${lim.maxPrice}]` };
  }
  if (q.out <= 0) return { ok: false, reason: "zero output" };
  return {
    ok: true,
    notes,
    order: { direction, amountIn, minOutput: minOut(q, lim.slippageBps), expectedOut: q.out, priceAfter: q.priceAfter },
  };
}
