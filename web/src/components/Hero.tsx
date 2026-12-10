import type { PmAmmState } from "../hooks/usePmAmm";
import { fmtUsd } from "../lib/format";
import { useTickFlash } from "../hooks/useTickFlash";

type Kpi = { label: string; value: string; note: string; flash?: string };

export function Hero({ pm }: { pm: PmAmmState }) {
  const loading = pm.initialLoading;
  // flash on the displayed (cent) precision only
  const spotFlash = useTickFlash(pm.spot == null ? null : Math.round(pm.spot * 100) / 100);
  // the bot counts come from the exported log; until it loads they are unknown, not zero
  const logLoaded = !!pm.agentLog.exportedAt;
  const n = (v: number) => (logLoaded ? v.toLocaleString("en-US") : "--");
  const kpis: Kpi[] = [
    { label: "SOL Spot", value: fmtUsd(pm.spot), note: "Jupiter Price API", flash: spotFlash },
    { label: "Verified Bot Txs", value: n(pm.stats.verifiedBotTxs), note: "signed on devnet" },
    { label: "Settled Markets", value: n(pm.stats.settledMarkets), note: "resolved on-chain" },
    { label: "Safety Blocks", value: n(pm.stats.safetyBlocks), note: "bot trades the cage refused" },
  ];

  return (
    <section aria-labelledby="hero-title" className="sb-top" style={{ paddingBottom: 0 }}>
      <div className="n-wrap">
        <div className="sb-intro">
          <div>
            <p className="n-eyebrow">SOL Price Sandbox · pm-AMM on Solana devnet</p>
            <h1 id="hero-title" className="n-display sb-h1">
              Call SOL&apos;s next <span className="n-em">15 minutes.</span>
            </h1>
          </div>
          <div className="sb-intro__r">
            <p className="sb-lead">
              An AI market maker quotes SOL up or down every 15 minutes. Think it&apos;s wrong? Take the other side.{" "}
              <span className="sb-lead__fine">Devnet, test mUSDC.</span>
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-2.5 lg:grid-cols-4" aria-label="Live bot stats">
          {kpis.map((k) => (
            <div key={k.label} className="card px-4 py-3">
              <dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-fg-faint">{k.label}</dt>
              <dd className="mt-1.5">
                {loading ? (
                  <span className="skeleton block h-[26px] w-24" aria-label="Loading" />
                ) : (
                  <span className={`num text-[22px] leading-[26px] text-fg ${k.flash ?? ""}`}>{k.value}</span>
                )}
                <span className="mt-0.5 block text-[11.5px] text-fg-faint">{k.note}</span>
              </dd>
            </div>
          ))}
        </dl>
        {pm.agentLog.exportedAt && !loading && (
          <p className="mt-3 text-[12px] text-fg-faint lg:text-right">
            Bot counts come from its exported action log, last exported{" "}
            <time className="num" dateTime={pm.agentLog.exportedAt}>
              {pm.agentLog.exportedAt.slice(0, 16).replace("T", " ")}Z
            </time>
            .
          </p>
        )}
      </div>
    </section>
  );
}
