import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, MarketAccount, decodeName, mapAnchorError } from "@pm-amm/sdk";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import bs58 from "bs58";
import { RawMarket, marketState, quote, minOut, fairYes, Direction } from "../../shared/pmamm";

const RPC = import.meta.env.VITE_RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const BURNER_KEY = "hydra-desk-pmamm-burner";
const POLL_MS = 20_000;
const SLIPPAGE_BPS = 100;

const conn = new Connection(RPC, "confirmed");
const readClient = PmAmmClient.readOnly(conn, PROGRAM_ID, USDC);

// ---- burner wallet (devnet only; key lives in this browser's localStorage) ----

function loadBurner(): Keypair {
  const saved = localStorage.getItem(BURNER_KEY);
  if (saved) {
    try {
      return Keypair.fromSecretKey(bs58.decode(saved));
    } catch {
      /* replace a corrupted entry */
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

// ---- data ----

interface MarketRecord {
  marketId: number;
  marketPda: string;
  name: string;
  strike: number;
  priceSource: string;
  endTs: number;
  sigmaAnnual: number;
  createSig: string;
  resolved?: { side: string; spot: number; source: string; at: string; sig: string };
}
interface AgentLog {
  agent: string;
  exportedAt: string;
  markets: MarketRecord[];
  actions: Record<string, unknown>[];
}

let agentLog: AgentLog = { agent: "", exportedAt: "", markets: [], actions: [] };
let markets: { pda: PublicKey; acct: MarketAccount; rec?: MarketRecord }[] = [];
let spot: number | null = null;
let bal = { sol: 0, usdc: 0, tok: new Map<string, number>() };
const msgs = new Map<string, string>();

const toRaw = (m: MarketAccount): RawMarket => ({
  lZero: i80f48ToNumber(m.lZero),
  reserveYes: i80f48ToNumber(m.reserveYes),
  reserveNo: i80f48ToNumber(m.reserveNo),
  endTs: m.endTs.toNumber(),
  lastAccrualTs: m.lastAccrualTs.toNumber(),
  resolved: m.resolved,
  winningSide: m.winningSide,
});

async function loadAgentLog() {
  try {
    const r = await fetch(`/agent-log.json?t=${Date.now()}`);
    if (r.ok) agentLog = await r.json();
  } catch {
    /* page still works without the snapshot */
  }
}

async function loadMarkets() {
  const pdas = new Map<string, MarketRecord | undefined>();
  for (const r of agentLog.markets) pdas.set(r.marketPda, r);
  // markets the agent created after the snapshot: one program scan, filtered by authority
  if (agentLog.agent) {
    try {
      const all = await readClient.fetchAllMarkets(443);
      for (const { publicKey, account } of all) {
        if (account.authority.toBase58() === agentLog.agent && !pdas.has(publicKey.toBase58())) pdas.set(publicKey.toBase58(), undefined);
      }
    } catch {
      /* rate-limited public RPC: fall back to the snapshot list */
    }
  }
  const keys = [...pdas.keys()].map((k) => new PublicKey(k));
  const accts = await readClient.program.account.market.fetchMultiple(keys);
  markets = keys
    .map((pda, i) => ({ pda, acct: accts[i] as MarketAccount | null, rec: pdas.get(pda.toBase58()) }))
    .filter((x): x is { pda: PublicKey; acct: MarketAccount; rec: MarketRecord | undefined } => !!x.acct)
    .sort((a, b) => b.acct.endTs.toNumber() - a.acct.endTs.toNumber());
}

async function loadSpot() {
  try {
    const id = "So11111111111111111111111111111111111111112";
    const r = await fetch(`https://lite-api.jup.ag/price/v3?ids=${id}`);
    spot = (await r.json())[id]?.usdPrice ?? null;
  } catch {
    spot = null;
  }
}

async function loadBalances() {
  const owner = burner.publicKey;
  const atas: PublicKey[] = [getAssociatedTokenAddressSync(USDC, owner)];
  for (const m of markets) {
    atas.push(getAssociatedTokenAddressSync(client.yesMint(m.pda), owner));
    atas.push(getAssociatedTokenAddressSync(client.noMint(m.pda), owner));
  }
  const [lamports, infos] = await Promise.all([conn.getBalance(owner), conn.getMultipleParsedAccounts(atas)]);
  const amt = (i: number) => {
    const d = infos.value[i]?.data as { parsed?: { info?: { tokenAmount?: { amount?: string } } } } | undefined;
    return Number(d?.parsed?.info?.tokenAmount?.amount ?? 0);
  };
  bal = { sol: lamports / 1e9, usdc: amt(0), tok: new Map() };
  markets.forEach((m, i) => {
    bal.tok.set(`${m.pda.toBase58()}:yes`, amt(1 + 2 * i));
    bal.tok.set(`${m.pda.toBase58()}:no`, amt(2 + 2 * i));
  });
}

// ---- actions ----

const errText = (e: unknown) => {
  const m = mapAnchorError(e);
  return m ? `${m.name} (${m.code})` : String((e as Error)?.message ?? e).split("\n")[0];
};
const txLink = (sig: string) => `<a href="https://solscan.io/tx/${sig}?cluster=devnet" target="_blank" rel="noopener">${sig.slice(0, 8)}…</a>`;
const acctLink = (a: string, label = a.slice(0, 6) + "…") => `<a href="https://solscan.io/account/${a}?cluster=devnet" target="_blank" rel="noopener">${label}</a>`;

async function fundBurner() {
  msgs.set("wallet", "asking the faucet…");
  render();
  try {
    const r = await fetch(FAUCET, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: burner.publicKey.toBase58(), role: "player" }),
    });
    const body = await r.json();
    if (!r.ok) throw new Error(body.error ?? `faucet ${r.status}`);
    await conn.confirmTransaction(body.signature, "confirmed");
    msgs.set("wallet", `funded: ${body.amount} mUSDC + ${body.sol ?? 0} SOL · ${txLink(body.signature)}`);
  } catch (e) {
    msgs.set("wallet", `faucet: ${errText(e)}`);
  }
  await refresh();
}

