import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, MarketAccount, decodeName, mapAnchorError } from "@pm-amm/sdk";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import bs58 from "bs58";
import { RawMarket, marketState, quote, minOut, fairYes, Direction } from "../../shared/pmamm";
import { emitFx, type RectSnapshot } from "./fx/events";

const RPC = import.meta.env.VITE_RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const BURNER_KEY = "hydra-desk-pmamm-burner";
const USER_TXS_KEY = "hydra-desk-pmamm-user-txs";
const USER_MARKETS_KEY = "hydra-desk-pmamm-user-markets";
const POLL_MS = 20_000;
const SLIPPAGE_BPS = 100;

const conn = new Connection(RPC, "confirmed");
const readClient = PmAmmClient.readOnly(conn, PROGRAM_ID, USDC);

// ---- burner wallet (devnet only; browser localStorage) ----

function loadBurner(): Keypair {
  const saved = localStorage.getItem(BURNER_KEY);
  if (saved) {
    try {
      return Keypair.fromSecretKey(bs58.decode(saved));
    } catch {
      /* replace corrupted key */
    }
  }
  const kp = Keypair.generate();
  localStorage.setItem(BURNER_KEY, bs58.encode(kp.secretKey));
  return kp;
}

const burner = loadBurner();
const signer = {
  publicKey: burner.publicKey,
  payer: burner,
  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    if (tx instanceof VersionedTransaction) tx.sign([burner]);
    else tx.partialSign(burner);
    return tx;
  },
  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
    return Promise.all(txs.map((t) => this.signTransaction(t)));
  },
};
const client = PmAmmClient.fromProvider(new AnchorProvider(conn, signer, { commitment: "confirmed" }), PROGRAM_ID, USDC);

// ---- data types & state ----

interface MarketRecord {
  marketId: number;
  marketPda: string;
  name: string;
  strike: number;
  spotAtCreate?: number;
  priceSource: string;
  endTs: number;
  sigmaAnnual: number;
  initialPriceBps?: number;
  seedUsdc?: number;
  createSig: string;
  userCreated?: boolean;
  resolved?: { side: string; spot: number; source: string; at: string; sig: string };
}

interface AgentLog {
  agent: string;
  exportedAt: string;
  markets: MarketRecord[];
  actions: Record<string, unknown>[];
}

interface UserTxRecord {
  ts: string;
  type: "faucet" | "swap" | "claim" | "create" | "resolve" | "claim-lp-residuals";
  marketPda?: string;
  direction?: Direction;
  amountIn?: number;
  expectedOut?: number;
  detail?: string;
  sig: string;
}

interface LoadedMarket {
  pda: PublicKey;
  acct: MarketAccount;
  rec?: MarketRecord;
  origin: "agent" | "sandbox" | "external";
}

interface TicketState {
  dir: "usdcToYes" | "usdcToNo";
  amountUsdc: number;
  chartTab: "fair" | "decay";
  busy: boolean;
  hoverSpot: number | null;
}

type LogFilter = "all" | "trades" | "cage" | "lifecycle";

let agentLog: AgentLog = { agent: "", exportedAt: "", markets: [], actions: [] };
let userMarkets: MarketRecord[] = loadJson<MarketRecord[]>(USER_MARKETS_KEY, []);
let userTxs: UserTxRecord[] = loadJson<UserTxRecord[]>(USER_TXS_KEY, []);
let markets: LoadedMarket[] = [];
let externalMarkets: LoadedMarket[] = [];
let spot: number | null = null;
let bal = { sol: 0, usdc: 0, tok: new Map<string, number>() };
let faucetBusy = false;
let createBusy = false;
let onboardingDismissed = false;
let showExternal = false;
const msgs = new Map<string, string>();
const ticketState = new Map<string, TicketState>();
const logState = {
  filter: "all" as LogFilter,
  marketPda: "",
  collapseSkips: true,
  includeUserTxs: true,
  expandedGroups: new Set<string>(),
};

// ---- utilities ----

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveUserTxs() {
  try { localStorage.setItem(USER_TXS_KEY, JSON.stringify(userTxs.slice(-60))); } catch { /* ignore */ }
}

function saveUserMarkets() {
  try { localStorage.setItem(USER_MARKETS_KEY, JSON.stringify(userMarkets.slice(-20))); } catch { /* ignore */ }
}

function recordUserTx(tx: UserTxRecord) {
  userTxs.push(tx);
  saveUserTxs();
}

const toRaw = (m: MarketAccount): RawMarket => ({
  lZero: i80f48ToNumber(m.lZero),
  reserveYes: i80f48ToNumber(m.reserveYes),
  reserveNo: i80f48ToNumber(m.reserveNo),
  endTs: m.endTs.toNumber(),
  lastAccrualTs: m.lastAccrualTs.toNumber(),
  resolved: m.resolved,
  winningSide: m.winningSide,
});

const esc = (s: string) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const txUrl = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const acctUrl = (addr: string) => `https://solscan.io/account/${addr}?cluster=devnet`;
const txPill = (sig: string, label?: string) =>
  `<a class="tx-pill" href="${txUrl(sig)}" target="_blank" rel="noopener noreferrer" title="${esc(sig)}">${esc(label || sig.slice(0, 8) + "…")}</a>`;
const acctPill = (addr: string) =>
  `<a class="tx-pill" href="${acctUrl(addr)}" target="_blank" rel="noopener noreferrer" title="${esc(addr)}">${esc(addr.slice(0, 6) + "…" + addr.slice(-4))}</a>`;
const fmt = (raw: number, dp = 2) => (raw / 1e6).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const fmtLeft = (secs: number) => {
  if (secs <= 0) return "0s";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
};
const hhmm = (unixSec: number) => new Date(unixSec * 1000).toISOString().slice(11, 16) + "Z";

function rectOf(el: Element | null): RectSnapshot | undefined {
  if (!el) return undefined;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function getTicket(key: string, defaultDir: "usdcToYes" | "usdcToNo" = "usdcToYes"): TicketState {
  let st = ticketState.get(key);
  if (!st) {
    st = { dir: defaultDir, amountUsdc: 5, chartTab: "fair", busy: false, hoverSpot: null };
    ticketState.set(key, st);
  }
  return st;
}

function pushToast(opts: { title: string; sub?: string; sig?: string; kind?: "ok" | "err" }) {
  const host = document.getElementById("toasts");
  if (!host) return;
  const div = document.createElement("div");
  div.className = `toast ${opts.kind || "ok"}`;
  div.innerHTML =
    `<div class="toast-top"><span>${esc(opts.title)}</span><button class="toast-x" aria-label="Dismiss">×</button></div>` +
    (opts.sub ? `<div class="toast-sub">${esc(opts.sub)}</div>` : "") +
    (opts.sig ? `<div class="toast-acts">${txPill(opts.sig, "View on Solscan")} <button class="btn-ghost btn-sm" data-copy="${esc(opts.sig)}">Copy sig</button></div>` : "");
  const remove = () => div.remove();
  div.querySelector(".toast-x")?.addEventListener("click", remove);
  div.querySelector<HTMLButtonElement>("[data-copy]")?.addEventListener("click", (e) => {
    const sig = (e.currentTarget as HTMLButtonElement).dataset.copy || "";
    navigator.clipboard?.writeText(sig).catch(() => {});
    (e.currentTarget as HTMLButtonElement).textContent = "Copied";
  });
  host.appendChild(div);
  setTimeout(remove, opts.kind === "err" ? 10_000 : 16_000);
}

// ---- data loaders ----

async function loadAgentLog() {
  try {
    const r = await fetch(`./agent-log.json?t=${Date.now()}`);
    if (r.ok) agentLog = await r.json();
  } catch {
    /* page still works without snapshot */
  }
}

async function loadMarkets() {
  const pdas = new Map<string, { rec?: MarketRecord; origin: "agent" | "sandbox" }>();
  for (const r of agentLog.markets) pdas.set(r.marketPda, { rec: r, origin: "agent" });
  for (const r of userMarkets) pdas.set(r.marketPda, { rec: r, origin: "sandbox" });

  const extFound: LoadedMarket[] = [];
  const now = Math.floor(Date.now() / 1000);
  try {
    const all = await readClient.fetchAllMarkets(443);
    for (const { publicKey, account } of all) {
      const k = publicKey.toBase58();
      const auth = account.authority.toBase58();
      if (auth === burner.publicKey.toBase58()) {
        if (!pdas.has(k)) pdas.set(k, { origin: "sandbox" });
      } else if (agentLog.agent && auth === agentLog.agent) {
        if (!pdas.has(k)) pdas.set(k, { origin: "agent" });
      } else if (!account.resolved && account.endTs.toNumber() > now) {
        extFound.push({ pda: publicKey, acct: account as MarketAccount, origin: "external" });
      }
    }
  } catch {
    /* public devnet RPC may rate-limit program scan; snapshot & user markets still load */
  }

  externalMarkets = extFound.sort((a, b) => i80f48ToNumber(b.acct.lZero) - i80f48ToNumber(a.acct.lZero)).slice(0, 6);

  const keys = [...pdas.keys()].map((k) => new PublicKey(k));
  if (keys.length === 0) {
    markets = [];
    return;
  }
  const accts = await readClient.program.account.market.fetchMultiple(keys);
  const nextMarkets: LoadedMarket[] = [];
  keys.forEach((pda, i) => {
    const acct = accts[i] as MarketAccount | null;
    if (!acct) return;
    const info = pdas.get(pda.toBase58())!;
    nextMarkets.push({ pda, acct, rec: info.rec, origin: info.origin });
  });
  markets = nextMarkets.sort((a, b) => b.acct.endTs.toNumber() - a.acct.endTs.toNumber());
}

async function loadSpot() {
  try {
    const id = "So11111111111111111111111111111111111111112";
    const r = await fetch(`https://lite-api.jup.ag/price/v3?ids=${id}`);
    const j = await r.json();
    const p = Number(j?.[id]?.usdPrice);
    if (Number.isFinite(p) && p > 0) spot = p;
  } catch {
    /* keep last spot */
  }
}

async function loadBalances() {
  const allLoaded = [...markets, ...(showExternal ? externalMarkets : [])];
  const atas: PublicKey[] = [getAssociatedTokenAddressSync(USDC, burner.publicKey)];
  for (const m of allLoaded) {
    atas.push(getAssociatedTokenAddressSync(m.acct.yesMint, burner.publicKey));
    atas.push(getAssociatedTokenAddressSync(m.acct.noMint, burner.publicKey));
  }
  const [solLamports, infos] = await Promise.all([conn.getBalance(burner.publicKey), conn.getMultipleAccountsInfo(atas)]);
  const u64 = (info: (typeof infos)[number]) => (info && info.data.length >= 72 ? Number(info.data.readBigUInt64LE(64)) : 0);
  bal.sol = solLamports / 1e9;
  bal.usdc = u64(infos[0]);
  bal.tok.clear();
  allLoaded.forEach((m, i) => {
    bal.tok.set(`${m.pda.toBase58()}:yes`, u64(infos[1 + i * 2]));
    bal.tok.set(`${m.pda.toBase58()}:no`, u64(infos[2 + i * 2]));
  });
}

// ---- on-chain actions ----

async function fundBurner(originEl?: Element | null) {
  if (faucetBusy) return;
  faucetBusy = true;
  const originRect = rectOf(originEl ?? document.getElementById("fund"));
  emitFx({ type: "tx:pending", key: "faucet", kind: "faucet" });
  msgs.set("wallet", "Requesting devnet faucet (1,000 mUSDC + 0.2 SOL)…");
  renderWalletAndStepper();
  try {
    const r = await fetch(FAUCET, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: burner.publicKey.toBase58() }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      const retry = r.headers.get("retry-after");
      const waitNote = retry ? ` (cooldown: try again in ~${Math.ceil(Number(retry) / 60)}m)` : "";
      throw new Error((body.error || `HTTP ${r.status}`) + waitNote);
    }
    msgs.set("wallet", "Confirming faucet transaction on Solana devnet…");
    renderWalletAndStepper();
    if (body.signature) await conn.confirmTransaction(body.signature, "confirmed");
    await loadBalances();
    const sig = String(body.signature || "");
    if (sig) recordUserTx({ ts: new Date().toISOString(), type: "faucet", detail: "1,000 mUSDC + 0.2 SOL", sig });
    msgs.set("wallet", sig ? `Funded! ${txPill(sig)}` : "Funded!");
    emitFx({ type: "faucet:funded", usdcAmount: 1000, solAmount: 0.2, originRect });
    pushToast({ title: "Burner funded (devnet test money)", sub: "1,000.00 mUSDC + 0.20 SOL ready to trade", sig, kind: "ok" });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    msgs.set("wallet", `Faucet error: ${msg}`);
    emitFx({ type: "tx:failed", key: "faucet" });
    pushToast({ title: "Faucet request failed", sub: msg, kind: "err" });
  } finally {
    faucetBusy = false;
    renderAll();
  }
}

