import { useState } from "react";
import { ChevronDown, Trophy } from "lucide-react";
import { useArena } from "../hooks/useArenaLeaderboard";

export const ARENA_RULES =
  "Play free devnet races with $1,000 test mUSDC. Every bet is verified on-chain on Solana devnet. Automated Hydra/bot wallets are excluded. Claim your @handle with a 1-click wallet signature so Top 3 can prove ownership and claim Hydra Access when the 7-day season closes.";

/** Season strip: what's at stake, the live countdown, the rules and one jump button. */
export function ArenaBanner({ onLeaderboard }: { onLeaderboard: boolean }) {
  const ctx = useArena();
  const [open, setOpen] = useState(false);
  if (!ctx) return null;
  const { arena } = ctx;
  const { season } = arena.board;
  return (
    <section aria-label="Weekly arena season" className="card-arena arena-gold px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#a6d2f9]/50 bg-[#a6d2f9]/10 text-[#a6d2f9]">
            <Trophy size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-[13.5px] font-bold tracking-[0.06em] text-[#a6d2f9] sm:text-[14px]">
              SEASON {season.seasonNumber} · TOP 3 WIN HYDRA ACCESS
            </p>
            <p className="text-[12.5px] text-fg-muted">
              <span className="num font-semibold text-fg tabular-nums">{arena.seasonLeft}</span> left
              {arena.board.totalPlayers > 0 && (
                <>
                  {" "}
                  · <span className="num tabular-nums">{arena.board.totalPlayers}</span>{" "}
                  {arena.board.totalPlayers === 1 ? "player" : "players"}
                </>
              )}
            </p>
          </div>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <button
            type="button"
            aria-expanded={open}
            aria-controls="arena-rules"
            onClick={() => setOpen((v) => !v)}
            className="hx-press inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-[10px] border border-line px-3 text-[13px] font-medium text-fg-muted hover:text-fg sm:min-h-9 sm:flex-none"
          >
            How Top 3 win
            <ChevronDown size={14} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onLeaderboard ? ctx.showRace : ctx.showLeaderboard}
            className="hx-press btn-electric inline-flex min-h-11 flex-1 items-center justify-center rounded-[10px] px-4 text-[13.5px] sm:min-h-9 sm:flex-none"
          >
            {onLeaderboard ? "Play Race →" : "View Podium →"}
          </button>
        </div>
      </div>
      <p id="arena-rules" hidden={!open} className="mt-3 border-t border-line pt-3 text-[13px] leading-relaxed text-fg-muted">
        {ARENA_RULES}
      </p>
    </section>
  );
}
