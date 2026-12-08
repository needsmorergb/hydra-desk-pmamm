/**
 * usePmRace: state for the Hourly 5-Token Scout Race view.
 *
 * - Race metadata: the public API first, `./race-log.json` as the honest
 *   static fallback (never invented races).
 * - Live odds, pool state and this burner's YES/NO holdings come straight from
 *   the leg `Market` accounts on Solana devnet, whichever metadata source won.
 * - Every signed action goes through the ONE existing component in `usePmAmm`
 *   (`executeTrade` for bets with its autoFund faucet path, `claimWinnings`
 *   per leg), so there is no second swap/claim/faucet path. Only buys are
 *   offered here: `executeTrade`'s sell check reads the desk's balance map,
 *   which does not carry race legs.
 *
 * Mount it inside the race view only: it runs a 1-second clock.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MarketAccount } from "@pm-amm/sdk";
import { marketState } from "../../../shared/pmamm";
import { POLL_MS, burner, errText, fetchBalances, parsePublicKey, readClient, toRaw } from "../lib/solana";
import type { ActionResult, LoadedMarket } from "../lib/types";
import {
  computeNormalizedShares,
  computeOddsSumPct,
  computeReturnPct,
  isoToSecs,
  parseRaceResponse,
  type PublicPmRaceResponse,
  type PublicRaceItem,
  type PublicRaceLeg,
  type RaceStatus,
} from "../lib/raceTypes";
import type { PmAmmState } from "./usePmAmm";

export const RACE_API_URL: string = import.meta.env.VITE_RACE_API_URL || "https://backend.hydraswarm.si/api/public/pm-race";
export const RACE_STATIC_URL = "./race-log.json";

const FETCH_TIMEOUT_MS = 8_000;
/** Races (current + most recent history) whose legs get live on-chain reads. */
const MAX_LIVE_RACES = 12;
/** getMultipleAccounts caps at 100 keys per call. */
const ACCOUNT_CHUNK = 90;
/** fetchBalances reads 1 + 2N accounts, so at most 40 markets per call. */
const BALANCE_CHUNK = 40;
const EXPIRY_GRACE_MS = 2_000;

export type RaceSource = "api" | "static";

export interface RaceLegView {
  leg: PublicRaceLeg;
  /** live devnet market for this leg, or null if it couldn't be read */
  market: LoadedMarket | null;
  /** executable YES price in [0,1]: live on-chain, else the API value */
  yesPrice: number | null;
  yesFromChain: boolean;
  /** normalized implied win share in [0,1], or null when the five prices aren't all known from one source */
  share: number | null;
  /** latest USD price: end TWAP once recorded, else live price */
  currentPriceUsd: number | null;
  /** percent points */
  returnPct: number | null;
  resolvedOnChain: boolean;
  winnerSide: "yes" | "no" | null;
  /** raw 6-dp shares this burner holds */
  heldYes: number;
  heldNo: number;
  /** raw 6-dp winning shares held on a settled leg */
  claimableRaw: number;
}

export interface RaceItemView {
  race: PublicRaceItem;
  legs: RaceLegView[];
  startSecs: number | null;
  endSecs: number | null;
  secondsLeft: number;
  /** API status, tightened by the clock and the chain (open + past expiry → settling) */
  displayStatus: RaceStatus;
  /** Σ YES prices in percent points */
  oddsSumPct: number | null;
  /** true when any leg odds came from a live devnet read */
  liveOdds: boolean;
  tradable: boolean;
  /** inside the final TWAP window before expiry */
  twapWindowActive: boolean;
  /** leg market PDAs where this burner can claim winnings now */
  claimablePdas: string[];
  claimableRaw: number;
  /** live leader by % change while open/settling; null when not every leg has a return */
  leaderIndex: number | null;
  /** settled winner: the feed's winningLegIndex, else the leg that settled YES on-chain; null unless resolved */
  winnerIndex: number | null;
}

/** fetch with a hard timeout; returns parsed JSON or null. Shared by the arena leaderboard hook. */
export async function fetchJson(url: string): Promise<unknown | null> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { accept: "application/json" },
    });
    if (!r.ok) return null;
    return (await r.json()) as unknown;
  } catch {
    return null;
  } finally {
    window.clearTimeout(t);
  }
}