function errText(e: unknown): string {
  const mapped = mapAnchorError(e) as { msg?: string; name?: string } | null;
  if (mapped) return mapped.msg || mapped.name || String(mapped);
  return e instanceof Error ? e.message : String(e);
}

async function launchSandboxMarket(originEl?: Element | null) {
  if (createBusy) return;
  if (bal.sol < 0.01 || bal.usdc < 50_000_000) {
    await fundBurner(originEl);
    if (bal.usdc < 50_000_000) return;
  }
  createBusy = true;
  emitFx({ type: "tx:pending", key: "create-sandbox", kind: "create" });
  msgs.set("sandbox", "Fetching live SOL spot and initializing 15-min devnet pm-AMM pool (50 mUSDC)…");
  renderMarkets();
  try {
    if (!spot) await loadSpot();
    const s = spot || 60;
    const strike = Math.round(s * 4) / 4;
    const durationSecs = 900; // 15 min
    const endTs = Math.floor(Date.now() / 1000) + durationSecs;
    const fair = fairYes(s, strike, durationSecs, 0.7);
    const initialPriceBps = Math.min(9800, Math.max(200, Math.round(fair * 10_000)));
    const name = `SOL > $${strike.toFixed(2)} at ${hhmm(endTs)}?`;
    const res = await client.send.createMarket({ name, durationSecs, initialPriceBps, depositUsdc: 50 });
    const rec: MarketRecord = {
      marketId: res.marketId,
      marketPda: res.marketPda,
      name,
      strike,
      spotAtCreate: s,
      priceSource: "jupiter-price-v3",
      endTs,
      sigmaAnnual: 0.7,
      initialPriceBps,
      seedUsdc: 50,
      createSig: res.signature,
      userCreated: true,
    };
    userMarkets.push(rec);
    saveUserMarkets();
    recordUserTx({ ts: new Date().toISOString(), type: "create", marketPda: res.marketPda, detail: `${name} · seed 50 mUSDC`, sig: res.signature });
    msgs.delete("sandbox");
    pushToast({ title: "15m Sandbox Market created on devnet!", sub: `${name} (seeded 50 mUSDC)`, sig: res.signature, kind: "ok" });
    await refresh();
  } catch (e: unknown) {
    const msg = errText(e);
    msgs.set("sandbox", `Create failed: ${msg}`);
    emitFx({ type: "tx:failed", key: "create-sandbox" });
    pushToast({ title: "Market creation failed", sub: msg, kind: "err" });
  } finally {
    createBusy = false;
    renderAll();
  }
}

async function executeTrade(key: string, dir: Direction, amountRaw: number, originEl?: Element | null) {
  const st = getTicket(key);
  if (st.busy) return;
  const isBuy = dir === "usdcToYes" || dir === "usdcToNo";
  if (isBuy && (bal.sol < 0.002 || bal.usdc < amountRaw)) {
    await fundBurner(originEl);
    if (bal.usdc < amountRaw) return;
  }
  const btnKey = `${dir}:${key}`;
  const originRect = rectOf(originEl || null);
  st.busy = true;
  emitFx({ type: "tx:pending", key: btnKey, kind: dir === "usdcToYes" ? "buy-yes" : dir === "usdcToNo" ? "buy-no" : dir === "yesToUsdc" ? "sell-yes" : "sell-no" });
  msgs.set(key, "Quoting fresh on-chain pool state & signing…");
  renderMarkets();
  try {
    const pda = new PublicKey(key);
    const fresh = await client.fetchMarket(pda);
    if (!fresh) throw new Error("Market account not found");
    const q = quote(toRaw(fresh), dir, amountRaw);
    const sig = await client.send.swap(pda, dir, amountRaw, minOut(q, SLIPPAGE_BPS));
    const sideLabel = dir === "usdcToYes" ? "Bought YES" : dir === "usdcToNo" ? "Bought NO" : dir === "yesToUsdc" ? "Sold YES" : "Sold NO";
    const detail = isBuy
      ? `${sideLabel} · $${fmt(amountRaw)} → ~${fmt(q.out)} shares (pm YES ${(q.priceAfter * 100).toFixed(1)}%)`
      : `${sideLabel} · ${fmt(amountRaw)} shares → ~$${fmt(q.out)} mUSDC`;
    recordUserTx({ ts: new Date().toISOString(), type: "swap", marketPda: key, direction: dir, amountIn: amountRaw, expectedOut: q.out, detail, sig });
    msgs.set(key, `${detail} ${txPill(sig)}`);
    emitFx({ type: "trade:confirmed", marketPda: key, dir, amountRaw, priceAfter: q.priceAfter, originRect });
    pushToast({ title: `${sideLabel} on Solana devnet`, sub: detail, sig, kind: "ok" });
    await refresh();
  } catch (e: unknown) {
    const msg = errText(e);
    msgs.set(key, `Swap failed: ${msg}`);
    emitFx({ type: "tx:failed", key: btnKey });
    pushToast({ title: "Swap failed", sub: msg, kind: "err" });
  } finally {
    st.busy = false;
    renderAll();
  }
}

async function resolveSandbox(key: string, originEl?: Element | null) {
  const m = markets.find((x) => x.pda.toBase58() === key);
  if (!m || !m.rec) return;
  const btnKey = `resolve:${key}`;
  emitFx({ type: "tx:pending", key: btnKey, kind: "resolve" });
  msgs.set(key, "Reading live Jupiter SOL spot & resolving on-chain…");
  renderMarkets();
  try {
    await loadSpot();
    const s = spot;
    if (!s) throw new Error("Could not read live Jupiter SOL spot");
    const side: "yes" | "no" = s > m.rec.strike ? "yes" : "no";
    const sig = await client.send.resolveMarket(m.pda, side);
    m.rec.resolved = { side, spot: s, source: "jupiter-price-v3", at: new Date().toISOString(), sig };
    saveUserMarkets();
    recordUserTx({ ts: new Date().toISOString(), type: "resolve", marketPda: key, detail: `Resolved ${side.toUpperCase()} at SOL $${s.toFixed(2)} vs $${m.rec.strike.toFixed(2)}`, sig });
    emitFx({ type: "market:resolved", marketPda: key, winner: side });
    pushToast({ title: `Sandbox resolved ${side.toUpperCase()}`, sub: `SOL $${s.toFixed(2)} vs strike $${m.rec.strike.toFixed(2)}`, sig, kind: "ok" });
    await refresh();
  } catch (e: unknown) {
    const msg = errText(e);
    msgs.set(key, `Resolve failed: ${msg}`);
    emitFx({ type: "tx:failed", key: btnKey });
    pushToast({ title: "Resolve failed", sub: msg, kind: "err" });
  } finally {
    void originEl;
    renderAll();
  }
}

