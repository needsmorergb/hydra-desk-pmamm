import { useId, useRef, useState, type KeyboardEvent } from "react";
import type { Quote } from "../../../shared/pmamm";
import type { Direction, LoadedMarket } from "../lib/types";
import { fmtPct, fmtUsd, fmtUsdc } from "../lib/format";
import { deriveMarketView, isBuyDirection, pushesYesUp } from "../lib/marketView";

export interface MarketChartPanelProps {
  market: LoadedMarket;
  spot: number | null;
  previewQuote: Quote | null;
  previewDirection: Direction;
  previewAmountRaw: number;
}

type TabKey = "odds" | "decay" | "surface";
const TABS: { key: TabKey; label: string; blurb: string }[] = [
  {
    key: "odds",
    label: "Odds Curve",
    blurb: "How the pool's YES price moves as money flows in. Bigger bets move the odds further.",
  },
  {
    key: "decay",
    label: "Liquidity Decay",
    blurb: "pm-AMM pools thin out as expiry nears, so the same bet moves odds more in the final minutes.",
  },
  {
    key: "surface",
    label: "3D Pool Surface",
    blurb: "Price across both time left and pool balance, the full shape this market trades on.",
  },
];

/**
 * Chart panel slot. Slice 2 renders a live numeric preview behind the tab
 * header; Slice 3 drops the interactive SVG + 3D surface into this file,
 * keeping `MarketChartPanelProps` as the contract.
 */
export function MarketChartPanel({ market, spot, previewQuote, previewDirection, previewAmountRaw }: MarketChartPanelProps) {
  const [tab, setTab] = useState<TabKey>("odds");
  const baseId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const view = deriveMarketView(market, spot, Date.now() / 1000);
  const { state, strike, fair } = view;
  const active = TABS.find((t) => t.key === tab)!;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.findIndex((t) => t.key === tab);
    let n = i;
    if (e.key === "ArrowRight") n = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = TABS.length - 1;
    else return;
    e.preventDefault();
    setTab(TABS[n].key);
    tabRefs.current[n]?.focus();
  };

  const after = previewQuote?.priceAfter ?? null;
  const shiftPts = after !== null ? (after - state.price) * 100 : null;
  const spotDelta = spot !== null && strike !== null ? spot - strike : null;
  const tradeLabel = `${isBuyDirection(previewDirection) ? "Buy" : "Sell"} ${pushesYesUp(previewDirection) === isBuyDirection(previewDirection) ? "YES" : "NO"}`;

  const cells: { label: string; value: string; sub: string; tone?: string }[] = [
    {
      label: "SOL now vs target",
      value: spot !== null && strike !== null ? `${fmtUsd(spot)} / ${fmtUsd(strike)}` : fmtUsd(spot),
      sub:
        spotDelta === null
          ? strike === null
            ? "This pool has no SOL target on record"
            : "Live SOL price loading"
          : `${spotDelta >= 0 ? "▲" : "▼"} ${fmtUsd(Math.abs(spotDelta))} ${spotDelta >= 0 ? "above" : "below"} target`,
      tone: spotDelta === null ? undefined : spotDelta >= 0 ? "text-yes" : "text-no",
    },
    {
      label: "Bot fair odds (YES)",
      value: fmtPct(fair),
      sub: fair === null ? "Needs live SOL price and the bot's volatility" : "Lognormal fair value from live SOL",
    },
    {
      label: "Pool depth L_eff",
      value: state.resolved ? "--" : fmtUsdc(state.lEff, 0),
      sub: state.resolved ? "Pool settled" : "Shrinks toward expiry",
    },
    {
      label: "Projected odds shift",
      value: after !== null ? `${fmtPct(state.price)} → ${fmtPct(after)}` : "--",
      sub:
        shiftPts !== null
          ? `${shiftPts >= 0 ? "▲" : "▼"} ${Math.abs(shiftPts).toFixed(2)} pts YES · ${tradeLabel} ${
              isBuyDirection(previewDirection) ? `$${fmtUsdc(previewAmountRaw)}` : `${fmtUsdc(previewAmountRaw)} sh`
            }`
          : state.resolved || state.expired
            ? "Trading closed"
            : "Enter an amount in the ticket",
    },
  ];

  return (
    <section aria-label="Market charts" className="well min-w-0 px-4 py-4 sm:px-5">
      <div className="flex items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Chart view"
          onKeyDown={onKey}
          className="-mx-1 flex min-w-0 gap-1 overflow-x-auto px-1 py-1"
        >
          {TABS.map((t, i) => {
            const selected = t.key === tab;
            return (
              <button
                key={t.key}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${t.key}`}
                aria-selected={selected}
                aria-controls={`${baseId}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setTab(t.key)}
                className={`min-h-10 shrink-0 rounded-[8px] px-3 text-[13px] font-medium whitespace-nowrap transition-colors ${
                  selected ? "bg-raised text-fg shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-fg-muted hover:text-fg"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      <div role="tabpanel" id={`${baseId}-panel`} aria-labelledby={`${baseId}-tab-${tab}`} className="mt-3">
        <p className="text-[13px] text-fg-muted">{active.blurb}</p>
        <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {cells.map((c) => (
            <div key={c.label} className="rounded-[8px] border border-line bg-surface px-3 py-2.5">
              <dt className="text-[12px] text-fg-faint">{c.label}</dt>
              <dd className="num mt-0.5 text-[16px] text-fg">{c.value}</dd>
              <dd className={`mt-0.5 text-[12px] ${c.tone ?? "text-fg-faint"}`}>{c.sub}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[11.5px] text-fg-faint">Live numbers from the on-chain pool and the Jupiter SOL price.</p>
      </div>
    </section>
  );
}
