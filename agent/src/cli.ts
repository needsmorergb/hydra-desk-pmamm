import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { mapAnchorError, PmAmmClient } from "@pm-amm/sdk";
import { cfg, ROOT } from "./config";
import { connect, keygen, loadKeypair, faucet, balances, toRaw } from "./chain";
import { solSpot } from "./price";
import { logAction, readLog, readMarkets, writeMarkets, MarketRecord } from "./log";
import { deterministic, llm, llmEnabled, Observation, Proposal } from "./decide";
import { cage } from "./cage";
import { fairYes, marketState } from "../../shared/pmamm";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errText = (e: unknown) => {
  const m = mapAnchorError(e);
  return m ? `${m.name} (${m.code})` : (e as Error).message?.split("\n")[0] ?? String(e);
};

function hhmm(ts: number) {
  const d = new Date(ts * 1000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}Z`;
}

/** USDC the agent has put into a market net of sells (from its own log). */
function openUsdc(marketPda: string): number {
  let open = 0;
  for (const e of readLog()) {
    if (e.market !== marketPda || e.type !== "swap" || !e.sig) continue;
    const dir = String(e.direction);
    if (dir.startsWith("usdcTo")) open += Number(e.amountIn) / 1e6;
    else open -= Number(e.expectedOut) / 1e6;
  }
  return Math.max(open, 0);
}

async function cmdFaucet() {
  const kp = loadKeypair();
  const r = await faucet(kp.publicKey);
  logAction({ type: "faucet", wallet: kp.publicKey.toBase58(), sig: r.signature, amount: r.usdcAmount, sol: r.solAmount });
}

async function cmdStatus() {
  const { connection, kp, client } = connect();
  const b = await balances(connection, client, kp.publicKey);
  console.log(`wallet ${kp.publicKey.toBase58()}  SOL ${b.sol.toFixed(4)}  mUSDC ${(b.usdc / 1e6).toFixed(2)}`);
  for (const r of readMarkets()) {
    const m = await client.fetchMarket(new PublicKey(r.marketPda));
    if (!m) continue;
    const s = marketState(toRaw(m));
    console.log(`#${r.marketId} ${r.name}  YES ${(s.price * 100).toFixed(1)}%  left ${s.secondsLeft}s  resolved ${m.resolved}`);
  }
}

async function cmdCreate(minutes = cfg.marketMinutes) {
  const { client } = connect();
  const spot = await solSpot();
  const strike = Math.round(spot.price * (1 + cfg.strikeOffsetPct / 100) * 4) / 4; // nearest $0.25
  const durationSecs = Math.max(300, Math.round(minutes * 60));
  const endTs = Math.floor(Date.now() / 1000) + durationSecs;
  const fair = fairYes(spot.price, strike, durationSecs, cfg.sigmaAnnual);
  const initialPriceBps = Math.min(9900, Math.max(100, Math.round(fair * 10_000)));
  const name = `SOL > $${strike.toFixed(2)} at ${hhmm(endTs)}?`;
  const res = await client.send.createMarket({ name, durationSecs, initialPriceBps, depositUsdc: cfg.seedUsdc });
  const m = await client.fetchMarket(new PublicKey(res.marketPda));
  const rec: MarketRecord = {
    marketId: res.marketId,
    marketPda: res.marketPda,
    name,
    strike,
    spotAtCreate: spot.price,
    priceSource: spot.source,
    endTs: m ? m.endTs.toNumber() : endTs,
    sigmaAnnual: cfg.sigmaAnnual,
    initialPriceBps,
    seedUsdc: cfg.seedUsdc,
    createSig: res.signature,
  };
  writeMarkets([...readMarkets(), rec]);
  logAction({ type: "create", market: res.marketPda, marketId: res.marketId, name, strike, spot: spot.price, source: spot.source, spotAt: spot.at, fair, initialPriceBps, seedUsdc: cfg.seedUsdc, sig: res.signature });
  return rec;
}