/** API first, then the static export. null when neither is a valid race payload. */
async function fetchRaceData(): Promise<{
  data: PublicPmRaceResponse;
  source: RaceSource;
} | null> {
  const api = parseRaceResponse(await fetchJson(RACE_API_URL));
  if (api) return { data: api, source: "api" };
  const stat = parseRaceResponse(await fetchJson(`${RACE_STATIC_URL}?t=${Date.now()}`));
  return stat ? { data: stat, source: "static" } : null;
}

interface ChainSnapshot {
  markets: Map<string, LoadedMarket>;
  tok: Record<string, number>;
  error: string | null;
}

/** Live leg Market accounts + this burner's YES/NO balances on them. Never throws. */
async function fetchRaceChain(races: PublicRaceItem[]): Promise<ChainSnapshot> {
  const pdas = new Map<string, ReturnType<typeof parsePublicKey>>();
  for (const r of races)
    for (const l of r.legs)
      if (l.marketPda && !pdas.has(l.marketPda)) pdas.set(l.marketPda, parsePublicKey(l.marketPda));
  const valid = [...pdas.entries()].filter((e): e is [string, NonNullable<(typeof e)[1]>] => e[1] !== null);
  const markets = new Map<string, LoadedMarket>();
  const tok: Record<string, number> = {};
  let error: string | null = null;

  for (let i = 0; i < valid.length; i += ACCOUNT_CHUNK) {
    const chunk = valid.slice(i, i + ACCOUNT_CHUNK);
    try {
      const accts = await readClient.program.account.market.fetchMultiple(chunk.map(([, pk]) => pk));
      chunk.forEach(([key, pda], j) => {
        const acct = accts[j] as MarketAccount | null;
        if (acct) markets.set(key, { pda, key, acct, origin: "external" });
      });
    } catch (e: unknown) {
      error = errText(e);
    }
  }

  const loaded = [...markets.values()];
  const owner = burner.publicKey;
  for (let i = 0; i < loaded.length; i += BALANCE_CHUNK) {
    try {
      const b = await fetchBalances(owner, loaded.slice(i, i + BALANCE_CHUNK));
      Object.assign(tok, b.tok);
    } catch (e: unknown) {
      error = errText(e);
    }
  }
  return { markets, tok, error };
}

const winnerOf = (acct: MarketAccount): "yes" | "no" | null =>
  acct.resolved ? (acct.winningSide === 1 ? "yes" : acct.winningSide === 2 ? "no" : null) : null;

