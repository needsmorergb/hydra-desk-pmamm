/**
 * Solana devnet plumbing for the pm-AMM page: the browser burner keypair,
 * connection, pm-AMM clients and the plain async reads the state hook uses.
 * Every read RETURNS its result (no module-level mutable state besides the
 * burner/client pair), so callers never branch on stale values after `await`.
 */
import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, decodeName, mapAnchorError, type MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import bs58 from "bs58";
import type { RawMarket } from "../../../shared/pmamm";
import type { AgentLog, Balances, LoadedMarket, MarketOrigin, MarketRecord } from "./types";

// ---- constants (unchanged from the original page) ----

export const RPC = import.meta.env.VITE_RPC_URL || "https://api.devnet.solana.com";
export const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/** Hydra Devnet mUSDC (6 decimals). Only pm-AMM markets collateralised in this mint are shown. */
export const USDC = new PublicKey("EEBWme4Taava4AMnn3npvv2DzF2rkE8taVmvW9eva8G3");
/** Hydra's self-hosted devnet faucet: 1,000 mUSDC plus a small SOL gas drip per request. */
export const FAUCET: string = import.meta.env.VITE_FAUCET_URL || "https://backend.hydraswarm.si/api/public/pm-race/faucet";
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const JUP_PRICE_URL = `https://lite-api.jup.ag/price/v3?ids=${SOL_MINT}`;
export const BURNER_KEY = "hydra-desk-pmamm-burner";
export const USER_TXS_KEY = "hydra-desk-pmamm-user-txs";
export const USER_MARKETS_KEY = "hydra-desk-pmamm-user-markets";
export const CLAIMED_LP_KEY = "hydra-desk-pmamm-claimed-lp";
export const POLL_MS = 20_000;
export const SLIPPAGE_BPS = 100;
/** Market account size used by the program-wide scan. */
export const MARKET_ACCOUNT_SIZE = 443;
export const GITHUB_URL = "https://github.com/needsmorergb/hydra-desk-pmamm";
export const HYDRA_SITE_URL = "https://hydraswarm.si/";
export const DESK_URL = "https://hydraswarm.si/desk";
export const GENESIS_URL = "https://hydraswarm.si/genesis";
/** The live HYDRA desk demo; `/desk?play=overview` starts it directly. */
export const DEMO_PLAY_URL = "https://hydraswarm.si/desk?play=overview";
export const PRIVACY_URL = "https://hydraswarm.si/privacy";
export const TERMS_URL = "https://hydraswarm.si/terms";
export const X_HANDLE = "@HYDRA_si";
export const X_URL = "https://x.com/HYDRA_si";
/** Public share link for the race view. */
export const RACE_SHARE_URL = "https://hydraswarm.si/pmamm/#race";
export const ARENA_SHARE_URL = "https://hydraswarm.si/pmamm";

export const connection = new Connection(RPC, "confirmed");
export const readClient = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC);

// ---- localStorage helpers (never throw) ----

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the page still works for this session */
  }
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

// ---- burner wallet (devnet only; browser localStorage) ----

function storeKeypair(kp: Keypair): void {
  try {
    localStorage.setItem(BURNER_KEY, bs58.encode(kp.secretKey));
  } catch {
    /* in-memory burner for this session only */
  }
}

function loadBurner(): Keypair {
  try {
    const saved = localStorage.getItem(BURNER_KEY);
    if (saved) return Keypair.fromSecretKey(bs58.decode(saved));
  } catch {
    /* replace a corrupted or unreadable key */
  }
  const kp = Keypair.generate();
  storeKeypair(kp);
  return kp;
}

function makeClient(kp: Keypair): PmAmmClient {
  const signer = {
    publicKey: kp.publicKey,
    payer: kp,
    async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
      if (tx instanceof VersionedTransaction) tx.sign([kp]);
      else tx.partialSign(kp);
      return tx;
    },
    async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
      return Promise.all(txs.map((t) => signer.signTransaction(t)));
    },
  };
  return PmAmmClient.fromProvider(new AnchorProvider(connection, signer, { commitment: "confirmed" }), PROGRAM_ID, USDC);
}

/** Live ESM bindings: `resetBurner()` swaps both, importers see the new values. */
export let burner: Keypair = loadBurner();
export let client: PmAmmClient = makeClient(burner);

/**
 * Discard the current burner and start a fresh one. The old key is gone for
 * good (devnet play money only), so the records tied to it on this device are
 * cleared too: its tx history, sandbox markets and claimed-LP marks.
 */
export function resetBurner(): PublicKey {
  burner = Keypair.generate();
  storeKeypair(burner);
  client = makeClient(burner);
  removeKey(USER_TXS_KEY);
  removeKey(USER_MARKETS_KEY);
  removeKey(CLAIMED_LP_KEY);
  return burner.publicKey;
}

// ---- conversions & errors ----

