import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import { cfg } from "./config";
import { RawMarket } from "../../shared/pmamm";

export function loadKeypair(): Keypair {
  if (!fs.existsSync(cfg.keypairPath)) {
    throw new Error(`no keypair at ${cfg.keypairPath}; run: pnpm agent keygen`);
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(cfg.keypairPath, "utf8"))));
}

export function keygen(): Keypair {
  if (fs.existsSync(cfg.keypairPath)) {
    const kp = loadKeypair();
    console.log(`keypair exists: ${kp.publicKey.toBase58()}`);
    return kp;
  }
  fs.mkdirSync(path.dirname(cfg.keypairPath), { recursive: true });
  const kp = Keypair.generate();
  fs.writeFileSync(cfg.keypairPath, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  console.log(`created ${cfg.keypairPath} (devnet only, git-ignored): ${kp.publicKey.toBase58()}`);
  return kp;
}

export function connect() {
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const kp = loadKeypair();
  const provider = new AnchorProvider(connection, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, cfg.programId, cfg.usdcMint);
  return { connection, kp, client };
}

export function toRaw(m: MarketAccount): RawMarket {
  return {
    lZero: i80f48ToNumber(m.lZero),
    reserveYes: i80f48ToNumber(m.reserveYes),
    reserveNo: i80f48ToNumber(m.reserveNo),
    endTs: m.endTs.toNumber(),
    lastAccrualTs: m.lastAccrualTs.toNumber(),
    resolved: m.resolved,
    winningSide: m.winningSide,
  };
}

async function tokenBal(connection: Connection, mint: PublicKey, owner: PublicKey): Promise<number> {
  try {
    const b = await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner));
    return Number(b.value.amount); // raw units
  } catch {
    return 0;
  }
}

export async function balances(connection: Connection, client: PmAmmClient, owner: PublicKey, market?: PublicKey) {
  const sol = (await connection.getBalance(owner)) / 1e9;
  const usdc = await tokenBal(connection, cfg.usdcMint, owner);
  if (!market) return { sol, usdc, yes: 0, no: 0 };
  const yes = await tokenBal(connection, client.yesMint(market), owner);
  const no = await tokenBal(connection, client.noMint(market), owner);
  return { sol, usdc, yes, no };
}

export async function faucet(owner: PublicKey) {
  const res = await fetch(cfg.faucetUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: owner.toBase58() }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    signature?: string;
    usdcAmount?: number;
    solAmount?: number;
    mint?: string;
    error?: string;
    message?: string;
  };
  if (!res.ok || body.ok === false) {
    throw new Error(`faucet ${res.status}: ${body.message ?? body.error ?? "refused"} (retry-after ${res.headers.get("retry-after")})`);
  }
  return body;
}