/** Pure derivation of one race at time `now` (unix secs). */
export function deriveRaceView(
  race: PublicRaceItem,
  markets: ReadonlyMap<string, LoadedMarket>,
  tok: Readonly<Record<string, number>>,
  now: number,
): RaceItemView {
  const startSecs = isoToSecs(race.startTs);
  const endSecs = isoToSecs(race.endTs);
  const secondsLeft = endSecs === null ? 0 : Math.max(0, endSecs - Math.floor(now));

  const partial = race.legs.map((leg) => {
    const market = markets.get(leg.marketPda) ?? null;
    let chainPrice: number | null = null;
    if (market) {
      try {
        const p = marketState(toRaw(market.acct), Math.floor(now)).price;
        chainPrice = Number.isFinite(p) ? p : null;
      } catch {
        chainPrice = null;
      }
    }
    const currentPriceUsd = leg.endTwapUsd ?? leg.livePriceUsd;
    const computed = computeReturnPct(leg.startTwapUsd, currentPriceUsd);
    const heldYes = tok[`${leg.marketPda}:yes`] ?? 0;
    const heldNo = tok[`${leg.marketPda}:no`] ?? 0;
    const winnerSide = market ? winnerOf(market.acct) : null;
    const claimableRaw = winnerSide === "yes" ? heldYes : winnerSide === "no" ? heldNo : 0;
    return {
      leg,
      market,
      chainPrice,
      currentPriceUsd,
      returnPct: computed ?? leg.returnPct,
      resolvedOnChain: !!market?.acct.resolved,
      winnerSide,
      heldYes,
      heldNo,
      claimableRaw,
    };
  });

  // Normalize only within one source: all five live, else all five from the API.
  const allChain = partial.length > 0 && partial.every((p) => p.chainPrice !== null);
  const prices = allChain ? partial.map((p) => p.chainPrice) : partial.map((p) => p.leg.yesPrice);
  const computedShares = computeNormalizedShares(prices);
  const sharesFromApi = !allChain && partial.every((p) => p.leg.normalizedShare !== null);

  const legs: RaceLegView[] = partial.map((p, i) => ({
    leg: p.leg,
    market: p.market,
    yesPrice: p.chainPrice ?? p.leg.yesPrice,
    yesFromChain: p.chainPrice !== null,
    share: computedShares[i] ?? (sharesFromApi ? p.leg.normalizedShare : null),
    currentPriceUsd: p.currentPriceUsd,
    returnPct: p.returnPct,
    resolvedOnChain: p.resolvedOnChain,
    winnerSide: p.winnerSide,
    heldYes: p.heldYes,
    heldNo: p.heldNo,
    claimableRaw: p.claimableRaw,
  }));

  const oddsSumPct = computeOddsSumPct(prices) ?? race.oddsSumPct;
  const allLegsResolved = legs.length > 0 && legs.every((l) => l.resolvedOnChain);
  const chainWinner = legs.find((l) => l.winnerSide === "yes")?.leg.legIndex ?? null;
  let displayStatus: RaceStatus = race.status;
  if (race.status === "open" && endSecs !== null && now >= endSecs) displayStatus = "settling";
  // every leg settled on-chain: one YES leg = resolved; all NO = the group was cancelled
  if ((displayStatus === "open" || displayStatus === "settling") && allLegsResolved) {
    displayStatus = chainWinner !== null ? "resolved" : "cancelled";
  }
  const winnerIndex = displayStatus === "resolved" ? (race.winningLegIndex ?? chainWinner) : null;

  const tradable =
    displayStatus === "open" &&
    secondsLeft > 0 &&
    legs.some((l) => l.market !== null && !l.resolvedOnChain && l.market.acct.endTs.toNumber() > now);
  const twapWindowActive = displayStatus === "open" && secondsLeft > 0 && secondsLeft <= race.twapWindowMinutes * 60;

  const claimable = legs.filter((l) => l.claimableRaw > 0);
  // live leader only while the race runs, and only when every leg has a return
  let leaderIndex: number | null = null;
  if (
    (displayStatus === "open" || displayStatus === "settling") &&
    legs.length > 0 &&
    legs.every((l) => l.returnPct !== null)
  ) {
    let best = -Infinity;
    for (const l of legs) {
      if ((l.returnPct as number) > best) {
        best = l.returnPct as number;
        leaderIndex = l.leg.legIndex;
      }
    }
  }

  return {
    race,
    legs,
    startSecs,
    endSecs,
    secondsLeft,
    displayStatus,
    oddsSumPct,
    liveOdds: legs.some((l) => l.yesFromChain),
    tradable,
    twapWindowActive,
    claimablePdas: claimable.map((l) => l.leg.marketPda),
    claimableRaw: claimable.reduce((a, l) => a + l.claimableRaw, 0),
    leaderIndex,
    winnerIndex,
  };
}

