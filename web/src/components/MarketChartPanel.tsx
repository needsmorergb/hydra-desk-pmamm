import { lazy, Suspense, useId, useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { fairYes, FEE_BPS, type Quote } from "../../../shared/pmamm";
import type { Direction, LoadedMarket } from "../lib/types";
import { fmtPct, fmtUsd, fmtUsdc, hhmm } from "../lib/format";
import { deriveMarketView, isBuyDirection, pushesYesUp, type MarketView } from "../lib/marketView";
import { toRaw } from "../lib/solana";
import { safeQuote } from "../hooks/usePmAmm";
import { useElementSize } from "../lib/useElementSize";
import { TabList, panelId, tabId } from "./TabList";

const Surface3D = lazy(() => import("./Surface3D"));

export interface MarketChartPanelProps {
  market: LoadedMarket;
  spot: number | null;
  previewQuote: Quote | null;
  previewDirection: Direction;
  previewAmountRaw: number;
}

type TabKey = "odds" | "decay" | "surface";
const TABS: { key: TabKey; label: string }[] = [
  { key: "odds", label: "Odds Curve" },
  { key: "decay", label: "How Liquidity Shrinks" },
  { key: "surface", label: "3D Pool Surface" },
];

/** Every tab's plot is exactly this tall, so switching tabs never moves the page. */
const STAGE_H = 250;
const M = { l: 46, r: 14, t: 14, b: 38 };
const FEE = FEE_BPS / 10_000;
const TEXT = "rgba(246,247,250,0.65)";
const GRID = "rgba(255,255,255,0.08)";
const C = {
  accent: "#4ba1e4",
  accentHi: "#a6d2f9",
  fg: "#f6f7fa",
  yes: "#00e68a",
  no: "#ff4270",
  warn: "#ffaa00",
};
const YEAR_SECS = 365 * 24 * 3600;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------------------
// Shared plot frame: exact pointer mapping, hover / touch / keyboard scrub.
// ---------------------------------------------------------------------------

interface Scales {
  w: number;
  pw: number;
  ph: number;
  x: (v: number) => number;
  y: (v: number) => number;
}

interface PlotProps {
  xDomain: [number, number];
  yDomain: [number, number];
  ariaLabel: string;
  /** where keyboard scrubbing starts */
  startX: number;
  scrubX: number | null;
  onScrub: (x: number | null) => void;
  children: (s: Scales) => ReactNode;
}

function Plot({ xDomain, yDomain, ariaLabel, startX, scrubX, onScrub, children }: PlotProps) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const w = size.width;
  const pw = Math.max(w - M.l - M.r, 1);
  const ph = STAGE_H - M.t - M.b;
  const [x0, x1] = xDomain;
  const [y0, y1] = yDomain;
  const sx = (v: number) => M.l + ((v - x0) / (x1 - x0 || 1)) * pw;
  const sy = (v: number) => M.t + (1 - (v - y0) / (y1 - y0 || 1)) * ph;

  const fromEvent = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = clamp(e.clientX - r.left - M.l, 0, pw);
    return x0 + (px / pw) * (x1 - x0);
  };
  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== "mouse") e.currentTarget.setPointerCapture(e.pointerId);
    onScrub(fromEvent(e));
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "mouse" || e.currentTarget.hasPointerCapture(e.pointerId)) onScrub(fromEvent(e));
  };
  const onLeave = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "mouse") onScrub(null);
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = ((x1 - x0) / 50) * (e.shiftKey ? 5 : 1);
    const cur = scrubX ?? startX;
    if (e.key === "ArrowRight") onScrub(clamp(cur + step, x0, x1));
    else if (e.key === "ArrowLeft") onScrub(clamp(cur - step, x0, x1));
    else if (e.key === "Home") onScrub(x0);
    else if (e.key === "End") onScrub(x1);
    else if (e.key === "Escape") onScrub(null);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={ref} className="w-full min-w-0" style={{ height: STAGE_H }}>
      {w > 0 && (
        <svg
          width={w}
          height={STAGE_H}
          viewBox={`0 0 ${w} ${STAGE_H}`}
          role="img"
          aria-label={`${ariaLabel} Use the left and right arrow keys to scrub.`}
          tabIndex={0}
          className="block cursor-crosshair select-none rounded-[8px]"
          style={{ touchAction: "none" }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={(e) => {
            if (e.pointerType !== "mouse") onScrub(null);
          }}
          onPointerCancel={() => onScrub(null)}
          onPointerLeave={onLeave}
          onKeyDown={onKey}
          onBlur={() => onScrub(null)}
        >
          {children({ w, pw, ph, x: sx, y: sy })}
        </svg>
      )}
    </div>
  );
}

