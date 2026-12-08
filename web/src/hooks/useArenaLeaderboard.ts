/**
 * useArenaLeaderboard: the Weekly Game Arena state, mounted ONCE in App and
 * shared through ArenaContext (banner, HUD, leaderboard, race bet wiring,
 * flex cards all read the same poller).
 *
 * - GET  /leaderboard[?wallet=]  every POLL_MS while visible and active.
 * - POST /bet                    best-effort after a confirmed race bet.
 * - POST /handle                 Ed25519-signed `@handle` claim from the burner.
 *
 * Before the backend answers (404, offline, wrong shape) the board is the local
 * season clock with `entries: []`: never invented players.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { fetchJson, RACE_API_URL } from "./usePmRace";
import { POLL_MS, loadJson, saveJson } from "../lib/solana";
import {
  HANDLE_RE,
  emptyBoard,
  fmtSeasonLeft,
  normalizeHandle,
  parseArenaResponse,
  signHandleClaim,
  type ArenaLeaderboardEntry,
  type PublicPmArenaLeaderboardResponse,
} from "../lib/arena";
import type { FlexCardSpec, PickCardInput } from "../lib/flexCard";

const API_BASE = RACE_API_URL.replace(/\/+$/, "");
export const ARENA_LEADERBOARD_URL = `${API_BASE}/leaderboard`;
export const ARENA_BET_URL = `${API_BASE}/bet`;
export const ARENA_HANDLE_URL = `${API_BASE}/handle`;
const HANDLES_KEY = "hydra-desk-pmamm-arena-handles";
const POST_TIMEOUT_MS = 10_000;
/** short pause after the bet record lands before re-reading the board */
const BET_REFRESH_DELAY_MS = 500;
/** waits before each re-POST of a bet record the backend can't see yet (4 retries) */
const BET_RETRY_DELAYS_MS = [1_500, 3_000, 5_000, 8_000];

/** null (offline/timeout), 404 tx_not_found, 408, 429 and 5xx are worth another try. */
function isRetryableBetStatus(res: { status: number } | null): boolean {
  if (!res) return true;
  return res.status === 404 || res.status === 408 || res.status === 429 || res.status >= 500;
}

export type ArenaSource = "api" | "local";

export interface BetRecord {
  signature: string;
  wallet: string;
  groupPda: string;
  marketPda: string;
  side: "yes" | "no";
}

export type ClaimResult = { ok: true; handle: string } | { ok: false; error: string };

async function postJson(url: string, body: unknown): Promise<{ status: number; json: unknown } | null> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), POST_TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });
    let json: unknown = null;
    try {
      json = await r.json();
    } catch {
      /* non-JSON body */
    }
    return { status: r.status, json };
  } catch {
    return null; // offline, CORS or timeout
  } finally {
    window.clearTimeout(t);
  }
}

function serverMessage(json: unknown): string | null {
  if (typeof json !== "object" || json === null) return null;
  const o = json as Record<string, unknown>;
  const m = o.error ?? o.message;
  return typeof m === "string" && m.length > 0 && m.length < 160 ? m : null;
}

/** Validate a typed handle; returns the normalized handle or a user-facing error. */
export function checkHandle(raw: string): { handle: string } | { error: string } {
  const handle = normalizeHandle(raw);
  if (!handle) return { error: "Type a handle first." };
  if (!HANDLE_RE.test(handle)) return { error: "Use 2–20 letters, numbers or underscores (no spaces)." };
  return { handle };
}