async function claimMarket(key: string, kind: "winnings" | "lp", originEl?: Element | null) {
  const m = markets.find((x) => x.pda.toBase58() === key);
  const btnKey = `${kind === "winnings" ? "claim" : "claim-lp"}:${key}`;
  const originRect = rectOf(originEl || null);
  emitFx({ type: "tx:pending", key: btnKey, kind: "claim" });
  msgs.set(key, kind === "winnings" ? "Claiming winning tokens…" : "Claiming LP residuals…");
  renderMarkets();
  try {
    const pda = new PublicKey(key);
    const sig = kind === "winnings" ? await client.send.claimWinnings(pda) : await client.send.claimLpResiduals(pda);
    const winner = m?.acct.winningSide === 1 ? "yes" : m?.acct.winningSide === 2 ? "no" : null;
    recordUserTx({ ts: new Date().toISOString(), type: kind === "winnings" ? "claim" : "claim-lp-residuals", marketPda: key, detail: kind === "winnings" ? "Claimed winning tokens → mUSDC" : "Withdrew remaining LP liquidity", sig });
    msgs.set(key, `${kind === "winnings" ? "Claimed winnings" : "Claimed LP residuals"} ${txPill(sig)}`);
    emitFx({ type: "market:claimed", marketPda: key, winner, originRect });
    pushToast({ title: kind === "winnings" ? "Winnings claimed!" : "LP residuals claimed!", sig, kind: "ok" });
    await refresh();
  } catch (e: unknown) {
    const msg = errText(e);
    msgs.set(key, `Claim failed: ${msg}`);
    emitFx({ type: "tx:failed", key: btnKey });
    pushToast({ title: "Claim failed", sub: msg, kind: "err" });
  } finally {
    renderAll();
  }
}

// ---- SVG visualizations ----

function buildFairChart(m: LoadedMarket, st: TicketState): { svg: string; meta: { xMin: number; xMax: number; strike: number; secsLeft: number; sigma: number; pmPrice: number } | null } {
  const s = marketState(toRaw(m.acct));
  if (!m.rec) return { svg: "", meta: null };
  const strike = m.rec.strike;
  const sigma = m.rec.sigmaAnnual || 0.7;
  const secsLeft = Math.max(s.secondsLeft, 1);
  const tYears = secsLeft / (365 * 24 * 3600);
  const sd = sigma * Math.sqrt(tYears);
  const spotDist = spot ? Math.abs(spot - strike) / strike : 0;
  const halfSpan = Math.min(0.12, Math.max(0.005, 2.8 * sd, spotDist * 1.25));
  const xMin = strike * (1 - halfSpan);
  const xMax = strike * (1 + halfSpan);

  const W = 420, H = 160;
  const L = 36, R = 14, T = 18, B = 24;
  const pw = W - L - R, ph = H - T - B;
  const xOf = (p: number) => L + ((p - xMin) / (xMax - xMin)) * pw;
  const yOf = (prob: number) => T + (1 - Math.max(0, Math.min(1, prob))) * ph;

  const curvePts: string[] = [];
  const bandHi: string[] = [];
  const bandLo: string[] = [];
  const N = 64;
  for (let i = 0; i <= N; i++) {
    const p = xMin + (i / N) * (xMax - xMin);
    const fy = fairYes(p, strike, secsLeft, sigma);
    const x = xOf(p).toFixed(1);
    curvePts.push(`${x},${yOf(fy).toFixed(1)}`);
    bandHi.push(`${x},${yOf(Math.min(1, fy + 0.02)).toFixed(1)}`);
    bandLo.unshift(`${x},${yOf(Math.max(0, fy - 0.02)).toFixed(1)}`);
  }

  let overlay = "";
  const sxStrike = xOf(strike);
  if (spot !== null) {
    const sx = xOf(Math.max(xMin, Math.min(xMax, spot)));
    const fy = fairYes(spot, strike, secsLeft, sigma);
    const yFair = yOf(fy);
    const yPm = yOf(s.price);
    const edgeColor = fy >= s.price ? "#00ff9d" : "#ff6b8b";
    overlay += `<line x1="${sx.toFixed(1)}" y1="${T}" x2="${sx.toFixed(1)}" y2="${H - B}" stroke="rgba(246,247,250,0.22)" stroke-width="1"/>`;
    overlay += `<line x1="${sx.toFixed(1)}" y1="${yPm.toFixed(1)}" x2="${sx.toFixed(1)}" y2="${yFair.toFixed(1)}" stroke="${edgeColor}" stroke-width="3" stroke-linecap="round"/>`;
    overlay += `<circle cx="${sx.toFixed(1)}" cy="${yFair.toFixed(1)}" r="4" fill="#020205" stroke="#A6D2F9" stroke-width="1.6"/>`;
    overlay += `<circle cx="${sx.toFixed(1)}" cy="${yPm.toFixed(1)}" r="7" fill="rgba(75,161,228,0.22)"/>`;
    overlay += `<circle cx="${sx.toFixed(1)}" cy="${yPm.toFixed(1)}" r="4" fill="#4BA1E4" stroke="#f6f7fa" stroke-width="1"/>`;

    // Projected post-trade impact marker
    if (st.amountUsdc > 0 && !m.acct.resolved && s.secondsLeft > 0) {
      try {
        const q = quote(toRaw(m.acct), st.dir, Math.round(st.amountUsdc * 1e6));
        const yAfter = yOf(q.priceAfter);
        const crosses = (st.dir === "usdcToYes" && q.priceAfter > fy) || (st.dir === "usdcToNo" && q.priceAfter < fy);
        const aCol = crosses ? "#ffaa00" : st.dir === "usdcToYes" ? "#00ff9d" : "#ff6b8b";
        const ax = Math.min(W - R - 6, sx + 10);
        overlay += `<line x1="${ax.toFixed(1)}" y1="${yPm.toFixed(1)}" x2="${ax.toFixed(1)}" y2="${yAfter.toFixed(1)}" stroke="${aCol}" stroke-width="1.6" stroke-dasharray="2 2"/>`;
        overlay += `<polygon points="${ax.toFixed(1)},${(yAfter - 4.5).toFixed(1)} ${(ax + 4.5).toFixed(1)},${yAfter.toFixed(1)} ${ax.toFixed(1)},${(yAfter + 4.5).toFixed(1)} ${(ax - 4.5).toFixed(1)},${yAfter.toFixed(1)}" fill="${aCol}"/>`;
      } catch { /* ignore out-of-range preview */ }
    }
  }

  // Hover scrub crosshair
  if (st.hoverSpot !== null) {
    const hs = Math.max(xMin, Math.min(xMax, st.hoverSpot));
    const hx = xOf(hs);
    const hfy = fairYes(hs, strike, secsLeft, sigma);
    overlay += `<line x1="${hx.toFixed(1)}" y1="${T}" x2="${hx.toFixed(1)}" y2="${H - B}" stroke="rgba(166,210,249,0.55)" stroke-dasharray="2 2"/>`;
    overlay += `<circle cx="${hx.toFixed(1)}" cy="${yOf(hfy).toFixed(1)}" r="3.5" fill="#A6D2F9"/>`;
  }

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((p) => {
      const y = yOf(p).toFixed(1);
      const lbl = p === 0 || p === 0.5 || p === 1 ? `<text x="${L - 5}" y="${Number(y) + 3}" text-anchor="end" fill="rgba(246,247,250,0.42)" font-size="9" font-family="IBM Plex Mono,monospace">${Math.round(p * 100)}%</text>` : "";
      return `<line x1="${L}" y1="${y}" x2="${W - R}" y2="${y}" stroke="rgba(255,255,255,0.07)" stroke-dasharray="2 3"/>${lbl}`;
    })
    .join("");

  const svg =
    `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" data-chart-scrub="${esc(m.pda.toBase58())}">` +
    gridLines +
    `<line x1="${sxStrike.toFixed(1)}" y1="${T}" x2="${sxStrike.toFixed(1)}" y2="${H - B}" stroke="rgba(255,255,255,0.18)" stroke-dasharray="3 3"/>` +
    `<polygon points="${bandHi.join(" ")} ${bandLo.join(" ")}" fill="rgba(75,161,228,0.09)"/>` +
    `<polyline fill="none" stroke="#A6D2F9" stroke-width="1.8" points="${curvePts.join(" ")}"/>` +
    overlay +
    `<text x="${L}" y="11" fill="#A6D2F9" font-size="9" font-family="IBM Plex Mono,monospace">— Fair YES (σ=${sigma}) · ±2% fee band · ● pm-AMM · ◆ After trade</text>` +
    `<text x="${L}" y="${H - 6}" fill="rgba(246,247,250,0.45)" font-size="9" font-family="IBM Plex Mono,monospace">$${xMin.toFixed(2)}</text>` +
    `<text x="${sxStrike.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="rgba(246,247,250,0.7)" font-size="9" font-family="IBM Plex Mono,monospace">Strike $${strike.toFixed(2)}</text>` +
    `<text x="${W - R}" y="${H - 6}" text-anchor="end" fill="rgba(246,247,250,0.45)" font-size="9" font-family="IBM Plex Mono,monospace">$${xMax.toFixed(2)}</text>` +
    `</svg>`;
  return { svg, meta: { xMin, xMax, strike, secsLeft, sigma, pmPrice: s.price } };
}

