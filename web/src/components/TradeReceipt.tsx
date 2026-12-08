import { useEffect, useRef, useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import type { TradeReceiptData } from "../lib/types";
import { fmtPct, fmtShares, fmtUsdc, solscanTx } from "../lib/format";
import { copyText, marketShareUrl } from "../lib/marketView";

export interface TradeReceiptProps {
  receipt: TradeReceiptData;
  /** plain-English question for the receipt's market */
  question: string;
  onDismiss: () => void;
}

const SITE_URL = "https://hydraswarm.si/pmamm/";

/** Confirmation card for the last trade, with Solscan, share and challenge-link actions. */
export function TradeReceipt({ receipt: r, question, onDismiss }: TradeReceiptProps) {
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const side = r.side.toUpperCase();
  const action = r.isBuy
    ? `Bought ${side} · $${fmtUsdc(r.amountIn)} → ~${fmtShares(r.expectedOut)} shares`
    : `Sold ${side} · ${fmtShares(r.amountIn)} shares → ~$${fmtUsdc(r.expectedOut)}`;
  const up = r.priceAfter > r.priceBefore;
  const oddsLine = `Odds moved ${fmtPct(r.priceBefore)} → ${fmtPct(r.priceAfter)}`;
  const txUrl = solscanTx(r.sig);
  const tweet = [
    `I just ${r.isBuy ? "bought" : "sold"} ${side} on "${question}" on Solana devnet.`,
    `YES odds ${fmtPct(r.priceBefore)} → ${fmtPct(r.priceAfter)}.`,
    `Tx: ${txUrl}`,
    `Try it: ${SITE_URL}`,
  ].join("\n");
  const shareHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(tweet)}`;

  const copyChallenge = async () => {
    const ok = await copyText(marketShareUrl(r.marketPda));
    setCopied(ok ? "ok" : "fail");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 2000);
  };

  const action2 =
    "inline-flex min-h-10 items-center rounded-[8px] border border-line bg-well px-3 text-[13px] font-medium text-fg hover:border-line-strong";

  return (
    <section
      role="status"
      aria-label="Trade confirmed"
      className="card hx-receipt relative min-w-0 overflow-hidden px-4 py-3.5 sm:px-5"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-yes" />
      <div className="flex items-start gap-3">
        <CheckCircle2 size={20} aria-hidden className="hx-receipt-check mt-0.5 shrink-0 text-yes" />
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] font-semibold text-fg">
            Confirmed on Solana Devnet: <span className="num font-medium">{action}</span>
          </p>
          <p className="num mt-0.5 text-[13px] text-fg-muted">
            {oddsLine} <span className={up ? "text-yes" : "text-no"}>{up ? "▲" : "▼"}</span>
            <span className="ml-2 text-fg-faint">{question}</span>
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <a href={txUrl} target="_blank" rel="noopener noreferrer" className={action2}>
              View on Solscan ↗
            </a>
            <a href={shareHref} target="_blank" rel="noopener noreferrer" className={action2}>
              Share on X ↗
            </a>
            <button type="button" onClick={copyChallenge} className={action2} aria-live="polite">
              {copied === "ok" ? "Copied!" : copied === "fail" ? "Copy failed" : "Copy Challenge Link"}
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss trade receipt"
          className="-mr-1.5 -mt-1 flex size-10 shrink-0 items-center justify-center rounded-[8px] text-fg-muted hover:bg-raised hover:text-fg"
        >
          <X size={18} aria-hidden />
        </button>
      </div>
    </section>
  );
}
