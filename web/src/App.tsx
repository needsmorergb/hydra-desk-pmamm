import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { ExternalLink, X } from "lucide-react";
import { usePmAmm } from "./hooks/usePmAmm";
import { usePmRace } from "./hooks/usePmRace";
import { deriveMarketView } from "./lib/marketView";
import type { ToastItem } from "./lib/types";
import { solscanTx } from "./lib/format";
import { Navbar } from "./components/Navbar";
import { Hero } from "./components/Hero";
import { Footer } from "./components/Footer";
import { TradingWorkspace } from "./components/TradingWorkspace";
import { LowerWorkbench } from "./components/LowerWorkbench";
import { RaceView } from "./components/RaceView";
import { HydraTeaser } from "./components/HydraTeaser";
import { ArenaContext, useArenaLeaderboard, type ArenaCtx } from "./hooks/useArenaLeaderboard";
import type { FlexCardSpec } from "./lib/flexCard";
import { ArenaBanner } from "./components/ArenaBanner";
import { MyArenaHud } from "./components/MyArenaHud";
import { LeaderboardView } from "./components/LeaderboardView";
import { FlexCardModal } from "./components/FlexCardModal";
import { BacktestView } from "./components/BacktestView";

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
          className={`pointer-events-auto w-full animate-fade-in rounded-[16px] border border-line-strong border-l-[3px] bg-raised px-4 py-3 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)] ${TOAST_TONE[t.kind]}`}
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

type Mode = "race" | "leaderboard" | "sol" | "backtest";
const MODES: readonly Mode[] = ["race", "leaderboard", "sol", "backtest"];

const MODE_LABEL: Record<Mode, ReactNode> = {
  race: "Scout Race",
  sol: "SOL Sandbox",
  leaderboard: "Season ladder",
  backtest: "Backtest",
};
const MODE_ORDER: readonly Mode[] = ["race", "sol", "leaderboard", "backtest"];

/** `#race` / `#leaderboard` / `#sol` / `#backtest` pick the view; any other hash (e.g. the skip link's #main-content) is ignored. */
function modeFromHash(): Mode | null {
  const h = window.location.hash.slice(1);
  return (MODES as readonly string[]).includes(h) ? (h as Mode) : null;
}

export function App() {
  const pm = usePmAmm();
  // a `?market=` deep link targets the SOL desk, so it opens there unless the hash says otherwise
  const [mode, setModeState] = useState<Mode>(() => modeFromHash() ?? (pm.linkedMarketPda ? "sol" : "race"));
  const modeBase = useId();
  const rs = usePmRace(pm);
  // header badge: LIVE only while a race is tradable or a market is genuinely open
  const live = useMemo(() => {
    if (rs.current?.tradable) return true;
    const now = Math.floor(Date.now() / 1000);
    return pm.markets.some((m) => {
      const st = deriveMarketView(m, pm.spot, now).state;
      return !st.resolved && !st.expired;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rs.current, rs.now, pm.markets, pm.spot]);

  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}#${m}`);
  }, []);

  // one arena poller for the whole page (banner, HUD, podium, race bet records, flex cards)
  const arena = useArenaLeaderboard(pm.burnerAddress, mode === "race" || mode === "leaderboard");
  const [flexCard, setFlexCard] = useState<FlexCardSpec | null>(null);
  const arenaCtx = useMemo<ArenaCtx>(
    () => ({
      arena,
      openFlexCard: setFlexCard,
      showLeaderboard: () => {
        setMode("leaderboard");
        window.scrollTo({ top: 0, behavior: "smooth" });
      },
      showRace: () => {
        setMode("race");
        window.scrollTo({ top: 0, behavior: "smooth" });
      },
    }),
    [arena, setMode],
  );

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
    <ArenaContext.Provider value={arenaCtx}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <Navbar pm={pm} live={live} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <div className="n-wrap pt-5">
          <nav className="pm-apptabs" aria-label="pm-AMM app">
            {MODE_ORDER.map((m) => (
              <button
                key={m}
                type="button"
                id={`${modeBase}-${m}`}
                aria-current={mode === m ? "page" : undefined}
                onClick={() => setMode(m)}
                className="pm-apptab"
              >
                {MODE_LABEL[m]}
              </button>
            ))}
          </nav>
        </div>
        <div id={`${modeBase}-panel`} aria-labelledby={`${modeBase}-${mode}`}>
          {(mode === "race" || mode === "leaderboard") && (
            <div className="mx-auto flex max-w-[1280px] flex-col gap-3 px-4 pt-3">
              <ArenaBanner onLeaderboard={mode === "leaderboard"} />
              <MyArenaHud />
            </div>
          )}
          {mode === "race" ? (
            <RaceView pm={pm} rs={rs} onSwitchToSol={() => setMode("sol")} />
          ) : mode === "leaderboard" ? (
            <LeaderboardView />
          ) : mode === "backtest" ? (
            <BacktestView />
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
      {flexCard && <FlexCardModal spec={flexCard} onClose={() => setFlexCard(null)} />}
    </ArenaContext.Provider>
  );
}
