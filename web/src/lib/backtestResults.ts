/**
 * Results of the Long Tail backtest run on real CoinGecko data (Dec 11, 2026).
 * Copied from backtest/out/report.md of that run; see backtest/README.md for how
 * to reproduce them. Static on purpose: the page never calls CoinGecko with a key.
 */

export const RUN = {
  date: "Dec 11, 2026",
  window: "Nov 10 to Dec 11, 2026",
  markets: 17_250,
  coins: ["SOL", "JUP", "JTO", "RAY", "PYTH", "BONK", "WIF", "POPCAT"],
  tradesPerModel: 86_000,
  worstMarketUsdc: -30,
  coinFlipBrier: 0.25,
} as const;

export type ModelId = "fixed" | "trailing";

export const MODELS: Record<ModelId, { name: string; short: string }> = {
  fixed: { name: "Fixed 70% volatility", short: "Fixed 70%" },
  trailing: { name: "Trailing 24h volatility", short: "Trailing 24h" },
};

/** Brier score (lower is better) by minutes left in the market. */
export const BRIER: { minutesLeft: number; fixed: number; trailing: number }[] = [
  { minutesLeft: 60, fixed: 0.1678, trailing: 0.1666 },
  { minutesLeft: 30, fixed: 0.1166, trailing: 0.1158 },
  { minutesLeft: 15, fixed: 0.0768, trailing: 0.0785 },
  { minutesLeft: 5, fixed: 0.0434, trailing: 0.0454 },
];

/** Calibration with 60 minutes left: bins with at least 100 markets. [said %, happened %] */
export const CALIBRATION: Record<ModelId, [number, number][]> = {
  fixed: [
    [9, 14],
    [49, 47],
    [51, 48],
    [91, 85],
  ],
  trailing: [
    [8, 6],
    [16, 11],
    [24, 16],
    [35, 27],
    [49, 47],
    [51, 48],
    [66, 77],
    [76, 83],
    [84, 88],
    [92, 93],
  ],
};

/** The risk cage's limits in the run (the live desk's defaults, shared/desk.ts). */
export const CAGE: { label: string; value: string }[] = [
  { label: "Largest single trade", value: "$10" },
  { label: "Most open in one market", value: "$30" },
  { label: "Edge needed to trade", value: "2% fee + 2%" },
  { label: "Price kept between", value: "2% and 98%" },
  { label: "Slippage allowed", value: "1%" },
  { label: "No trades in the last", value: "60 seconds" },
];

export const POOLS: { coin: string; pool: string }[] = [
  { coin: "SOL", pool: "SOL/USDC · Orca" },
  { coin: "JUP", pool: "JUP/SOL · Orca" },
  { coin: "JTO", pool: "JTO/JitoSOL · Orca" },
  { coin: "RAY", pool: "RAY/SOL · Raydium CLMM" },
  { coin: "PYTH", pool: "PYTH/SOL" },
  { coin: "BONK", pool: "Bonk/SOL · Orca" },
  { coin: "WIF", pool: "WIF/SOL · Raydium" },
  { coin: "POPCAT", pool: "POPCAT/SOL · Raydium" },
];

/** Error removed versus always saying 50%, as a whole percent. */
export const skillPct = (brier: number) => Math.round((1 - brier / RUN.coinFlipBrier) * 100);
