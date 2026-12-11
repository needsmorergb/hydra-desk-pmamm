import { ExternalLink, RefreshCw, Trophy } from "lucide-react";
import { useArena } from "../hooks/useArenaLeaderboard";
import { ARENA_PRIZE_SLOTS, PODIUM, fmtSignedUsd, type ArenaLeaderboardEntry } from "../lib/arena";
import { formatSignedPct, shortAddr, solscanAcct } from "../lib/format";

const TABLE_LIMIT = 50;

const who = (e: ArenaLeaderboardEntry) => (e.handle ? `@${e.handle}` : shortAddr(e.wallet, 4, 4));
const pnlCls = (v: number) => (v > 0 ? "text-yes" : v < 0 ? "text-no" : "text-fg");
const winRate = (e: ArenaLeaderboardEntry) => (e.resolvedBets > 0 ? `${Math.round(e.winRatePct)}%` : "--");

function WalletLink({ wallet, className = "" }: { wallet: string; className?: string }) {
  return (
    <a
      href={solscanAcct(wallet)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Wallet ${wallet} on Solscan`}
      className={`inline-flex min-h-8 items-center gap-1 text-[12.5px] text-accent-hi hover:underline ${className}`}
    >
      Solscan <ExternalLink size={12} aria-hidden />
    </a>
  );
}

function StreakBadge({ n }: { n: number }) {
  if (n < 2) return null;
  return (
    <span className="num inline-flex items-center gap-0.5 rounded-full border border-[#ffb347]/40 bg-[#ffb347]/10 px-2 py-px text-[12px] tabular-nums text-[#ffb347]">
      <span aria-hidden>🔥</span>
      {n}
    </span>
  );
}

function PodiumCard({
  slot,
  e,
  mine,
  className = "",
}: {
  slot: (typeof PODIUM)[number];
  e: ArenaLeaderboardEntry | null;
  mine: boolean;
  className?: string;
}) {
  const ctx = useArena();
  const first = slot.rank === 1;
  const ring = { borderColor: `${slot.color}${e ? "8c" : "40"}`, boxShadow: e ? `0 0 36px -10px ${slot.color}` : undefined };
  return (
    <li
      className={`card relative flex min-w-0 flex-col items-center px-4 text-center ${first ? "py-6 sm:-translate-y-4" : "py-5"} ${
        mine ? "ring-2 ring-accent" : ""
      } ${className}`}
      style={ring}
    >
      <span
        className="num flex size-12 items-center justify-center rounded-full border-2 text-[18px] font-bold tabular-nums"
        style={{ color: slot.color, borderColor: slot.color, background: `${slot.color}1a` }}
      >
        <span className="sr-only">Rank </span>#{slot.rank}
      </span>
      <span className="mt-1 text-[11px] font-bold tracking-[0.14em]" style={{ color: slot.color }}>
        {slot.label}
      </span>
      {e ? (
        <>
          <p className="mt-2 w-full truncate text-[17px] font-semibold text-fg" title={e.wallet}>
            {who(e)}
            {mine && <span className="ml-1 text-[12px] font-medium text-accent-hi">(you)</span>}
          </p>
          <span
            className="mt-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold tracking-[0.12em]"
            style={{ color: slot.color, borderColor: `${slot.color}80`, background: `${slot.color}14` }}
          >
            HYDRA ACCESS PRIZE
          </span>
          <p className={`num mt-3 text-[28px] font-bold leading-none tabular-nums ${pnlCls(e.netPnlUsdc)}`}>
            {fmtSignedUsd(e.netPnlUsdc)}
          </p>
          <p className="mt-1 text-[12px] text-fg-faint">net P&amp;L · test mUSDC</p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[13px] text-fg-muted">
            <span>
              ROI <span className={`num tabular-nums ${pnlCls(e.roiPct)}`}>{formatSignedPct(e.roiPct)}</span>
            </span>
            <span>
              <span className="num tabular-nums text-fg">
                {e.wins}/{e.totalBets}
              </span>{" "}
              wins
            </span>
            <StreakBadge n={e.currentStreak} />
          </div>
          <WalletLink wallet={e.wallet} className="mt-2" />
        </>
      ) : (
        <>
          <p className="mt-2 text-[12px] font-bold tracking-[0.14em] text-fg-faint">UNCLAIMED PRIZE SLOT</p>
          <p className="mt-1 text-[15px] font-semibold text-fg">Slot #{slot.rank} Open</p>
          <p className="mt-1 text-[13px] text-fg-muted">Bet free devnet mUSDC to take the {first ? "crown" : "spot"}.</p>
          <button
            type="button"
            onClick={ctx?.showRace}
            className="hx-press btn-electric mt-4 min-h-11 rounded-[10px] px-4 text-[13.5px] sm:min-h-10"
          >
            Enter Hourly Race →
          </button>
        </>
      )}
    </li>
  );
}

function RestTable({ rows, wallet }: { rows: ArenaLeaderboardEntry[]; wallet: string }) {
  const th = "px-3 py-2 text-left text-[11.5px] font-medium tracking-[0.04em] text-fg-faint";
  return (
    <>
      {/* desktop table */}
      <div className="card mt-3 hidden overflow-hidden md:block">
        <table className="w-full border-collapse text-[13.5px]">
          <caption className="sr-only">Ranks 4 to {TABLE_LIMIT}</caption>
          <thead className="border-b border-line">
            <tr>
              <th scope="col" className={th}>RANK</th>
              <th scope="col" className={th}>PLAYER</th>
              <th scope="col" className={`${th} text-right`}>NET P&amp;L</th>
              <th scope="col" className={`${th} text-right`}>ROI</th>
              <th scope="col" className={`${th} text-right`}>WIN RATE</th>
              <th scope="col" className={`${th} text-right`}>STREAK</th>
              <th scope="col" className={`${th} text-right`}>BETS</th>
              <th scope="col" className={`${th} text-right`}>WALLET</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => {
              const mine = e.wallet === wallet;
              return (
                <tr
                  key={e.wallet}
                  aria-current={mine ? "true" : undefined}
                  className={`border-b border-line last:border-0 ${mine ? "bg-accent/12 shadow-[inset_3px_0_0_var(--color-accent)]" : ""}`}
                >
                  <td className="num px-3 py-2.5 tabular-nums text-fg-muted">#{e.rank}</td>
                  <td className="max-w-[260px] truncate px-3 py-2.5 font-medium text-fg" title={e.wallet}>
                    {who(e)}
                    {mine && <span className="ml-1 text-[12px] text-accent-hi">(you)</span>}
                  </td>
                  <td className={`num px-3 py-2.5 text-right tabular-nums ${pnlCls(e.netPnlUsdc)}`}>{fmtSignedUsd(e.netPnlUsdc)}</td>
                  <td className="num px-3 py-2.5 text-right tabular-nums text-fg-muted">{formatSignedPct(e.roiPct)}</td>
                  <td className="num px-3 py-2.5 text-right tabular-nums text-fg-muted">{winRate(e)}</td>
                  <td className="px-3 py-2.5 text-right">
                    {e.currentStreak >= 2 ? <StreakBadge n={e.currentStreak} /> : <span className="text-fg-faint">--</span>}
                  </td>
                  <td className="num px-3 py-2.5 text-right tabular-nums text-fg-muted">{e.totalBets}</td>
                  <td className="px-3 py-2.5 text-right">
                    <WalletLink wallet={e.wallet} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* mobile cards */}
      <ol className="mt-3 flex flex-col gap-2 md:hidden">
        {rows.map((e) => {
          const mine = e.wallet === wallet;
          return (
            <li
              key={e.wallet}
              aria-current={mine ? "true" : undefined}
              className={`card min-w-0 px-3 py-2.5 ${mine ? "border-accent bg-accent/10" : ""}`}
            >
              <div className="flex items-center gap-3">
                <span className="num w-9 shrink-0 text-[14px] font-semibold tabular-nums text-fg-muted">#{e.rank}</span>
                <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium text-fg" title={e.wallet}>
                  {who(e)}
                  {mine && <span className="ml-1 text-[12px] text-accent-hi">(you)</span>}
                </span>
                <span className={`num shrink-0 text-[15px] font-semibold tabular-nums ${pnlCls(e.netPnlUsdc)}`}>
                  {fmtSignedUsd(e.netPnlUsdc)}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-12 text-[12.5px] text-fg-muted">
                <span>
                  ROI <span className="num tabular-nums">{formatSignedPct(e.roiPct)}</span>
                </span>
                <span>
                  Win <span className="num tabular-nums">{winRate(e)}</span>
                </span>
                <span>
                  <span className="num tabular-nums">{e.totalBets}</span> bets
                </span>
                <StreakBadge n={e.currentStreak} />
                <WalletLink wallet={e.wallet} className="ml-auto" />
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** Weekly leaderboard: Top-3 Hydra Access podium, the prize cutoff, then ranks 4–50. */
export function LeaderboardView() {
  const ctx = useArena();
  if (!ctx) return null;
  const { arena } = ctx;
  const { board, wallet } = arena;
  const byRank = new Map(board.entries.map((e) => [e.rank, e]));
  const rest = board.entries.filter((e) => e.rank > ARENA_PRIZE_SLOTS && e.rank <= TABLE_LIMIT);
  const meBelow = arena.me && arena.me.rank > TABLE_LIMIT ? arena.me : null;
  // desktop shows #2 | #1 | #3; mobile stacks 1, 2, 3
  const order = [PODIUM[1], PODIUM[0], PODIUM[2]];
  const orderCls = ["order-2 sm:order-1", "order-1 sm:order-2", "order-3"];

  return (
    <section aria-labelledby="arena-board-title" className="mx-auto max-w-[1280px] px-4 pb-8 pt-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 id="arena-board-title" className="flex items-center gap-2 text-[20px] font-bold sm:text-[22px]">
            <Trophy size={20} aria-hidden className="text-[#a6d2f9]" /> Weekly Leaderboard
          </h2>
          <p className="mt-0.5 text-[13px] text-fg-muted">
            Season {board.season.seasonNumber} · ranked by net P&amp;L on Hourly Race bets · Solana devnet test mUSDC
          </p>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-fg-faint">
          <span>
            {arena.source === "api"
              ? `${board.totalPlayers} ${board.totalPlayers === 1 ? "player" : "players"} · ${board.totalBets} bets`
              : arena.source === "local"
                ? "Live board not reachable yet"
                : "Loading…"}
          </span>
          <button
            type="button"
            onClick={() => void arena.refresh()}
            aria-label="Refresh leaderboard"
            className="hx-press flex size-9 items-center justify-center rounded-[8px] border border-line text-fg-muted hover:text-fg"
          >
            <RefreshCw size={14} aria-hidden />
          </button>
        </div>
      </div>

      {!board.enabled && (
        <p className="card mt-3 px-4 py-3 text-[13.5px] text-fg-muted">
          The leaderboard is paused right now. Race bets still settle on devnet; ranks return when it reopens.
        </p>
      )}

      <ol aria-label="Top 3 podium" className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end sm:pt-4">
        {order.map((slot, i) => {
          const e = byRank.get(slot.rank) ?? null;
          return (
            <PodiumCard key={slot.rank} slot={slot} e={e} mine={!!e && e.wallet === wallet} className={orderCls[i]} />
          );
        })}
      </ol>

      <div className="arena-cutoff mt-6" role="separator" aria-label="Top 3 win Hydra Access">
        <span className="shrink-0">▲ TOP 3 WIN HYDRA ACCESS ▲</span>
      </div>

      {rest.length > 0 ? (
        <RestTable rows={rest} wallet={wallet} />
      ) : (
        <p className="mt-4 text-center text-[13px] text-fg-muted">
          {board.entries.length === 0
            ? "No ranked players yet this season. Your first race bet puts you on the board."
            : "Ranks #4 and below fill in as more players bet."}
        </p>
      )}
      {meBelow && (
        <p className="card mt-3 border-accent bg-accent/10 px-4 py-2.5 text-[13.5px] text-fg">
          You: <span className="num tabular-nums">#{meBelow.rank}</span> ·{" "}
          <span className={`num tabular-nums ${pnlCls(meBelow.netPnlUsdc)}`}>{fmtSignedUsd(meBelow.netPnlUsdc)}</span>
        </p>
      )}
    </section>
  );
}
