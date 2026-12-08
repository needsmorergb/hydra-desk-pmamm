/**
 * usePmAmm: the one state hook for the pm-AMM page.
 *
 * - `refresh()` is sequence-guarded: a slow poll that finishes after a newer
 *   one never overwrites fresher state.
 * - Each market's expiry triggers exactly one refresh (per PDA), instead of
 *   every countdown re-polling the RPC once it hits zero.
 * - Every action has its own busy key and always clears it in `finally`.
 * - Actions never throw to the UI; they return an `ActionResult` and toast.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { fairYes, marketState, minOut, quote, type Quote } from "../../../shared/pmamm";
import { emitFx } from "../fx/events";
import {
  CLAIMED_LP_KEY,
  POLL_MS,
  SLIPPAGE_BPS,
  USER_MARKETS_KEY,
  USER_TXS_KEY,
  burner,
  client,
  errText,
  fetchAgentLog,
  fetchBalances,
  fetchMarketsAndExternal,
  fetchSingleMarket,
  fetchSpot,
  loadJson,
  marketName,
  marketStrike,
  parsePublicKey,
  requestFaucet,
  resetBurner as resetBurnerKeypair,
  saveJson,
  toRaw,
  USDC,
} from "../lib/solana";
import { calcAgentUsdcVolume, countSignedActions, fmtShares, fmtUsdc, hhmm } from "../lib/format";
import type {
  ActionBusyMap,
  ActionKey,
  ActionResult,
  AgentLog,
  Balances,
  Direction,
  LoadedMarket,
  MarketRecord,
  SyncStatus,
  ToastItem,
  ToastKind,
  TradeReceiptData,
  UserTxRecord,
} from "../lib/types";

// ---- thresholds (raw 6-dp mUSDC / whole SOL) ----
export const MIN_TRADE_RAW = 1_000_000; // $1
export const MIN_SOL_FOR_TX = 0.002;
export const MIN_SOL_FOR_CREATE = 0.01;
export const SANDBOX_SEED_USDC = 50;
export const SANDBOX_SEED_RAW = SANDBOX_SEED_USDC * 1_000_000;
export const SANDBOX_DURATION_SECS = 900;
export const SANDBOX_SIGMA = 0.7;

const EMPTY_LOG: AgentLog = { agent: "", exportedAt: "", markets: [], actions: [] };
const EMPTY_BAL: Balances = { sol: 0, usdc: 0, tok: {} };
const MAX_USER_TXS = 60;
const MAX_USER_MARKETS = 20;
/** Extra delay after endTs so the chain clock has passed expiry when we re-read. */
const EXPIRY_GRACE_MS = 1500;
const MAX_TIMEOUT_MS = 2_147_000_000;

const isBuyDir = (d: Direction) => d === "usdcToYes" || d === "usdcToNo";
const sideOf = (d: Direction): "yes" | "no" => (d === "usdcToYes" || d === "yesToUsdc" ? "yes" : "no");
const dirLabel = (d: Direction) =>
  d === "usdcToYes" ? "Bought YES" : d === "usdcToNo" ? "Bought NO" : d === "yesToUsdc" ? "Sold YES" : "Sold NO";
const fxKind = (d: Direction) =>
  d === "usdcToYes" ? "buy-yes" : d === "usdcToNo" ? "buy-no" : d === "yesToUsdc" ? "sell-yes" : "sell-no";

/** Balance re-read schedule after a faucet answer (the browser's devnet RPC can trail the backend's). */
const FAUCET_POLL_DELAYS_MS = [0, 800, 1500, 2200, 3000];

/** Funded = enough SOL for fees and at least $1 of play money. */
export const isFundedBalance = (b: Balances) => b.sol >= MIN_SOL_FOR_TX && b.usdc >= MIN_TRADE_RAW;

/** Quote that never throws (resolved/expired/degenerate pools return null). */
export function safeQuote(m: LoadedMarket | null | undefined, dir: Direction, amountRaw: number): Quote | null {
  if (!m || !Number.isFinite(amountRaw) || amountRaw <= 0) return null;
  try {
    const q = quote(toRaw(m.acct), dir, Math.floor(amountRaw));
    return Number.isFinite(q.out) && q.out >= 0 ? q : null;
  } catch {
    return null;
  }
}