export const toRaw = (m: MarketAccount): RawMarket => ({
  lZero: i80f48ToNumber(m.lZero),
  reserveYes: i80f48ToNumber(m.reserveYes),
  reserveNo: i80f48ToNumber(m.reserveNo),
  endTs: m.endTs.toNumber(),
  lastAccrualTs: m.lastAccrualTs.toNumber(),
  resolved: m.resolved,
  winningSide: m.winningSide,
});

export function errText(e: unknown): string {
  try {
    const mapped = mapAnchorError(e) as { msg?: string; name?: string } | null;
    if (mapped) return mapped.msg || mapped.name || String(mapped);
  } catch {
    /* fall through */
  }
  return e instanceof Error ? e.message : String(e);
}

export function parsePublicKey(s: string | null | undefined): PublicKey | null {
  if (!s) return null;
  try {
    return new PublicKey(s.trim());
  } catch {
    return null;
  }
}

/** Display name: the snapshot/local record, else the on-chain name bytes. */
export function marketName(m: LoadedMarket): string {
  if (m.rec?.name) return m.rec.name;
  try {
    return decodeName(m.acct.name) || shortKey(m.key);
  } catch {
    return shortKey(m.key);
  }
}

/** Strike in USD: the record's strike, else parsed from a "SOL > $X" name. null if unknown. */
export function marketStrike(m: LoadedMarket): number | null {
  if (m.rec && Number.isFinite(m.rec.strike)) return m.rec.strike;
  const hit = /\$\s*([0-9]+(?:\.[0-9]+)?)/.exec(marketName(m));
  const n = hit ? Number(hit[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

const shortKey = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

// ---- reads ----

/** Agent snapshot shipped with the page. Returns null when it can't be read. */
export async function fetchAgentLog(): Promise<AgentLog | null> {
  try {
    const r = await fetch(`./agent-log.json?t=${Date.now()}`);
    if (!r.ok) return null;
    const j = (await r.json()) as Partial<AgentLog>;
    return {
      agent: String(j.agent ?? ""),
      exportedAt: String(j.exportedAt ?? ""),
      markets: Array.isArray(j.markets) ? j.markets : [],
      actions: Array.isArray(j.actions) ? j.actions : [],
    };
  } catch {
    return null;
  }
}

/** Live SOL/USD from Jupiter Price v3. Returns null on any failure (never a default). */
export async function fetchSpot(): Promise<number | null> {
  try {
    const r = await fetch(JUP_PRICE_URL);
    if (!r.ok) return null;
    const j = (await r.json()) as Record<string, { usdPrice?: unknown } | undefined>;
    const p = Number(j?.[SOL_MINT]?.usdPrice);
    return Number.isFinite(p) && p > 0 ? p : null;
  } catch {
    return null;
  }
}

export interface MarketsResult {
  markets: LoadedMarket[];
  external: LoadedMarket[];
}

/**
 * Load every market the page cares about: agent snapshot markets, this
 * burner's sandbox markets, anything on-chain owned by the agent or burner,
 * plus `extraPdas` (e.g. a `?market=` deep link). Up to 6 other live pools
 * come back in `external`.
 */
export async function fetchMarketsAndExternal(opts: {
  agentLog: AgentLog;
  userMarkets: MarketRecord[];
  owner: PublicKey;
  extraPdas?: PublicKey[];
}): Promise<MarketsResult> {
  const { agentLog, userMarkets, owner, extraPdas = [] } = opts;
  const known = new Map<string, { rec?: MarketRecord; origin?: MarketOrigin }>();
  for (const r of agentLog.markets) known.set(r.marketPda, { rec: r, origin: "agent" });
  for (const r of userMarkets) known.set(r.marketPda, { rec: r, origin: "sandbox" });
  for (const pk of extraPdas) {
    const k = pk.toBase58();
    if (!known.has(k)) known.set(k, {});
  }

  const ownerB58 = owner.toBase58();
  const external: LoadedMarket[] = [];
  const now = Math.floor(Date.now() / 1000);
  try {
    const all = await readClient.fetchAllMarkets(MARKET_ACCOUNT_SIZE);
    for (const { publicKey, account } of all) {
      // Markets on any other collateral mint can't be traded with Hydra mUSDC: skip them.
      if (!account.collateralMint.equals(USDC)) continue;
      const k = publicKey.toBase58();
      const auth = account.authority.toBase58();
      if (auth === ownerB58) {
        if (!known.has(k)) known.set(k, { origin: "sandbox" });
      } else if (agentLog.agent && auth === agentLog.agent) {
        if (!known.has(k)) known.set(k, { origin: "agent" });
      } else if (!known.has(k) && !account.resolved && account.endTs.toNumber() > now) {
        external.push({ pda: publicKey, key: k, acct: account as MarketAccount, origin: "external" });
      }
    }
  } catch {
    /* public devnet RPC may rate-limit the program scan; known markets still load */
  }

  const keys = [...known.keys()];
  const markets: LoadedMarket[] = [];
  if (keys.length > 0) {
    const pks = keys.map((k) => new PublicKey(k));
    const accts = await readClient.program.account.market.fetchMultiple(pks);
    pks.forEach((pda, i) => {
      const acct = accts[i] as MarketAccount | null;
      if (!acct || !acct.collateralMint.equals(USDC)) return;
      const info = known.get(keys[i])!;
      const auth = acct.authority.toBase58();
      const origin: MarketOrigin =
        info.origin ?? (auth === ownerB58 ? "sandbox" : agentLog.agent && auth === agentLog.agent ? "agent" : "external");
      markets.push({ pda, key: keys[i], acct, rec: info.rec, origin });
    });
  }

  markets.sort((a, b) => b.acct.endTs.toNumber() - a.acct.endTs.toNumber());
  external.sort((a, b) => i80f48ToNumber(b.acct.lZero) - i80f48ToNumber(a.acct.lZero));
  return { markets, external: external.slice(0, 6) };
}

/** One market account by PDA, or null if it doesn't exist / can't be read. */
export async function fetchSingleMarket(pda: PublicKey): Promise<MarketAccount | null> {
  try {
    return (await readClient.fetchMarket(pda)) as MarketAccount | null;
  } catch {
    return null;
  }
}

/** Burner SOL + mUSDC + YES/NO token balances for the given markets. */
export async function fetchBalances(owner: PublicKey, markets: LoadedMarket[]): Promise<Balances> {
  const atas: PublicKey[] = [getAssociatedTokenAddressSync(USDC, owner)];
  for (const m of markets) {
    atas.push(getAssociatedTokenAddressSync(m.acct.yesMint, owner));
    atas.push(getAssociatedTokenAddressSync(m.acct.noMint, owner));
  }
  const [lamports, infos] = await Promise.all([connection.getBalance(owner), connection.getMultipleAccountsInfo(atas)]);
  const u64 = (info: (typeof infos)[number]) => (info && info.data.length >= 72 ? Number(info.data.readBigUInt64LE(64)) : 0);
  const tok: Record<string, number> = {};
  markets.forEach((m, i) => {
    tok[`${m.key}:yes`] = u64(infos[1 + i * 2]);
    tok[`${m.key}:no`] = u64(infos[2 + i * 2]);
  });
  return { sol: lamports / 1e9, usdc: u64(infos[0]), tok };
}

export class FaucetError extends Error {
  retryAfterSecs: number | null;
  constructor(message: string, retryAfterSecs: number | null) {
    super(message);
    this.name = "FaucetError";
    this.retryAfterSecs = retryAfterSecs;
  }
}

export interface FaucetResult {
  signature: string;
  /** mUSDC sent, in whole dollars. */
  usdcAmount: number;
  /** SOL gas drip sent (0 when the wallet already had enough). */
  solAmount: number;
}

/** Ask Hydra's devnet faucet for 1,000 mUSDC + a small SOL gas drip (confirmed server-side). */
export async function requestFaucet(wallet: PublicKey): Promise<FaucetResult> {
  let r: Response;
  try {
    r = await fetch(FAUCET, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: wallet.toBase58() }),
    });
  } catch {
    throw new FaucetError("Faucet unavailable. Check your connection and try again.", null);
  }
  const body = (await r.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    message?: string;
    signature?: string;
    usdcAmount?: number;
    solAmount?: number;
    retryAfterSecs?: number;
    retryAfterSeconds?: number;
  };
  if (!r.ok || body.ok === false) {
    // Retry-After may not be CORS-exposed on a cross-origin call, so the JSON body is the fallback.
    const headerRetry = Number(r.headers.get("retry-after"));
    const retry =
      Number.isFinite(headerRetry) && headerRetry > 0 ? headerRetry : Number(body.retryAfterSecs ?? body.retryAfterSeconds);
    const retrySecs = Number.isFinite(retry) && retry > 0 ? retry : null;
    const waitNote = retrySecs ? ` Try again in about ${Math.max(1, Math.ceil(retrySecs / 60))} min.` : "";
    const base = (body.message || body.error || "Faucet unavailable").replace(/[.\s]+$/, "");
    throw new FaucetError(`${base}.${waitNote}`, retrySecs);
  }
  // The Hydra faucet confirms the tx on devnet before it answers 200, so there is no
  // client-side confirmTransaction (its WebSocket subscription can hang on public devnet
  // RPC). runFaucet polls balances until the browser's RPC node catches up.
  const signature = String(body.signature || "");
  const usdcAmount = Number(body.usdcAmount);
  const solAmount = Number(body.solAmount);
  return {
    signature,
    usdcAmount: Number.isFinite(usdcAmount) && usdcAmount > 0 ? usdcAmount : 1000,
    solAmount: Number.isFinite(solAmount) && solAmount >= 0 ? solAmount : 0,
  };
}
