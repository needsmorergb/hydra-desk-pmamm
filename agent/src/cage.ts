import { cfg } from "./config";
import type { RawMarket } from "../../shared/pmamm";
import { cage as cageCore, type CageResult, type Order, type Proposal } from "../../shared/desk";

export type { CageResult, Order };

/**
 * Deterministic risk cage, with the limits from config. The rule itself lives in
 * shared/desk.ts so the backtest runs exactly the same code.
 */
export function cage(p: Proposal, m: RawMarket, openUsdc: number, holding: { yes: number; no: number }): CageResult {
  return cageCore(p, m, openUsdc, holding, cfg);
}
