import type { PmAmmState } from "../hooks/usePmAmm";
import { fmtUsd } from "../lib/format";

type Kpi = { label: string; value: string; note: string };

export function Hero({ pm }: { pm: PmAmmState }) {
  const loading = pm.initialLoading;
  // the bot counts come from the exported log; until it loads they are unknown, not zero
  const logLoaded = !!pm.agentLog.exportedAt;
  const n = (v: number) => (logLoaded ? v.toLocaleString("en-US") : "--");
  const kpis: Kpi[] = [
    { label: "SOL Spot", value: fmtUsd(pm.spot), note: "Jupiter Price API" },
    { label: "Verified Bot Txs", value: n(pm.stats.verifiedBotTxs), note: "signed on devnet" },
    { label: "Settled Markets", value: n(pm.stats.settledMarkets), note: "resolved on-chain" },
    { label: "Safety Blocks", value: n(pm.stats.safetyBlocks), note: "bot trades the cage refused" },
  ];

  return (
    <section aria-labelledby="hero-title" className="mx-auto max-w-6xl px-4 pb-6 pt-8 sm:pt-10">
      <div className="grid items-center gap-6 lg:min-h-[220px] lg:grid-cols-[1.35fr_1fr] lg:gap-10">
        <div>
          <p className="text-[11.5px] font-medium tracking-[0.14em] text-accent-hi">
            AUTONOMOUS PREDICTION MARKET BOT · SOLANA DEVNET
          </p>
          <h1 id="hero-title" className="mt-3 text-[27px] leading-[1.15] font-semibold sm:text-[34px]">
            Bet Against an AI Market Maker. Watch Its Safety Cage Work.
          </h1>
          <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-fg-muted">
            An autonomous bot opens short-dated "Will SOL finish above $X?" YES/NO markets on Solana, prices live odds,
            and obeys hard-coded safety limits on every trade. Try a real on-chain bet with free play dollars — no wallet
            app needed.
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-2.5" aria-label="Live bot stats">
          {kpis.map((k) => (
            <div key={k.label} className="card px-4 py-3">
              <dt className="text-[12.5px] font-medium text-fg-muted">{k.label}</dt>
              <dd className="mt-1">
                {loading ? (
                  <span className="skeleton block h-[26px] w-24" aria-label="Loading" />
                ) : (
                  <span className="num text-[22px] leading-[26px] text-fg">{k.value}</span>
                )}
                <span className="mt-0.5 block text-[11.5px] text-fg-faint">{k.note}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {pm.agentLog.exportedAt && !loading && (
        <p className="mt-3 text-[12px] text-fg-faint lg:text-right">
          Bot counts come from its exported action log, last exported{" "}
          <time className="num" dateTime={pm.agentLog.exportedAt}>
            {pm.agentLog.exportedAt.slice(0, 16).replace("T", " ")}Z
          </time>
          .
        </p>
      )}
    </section>
  );
}