export function useArenaLeaderboard(wallet: string, active: boolean) {
  const [board, setBoard] = useState<PublicPmArenaLeaderboardResponse>(() => emptyBoard(Date.now()));
  const [source, setSource] = useState<ArenaSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [handles, setHandles] = useState<Record<string, string>>(() => loadJson(HANDLES_KEY, {}));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const seqRef = useRef(0);
  const mountedRef = useRef(true);
  const hadApiRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const seq = ++seqRef.current;
    const url = wallet ? `${ARENA_LEADERBOARD_URL}?wallet=${encodeURIComponent(wallet)}` : ARENA_LEADERBOARD_URL;
    const parsed = parseArenaResponse(await fetchJson(url));
    if (seq !== seqRef.current || !mountedRef.current) return;
    if (parsed) {
      hadApiRef.current = true;
      setBoard(parsed);
      setSource("api");
    } else if (!hadApiRef.current) {
      // the honest local season with no players; a once-good API board is kept on a blip
      setBoard(emptyBoard(Date.now()));
      setSource("local");
    }
    setLastSyncedAt(Date.now());
    setLoading(false);
  }, [wallet]);

  // poll while active + visible, refresh on tab return
  useEffect(() => {
    if (!active) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, refresh]);

  // season countdown clock (minute precision is shown; 5 s keeps it honest)
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") setNowMs(Date.now());
    }, 5_000);
    return () => window.clearInterval(id);
  }, [active]);

  /**
   * Best-effort: record a confirmed race bet so the player shows up on the board. Never throws.
   * The backend may not see the tx yet (devnet RPC indexing lag → 404 tx_not_found), so
   * network errors, 404, 408, 429 and 5xx are retried on BET_RETRY_DELAYS_MS; 2xx and any
   * other 4xx (400/409/422) stop at once.
   */
  const submitBetRecord = useCallback(
    async (rec: BetRecord): Promise<boolean> => {
      let ok = false;
      for (let attempt = 0; attempt <= BET_RETRY_DELAYS_MS.length; attempt++) {
        if (attempt > 0) {
          await new Promise((r) => window.setTimeout(r, BET_RETRY_DELAYS_MS[attempt - 1]));
          if (!mountedRef.current) return false;
        }
        const res = await postJson(ARENA_BET_URL, rec);
        if (res && res.status >= 200 && res.status < 300) {
          ok = true;
          break;
        }
        if (!isRetryableBetStatus(res)) break;
      }
      window.setTimeout(() => {
        if (mountedRef.current) void refresh();
      }, BET_REFRESH_DELAY_MS);
      return ok;
    },
    [refresh],
  );

  const claimHandle = useCallback(
    async (rawHandle: string): Promise<ClaimResult> => {
      const checked = checkHandle(rawHandle);
      if ("error" in checked) return { ok: false, error: checked.error };
      let claim;
      try {
        claim = signHandleClaim(checked.handle);
      } catch {
        return { ok: false, error: "Couldn't sign with this browser's play wallet. Reload and try again." };
      }
      const res = await postJson(ARENA_HANDLE_URL, claim);
      if (!res) return { ok: false, error: "The arena API is unreachable (offline?). Try again in a moment." };
      if (res.status >= 200 && res.status < 300) {
        setHandles((prev) => {
          const next = { ...prev, [claim.wallet]: claim.handle };
          saveJson(HANDLES_KEY, next);
          return next;
        });
        void refresh();
        return { ok: true, handle: claim.handle };
      }
      if (res.status === 409) return { ok: false, error: `@${claim.handle} is already taken. Try another handle.` };
      if (res.status === 400)
        return { ok: false, error: serverMessage(res.json) ?? "That handle or signature was rejected. Check the handle and try again." };
      if (res.status === 404) return { ok: false, error: "Handle claims are not open yet. Try again soon." };
      if (res.status === 429) return { ok: false, error: "Too many tries. Wait a minute and try again." };
      return { ok: false, error: `Claim failed (HTTP ${res.status}). Try again in a moment.` };
    },
    [refresh],
  );

  const me: ArenaLeaderboardEntry | null = useMemo(
    () => board.me ?? board.entries.find((e) => e.wallet === wallet) ?? null,
    [board, wallet],
  );
  /** server handle wins; the local cache only fills in until the board catches up */
  const handle: string | null = me?.handle ?? board.meHandle ?? handles[wallet] ?? null;

  const seasonEndMs = Date.parse(board.season.endTs);
  const seasonLeftMs = Math.max(0, seasonEndMs - nowMs);
  const seasonLeft = fmtSeasonLeft(seasonLeftMs);
  const third = board.entries.find((e) => e.rank === 3) ?? null;

  const rankCardSpec = useCallback(
    (): FlexCardSpec => ({
      kind: "rank",
      wallet,
      handle,
      rank: me?.rank ?? null,
      inPrizeZone: !!me?.inPrizeZone,
      netPnlUsdc: me ? me.netPnlUsdc : null,
      roiPct: me ? me.roiPct : null,
      wins: me?.wins ?? 0,
      totalBets: me?.totalBets ?? 0,
      currentStreak: me?.currentStreak ?? 0,
      seasonNumber: board.season.seasonNumber,
      seasonLeft,
    }),
    [wallet, handle, me, board.season.seasonNumber, seasonLeft],
  );

  const pickCardSpec = useCallback(
    (p: PickCardInput): FlexCardSpec => ({
      kind: "pick",
      ...p,
      wallet,
      handle,
      seasonNumber: board.season.seasonNumber,
      seasonLeft,
    }),
    [wallet, handle, board.season.seasonNumber, seasonLeft],
  );

  return {
    board,
    source,
    loading,
    lastSyncedAt,
    wallet,
    me,
    handle,
    third,
    nowMs,
    seasonLeftMs,
    seasonLeft,
    refresh,
    submitBetRecord,
    claimHandle,
    rankCardSpec,
    pickCardSpec,
  };
}

export type ArenaState = ReturnType<typeof useArenaLeaderboard>;

export interface ArenaCtx {
  arena: ArenaState;
  openFlexCard: (spec: FlexCardSpec) => void;
  showLeaderboard: () => void;
  showRace: () => void;
}

export const ArenaContext = createContext<ArenaCtx | null>(null);

/** null outside the provider, so leaf components degrade instead of crashing. */
export function useArena(): ArenaCtx | null {
  return useContext(ArenaContext);
}
