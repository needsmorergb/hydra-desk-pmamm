/**
 * pm-AMM math shared by the agent and the web page. Dependency-free on purpose
 * (both packages import it by relative path).
 *
 * The swap quote reproduces the on-chain program's curve the same way the
 * pm-AMM project's MIT-licensed `examples/helpers/pm-amm-helpers.ts` does
 * (https://github.com/sparkfun-labs/pm-amm): rescale stored reserves to `now`
 * (L_eff = L0 * sqrt(T - t)), then invert the curve
 *   x = L (u Phi(u) + phi(u) - u),  y = L (u Phi(u) + phi(u)),  u = (y - x) / L
 * with a 2% fee on the USDC leg.
 *
 * Portions follow pm-amm-helpers.ts from https://github.com/sparkfun-labs/pm-amm
 * Copyright (c) 2026 MattDgn, MIT License (full text in THIRD_PARTY_NOTICES.md).
 */

export const FEE_BPS = 200;
const Z_CLAMP = 5.9;

// ---- normal distribution ------------------------------------------------

export function pdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

/** Standard normal CDF (erfc via a Chebyshev fit, |error| < 1.2e-7). */
export function cdf(z: number): number {
  const x = -z / Math.SQRT2;
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const r =
    t *
    Math.exp(
      -x * x -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  const erfc = x >= 0 ? r : 2 - r;
  return 0.5 * erfc;
}

// ---- market state -------------------------------------------------------

/** Plain numbers pulled out of a MarketAccount (raw 6-dp units for reserves). */
export interface RawMarket {
  lZero: number;
  reserveYes: number;
  reserveNo: number;
  endTs: number;
  lastAccrualTs: number;
  resolved: boolean;
  winningSide: number; // 0 unresolved, 1 YES, 2 NO
}

export interface MarketState {
  x: number;
  y: number;
  lEff: number;
  price: number; // YES price in [0,1]
  secondsLeft: number;
  expired: boolean;
  resolved: boolean;
  winner: "yes" | "no" | null;
}

export const nowSecs = () => Math.floor(Date.now() / 1000);

export function marketState(m: RawMarket, now = nowSecs()): MarketState {
  const secondsLeft = Math.max(m.endTs - now, 0);
  const lEff = m.lZero * Math.sqrt(Math.max(m.endTs - now, 1));
  const lLast = m.lZero * Math.sqrt(Math.max(m.endTs - m.lastAccrualTs, 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = m.reserveYes * scale;
  const y = m.reserveNo * scale;
  const winner = m.winningSide === 1 ? "yes" : m.winningSide === 2 ? "no" : null;
  const price = winner ? (winner === "yes" ? 1 : 0) : lEff > 0 ? cdf((y - x) / lEff) : 0.5;
  return { x, y, lEff, price, secondsLeft, expired: secondsLeft === 0, resolved: m.resolved, winner };
}

// ---- curve inversion ----------------------------------------------------

const base = (u: number) => u * cdf(u) + pdf(u);

function bisect(f: (u: number) => number, target: number, increasing: boolean): number {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
const xFromY = (y: number, L: number) => y - L * bisect(base, y / L, true);
const yFromX = (x: number, L: number) => x + L * bisect((v) => base(v) - v, x / L, false);

export type Direction = "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc";

function curveOut(s: MarketState, dir: Direction, dIn: number): number {
  const { x, y, lEff: L } = s;
  const clamp = (z: number) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (dir) {
    case "usdcToYes":
      return dIn + (x - xFromY(y + dIn, L));
    case "usdcToNo":
      return dIn + (y - yFromX(x + dIn, L));
    case "yesToUsdc":
      return y - L * base(clamp((y - x - dIn) / L));
    case "noToUsdc": {
      const z = clamp((y - x + dIn) / L);
      return x - L * (base(z) - z);
    }
  }
}

export interface Quote {
  out: number; // raw units received, net of fee
  fee: number;
  avgPrice: number;
  priceAfter: number;
}

/** Exact quote for a swap of `amountIn` raw units (5_000_000 = 5 mUSDC or 5 tokens). */
export function quote(m: RawMarket, dir: Direction, amountIn: number, now = nowSecs()): Quote {
  const s = marketState(m, now);
  if (s.resolved || s.expired) throw new Error("market resolved or expired");
  const usdcIn = dir === "usdcToYes" || dir === "usdcToNo";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10_000) : 0;
  const net = amountIn - feeIn;
  const gross = Math.max(Math.floor(curveOut(s, dir, net)), 0);
  const feeOut = usdcIn ? 0 : Math.floor((gross * FEE_BPS) / 10_000);
  const out = gross - feeOut;
  // price after: move reserves the way the curve does, then read Phi((y-x)/L)
  let { x, y } = s;
  if (dir === "usdcToYes") {
    const ny = y + net;
    x = xFromY(ny, s.lEff);
    y = ny;
  } else if (dir === "usdcToNo") {
    const nx = x + net;
    y = yFromX(nx, s.lEff);
    x = nx;
  } else if (dir === "yesToUsdc") {
    const z = Math.max(-Z_CLAMP, Math.min(Z_CLAMP, (y - x - net) / s.lEff));
    return { out, fee: feeIn + feeOut, avgPrice: amountIn ? out / amountIn : 0, priceAfter: cdf(z) };
  } else {
    const z = Math.max(-Z_CLAMP, Math.min(Z_CLAMP, (y - x + net) / s.lEff));
    return { out, fee: feeIn + feeOut, avgPrice: amountIn ? out / amountIn : 0, priceAfter: cdf(z) };
  }
  return { out, fee: feeIn + feeOut, avgPrice: amountIn ? out / amountIn : 0, priceAfter: cdf((y - x) / s.lEff) };
}

/**
 * Market after a swap: reserves rescaled to `now` and moved along the curve the
 * same way `quote` moves them (the fee leaves the pool on the USDC leg).
 * Used by the backtest to replay trades; the chain stays the source of truth live.
 */
export function afterSwap(m: RawMarket, dir: Direction, amountIn: number, now = nowSecs()): RawMarket {
  const s = marketState(m, now);
  if (s.resolved || s.expired) throw new Error("market resolved or expired");
  const L = s.lEff;
  let { x, y } = s;
  if (dir === "usdcToYes" || dir === "usdcToNo") {
    const net = amountIn - Math.floor((amountIn * FEE_BPS) / 10_000);
    if (dir === "usdcToYes") {
      y = y + net;
      x = xFromY(y, L);
    } else {
      x = x + net;
      y = yFromX(x, L);
    }
  } else {
    const gross = Math.max(Math.floor(curveOut(s, dir, amountIn)), 0);
    if (dir === "yesToUsdc") {
      x = x + amountIn - gross;
      y = y - gross;
    } else {
      y = y + amountIn - gross;
      x = x - gross;
    }
  }
  return { ...m, reserveYes: x, reserveNo: y, lastAccrualTs: now };
}

/** minOutput for a quote with a slippage tolerance in bps. */
export const minOut = (q: Quote, slippageBps: number) => Math.floor((q.out * (10_000 - slippageBps)) / 10_000);

// ---- fair value of "SOL above strike at expiry" -------------------------

/**
 * Lognormal (driftless) probability that spot ends above strike after
 * `secondsLeft`, with annualised volatility `sigmaAnnual`.
 * Same normal-CDF family as the pm-AMM price itself.
 */
export function fairYes(spot: number, strike: number, secondsLeft: number, sigmaAnnual: number): number {
  if (secondsLeft <= 0) return spot > strike ? 1 : 0;
  const tYears = secondsLeft / (365 * 24 * 3600);
  const sd = sigmaAnnual * Math.sqrt(tYears);
  const d = (Math.log(spot / strike) - 0.5 * sd * sd) / sd;
  return cdf(d);
}
