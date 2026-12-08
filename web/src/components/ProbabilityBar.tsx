import { fmtCents } from "../lib/marketView";

export interface ProbabilityBarProps {
  /** current YES price in [0,1] */
  yesProb: number;
  /** projected YES price after the trade in the ticket, or null */
  previewPriceAfter: number | null;
  /** bot fair YES odds, or null */
  fairYes: number | null;
  /** set once the market settled */
  winner?: "yes" | "no" | null;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));

/** Flat split YES/NO odds bar with an optional labeled bot-fair tick. */
export function ProbabilityBar({ yesProb, previewPriceAfter, fairYes, winner = null }: ProbabilityBarProps) {
  const p = clamp01(yesProb);
  const after = previewPriceAfter !== null && Number.isFinite(previewPriceAfter) ? clamp01(previewPriceAfter) : null;
  const showAfter = after !== null && Math.abs(after - p) >= 0.0005;
  const fair = fairYes !== null && Number.isFinite(fairYes) ? clamp01(fairYes) : null;
  const pct = Math.round(p * 100);
  const label = winner
    ? `Settled: ${winner.toUpperCase()} won`
    : `YES ${(p * 100).toFixed(1)} percent, NO ${((1 - p) * 100).toFixed(1)} percent`;
  // keep the fair label inside the bar's width at the edges
  const fairAlign = fair === null ? "" : fair < 0.18 ? "translate-x-0" : fair > 0.82 ? "-translate-x-full" : "-translate-x-1/2";

  return (
    <div className="card px-4 py-4 sm:px-5">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11.5px] font-medium tracking-[0.1em] text-fg-faint">YES SHARE</p>
          <p className="num mt-0.5 text-[22px] leading-7 text-yes">
            YES {fmtCents(p)}
            {showAfter && (
              <span className="ml-1.5 text-[13px] text-fg-muted">
                → {fmtCents(after)} {after! > p ? "▲" : "▼"}
              </span>
            )}
          </p>
        </div>
        <div className="min-w-0 text-right">
          <p className="text-[11.5px] font-medium tracking-[0.1em] text-fg-faint">NO SHARE</p>
          <p className="num mt-0.5 text-[22px] leading-7 text-no">
            {showAfter && (
              <span className="mr-1.5 text-[13px] text-fg-muted">
                {1 - after! > 1 - p ? "▲" : "▼"} {fmtCents(1 - after!)} ←
              </span>
            )}
            NO {fmtCents(1 - p)}
          </p>
        </div>
      </div>

      <div className="relative mt-3">
        <div
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={label}
          aria-label="Pool odds for YES"
          className="hx-prob-bar relative h-2 w-full overflow-hidden rounded-full bg-no/65"
        >
          <span
            className="absolute inset-0 bg-gradient-to-r from-yes/80 to-yes shadow-[0_0_12px_rgba(0,255,157,0.6)]"
            style={{ transform: `scaleX(${p})` }}
          />
        </div>
        {fair !== null && (
          <>
            <span
              aria-hidden
              className="absolute -top-[4px] h-4 w-px bg-fg"
              style={{ left: `${fair * 100}%` }}
            />
            <span
              className={`num absolute top-[16px] text-[11px] whitespace-nowrap text-fg-muted ${fairAlign}`}
              style={{ left: `${fair * 100}%` }}
            >
              Bot fair odds {fmtCents(fair)}
            </span>
          </>
        )}
      </div>

      <p className={`text-[12.5px] text-fg-faint ${fair !== null ? "mt-7" : "mt-2.5"}`}>
        Each share pays <span className="text-fg-muted">$1.00 if right, $0 if wrong</span>. The price is the pool's live
        odds.
      </p>
    </div>
  );
}
