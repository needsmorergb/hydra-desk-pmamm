import { ExternalLink, X } from "lucide-react";
import { usePmAmm } from "./hooks/usePmAmm";
import type { ToastItem } from "./lib/types";
import { solscanTx } from "./lib/format";
import { Navbar } from "./components/Navbar";
import { Hero } from "./components/Hero";
import { Footer } from "./components/Footer";
import { TradingWorkspace } from "./components/TradingWorkspace";
import { LowerWorkbench } from "./components/LowerWorkbench";

const TOAST_TONE: Record<ToastItem["kind"], string> = {
  ok: "border-l-accent",
  err: "border-l-warn",
  info: "border-l-line-strong",
};

function Toasts({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4 sm:w-[360px]"
    >
      {items.map((t) => (
        <div
          key={t.id}
          role={t.kind === "err" ? "alert" : "status"}
          className={`pointer-events-auto w-full animate-fade-in rounded-[12px] border border-line-strong border-l-[3px] bg-raised px-4 py-3 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)] ${TOAST_TONE[t.kind]}`}
        >
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-fg">{t.title}</p>
              {t.sub && <p className="mt-0.5 text-[13px] leading-snug text-fg-muted">{t.sub}</p>}
              {t.sig && (
                <a
                  href={solscanTx(t.sig)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-[12.5px] text-accent-hi hover:underline"
                >
                  View on Solscan <ExternalLink size={12} aria-hidden />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded p-0.5 text-fg-faint hover:text-fg"
            >
              <X size={15} aria-hidden />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function App() {
  const pm = usePmAmm();
  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <Navbar pm={pm} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <Hero pm={pm} />
        <TradingWorkspace pm={pm} />
        <LowerWorkbench pm={pm} />
      </main>
      <Footer />
      <Toasts items={pm.toasts} onDismiss={pm.dismissToast} />
    </>
  );
}
