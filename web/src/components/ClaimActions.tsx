import { Loader2 } from "lucide-react";
import type { PmAmmState } from "../hooks/usePmAmm";
import type { LoadedMarket } from "../lib/types";

export interface SettledHoldings {
  winner: "yes" | "no" | null;
  /** this browser's wallet created the market */
  own: boolean;
  winHeld: number;
  loseHeld: number;
  canClaim: boolean;
  canWithdraw: boolean;
}

/** What this browser's wallet can still do on a settled market. One read for the ticket and the settled list. */
export function settledHoldings(pm: PmAmmState, market: LoadedMarket): SettledHoldings {
  const key = market.key;
  const winner = market.acct.winningSide === 1 ? "yes" : market.acct.winningSide === 2 ? "no" : null;
  const own = market.acct.authority.toBase58() === pm.burnerAddress;
  const winHeld = winner ? (pm.balances.tok[`${key}:${winner}`] ?? 0) : 0;
  const loseHeld = winner ? (pm.balances.tok[`${key}:${winner === "yes" ? "no" : "yes"}`] ?? 0) : 0;
  return { winner, own, winHeld, loseHeld, canClaim: winHeld > 0, canWithdraw: own && !pm.claimedLpSet.has(key) };
}

/**
 * The one "Claim Winnings" / "Withdraw Remaining LP" button pair, used by the order
 * ticket's settled panel and by the Past Bot Markets cards.
 */
export function ClaimActions({ pm, market, compact = false }: { pm: PmAmmState; market: LoadedMarket; compact?: boolean }) {
  const key = market.key;
  const { canClaim, canWithdraw } = settledHoldings(pm, market);
  const claiming = !!pm.busy[`claim:${key}`];
  const withdrawing = !!pm.busy[`claim-lp:${key}`];
  if (!canClaim && !canWithdraw) return null;
  const h = compact ? "min-h-10 text-[13.5px]" : "min-h-12 text-[15px]";
  return (
    <div className={compact ? "flex flex-wrap gap-2" : "space-y-3"}>
      {canClaim && (
        <button
          type="button"
          onClick={() => void pm.claimWinnings(key)}
          disabled={claiming}
          aria-busy={claiming}
          className={`flex items-center justify-center gap-2 rounded-[10px] bg-yes px-4 font-semibold text-ground ${h} ${
            compact ? "" : "w-full"
          } ${claiming ? "cursor-not-allowed opacity-50" : "hover:opacity-90"}`}
        >
          {claiming && <Loader2 size={16} aria-hidden className="animate-spin" />}
          {claiming ? "Confirming on Solana devnet…" : "Claim Winnings"}
        </button>
      )}
      {canWithdraw && (
        <button
          type="button"
          onClick={() => void pm.claimLpResiduals(key)}
          disabled={withdrawing}
          aria-busy={withdrawing}
          className={`flex items-center justify-center gap-2 rounded-[10px] border border-line-strong bg-raised px-4 font-medium text-fg ${h} ${
            compact ? "" : "w-full"
          } ${withdrawing ? "cursor-not-allowed opacity-50" : "hover:border-accent"}`}
        >
          {withdrawing && <Loader2 size={16} aria-hidden className="animate-spin" />}
          {withdrawing ? "Withdrawing on Solana devnet…" : "Withdraw Remaining LP"}
        </button>
      )}
    </div>
  );
}