function YGrid({ s, ticks, label }: { s: Scales; ticks: { v: number; text: string }[]; label: string }) {
  return (
    <g>
      {ticks.map((t) => (
        <g key={t.v}>
          <line x1={M.l} x2={M.l + s.pw} y1={s.y(t.v)} y2={s.y(t.v)} stroke={GRID} />
          <text x={M.l - 6} y={s.y(t.v) + 4} textAnchor="end" fontSize={11} fill={TEXT} className="num">
            {t.text}
          </text>
        </g>
      ))}
      <text
        transform={`translate(11 ${M.t + s.ph / 2}) rotate(-90)`}
        textAnchor="middle"
        fontSize={11}
        fill={TEXT}
      >
        {label}
      </text>
    </g>
  );
}

function XAxis({ s, ticks, label }: { s: Scales; ticks: { v: number; text: string; anchor?: "start" | "middle" | "end" }[]; label: string }) {
  const base = M.t + s.ph;
  return (
    <g>
      <line x1={M.l} x2={M.l + s.pw} y1={base} y2={base} stroke="rgba(255,255,255,0.15)" />
      {ticks.map((t, i) => (
        <text key={i} x={s.x(t.v)} y={base + 15} textAnchor={t.anchor ?? "middle"} fontSize={11} fill={TEXT} className="num">
          {t.text}
        </text>
      ))}
      <text x={M.l + s.pw / 2} y={STAGE_H - 4} textAnchor="middle" fontSize={11} fill={TEXT}>
        {label}
      </text>
    </g>
  );
}

/** Evenly spaced ticks; first/last anchored inward so labels never clip. */
function spreadTicks(a: number, b: number, n: number, fmt: (v: number) => string) {
  return Array.from({ length: n }, (_, i) => {
    const v = a + ((b - a) * i) / (n - 1);
    return { v, text: fmt(v), anchor: i === 0 ? ("start" as const) : i === n - 1 ? ("end" as const) : ("middle" as const) };
  });
}

const PCT_TICKS = [0, 0.25, 0.5, 0.75, 1].map((v) => ({ v, text: `${v * 100}%` }));

