/**
 * Hourly 5-token Scout Race: the public API contract (`GET /api/public/pm-race`,
 * static fallback `./race-log.json`) plus pure helpers. No React, no Solana.
 *
 * Units assumed from the contract (not spelled out there, so the page computes
 * from primaries whenever it can and uses these API fields only as fallback):
 *   - `returnPct`       percent points, e.g. 6.42 means +6.42%
 *   - `yesPrice`        executable YES price in [0,1]
 *   - `normalizedShare` fraction in [0,1] (yesPrice / Σ yesPrice)
 *   - `oddsSumPct`      percent points, e.g. 104.2
 */

export type RacePriceSource = "coingecko_onchain_twap" | "onchain_pool_twap";
export type RaceStatus = "open" | "settling" | "resolved" | "cancelled";

export interface PublicRaceLeg {
  legIndex: number;
  marketPda: string;
  marketId: number;
  ticker: string;
  name: string;
  /** full 44-char Solana mint */
  mint: string;
  poolAddress: string;
  scoutTypes: string[];
  liquidityUsdAtStart: number;
  poolAgeHoursAtStart: number | null;
  startTwapUsd: number;
  startPriceSource: RacePriceSource;
  startSamplesCount: number;
  livePriceUsd: number | null;
  livePriceAt: string | null;
  endTwapUsd: number | null;
  endPriceSource: RacePriceSource | "unpriceable" | null;
  endSamplesCount: number | null;
  returnPct: number | null;
  yesPrice: number | null;
  normalizedShare: number | null;
  liquidityUsd: number | null;
  createSignature: string;
}

export interface PublicRaceItem {
  groupPda: string;
  groupId: number;
  name: string;
  status: RaceStatus;
  startTs: string;
  endTs: string;
  twapWindowMinutes: number;
  budgetPerLegUsdc: number;
  minLiquidityUsd: number;
  minPoolAgeHours: number;
  createGroupSignature: string;
  resolveSignature: string | null;
  winningLegIndex: number | null;
  resolvedAt: string | null;
  oddsSumPct: number | null;
  legs: PublicRaceLeg[];
}

export interface PublicPmRaceResponse {
  enabled: boolean;
  asOf: string;
  cluster: "devnet";
  programId: string;
  collateralMint: string;
  hydraTradesThis: false;
  current: PublicRaceItem | null;
  history: PublicRaceItem[];
}

/** Published rules, used by the empty state and the rules strip when no race carries its own values. */
export const RACE_DEFAULT_RULES = {
  legs: 5,
  minLiquidityUsd: 50_000,
  minPoolAgeHours: 6,
  twapWindowMinutes: 5,
  startOddsPct: 20,
} as const;

// ---- defensive parsing (the API and the static file are untrusted input) ----

const STATUSES: ReadonlySet<string> = new Set(["open", "settling", "resolved", "cancelled"]);
const SOURCES: ReadonlySet<string> = new Set(["coingecko_onchain_twap", "onchain_pool_twap"]);

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function parseLeg(v: unknown, i: number): PublicRaceLeg | null {
  if (!isObj(v)) return null;
  const startSrc = str(v.startPriceSource);
  const endSrc = v.endPriceSource;
  return {
    legIndex: num(v.legIndex, i),
    marketPda: str(v.marketPda),
    marketId: num(v.marketId),
    ticker: str(v.ticker),
    name: str(v.name),
    mint: str(v.mint),
    poolAddress: str(v.poolAddress),
    scoutTypes: Array.isArray(v.scoutTypes) ? v.scoutTypes.filter((s): s is string => typeof s === "string") : [],
    liquidityUsdAtStart: num(v.liquidityUsdAtStart),
    poolAgeHoursAtStart: numOrNull(v.poolAgeHoursAtStart),
    startTwapUsd: num(v.startTwapUsd),
    startPriceSource: (SOURCES.has(startSrc) ? startSrc : "onchain_pool_twap") as RacePriceSource,
    startSamplesCount: num(v.startSamplesCount),
    livePriceUsd: numOrNull(v.livePriceUsd),
    livePriceAt: strOrNull(v.livePriceAt),
    endTwapUsd: numOrNull(v.endTwapUsd),
    endPriceSource:
      typeof endSrc === "string" && (SOURCES.has(endSrc) || endSrc === "unpriceable")
        ? (endSrc as PublicRaceLeg["endPriceSource"])
        : null,
    endSamplesCount: numOrNull(v.endSamplesCount),
    returnPct: numOrNull(v.returnPct),
    yesPrice: numOrNull(v.yesPrice),
    normalizedShare: numOrNull(v.normalizedShare),
    liquidityUsd: numOrNull(v.liquidityUsd),
    createSignature: str(v.createSignature),
  };
}

function parseRace(v: unknown): PublicRaceItem | null {
  if (!isObj(v) || !str(v.groupPda)) return null;
  const status = str(v.status);
  const legs = Array.isArray(v.legs)
    ? v.legs.map(parseLeg).filter((l): l is PublicRaceLeg => l !== null).sort((a, b) => a.legIndex - b.legIndex)
    : [];
  return {
    groupPda: str(v.groupPda),
    groupId: num(v.groupId),
    name: str(v.name),
    status: (STATUSES.has(status) ? status : "open") as RaceStatus,
    startTs: str(v.startTs),
    endTs: str(v.endTs),
    twapWindowMinutes: num(v.twapWindowMinutes, RACE_DEFAULT_RULES.twapWindowMinutes),
    budgetPerLegUsdc: num(v.budgetPerLegUsdc),
    minLiquidityUsd: num(v.minLiquidityUsd, RACE_DEFAULT_RULES.minLiquidityUsd),
    minPoolAgeHours: num(v.minPoolAgeHours, RACE_DEFAULT_RULES.minPoolAgeHours),
    createGroupSignature: str(v.createGroupSignature),
    resolveSignature: strOrNull(v.resolveSignature),
    winningLegIndex: numOrNull(v.winningLegIndex),
    resolvedAt: strOrNull(v.resolvedAt),
    oddsSumPct: numOrNull(v.oddsSumPct),
    legs,
  };
}