function readLinkedMarketParam(): string | null {
  try {
    const raw = new URLSearchParams(window.location.search).get("market");
    return parsePublicKey(raw)?.toBase58() ?? null;
  } catch {
    return null;
  }
}

export interface PmAmmStats {
  /** agent snapshot rows that carry a real on-chain signature */
  verifiedBotTxs: number;
  /** agent markets settled on-chain (snapshot ∪ live reads) */
  settledMarkets: number;
  /** proposals the safety cage refused */
  safetyBlocks: number;
  /** agent swap volume, USDC leg only, raw 6-dp */
  agentVolumeRaw: number;
}

export interface TradeParams {
  marketPda: string;
  direction: Direction;
  /** raw 6-dp units of the input token (mUSDC for buys, shares for sells) */
  amountRaw: number;
  /** buys only: when the burner is unfunded, request the faucet first */
  autoFund?: boolean;
}

export function usePmAmm() {
  // ---- core state ----
  const [agentLog, setAgentLog] = useState<AgentLog>(EMPTY_LOG);
  const [userMarkets, setUserMarkets] = useState<MarketRecord[]>(() => loadJson<MarketRecord[]>(USER_MARKETS_KEY, []));
  const [userTxs, setUserTxs] = useState<UserTxRecord[]>(() => loadJson<UserTxRecord[]>(USER_TXS_KEY, []));
  const [claimedLpPdas, setClaimedLpPdas] = useState<string[]>(() => loadJson<string[]>(CLAIMED_LP_KEY, []));
  const [markets, setMarkets] = useState<LoadedMarket[]>([]);
  const [externalMarkets, setExternalMarkets] = useState<LoadedMarket[]>([]);
  const [spot, setSpot] = useState<number | null>(null);
  const [balances, setBalances] = useState<Balances>(EMPTY_BAL);
  const [balancesLoaded, setBalancesLoaded] = useState(false);
  const [burnerAddress, setBurnerAddress] = useState<string>(() => burner.publicKey.toBase58());
  const [initialLoading, setInitialLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("syncing");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState<ActionBusyMap>({});
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [lastReceipt, setLastReceipt] = useState<TradeReceiptData | null>(null);
  const [showExternal, setShowExternal] = useState(false);
  const [linkedMarketPda] = useState<string | null>(readLinkedMarketParam);
  const [linkedMarketMissing, setLinkedMarketMissing] = useState(false);

  // ---- refs mirror state for async code (no stale closures after await) ----
  const seqRef = useRef(0);
  const mountedRef = useRef(true);
  const busyRef = useRef(new Set<string>());
  const agentLogRef = useRef(agentLog);
  const userMarketsRef = useRef(userMarkets);
  const marketsRef = useRef(markets);
  const externalMarketsRef = useRef(externalMarkets);
  const balancesRef = useRef(balances);
  const spotRef = useRef(spot);
  const expiryFiredRef = useRef(new Set<string>());
  const toastIdRef = useRef(0);
  const toastTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  userMarketsRef.current = userMarkets;

  // ---- toasts ----
  const dismissToast = useCallback((id: number) => {
    const t = toastTimersRef.current.get(id);
    if (t) clearTimeout(t);
    toastTimersRef.current.delete(id);
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const pushToast = useCallback(
    (opts: { kind?: ToastKind; title: string; sub?: string; sig?: string; ttlMs?: number }) => {
      const id = ++toastIdRef.current;
      const kind = opts.kind ?? "info";
      const item: ToastItem = { id, kind, title: opts.title, sub: opts.sub, sig: opts.sig };
      setToasts((prev) => [...prev.slice(-4), item]);
      const ttl = opts.ttlMs ?? (kind === "err" ? 10_000 : kind === "ok" ? 16_000 : 8_000);
      if (ttl > 0) {
        toastTimersRef.current.set(
          id,
          setTimeout(() => dismissToast(id), ttl),
        );
      }
      return id;
    },
    [dismissToast],
  );

  // ---- busy keys ----
  const begin = useCallback((key: ActionKey): boolean => {
    if (busyRef.current.has(key)) return false;
    busyRef.current.add(key);
    setBusy((prev) => ({ ...prev, [key]: true }));
    return true;
  }, []);

  const end = useCallback((key: ActionKey) => {
    busyRef.current.delete(key);
    if (!mountedRef.current) return;
    setBusy((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  // ---- persistence helpers ----
  const recordUserTx = useCallback((tx: UserTxRecord) => {
    setUserTxs((prev) => {
      const next = [...prev, tx].slice(-MAX_USER_TXS);
      saveJson(USER_TXS_KEY, next);
      return next;
    });
  }, []);

  const writeUserMarkets = useCallback((next: MarketRecord[]) => {
    const trimmed = next.slice(-MAX_USER_MARKETS);
    userMarketsRef.current = trimmed;
    saveJson(USER_MARKETS_KEY, trimmed);
    setUserMarkets(trimmed);
  }, []);

  const applyBalances = useCallback((b: Balances) => {
    balancesRef.current = b;
    setBalances(b);
    setBalancesLoaded(true);
  }, []);

  // ---- refresh (sequence-guarded) ----
  const refresh = useCallback(async (): Promise<void> => {
    const seq = ++seqRef.current;
    const stale = () => seq !== seqRef.current || !mountedRef.current;
    try {
      const log = (await fetchAgentLog()) ?? agentLogRef.current;
      if (stale()) return;
      const owner = burner.publicKey;
      const linked = linkedMarketPda ? [new PublicKey(linkedMarketPda)] : [];
      const [mk, sp] = await Promise.all([
        fetchMarketsAndExternal({ agentLog: log, userMarkets: userMarketsRef.current, owner, extraPdas: linked }),
        fetchSpot(),
      ]);
      if (stale()) return;
      const bal = await fetchBalances(owner, [...mk.markets, ...mk.external]);
      if (stale()) return;

      agentLogRef.current = log;
      marketsRef.current = mk.markets;
      externalMarketsRef.current = mk.external;
      if (sp !== null) spotRef.current = sp;
      setAgentLog(log);
      setMarkets(mk.markets);
      setExternalMarkets(mk.external);
      if (sp !== null) setSpot(sp);
      applyBalances(bal);
      if (linkedMarketPda) setLinkedMarketMissing(!mk.markets.some((m) => m.key === linkedMarketPda));
      setSyncStatus("live");
      setSyncError(null);
      setLastSyncedAt(Date.now());
    } catch (e: unknown) {
      if (stale()) return;
      setSyncStatus("error");
      setSyncError(errText(e));
    } finally {
      if (!stale()) setInitialLoading(false);
    }
  }, [applyBalances, linkedMarketPda]);

  // ---- polling: immediate, every POLL_MS while visible, and on tab return ----
  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // clear pending toast timers on unmount
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);

  // ---- single-shot expiry refresh per market PDA ----
  useEffect(() => {
    const now = Date.now();
    let nextAt = Infinity;
    let due: string[] = [];
    for (const m of markets) {
      if (m.acct.resolved || expiryFiredRef.current.has(m.key)) continue;
      const at = m.acct.endTs.toNumber() * 1000 + EXPIRY_GRACE_MS;
      if (at <= now - 60_000) {
        // long expired before we ever saw it: nothing to wait for
        expiryFiredRef.current.add(m.key);
        continue;
      }
      if (at < nextAt) {
        nextAt = at;
        due = [m.key];
      } else if (at === nextAt) due.push(m.key);
    }
    if (!Number.isFinite(nextAt)) return;
    const timer = setTimeout(
      () => {
        for (const k of due) expiryFiredRef.current.add(k);
        void refresh();
      },
      Math.min(Math.max(0, nextAt - now), MAX_TIMEOUT_MS),
    );
    return () => clearTimeout(timer);
  }, [markets, refresh]);

  // ---- scene state for the visual layer (Slice 3 listens on `pmamm:fx`) ----
  useEffect(() => {
    const live = markets.filter((m) => !m.acct.resolved);
    const focal = live[0] ?? markets[0];
    let yesProb = 0.5;
    let spotDelta = 0;
    let tauNow = 0.45;
    if (focal) {
      const s = marketState(toRaw(focal.acct));
      yesProb = focal.acct.resolved ? (focal.acct.winningSide === 1 ? 0.88 : 0.12) : s.price;
      const span = Math.max(1, focal.acct.endTs.toNumber() - focal.acct.startTs.toNumber());
      tauNow = Math.max(0.08, Math.min(0.96, s.secondsLeft / span));
      const strike = marketStrike(focal);
      if (strike && spot) spotDelta = Math.max(-1, Math.min(1, (spot - strike) / (strike * 0.03)));
    }
    const resolvedMap: Record<string, "yes" | "no" | null> = {};
    for (const m of markets) resolvedMap[m.key] = m.acct.resolved ? (m.acct.winningSide === 1 ? "yes" : "no") : null;
    emitFx({ type: "market:state", yesProb, liveCount: live.length, resolvedMap, spotDelta, tauNow });
  }, [markets, spot]);

  // ---- faucet (shared by the button and autoFund paths) ----
  /** Runs the faucet and returns fresh balances. Caller owns the "faucet" busy key. */
  const runFaucet = useCallback(async (): Promise<{ sig: string; balances: Balances }> => {
    emitFx({ type: "tx:pending", key: "faucet", kind: "faucet" });
    const prevUsdc = balancesRef.current.usdc;
    const { signature, usdcAmount, solAmount } = await requestFaucet(burner.publicKey);
    const usdcText = usdcAmount.toLocaleString("en-US");
    const detail = solAmount > 0 ? `${usdcText} mUSDC + ${solAmount} SOL` : `${usdcText} mUSDC`;
    if (signature) recordUserTx({ ts: new Date().toISOString(), type: "faucet", detail, sig: signature });
    // The faucet confirmed on the backend's RPC; the browser's devnet node can lag a second or
    // two, so re-read until the new mUSDC shows up (or the attempts run out).
    // A failed read (e.g. public RPC 429) keeps the last good balances and tries again: the
    // faucet already succeeded, so it must not fail the whole action.
    let bal = balancesRef.current;
    for (const delay of FAUCET_POLL_DELAYS_MS) {
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      try {
        bal = await fetchBalances(burner.publicKey, [...marketsRef.current, ...externalMarketsRef.current]);
      } catch {
        continue;
      }
      if (isFundedBalance(bal) && bal.usdc > prevUsdc) break;
    }
    if (mountedRef.current) applyBalances(bal);
    emitFx({ type: "faucet:funded", usdcAmount, solAmount });
    pushToast({ kind: "ok", title: "Wallet funded with devnet play money", sub: `${detail}. Not real money.`, sig: signature || undefined });
    return { sig: signature, balances: bal };
  }, [applyBalances, pushToast, recordUserTx]);

  const requestFunds = useCallback(async (): Promise<ActionResult> => {
    if (!begin("faucet")) return { ok: false, reason: "busy", message: "Faucet request already running." };
    try {
      const { sig } = await runFaucet();
      return { ok: true, sig };
    } catch (e: unknown) {
      const msg = errText(e);
      emitFx({ type: "tx:failed", key: "faucet" });
      pushToast({ kind: "err", title: "Faucet request failed", sub: msg });
      return { ok: false, reason: "failed", message: msg };
    } finally {
      end("faucet");
    }
  }, [begin, end, pushToast, runFaucet]);

  /** autoFund path: take the faucet key too, so the wallet button shows it. */
  const autoFundNow = useCallback(async (): Promise<Balances | { error: ActionResult }> => {
    if (!begin("faucet")) return { error: { ok: false, reason: "busy", message: "A faucet request is already running. Try again when it finishes." } };
    try {
      return (await runFaucet()).balances;
    } catch (e: unknown) {
      const msg = errText(e);
      emitFx({ type: "tx:failed", key: "faucet" });
      pushToast({ kind: "err", title: "Couldn't get free play dollars", sub: msg });
      return { error: { ok: false, reason: "failed", message: msg } };
    } finally {
      end("faucet");
    }
  }, [begin, end, pushToast, runFaucet]);

  // ---- sandbox market ----
  const launchSandboxMarket = useCallback(
    async (opts: { autoFund?: boolean } = {}): Promise<ActionResult> => {
      if (!begin("create-sandbox")) return { ok: false, reason: "busy", message: "Already creating a market." };
      try {
        let bal = balancesRef.current;
        if (bal.sol < MIN_SOL_FOR_CREATE || bal.usdc < SANDBOX_SEED_RAW) {
          if (!opts.autoFund) {
            const message = `A sandbox market needs ${SANDBOX_SEED_USDC} mUSDC to seed the pool and ${MIN_SOL_FOR_CREATE} SOL for fees. Get free play dollars first.`;
            pushToast({ kind: "err", title: "Not enough play money to create a market", sub: message });
            return { ok: false, reason: "unfunded", message };
          }
          const funded = await autoFundNow();
          if ("error" in funded) return funded.error;
          bal = funded;
          if (bal.sol < MIN_SOL_FOR_CREATE || bal.usdc < SANDBOX_SEED_RAW) {
            const message = "The faucet ran, but the wallet still holds too little to seed a pool. Wait a moment and try again.";
            pushToast({ kind: "err", title: "Still not enough play money", sub: message });
            return { ok: false, reason: "unfunded", message };
          }
        }

        // Never invent a price: the strike must come from a live Jupiter read.
        const s = await fetchSpot();
        if (s === null) {
          const message = "No market was created. The live SOL price from Jupiter didn't load; check your connection and try again in a few seconds.";
          pushToast({ kind: "err", title: "Couldn't read the live SOL price", sub: message });
          return { ok: false, reason: "failed", message };
        }
        spotRef.current = s;
        setSpot(s);

        emitFx({ type: "tx:pending", key: "create-sandbox", kind: "create" });
        const strike = Math.round(s * 4) / 4;
        const endTs = Math.floor(Date.now() / 1000) + SANDBOX_DURATION_SECS;
        const fair = fairYes(s, strike, SANDBOX_DURATION_SECS, SANDBOX_SIGMA);
        const initialPriceBps = Math.min(9800, Math.max(200, Math.round(fair * 10_000)));
        const name = `SOL > $${strike.toFixed(2)} at ${hhmm(endTs)}?`;
        const res = await client.send.createMarket({
          name,
          durationSecs: SANDBOX_DURATION_SECS,
          initialPriceBps,
          depositUsdc: SANDBOX_SEED_USDC,
        });
        const rec: MarketRecord = {
          marketId: Number(res.marketId),
          marketPda: String(res.marketPda),
          name,
          strike,
          spotAtCreate: s,
          priceSource: "jupiter-price-v3",
          endTs,
          sigmaAnnual: SANDBOX_SIGMA,
          initialPriceBps,
          seedUsdc: SANDBOX_SEED_USDC,
          createSig: res.signature,
          userCreated: true,
        };
        writeUserMarkets([...userMarketsRef.current, rec]);
        recordUserTx({
          ts: new Date().toISOString(),
          type: "create",
          marketPda: rec.marketPda,
          detail: `${name} · seed ${SANDBOX_SEED_USDC} mUSDC`,
          sig: res.signature,
        });
        pushToast({ kind: "ok", title: "15-minute sandbox market created", sub: `${name} Seeded with ${SANDBOX_SEED_USDC} mUSDC of play money.`, sig: res.signature });
        await refresh();
        return { ok: true, sig: res.signature };
      } catch (e: unknown) {
        const msg = errText(e);
        emitFx({ type: "tx:failed", key: "create-sandbox" });
        pushToast({ kind: "err", title: "Market creation failed", sub: msg });
        return { ok: false, reason: "failed", message: msg };
      } finally {
        end("create-sandbox");
      }
    },
    [autoFundNow, begin, end, pushToast, recordUserTx, refresh, writeUserMarkets],
  );

  // ---- trade (all four directions) ----
  const executeTrade = useCallback(
    async ({ marketPda, direction, amountRaw, autoFund = false }: TradeParams): Promise<ActionResult> => {
      const key: ActionKey = `trade:${marketPda}`;
      const amount = Math.floor(Number(amountRaw));
      const isBuy = isBuyDir(direction);
      const fail = (reason: "validation" | "unfunded", title: string, message: string): ActionResult => {
        pushToast({ kind: "err", title, sub: message });
        return { ok: false, reason, message };
      };
      const pda = parsePublicKey(marketPda);
      if (!pda) return fail("validation", "Unknown market", "That market address isn't valid.");
      if (!Number.isFinite(amount) || amount <= 0) return fail("validation", "Enter an amount", "Amount must be greater than zero.");
      if (isBuy && amount < MIN_TRADE_RAW) return fail("validation", "Amount too small", "The minimum bet is $1.00 of play money.");
      if (!begin(key)) return { ok: false, reason: "busy", message: "A trade on this market is already running." };

      let autoFunded = false;
      try {
        let bal = balancesRef.current;
        if (isBuy) {
          // Unfunded (no SOL for fees or under $1) is the ONLY case the faucet can fix.
          if (!isFundedBalance(bal)) {
            if (!autoFund) {
              return fail("unfunded", "Get free play dollars first", "Your wallet is empty. Tap “Get $1,000 Free” to receive devnet test money, then place the bet.");
            }
            const funded = await autoFundNow();
            if ("error" in funded) return funded.error;
            bal = funded;
            autoFunded = true;
            if (!isFundedBalance(bal)) {
              return fail("unfunded", "Still waiting for play dollars", "The faucet ran but the balance hasn't arrived yet. Try again in a few seconds.");
            }
          }
          // Funded but asking for more than the wallet holds: say so, never reroute to the faucet.
          if (amount > bal.usdc) {
            return fail("validation", "Amount exceeds your balance", `You have $${fmtUsdc(bal.usdc)} mUSDC. Lower the amount to at most that.`);
          }
        } else {
          const held = bal.tok[`${marketPda}:${sideOf(direction)}`] ?? 0;
          if (held <= 0) return fail("validation", `No ${sideOf(direction).toUpperCase()} shares to sell`, "You don't hold any shares on this side of this market.");
          if (amount > held) return fail("validation", "Amount exceeds your shares", `You hold ${fmtShares(held)} ${sideOf(direction).toUpperCase()} shares. Lower the amount to at most that.`);
          if (bal.sol < MIN_SOL_FOR_TX) {
            return fail("unfunded", "Not enough SOL for fees", `Selling needs about ${MIN_SOL_FOR_TX} SOL for network fees. Use Refill in the wallet menu.`);
          }
        }

        const fresh = await fetchSingleMarket(pda);
        if (!fresh) return fail("validation", "Market not found", "This market account couldn't be read on devnet.");
        if (!fresh.collateralMint.equals(USDC)) {
          return fail("validation", "Market uses a different test token", "This market isn't collateralised in Hydra mUSDC, so it can't be traded here.");
        }
        const raw = toRaw(fresh);
        const before = marketState(raw);
        if (before.resolved) return fail("validation", "Market already settled", "Trading is closed on a resolved market.");
        if (before.expired) return fail("validation", "Market has expired", "Trading closed at expiry; it can be resolved now.");
        let q: Quote;
        try {
          q = quote(raw, direction, amount);
        } catch (e: unknown) {
          return fail("validation", "Couldn't price this trade", errText(e));
        }
        const min = minOut(q, SLIPPAGE_BPS);

        emitFx({ type: "tx:pending", key, kind: fxKind(direction) });
        const sig = await client.send.swap(pda, direction, amount, min);

        const loaded =
          marketsRef.current.find((m) => m.key === marketPda) ?? externalMarketsRef.current.find((m) => m.key === marketPda);
        const name = loaded ? marketName(loaded) : marketPda;
        const label = dirLabel(direction);
        const detail = isBuy
          ? `${label} · $${fmtUsdc(amount)} → ~${fmtShares(q.out)} shares`
          : `${label} · ${fmtShares(amount)} shares → ~$${fmtUsdc(q.out)} mUSDC`;
        recordUserTx({ ts: new Date().toISOString(), type: "swap", marketPda, direction, amountIn: amount, expectedOut: q.out, detail, sig });
        if (mountedRef.current) {
          setLastReceipt({
            sig,
            ts: new Date().toISOString(),
            marketPda,
            marketName: name,
            direction,
            side: sideOf(direction),
            isBuy,
            amountIn: amount,
            expectedOut: q.out,
            minOut: min,
            fee: q.fee,
            priceBefore: before.price,
            priceAfter: q.priceAfter,
            autoFunded,
          });
        }
        emitFx({ type: "trade:confirmed", marketPda, dir: direction, amountRaw: amount, priceAfter: q.priceAfter });
        pushToast({ kind: "ok", title: `${label} on Solana devnet`, sub: detail, sig });
        await refresh();
        return { ok: true, sig };
      } catch (e: unknown) {
        const msg = errText(e);
        emitFx({ type: "tx:failed", key });
        pushToast({ kind: "err", title: "Trade failed", sub: msg });
        return { ok: false, reason: "failed", message: msg };
      } finally {
        end(key);
      }
    },
    [autoFundNow, begin, end, pushToast, recordUserTx, refresh],
  );

  // ---- resolve own sandbox market (authority-resolved from Jupiter spot) ----
  const resolveSandbox = useCallback(
    async (marketPda: string): Promise<ActionResult> => {
      const key: ActionKey = `resolve:${marketPda}`;
      const m = marketsRef.current.find((x) => x.key === marketPda);
      const fail = (title: string, message: string): ActionResult => {
        pushToast({ kind: "err", title, sub: message });
        return { ok: false, reason: "validation", message };
      };
      if (!m) return fail("Market not loaded", "Refresh and try again.");
      if (!m.acct.authority.equals(burner.publicKey)) return fail("Not your market", "Only the wallet that created a sandbox market can resolve it.");
      if (m.acct.resolved) return fail("Already resolved", "This market has already settled.");
      if (m.acct.endTs.toNumber() > Math.floor(Date.now() / 1000)) return fail("Not expired yet", "A market can be resolved only after it expires.");
      const strike = marketStrike(m);
      if (strike === null) return fail("Strike unknown", "This market's strike price couldn't be read, so it can't be resolved here.");
      if (!begin(key)) return { ok: false, reason: "busy", message: "Already resolving this market." };
      try {
        const s = await fetchSpot();
        if (s === null) return fail("Couldn't read the live SOL price", "Resolution uses the live Jupiter price; it didn't load. Try again in a few seconds.");
        spotRef.current = s;
        setSpot(s);
        const side: "yes" | "no" = s > strike ? "yes" : "no";
        emitFx({ type: "tx:pending", key, kind: "resolve" });
        const sig = await client.send.resolveMarket(m.pda, side);
        const resolved = { side, spot: s, source: "jupiter-price-v3", at: new Date().toISOString(), sig };
        const recs = userMarketsRef.current;
        if (recs.some((r) => r.marketPda === marketPda)) {
          writeUserMarkets(recs.map((r) => (r.marketPda === marketPda ? { ...r, resolved } : r)));
        }
        recordUserTx({
          ts: new Date().toISOString(),
          type: "resolve",
          marketPda,
          detail: `Resolved ${side.toUpperCase()} at SOL $${s.toFixed(2)} vs strike $${strike.toFixed(2)}`,
          sig,
        });
        emitFx({ type: "market:resolved", marketPda, winner: side });
        pushToast({ kind: "ok", title: `Sandbox resolved ${side.toUpperCase()}`, sub: `Jupiter SOL $${s.toFixed(2)} vs strike $${strike.toFixed(2)}`, sig });
        await refresh();
        return { ok: true, sig };
      } catch (e: unknown) {
        const msg = errText(e);
        emitFx({ type: "tx:failed", key });
        pushToast({ kind: "err", title: "Resolve failed", sub: msg });
        return { ok: false, reason: "failed", message: msg };
      } finally {
        end(key);
      }
    },
    [begin, end, pushToast, recordUserTx, refresh, writeUserMarkets],
  );

  // ---- claims ----
  const claim = useCallback(
    async (marketPda: string, kind: "winnings" | "lp"): Promise<ActionResult> => {
      const key: ActionKey = kind === "winnings" ? `claim:${marketPda}` : `claim-lp:${marketPda}`;
      const pda = parsePublicKey(marketPda);
      if (!pda) {
        pushToast({ kind: "err", title: "Unknown market", sub: "That market address isn't valid." });
        return { ok: false, reason: "validation", message: "Invalid market address." };
      }
      if (!begin(key)) return { ok: false, reason: "busy", message: "Claim already running." };
      try {
        emitFx({ type: "tx:pending", key, kind: "claim" });
        const sig = kind === "winnings" ? await client.send.claimWinnings(pda) : await client.send.claimLpResiduals(pda);
        const m = marketsRef.current.find((x) => x.key === marketPda);
        const winner = m?.acct.winningSide === 1 ? "yes" : m?.acct.winningSide === 2 ? "no" : null;
        recordUserTx({
          ts: new Date().toISOString(),
          type: kind === "winnings" ? "claim" : "claim-lp-residuals",
          marketPda,
          detail: kind === "winnings" ? "Claimed winning shares → mUSDC" : "Withdrew remaining pool liquidity",
          sig,
        });
        if (kind === "lp") {
          setClaimedLpPdas((prev) => {
            if (prev.includes(marketPda)) return prev;
            const next = [...prev, marketPda];
            saveJson(CLAIMED_LP_KEY, next);
            return next;
          });
        }
        emitFx({ type: "market:claimed", marketPda, winner });
        pushToast({ kind: "ok", title: kind === "winnings" ? "Winnings claimed" : "Pool liquidity withdrawn", sig });
        await refresh();
        return { ok: true, sig };
      } catch (e: unknown) {
        const msg = errText(e);
        emitFx({ type: "tx:failed", key });
        pushToast({ kind: "err", title: "Claim failed", sub: msg });
        return { ok: false, reason: "failed", message: msg };
      } finally {
        end(key);
      }
    },
    [begin, end, pushToast, recordUserTx, refresh],
  );

  const claimWinnings = useCallback((pda: string) => claim(pda, "winnings"), [claim]);
  const claimLpResiduals = useCallback((pda: string) => claim(pda, "lp"), [claim]);

  // ---- burner reset ----
  const resetBurner = useCallback(async (): Promise<ActionResult> => {
    if (busyRef.current.size > 0) {
      const message = "Wait for the running transaction to finish before replacing the wallet.";
      pushToast({ kind: "err", title: "Wallet is busy", sub: message });
      return { ok: false, reason: "busy", message };
    }
    const pk = resetBurnerKeypair();
    seqRef.current++; // discard any in-flight poll for the old wallet
    userMarketsRef.current = [];
    balancesRef.current = EMPTY_BAL;
    setUserMarkets([]);
    setUserTxs([]);
    setClaimedLpPdas([]);
    setLastReceipt(null);
    setBalances(EMPTY_BAL);
    setBalancesLoaded(false);
    setBurnerAddress(pk.toBase58());
    pushToast({ kind: "info", title: "New burner wallet created", sub: "The old devnet wallet was discarded from this browser." });
    await refresh();
    return { ok: true, sig: "" };
  }, [pushToast, refresh]);

  const dismissReceipt = useCallback(() => setLastReceipt(null), []);

  // ---- derived ----
  const stats = useMemo<PmAmmStats>(() => {
    const actions = agentLog.actions;
    const settled = new Set<string>();
    for (const r of agentLog.markets) if (r.resolved) settled.add(r.marketPda);
    for (const m of markets) if (m.origin === "agent" && m.acct.resolved) settled.add(m.key);
    let safetyBlocks = 0;
    for (const a of actions) if (a.type === "skip" && typeof a.cage === "string" && a.cage) safetyBlocks++;
    return {
      verifiedBotTxs: countSignedActions(actions),
      settledMarkets: settled.size,
      safetyBlocks,
      agentVolumeRaw: calcAgentUsdcVolume(actions),
    };
  }, [agentLog, markets]);

  const isFunded = isFundedBalance(balances);
  const claimedLpSet = useMemo(() => new Set(claimedLpPdas), [claimedLpPdas]);

  return {
    // data
    agentLog,
    markets,
    externalMarkets,
    showExternal,
    setShowExternal,
    spot,
    balances,
    balancesLoaded,
    isFunded,
    burnerAddress,
    userMarkets,
    userTxs,
    claimedLpPdas,
    claimedLpSet,
    stats,
    linkedMarketPda,
    linkedMarketMissing,
    // sync
    initialLoading,
    syncStatus,
    syncError,
    lastSyncedAt,
    refresh,
    // actions
    busy,
    requestFunds,
    launchSandboxMarket,
    executeTrade,
    resolveSandbox,
    claimWinnings,
    claimLpResiduals,
    resetBurner,
    // feedback
    toasts,
    pushToast,
    dismissToast,
    lastReceipt,
    dismissReceipt,
  };
}

export type PmAmmState = ReturnType<typeof usePmAmm>;
