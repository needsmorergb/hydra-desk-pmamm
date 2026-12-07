import fs from "node:fs";
import path from "node:path";
import { cfg } from "./config";

/**
 * Append-only action log (JSON lines). Every on-chain action records its
 * signature. Contains only public data (pubkeys, signatures, prices).
 */
export const LOG_FILE = () => path.join(cfg.dataDir, "actions.jsonl");

export function logAction(entry: Record<string, unknown>) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const line = { ts: new Date().toISOString(), ...entry };
  fs.appendFileSync(LOG_FILE(), JSON.stringify(line) + "\n");
  console.log(JSON.stringify(line));
}

export function readLog(): Record<string, unknown>[] {
  if (!fs.existsSync(LOG_FILE())) return [];
  return fs
    .readFileSync(LOG_FILE(), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

/** Markets this agent created, with the strike and price source behind them. */
export interface MarketRecord {
  marketId: number;
  marketPda: string;
  name: string;
  strike: number;
  spotAtCreate: number;
  priceSource: string;
  endTs: number;
  sigmaAnnual: number;
  initialPriceBps: number;
  seedUsdc: number;
  createSig: string;
  resolved?: { side: "yes" | "no"; spot: number; source: string; at: string; sig: string };
}

const MARKETS_FILE = () => path.join(cfg.dataDir, "markets.json");

export function readMarkets(): MarketRecord[] {
  if (!fs.existsSync(MARKETS_FILE())) return [];
  return JSON.parse(fs.readFileSync(MARKETS_FILE(), "utf8"));
}

export function writeMarkets(ms: MarketRecord[]) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  fs.writeFileSync(MARKETS_FILE(), JSON.stringify(ms, null, 2) + "\n");
}
