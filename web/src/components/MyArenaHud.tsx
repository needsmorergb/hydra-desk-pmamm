import { useState, type FormEvent, type ReactNode } from "react";
import { AtSign, PenLine, Share2 } from "lucide-react";
import { useArena } from "../hooks/useArenaLeaderboard";
import { PODIUM, fmtSignedUsd } from "../lib/arena";
import { shortAddr } from "../lib/format";

function Stat({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`well min-w-0 px-3 py-2 ${className}`}>
      <dt className="text-[11.5px] font-medium tracking-[0.04em] text-fg-faint">{label}</dt>
      <dd className="mt-0.5 min-w-0 text-[15px] font-semibold text-fg">{children}</dd>
    </div>
  );
}

function RankPill({ rank }: { rank: number | null }) {
  if (rank === null) return <span className="text-fg-muted">Unranked</span>;
  const p = PODIUM.find((x) => x.rank === rank);
  if (!p) return <span className="num tabular-nums">#{rank}</span>;
  return (
    <span
      className="num inline-flex items-center gap-1 rounded-full border px-2 py-px text-[13.5px] tabular-nums"
      style={{ color: p.color, borderColor: `${p.color}80`, background: `${p.color}1a` }}
    >
      <span aria-hidden>{p.medal}</span>#{rank}
    </span>
  );
}

/** Inline Ed25519 `@handle` claim, signed by the browser's play wallet. */
function HandleClaim({ onDone }: { onDone: () => void }) {
  const ctx = useArena();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!ctx) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const r = await ctx.arena.claimHandle(text);
    setBusy(false);
    if (r.ok) onDone();
    else setErr(r.error);
  };
  return (
    <form onSubmit={submit} className="mt-2 flex flex-col gap-1.5" noValidate>
      <div className="flex gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-1 rounded-[8px] border border-line bg-surface px-2 focus-within:border-accent">
          <AtSign size={14} aria-hidden className="shrink-0 text-fg-faint" />
          <span className="sr-only">Handle</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={21}
            autoComplete="off"
            spellCheck={false}
            placeholder="your_handle"
            aria-invalid={!!err}
            aria-describedby="arena-handle-help"
            className="min-h-10 w-full min-w-0 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg-faint"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="hx-press btn-electric min-h-10 shrink-0 rounded-[8px] px-3 text-[13px] disabled:opacity-60"
        >
          {busy ? "Signing…" : "Sign & claim"}
        </button>
      </div>
      <p id="arena-handle-help" role={err ? "alert" : undefined} className={`text-[12px] ${err ? "text-warn" : "text-fg-faint"}`}>
        {err ?? "2–20 letters, numbers or _. Signed by your play wallet; no transaction, no fee."}
      </p>
    </form>
  );
}

/** The player's own arena line: who, rank, P&L, streak, distance to Top 3, share. */
export function MyArenaHud() {
  const ctx = useArena();
  const [claiming, setClaiming] = useState(false);
  if (!ctx) return null;
  const { arena } = ctx;
  const { me, third, handle } = arena;

  let distance: ReactNode;
  if (me?.inPrizeZone) {
    distance = <span className="text-[#a6d2f9]">🏆 IN HYDRA ACCESS ZONE!</span>;
  } else if (me && third) {
    const gap = third.netPnlUsdc - me.netPnlUsdc;
    distance =
      gap > 0 ? (
        <span>
          <span className="num tabular-nums">{fmtSignedUsd(gap).replace(/^\+/, "")}</span> behind #3
        </span>
      ) : (
        <span>Tied with #3: win your next race</span>
      );
  } else if (me) {
    distance = <span className="text-[#a6d2f9]">A Top 3 slot is open</span>;
  } else {
    distance = <span className="text-fg-muted">Place a race bet to get ranked</span>;
  }

  const pnl = me ? me.netPnlUsdc : null;
  const streak = me?.currentStreak ?? 0;
  return (
    <section aria-label="Your arena standing" className="card px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11.5px] font-medium tracking-[0.04em] text-fg-faint">YOU · SEASON {arena.board.season.seasonNumber}</p>
          <p className="truncate text-[16px] font-semibold text-fg">
            {handle ? `@${handle}` : <span className="num">{shortAddr(arena.wallet, 4, 4)}</span>}
          </p>
          {!handle && !claiming && (
            <button
              type="button"
              onClick={() => setClaiming(true)}
              className="mt-0.5 inline-flex min-h-8 items-center gap-1 text-[13px] font-medium text-accent-hi hover:underline"
            >
              <PenLine size={13} aria-hidden /> Claim @handle
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => ctx.openFlexCard(arena.rankCardSpec())}
          className="hx-press inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[10px] border border-[#a6d2f9]/50 bg-[#a6d2f9]/10 px-3 text-[13px] font-semibold text-[#a6d2f9] hover:bg-[#a6d2f9]/15 sm:min-h-9"
        >
          <Share2 size={14} aria-hidden /> Share Flex Card
        </button>
      </div>
      {!handle && claiming && <HandleClaim onDone={() => setClaiming(false)} />}
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="RANK">
          <RankPill rank={me?.rank ?? null} />
        </Stat>
        <Stat label="NET P&L">
          <span className={`num tabular-nums ${pnl === null ? "text-fg-muted" : pnl > 0 ? "text-yes" : pnl < 0 ? "text-no" : ""}`}>
            {pnl === null ? "--" : fmtSignedUsd(pnl)}
          </span>
        </Stat>
        <Stat label="STREAK">
          {streak >= 2 ? (
            <span className="num inline-flex items-center gap-1 tabular-nums text-[#ffb347]">
              <span aria-hidden>🔥</span> {streak}
            </span>
          ) : (
            <span className="text-fg-muted">--</span>
          )}
        </Stat>
        <Stat label="TO TOP 3">
          <span className="block text-[13.5px] leading-snug">{distance}</span>
        </Stat>
      </dl>
    </section>
  );
}