function pathOf(pts: [number, number][]): string {
  return pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(2)},${py.toFixed(2)}`).join("");
}

function Diamond({ cx, cy, color, label }: { cx: number; cy: number; color: string; label: string }) {
  const r = 7;
  return (
    <g>
      <title>{label}</title>
      <path d={`M${cx},${cy - r}L${cx + r},${cy}L${cx},${cy + r}L${cx - r},${cy}Z`} fill={color} stroke="#020205" strokeWidth={1.5} />
    </g>
  );
}

// ---------------------------------------------------------------------------
// Legend (fixed-height row above every stage)
// ---------------------------------------------------------------------------

type Swatch = "line" | "dash" | "band" | "diamond" | "dot";
function Legend({ items }: { items: { label: string; color: string; kind: Swatch }[] }) {
  return (
    <ul className="flex h-11 flex-wrap content-center items-center gap-x-4 gap-y-1 overflow-hidden text-[11.5px] text-fg-muted" aria-label="Legend">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5 whitespace-nowrap">
          <svg width="18" height="10" aria-hidden="true">
            {it.kind === "line" && <line x1="1" x2="17" y1="5" y2="5" stroke={it.color} strokeWidth="2" />}
            {it.kind === "dash" && <line x1="1" x2="17" y1="5" y2="5" stroke={it.color} strokeWidth="1.5" strokeDasharray="3 3" />}
            {it.kind === "band" && <rect x="1" y="1" width="16" height="8" rx="2" fill={it.color} opacity="0.35" />}
            {it.kind === "diamond" && <path d="M9,0L14,5L9,10L4,5Z" fill={it.color} />}
            {it.kind === "dot" && <circle cx="9" cy="5" r="3.5" fill={it.color} />}
          </svg>
          {it.label}
        </li>
      ))}
    </ul>
  );
}

function Caption({ children }: { children: ReactNode }) {
  return (
    <p aria-live="polite" className="mt-2 line-clamp-2 h-10 overflow-hidden text-[12px] leading-5 text-fg-muted">
      {children}
    </p>
  );
}

function EmptyStage({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center justify-center rounded-[8px] border border-dashed border-line px-6 text-center text-[13px] text-fg-muted" style={{ height: STAGE_H }}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: Odds Curve (fair odds vs SOL) or Bet Impact Curve (no strike)
// ---------------------------------------------------------------------------

interface PreviewProps {
  market: LoadedMarket;
  view: MarketView;
  spot: number | null;
  previewQuote: Quote | null;
  previewDirection: Direction;
  previewAmountRaw: number;
}

/** amber when the bet pushes the pool past the bot's fair odds, else the side's colour */
function afterColor(dir: Direction, after: number, fair: number | null): string {
  const up = pushesYesUp(dir);
  if (fair !== null && (up ? after > fair : after < fair)) return C.warn;
  return up ? C.yes : C.no;
}

function OddsCurve({ market, view, spot, previewQuote, previewDirection }: PreviewProps) {
  const [scrub, setScrub] = useState<number | null>(null);
  const { state, strike, fair } = view;
  const strikeV = strike as number;
  const sigma = market.rec?.sigmaAnnual as number;
  const settled = market.rec?.resolved?.spot;
  const resolved = state.resolved;
  const settleSpot = resolved && typeof settled === "number" && Number.isFinite(settled) ? settled : null;

  const curve = (s: number) => (resolved ? (s > strikeV ? 1 : 0) : fairYes(s, strikeV, state.secondsLeft, sigma));

  const [x0, x1] = useMemo(() => {
    const sd = sigma * Math.sqrt(Math.max(state.secondsLeft, 60) / YEAR_SECS);
    let half = Math.max(3 * sd * strikeV, 0.004 * strikeV);
    const ref = resolved ? settleSpot : spot;
    if (ref !== null) half = Math.max(half, Math.abs(ref - strikeV) * 1.25);
    return [strikeV - half, strikeV + half] as [number, number];
  }, [sigma, state.secondsLeft, strikeV, resolved, settleSpot, spot]);

  const N = 120;
  const xs = Array.from({ length: N + 1 }, (_, i) => x0 + ((x1 - x0) * i) / N);
  const after = previewQuote?.priceAfter ?? null;
  const showPool = !resolved && !state.expired;

  const legend = [
    { label: "Bot Fair Odds", color: C.accentHi, kind: "line" as const },
    ...(resolved ? [] : [{ label: "±2% Fee Zone", color: C.accent, kind: "band" as const }]),
    ...(showPool ? [{ label: "Pool Odds Now", color: C.fg, kind: "dash" as const }] : []),
    ...(showPool ? [{ label: "After Your Bet", color: after !== null ? afterColor(previewDirection, after, fair) : C.yes, kind: "diamond" as const }] : []),
  ];

  const readout =
    scrub !== null
      ? resolved
        ? `At $${scrub.toFixed(2)} this market pays ${scrub > strikeV ? "YES" : "NO"}.`
        : `If SOL moves to $${scrub.toFixed(2)} → fair odds become ${fmtPct(curve(scrub))}.`
      : resolved
        ? settleSpot !== null
          ? `SOL settled at ${fmtUsd(settleSpot)} vs the ${fmtUsd(strikeV)} target, so ${state.winner === "yes" ? "YES" : "NO"} won.`
          : `Settled: ${state.winner === "yes" ? "YES" : "NO"} won.`
        : after !== null
          ? `Your bet moves the pool from ${fmtPct(state.price)} to ${fmtPct(after)}${
              fair !== null ? ` vs bot fair ${fmtPct(fair)}${afterColor(previewDirection, after, fair) === C.warn ? ", past fair value" : ""}` : ""
            }.`
          : "Hover, drag or use arrow keys to see fair odds at other SOL prices.";

  const ticksN = 5;
  return (
    <>
      <Legend items={legend} />
      <Plot
        xDomain={[x0, x1]}
        yDomain={[0, 1]}
        ariaLabel={`Odds curve: bot fair YES odds against SOL price, target ${fmtUsd(strikeV)}.`}
        startX={spot ?? strikeV}
        scrubX={scrub}
        onScrub={setScrub}
      >
        {(s) => {
          const fairPts = xs.map((v) => [s.x(v), s.y(curve(v))] as [number, number]);
          const bandTop = xs.map((v) => [s.x(v), s.y(Math.min(1, curve(v) + FEE))] as [number, number]);
          const bandBot = xs.map((v) => [s.x(v), s.y(Math.max(0, curve(v) - FEE))] as [number, number]).reverse();
          const spotIn = spot !== null && spot >= x0 && spot <= x1;
          const ticks = spreadTicks(x0, x1, s.w < 420 ? 4 : ticksN, (v) => `$${v.toFixed(2)}`);
          return (
            <>
              <YGrid s={s} ticks={PCT_TICKS} label="YES odds" />
              <XAxis s={s} ticks={ticks} label={resolved ? "SOL price at settlement" : "SOL price at expiry"} />
              {!resolved && <path d={`${pathOf(bandTop)}${pathOf(bandBot).replace("M", "L")}Z`} fill={C.accent} opacity={0.16} />}
              <line x1={s.x(strikeV)} x2={s.x(strikeV)} y1={M.t} y2={M.t + s.ph} stroke={C.fg} strokeOpacity={0.45} strokeDasharray="4 4" />
              <text x={s.x(strikeV) + 5} y={M.t + 11} fontSize={11} fill={TEXT} className="num">
                Target ${strikeV.toFixed(2)}
              </text>
              <path d={pathOf(fairPts)} fill="none" stroke={C.accentHi} strokeWidth={2} />
              {showPool && (
                <line x1={M.l} x2={M.l + s.pw} y1={s.y(state.price)} y2={s.y(state.price)} stroke={C.fg} strokeOpacity={0.7} strokeDasharray="5 4" />
              )}
              {!resolved && spotIn && (
                <>
                  <line x1={s.x(spot!)} x2={s.x(spot!)} y1={M.t} y2={M.t + s.ph} stroke={C.accent} strokeOpacity={0.35} />
                  <text
                    x={s.x(spot!) + (s.x(spot!) > M.l + s.pw - 70 ? -5 : 5)}
                    y={M.t + s.ph - 6}
                    textAnchor={s.x(spot!) > M.l + s.pw - 70 ? "end" : "start"}
                    fontSize={11}
                    fill={TEXT}
                    className="num"
                  >
                    SOL now ${spot!.toFixed(2)}
                  </text>
                  {showPool && <circle cx={s.x(spot!)} cy={s.y(state.price)} r={4} fill={C.fg} />}
                  {showPool && after !== null && (
                    <>
                      <line
                        x1={s.x(spot!)}
                        x2={s.x(spot!)}
                        y1={s.y(state.price)}
                        y2={s.y(after)}
                        stroke={afterColor(previewDirection, after, fair)}
                        strokeWidth={2}
                      />
                      <Diamond cx={s.x(spot!)} cy={s.y(after)} color={afterColor(previewDirection, after, fair)} label={`After your bet: ${fmtPct(after)}`} />
                    </>
                  )}
                </>
              )}
              {settleSpot !== null && settleSpot >= x0 && settleSpot <= x1 && (
                <>
                  <line x1={s.x(settleSpot)} x2={s.x(settleSpot)} y1={M.t} y2={M.t + s.ph} stroke={state.winner === "yes" ? C.yes : C.no} strokeOpacity={0.7} />
                  <text
                    x={s.x(settleSpot) + (s.x(settleSpot) > M.l + s.pw - 90 ? -5 : 5)}
                    y={M.t + s.ph - 6}
                    textAnchor={s.x(settleSpot) > M.l + s.pw - 90 ? "end" : "start"}
                    fontSize={11}
                    fill={TEXT}
                    className="num"
                  >
                    Settled ${settleSpot.toFixed(2)}
                  </text>
                </>
              )}
              {scrub !== null && (
                <>
                  <line x1={s.x(scrub)} x2={s.x(scrub)} y1={M.t} y2={M.t + s.ph} stroke={C.fg} strokeOpacity={0.5} strokeWidth={1} />
                  <circle cx={s.x(scrub)} cy={s.y(curve(scrub))} r={4.5} fill={C.accentHi} stroke="#020205" strokeWidth={1.5} />
                </>
              )}
            </>
          );
        }}
      </Plot>
      <Caption>{readout}</Caption>
    </>
  );
}

/** Rounds a size up to a 1/2/5 × 10^n step. */
function niceCeil(v: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-9))));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

function BetImpactCurve({ market, view, previewQuote, previewDirection, previewAmountRaw }: PreviewProps) {
  const [scrub, setScrub] = useState<number | null>(null);
  const { state } = view;
  const isBuy = isBuyDirection(previewDirection);
  const buyUsd = isBuy && previewAmountRaw > 0 ? previewAmountRaw / 1e6 : 0;
  const S = niceCeil(Math.max(10, ((state.x + state.y) / 1e6) * 0.5, buyUsd * 1.15));

  /** signed USD size (+ buys YES, − buys NO) → pool YES odds after that bet */
  const oddsAfter = (usd: number): number | null => {
    if (Math.abs(usd) < 1e-6) return state.price;
    const q = safeQuote(market, usd > 0 ? "usdcToYes" : "usdcToNo", Math.abs(usd) * 1e6);
    return q ? q.priceAfter : null;
  };

  const samples = useMemo(() => {
    const out: [number, number][] = [];
    const n = 80;
    for (let i = 0; i <= n; i++) {
      const usd = -S + (2 * S * i) / n;
      const p = oddsAfter(usd);
      if (p !== null) out.push([usd, p]);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market, S, state.price]);

  const after = previewQuote?.priceAfter ?? null;
  // Buys sit at their USD size; sells sit where the buy curve reaches the same odds.
  let markerX: number | null = null;
  if (after !== null) {
    if (isBuy) markerX = (pushesYesUp(previewDirection) ? 1 : -1) * buyUsd;
    else {
      for (let i = 1; i < samples.length; i++) {
        const [ua, pa] = samples[i - 1];
        const [ub, pb] = samples[i];
        if ((pa - after) * (pb - after) <= 0 && pa !== pb) {
          markerX = ua + ((after - pa) / (pb - pa)) * (ub - ua);
          break;
        }
      }
    }
  }
  const color = after !== null ? afterColor(previewDirection, after, null) : C.yes;
  const scrubP = scrub !== null ? oddsAfter(scrub) : null;
  const sideOf = (usd: number) => (usd >= 0 ? "YES" : "NO");

  const readout =
    scrub !== null && scrubP !== null
      ? Math.abs(scrub) < 0.005
        ? `No bet → pool stays at ${fmtPct(state.price)} YES.`
        : `A $${Math.abs(scrub).toFixed(2)} ${sideOf(scrub)} bet → pool odds become ${fmtPct(scrubP)} YES.`
      : after !== null
        ? `Your bet moves the pool from ${fmtPct(state.price)} to ${fmtPct(after)} YES. This pool has no SOL target, so there is no bot fair value.`
        : "This pool has no SOL target on record, so the chart shows how bet size moves its odds. Hover or use arrow keys.";

  const legend = [
    { label: "Pool Odds After a Bet", color: C.accentHi, kind: "line" as const },
    { label: "Pool Odds Now", color: C.fg, kind: "dash" as const },
    { label: "After Your Bet", color, kind: "diamond" as const },
  ];

  return (
    <>
      <Legend items={legend} />
      <Plot
        xDomain={[-S, S]}
        yDomain={[0, 1]}
        ariaLabel={`Bet impact curve: pool YES odds after a bet of up to $${S} on NO (left) or YES (right).`}
        startX={0}
        scrubX={scrub}
        onScrub={setScrub}
      >
        {(s) => {
          const fmtTick = (v: number) => (Math.abs(v) < 1e-9 ? "$0" : `$${Math.abs(v).toLocaleString("en-US")} ${sideOf(v)}`);
          const ticks = (s.w < 420 ? [-S, 0, S] : [-S, -S / 2, 0, S / 2, S]).map((v, i, arr) => ({
            v,
            text: fmtTick(v),
            anchor: i === 0 ? ("start" as const) : i === arr.length - 1 ? ("end" as const) : ("middle" as const),
          }));
          const pts = samples.map(([u, p]) => [s.x(u), s.y(p)] as [number, number]);
          return (
            <>
              <YGrid s={s} ticks={PCT_TICKS} label="YES odds" />
              <XAxis s={s} ticks={ticks} label="Bet size (← buy NO · buy YES →)" />
              <line x1={s.x(0)} x2={s.x(0)} y1={M.t} y2={M.t + s.ph} stroke={C.fg} strokeOpacity={0.3} strokeDasharray="3 4" />
              <line x1={M.l} x2={M.l + s.pw} y1={s.y(state.price)} y2={s.y(state.price)} stroke={C.fg} strokeOpacity={0.7} strokeDasharray="5 4" />
              <path d={pathOf(pts)} fill="none" stroke={C.accentHi} strokeWidth={2} />
              <circle cx={s.x(0)} cy={s.y(state.price)} r={4} fill={C.fg} />
              {after !== null && markerX !== null && (
                <Diamond cx={s.x(clamp(markerX, -S, S))} cy={s.y(after)} color={color} label={`After your bet: ${fmtPct(after)}`} />
              )}
              {scrub !== null && scrubP !== null && (
                <>
                  <line x1={s.x(scrub)} x2={s.x(scrub)} y1={M.t} y2={M.t + s.ph} stroke={C.fg} strokeOpacity={0.5} />
                  <circle cx={s.x(scrub)} cy={s.y(scrubP)} r={4.5} fill={C.accentHi} stroke="#020205" strokeWidth={1.5} />
                </>
              )}
            </>
          );
        }}
      </Plot>
      <Caption>{readout}</Caption>
    </>
  );
}

// ---------------------------------------------------------------------------
// Tab 2: How Liquidity Shrinks  —  L_eff(t) = L₀·√(T−t)
// ---------------------------------------------------------------------------

function LiquidityDecay({ market, view }: { market: LoadedMarket; view: MarketView }) {
  const [scrub, setScrub] = useState<number | null>(null);
  const gradId = useId();
  const lZero = toRaw(market.acct).lZero;
  const endTs = view.endTs;
  const startTs = endTs - view.spanSecs;
  const now = Date.now() / 1000;
  const L = (t: number) => lZero * Math.sqrt(Math.max(endTs - t, 1));
  const lMax = L(startTs);
  const lNow = L(now);
  const live = now < endTs && !view.state.resolved;
  const nowPct = lMax > 0 ? lNow / lMax : 0;

  const caption =
    scrub !== null
      ? `${fmtMinsLeft(endTs - scrub)} left → pool depth ${fmtDepth(L(scrub))} (${fmtPct(L(scrub) / lMax, 0)} of opening depth).`
      : live
        ? `The pool is ${fmtPct(nowPct, 0)} as deep as at open, so the same bet moves the odds about ${(1 / Math.max(nowPct, 1e-6)).toFixed(1)}× more than it did at open.`
        : "This pool has reached expiry: depth fell toward zero, which is why pm-AMM prices converge to the outcome.";

  const legend = [
    { label: "Pool Depth L_eff = L₀·√(T−t)", color: C.accentHi, kind: "line" as const },
    ...(live ? [{ label: "Now", color: C.fg, kind: "dot" as const }] : []),
  ];

  return (
    <>
      <Legend items={legend} />
      <Plot
        xDomain={[startTs, endTs]}
        yDomain={[0, lMax || 1]}
        ariaLabel={`Pool depth from ${fmtDepth(lMax)} at open down to zero at expiry; now ${fmtDepth(lNow)}.`}
        startX={live ? now : startTs}
        scrubX={scrub}
        onScrub={setScrub}
      >
        {(s) => {
          const n = 100;
          const pts: [number, number][] = Array.from({ length: n + 1 }, (_, i) => {
            const t = startTs + (view.spanSecs * i) / n;
            return [s.x(t), s.y(L(t))];
          });
          pts[pts.length - 1] = [s.x(endTs), s.y(0)];
          const area = `${pathOf(pts)}L${s.x(endTs)},${s.y(0)}L${s.x(startTs)},${s.y(0)}Z`;
          const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ v: f * lMax, text: fmtDepth(f * lMax) }));
          const xTicks = [
            { v: startTs, text: `Open ${hhmm(startTs)}`, anchor: "start" as const },
            ...(s.w >= 420 ? [{ v: startTs + view.spanSecs / 2, text: hhmm(startTs + view.spanSecs / 2), anchor: "middle" as const }] : []),
            { v: endTs, text: `Expiry ${hhmm(endTs)}`, anchor: "end" as const },
          ];
          const nx = s.x(clamp(now, startTs, endTs));
          return (
            <>
              <defs>
                <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={C.accent} stopOpacity={0.38} />
                  <stop offset="100%" stopColor={C.accent} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <YGrid s={s} ticks={yTicks} label="Pool depth" />
              <XAxis s={s} ticks={xTicks} label="Time (UTC)" />
              <path d={area} fill={`url(#${gradId})`} />
              <path d={pathOf(pts)} fill="none" stroke={C.accentHi} strokeWidth={2} />
              {live && (
                <>
                  <line x1={nx} x2={nx} y1={M.t + 14} y2={M.t + s.ph} stroke={C.fg} strokeOpacity={0.55} strokeDasharray="3 3" />
                  {/* "Now" sits at the top of the plot; "Expiry" lives in the tick row, so they never overlap. */}
                  <text x={nx} y={M.t + 10} textAnchor={nx > M.l + s.pw - 24 ? "end" : nx < M.l + 24 ? "start" : "middle"} fontSize={11} fill={TEXT}>
                    Now
                  </text>
                  <circle cx={nx} cy={s.y(lNow)} r={4.5} fill={C.fg} stroke="#020205" strokeWidth={1.5} />
                </>
              )}
              {scrub !== null && (
                <>
                  <line x1={s.x(scrub)} x2={s.x(scrub)} y1={M.t} y2={M.t + s.ph} stroke={C.fg} strokeOpacity={0.5} />
                  <circle cx={s.x(scrub)} cy={s.y(L(scrub))} r={4.5} fill={C.accentHi} stroke="#020205" strokeWidth={1.5} />
                </>
              )}
            </>
          );
        }}
      </Plot>
      <Caption>{caption}</Caption>
    </>
  );
}