async function execute(client: PmAmmClient, rec: MarketRecord, p: Proposal, decider: string, spot: { price: number; source: string }) {
  const market = new PublicKey(rec.marketPda);
  const m = await client.fetchMarket(market);
  if (!m) return;
  const raw = toRaw(m);
  const b = await balances(client.connection, client, client.walletPubkey(), market);
  const verdict = cage(p, raw, openUsdc(rec.marketPda), { yes: b.yes, no: b.no });
  const pm = marketState(raw).price;
  if (!verdict.ok) {
    if (p.action === "hold") {
      console.log(`hold ${rec.name} pm ${pm.toFixed(3)} fair ${p.fair?.toFixed(3)} spot ${spot.price.toFixed(3)}`);
      return;
    }
    logAction({ type: "skip", market: rec.marketPda, decider, proposal: p, pmPriceYes: pm, spot: spot.price, source: spot.source, sigmaAnnual: cfg.sigmaAnnual, cage: verdict.reason });
    return;
  }
  const o = verdict.order;
  try {
    const sig = await client.send.swap(market, o.direction, o.amountIn, o.minOutput);
    logAction({ type: "swap", market: rec.marketPda, decider, proposal: p, pmPriceYes: pm, spot: spot.price, source: spot.source, sigmaAnnual: cfg.sigmaAnnual, direction: o.direction, amountIn: o.amountIn, minOutput: o.minOutput, expectedOut: o.expectedOut, priceAfter: o.priceAfter, cageNotes: verdict.notes, sig });
  } catch (e) {
    logAction({ type: "swap-failed", market: rec.marketPda, decider, direction: o.direction, amountIn: o.amountIn, minOutput: o.minOutput, error: errText(e) });
  }
}

async function tick(client: PmAmmClient) {
  const now = Math.floor(Date.now() / 1000);
  const open = readMarkets().filter((r) => !r.resolved && r.endTs > now);
  if (open.length === 0) return;
  const spot = await solSpot();
  for (const rec of open) {
    const market = new PublicKey(rec.marketPda);
    const m = await client.fetchMarket(market);
    if (!m) continue;
    const s = marketState(toRaw(m));
    const b = await balances(client.connection, client, client.walletPubkey(), market);
    const obs: Observation = {
      marketPda: rec.marketPda,
      name: rec.name,
      strike: rec.strike,
      spot: spot.price,
      spotSource: spot.source,
      secondsLeft: s.secondsLeft,
      pmPriceYes: s.price,
      holdingYes: b.yes,
      holdingNo: b.no,
    };
    const useLlm = llmEnabled();
    const p = useLlm ? await llm(obs) : deterministic(obs);
    await execute(client, rec, p, useLlm ? `llm:${cfg.llm.model}` : "fair-value", spot);
  }
}

async function cmdResolve() {
  const { client } = connect();
  const recs = readMarkets();
  const now = Math.floor(Date.now() / 1000);
  for (const rec of recs) {
    if (rec.resolved || rec.endTs > now) continue;
    const market = new PublicKey(rec.marketPda);
    const m = await client.fetchMarket(market);
    if (!m) continue;
    // first price reading after expiry; trust-based (the agent is the market authority)
    const spot = await solSpot();
    const side: "yes" | "no" = spot.price > rec.strike ? "yes" : "no";
    if (!m.resolved) {
      try {
        const sig = await client.send.resolveMarket(market, side);
        rec.resolved = { side, spot: spot.price, source: spot.source, at: spot.at, sig };
        logAction({ type: "resolve", market: rec.marketPda, strike: rec.strike, spot: spot.price, source: spot.source, spotAt: spot.at, endTs: rec.endTs, lateBySecs: now - rec.endTs, side, sig });
      } catch (e) {
        logAction({ type: "resolve-failed", market: rec.marketPda, error: errText(e) });
        continue;
      }
    } else {
      const w = m.winningSide === 1 ? "yes" : "no";
      rec.resolved = { side: w, spot: NaN, source: "already-resolved", at: new Date().toISOString(), sig: "" };
    }
    writeMarkets(recs);
    const b = await balances(client.connection, client, client.walletPubkey(), market);
    if ((rec.resolved.side === "yes" ? b.yes : b.no) > 0) {
      try {
        const sig = await client.send.claimWinnings(market);
        logAction({ type: "claim", market: rec.marketPda, side: rec.resolved.side, tokens: rec.resolved.side === "yes" ? b.yes : b.no, sig });
      } catch (e) {
        logAction({ type: "claim-failed", market: rec.marketPda, error: errText(e) });
      }
    }
    try {
      const sig = await client.send.claimLpResiduals(market);
      logAction({ type: "claim-lp-residuals", market: rec.marketPda, sig });
    } catch (e) {
      logAction({ type: "claim-lp-residuals-failed", market: rec.marketPda, error: errText(e) });
    }
  }
  writeMarkets(recs);
}

