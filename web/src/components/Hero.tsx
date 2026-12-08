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
    <section aria-labelledby="hero-title" className="mx-auto max-w-6xl px-4 pb-6 pt-4">
      <div className="card-arena hx-hero-stage">
        <picture>
          <source media="(min-width: 768px)" srcSet="./brand/feature-risk-1600.webp" />
          <img
            src="./brand/feature-risk-800.webp"
            alt=""
            aria-hidden
            decoding="async"
            width={800}
            height={600}
            className="pointer-events-none absolute inset-x-0 top-0 h-[200px] w-full object-cover object-[30%_25%] lg:hidden"
          />
        </picture>
        <div aria-hidden className="hx-aurora-a" />
        <div aria-hidden className="hx-scan-grid" />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(6,8,16,0)_0px,rgba(6,8,16,0.4)_100px,#060810_200px)] lg:bg-[linear-gradient(90deg,rgba(6,8,16,0.55),rgba(6,8,16,0.2))]"
        />
        <div className="relative z-[2] grid items-center gap-6 px-5 pb-5 pt-[160px] lg:min-h-[220px] lg:grid-cols-[1.35fr_1fr] lg:gap-10 lg:px-8 lg:py-8">
          <div className="hx-enter">
            <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold tracking-[0.16em] text-accent-hi">
              <span aria-hidden className="hx-beacon h-1.5 w-1.5 rounded-full bg-current" />
              AUTONOMOUS PREDICTION MARKET BOT · SOLANA DEVNET
            </p>
            <h1 id="hero-title" className="mt-3 text-[28px] font-bold leading-[1.1] tracking-[-0.02em] sm:text-[36px]">
              Bet Against an AI Market Maker.{" "}
              <span className="bg-gradient-to-r from-[#f6f7fa] via-[#a6d2f9] to-[#4ba1e4] bg-clip-text text-transparent">
                Watch Its Safety Cage Work.
              </span>
            </h1>
            <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-fg-muted">
              An autonomous bot opens short-dated "Will SOL finish above $X?" YES/NO markets on Solana, prices live odds,
              and obeys hard-coded safety limits on every trade. Try a real on-chain bet with free play dollars — no wallet
              app needed.
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-2.5" aria-label="Live bot stats">
            {kpis.map((k) => (
              <div key={k.label} className="card bg-ground/70 px-4 py-3 backdrop-blur-sm">
                <dt className="text-[12.5px] font-medium text-fg-muted">{k.label}</dt>
                <dd className="mt-1">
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
        </div>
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
