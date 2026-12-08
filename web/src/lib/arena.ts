/**
 * Weekly Game Arena: the public leaderboard contract, the local season clock
 * and the Ed25519 `@handle` claim message. Pure helpers plus one signer that
 * reads the live burner binding at call time (resetBurner() swaps it).
 */
import { ed25519 } from "@noble/curves/ed25519";
import { Buffer } from "buffer";
import { burner } from "./solana";

export interface ArenaSeason {
  seasonNumber: number;
  /** ISO */
  startTs: string;
  /** ISO (7-day window) */
  endTs: string;
  prizeSlots: number;
  prizeLabel: string;
}

export interface ArenaLeaderboardEntry {
  rank: number;
  wallet: string;
  /** without leading @ */
  handle: string | null;
  netPnlUsdc: number;
  roiPct: number;
  resolvedWageredUsdc: number;
  openWageredUsdc: number;
  totalWageredUsdc: number;
  resolvedBets: number;
  openBets: number;
  totalBets: number;
  wins: number;
  losses: number;
  winRatePct: number;
  currentStreak: number;
  bestStreak: number;
  lastBetAt: string | null;
  lastTxSignature: string | null;
  /** rank <= 3 */
  inPrizeZone: boolean;
}

export interface PublicPmArenaLeaderboardResponse {
  enabled: boolean;
  asOf: string;
  cluster: "devnet";
  season: ArenaSeason;
  totalPlayers: number;
  totalBets: number;
  entries: ArenaLeaderboardEntry[];
  /** This wallet's ranked row; null while it is unranked (no race bet yet this season). */
  me: ArenaLeaderboardEntry | null;
  /** This wallet's claimed `@handle` (without @) from the server, ranked or not. */
  meHandle: string | null;
}

export const ARENA_PRIZE_SLOTS = 3;
export const ARENA_PRIZE_LABEL = "Top 3 win Hydra Access";
/** Season 1 opens here; every season is a fixed 7-day window after it. */
export const ARENA_EPOCH_MS = Date.parse("2026-12-08T00:00:00.000Z");
export const ARENA_SEASON_MS = 7 * 24 * 3600_000;

export const HANDLE_RE = /^[A-Za-z0-9_]{2,20}$/;

/** The season that contains `nowMs`, computed locally (used until the API answers). */
export function localSeason(nowMs: number): ArenaSeason {
  const n = Math.max(0, Math.floor((nowMs - ARENA_EPOCH_MS) / ARENA_SEASON_MS));
  const start = ARENA_EPOCH_MS + n * ARENA_SEASON_MS;
  return {
    seasonNumber: n + 1,
    startTs: new Date(start).toISOString(),
    endTs: new Date(start + ARENA_SEASON_MS).toISOString(),
    prizeSlots: ARENA_PRIZE_SLOTS,
    prizeLabel: ARENA_PRIZE_LABEL,
  };
}

/** Honest empty board for when the API is not reachable yet: no invented players. */
export function emptyBoard(nowMs: number): PublicPmArenaLeaderboardResponse {
  return {
    enabled: true,
    asOf: new Date(nowMs).toISOString(),
    cluster: "devnet",
    season: localSeason(nowMs),
    totalPlayers: 0,
    totalBets: 0,
    entries: [],
    me: null,
    meHandle: null,
  };
}

// ---------------------------------------------------------------- parsing

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

function parseEntry(v: unknown): ArenaLeaderboardEntry | null {
  if (!isObj(v) || typeof v.wallet !== "string" || !v.wallet) return null;
  const rank = num(v.rank);
  if (rank < 1) return null;
  const handle = strOrNull(v.handle);
  return {
    rank,
    wallet: v.wallet,
    handle: handle ? handle.replace(/^@/, "") : null,
    netPnlUsdc: num(v.netPnlUsdc),
    roiPct: num(v.roiPct),
    resolvedWageredUsdc: num(v.resolvedWageredUsdc),
    openWageredUsdc: num(v.openWageredUsdc),
    totalWageredUsdc: num(v.totalWageredUsdc),
    resolvedBets: num(v.resolvedBets),
    openBets: num(v.openBets),
    totalBets: num(v.totalBets),
    wins: num(v.wins),
    losses: num(v.losses),
    winRatePct: num(v.winRatePct),
    currentStreak: num(v.currentStreak),
    bestStreak: num(v.bestStreak),
    lastBetAt: strOrNull(v.lastBetAt),
    lastTxSignature: strOrNull(v.lastTxSignature),
    inPrizeZone: v.inPrizeZone === true || rank <= ARENA_PRIZE_SLOTS,
  };
}

