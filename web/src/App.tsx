import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { ExternalLink, X } from "lucide-react";
import { usePmAmm } from "./hooks/usePmAmm";
import type { ToastItem } from "./lib/types";
import { solscanTx } from "./lib/format";
import { Navbar } from "./components/Navbar";
import { Hero } from "./components/Hero";
import { Footer } from "./components/Footer";
import { TradingWorkspace } from "./components/TradingWorkspace";
import { LowerWorkbench } from "./components/LowerWorkbench";
import { RaceView } from "./components/RaceView";
import { TabList, panelId, tabId } from "./components/TabList";
import { HydraTeaser } from "./components/HydraTeaser";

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

type Mode = "race" | "sol";

const MODE_TABS: { key: Mode; label: ReactNode }[] = [
  {
    key: "race",
    label: (
      <>
        <span className="sm:hidden">5-Token Race</span>
        <span className="hidden sm:inline">Hourly 5-Token Scout Race</span>
      </>
    ),
  },
  {
    key: "sol",
    label: (
      <>
        <span className="sm:hidden">SOL Sandbox</span>
        <span className="hidden sm:inline">SOL Price Agent &amp; Sandbox</span>
      </>
    ),
  },
];

/** `#race` / `#sol` pick the view; any other hash (e.g. the skip link's #main-content) is ignored. */
function modeFromHash(): Mode | null {
  const h = window.location.hash.slice(1);
  return h === "race" || h === "sol" ? h : null;
}

export function App() {
  const pm = usePmAmm();
  // a `?market=` deep link targets the SOL desk, so it opens there unless the hash says otherwise
  const [mode, setModeState] = useState<Mode>(() => modeFromHash() ?? (pm.linkedMarketPda ? "sol" : "race"));
  const modeBase = useId();

  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}#${m}`);
  }, []);

  // pause every hx-* loop while the tab is hidden
  useEffect(() => {
    const sync = () => document.documentElement.classList.toggle("hx-paused", document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    const onHash = () => {
      const m = modeFromHash();
      if (m) setModeState(m);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <Navbar pm={pm} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <div className="mx-auto max-w-6xl px-4 pt-4">
          <TabList tabs={MODE_TABS} value={mode} onChange={setMode} idBase={modeBase} ariaLabel="Choose a market" variant="segmented" fullWidthMobile />
        </div>
        <div role="tabpanel" id={panelId(modeBase, mode)} aria-labelledby={tabId(modeBase, mode)}>
          {mode === "race" ? (
            <RaceView pm={pm} onSwitchToSol={() => setMode("sol")} />
          ) : (
            <>
              <Hero pm={pm} />
              <TradingWorkspace pm={pm} />
              <LowerWorkbench pm={pm} />
            </>
          )}
        </div>
        <HydraTeaser />
      </main>
      <Footer />
      <Toasts items={pm.toasts} onDismiss={pm.dismissToast} />
    </>
  );
}