async function trade(pda: PublicKey, dir: Direction, amountIn: number) {
  const key = pda.toBase58();
  try {
    const acct = await readClient.fetchMarket(pda);
    if (!acct) throw new Error("market not found");
    const q = quote(toRaw(acct), dir, amountIn);
    msgs.set(key, `sending ${dir}…`);
    render();
    const sig = await client.send.swap(pda, dir, amountIn, minOut(q, SLIPPAGE_BPS));
    msgs.set(key, `${dir} done · ${txLink(sig)}`);
  } catch (e) {
    msgs.set(key, `${dir} failed: ${errText(e)}`);
  }
  await refresh();
}

async function claim(pda: PublicKey) {
  const key = pda.toBase58();
  try {
    const sig = await client.send.claimWinnings(pda);
    msgs.set(key, `claimed · ${txLink(sig)}`);
  } catch (e) {
    msgs.set(key, `claim failed: ${errText(e)}`);
  }
  await refresh();
}

// ---- charts (inline SVG) ----

function lineChart(points: [number, number][], marker: [number, number] | null, yMax: number, label: string) {
  const W = 320, H = 120, P = 6;
  const xs = points.map((p) => p[0]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const sx = (x: number) => P + ((x - x0) / (x1 - x0 || 1)) * (W - 2 * P);
  const sy = (y: number) => H - P - (y / (yMax || 1)) * (H - 2 * P);
  const d = points.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join("");
  const mk = marker ? `<circle cx="${sx(marker[0])}" cy="${sy(marker[1])}" r="4" fill="#58a6ff"/>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="#8b949e" stroke-width="1.5"/>${mk}<text x="8" y="14" fill="#8b949e" font-size="10">${label}</text></svg>`;
}

function liquidityChart(m: MarketAccount) {
  const start = m.startTs.toNumber(), end = m.endTs.toNumber();
  const l0 = i80f48ToNumber(m.lZero) / 1e6;
  const pts: [number, number][] = [];
  for (let i = 0; i <= 60; i++) {
    const t = start + ((end - start) * i) / 60;
    pts.push([t, l0 * Math.sqrt(Math.max(end - t, 0))]);
  }
  const now = Math.min(Math.max(Date.now() / 1000, start), end);
  return lineChart(pts, [now, l0 * Math.sqrt(Math.max(end - now, 0))], l0 * Math.sqrt(end - start), "L_eff = L0·√(T−t)  (liquidity decays to expiry)");
}

function fairChart(strike: number, secondsLeft: number, sigma: number, pm: number) {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 60; i++) {
    const s = strike * (0.97 + (0.06 * i) / 60);
    pts.push([s, fairYes(s, strike, secondsLeft, sigma)]);
  }
  const mk: [number, number] | null = spot ? [Math.min(Math.max(spot, strike * 0.97), strike * 1.03), pm] : null;
  return lineChart(pts, mk, 1, `agent fair YES vs SOL spot (σ=${sigma}); dot = spot, pm-AMM price`);
}