function parseSeason(v: unknown): ArenaSeason | null {
  if (!isObj(v)) return null;
  const startTs = strOrNull(v.startTs);
  const endTs = strOrNull(v.endTs);
  if (!startTs || !endTs || !Number.isFinite(Date.parse(startTs)) || !Number.isFinite(Date.parse(endTs))) return null;
  return {
    seasonNumber: Math.max(1, num(v.seasonNumber)),
    startTs,
    endTs,
    prizeSlots: num(v.prizeSlots) || ARENA_PRIZE_SLOTS,
    prizeLabel: strOrNull(v.prizeLabel) ?? ARENA_PRIZE_LABEL,
  };
}

/** Shape-checks the API payload; anything else (HTML, a 200 with the wrong JSON) is null. */
export function parseArenaResponse(v: unknown): PublicPmArenaLeaderboardResponse | null {
  if (!isObj(v) || typeof v.enabled !== "boolean" || !Array.isArray(v.entries)) return null;
  const season = parseSeason(v.season);
  if (!season) return null;
  const entries = v.entries
    .map(parseEntry)
    .filter((e): e is ArenaLeaderboardEntry => e !== null)
    .sort((a, b) => a.rank - b.rank);
  return {
    enabled: v.enabled,
    asOf: strOrNull(v.asOf) ?? new Date().toISOString(),
    cluster: "devnet",
    season,
    totalPlayers: num(v.totalPlayers),
    totalBets: num(v.totalBets),
    entries,
    // `me` arrives with `rank: null` when the wallet claimed a handle before its first bet:
    // it stays unranked (me = null) but the server's handle is still carried in meHandle.
    me: v.me == null ? null : parseEntry(v.me),
    meHandle: isObj(v.me) ? strOrNull(strOrNull(v.me.handle)?.replace(/^@/, "")) : null,
  };
}

// ---------------------------------------------------------------- handle claim

/** Strip one optional leading `@` and surrounding space; case is kept as typed. */
export function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@/, "");
}

/** The exact canonical message the backend verifies (four lines, no trailing newline). */
export function handleClaimMessage(wallet: string, handle: string, timestampMs: number): string {
  return ["HYDRA-PM-ARENA-HANDLE", `wallet:${wallet}`, `handle:${handle}`, `timestamp:${timestampMs}`].join("\n");
}

export interface SignedHandleClaim {
  wallet: string;
  handle: string;
  timestamp: number;
  /** base64 Ed25519 signature over the UTF-8 message */
  signature: string;
}

/** Sign a handle claim with the in-browser burner (devnet play wallet). */
export function signHandleClaim(handle: string, timestampMs: number = Date.now()): SignedHandleClaim {
  const kp = burner; // live binding: read at call time
  const wallet = kp.publicKey.toBase58();
  const msg = new TextEncoder().encode(handleClaimMessage(wallet, handle, timestampMs));
  const sig = ed25519.sign(msg, kp.secretKey.slice(0, 32));
  return { wallet, handle, timestamp: timestampMs, signature: Buffer.from(sig).toString("base64") };
}

/** Check a signed claim against its wallet (used by the self-test and safe to call anywhere). */
export function verifyHandleClaim(c: SignedHandleClaim, pubkey: Uint8Array): boolean {
  const msg = new TextEncoder().encode(handleClaimMessage(c.wallet, c.handle, c.timestamp));
  try {
    return ed25519.verify(new Uint8Array(Buffer.from(c.signature, "base64")), msg, pubkey);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- display

/** "+$142.50" / "-$12.00" / "$0.00"; non-finite → "--". */
export function fmtSignedUsd(v: number | null | undefined, dp = 2): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "--";
  const r = Number(v.toFixed(dp));
  const abs = Math.abs(r).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return r > 0 ? `+$${abs}` : r < 0 ? `-$${abs}` : `$${abs}`;
}

/** ms left → "6d 12h 41m" / "3h 05m" / "4m". */
export function fmtSeasonLeft(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0m";
  const totalMin = Math.floor(ms / 60_000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d}d ${h}h ${String(m).padStart(2, "0")}m`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m`;
}

export const PODIUM = [
  { rank: 1, medal: "🥇", color: "#f5c542", label: "GOLD" },
  { rank: 2, medal: "🥈", color: "#c8d6e8", label: "SILVER" },
  { rank: 3, medal: "🥉", color: "#e08d58", label: "BRONZE" },
] as const;

export function podiumColor(rank: number): string | null {
  return PODIUM.find((p) => p.rank === rank)?.color ?? null;
}
