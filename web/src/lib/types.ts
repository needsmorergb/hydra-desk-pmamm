import type { PublicKey } from "@solana/web3.js";
import type { MarketAccount } from "@pm-amm/sdk";
import type { Direction } from "../../../shared/pmamm";

export type { Direction };

/** One market as recorded by the agent snapshot or created by this browser. */
export interface MarketRecord {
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

/** One row of the agent's action log (`web/public/agent-log.json`). Loose on purpose. */
export type AgentAction = Record<string, unknown> & {
  ts?: string;
  type?: string;
  market?: string;
  sig?: string;
};

export interface AgentLog {
  agent: string;
  exportedAt: string;
  markets: MarketRecord[];
  actions: AgentAction[];
}

export type UserTxType = "faucet" | "swap" | "claim" | "create" | "resolve" | "claim-lp-residuals";

/** A transaction this browser's burner signed, kept in localStorage. */
export interface UserTxRecord {
  ts: string;
  type: UserTxType;
  marketPda?: string;
  direction?: Direction;
  amountIn?: number;
  expectedOut?: number;
  detail?: string;
  sig: string;
}

export type MarketOrigin = "agent" | "sandbox" | "external";

export interface LoadedMarket {
  pda: PublicKey;
  /** base58 of `pda`, precomputed for keys and lookups */
  key: string;
  acct: MarketAccount;
  rec?: MarketRecord;
  origin: MarketOrigin;
}

/** Burner balances in raw 6-dp units (SOL in whole SOL). */
export interface Balances {
  sol: number;
  usdc: number;
  /** `${marketPda}:yes` / `${marketPda}:no` → raw token units */
  tok: Record<string, number>;
}

/** Receipt for the most recent confirmed trade, for a receipt card/modal. */
export interface TradeReceiptData {
  sig: string;
  ts: string;
  marketPda: string;
  marketName: string;
  direction: Direction;
  side: "yes" | "no";
  isBuy: boolean;
  /** raw 6-dp units in */
  amountIn: number;
  /** raw 6-dp units expected out (quoted before signing) */
  expectedOut: number;
  /** raw 6-dp min out sent to the program */
  minOut: number;
  /** raw 6-dp fee */
  fee: number;
  priceBefore: number;
  priceAfter: number;
  autoFunded: boolean;
}

export type ToastKind = "ok" | "err" | "info";

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  sub?: string;
  sig?: string;
}

export type SyncStatus = "syncing" | "live" | "error";

/**
 * Per-action busy flags. Keys: `faucet`, `create-sandbox`, `trade:<pda>`,
 * `resolve:<pda>`, `claim:<pda>`, `claim-lp:<pda>`.
 */
export type ActionBusyMap = Record<string, boolean>;

export type ActionKey =
  | "faucet"
  | "create-sandbox"
  | `trade:${string}`
  | `resolve:${string}`
  | `claim:${string}`
  | `claim-lp:${string}`;

/** Result of an action call; never throws to the UI. */
export type ActionResult =
  | { ok: true; sig: string }
  | { ok: false; reason: "busy" | "validation" | "unfunded" | "failed"; message: string };
