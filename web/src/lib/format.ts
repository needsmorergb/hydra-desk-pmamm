/**
 * Pure formatting helpers. No React, no Solana imports, so they are trivially
 * testable and safe to call from render.
 */
import type { AgentAction } from "./types";

const RAW = 1e6;

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** Raw 6-dp mUSDC → "1,234.56". Non-finite → "--". */
export function fmtUsdc(raw: number | null | undefined, dp = 2): string {
  if (!finite(raw)) return "--";
  return (raw / RAW).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/** Raw 6-dp outcome tokens → "12.34". Same scale as mUSDC. */
export function fmtShares(raw: number | null | undefined, dp = 2): string {
  return fmtUsdc(raw, dp);
}

/** Probability in [0,1] → "63.2%". Non-finite → "--". */
export function fmtPct(p: number | null | undefined, dp = 1): string {
  if (!finite(p)) return "--";
  return `${(p * 100).toFixed(dp)}%`;
}

/** Whole USD (not raw) → "$60.12". null → "--". */
export function fmtUsd(v: number | null | undefined, dp = 2): string {
  if (!finite(v)) return "--";
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
}

/** Seconds left → "1h 04m" / "12m 05s" / "9s" / "0s". */
export function fmtLeft(secs: number): string {
  if (!finite(secs) || secs <= 0) return "0s";
  const s0 = Math.floor(secs);
  const h = Math.floor(s0 / 3600);
  const m = Math.floor((s0 % 3600) / 60);
  const s = s0 % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

/** Unix seconds → "18:37Z" (UTC). */
export function hhmm(unixSec: number): string {
  if (!finite(unixSec)) return "--";
  return new Date(unixSec * 1000).toISOString().slice(11, 16) + "Z";
}

/** "GV1FMGHRYB…N16y"-style shortening. */
export function shortAddr(addr: string | null | undefined, head = 4, tail = 4): string {
  if (!addr) return "--";
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
export const solscanAcct = (addr: string) => `https://solscan.io/account/${addr}?cluster=devnet`;

/**
 * Signed percent with exactly one sign: "+12.3%", "-4.0%", "0.0%".
 * Fixes the old `+${x}` template that rendered "+-4.0%" for negative ROI.
 */
export function formatSignedPct(pct: number | null | undefined, dp = 1): string {
  if (!finite(pct)) return "--";
  const rounded = Number(pct.toFixed(dp));
  if (rounded === 0) return `${(0).toFixed(dp)}%`;
  return `${rounded > 0 ? "+" : "-"}${Math.abs(rounded).toFixed(dp)}%`;
}

/**
 * Round every long IEEE-754 float embedded in free text, e.g. the cage note
 * "size clamped 10 -> 7.837441000000002" → "size clamped 10 -> 7.84".
 * Integers and short decimals are left as written.
 */
export function roundClampText(text: string, dp = 2): string {
  return String(text).replace(/-?\d+\.\d{3,}/g, (m) => {
    const n = Number(m);
    return Number.isFinite(n) ? n.toFixed(dp) : m;
  });
}

const BUY_DIRS = new Set(["usdcToYes", "usdcToNo"]);
const SELL_DIRS = new Set(["yesToUsdc", "noToUsdc"]);

/**
 * Agent trading volume in raw mUSDC, counting only the USDC leg of each swap:
 * `amountIn` for buys (USDC in), `expectedOut` for sells (USDC out).
 * The old code summed `amountIn` for every swap, mixing outcome-share amounts
 * from sells into a dollar total.
 */
export function calcAgentUsdcVolume(actions: AgentAction[], marketPda?: string): number {
  let total = 0;
  for (const a of actions) {
    if (a.type !== "swap") continue;
    if (marketPda && a.market !== marketPda) continue;
    const dir = String(a.direction ?? "");
    if (BUY_DIRS.has(dir) && finite(a.amountIn)) total += a.amountIn as number;
    else if (SELL_DIRS.has(dir) && finite(a.expectedOut)) total += a.expectedOut as number;
  }
  return total;
}

/** Number of rows that carry a real transaction signature (skips and failures have none). */
export function countSignedActions(rows: ReadonlyArray<{ sig?: unknown }>): number {
  let n = 0;
  for (const r of rows) if (typeof r.sig === "string" && r.sig.length >= 64) n++;
  return n;
}