function fmtDepth(raw: number): string {
  return `$${fmtUsdc(raw, 0)}`;
}

function fmtMinsLeft(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.round(s / 60)}m`;
  return `${s}s`;
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export function MarketChartPanel({ market, spot, previewQuote, previewDirection, previewAmountRaw }: MarketChartPanelProps) {
  const [tab, setTab] = useState<TabKey>("odds");
  const baseId = useId();
  const view = deriveMarketView(market, spot, Date.now() / 1000);
  const { state, strike, fair } = view;
  const sigma = market.rec?.sigmaAnnual;
  const hasFairCurve = strike !== null && typeof sigma === "number" && Number.isFinite(sigma) && sigma > 0;
  const tradable = !state.resolved && !state.expired;

  const after = previewQuote?.priceAfter ?? null;
  const shiftPts = after !== null ? (after - state.price) * 100 : null;
  const spotDelta = spot !== null && strike !== null ? spot - strike : null;
  const tradeLabel = `${isBuyDirection(previewDirection) ? "Buy" : "Sell"} ${pushesYesUp(previewDirection) === isBuyDirection(previewDirection) ? "YES" : "NO"}`;

  const preview: PreviewProps = { market, view, spot, previewQuote, previewDirection, previewAmountRaw };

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
          : tradable
            ? "Enter an amount in the ticket"
            : "Trading closed",
    },
  ];

  const tauNow = clamp(state.secondsLeft / Math.max(view.spanSecs, 1), 0.08, 0.96);
  const surfaceSpot = spot !== null && strike !== null && strike > 0 ? clamp((spot - strike) / (strike * 0.03), -1, 1) : 0;

  const renderTab = (key: TabKey) => {
    if (key === "odds") {
      if (hasFairCurve) return <OddsCurve {...preview} />;
      if (tradable) return <BetImpactCurve {...preview} />;
      return (
        <>
          <Legend items={[]} />
          <EmptyStage>Trading on this pool is closed and it has no SOL target on record, so there is no odds curve to draw.</EmptyStage>
          <Caption>Pick a live market to see how bets move its odds.</Caption>
        </>
      );
    }
    if (key === "decay") return <LiquidityDecay market={market} view={view} />;
    return (
      <>
        <Legend
          items={[
            { label: "Pool Price Ridge", color: C.accentHi, kind: "line" },
            { label: "Pool Odds Now", color: C.fg, kind: "dot" },
            { label: "SOL vs Target", color: surfaceSpot >= 0 ? C.yes : C.no, kind: "dash" },
          ]}
        />
        <Suspense fallback={<div className="skeleton w-full" style={{ height: STAGE_H }} />}>
          <Surface3D marketKey={market.key} yesProb={state.price} spotDelta={surfaceSpot} tauNow={tauNow} height={STAGE_H} />
        </Suspense>
        <Caption>
          The whole pm-AMM price surface: odds across price spread and time left. It flattens as pool depth shrinks toward expiry.
        </Caption>
      </>
    );
  };

  return (
    <section aria-label="Market charts" className="well min-w-0 px-4 py-4 sm:px-5">
      <TabList tabs={TABS} value={tab} onChange={setTab} idBase={baseId} ariaLabel="Chart view" />
      {TABS.map((t) => (
        <div
          key={t.key}
          role="tabpanel"
          id={panelId(baseId, t.key)}
          aria-labelledby={tabId(baseId, t.key)}
          hidden={t.key !== tab}
          className="mt-2 min-w-0"
        >
          {t.key === tab && renderTab(t.key)}
        </div>
      ))}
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
    </section>
  );
}