/** One shared 1-second clock (unix seconds, fractional). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function usePmRace(pm: PmAmmState) {
  const [data, setData] = useState<PublicPmRaceResponse | null>(null);
  const [source, setSource] = useState<RaceSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [markets, setMarkets] = useState<Map<string, LoadedMarket>>(() => new Map());
  const [tok, setTok] = useState<Record<string, number>>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const now = useNow();

  const seqRef = useRef(0);
  const mountedRef = useRef(true);
  const dataRef = useRef<PublicPmRaceResponse | null>(null);
  /** groupPdas with a claim-all loop running (re-entry guard between per-leg claims) */
  const claimingRef = useRef(new Set<string>());
  const [claimingGroups, setClaimingGroups] = useState<string[]>([]);

  const burnerAddress = pm.burnerAddress;

  // ---- refresh (sequence-guarded; re-created when the burner changes) ----
  const refresh = useCallback(async (): Promise<void> => {
    const seq = ++seqRef.current;
    const stale = () => seq !== seqRef.current || !mountedRef.current;
    try {
      const got = await fetchRaceData();
      if (stale()) return;
      const next = got?.data ?? dataRef.current;
      if (got) {
        dataRef.current = got.data;
        setData(got.data);
        setSource(got.source);
        setLoadError(null);
      } else {
        setLoadError("Neither the race API nor the static race log could be read. Retrying every 20 s.");
      }
      if (next) {
        const races = [...(next.current ? [next.current] : []), ...next.history].slice(0, MAX_LIVE_RACES);
        const chain = await fetchRaceChain(races);
        if (stale()) return;
        setMarkets(chain.markets);
        setTok(chain.tok);
        setChainError(chain.error);
      }
      setLastSyncedAt(Date.now());
    } finally {
      if (!stale()) setLoading(false);
    }
    // burnerAddress: balances must be re-read for a new wallet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [burnerAddress]);

  // ---- polling: immediate, every POLL_MS while visible, and on tab return ----
  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // ---- one refresh right after the current race expires ----
  const currentEnd = isoToSecs(data?.current?.endTs);
  useEffect(() => {
    if (currentEnd === null) return;
    const ms = currentEnd * 1000 + EXPIRY_GRACE_MS - Date.now();
    if (ms <= 0 || ms > 2 * 3600_000) return;
    const t = window.setTimeout(() => void refresh(), ms);
    return () => window.clearTimeout(t);
  }, [currentEnd, refresh]);

  // ---- derived views ----
  const current = useMemo(
    () => (data?.current ? deriveRaceView(data.current, markets, tok, now) : null),
    [data, markets, tok, now],
  );
  const history = useMemo(
    () => (data ? data.history.map((r) => deriveRaceView(r, markets, tok, now)) : []),
    // history doesn't need the 1 s clock: settled pools don't move
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, markets, tok],
  );

  // ---- actions (all delegate to the one trade/claim component in usePmAmm) ----
  const bet = useCallback(
    async (opts: {
      marketPda: string;
      side: "yes" | "no";
      amountRaw: number;
      autoFund?: boolean;
    }): Promise<ActionResult> => {
      const res = await pm.executeTrade({
        marketPda: opts.marketPda,
        direction: opts.side === "yes" ? "usdcToYes" : "usdcToNo",
        amountRaw: opts.amountRaw,
        autoFund: opts.autoFund ?? false,
      });
      if (res.ok) await refresh();
      return res;
    },
    [pm.executeTrade, refresh],
  );

  /** Claim every winning leg of a settled race, one `claimWinnings` tx per leg. */
  const claimAllRaceWinnings = useCallback(
    async (race: RaceItemView): Promise<{ sigs: string[]; failed: number }> => {
      const group = race.race.groupPda;
      if (claimingRef.current.has(group) || race.claimablePdas.length === 0) return { sigs: [], failed: 0 };
      claimingRef.current.add(group);
      setClaimingGroups([...claimingRef.current]);
      const sigs: string[] = [];
      let failed = 0;
      try {
        for (const pda of race.claimablePdas) {
          const res = await pm.claimWinnings(pda);
          if (res.ok) sigs.push(res.sig);
          else failed++;
        }
      } finally {
        claimingRef.current.delete(group);
        if (mountedRef.current) setClaimingGroups([...claimingRef.current]);
        await refresh();
      }
      return { sigs, failed };
    },
    [pm.claimWinnings, refresh],
  );

  const claimingSet = useMemo(() => new Set(claimingGroups), [claimingGroups]);

  return {
    data,
    source,
    loading,
    loadError,
    chainError,
    lastSyncedAt,
    now,
    current,
    history,
    refresh,
    bet,
    claimAllRaceWinnings,
    claimingSet,
  };
}

export type PmRaceState = ReturnType<typeof usePmRace>;
