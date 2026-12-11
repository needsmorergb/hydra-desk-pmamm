import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Plus } from "lucide-react";
import { safeQuote, type PmAmmState } from "../hooks/usePmAmm";
import type { LoadedMarket } from "../lib/types";
import { fmtLeft, fmtPct, fmtShares, fmtUsd, fmtUsdc, shortAddr, solscanAcct } from "../lib/format";
import { marketName } from "../lib/solana";
import {
  ORIGIN_LABEL,
  copyText,
  deriveMarketView,
  directionOf,
  marketQuestion,
  marketShareUrl,
  rawToInput,
  type MarketView,
} from "../lib/marketView";
import { ProbabilityBar } from "./ProbabilityBar";
import { MarketChartPanel } from "./MarketChartPanel";
import { OrderTicket, type TicketState } from "./OrderTicket";
import { SandboxLauncher } from "./SandboxLauncher";
import { TradeReceipt } from "./TradeReceipt";

const LAUNCHER = "launcher";
const DEFAULT_TICKET: TicketState = { mode: "buy", side: "yes", buyRaw: 5_000_000, buyText: "5", sellRaw: 0, sellText: "" };
const SPLIT = "grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.45fr)_390px] lg:items-start";
const ORIGIN_RANK = { agent: 0, sandbox: 1, external: 2 } as const;

