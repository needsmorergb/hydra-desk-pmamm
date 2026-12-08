import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Check, ChevronDown, Clock, Copy, ExternalLink, Trophy, Wallet, X } from "lucide-react";
import type { PmAmmState } from "../hooks/usePmAmm";
import { safeQuote } from "../hooks/usePmAmm";
import { usePmRace, type PmRaceState, type RaceItemView, type RaceLegView } from "../hooks/usePmRace";
import { fmtLeft, fmtShares, fmtUsd, formatSignedPct, solscanAcct, solscanTx } from "../lib/format";
import { copyText, fmtCents, fmtDollars, utcTime } from "../lib/marketView";
import {
  RACE_DEFAULT_RULES,
  formatCompactUsd,
  formatPriceUsd,
  formatScoutType,
  formatSourceLabel,
  formatUpdatedAgo,
  raceQuestion,
  type RaceStatus,
} from "../lib/raceTypes";
import { DESK_URL, RACE_SHARE_URL } from "../lib/solana";
import { TabList, panelId, tabId } from "./TabList";

const BET_CHIPS = [1, 5, 10, 25] as const;
const RAW = 1_000_000;

const STATUS_STYLE: Record<RaceStatus, { label: string; cls: string }> = {
  open: { label: "OPEN", cls: "border-yes/40 bg-yes/10 text-yes" },
  settling: { label: "SETTLING", cls: "border-warn/40 bg-warn/10 text-warn" },
  resolved: {
    label: "RESOLVED",
    cls: "border-accent/40 bg-accent/10 text-accent-hi",
  },
  cancelled: { label: "CANCELLED", cls: "border-no/40 bg-no/10 text-no" },
};

// ---------------------------------------------------------------- small parts