/**
 * Validate a race payload. Returns null when the body is not the race contract
 * (an HTML page, an error JSON, a 404 body), so callers fall back.
 */
export function parseRaceResponse(v: unknown): PublicPmRaceResponse | null {
  if (!isObj(v) || typeof v.enabled !== "boolean" || !("current" in v) || !Array.isArray(v.history)) return null;
  return {
    enabled: v.enabled,
    asOf: str(v.asOf),
    cluster: "devnet",
    programId: str(v.programId),
    collateralMint: str(v.collateralMint),
    hydraTradesThis: false,
    current: v.current === null ? null : parseRace(v.current),
    history: v.history.map(parseRace).filter((r): r is PublicRaceItem => r !== null),
  };
}

// ---- pure helpers ----

/**
 * Implied win share per leg: price_i / Σ price. The 5 binary pools price
 * independently, so their YES prices rarely sum to exactly 100%; this rescales
 * them. Any missing, non-finite or negative price → every share is null (a
 * partial set would overstate the legs we can see).
 */
export function computeNormalizedShares(prices: ReadonlyArray<number | null | undefined>): (number | null)[] {
  if (prices.length === 0) return [];
  const ok = prices.every((p) => typeof p === "number" && Number.isFinite(p) && p >= 0);
  if (!ok) return prices.map(() => null);
  const sum = (prices as number[]).reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return prices.map(() => null);
  return (prices as number[]).map((p) => p / sum);
}

/** Σ YES prices in percent points (100 = perfectly consistent book). null if any price is missing. */
export function computeOddsSumPct(prices: ReadonlyArray<number | null | undefined>): number | null {
  if (prices.length === 0) return null;
  let sum = 0;
  for (const p of prices) {
    if (typeof p !== "number" || !Number.isFinite(p)) return null;
    sum += p;
  }
  return sum * 100;
}

/** Percent change from start to end in percent points, or null when either side is unusable. */
export function computeReturnPct(start: number | null | undefined, end: number | null | undefined): number | null {
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || start <= 0) return null;
  return ((end - start) / start) * 100;
}

/**
 * USD price that stays readable for sub-cent memecoins:
 * 1.42 → "$1.42", 0.0421 → "$0.04210", 0.00001842 → "$0.00001842", 1234.5 → "$1,234.50".
 * Keeps 4 significant digits below $1. null/non-finite → "--".
 */
export function formatPriceUsd(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "--";
  if (n === 0) return "$0.00";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1) return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  // digits after the decimal point needed to show 4 significant figures
  const lead = Math.floor(-Math.log10(abs));
  const dp = Math.min(12, Math.max(2, lead + 4));
  return `${sign}$${abs.toFixed(dp)}`;
}

/** Whole-dollar liquidity → "$142k liq"-style compact USD ("$1.2M", "$950"). */
export function formatCompactUsd(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "--";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${Math.round(n / 1e3)}k`;
  return `$${Math.round(n)}`;
}

/** Plain-English label for a TWAP price source. */
export function formatSourceLabel(src: RacePriceSource | "unpriceable" | null | undefined): string {
  if (src === "coingecko_onchain_twap") return "CoinGecko Onchain";
  if (src === "onchain_pool_twap") return "Pool Fallback";
  if (src === "unpriceable") return "Unpriceable";
  return "--";
}

const SCOUT_TYPE_LABELS: Record<string, string> = {
  rwa: "Tokenized Stocks",
  new_pool: "New pool",
  momentum: "Momentum",
  whale: "Whale",
  social: "Social",
};

/** Display label for a scout type id; never shows raw ids like `rwa` or `new_pool`. */
export function formatScoutType(id: string): string {
  const key = id.trim().toLowerCase();
  const known = SCOUT_TYPE_LABELS[key];
  if (known) return known;
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words.replace(/\b\w/g, (c) => c.toUpperCase()) : "--";
}

/** "Updated 12s ago · 18:37 UTC" from an ISO timestamp and the current unix-seconds clock; "--" when unparseable. */
export function formatUpdatedAgo(iso: string | null | undefined, nowSecs: number): string {
  const t = isoToSecs(iso);
  if (t === null) return "--";
  const ago = Math.max(0, Math.floor(nowSecs) - t);
  const rel =
    ago < 60 ? `${ago}s ago` : ago < 3600 ? `${Math.floor(ago / 60)}m ago` : `${Math.floor(ago / 3600)}h ago`;
  const d = new Date(t * 1000);
  const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
  return `Updated ${rel} · ${hm}`;
}

/** ISO timestamp → unix seconds, or null. */
export function isoToSecs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

/** "Which gains the most by 19:00 UTC?" when the API name is blank. */
export function raceQuestion(race: PublicRaceItem): string {
  if (race.name.trim()) return race.name.trim();
  const end = isoToSecs(race.endTs);
  return end === null
    ? "Which Hydra scout pick gains the most this hour?"
    : `Which Hydra scout pick gains the most by ${new Date(end * 1000).toISOString().slice(11, 16)} UTC?`;
}
