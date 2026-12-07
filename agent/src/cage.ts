import { cfg } from "./config";
import { Direction, RawMarket, marketState, quote, minOut } from "../../shared/pmamm";
import { Proposal } from "./decide";

export interface Order {
  direction: Direction;
  amountIn: number; // raw 6-dp units
  minOutput: number; // raw
  expectedOut: number;
  priceAfter: number;
}

export type CageResult = { ok: true; order: Order; notes: string[] } | { ok: false; reason: string };

/**
 * Deterministic risk cage. Whatever proposed the trade (rule or LLM), only
 * this decides what reaches the chain:
 *  - size clamped to MAX_TRADE_USDC and to what is left of MAX_OPEN_USDC_PER_MARKET
 *  - no trades in the last NO_TRADE_LAST_SECS before expiry
 *  - the post-trade price must stay inside [0.02, 0.98]
 *  - minOutput from the exact pm-AMM quote minus SLIPPAGE_BPS
 *  - sells limited to tokens actually held
 */
export function cage(p: Proposal, m: RawMarket, openUsdc: number, holding: { yes: number; no: number }): CageResult {
  if (p.action === "hold") return { ok: false, reason: `hold: ${p.reason}` };
  const s = marketState(m);
  if (s.resolved || s.expired) return { ok: false, reason: "market closed" };
  if (s.secondsLeft < cfg.noTradeLastSecs) return { ok: false, reason: `inside last ${cfg.noTradeLastSecs}s` };
  const notes: string[] = [];
  let direction: Direction;
  let amountIn: number;
  if (p.action === "buy") {
    const room = cfg.maxOpenUsdcPerMarket - openUsdc;
    const usdc = Math.min(p.usdc, cfg.maxTradeUsdc, room);
    if (!(usdc >= 1)) return { ok: false, reason: `open cap reached (${openUsdc.toFixed(2)}/${cfg.maxOpenUsdcPerMarket})` };
    if (usdc < p.usdc) notes.push(`size clamped ${p.usdc} -> ${usdc}`);
    direction = p.side === "yes" ? "usdcToYes" : "usdcToNo";
    amountIn = Math.floor(usdc * 1e6);
  } else {
    const held = p.side === "yes" ? holding.yes : holding.no;
    amountIn = Math.min(Math.floor(p.tokens), held);
    if (amountIn < 1e5) return { ok: false, reason: "nothing to sell" };
    direction = p.side === "yes" ? "yesToUsdc" : "noToUsdc";
  }
  const q = quote(m, direction, amountIn);
  if (q.priceAfter < cfg.minPrice || q.priceAfter > cfg.maxPrice) {
    return { ok: false, reason: `price after ${q.priceAfter.toFixed(3)} outside [${cfg.minPrice}, ${cfg.maxPrice}]` };
  }
  if (q.out <= 0) return { ok: false, reason: "zero output" };
  return {
    ok: true,
    notes,
    order: { direction, amountIn, minOutput: minOut(q, cfg.slippageBps), expectedOut: q.out, priceAfter: q.priceAfter },
  };
}