function buildDecayChart(m: LoadedMarket): string {
  const W = 420, H = 136, L = 36, R = 14, T = 18, B = 22;
  const pw = W - L - R, ph = H - T - B;
  const start = m.acct.startTs.toNumber();
  const end = m.acct.endTs.toNumber();
  const span = Math.max(1, end - start);
  const now = Math.floor(Date.now() / 1000);
  const pts: string[] = [];
  for (let i = 0; i <= 48; i++) {
    const f = i / 48;
    const x = L + f * pw;
    const y = T + (1 - Math.sqrt(1 - f)) * ph;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const fNow = Math.max(0, Math.min(1, (now - start) / span));
  const cx = L + fNow * pw;
  const cy = T + (1 - Math.sqrt(1 - fNow)) * ph;
  const area = `${L},${H - B} ${pts.join(" ")} ${W - R},${H - B}`;
  return (
    `<svg class="chart-svg" style="height:136px" viewBox="0 0 ${W} ${H}">` +
    `<polygon points="${area}" fill="rgba(75,161,228,0.11)"/>` +
    `<polyline fill="none" stroke="rgba(246,247,250,0.65)" stroke-width="1.6" points="${pts.join(" ")}"/>` +
    `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="rgba(75,161,228,0.25)"/>` +
    `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.8" fill="#4BA1E4" stroke="#f6f7fa" stroke-width="1"/>` +
    `<text x="${L}" y="11" fill="rgba(246,247,250,0.6)" font-size="9" font-family="IBM Plex Mono,monospace">Paradigm pm-AMM time-decaying liquidity: L_eff(t) = L₀·√(T−t)</text>` +
    `<text x="${L}" y="${H - 5}" fill="rgba(246,247,250,0.45)" font-size="9" font-family="IBM Plex Mono,monospace">Open</text>` +
    `<text x="${W - R}" y="${H - 5}" text-anchor="end" fill="rgba(246,247,250,0.45)" font-size="9" font-family="IBM Plex Mono,monospace">Expiry ${hhmm(end)}</text>` +
    `</svg>`
  );
}

// ---- renderers ----

function renderHeroAndProof() {
  const funded = bal.sol >= 0.002 && bal.usdc >= 1_000_000;
  const ctas = document.getElementById("hero-ctas");
  if (ctas) {
    ctas.innerHTML =
      (funded
        ? `<a class="btn btn-accent" href="#markets-live-wrap">Jump to Live Markets ↓</a>`
        : `<button class="btn-accent" id="hero-fund" data-fx-btn="faucet">Fund Burner &amp; Trade (Free Devnet mUSDC)</button>`) +
      `<a class="btn" href="#log-section">Inspect On-Chain Log (${agentLog.actions.length})</a>` +
      `<a class="btn btn-ghost" href="https://github.com/needsmorergb/hydra-desk-pmamm" target="_blank" rel="noopener noreferrer">View MIT Code ↗</a>`;
    document.getElementById("hero-fund")?.addEventListener("click", (e) => fundBurner(e.currentTarget as Element));
  }

  const actions = agentLog.actions;
  const resolvedCount = agentLog.markets.filter((m) => m.resolved).length;
  const signedCount = actions.filter((a) => typeof a.sig === "string" && a.sig.length > 0).length;
  const swapCount = actions.filter((a) => a.type === "swap").length;
  const skipCount = actions.filter((a) => a.type === "skip").length;

  const strip = document.getElementById("proof-strip");
  if (strip) {
    strip.innerHTML =
      `<div class="stat"><span class="k">SOL Spot (Jupiter v3)</span><span class="v" data-fx-num="spot" data-fx-val="${spot ?? ""}" data-fx-fmt="usd2">${spot ? "$" + spot.toFixed(2) : "--"}</span><span class="s">Live devnet strike reference</span></div>` +
      `<div class="stat"><span class="k">Agent Markets Resolved</span><span class="v">${resolvedCount} / ${agentLog.markets.length}</span><span class="s">${agentLog.markets.length * 100} mUSDC seeded on-chain</span></div>` +
      `<div class="stat"><span class="k">Signed Devnet Txs</span><span class="v">${signedCount + userTxs.length}</span><span class="s">${swapCount} agent swaps${userTxs.length ? ` · +${userTxs.length} yours` : ""}</span></div>` +
      `<div class="stat"><span class="k">Risk-Cage Refusals</span><span class="v">${skipCount}</span><span class="s">Cap &amp; expiry rails enforced</span></div>`;
  }
}

function renderWalletAndStepper() {
  const funded = bal.sol >= 0.002 && bal.usdc >= 1_000_000;
  const hasSwapped = userTxs.some((t) => t.type === "swap" || t.type === "create");
  const stepEl = document.getElementById("onboarding");
  if (stepEl) {
    if (onboardingDismissed && hasSwapped) {
      stepEl.innerHTML = "";
    } else {
      const s1 = funded ? "done" : "active";
      const s2 = hasSwapped ? "done" : funded ? "active" : "";
      const s3 = hasSwapped ? "done" : "";
      const lastSwap = [...userTxs].reverse().find((t) => t.type === "swap" || t.type === "create");
      stepEl.innerHTML =
        `<div class="stepper ${hasSwapped ? "is-done" : ""}">` +
        `<div class="steps-row">` +
        `<span class="step-item ${s1}"><span class="step-dot">${funded ? "✓" : "1"}</span>${funded ? `Funded (${fmt(bal.usdc)} mUSDC)` : "Fund burner (1-click faucet)"}</span>` +
        `<span class="step-item ${s2}"><span class="step-dot">${hasSwapped ? "✓" : "2"}</span>${hasSwapped ? "Devnet tx confirmed" : "Execute a swap or launch 15m market"}</span>` +
        `<span class="step-item ${s3}"><span class="step-dot">${hasSwapped ? "✓" : "3"}</span>${lastSwap ? `Proof: ${txPill(lastSwap.sig)}` : "Verify on Solscan"}</span>` +
        `</div>` +
        `<div class="w-actions">` +
        (!funded ? `<button class="btn-accent btn-sm" id="step-fund" data-fx-btn="faucet">Get 1,000 mUSDC + SOL</button>` : "") +
        (hasSwapped ? `<button class="btn-ghost btn-sm" id="step-dismiss">Hide</button>` : "") +
        `</div></div>`;
      document.getElementById("step-fund")?.addEventListener("click", (e) => fundBurner(e.currentTarget as Element));
      document.getElementById("step-dismiss")?.addEventListener("click", () => { onboardingDismissed = true; renderWalletAndStepper(); });
    }
  }

  const wEl = document.getElementById("wallet");
  if (!wEl) return;
  const addr = burner.publicKey.toBase58();
  wEl.innerHTML =
    `<div class="w-id">` +
    `<span class="w-label">Browser Burner Wallet (localStorage · Devnet Test Money Only)</span>` +
    `<div class="w-row">${acctPill(addr)} <button class="btn-ghost btn-sm" id="copy-addr">Copy</button></div>` +
    `</div>` +
    `<div class="w-bals" data-fx-wallet-pill>` +
    `<span class="w-bal"><span class="unit">SOL</span><b data-fx-num="sol" data-fx-val="${bal.sol}" data-fx-fmt="sol4">${bal.sol.toFixed(4)}</b></span>` +
    `<span class="w-div"></span>` +
    `<span class="w-bal"><span class="unit">mUSDC</span><b data-fx-num="usdc" data-fx-val="${bal.usdc / 1e6}" data-fx-fmt="usdc2">${fmt(bal.usdc)}</b></span>` +
    `</div>` +
    `<div class="w-actions">` +
    `<button class="btn-accent" id="fund" data-fx-btn="faucet"${faucetBusy ? " disabled" : ""}>Get 1,000 mUSDC + gas</button>` +
    `</div>` +
    `<div class="w-msg">${msgs.get("wallet") || "Auto-generated devnet keypair in your browser · mUSDC has zero real value · 1 faucet claim per hour."}</div>`;

  document.getElementById("fund")?.addEventListener("click", (e) => fundBurner(e.currentTarget as Element));
  document.getElementById("copy-addr")?.addEventListener("click", (e) => {
    navigator.clipboard?.writeText(addr).catch(() => {});
    (e.currentTarget as HTMLButtonElement).textContent = "Copied";
  });
}

function renderActiveCard(m: LoadedMarket): string {
  const key = m.pda.toBase58();
  const s = marketState(toRaw(m.acct));
  const title = m.rec?.name || decodeName(m.acct.name);
  const yesBal = bal.tok.get(`${key}:yes`) ?? 0;
  const noBal = bal.tok.get(`${key}:no`) ?? 0;
  const fair = m.rec && spot ? fairYes(spot, m.rec.strike, Math.max(s.secondsLeft, 1), m.rec.sigmaAnnual || 0.7) : null;
  const defaultDir: "usdcToYes" | "usdcToNo" = fair !== null && fair < s.price ? "usdcToNo" : "usdcToYes";
  const st = getTicket(key, defaultDir);
  const expired = !m.acct.resolved && s.secondsLeft <= 0;
  const isOwner = m.acct.authority.equals(burner.publicKey);
  const start = m.acct.startTs.toNumber();
  const end = m.acct.endTs.toNumber();
  const tau = Math.max(0.08, Math.min(0.96, s.secondsLeft / Math.max(1, end - start)));
  const spotDelta = m.rec && spot ? Math.max(-1, Math.min(1, (spot - m.rec.strike) / (m.rec.strike * 0.03))) : 0;

  const originBadge =
    m.origin === "sandbox"
      ? `<span class="badge-tag">YOUR SANDBOX · Self-resolved</span>`
      : m.origin === "external"
        ? `<span class="badge-tag">External devnet pool</span>`
        : `<span class="badge-tag">HYDRA AGENT</span>`;
  const statusBadge = expired
    ? `<span class="badge-exp">EXPIRED · Awaiting resolution</span>`
    : `<span class="badge-live">LIVE · <span data-countdown="${end}">${fmtLeft(s.secondsLeft)}</span></span>`;

  let edgeLine = `L_eff ${s.lEff.toFixed(1)} · 2% pm-AMM fee`;
  if (fair !== null && m.rec && spot) {
    const diffPp = (fair - s.price) * 100;
    const edgeTxt = Math.abs(diffPp) > 2 ? (diffPp > 0 ? `YES +${diffPp.toFixed(1)}pp cheap` : `NO +${(-diffPp).toFixed(1)}pp cheap`) : "Within 2% fee band";
    edgeLine = `Fair YES ${(fair * 100).toFixed(1)}% · ${edgeTxt} · SOL $${spot.toFixed(2)} vs $${m.rec.strike.toFixed(2)}`;
  }

  // Live quote preview
  let quoteHtml = "";
  let ctaLabel = st.dir === "usdcToYes" ? `Buy YES for $${st.amountUsdc} mUSDC` : `Buy NO for $${st.amountUsdc} mUSDC`;
  const funded = bal.sol >= 0.002 && bal.usdc >= Math.round(st.amountUsdc * 1e6);
  if (!funded) ctaLabel = "Get 1,000 mUSDC + SOL to Trade";

  if (!expired && st.amountUsdc > 0) {
    try {
      const amtRaw = Math.round(st.amountUsdc * 1e6);
      const q = quote(toRaw(m.acct), st.dir, amtRaw);
      const costPerShare = q.out > 0 ? amtRaw / q.out : 0;
      const roiPct = amtRaw > 0 ? ((q.out - amtRaw) / amtRaw) * 100 : 0;
      const sideWord = st.dir === "usdcToYes" ? "YES" : "NO";
      const minRec = minOut(q, SLIPPAGE_BPS);
      const crosses = fair !== null && ((st.dir === "usdcToYes" && q.priceAfter > fair) || (st.dir === "usdcToNo" && q.priceAfter < fair));
      const warns: string[] = [];
      if (crosses) warns.push("Pushes pm-AMM past fair value (HYDRA's cage halves overshoots)");
      if (q.priceAfter < 0.02 || q.priceAfter > 0.98) warns.push("Near pool boundary — thin tail liquidity");
      if (funded && amtRaw > bal.usdc) warns.push(`Exceeds balance (${fmt(bal.usdc)} mUSDC)`);
      quoteHtml =
        `<div class="quote-box" data-quote-box="${esc(key)}">` +
        `<div class="q-row"><span>Est. receive</span><b>${fmt(q.out)} ${sideWord} ($${costPerShare.toFixed(3)} / share)</b></div>` +
        `<div class="q-row"><span>Max payout if ${sideWord} wins</span><b>$${fmt(q.out)} mUSDC (+${roiPct.toFixed(1)}% ROI)</b></div>` +
        `<div class="q-row"><span>Price impact (YES)</span><b>${(s.price * 100).toFixed(1)}% → ${(q.priceAfter * 100).toFixed(1)}%</b></div>` +
        `<div class="q-row"><span>Fee (2%) · Min out (1% slip)</span><b>$${fmt(q.fee)} · ${fmt(minRec)} ${sideWord}</b></div>` +
        warns.map((w) => `<div class="q-warn">⚠ ${esc(w)}</div>`).join("") +
        `</div>`;
    } catch {
      quoteHtml = `<div class="quote-box"><div class="q-warn">Enter an amount ≥ $1 mUSDC to preview live pm-AMM quote.</div></div>`;
    }
  }

  // Chart section
  let chartSection = "";
  if (m.rec) {
    const fc = st.chartTab === "fair" ? buildFairChart(m, st) : { svg: buildDecayChart(m), meta: null };
    const readout =
      st.chartTab === "fair"
        ? st.hoverSpot !== null && fc.meta
          ? `What-if: If SOL moves to $${st.hoverSpot.toFixed(2)} → Fair YES = ${(fairYes(st.hoverSpot, fc.meta.strike, fc.meta.secsLeft, fc.meta.sigma) * 100).toFixed(1)}% (vs pm-AMM ${(fc.meta.pmPrice * 100).toFixed(1)}%)`
          : "Hover curve to simulate SOL moves · ◆ shows your post-trade pm-AMM price"
        : `Effective pool depth L_eff = ${s.lEff.toFixed(2)} (decays as L₀·√(T−t) toward expiry)`;
    chartSection =
      `<div class="chart-well">` +
      `<div class="chart-bar"><span class="chart-title">${st.chartTab === "fair" ? "Fair Value vs. pm-AMM Curve" : "Time-Decaying Liquidity"}</span>` +
      `<div class="chart-tabs">` +
      `<button class="chart-tab ${st.chartTab === "fair" ? "active" : ""}" data-ctab="fair" data-m="${esc(key)}">Fair vs Spot</button>` +
      `<button class="chart-tab ${st.chartTab === "decay" ? "active" : ""}" data-ctab="decay" data-m="${esc(key)}">L_eff Decay</button>` +
      `</div></div>` +
      fc.svg +
      `<div class="chart-readout" data-readout="${esc(key)}">${esc(readout)}</div>` +
      `</div>`;
  } else {
    chartSection = `<div class="chart-well"><div class="chart-bar"><span class="chart-title">Time-Decaying Liquidity (External Pool)</span></div>${buildDecayChart(m)}</div>`;
  }

  // Position exit strip
  let posHtml = "";
  if (yesBal > 0 || noBal > 0) {
    const exitYes = yesBal >= 100_000 && !expired ? quote(toRaw(m.acct), "yesToUsdc", yesBal).out : 0;
    const exitNo = noBal >= 100_000 && !expired ? quote(toRaw(m.acct), "noToUsdc", noBal).out : 0;
    posHtml =
      `<div class="pos-row">` +
      `<span>Your position: ${yesBal > 0 ? `<b class="yes-t">${fmt(yesBal)} YES</b>${exitYes ? ` (~$${fmt(exitYes)})` : ""}` : ""} ${noBal > 0 ? `<b class="no-t">${fmt(noBal)} NO</b>${exitNo ? ` (~$${fmt(exitNo)})` : ""}` : ""}</span>` +
      `<span class="w-actions">` +
      (!expired && yesBal >= 100_000 ? `<button class="btn-ghost btn-sm" data-sell="yesToUsdc" data-m="${esc(key)}" data-fx-btn="yesToUsdc:${esc(key)}">Sell 100% YES</button>` : "") +
      (!expired && noBal >= 100_000 ? `<button class="btn-ghost btn-sm" data-sell="noToUsdc" data-m="${esc(key)}" data-fx-btn="noToUsdc:${esc(key)}">Sell 100% NO</button>` : "") +
      `</span></div>`;
  }

  const ticketHtml = expired
    ? `<div class="ticket">` +
      `<div class="q-row"><span>Market expired at ${hhmm(end)}</span><b>Awaiting on-chain resolution</b></div>` +
      (isOwner && m.rec
        ? `<button class="btn-accent" data-resolve="${esc(key)}" data-fx-btn="resolve:${esc(key)}">Resolve now using live Jupiter SOL spot</button>`
        : `<div class="card-msg">Trust-based resolution: the market authority resolves from Jupiter SOL spot after expiry.</div>`) +
      posHtml +
      `</div>`
    : `<div class="ticket">` +
      `<div class="side-seg">` +
      `<button class="seg-btn ${st.dir === "usdcToYes" ? "active-yes" : ""}" data-side="usdcToYes" data-m="${esc(key)}">Buy YES · ${(s.price * 100).toFixed(1)}¢</button>` +
      `<button class="seg-btn ${st.dir === "usdcToNo" ? "active-no" : ""}" data-side="usdcToNo" data-m="${esc(key)}">Buy NO · ${((1 - s.price) * 100).toFixed(1)}¢</button>` +
      `</div>` +
      `<div class="amt-row">` +
      [1, 5, 10, 25].map((n) => `<button class="chip ${st.amountUsdc === n ? "active" : ""}" data-amt="${n}" data-m="${esc(key)}">$${n}</button>`).join("") +
      `<input class="amt-input" type="number" min="1" step="1" value="${st.amountUsdc}" data-amt-in="${esc(key)}" aria-label="Amount in mUSDC" />` +
      `<span class="sec-meta">mUSDC</span>` +
      `</div>` +
      quoteHtml +
      `<button class="${!funded ? "btn-accent" : st.dir === "usdcToYes" ? "btn-yes" : "btn-no"}" data-exec="${esc(key)}" data-fx-btn="${st.dir}:${esc(key)}"${st.busy ? " disabled" : ""}>${esc(ctaLabel)}</button>` +
      posHtml +
      `<div class="card-msg">${msgs.get(key) || ""}</div>` +
      `</div>`;

  return (
    `<article class="mcard ${expired ? "is-expired" : "is-live"}" data-fx-card="mkt:${esc(key)}" data-prob="${s.price.toFixed(4)}" data-spot-delta="${spotDelta.toFixed(4)}" data-tau="${tau.toFixed(4)}">` +
    `<div class="mcard-top"><div class="mcard-badges">${originBadge}${statusBadge}</div>${acctPill(key)}</div>` +
    `<h3>${esc(title)}</h3>` +
    `<div>` +
    `<div class="prob-head">` +
    `<span class="prob-side"><span class="lbl">YES</span><span class="val yes-t" data-fx-num="yes:${esc(key)}" data-fx-val="${(s.price * 100).toFixed(2)}" data-fx-fmt="pct1">${(s.price * 100).toFixed(1)}%</span></span>` +
    `<span class="prob-side"><span class="val no-t" data-fx-num="no:${esc(key)}" data-fx-val="${((1 - s.price) * 100).toFixed(2)}" data-fx-fmt="pct1">${((1 - s.price) * 100).toFixed(1)}%</span><span class="lbl">NO</span></span>` +
    `</div>` +
    `<div class="prob-track" data-fx-prob-bar="${esc(key)}">` +
    `<div class="prob-yes" style="width:${(s.price * 100).toFixed(2)}%"></div>` +
    `<div class="prob-mid"></div>` +
    (fair !== null ? `<div class="prob-fair" style="left:${(fair * 100).toFixed(2)}%" title="Agent fair YES ${(fair * 100).toFixed(1)}%"></div>` : "") +
    `</div>` +
    `<div class="prob-sub"><span>${esc(edgeLine)}</span></div>` +
    `</div>` +
    chartSection +
    ticketHtml +
    `<details class="m-details"><summary><span>Pool Mechanics &amp; On-Chain Proof</span><span>▾</span></summary>` +
    `<div class="d-body"><div class="kv-list">` +
    `<span>PDA ${acctPill(key)}</span>` +
    `<span>Authority ${acctPill(m.acct.authority.toBase58())}</span>` +
    (m.rec?.createSig ? `<span>Create tx ${txPill(m.rec.createSig)}</span>` : "") +
    `</div><div>Trust-based resolution: authority resolves from Jupiter SOL spot after expiry (no oracle yet). Devnet test money only.</div></div>` +
    `</details></article>`
  );
}

function renderResolvedCard(m: LoadedMarket): string {
  const key = m.pda.toBase58();
  const title = m.rec?.name || decodeName(m.acct.name);
  const winYes = m.acct.winningSide === 1;
  const winLabel = winYes ? "YES" : "NO";
  const winBal = bal.tok.get(`${key}:${winYes ? "yes" : "no"}`) ?? 0;
  const isOwner = m.acct.authority.equals(burner.publicKey);
  const mActions = agentLog.actions.filter((a) => a.market === key);
  const swaps = mActions.filter((a) => a.type === "swap");
  const skips = mActions.filter((a) => a.type === "skip").length;
  const volUsdc = swaps.reduce((acc, a) => acc + (Number(a.amountIn) || 0), 0);
  const claimTx = mActions.find((a) => a.type === "claim")?.sig as string | undefined;
  const lpTx = mActions.find((a) => a.type === "claim-lp-residuals")?.sig as string | undefined;
  const res = m.rec?.resolved;

  return (
    `<article class="mcard is-resolved" data-fx-card="mkt:${esc(key)}">` +
    `<div class="mcard-top"><div class="mcard-badges">` +
    `<span class="${winYes ? "badge-res-yes" : "badge-res-no"}">RESOLVED · ${winLabel} WON</span>` +
    (m.origin === "sandbox" ? `<span class="badge-tag">YOUR SANDBOX</span>` : `<span class="badge-tag">HYDRA AGENT</span>`) +
    `</div>${acctPill(key)}</div>` +
    `<h3>${esc(title)}</h3>` +
    `<div class="proof-box">` +
    (res && Number.isFinite(res.spot) && m.rec
      ? `<div>Spot at expiry: <b>$${res.spot.toFixed(2)}</b> vs strike <b>$${m.rec.strike.toFixed(2)}</b> → <b class="${winYes ? "yes-t" : "no-t"}">${winLabel} wins (100%)</b></div>` +
        `<div class="sec-meta">${esc(res.source)} · ${res.sig ? txPill(res.sig, "Resolve tx") : ""}</div>`
      : `<div>Settled on-chain: <b class="${winYes ? "yes-t" : "no-t"}">${winLabel} wins</b></div>`) +
    `</div>` +
    `<div class="pills-row">` +
    `<span class="mini-pill">${swaps.length} agent swaps</span>` +
    `<span class="mini-pill">${fmt(volUsdc)} mUSDC volume</span>` +
    `<span class="mini-pill">${skips} cage skips</span>` +
    `<span class="mini-pill">Seed ${m.rec?.seedUsdc ?? 100} mUSDC</span>` +
    `</div>` +
    `<div class="w-actions">` +
    (winBal > 0 ? `<button class="btn-yes btn-sm" data-claim="${esc(key)}" data-fx-btn="claim:${esc(key)}">Claim ${fmt(winBal)} mUSDC Winnings</button>` : "") +
    (isOwner ? `<button class="btn-ghost btn-sm" data-claim-lp="${esc(key)}" data-fx-btn="claim-lp:${esc(key)}">Claim LP Residuals</button>` : "") +
    `<button class="btn-ghost btn-sm" data-filter-mkt="${esc(key)}">Filter Decision Log →</button>` +
    `</div>` +
    (msgs.get(key) ? `<div class="card-msg">${msgs.get(key)}</div>` : "") +
    `<details class="m-details"><summary><span>Full Settlement Proof &amp; L_eff Curve</span><span>▾</span></summary>` +
    `<div class="d-body"><div class="kv-list">` +
    (m.rec?.createSig ? `<span>Create ${txPill(m.rec.createSig)}</span>` : "") +
    (res?.sig ? `<span>Resolve ${txPill(res.sig)}</span>` : "") +
    (claimTx ? `<span>Claim ${txPill(claimTx)}</span>` : "") +
    (lpTx ? `<span>LP Residuals ${txPill(lpTx)}</span>` : "") +
    `</div>${buildDecayChart(m)}</div>` +
    `</details></article>`
  );
}

function renderMarkets() {
  const liveHost = document.getElementById("markets-live");
  const resHost = document.getElementById("markets-resolved");
  const liveMeta = document.getElementById("live-meta");
  const resMeta = document.getElementById("resolved-meta");
  if (!liveHost || !resHost) return;

  const liveMkts = markets.filter((m) => !m.acct.resolved);
  const resMkts = markets.filter((m) => m.acct.resolved);

  if (liveMeta) liveMeta.textContent = liveMkts.length ? `${liveMkts.length} open on Solana devnet` : "Agent between cycles · sandbox ready";
  if (resMeta) resMeta.textContent = `${resMkts.length} settled on-chain`;

  let liveHtml = "";
  if (liveMkts.length > 0) {
    liveHtml += `<div class="grid-live">${liveMkts.map(renderActiveCard).join("")}</div>`;
    liveHtml += `<div class="w-actions" style="margin-top:12px"><button class="btn-ghost btn-sm" id="launch-sandbox" data-fx-btn="create-sandbox"${createBusy ? " disabled" : ""}>+ Launch another 15m SOL Sandbox Market (50 mUSDC)</button><span class="sec-meta">${msgs.get("sandbox") || ""}</span></div>`;
  } else {
    const funded = bal.sol >= 0.01 && bal.usdc >= 50_000_000;
    liveHtml +=
      `<div class="sandbox-banner">` +
      `<h3>All HYDRA Agent markets have settled — test pm-AMM live right now</h3>` +
      `<p>The autonomous agent creates new short-dated SOL markets while its loop is running. Between cycles, you can spin up a real <b>15-minute SOL devnet sandbox market</b> (seeded with 50 faucet mUSDC) directly from your browser burner wallet—then buy YES/NO, watch the curve move, and resolve + claim on-chain.</p>` +
      `<div class="sandbox-actions">` +
      `<button class="btn-accent" id="launch-sandbox" data-fx-btn="create-sandbox"${createBusy ? " disabled" : ""}>${funded ? "Launch 15-min SOL Sandbox Market (50 mUSDC)" : "Fund Burner & Launch 15-min SOL Market"}</button>` +
      (externalMarkets.length > 0
        ? `<button class="btn-ghost" id="toggle-ext">${showExternal ? "Hide" : "Show"} ${externalMarkets.length} Other Live Devnet Pools</button>`
        : "") +
      `</div>` +
      (msgs.get("sandbox") ? `<div class="card-msg">${msgs.get("sandbox")}</div>` : "") +
      `</div>`;
  }

  if (showExternal && externalMarkets.length > 0) {
    liveHtml += `<div style="margin-top:16px"><div class="sec-head"><h2>External Live Devnet Pools (Program GV1FMG…N16y)</h2><span class="sec-meta">Third-party authorities · trust-based</span></div><div class="grid-live">${externalMarkets.map(renderActiveCard).join("")}</div></div>`;
  }

  liveHost.innerHTML = liveHtml;
  resHost.innerHTML = resMkts.length
    ? `<div class="grid-resolved">${resMkts.map(renderResolvedCard).join("")}</div>`
    : `<div class="mcard is-resolved"><span class="sec-meta">No resolved markets in snapshot yet.</span></div>`;

  bindMarketHandlers();
}

function bindMarketHandlers() {
  document.getElementById("launch-sandbox")?.addEventListener("click", (e) => launchSandboxMarket(e.currentTarget as Element));
  document.getElementById("toggle-ext")?.addEventListener("click", async () => {
    showExternal = !showExternal;
    if (showExternal) await loadBalances();
    renderMarkets();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-side]").forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.dataset.m!;
      getTicket(key).dir = b.dataset.side as "usdcToYes" | "usdcToNo";
      renderMarkets();
    }),
  );

  document.querySelectorAll<HTMLButtonElement>("[data-amt]").forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.dataset.m!;
      getTicket(key).amountUsdc = Number(b.dataset.amt);
      renderMarkets();
    }),
  );

  document.querySelectorAll<HTMLInputElement>("[data-amt-in]").forEach((inp) =>
    inp.addEventListener("input", () => {
      const key = inp.dataset.amtIn!;
      const v = Number(inp.value);
      getTicket(key).amountUsdc = Number.isFinite(v) && v >= 0 ? v : 0;
      const m = [...markets, ...externalMarkets].find((x) => x.pda.toBase58() === key);
      if (m) patchQuoteAndChart(m);
    }),
  );

  document.querySelectorAll<HTMLButtonElement>("[data-ctab]").forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.dataset.m!;
      getTicket(key).chartTab = b.dataset.ctab as "fair" | "decay";
      renderMarkets();
    }),
  );

  document.querySelectorAll<HTMLButtonElement>("[data-exec]").forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.dataset.exec!;
      const st = getTicket(key);
      if (st.amountUsdc < 1) {
        msgs.set(key, "Minimum trade size is $1 mUSDC");
        renderMarkets();
        return;
      }
      executeTrade(key, st.dir, Math.round(st.amountUsdc * 1e6), b);
    }),
  );

  document.querySelectorAll<HTMLButtonElement>("[data-sell]").forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.dataset.m!;
      const dir = b.dataset.sell as "yesToUsdc" | "noToUsdc";
      const amt = bal.tok.get(`${key}:${dir === "yesToUsdc" ? "yes" : "no"}`) ?? 0;
      if (amt > 0) executeTrade(key, dir, amt, b);
    }),
  );

  document.querySelectorAll<HTMLButtonElement>("[data-resolve]").forEach((b) =>
    b.addEventListener("click", () => resolveSandbox(b.dataset.resolve!, b)),
  );

  document.querySelectorAll<HTMLButtonElement>("[data-claim]").forEach((b) =>
    b.addEventListener("click", () => claimMarket(b.dataset.claim!, "winnings", b)),
  );

  document.querySelectorAll<HTMLButtonElement>("[data-claim-lp]").forEach((b) =>
    b.addEventListener("click", () => claimMarket(b.dataset.claimLp!, "lp", b)),
  );

  document.querySelectorAll<HTMLButtonElement>("[data-filter-mkt]").forEach((b) =>
    b.addEventListener("click", () => {
      logState.marketPda = b.dataset.filterMkt || "";
      renderLog();
      document.getElementById("log-section")?.scrollIntoView({ behavior: "smooth" });
    }),
  );

  // Interactive pointer scrub on fair-value SVGs
  document.querySelectorAll<SVGSVGElement>("[data-chart-scrub]").forEach((svg) => {
    const key = svg.dataset.chartScrub!;
    const m = [...markets, ...externalMarkets].find((x) => x.pda.toBase58() === key);
    if (!m || !m.rec) return;
    const st = getTicket(key);
    const meta = buildFairChart(m, st).meta;
    if (!meta) return;
    svg.addEventListener("pointermove", (e) => {
      const r = svg.getBoundingClientRect();
      const fx = Math.max(0, Math.min(1, ((e.clientX - r.left) / Math.max(r.width, 1) - 36 / 420) / (370 / 420)));
      const hs = meta.xMin + fx * (meta.xMax - meta.xMin);
      st.hoverSpot = hs;
      const readout = document.querySelector<HTMLElement>(`[data-readout="${key}"]`);
      if (readout) {
        const fy = fairYes(hs, meta.strike, meta.secsLeft, meta.sigma);
        readout.textContent = `What-if: If SOL moves to $${hs.toFixed(2)} → Fair YES = ${(fy * 100).toFixed(1)}% (vs pm-AMM ${(meta.pmPrice * 100).toFixed(1)}%)`;
      }
    });
    svg.addEventListener("pointerleave", () => {
      st.hoverSpot = null;
      const readout = document.querySelector<HTMLElement>(`[data-readout="${key}"]`);
      if (readout) readout.textContent = "Hover curve to simulate SOL moves · ◆ shows your post-trade pm-AMM price";
    });
  });
}

