/**
 * One pure derivation of everything the trading desk shows about a market:
 * live pool state, strike, bot fair odds and starting odds. The workspace,
 * order ticket and chart panel all read this, so no component recomputes it.
 */
import { fairYes, marketState, type Direction, type MarketState } from "../../../shared/pmamm";
import { marketName, marketStrike, toRaw } from "./solana";
import { hhmm } from "./format";
import type { LoadedMarket, MarketOrigin } from "./types";

export interface MarketView {
  state: MarketState;
  /** USD strike for HYDRA bot / sandbox markets; null when unknown (never guessed for outside pools) */
  strike: number | null;
  /** bot fair YES odds from live spot; null when spot, strike or sigma is missing */
  fair: number | null;
  /** YES odds the pool opened at; null when not recorded */
  startOdds: number | null;
  /** total market lifetime in seconds (>= 1) */
  spanSecs: number;
  endTs: number;
}

export function deriveMarketView(m: LoadedMarket, spot: number | null, now: number): MarketView {
  const raw = toRaw(m.acct);
  const state = marketState(raw, Math.floor(now));
  const strike = m.origin === "external" && !m.rec ? null : marketStrike(m);
  const sigma = m.rec?.sigmaAnnual;
  const fair =
    spot !== null && strike !== null && typeof sigma === "number" && Number.isFinite(sigma) && sigma > 0 && !state.resolved
      ? fairYes(spot, strike, state.secondsLeft, sigma)
      : null;
  const bps = m.rec?.initialPriceBps;
  const startOdds = typeof bps === "number" && Number.isFinite(bps) ? bps / 10_000 : null;
  const endTs = m.acct.endTs.toNumber();
  const spanSecs = Math.max(1, endTs - m.acct.startTs.toNumber());
  return { state, strike, fair, startOdds, spanSecs, endTs };
}

/** Unix seconds → "18:37 UTC". */
export const utcTime = (unixSec: number) => hhmm(unixSec).replace("Z", " UTC");

/** Plain-English question: "Will SOL finish above $60.50 at 18:37 UTC?" for bot/sandbox markets. */
export function marketQuestion(m: LoadedMarket): string {
  const strike = m.origin === "external" && !m.rec ? null : marketStrike(m);
  if (strike !== null) return `Will SOL finish above $${strike.toFixed(2)} at ${utcTime(m.acct.endTs.toNumber())}?`;
  return marketName(m);
}

export const ORIGIN_LABEL: Record<MarketOrigin, string> = {
  agent: "HYDRA Bot",
  sandbox: "Your Sandbox",
  external: "Live Devnet Pool",
};

export const isBuyDirection = (d: Direction) => d === "usdcToYes" || d === "usdcToNo";

export function directionOf(mode: "buy" | "sell", side: "yes" | "no"): Direction {
  if (mode === "buy") return side === "yes" ? "usdcToYes" : "usdcToNo";
  return side === "yes" ? "yesToUsdc" : "noToUsdc";
}

/** True when the trade moves YES odds up (buy YES or sell NO). */
export const pushesYesUp = (d: Direction) => d === "usdcToYes" || d === "noToUsdc";

/** Raw 6-dp dollars → "$5" for whole dollars, else "$5.50". */
export function fmtDollars(raw: number): string {
  if (!Number.isFinite(raw)) return "--";
  const v = raw / 1e6;
  const whole = Math.abs(v - Math.round(v)) < 0.005;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}

/** Probability → "54.2¢" share price. */
export function fmtCents(p: number | null | undefined, dp = 1): string {
  if (typeof p !== "number" || !Number.isFinite(p)) return "--";
  return `${(p * 100).toFixed(dp)}¢`;
}

/** Typed dollar/share text → raw 6-dp integer (0 for empty or invalid). */
export function parseRawAmount(text: string): number {
  const n = Number(text.replace(/[,$\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 1e6);
}

/** Raw → plain input text ("5", "12.4"), truncated (never rounded up) to 2 dp. */
export function rawToInput(raw: number): string {
  if (!Number.isFinite(raw) || raw <= 0) return "";
  const cents = Math.floor(raw / 10_000);
  const s = (cents / 100).toFixed(2);
  return s.replace(/\.?0+$/, "");
}

/** Clipboard write that reports success instead of throwing. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** `?market=<pda>` link to this page. */
export function marketShareUrl(marketPda: string): string {
  return `${window.location.origin}${window.location.pathname}?market=${marketPda}`;
}