async function cmdRun(once: boolean) {
  const { client } = connect();
  console.log(`agent ${client.walletPubkey().toBase58()} decider=${llmEnabled() ? "llm" : "fair-value"} loop=${cfg.loopSecs}s`);
  for (;;) {
    try {
      const now = Math.floor(Date.now() / 1000);
      const live = readMarkets().filter((r) => !r.resolved && r.endTs > now);
      if (live.length === 0 && process.env.AUTO_CREATE !== "0") await cmdCreate();
      await tick(client);
      await cmdResolve();
      exportLog();
    } catch (e) {
      console.error("tick error:", errText(e));
    }
    if (once) return;
    await sleep(cfg.loopSecs * 1000);
  }
}

/** Manual trade through the same cage (used for demos and the README proof). */
async function cmdTrade(args: string[]) {
  const [pda, action, side, amount] = args;
  if (!pda || !["buy", "sell"].includes(action) || !["yes", "no"].includes(side) || !amount) {
    throw new Error("usage: trade <marketPda> buy|sell yes|no <usdc|tokens>");
  }
  const { client } = connect();
  const rec = readMarkets().find((r) => r.marketPda === pda);
  if (!rec) throw new Error("not one of this agent's markets");
  const spot = await solSpot();
  const s = marketState(toRaw((await client.fetchMarket(new PublicKey(pda)))!));
  const fair = fairYes(spot.price, rec.strike, s.secondsLeft, cfg.sigmaAnnual);
  const p: Proposal =
    action === "buy"
      ? { action: "buy", side: side as "yes" | "no", usdc: Number(amount), fair, reason: "manual" }
      : { action: "sell", side: side as "yes" | "no", tokens: Math.floor(Number(amount) * 1e6), fair, reason: "manual" };
  await execute(client, rec, p, "manual", spot);
  exportLog();
}

/** Snapshot of public agent data for the static web page. */
function exportLog() {
  const out = path.join(ROOT, "..", "web", "public", "agent-log.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const kp = loadKeypair();
  fs.writeFileSync(
    out,
    JSON.stringify({ agent: kp.publicKey.toBase58(), exportedAt: new Date().toISOString(), markets: readMarkets(), actions: readLog().slice(-500) }, null, 1) + "\n",
  );
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "keygen":
      keygen();
      break;
    case "faucet":
      await cmdFaucet();
      break;
    case "status":
      await cmdStatus();
      break;
    case "create":
      await cmdCreate(rest[0] ? Number(rest[0]) : undefined);
      exportLog();
      break;
    case "run":
      await cmdRun(rest.includes("--once"));
      break;
    case "trade":
      await cmdTrade(rest);
      break;
    case "resolve":
      await cmdResolve();
      exportLog();
      break;
    case "export":
      exportLog();
      break;
    default:
      console.log("usage: pnpm agent keygen|faucet|status|create [minutes]|run [--once]|trade <pda> buy|sell yes|no <amt>|resolve|export");
      process.exit(cmd ? 1 : 0);
  }
}

main().catch((e) => {
  console.error(errText(e));
  process.exit(1);
});