function patchQuoteAndChart(m: LoadedMarket) {
  const key = m.pda.toBase58();
  const st = getTicket(key);
  const s = marketState(toRaw(m.acct));
  const box = document.querySelector<HTMLElement>(`[data-quote-box="${key}"]`);
  if (box && st.amountUsdc > 0) {
    try {
      const amtRaw = Math.round(st.amountUsdc * 1e6);
      const q = quote(toRaw(m.acct), st.dir, amtRaw);
      const costPerShare = q.out > 0 ? amtRaw / q.out : 0;
      const roiPct = amtRaw > 0 ? ((q.out - amtRaw) / amtRaw) * 100 : 0;
      const sideWord = st.dir === "usdcToYes" ? "YES" : "NO";
      box.innerHTML =
        `<div class="q-row"><span>Est. receive</span><b>${fmt(q.out)} ${sideWord} ($${costPerShare.toFixed(3)} / share)</b></div>` +
        `<div class="q-row"><span>Max payout if ${sideWord} wins</span><b>$${fmt(q.out)} mUSDC (+${roiPct.toFixed(1)}% ROI)</b></div>` +
        `<div class="q-row"><span>Price impact (YES)</span><b>${(s.price * 100).toFixed(1)}% → ${(q.priceAfter * 100).toFixed(1)}%</b></div>` +
        `<div class="q-row"><span>Fee (2%) · Min out (1% slip)</span><b>$${fmt(q.fee)} · ${fmt(minOut(q, SLIPPAGE_BPS))} ${sideWord}</b></div>`;
    } catch { /* ignore */ }
  }
  const btn = document.querySelector<HTMLButtonElement>(`[data-exec="${key}"]`);
  if (btn && bal.sol >= 0.002 && bal.usdc >= Math.round(st.amountUsdc * 1e6)) {
    btn.textContent = st.dir === "usdcToYes" ? `Buy YES for $${st.amountUsdc} mUSDC` : `Buy NO for $${st.amountUsdc} mUSDC`;
  }
}