/** One shared 1-second clock for the desk (countdowns, live state). */
function useNowSecs(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

const isLive = (m: LoadedMarket, now: number) => !m.acct.resolved && m.acct.endTs.toNumber() > now;

/** Market picker, odds, charts and order ticket: the above-the-fold trading desk. */
export function TradingWorkspace({ pm }: { pm: PmAmmState }) {
  const now = useNowSecs();
  // null = automatic choice; a market key or LAUNCHER once picked (by the user or the first auto pick)
  const [picked, setPicked] = useState<string | null>(null);
  const [pendingCreateSig, setPendingCreateSig] = useState<string | null>(null);
  const [ticket, setTicket] = useState<TicketState>(DEFAULT_TICKET);

  // every market this page knows about, deduped by key (pm.markets wins)
  const all = useMemo(() => {
    const byKey = new Map<string, LoadedMarket>();
    for (const m of pm.markets) byKey.set(m.key, m);
    for (const m of pm.externalMarkets) if (!byKey.has(m.key)) byKey.set(m.key, m);
    return byKey;
  }, [pm.markets, pm.externalMarkets]);

  // automatic pick: ?market= link, else first live bot/sandbox market, else first open outside pool, else the launcher
  const autoKey = useMemo(() => {
    if (pm.linkedMarketPda && all.has(pm.linkedMarketPda)) return pm.linkedMarketPda;
    const nowS = Date.now() / 1000;
    const ours = pm.markets
      .filter((m) => m.origin !== "external" && isLive(m, nowS))
      .sort((a, b) => ORIGIN_RANK[a.origin] - ORIGIN_RANK[b.origin] || a.acct.endTs.toNumber() - b.acct.endTs.toNumber());
    if (ours[0]) return ours[0].key;
    const outside = [...pm.markets, ...pm.externalMarkets].find((m) => m.origin === "external" && isLive(m, nowS));
    return outside ? outside.key : LAUNCHER;
  }, [all, pm.linkedMarketPda, pm.markets, pm.externalMarkets]);

  // the first automatic market pick sticks, so the desk doesn't jump while someone reads it
  useEffect(() => {
    if (picked === null && !pm.initialLoading && autoKey !== LAUNCHER) setPicked(autoKey);
  }, [picked, pm.initialLoading, autoKey]);

  // focus a freshly created sandbox market as soon as it loads
  useEffect(() => {
    if (!pendingCreateSig) return;
    const made = pm.markets.find((m) => m.rec?.createSig === pendingCreateSig);
    if (made) {
      setPicked(made.key);
      setPendingCreateSig(null);
    }
  }, [pendingCreateSig, pm.markets]);

  // a picked market that vanished falls back to the automatic choice
  const selKey = picked === LAUNCHER ? LAUNCHER : picked && all.has(picked) ? picked : autoKey;
  const market = selKey === LAUNCHER ? null : (all.get(selKey) ?? null);
  const view = market ? deriveMarketView(market, pm.spot, now) : null;

  // new market → clear the sell amount
  const prevKey = useRef<string | null>(null);
  useEffect(() => {
    if (prevKey.current !== selKey) {
      prevKey.current = selKey;
      setTicket((t) => ({ ...t, sellRaw: 0, sellText: "" }));
    }
  }, [selKey]);

  const heldFor = useCallback(
    (side: "yes" | "no") => (market ? (pm.balances.tok[`${market.key}:${side}`] ?? 0) : 0),
    [market, pm.balances.tok],
  );

  const updateTicket = useCallback(
    (patch: Partial<TicketState>) =>
      setTicket((prev) => {
        const next = { ...prev, ...patch };
        if (next.mode === "sell" && (patch.mode === "sell" || patch.side !== undefined) && patch.sellRaw === undefined) {
          const held = heldFor(next.side);
          if (next.sellRaw <= 0 || next.sellRaw > held) {
            next.sellRaw = held;
            next.sellText = rawToInput(held);
          }
        }
        return next;
      }),
    [heldFor],
  );

  const direction = directionOf(ticket.mode, ticket.side);
  const amountRaw = ticket.mode === "buy" ? ticket.buyRaw : ticket.sellRaw;
  const tradable = !!view && !view.state.expired && !view.state.resolved;
  const quote = market && tradable && amountRaw > 0 ? safeQuote(market, direction, amountRaw) : null;

  const pills = useMemo(() => buildPills(pm, all, selKey, now), [pm, all, selKey, now]);
  const betweenCycles = !pm.markets.some((m) => m.origin === "agent" && isLive(m, now));

  const onLaunched = useCallback((sig: string) => setPendingCreateSig(sig), []);

  const jumpToSell = (side: "yes" | "no") => {
    updateTicket({ mode: "sell", side });
    if (window.matchMedia("(max-width: 1023px)").matches) {
      document.getElementById("order-ticket")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const receipt = pm.lastReceipt;
  const receiptMarket = receipt ? all.get(receipt.marketPda) : undefined;
  const receiptQuestion = receipt ? (receiptMarket ? marketQuestion(receiptMarket) : receipt.marketName) : "";

  return (
    <section aria-label="Trading desk" className="mx-auto max-w-[1280px] px-4 pt-6 pb-8 sm:pt-8">
      {pm.initialLoading ? (
        <DeskSkeleton />
      ) : (
        <div className="space-y-4">
          {pm.linkedMarketMissing && (
            <p role="status" className="flex items-start gap-2 rounded-[10px] border border-warn/40 bg-warn/[0.06] px-3 py-2.5 text-[13.5px] text-fg">
              <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0 text-warn" />
              <span>The shared market link didn't load on Solana devnet. It may be closed or mistyped, so the desk shows the next live market instead.</span>
            </p>
          )}

          <nav aria-label="Markets" className="flex min-w-0 items-center gap-2">
            <ul className="-mx-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 py-1">
              {pills.map((p) => {
                const active = p.key === selKey;
                return (
                  <li key={p.key} className="shrink-0">
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => setPicked(p.key)}
                      className={`hx-press flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-[13px] whitespace-nowrap ${
                        active ? "border-accent bg-raised text-fg" : "border-line bg-surface text-fg-muted hover:border-line-strong hover:text-fg"
                      }`}
                    >
                      <span aria-hidden className={`size-1.5 rounded-full ${p.dot}`} />
                      <span className="font-medium">{p.origin}</span>
                      <span className="num text-fg-muted">{p.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              onClick={() => setPicked(LAUNCHER)}
              aria-current={selKey === LAUNCHER ? "true" : undefined}
              className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors ${
                selKey === LAUNCHER ? "border-accent bg-raised text-fg" : "border-line-strong bg-well text-fg hover:border-accent"
              }`}
            >
              <Plus size={15} aria-hidden />
              <span className="hidden sm:inline">Launch 15m Market</span>
              <span className="sm:hidden">Launch</span>
            </button>
          </nav>

          {receipt && <TradeReceipt receipt={receipt} question={receiptQuestion} onDismiss={pm.dismissReceipt} />}

          {!market || !view ? (
            <SandboxLauncher pm={pm} now={now} betweenCycles={betweenCycles} onLaunched={onLaunched} />
          ) : (
            <div className={SPLIT}>
              <div className="min-w-0 space-y-4">
                <MarketHeader market={market} view={view} />
                <Metrics view={view} spot={pm.spot} />
                <PositionBanner pm={pm} market={market} view={view} onSell={jumpToSell} />
                <ProbabilityBar
                  yesProb={view.state.price}
                  previewPriceAfter={quote?.priceAfter ?? null}
                  fairYes={view.fair}
                  winner={view.state.winner === "yes" || view.state.winner === "no" ? view.state.winner : null}
                />
                <MarketChartPanel
                  market={market}
                  spot={pm.spot}
                  previewQuote={quote}
                  previewDirection={direction}
                  previewAmountRaw={amountRaw}
                />
              </div>
              <div className="mx-auto w-full max-w-[390px] min-w-0 lg:sticky lg:top-[72px] lg:mx-0 lg:max-w-none">
                <OrderTicket pm={pm} market={market} view={view} ticket={ticket} onChange={updateTicket} quote={quote} />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- pills

type Pill = { key: string; origin: string; label: string; dot: string };

function buildPills(pm: PmAmmState, all: Map<string, LoadedMarket>, selKey: string, now: number): Pill[] {
  const seen = new Set<string>();
  const out: Pill[] = [];
  const add = (m: LoadedMarket | undefined) => {
    if (!m || seen.has(m.key)) return;
    seen.add(m.key);
    out.push(toPill(m, now));
  };
  const open = pm.markets
    .filter((m) => !m.acct.resolved)
    .sort((a, b) => ORIGIN_RANK[a.origin] - ORIGIN_RANK[b.origin] || a.acct.endTs.toNumber() - b.acct.endTs.toNumber());
  for (const m of open) if (m.origin === "agent") add(m);
  for (const m of open) if (m.origin === "sandbox") add(m);
  if (pm.linkedMarketPda) add(all.get(pm.linkedMarketPda));
  for (const m of open) add(m);
  for (const m of pm.externalMarkets) if (!m.acct.resolved) add(m);
  // settled markets that still owe this wallet something
  for (const m of pm.markets) {
    if (!m.acct.resolved) continue;
    const win = m.acct.winningSide === 1 ? "yes" : m.acct.winningSide === 2 ? "no" : null;
    const winHeld = win ? (pm.balances.tok[`${m.key}:${win}`] ?? 0) : 0;
    const own = m.acct.authority.toBase58() === pm.burnerAddress;
    if (winHeld > 0 || (own && !pm.claimedLpSet.has(m.key))) add(m);
  }
  if (selKey !== LAUNCHER) add(all.get(selKey));
  return out;
}

function toPill(m: LoadedMarket, now: number): Pill {
  const origin = ORIGIN_LABEL[m.origin];
  const base = m.origin === "agent" ? "bg-accent text-accent" : m.origin === "sandbox" ? "bg-yes text-yes" : "bg-fg-faint";
  const dot = m.origin !== "external" && !m.acct.resolved ? `${base} hx-beacon` : base;
  const strike = m.origin === "external" && !m.rec ? null : (m.rec?.strike ?? null);
  const name = strike !== null ? `$${strike.toFixed(2)}` : marketName(m);
  const shortName = name.length > 22 ? `${name.slice(0, 21)}…` : name;
  const left = m.acct.endTs.toNumber() - now;
  const status = m.acct.resolved ? "Settled" : left <= 0 ? "Expired" : fmtLeft(left);
  return { key: m.key, origin, label: `${shortName} · ${status}`, dot };
}

// ---------------------------------------------------------------- left column

function MarketHeader({ market, view }: { market: LoadedMarket; view: MarketView }) {
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const { state } = view;
  const finalMinute = !state.resolved && !state.expired && state.secondsLeft < 60;

  const copy = async () => {
    const ok = await copyText(marketShareUrl(market.key));
    setCopied(ok ? "ok" : "fail");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 2000);
  };

  return (
    <div className="card px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px]">
        <span className="rounded-full border border-line bg-well px-2.5 py-1 font-medium text-fg-muted">
          {ORIGIN_LABEL[market.origin]}
        </span>
        <span className={`num ${finalMinute ? "hx-countdown-urgent font-semibold" : "text-fg-muted"}`}>
          {state.resolved
            ? "Settled"
            : state.expired
              ? "Expired, waiting to settle"
              : `${finalMinute ? "Final minute · " : ""}${fmtLeft(state.secondsLeft)} left`}
        </span>
        <a
          href={solscanAcct(market.key)}
          target="_blank"
          rel="noopener noreferrer"
          className="num inline-flex min-h-10 items-center text-fg-muted underline-offset-2 hover:text-fg hover:underline"
        >
          {shortAddr(market.key)} ↗
        </a>
        <button
          type="button"
          onClick={copy}
          aria-live="polite"
          className="ml-auto inline-flex min-h-10 items-center rounded-[8px] border border-line bg-well px-3 text-[12.5px] font-medium text-fg hover:border-line-strong"
        >
          {copied === "ok" ? "Copied!" : copied === "fail" ? "Copy failed" : "Copy Share Link"}
        </button>
      </div>
      <h2 className="mt-2 text-[20px] leading-snug sm:text-[24px]">{marketQuestion(market)}</h2>
    </div>
  );
}

function Metrics({ view, spot }: { view: MarketView; spot: number | null }) {
  const { state, strike, fair, startOdds } = view;
  const delta = spot !== null && strike !== null ? spot - strike : null;
  const finalMinute = !state.resolved && !state.expired && state.secondsLeft < 60;
  const items: { label: string; value: string; sub: string; tone?: string }[] = [
    {
      label: "SOL now vs target",
      value: fmtUsd(spot),
      sub:
        strike === null
          ? "No SOL target on record"
          : delta === null
            ? `Target ${fmtUsd(strike)}`
            : `${delta >= 0 ? "▲" : "▼"} ${fmtUsd(Math.abs(delta))} ${delta >= 0 ? "above" : "below"} ${fmtUsd(strike)}`,
      tone: delta === null ? undefined : delta >= 0 ? "text-yes" : "text-no",
    },
    fair !== null
      ? { label: "Bot fair odds", value: fmtPct(fair), sub: "YES, from live SOL price" }
      : { label: "Starting odds", value: fmtPct(startOdds), sub: startOdds === null ? "Not recorded for this pool" : "YES when the pool opened" },
    {
      label: "Live pool depth",
      value: state.resolved ? "--" : fmtUsdc(state.lEff, 0),
      sub: state.resolved ? "Pool settled" : "L_eff · shrinks toward expiry",
    },
    {
      label: "Time left",
      value: state.resolved ? "Settled" : state.expired ? "Expired" : fmtLeft(state.secondsLeft),
      sub: finalMinute ? "Final minute" : state.resolved || state.expired ? "Trading closed" : "Until the SOL price check",
      tone: finalMinute ? "text-warn" : undefined,
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map((it) => (
        <div key={it.label} className="card min-w-0 px-3 py-3">
          <dt className="text-[12px] text-fg-faint">{it.label}</dt>
          <dd className={`num mt-0.5 text-[17px] ${it.label === "Time left" && it.tone ? it.tone : "text-fg"}`}>{it.value}</dd>
          <dd className={`mt-0.5 text-[11.5px] leading-snug ${it.tone ?? "text-fg-faint"}`}>{it.sub}</dd>
        </div>
      ))}
    </dl>
  );
}

function PositionBanner({
  pm,
  market,
  view,
  onSell,
}: {
  pm: PmAmmState;
  market: LoadedMarket;
  view: MarketView;
  onSell: (side: "yes" | "no") => void;
}) {
  const yes = pm.balances.tok[`${market.key}:yes`] ?? 0;
  const no = pm.balances.tok[`${market.key}:no`] ?? 0;
  if (!pm.balancesLoaded || (yes <= 0 && no <= 0)) return null;
  const { state } = view;
  const open = !state.resolved && !state.expired;
  let cash: number | null = null;
  if (state.resolved) {
    cash = state.winner === "yes" ? yes : state.winner === "no" ? no : null;
  } else if (open) {
    const a = yes > 0 ? safeQuote(market, "yesToUsdc", yes) : null;
    const b = no > 0 ? safeQuote(market, "noToUsdc", no) : null;
    if ((yes <= 0 || a) && (no <= 0 || b)) cash = (a?.out ?? 0) + (b?.out ?? 0);
  }
  const main: "yes" | "no" = yes >= no ? "yes" : "no";
  return (
    <div className="card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 sm:px-5">
      <p className="text-[12px] font-medium tracking-[0.1em] text-fg-faint">YOUR POSITION</p>
      <p className="num text-[14px] text-fg">
        {yes > 0 && <span className="text-yes">{fmtShares(yes)} YES</span>}
        {yes > 0 && no > 0 && <span className="text-fg-faint"> · </span>}
        {no > 0 && <span className="text-no">{fmtShares(no)} NO</span>}
      </p>
      <p className="num text-[13px] text-fg-muted">
        {state.resolved ? "Winnings" : "Est. cash out"} {cash === null ? "--" : `~$${fmtUsdc(cash)}`}
      </p>
      {open && (
        <button
          type="button"
          onClick={() => onSell(main)}
          className="ml-auto inline-flex min-h-10 items-center rounded-[8px] border border-line-strong bg-raised px-3.5 text-[13px] font-medium text-fg hover:border-accent"
        >
          Sell
        </button>
      )}
    </div>
  );
}

function DeskSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading markets" className="space-y-4">
      <div className="flex gap-2">
        <span className="skeleton block h-10 w-40 rounded-full" />
        <span className="skeleton block h-10 w-40 rounded-full" />
        <span className="skeleton block h-10 w-32 rounded-full" />
      </div>
      <div className={SPLIT}>
        <div className="min-w-0 space-y-4">
          <span className="skeleton block h-28" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="skeleton block h-20" />
            ))}
          </div>
          <span className="skeleton block h-24" />
          <span className="skeleton block h-64" />
        </div>
        <span className="skeleton block h-[520px] min-w-0" />
      </div>
    </div>
  );
}