function StatusPill({ status }: { status: RaceStatus }) {
  const s = STATUS_STYLE[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold tracking-[0.08em] ${s.cls}`}
    >
      {s.label}
    </span>
  );
}

/** Full 44-char mint (never shortened) with a compact copy button. */
function MintLine({ mint, label = "Mint" }: { mint: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  if (!mint) return <span className="num text-[11.5px] text-fg-faint">{label}: --</span>;
  const onCopy = async () => {
    if (await copyText(mint)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };
  return (
    <span className="flex min-w-0 items-start gap-1.5 text-[11.5px] text-fg-faint">
      <span className="shrink-0">{label}:</span>
      <span className="num min-w-0 break-all text-fg-muted">{mint}</span>
      <button
        type="button"
        onClick={onCopy}
        aria-label={copied ? "Mint copied" : `Copy mint ${mint}`}
        title={copied ? "Copied" : "Copy mint"}
        className="shrink-0 rounded p-0.5 text-fg-faint hover:text-fg focus-visible:text-fg"
      >
        {copied ? <Check size={13} aria-hidden className="text-yes" /> : <Copy size={13} aria-hidden />}
      </button>
    </span>
  );
}

function TxLink({ sig, children }: { sig: string | null | undefined; children: ReactNode }) {
  if (!sig) return <span className="text-fg-faint">{children}: --</span>;
  return (
    <a
      href={solscanTx(sig)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-accent-hi hover:underline"
    >
      {children} <ExternalLink size={12} aria-hidden />
    </a>
  );
}

function AcctLink({ addr, children }: { addr: string | null | undefined; children: ReactNode }) {
  if (!addr) return <span className="text-fg-faint">{children}: --</span>;
  return (
    <a
      href={solscanAcct(addr)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-accent-hi hover:underline"
    >
      {children} <ExternalLink size={12} aria-hidden />
    </a>
  );
}

function ChangeText({ pct, className = "" }: { pct: number | null; className?: string }) {
  if (pct === null) return <span className={`num text-fg-faint ${className}`}>--</span>;
  const up = pct > 0;
  const down = pct < 0;
  return (
    <span className={`num font-semibold ${up ? "text-yes" : down ? "text-no" : "text-fg-muted"} ${className}`}>
      {up ? "▲ " : down ? "▼ " : ""}
      {formatSignedPct(pct, 2)}
    </span>
  );
}

function SourceBadge({ src }: { src: Parameters<typeof formatSourceLabel>[0] }) {
  const label = formatSourceLabel(src);
  const cg = src === "coingecko_onchain_twap";
  return (
    <span
      className={`inline-flex items-center rounded-[6px] border px-1.5 py-px text-[10.5px] font-medium ${
        cg
          ? "border-accent/40 text-accent-hi"
          : src === "unpriceable"
            ? "border-no/40 text-no"
            : "border-line-strong text-fg-muted"
      }`}
    >
      {label}
    </span>
  );
}

function rulesFor(race: RaceItemView | null) {
  return {
    minLiq: race?.race.minLiquidityUsd ?? RACE_DEFAULT_RULES.minLiquidityUsd,
    minAge: race?.race.minPoolAgeHours ?? RACE_DEFAULT_RULES.minPoolAgeHours,
    twap: race?.race.twapWindowMinutes ?? RACE_DEFAULT_RULES.twapWindowMinutes,
  };
}

function RulesStrip({ race }: { race: RaceItemView | null }) {
  const r = rulesFor(race);
  const items = [
    `Top ${RACE_DEFAULT_RULES.legs} scout picks`,
    `${formatCompactUsd(r.minLiq)}+ liquidity`,
    `${r.minAge}h+ pool age`,
    `Even ${RACE_DEFAULT_RULES.startOddsPct}% start`,
    `${r.twap}m CoinGecko Onchain TWAP`,
    "Hydra never trades this race",
  ];
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Race rules">
      {items.map((t) => (
        <li key={t} className="rounded-full border border-line bg-well px-2.5 py-1 text-[12px] text-fg-muted">
          {t}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- odds sum

/** "Odds sum" pill with a click/keyboard `?` toggle that explains why the five YES prices needn't add to 100%. */
function OddsSumBadge({ pct }: { pct: number | null }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const noteId = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      btnRef.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);
  return (
    // `contents`: the pill and the note are items of the hero's wrapping pill row, so the note
    // drops onto its own full-width line in flow (never clipped by the viewport on phones)
    <span ref={wrapRef} className="contents">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong py-0.5 pl-2.5 pr-1 text-[11.5px] text-fg-muted">
        Odds sum: <span className="num text-fg">{pct === null ? "--" : `${pct.toFixed(1)}%`}</span>
        <button
          ref={btnRef}
          type="button"
          aria-expanded={open}
          aria-controls={noteId}
          aria-label="What does odds sum mean?"
          onClick={() => setOpen((o) => !o)}
          className={`inline-flex size-5 items-center justify-center rounded-full border text-[11px] font-semibold leading-none ${
            open ? "border-accent bg-accent/15 text-fg" : "border-line-strong text-fg-muted hover:text-fg"
          }`}
        >
          ?
        </button>
      </span>
      {open && (
        <span
          id={noteId}
          role="note"
          className="block w-full max-w-[44ch] basis-full rounded-[10px] border border-line-strong bg-raised px-3 py-2.5 text-[12.5px] leading-relaxed text-fg-muted"
        >
          <span className="font-semibold text-fg">Combined odds:</span> each token is its own YES/NO pool and prices on
          its own, so the five YES prices don&apos;t have to add up to exactly 100%. The win share column rescales them to
          100%.
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------- hero

function RaceHero({ view }: { view: RaceItemView }) {
  const { race } = view;
  const urgent = view.displayStatus === "open" && view.secondsLeft > 0 && view.secondsLeft <= 5 * 60;
  const seeded = race.budgetPerLegUsdc > 0 ? race.budgetPerLegUsdc * race.legs.length : null;
  return (
    <div className="card px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={view.displayStatus} />
        {view.twapWindowActive && (
          <span className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-[11.5px] font-semibold text-warn">
            <Clock size={12} aria-hidden /> TWAP window active
          </span>
        )}
        <OddsSumBadge pct={view.oddsSumPct} />
        <span className="text-[12px] text-fg-faint">
          {view.liveOdds ? "Odds read live from Solana devnet" : "Odds from the race feed (devnet read unavailable)"}
        </span>
      </div>

      <h2 className="mt-3 text-[22px] leading-tight font-semibold sm:text-[26px]">{raceQuestion(race)}</h2>

      <dl className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="well px-3 py-2">
          <dt className="text-[12px] text-fg-muted">{view.displayStatus === "open" ? "Time left" : "Ended"}</dt>
          <dd className={`num mt-0.5 text-[20px] font-semibold ${urgent ? "text-warn" : "text-fg"}`} aria-live="off">
            {view.displayStatus === "open"
              ? fmtLeft(view.secondsLeft)
              : view.endSecs !== null
                ? utcTime(view.endSecs)
                : "--"}
          </dd>
        </div>
        <div className="well px-3 py-2">
          <dt className="text-[12px] text-fg-muted">Window</dt>
          <dd className="num mt-0.5 text-[15px] text-fg">
            {view.startSecs !== null ? utcTime(view.startSecs).replace(" UTC", "") : "--"}–
            {view.endSecs !== null ? utcTime(view.endSecs) : "--"}
          </dd>
        </div>
        <div className="well px-3 py-2">
          <dt className="text-[12px] text-fg-muted">Seeded liquidity</dt>
          <dd className="num mt-0.5 text-[15px] text-fg">{seeded === null ? "--" : `${fmtUsd(seeded, 0)} mUSDC`}</dd>
        </div>
        <div className="well px-3 py-2">
          <dt className="text-[12px] text-fg-muted">Tokens</dt>
          <dd className="num mt-0.5 text-[15px] text-fg">{race.legs.length}</dd>
        </div>
      </dl>
      <div className="mt-3">
        <RulesStrip race={view} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- bet drawer

function BetDrawer({
  pm,
  rs,
  view,
  lv,
  onConfirmed,
}: {
  pm: PmAmmState;
  rs: PmRaceState;
  view: RaceItemView;
  lv: RaceLegView;
  onConfirmed: (r: RaceBetReceipt) => void;
}) {
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [usd, setUsd] = useState<number>(5);
  const pda = lv.leg.marketPda;
  const amountRaw = usd * RAW;
  const q = safeQuote(lv.market, side === "yes" ? "usdcToYes" : "usdcToNo", amountRaw);
  const busy = !!pm.busy[`trade:${pda}`] || !!pm.busy.faucet;
  const legOpen =
    view.tradable && lv.market !== null && !lv.resolvedOnChain && lv.market.acct.endTs.toNumber() > Math.floor(rs.now);
  const needsFunds = pm.balancesLoaded && !pm.isFunded;
  const ticker = lv.leg.ticker || "this token";

  const onBet = async () => {
    // snapshot what the visitor saw at click time; the quote moves after refresh()
    const snap = {
      groupPda: view.race.groupPda,
      legIndex: lv.leg.legIndex,
      ticker: lv.leg.ticker,
      name: lv.leg.name,
      mint: lv.leg.mint,
      side,
      usd,
      shares: q?.out ?? null,
      avgPrice: q?.avgPrice ?? null,
    };
    const res = await rs.bet({
      marketPda: pda,
      side,
      amountRaw,
      autoFund: needsFunds,
    });
    if (res.ok) onConfirmed({ ...snap, sig: res.sig });
  };

  if (!legOpen) {
    return (
      <p className="text-[13px] text-fg-muted">
        {lv.market === null
          ? "This leg's market couldn't be read on devnet, so betting is off for it."
          : "Betting is closed for this race."}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Side" className="flex gap-1 rounded-[10px] border border-line bg-surface p-1">
          {(["yes", "no"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={side === s}
              onClick={() => setSide(s)}
              className={`min-h-11 rounded-[8px] px-3 text-[13px] font-semibold sm:min-h-9 ${
                side === s ? (s === "yes" ? "bg-yes/15 text-yes" : "bg-no/15 text-no") : "text-fg-muted hover:text-fg"
              }`}
            >
              Buy {s.toUpperCase()}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Amount" className="flex gap-1">
          {BET_CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={usd === c}
              onClick={() => setUsd(c)}
              className={`num min-h-11 min-w-11 rounded-[8px] border px-3 text-[13px] sm:min-h-9 sm:min-w-0 ${
                usd === c ? "border-accent bg-accent/15 text-fg" : "border-line text-fg-muted hover:text-fg"
              }`}
            >
              ${c}
            </button>
          ))}
        </div>
      </div>

      <p className="text-[13px] text-fg-muted">
        {side === "yes"
          ? `YES pays $1.00 per share if ${ticker} gains the most by the end of the race.`
          : `NO pays $1.00 per share if ${ticker} does not gain the most (or the race is cancelled).`}{" "}
        {q ? (
          <>
            ${usd} buys about <span className="num text-fg">{fmtShares(q.out)}</span> shares at an average{" "}
            <span className="num text-fg">{fmtCents(q.avgPrice)}</span>; if it wins they pay{" "}
            <span className="num text-fg">{fmtDollars(q.out)}</span>.
          </>
        ) : (
          <>Quote: --</>
        )}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onBet}
          disabled={busy || !q}
          className={`inline-flex min-h-11 items-center gap-2 rounded-[10px] px-4 text-[14px] font-semibold disabled:opacity-50 sm:min-h-10 ${
            side === "yes" ? "bg-yes text-ground" : "bg-no text-ground"
          }`}
        >
          {needsFunds && <Wallet size={15} aria-hidden />}
          {busy
            ? "Sending…"
            : needsFunds
              ? `Get $1,000 Free & Bet $${usd}`
              : `Buy ${side.toUpperCase()} ${ticker} · $${usd}`}
        </button>
      </div>
      <p className="text-[12px] text-fg-faint">Solana devnet · test mUSDC only. No real money.</p>
    </div>
  );
}

// ---------------------------------------------------------------- bet receipt

interface RaceBetReceipt {
  groupPda: string;
  legIndex: number;
  ticker: string;
  name: string;
  mint: string;
  side: "yes" | "no";
  usd: number;
  /** raw 6-dp shares quoted at click time */
  shares: number | null;
  avgPrice: number | null;
  sig: string;
}

/** Post-bet confirmation for a race leg (same craft as the SOL desk's TradeReceipt). */
function RaceReceipt({ r, onDismiss }: { r: RaceBetReceipt; onDismiss: () => void }) {
  const side = r.side.toUpperCase();
  const ticker = r.ticker || "this token";
  const txUrl = solscanTx(r.sig);
  const tweet = [
    `I picked ${ticker} (${side}) in this hour's HYDRA 5-Token Scout Race on Solana devnet.`,
    r.mint ? `Mint: ${r.mint}` : null,
    `Tx: ${txUrl}`,
    `Pick yours: ${RACE_SHARE_URL}`,
  ]
    .filter(Boolean)
    .join("\n");
  const shareHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(tweet)}`;
  const action =
    "inline-flex min-h-11 items-center rounded-[8px] border border-line bg-well px-3 text-[13px] font-medium text-fg hover:border-line-strong sm:min-h-10";
  return (
    <section
      role="status"
      aria-label="Race bet confirmed"
      className="card relative mt-3 min-w-0 animate-fade-in overflow-hidden px-4 py-3.5"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-accent" />
      <div className="flex items-start gap-3">
        <CheckCircle2 size={20} aria-hidden className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] font-semibold text-fg">
            Confirmed on Solana Devnet:{" "}
            <span className="num font-medium">
              Bought {side} {ticker} · ${r.usd}
              {r.shares !== null && ` → ~${fmtShares(r.shares)} shares`}
              {r.avgPrice !== null && ` at ${fmtCents(r.avgPrice)}`}
            </span>
          </p>
          <p className="mt-0.5 text-[13px] text-fg-muted">
            {r.side === "yes"
              ? `Pays ${r.shares !== null ? fmtDollars(r.shares) : "$1.00/share"} if ${ticker} gains the most this hour.`
              : `Pays ${r.shares !== null ? fmtDollars(r.shares) : "$1.00/share"} if ${ticker} does not win (or the race is cancelled).`}{" "}
            <span className="text-fg-faint">Test mUSDC only.</span>
          </p>
          <div className="mt-1">
            <MintLine mint={r.mint} label={r.name ? `${ticker} · ${r.name} mint` : "Mint"} />
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <a href={txUrl} target="_blank" rel="noopener noreferrer" className={action}>
              View on Solscan ↗
            </a>
            <a href={shareHref} target="_blank" rel="noopener noreferrer" className={action}>
              Share my pick on X ↗
            </a>
            <a href={DESK_URL} className={`${action} border-accent/40 text-accent-hi`}>
              Explore HYDRA Desk →
            </a>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss bet receipt"
          className="-mr-1.5 -mt-1 flex size-10 shrink-0 items-center justify-center rounded-[8px] text-fg-muted hover:bg-raised hover:text-fg"
        >
          <X size={18} aria-hidden />
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- leaderboard

function LegRow({
  pm,
  rs,
  view,
  lv,
  rank,
  open,
  onToggle,
  receipt,
  onConfirmed,
  onDismissReceipt,
}: {
  pm: PmAmmState;
  rs: PmRaceState;
  view: RaceItemView;
  lv: RaceLegView;
  rank: number;
  open: boolean;
  onToggle: () => void;
  receipt: RaceBetReceipt | null;
  onConfirmed: (r: RaceBetReceipt) => void;
  onDismissReceipt: () => void;
}) {
  const { leg } = lv;
  const isWinner = view.winnerIndex === leg.legIndex;
  const leader = isWinner || view.leaderIndex === leg.legIndex;
  const barPct = lv.share ?? lv.yesPrice;
  const drawerId = useId();
  const held = lv.heldYes > 0 || lv.heldNo > 0;
  return (
    <li className={`card px-4 py-3 ${leader ? "border-yes/40" : ""}`}>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-start">
        {/* identity */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="num text-[13px] text-fg-faint">#{rank}</span>
            <span className="text-[16px] font-semibold text-fg">{leg.ticker || "--"}</span>
            <span className="truncate text-[13px] text-fg-muted">{leg.name}</span>
            {leader && (
              <span className="inline-flex items-center gap-1 rounded-full border border-yes/40 bg-yes/10 px-2 py-px text-[11px] font-semibold text-yes">
                <Trophy size={11} aria-hidden /> {isWinner ? "Winner" : "#1 Leader"}
              </span>
            )}
          </div>
          <MintLine mint={leg.mint} />
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11.5px] text-fg-muted">
            <span className="num">{formatCompactUsd(leg.liquidityUsdAtStart)} liq</span>
            <span aria-hidden>·</span>
            <span className="num">
              {leg.poolAgeHoursAtStart === null ? "--" : `${Math.round(leg.poolAgeHoursAtStart)}h old`}
            </span>
            {leg.scoutTypes.map((s) => (
              <span key={s} className="rounded-[6px] border border-line px-1.5 py-px">
                {formatScoutType(s)}
              </span>
            ))}
          </div>
        </div>

        {/* performance */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-1.5 text-[13px]">
            <span className="num text-fg-muted">{formatPriceUsd(leg.startTwapUsd)}</span>
            <span className="text-fg-faint" aria-label="to">
              →
            </span>
            <span className="num text-fg">{formatPriceUsd(lv.currentPriceUsd)}</span>
          </div>
          <ChangeText pct={lv.returnPct} className="mt-0.5 block text-[18px]" />
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <SourceBadge src={leg.endPriceSource ?? leg.startPriceSource} />
            <span className="text-[11px] text-fg-faint">
              {leg.endTwapUsd !== null ? "end TWAP" : "start TWAP → live"}
            </span>
          </div>
        </div>

        {/* odds + position */}
        <div className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 text-[13px]">
            <span>
              <span className="num font-semibold text-fg">{fmtCents(lv.yesPrice)}</span>
              <span className="text-fg-faint"> YES</span>
            </span>
            <span className="text-fg-muted">
              win share{" "}
              <span className="num text-fg">{lv.share === null ? "--" : `${(lv.share * 100).toFixed(1)}%`}</span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-well" aria-hidden>
            <div
              className="h-full rounded-full bg-accent"
              style={{
                width: `${Math.max(0, Math.min(1, barPct ?? 0)) * 100}%`,
              }}
            />
          </div>
          <p className="mt-1.5 text-[12px] text-fg-muted">
            Your position:{" "}
            {held ? (
              <span className="num text-fg">
                {lv.heldYes > 0 && `${fmtShares(lv.heldYes)} YES`}
                {lv.heldYes > 0 && lv.heldNo > 0 && " · "}
                {lv.heldNo > 0 && `${fmtShares(lv.heldNo)} NO`}
              </span>
            ) : (
              <span className="text-fg-faint">none</span>
            )}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px]">
            <TxLink sig={leg.createSignature}>Market tx</TxLink>
            {view.tradable && (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={drawerId}
                onClick={onToggle}
                className="inline-flex min-h-11 items-center gap-1 rounded-[8px] border border-line-strong px-2.5 text-[12.5px] font-semibold text-fg hover:border-accent sm:min-h-9"
              >
                Quick bet <ChevronDown size={13} aria-hidden className={open ? "rotate-180" : ""} />
              </button>
            )}
          </div>
        </div>
      </div>
      {receipt && <RaceReceipt r={receipt} onDismiss={onDismissReceipt} />}
      {open && view.tradable && (
        <div id={drawerId} className="mt-3 border-t border-line pt-3">
          <BetDrawer pm={pm} rs={rs} view={view} lv={lv} onConfirmed={onConfirmed} />
        </div>
      )}
    </li>
  );
}

function Leaderboard({ pm, rs, view }: { pm: PmAmmState; rs: PmRaceState; view: RaceItemView }) {
  const [order, setOrder] = useState<"change" | "legs">("change");
  const idBase = useId();
  const group = view.race.groupPda;
  const byChange = [...view.legs].sort(
    (a, b) => (b.returnPct ?? -Infinity) - (a.returnPct ?? -Infinity) || a.leg.legIndex - b.leg.legIndex,
  );
  const rows = order === "legs" ? view.legs : byChange;

  // Zero-click start: while a race is open, the #1 ranked leg's bet drawer starts open.
  // The leg is latched once per race (ranks re-sort as prices move); any manual toggle,
  // including closing it, wins for the rest of that race. Both reset when a new race arrives.
  const canAutoOpen = view.displayStatus === "open" && view.tradable && byChange.length > 0;
  const [autoLeg, setAutoLeg] = useState<{ group: string; leg: number } | null>(null);
  if (canAutoOpen && autoLeg?.group !== group) setAutoLeg({ group, leg: byChange[0].leg.legIndex });
  const [manual, setManual] = useState<{ group: string; leg: number | null } | null>(null);
  const openLeg =
    manual?.group === group ? manual.leg : canAutoOpen && autoLeg?.group === group ? autoLeg.leg : null;
  const toggle = (idx: number) => setManual({ group, leg: openLeg === idx ? null : idx });

  const [receipt, setReceipt] = useState<RaceBetReceipt | null>(null);
  const liveReceipt = receipt?.groupPda === group ? receipt : null;
  return (
    <section aria-labelledby="race-board-title" className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="race-board-title" className="text-[17px] font-semibold">
          Leaderboard &amp; odds
        </h2>
        <TabList
          tabs={[
            { key: "change", label: "By % change" },
            { key: "legs", label: "Pool order" },
          ]}
          value={order}
          onChange={setOrder}
          idBase={idBase}
          ariaLabel="Sort tokens"
          variant="segmented"
        />
      </div>
      <div role="tabpanel" id={panelId(idBase, order)} aria-labelledby={tabId(idBase, order)}>
        <ol className="mt-3 flex flex-col gap-2.5">
          {rows.map((lv, i) => (
            <LegRow
              key={lv.leg.marketPda || lv.leg.legIndex}
              pm={pm}
              rs={rs}
              view={view}
              lv={lv}
              rank={i + 1}
              open={openLeg === lv.leg.legIndex}
              onToggle={() => toggle(lv.leg.legIndex)}
              receipt={liveReceipt?.legIndex === lv.leg.legIndex ? liveReceipt : null}
              onConfirmed={setReceipt}
              onDismissReceipt={() => setReceipt(null)}
            />
          ))}
        </ol>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- claim

function ClaimButton({ pm, rs, view }: { pm: PmAmmState; rs: PmRaceState; view: RaceItemView }) {
  const running = rs.claimingSet.has(view.race.groupPda);
  const anyBusy = running || view.claimablePdas.some((p) => pm.busy[`claim:${p}`]);
  if (view.claimablePdas.length === 0) return null;
  return (
    <button
      type="button"
      disabled={anyBusy}
      onClick={() => void rs.claimAllRaceWinnings(view)}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-[10px] bg-yes px-3 text-[13px] font-semibold text-ground disabled:opacity-50"
    >
      <Trophy size={14} aria-hidden />
      {anyBusy ? "Claiming…" : `Claim ${fmtDollars(view.claimableRaw)} winnings`}
    </button>
  );
}

// ---------------------------------------------------------------- proof

function ProofStrip({ view }: { view: RaceItemView }) {
  const { race } = view;
  return (
    <section aria-labelledby="race-proof-title" className="card mt-6 px-4 py-4">
      <h2 id="race-proof-title" className="text-[15px] font-semibold">
        On-chain proof
      </h2>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
        <AcctLink addr={race.groupPda}>Race contract (Solscan)</AcctLink>
        <TxLink sig={race.createGroupSignature}>Race open tx</TxLink>
        <TxLink sig={race.resolveSignature}>Settlement tx</TxLink>
      </div>
      <details className="mt-3 rounded-[10px] border border-line bg-well px-3 py-2">
        <summary className="cursor-pointer text-[13px] font-semibold text-fg">How TWAP &amp; settlement work</summary>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-muted">
          At the start, each token's price is the time-weighted average (TWAP) of 5-minute samples from CoinGecko
          Onchain, or from the pool itself when CoinGecko has no price. The same {race.twapWindowMinutes}-minute TWAP is
          taken at the end. The token with the highest % change wins: its market settles YES and the other four settle
          NO. If a race is cancelled, every leg settles NO. Settlement runs automatically at expiry.
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[12.5px]">
            <thead className="text-fg-faint">
              <tr>
                <th className="py-1 pr-3 font-medium">Token</th>
                <th className="py-1 pr-3 font-medium">Start TWAP</th>
                <th className="py-1 pr-3 font-medium">Samples</th>
                <th className="py-1 pr-3 font-medium">End TWAP</th>
                <th className="py-1 font-medium">Samples</th>
              </tr>
            </thead>
            <tbody>
              {view.legs.map(({ leg }) => (
                <tr key={leg.legIndex} className="border-t border-line align-top">
                  <td className="py-1.5 pr-3">
                    <span className="font-semibold text-fg">{leg.ticker || "--"}</span>
                    <MintLine mint={leg.mint} />
                  </td>
                  <td className="py-1.5 pr-3">
                    <span className="num text-fg">{formatPriceUsd(leg.startTwapUsd)}</span>{" "}
                    <SourceBadge src={leg.startPriceSource} />
                  </td>
                  <td className="num py-1.5 pr-3 text-fg-muted">{leg.startSamplesCount || "--"}</td>
                  <td className="py-1.5 pr-3">
                    <span className="num text-fg">{formatPriceUsd(leg.endTwapUsd)}</span>{" "}
                    {leg.endPriceSource && <SourceBadge src={leg.endPriceSource} />}
                  </td>
                  <td className="num py-1.5 text-fg-muted">{leg.endSamplesCount ?? "--"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

// ---------------------------------------------------------------- history

function PastRace({ pm, rs, view }: { pm: PmAmmState; rs: PmRaceState; view: RaceItemView }) {
  const { race } = view;
  const winner =
    view.winnerIndex === null ? null : (view.legs.find((l) => l.leg.legIndex === view.winnerIndex) ?? null);
  const standings = [...view.legs].sort((a, b) => (b.returnPct ?? -Infinity) - (a.returnPct ?? -Infinity));
  return (
    <li className="card px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={view.displayStatus} />
        <span className="num text-[13px] text-fg-muted">
          {view.startSecs !== null ? utcTime(view.startSecs).replace(" UTC", "") : "--"}–
          {view.endSecs !== null ? utcTime(view.endSecs) : "--"}
          {view.endSecs !== null && ` · ${new Date(view.endSecs * 1000).toISOString().slice(0, 10)}`}
        </span>
        <span className="ml-auto">
          <ClaimButton pm={pm} rs={rs} view={view} />
        </span>
      </div>
      {winner ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <p className="text-[14px]">
              <Trophy size={13} aria-hidden className="mr-1 inline text-yes" />
              Winner <span className="font-semibold text-fg">{winner.leg.ticker}</span>{" "}
              <span className="text-fg-muted">{winner.leg.name}</span>
            </p>
            <MintLine mint={winner.leg.mint} />
          </div>
          <div className="text-[13px]">
            <ChangeText pct={winner.returnPct} />
            <p className="num text-fg-muted">
              {formatPriceUsd(winner.leg.startTwapUsd)} → {formatPriceUsd(winner.leg.endTwapUsd)}
            </p>
            <SourceBadge src={winner.leg.endPriceSource ?? winner.leg.startPriceSource} />
          </div>
        </div>
      ) : (
        <p className="mt-2 text-[13px] text-fg-muted">
          {view.displayStatus === "cancelled"
            ? "Cancelled: no winner, so every leg settled NO. NO holders can claim."
            : "No winner recorded yet."}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
        <TxLink sig={race.resolveSignature}>Settlement tx</TxLink>
        <AcctLink addr={race.groupPda}>Race contract</AcctLink>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-[12.5px] text-fg-muted hover:text-fg">
          Final standings ({view.legs.length})
        </summary>
        <ol className="mt-2 flex flex-col gap-2">
          {standings.map((lv, i) => (
            <li key={lv.leg.legIndex} className="well px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="num text-fg-faint">#{i + 1}</span>
                <span className="font-semibold text-fg">{lv.leg.ticker || "--"}</span>
                <span className="text-fg-muted">{lv.leg.name}</span>
                <ChangeText pct={lv.returnPct} className="ml-auto" />
              </div>
              <MintLine mint={lv.leg.mint} />
              <p className="num mt-0.5 text-[12px] text-fg-muted">
                {formatPriceUsd(lv.leg.startTwapUsd)} → {formatPriceUsd(lv.leg.endTwapUsd)} ·{" "}
                {formatSourceLabel(lv.leg.endPriceSource)}
              </p>
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

// ---------------------------------------------------------------- empty state

function EmptyState({ onSwitchToSol, paused }: { onSwitchToSol: () => void; paused: boolean }) {
  return (
    <div className="card px-4 py-5 sm:px-5">
      <h2 className="text-[19px] font-semibold">
        {paused ? "The race is paused right now" : "No race is open right now"}
      </h2>
      <p className="mt-2 max-w-[68ch] text-[14px] leading-relaxed text-fg-muted">
        {paused
          ? "Hydra has turned the hourly race off for now. Nothing is invented while it's off; this page shows real races only."
          : "A new race opens every hour. When one is live it shows up here with its five tokens, live odds and a countdown. Nothing is shown until a real race exists."}
      </p>
      <div className="mt-3">
        <RulesStrip race={null} />
      </div>
      <button
        type="button"
        onClick={onSwitchToSol}
        className="mt-4 inline-flex min-h-10 items-center rounded-[10px] bg-accent px-4 text-[14px] font-semibold text-ground"
      >
        Try the SOL Price Agent &amp; Sandbox
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- view

export function RaceView({ pm, onSwitchToSol }: { pm: PmAmmState; onSwitchToSol: () => void }) {
  const rs = usePmRace(pm);
  const { data, current } = rs;
  return (
    <section aria-labelledby="race-title" className="mx-auto max-w-6xl px-4 pb-10 pt-5">
      <ul className="flex flex-wrap gap-1.5" aria-label="Race basics">
        <li className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold tracking-[0.12em] text-accent-hi">
          SOLANA DEVNET · TEST mUSDC
        </li>
        <li className="rounded-full border border-line-strong px-2.5 py-1 text-[11px] font-semibold tracking-[0.12em] text-fg-muted">
          HYDRA NEVER TRADES THIS RACE
        </li>
      </ul>
      <h1 id="race-title" className="mt-3 text-[26px] leading-[1.15] font-semibold sm:text-[32px]">
        Which Hydra scout pick gains the most this hour?
      </h1>
      <p className="mt-2 max-w-[72ch] text-[14px] leading-relaxed text-fg-muted">
        Every hour five liquid Hydra scout picks start at even odds; bet free test mUSDC on the one you think gains the
        most, and the race settles on-chain from 5-minute CoinGecko Onchain TWAPs.
      </p>
      <p className="mt-1 text-[12px] text-fg-faint">
        <span className="num">{formatUpdatedAgo(data?.asOf, rs.now)}</span>
        {" · "}
        {rs.source === "api" ? "Hydra race API" : rs.source === "static" ? "Published race log" : "Race feed: --"}
      </p>

      {rs.loadError && (
        <p
          role="alert"
          className="mt-3 rounded-[10px] border border-warn/40 bg-warn/10 px-3 py-2 text-[13px] text-warn"
        >
          {rs.loadError}
        </p>
      )}
      {rs.chainError && (
        <p className="mt-3 rounded-[10px] border border-line-strong px-3 py-2 text-[13px] text-fg-muted">
          Devnet read problem: {rs.chainError}. Odds may come from the race feed until it recovers.
        </p>
      )}

      <div className="mt-4">
        {rs.loading && !data ? (
          <div className="card px-4 py-5" aria-busy="true">
            <div className="skeleton h-6 w-2/3 rounded" />
            <div className="skeleton mt-3 h-4 w-1/2 rounded" />
            <div className="skeleton mt-3 h-24 w-full rounded" />
          </div>
        ) : current ? (
          <>
            <RaceHero view={current} />
            {current.claimablePdas.length > 0 && (
              <div className="mt-3">
                <ClaimButton pm={pm} rs={rs} view={current} />
              </div>
            )}
            <Leaderboard pm={pm} rs={rs} view={current} />
            <ProofStrip view={current} />
          </>
        ) : (
          <EmptyState onSwitchToSol={onSwitchToSol} paused={!!data && !data.enabled} />
        )}
      </div>

      <section aria-labelledby="race-history-title" className="mt-8">
        <h2 id="race-history-title" className="text-[17px] font-semibold">
          Past races
        </h2>
        {rs.history.length === 0 ? (
          <p className="mt-2 text-[13px] text-fg-muted">No settled races yet.</p>
        ) : (
          <ol className="mt-3 flex flex-col gap-2.5">
            {rs.history.map((v) => (
              <PastRace key={v.race.groupPda} pm={pm} rs={rs} view={v} />
            ))}
          </ol>
        )}
      </section>
    </section>
  );
}