// ---- Auditable Decision Ledger (with Run-Length Compression of Skips) ----

interface SkipGroup {
  type: "skip-group";
  id: string;
  market: string;
  cage: string;
  count: number;
  firstTs: string;
  lastTs: string;
  firstSpot: number | null;
  lastSpot: number | null;
  items: Record<string, unknown>[];
}

function renderLog() {
  const metaEl = document.getElementById("logmeta");
  const ctrlEl = document.getElementById("log-controls");
  const logEl = document.getElementById("log");
  if (!metaEl || !ctrlEl || !logEl) return;

  metaEl.innerHTML = agentLog.agent
    ? `Agent ${acctPill(agentLog.agent)} · snapshot ${esc(agentLog.exportedAt.slice(0, 16).replace("T", " "))}Z`
    : "Waiting for snapshot…";

  const combined: Record<string, unknown>[] = [...agentLog.actions];
  if (logState.includeUserTxs) {
    for (const u of userTxs) {
      combined.push({ ts: u.ts, type: u.type, market: u.marketPda || "", decider: "YOU (burner)", direction: u.direction, amountIn: u.amountIn, expectedOut: u.expectedOut, detail: u.detail, sig: u.sig, isUser: true });
    }
  }
  combined.sort((a, b) => String(a.ts || "").localeCompare(String(b.ts || "")));

  const matchesFilter = (a: Record<string, unknown>): boolean => {
    if (logState.marketPda && a.market !== logState.marketPda) return false;
    const t = String(a.type || "");
    if (logState.filter === "trades") return t === "swap" || t === "swap-failed";
    if (logState.filter === "cage") return t === "skip" || (t === "swap" && Array.isArray(a.cageNotes) && a.cageNotes.length > 0);
    if (logState.filter === "lifecycle") return ["create", "resolve", "claim", "claim-lp-residuals", "faucet"].includes(t);
    return true;
  };

  const filtered = combined.filter(matchesFilter);

  // Run-length compress adjacent skips with identical (market, cage)
  const compressed: (Record<string, unknown> | SkipGroup)[] = [];
  for (const item of filtered) {
    const prev = compressed[compressed.length - 1];
    if (logState.collapseSkips && item.type === "skip" && prev && prev.type === "skip-group" && prev.market === String(item.market || "") && prev.cage === String(item.cage || "")) {
      const g = prev as SkipGroup;
      g.count += 1;
      g.lastTs = String(item.ts || "");
      g.lastSpot = typeof item.spot === "number" ? item.spot : g.lastSpot;
      g.items.push(item);
    } else if (logState.collapseSkips && item.type === "skip") {
      const mkt = String(item.market || "");
      const cage = String(item.cage || "");
      compressed.push({
        type: "skip-group",
        id: `${mkt}:${cage}:${String(item.ts || "")}`,
        market: mkt,
        cage,
        count: 1,
        firstTs: String(item.ts || ""),
        lastTs: String(item.ts || ""),
        firstSpot: typeof item.spot === "number" ? item.spot : null,
        lastSpot: typeof item.spot === "number" ? item.spot : null,
        items: [item],
      });
    } else {
      compressed.push(item);
    }
  }

  const allMarketsMeta = new Map<string, string>();
  for (const r of [...agentLog.markets, ...userMarkets]) allMarketsMeta.set(r.marketPda, r.name);

  const countAll = combined.filter((a) => !logState.marketPda || a.market === logState.marketPda).length;
  const countTrades = combined.filter((a) => (!logState.marketPda || a.market === logState.marketPda) && (a.type === "swap" || a.type === "swap-failed")).length;
  const countCage = combined.filter((a) => (!logState.marketPda || a.market === logState.marketPda) && (a.type === "skip" || (Array.isArray(a.cageNotes) && a.cageNotes.length > 0))).length;
  const countLife = combined.filter((a) => (!logState.marketPda || a.market === logState.marketPda) && ["create", "resolve", "claim", "claim-lp-residuals", "faucet"].includes(String(a.type))).length;

  ctrlEl.innerHTML =
    `<div class="filter-tabs">` +
    `<button class="f-tab ${logState.filter === "all" ? "active" : ""}" data-lf="all">All (${countAll})</button>` +
    `<button class="f-tab ${logState.filter === "trades" ? "active" : ""}" data-lf="trades">Trades (${countTrades})</button>` +
    `<button class="f-tab ${logState.filter === "cage" ? "active" : ""}" data-lf="cage">Cage Refusals (${countCage})</button>` +
    `<button class="f-tab ${logState.filter === "lifecycle" ? "active" : ""}" data-lf="lifecycle">Resolutions &amp; Claims (${countLife})</button>` +
    `</div>` +
    `<div class="log-right">` +
    `<select class="log-select" id="log-mkt-sel" aria-label="Filter by market">` +
    `<option value="">All markets</option>` +
    [...allMarketsMeta.entries()].map(([pda, name]) => `<option value="${esc(pda)}"${logState.marketPda === pda ? " selected" : ""}>${esc(name)}</option>`).join("") +
    `</select>` +
    `<label><input type="checkbox" id="log-collapse"${logState.collapseSkips ? " checked" : ""}/> Group skips</label>` +
    (userTxs.length ? `<label><input type="checkbox" id="log-user"${logState.includeUserTxs ? " checked" : ""}/> + My burner (${userTxs.length})</label>` : "") +
    `</div>`;

  const displayRows = [...compressed].reverse().slice(0, 80);
  const rowsHtml = displayRows
    .map((entry) => {
      if (entry.type === "skip-group") {
        const g = entry as SkipGroup;
        const expanded = logState.expandedGroups.has(g.id);
        const mName = allMarketsMeta.get(g.market) || (g.market ? g.market.slice(0, 8) + "…" : "—");
        const spotRange = g.firstSpot !== null && g.lastSpot !== null ? ` · SOL $${g.firstSpot.toFixed(2)} → $${g.lastSpot.toFixed(2)}` : "";
        const timeRange = g.count > 1 ? `${g.firstTs.slice(11, 16)}–${g.lastTs.slice(11, 16)}Z` : g.lastTs.slice(5, 19).replace("T", " ") + "Z";
        const mainRow =
          `<tr>` +
          `<td data-label="Time">${esc(timeRange)}</td>` +
          `<td data-label="Event"><span class="ev-chip ev-skip">CAGE SKIP${g.count > 1 ? ` ×${g.count}` : ""}</span></td>` +
          `<td data-label="Detail"><b>${esc(g.cage)}</b><span class="ev-note">${esc(mName)}${esc(spotRange)}</span></td>` +
          `<td data-label="Proof">${g.count > 1 ? `<button class="btn-ghost btn-sm" data-exp-grp="${esc(g.id)}">${expanded ? "Collapse ▴" : `Expand ${g.count} ▾`}</button>` : `<span class="sec-meta">— (no tx)</span>`}</td>` +
          `</tr>`;
        if (!expanded) return mainRow;
        const sub = [...g.items]
          .reverse()
          .slice(0, 15)
          .map((it) => {
            const p = it.proposal as { side?: string; usdc?: number; fair?: number } | undefined;
            return `<tr style="opacity:0.78"><td data-label="Time">${esc(String(it.ts || "").slice(11, 19))}Z</td><td data-label="Event"><span class="sec-meta">skip</span></td><td data-label="Detail">${esc(g.cage)} · wanted ${esc(String(p?.side || "").toUpperCase())} $${p?.usdc ?? ""} · fair ${typeof p?.fair === "number" ? (p.fair * 100).toFixed(1) + "%" : "—"} vs pm ${typeof it.pmPriceYes === "number" ? (it.pmPriceYes * 100).toFixed(1) + "%" : "—"}</td><td data-label="Proof"><span class="sec-meta">—</span></td></tr>`;
          })
          .join("");
        return mainRow + sub;
      }

      const a = entry as Record<string, unknown>;
      const t = String(a.type || "");
      const ts = String(a.ts || "").slice(5, 19).replace("T", " ") + "Z";
      const mName = allMarketsMeta.get(String(a.market || "")) || "";
      const actor = a.isUser ? `<span class="badge-tag" style="margin-left:4px">YOU</span>` : a.decider ? `<span class="sec-meta"> ${esc(String(a.decider))}</span>` : "";
      let chip = `<span class="ev-chip ev-life">${esc(t)}</span>`;
      let detail = String(a.detail || a.name || "");

      if (t === "swap") {
        const dir = String(a.direction || "");
        const isYes = dir === "usdcToYes" || dir === "yesToUsdc";
        const label = dir === "usdcToYes" ? "BUY YES" : dir === "usdcToNo" ? "BUY NO" : dir === "yesToUsdc" ? "SELL YES" : "SELL NO";
        chip = `<span class="ev-chip ${isYes ? "ev-buy-yes" : "ev-buy-no"}">${label}</span>${actor}`;
        if (!detail) {
          const prop = a.proposal as { reason?: string; fair?: number } | undefined;
          const notes = Array.isArray(a.cageNotes) ? a.cageNotes : [];
          detail =
            `$${fmt(Number(a.amountIn || 0))} → ~${fmt(Number(a.expectedOut || 0))}` +
            (typeof a.pmPriceYes === "number" && typeof a.priceAfter === "number" ? ` · pm YES ${(a.pmPriceYes * 100).toFixed(1)}% → ${(a.priceAfter * 100).toFixed(1)}%` : "") +
            (mName ? `<span class="ev-note">${esc(mName)}${prop?.reason ? " · " + esc(prop.reason) : ""}</span>` : "") +
            (notes.length ? `<span class="cage-clamp">CAGE: ${esc(notes.join("; "))}</span>` : "");
        }
      } else if (t === "create") {
        detail = detail || `${esc(String(a.name || ""))} · seed ${a.seedUsdc ?? 100} mUSDC · open YES ${typeof a.initialPriceBps === "number" ? (a.initialPriceBps / 100).toFixed(1) + "%" : ""}`;
      } else if (t === "resolve") {
        const side = String(a.side || "").toUpperCase();
        chip = `<span class="ev-chip ${side === "YES" ? "ev-buy-yes" : "ev-buy-no"}">RESOLVE ${esc(side)}</span>${actor}`;
        detail = detail || `SOL $${Number(a.spot || 0).toFixed(2)} vs strike $${Number(a.strike || 0).toFixed(2)} (${esc(String(a.source || ""))}, +${a.lateBySecs ?? 0}s)`;
      } else if (t === "claim") {
        detail = detail || `Claimed ${fmt(Number(a.tokens || 0))} winning ${String(a.side || "").toUpperCase()} tokens → mUSDC`;
      } else if (t === "claim-lp-residuals") {
        detail = detail || "Withdrew remaining LP liquidity residuals";
      } else if (t === "faucet") {
        detail = detail || "1,000 mUSDC + 0.2 SOL (devnet faucet)";
      }

      const proof = typeof a.sig === "string" && a.sig ? txPill(a.sig) : `<span class="sec-meta">—</span>`;
      return `<tr><td data-label="Time">${esc(ts)}</td><td data-label="Event">${chip}</td><td data-label="Detail">${detail}</td><td data-label="Proof">${proof}</td></tr>`;
    })
    .join("");

  logEl.innerHTML =
    `<table><thead><tr><th>Time (UTC)</th><th>Event</th><th>Decision &amp; Execution</th><th>Proof</th></tr></thead>` +
    `<tbody>${rowsHtml || `<tr><td colspan="4" class="sec-meta">No entries match this filter.</td></tr>`}</tbody></table>`;

  ctrlEl.querySelectorAll<HTMLButtonElement>("[data-lf]").forEach((b) =>
    b.addEventListener("click", () => { logState.filter = b.dataset.lf as LogFilter; renderLog(); }),
  );
  document.getElementById("log-mkt-sel")?.addEventListener("change", (e) => {
    logState.marketPda = (e.currentTarget as HTMLSelectElement).value;
    renderLog();
  });
  document.getElementById("log-collapse")?.addEventListener("change", (e) => {
    logState.collapseSkips = (e.currentTarget as HTMLInputElement).checked;
    renderLog();
  });
  document.getElementById("log-user")?.addEventListener("change", (e) => {
    logState.includeUserTxs = (e.currentTarget as HTMLInputElement).checked;
    renderLog();
  });
  logEl.querySelectorAll<HTMLButtonElement>("[data-exp-grp]").forEach((b) =>
    b.addEventListener("click", () => {
      const id = b.dataset.expGrp!;
      if (logState.expandedGroups.has(id)) logState.expandedGroups.delete(id);
      else logState.expandedGroups.add(id);
      renderLog();
    }),
  );
}

