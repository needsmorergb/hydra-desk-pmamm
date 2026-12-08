import { useCallback, useId, useMemo, useRef, useState } from "react";
import type { PmAmmState } from "../hooks/usePmAmm";
import { usePrefersReducedMotion } from "../lib/useElementSize";
import { DecisionLedger, type LedgerFocus } from "./DecisionLedger";
import { HowItWorks } from "./HowItWorks";
import { SettledMarkets, settledMarketsOf } from "./SettledMarkets";
import { TabList, panelId, tabId } from "./TabList";

type WorkbenchTab = "how" | "past" | "log";

/** Lower half of the page: explainer, settled markets and the bot's activity & safety log. */
export function LowerWorkbench({ pm }: { pm: PmAmmState }) {
  const baseId = useId();
  const [tab, setTab] = useState<WorkbenchTab>("how");
  const [focus, setFocus] = useState<LedgerFocus | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const reduced = usePrefersReducedMotion();

  const settledCount = useMemo(() => settledMarketsOf(pm).length, [pm]);
  const logCount = pm.agentLog.actions.length + pm.userTxs.length;

  const onInspectMarket = useCallback(
    (marketKey: string) => {
      setTab("log");
      setFocus((f) => ({ marketKey, nonce: (f?.nonce ?? 0) + 1 }));
      requestAnimationFrame(() => {
        sectionRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
        document.getElementById(tabId(baseId, "log"))?.focus({ preventScroll: true });
      });
    },
    [baseId, reduced],
  );

  const tabs = [
    { key: "how" as const, label: "How It Works" },
    { key: "past" as const, label: "Past Bot Markets", count: pm.initialLoading ? undefined : settledCount },
    { key: "log" as const, label: "Bot Activity & Safety Log", count: pm.initialLoading ? undefined : logCount },
  ];

  return (
    <section ref={sectionRef} aria-labelledby="workbench-title" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-8">
      <h2 id="workbench-title" className="text-[18px] font-semibold text-fg">
        Inside the Bot
      </h2>
      <p className="mt-1 text-[13.5px] text-fg-muted">How the market works, what has settled, and every bot decision with on-chain proof.</p>

      <div className="mt-4 min-w-0 overflow-x-auto">
        <TabList tabs={tabs} value={tab} onChange={setTab} idBase={baseId} ariaLabel="Workbench views" />
      </div>

      <div
        role="tabpanel"
        id={panelId(baseId, "how")}
        aria-labelledby={tabId(baseId, "how")}
        hidden={tab !== "how"}
        tabIndex={0}
        className="mt-5 min-w-0 focus-visible:outline-none"
      >
        <HowItWorks />
      </div>
      <div
        role="tabpanel"
        id={panelId(baseId, "past")}
        aria-labelledby={tabId(baseId, "past")}
        hidden={tab !== "past"}
        tabIndex={0}
        className="mt-5 min-w-0 focus-visible:outline-none"
      >
        <SettledMarkets pm={pm} onInspectMarket={onInspectMarket} />
      </div>
      <div
        role="tabpanel"
        id={panelId(baseId, "log")}
        aria-labelledby={tabId(baseId, "log")}
        hidden={tab !== "log"}
        tabIndex={0}
        className="mt-5 min-w-0 focus-visible:outline-none"
      >
        <DecisionLedger pm={pm} focus={focus} />
      </div>
    </section>
  );
}