// ---- render ----

const $ = (id: string) => document.getElementById(id)!;
const fmt = (raw: number) => (raw / 1e6).toFixed(2);

function render() {
  // keep typed amounts across re-renders
  const typed = new Map<string, string>();
  document.querySelectorAll<HTMLInputElement>("#markets input").forEach((i) => typed.set(i.id, i.value));
  if (document.activeElement instanceof HTMLInputElement) return;
  $("wallet").innerHTML = `
    <h2>Your burner wallet (devnet)</h2>
    <div class="row"><code>${acctLink(burner.publicKey.toBase58(), burner.publicKey.toBase58())}</code></div>
    <div class="row">SOL <b>${bal.sol.toFixed(4)}</b> · mUSDC <b>${fmt(bal.usdc)}</b>
      <button id="fund">Get 1,000 mUSDC + gas from the faucet</button></div>
    <div class="msg">${msgs.get("wallet") ?? "Created in this browser. Test money only; 1 faucet claim per hour."}</div>`;
  $("fund").onclick = fundBurner;

  const now = Math.floor(Date.now() / 1000);
  $("markets").innerHTML =
    `<h2>Markets by the agent ${agentLog.agent ? acctLink(agentLog.agent) : ""}</h2><div class="grid">` +
    (markets.length === 0 ? `<div class="card dim">No markets found yet.</div>` : "") +
    markets
      .map(({ pda, acct, rec }) => {
        const key = pda.toBase58();
        const s = marketState(toRaw(acct), now);
        const yes = bal.tok.get(`${key}:yes`) ?? 0;
        const no = bal.tok.get(`${key}:no`) ?? 0;
        const live = !s.expired && !acct.resolved;
        const status = acct.resolved ? `resolved <b class="${s.winner === "yes" ? "yes-t" : "no-t"}">${s.winner?.toUpperCase()}</b>` : s.expired ? "expired, awaiting resolution" : `${Math.floor(s.secondsLeft / 60)}m ${s.secondsLeft % 60}s left`;
        const strike = rec?.strike;
        const fair = strike && spot && live ? fairYes(spot, strike, s.secondsLeft, rec!.sigmaAnnual) : null;
        const winBal = s.winner === "yes" ? yes : s.winner === "no" ? no : 0;
        return `<div class="card">
          <h3>${decodeName(acct.name)}</h3>
          <div class="dim">${acctLink(key)} · ${status}</div>
          <div class="row"><span class="big yes-t">YES ${(s.price * 100).toFixed(1)}%</span><span class="big no-t">NO ${((1 - s.price) * 100).toFixed(1)}%</span></div>
          <div class="dim">${fair !== null ? `agent fair YES ${(fair * 100).toFixed(1)}% · SOL $${spot!.toFixed(2)} (Jupiter)` : ""}${rec ? ` · strike source: ${rec.priceSource}` : ""}</div>
          ${liquidityChart(acct)}
          ${strike && live ? fairChart(strike, s.secondsLeft, rec!.sigmaAnnual, s.price) : ""}
          <div class="row">You hold: YES ${fmt(yes)} · NO ${fmt(no)}</div>
          ${
            live
              ? `<div class="row">mUSDC <input id="amt-${key}" type="number" min="1" value="5" />
                 <button class="yes" data-a="buy-yes" data-m="${key}">Buy YES</button>
                 <button class="no" data-a="buy-no" data-m="${key}">Buy NO</button></div>
                 <div class="row"><button data-a="sell-yes" data-m="${key}" ${yes < 1e5 ? "disabled" : ""}>Sell all YES</button>
                 <button data-a="sell-no" data-m="${key}" ${no < 1e5 ? "disabled" : ""}>Sell all NO</button></div>`
              : acct.resolved
                ? `<div class="row"><button data-a="claim" data-m="${key}" ${winBal > 0 ? "" : "disabled"}>Claim winnings</button></div>`
                : ""
          }
          <div class="msg">${msgs.get(key) ?? ""}</div>
        </div>`;
      })
      .join("") +
    `</div>`;

  typed.forEach((v, id) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) el.value = v;
  });
  document.querySelectorAll<HTMLButtonElement>("#markets button[data-a]").forEach((b) => {
    b.onclick = () => {
      const pda = new PublicKey(b.dataset.m!);
      const key = b.dataset.m!;
      const usdc = Math.floor(Number((document.getElementById(`amt-${key}`) as HTMLInputElement | null)?.value ?? 0) * 1e6);
      b.disabled = true;
      switch (b.dataset.a) {
        case "buy-yes":
          return trade(pda, "usdcToYes", usdc);
        case "buy-no":
          return trade(pda, "usdcToNo", usdc);
        case "sell-yes":
          return trade(pda, "yesToUsdc", bal.tok.get(`${key}:yes`) ?? 0);
        case "sell-no":
          return trade(pda, "noToUsdc", bal.tok.get(`${key}:no`) ?? 0);
        case "claim":
          return claim(pda);
      }
    };
  });

  $("logmeta").innerHTML = agentLog.exportedAt
    ? `Snapshot exported by the agent at ${agentLog.exportedAt} (static file, updated on each deploy). Every row links its devnet transaction.`
    : "No agent log snapshot found.";
  const rows = agentLog.actions
    .filter((a) => a.sig)
    .slice(-60)
    .reverse()
    .map((a) => {
      const what =
        a.type === "swap"
          ? `${a.direction} ${fmt(Number(a.amountIn))} → ~${fmt(Number(a.expectedOut))} (pm ${(Number(a.pmPriceYes) * 100).toFixed(1)}%, fair ${(Number((a.proposal as { fair?: number })?.fair ?? 0) * 100).toFixed(1)}%, by ${a.decider})`
          : a.type === "create"
            ? `create "${a.name}" seed ${a.seedUsdc} mUSDC, SOL $${Number(a.spot).toFixed(3)} (${a.source})`
            : a.type === "resolve"
              ? `resolve ${String(a.side).toUpperCase()}: SOL $${Number(a.spot).toFixed(3)} vs strike $${a.strike} (${a.source})`
              : String(a.type);
      return `<tr><td>${String(a.ts).slice(5, 19).replace("T", " ")}Z</td><td>${a.type}</td><td>${what}</td><td>${txLink(String(a.sig))}</td></tr>`;
    })
    .join("");
  $("log").innerHTML = `<table><tr><th>time</th><th>action</th><th>detail</th><th>tx</th></tr>${rows}</table>`;
}

async function refresh() {
  try {
    await Promise.all([loadMarkets(), loadSpot()]);
    await loadBalances();
  } catch (e) {
    msgs.set("wallet", `RPC: ${errText(e)} (public devnet RPC is rate-limited; it will retry)`);
  }
  render();
}

(async () => {
  render();
  await loadAgentLog();
  await refresh();
  setInterval(() => {
    if (!document.hidden) refresh();
  }, POLL_MS);
  setInterval(() => {
    if (!document.hidden) render();
  }, 5_000);
})();