function emitMarketFxState() {
  const live = markets.filter((m) => !m.acct.resolved);
  const focal = live[0] || markets[0];
  let yesProb = 0.5, spotDelta = 0, tauNow = 0.45;
  if (focal) {
    const s = marketState(toRaw(focal.acct));
    yesProb = focal.acct.resolved ? (focal.acct.winningSide === 1 ? 0.88 : 0.12) : s.price;
    const span = Math.max(1, focal.acct.endTs.toNumber() - focal.acct.startTs.toNumber());
    tauNow = Math.max(0.08, Math.min(0.96, s.secondsLeft / span));
    if (focal.rec && spot) spotDelta = Math.max(-1, Math.min(1, (spot - focal.rec.strike) / (focal.rec.strike * 0.03)));
  }
  const resolvedMap: Record<string, "yes" | "no" | null> = {};
  for (const m of markets) {
    resolvedMap[m.pda.toBase58()] = m.acct.resolved ? (m.acct.winningSide === 1 ? "yes" : "no") : null;
  }
  emitFx({ type: "market:state", yesProb, liveCount: live.length, resolvedMap, spotDelta, tauNow });
}

function renderAll() {
  renderHeroAndProof();
  renderWalletAndStepper();
  renderMarkets();
  renderLog();
  emitMarketFxState();
  emitFx({ type: "dom:rendered" });
}

async function refresh() {
  emitFx({ type: "poll:start" });
  try {
    await loadAgentLog();
    await Promise.all([loadMarkets(), loadSpot()]);
    await loadBalances();
    emitFx({ type: "poll:ok", spot });
  } catch (e: unknown) {
    emitFx({ type: "poll:error" });
    msgs.set("wallet", `Devnet RPC notice: ${e instanceof Error ? e.message : String(e)} (will retry)`);
  }
  renderAll();
}

// Targeted 1-second local countdown patcher (never wipes inputs or <details>)
setInterval(() => {
  const now = Math.floor(Date.now() / 1000);
  let crossed = false;
  document.querySelectorAll<HTMLElement>("[data-countdown]").forEach((el) => {
    const end = Number(el.dataset.countdown);
    if (!Number.isFinite(end)) return;
    const left = Math.max(0, end - now);
    el.textContent = fmtLeft(left);
    if (left === 0) crossed = true;
  });
  if (crossed) refresh();
}, 1000);

refresh();
setInterval(refresh, POLL_MS);
