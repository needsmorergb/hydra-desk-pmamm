import type { Direction } from "../../../shared/pmamm";

export type RectSnapshot = { left: number; top: number; width: number; height: number };

export type PmAmmFxEvent =
  | { type: "market:state"; yesProb: number; liveCount: number; resolvedMap: Record<string, "yes" | "no" | null>; spotDelta?: number; tauNow?: number }
  | { type: "poll:start" }
  | { type: "poll:ok"; spot: number | null }
  | { type: "poll:error" }
  | { type: "tx:pending"; key: string; kind: "faucet" | "buy-yes" | "buy-no" | "sell-yes" | "sell-no" | "claim" | "create" | "resolve" }
  | { type: "tx:failed"; key: string }
  | { type: "faucet:funded"; usdcAmount: number; solAmount: number; originRect?: RectSnapshot }
  | { type: "trade:confirmed"; marketPda: string; dir: Direction; amountRaw: number; priceAfter: number; originRect?: RectSnapshot }
  | { type: "market:resolved"; marketPda: string; winner: "yes" | "no" }
  | { type: "market:claimed"; marketPda: string; winner: "yes" | "no" | null; originRect?: RectSnapshot }
  | { type: "dom:rendered" };

export function emitFx(detail: PmAmmFxEvent): void {
  window.dispatchEvent(new CustomEvent<PmAmmFxEvent>("pmamm:fx", { detail }));
}
