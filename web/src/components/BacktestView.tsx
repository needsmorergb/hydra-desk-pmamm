import { ShieldCheck } from "lucide-react";
import { BRIER, CAGE, CALIBRATION, MODELS, POOLS, RUN, skillPct, type ModelId } from "../lib/backtestResults";
import { CoinGeckoAttribution } from "./CoinGeckoAttribution";

const fmt = (n: number) => n.toFixed(3);
const MODEL_COLOR: Record<ModelId, string> = { fixed: "#257de0", trailing: "#f47230" };

function Stat({ value, label, note }: { value: string; label: string; note: string }) {
  return (
    <div className="card min-w-0 px-4 py-4">
      <p className="num text-[28px] font-bold leading-none tabular-nums text-fg sm:text-[32px]">{value}</p>
      <p className="mt-2 text-[13.5px] font-semibold text-fg">{label}</p>
      <p className="mt-0.5 text-[12.5px] leading-snug text-fg-muted">{note}</p>
    </div>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-fg-muted">
      {(Object.keys(MODELS) as ModelId[]).map((m) => (
        <li key={m} className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ background: MODEL_COLOR[m] }} />
          {MODELS[m].name}
        </li>
      ))}
    </ul>
  );
}

/** Brier score by time left, as horizontal bars against the 0.250 coin-flip line. */
function AccuracyCard() {
  return (
    <section aria-labelledby="bt-acc" className="card px-4 py-4">
      <h3 id="bt-acc" className="text-[16px] font-semibold text-fg">
        Accuracy by time left
      </h3>
      <p className="mt-0.5 text-[13px] text-fg-muted">
        Brier score, lower is better. Always saying 50% scores {fmt(RUN.coinFlipBrier)}.
      </p>
      <div className="mt-3">
        <Legend />
      </div>
      <ol className="mt-3 flex flex-col gap-3">
        {BRIER.map((row) => (
          <li key={row.minutesLeft}>
            <p className="text-[12.5px] font-medium text-fg-muted">{row.minutesLeft} min left</p>
            {(Object.keys(MODELS) as ModelId[]).map((m) => (
              <div key={m} className="mt-1 flex items-center gap-2">
                <div className="relative h-2.5 flex-1 rounded-full bg-well" aria-hidden>
                  <div
                    className="absolute inset-y-0 left-0 rounded-full"
                    style={{ width: `${(row[m] / RUN.coinFlipBrier) * 100}%`, background: MODEL_COLOR[m] }}
                  />
                </div>
                <span className="num w-[52px] shrink-0 text-right text-[13px] tabular-nums text-fg">
                  <span className="sr-only">{MODELS[m].name}: </span>
                  {fmt(row[m])}
                </span>
              </div>
            ))}
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[12.5px] text-fg-faint">Bar length is the score as a share of the coin-flip score.</p>
    </section>
  );
}

function CalibrationCard() {
  return (
    <section aria-labelledby="bt-cal" className="card px-4 py-4">
      <h3 id="bt-cal" className="text-[16px] font-semibold text-fg">
        Does it mean what it says?
      </h3>
      <p className="mt-0.5 text-[13px] leading-snug text-fg-muted">
        With an hour left, how often YES happened when the model gave a price. The fixed model is too sure at the edges
        (says 91%, happens 85%); the trailing model under-reacts in the middle (says 24%, happens 16%).
      </p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(Object.keys(MODELS) as ModelId[]).map((m) => (
          <table key={m} className="w-full text-left text-[13px]">
            <caption className="pb-1 text-left text-[12.5px] font-semibold" style={{ color: MODEL_COLOR[m] }}>
              {MODELS[m].name}
            </caption>
            <thead className="text-fg-faint">
              <tr>
                <th scope="col" className="py-1 pr-3 font-medium">
                  Model said YES
                </th>
                <th scope="col" className="py-1 font-medium">
                  YES happened
                </th>
              </tr>
            </thead>
            <tbody className="num tabular-nums">
              {CALIBRATION[m].map(([said, happened]) => (
                <tr key={said} className="border-t border-line">
                  <td className="py-1 pr-3 text-fg">{said}%</td>
                  <td className="py-1 text-fg">{happened}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
      <p className="mt-2 text-[12.5px] text-fg-faint">Groups with at least 100 markets.</p>
    </section>
  );
}

function CageCard() {
  return (
    <section aria-labelledby="bt-cage" className="card px-4 py-4">
      <h3 id="bt-cage" className="flex items-center gap-2 text-[16px] font-semibold text-fg">
        <ShieldCheck size={17} aria-hidden className="text-accent-hi" /> Risk limits
      </h3>
      <p className="mt-0.5 text-[13px] leading-snug text-fg-muted">
        Every trade the rule proposes goes through the same cage as the live desk. Across about{" "}
        {RUN.tradesPerModel.toLocaleString("en-US")} trades per model, no market lost more than $
        {Math.abs(RUN.worstMarketUsdc)}.
      </p>
      <dl className="mt-3 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        {CAGE.map((c) => (
          <div key={c.label} className="flex items-baseline justify-between gap-3 border-t border-line py-2">
            <dt className="text-[13px] text-fg-muted">{c.label}</dt>
            <dd className="num text-[13.5px] font-semibold tabular-nums text-fg">{c.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function DataCard() {
  return (
    <section aria-labelledby="bt-data" className="card px-4 py-4">
      <h3 id="bt-data" className="text-[16px] font-semibold text-fg">
        The data
      </h3>
      <p className="mt-0.5 text-[13px] leading-snug text-fg-muted">
        5-minute USD candles from each coin&apos;s busiest Solana pool, through CoinGecko&apos;s onchain API, checked
        against CoinGecko&apos;s hourly price. Every market settles on the price known at expiry, with no look-ahead.
      </p>
      <ul className="mt-3 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        {POOLS.map((p) => (
          <li key={p.coin} className="flex items-baseline justify-between gap-3 border-t border-line py-2 text-[13px]">
            <span className="font-semibold text-fg">{p.coin}</span>
            <span className="text-fg-muted">{p.pool}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12.5px] leading-snug text-fg-faint">
        The simulated pools are traded only by the desk, so its paper P&amp;L shows the model beats a stale price after
        fees. It is not a forecast of real returns.
      </p>
    </section>
  );
}

/** Long Tail hackathon: results of the desk's backtest on real CoinGecko data. Phone-first single column. */
export function BacktestView() {
  const first = BRIER[0];
  const last = BRIER[BRIER.length - 1];
  return (
    <section aria-labelledby="bt-title" className="mx-auto max-w-[1080px] px-4 pb-10 pt-5">
      <p className="n-eyebrow">Backtest · {RUN.date} run</p>
      <h2 id="bt-title" className="mt-2 text-[22px] font-bold leading-tight text-fg sm:text-[28px]">
        The desk on {RUN.markets.toLocaleString("en-US")} real hourly markets
      </h2>
      <p className="mt-2 max-w-[680px] text-[14px] leading-relaxed text-fg-muted">
        &ldquo;Will this coin be above the strike at the top of the hour?&rdquo; for {RUN.coins.join(", ")}, every hour
        from {RUN.window}, with strikes at spot and 1% either side.
      </p>

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat
          value={fmt(first.fixed)}
          label={`Brier with ${first.minutesLeft} min left`}
          note={`Fixed 70% model, ${skillPct(first.fixed)}% less error than a coin flip`}
        />
        <Stat
          value={fmt(last.fixed)}
          label={`Brier with ${last.minutesLeft} min left`}
          note={`Fixed 70% model, ${skillPct(last.fixed)}% less error than a coin flip`}
        />
        <Stat
          value={`$${Math.abs(RUN.worstMarketUsdc)}`}
          label="Worst loss in one market"
          note="The most the cage let any one market lose"
        />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <AccuracyCard />
        <CalibrationCard />
        <CageCard />
        <DataCard />
      </div>

      <CoinGeckoAttribution className="mt-4" />
    </section>
  );
}
