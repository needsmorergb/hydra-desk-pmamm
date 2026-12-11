/** Turns the backtest log into summary numbers and a short markdown report. */
import { brier, brierSkill, calibration, logLoss, type Bucket, type Forecast } from "./metrics.ts";
import type { LogLine, MarketResult } from "./sim.ts";

export interface ModelSummary {
  model: string;
  markets: number;
  yesRate: number;
  scores: Record<string, { n: number; brier: number; brierSkill: number; logLoss: number }>;
  calibration60: Bucket[];
  calibration15: Bucket[];
  trading: { marketsTraded: number; trades: number; spentUsdc: number; feesUsdc: number; pnlUsdc: number; winningMarkets: number; worstMarketUsdc: number };
}

export interface Summary {
  generatedAt: string;
  data: { coin: string; source: string; readings: number; from: string; to: string; referenceGapPct?: number }[];
  /** Markets every model could score, so models are compared on the same set. */
  commonMarkets: number;
  models: ModelSummary[];
  skipped: Record<string, number>;
  baselines: Record<string, { brier: number; logLoss: number }>;
  perCoin: { coin: string; model: string; markets: number; brier30: number; pnlUsdc: number; trades: number }[];
}

const key = (m: MarketResult) => `${m.coin}|${m.openTs}|${m.offsetPct}`;

export function summarize(lines: LogLine[], data: Summary["data"], checkpoints: number[]): Summary {
  const markets = lines.filter((l): l is MarketResult => l.kind === "market");
  const models = [...new Set(markets.map((m) => m.model))];
  const byModel = new Map(models.map((name) => [name, markets.filter((m) => m.model === name)]));
  // markets that every model scored at every checkpoint
  const complete = (m: MarketResult) => checkpoints.every((c) => m.forecasts[c] !== undefined);
  const sets = [...byModel.values()].map((ms) => new Set(ms.filter(complete).map(key)));
  const common = new Set<string>(sets.length ? [...sets[0]].filter((k) => sets.every((s) => s.has(k))) : []);
  const inCommon = (m: MarketResult) => common.has(key(m));

  const skipped: Record<string, number> = {};
  for (const l of lines) if (l.kind === "skipped") skipped[l.reason] = (skipped[l.reason] ?? 0) + 1;

  const summaries: ModelSummary[] = [];
  for (const [name, all] of byModel) {
    const ms = all.filter(inCommon);
    const scores: ModelSummary["scores"] = {};
    for (const c of checkpoints) {
      const f: Forecast[] = ms.map((m) => ({ p: m.forecasts[c], y: m.outcome === "yes" ? 1 : 0 }));
      const b = brier(f);
      scores[`${c}m`] = { n: f.length, brier: b, brierSkill: brierSkill(b), logLoss: logLoss(f) };
    }
    const f = (c: number) => ms.map((m) => ({ p: m.forecasts[c], y: (m.outcome === "yes" ? 1 : 0) as 0 | 1 }));
    const traded = ms.filter((m) => m.trades > 0);
    summaries.push({
      model: name,
      markets: ms.length,
      yesRate: ms.filter((m) => m.outcome === "yes").length / Math.max(ms.length, 1),
      scores,
      calibration60: calibration(f(60)),
      calibration15: calibration(f(15)),
      trading: {
        marketsTraded: traded.length,
        trades: ms.reduce((s, m) => s + m.trades, 0),
        spentUsdc: ms.reduce((s, m) => s + m.spentUsdc, 0),
        feesUsdc: ms.reduce((s, m) => s + m.feesUsdc, 0),
        pnlUsdc: ms.reduce((s, m) => s + m.pnlUsdc, 0),
        winningMarkets: traded.filter((m) => m.pnlUsdc > 0).length,
        worstMarketUsdc: Math.min(0, ...traded.map((m) => m.pnlUsdc)),
      },
    });
  }

  // baselines on the same markets: always 50%, and "already above strike" (no volatility)
  const ref = (byModel.get(models[0]) ?? []).filter(inCommon);
  const baselines: Summary["baselines"] = {};
  const half: Forecast[] = ref.map((m) => ({ p: 0.5, y: m.outcome === "yes" ? 1 : 0 }));
  baselines["always 0.5"] = { brier: brier(half), logLoss: logLoss(half) };
  const perCoin: Summary["perCoin"] = [];
  for (const [name, all] of byModel) {
    for (const coin of [...new Set(all.map((m) => m.coin))]) {
      const ms = all.filter((m) => m.coin === coin && inCommon(m));
      perCoin.push({
        coin,
        model: name,
        markets: ms.length,
        brier30: brier(ms.map((m) => ({ p: m.forecasts[30], y: m.outcome === "yes" ? 1 : 0 }))),
        pnlUsdc: ms.reduce((s, m) => s + m.pnlUsdc, 0),
        trades: ms.reduce((s, m) => s + m.trades, 0),
      });
    }
  }
  return { generatedAt: new Date().toISOString(), data, commonMarkets: common.size, models: summaries, skipped, baselines, perCoin };
}

const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "n/a");
const usd = (x: number) => `${x < 0 ? "-" : ""}$${Math.abs(x).toFixed(2)}`;

export function markdown(s: Summary, synthetic: boolean): string {
  const L: string[] = [];
  L.push(`# Hydra desk backtest`);
  L.push("");
  L.push(synthetic ? "**Synthetic demo data. These numbers say nothing about real markets.**" : "Data by CoinGecko API.");
  L.push("");
  L.push(`Generated ${s.generatedAt}. Hourly "COIN > strike at HH:00Z?" markets with strikes at spot and 1% either side when the market opens, settled on the price known at expiry. ${s.commonMarkets} markets scored by every model.`);
  L.push("");
  L.push("## Data");
  L.push("");
  L.push("| Coin | Readings | From | To | Gap to CoinGecko hourly price | Source |");
  L.push("|---|---|---|---|---|---|");
  for (const d of s.data) L.push(`| ${d.coin} | ${d.readings} | ${d.from} | ${d.to} | ${d.referenceGapPct === undefined ? "n/a" : d.referenceGapPct.toFixed(2) + "% median"} | ${d.source} |`);
  L.push("");
  L.push("## How good is the fair value? (Brier score, lower is better; always saying 50% scores 0.250)");
  L.push("");
  const cps = Object.keys(s.models[0]?.scores ?? {});
  L.push(`| Model | ${cps.map((c) => `${c} left`).join(" | ")} | Log loss at 60m |`);
  L.push(`|---|${cps.map(() => "---").join("|")}|---|`);
  for (const m of s.models) L.push(`| ${m.model} | ${cps.map((c) => f3(m.scores[c].brier)).join(" | ")} | ${f3(m.scores["60m"]?.logLoss ?? NaN)} |`);
  L.push("");
  L.push("## Calibration at 60 minutes left");
  L.push("");
  for (const m of s.models) {
    L.push(`**${m.model}**: ${m.calibration60.map((b) => `${(b.lo * 100).toFixed(0)}-${(b.hi * 100).toFixed(0)}%: said ${(b.meanForecast * 100).toFixed(0)}%, happened ${(b.observed * 100).toFixed(0)}% (n=${b.n})`).join("; ")}`);
    L.push("");
  }
  L.push("## By coin (Brier at 30 minutes left, desk P&L)");
  L.push("");
  const names = s.models.map((m) => m.model);
  L.push(`| Coin | Markets | ${names.map((n) => `Brier ${n}`).join(" | ")} | ${names.map((n) => `P&L ${n}`).join(" | ")} |`);
  L.push(`|---|---|${names.map(() => "---").join("|")}|${names.map(() => "---").join("|")}|`);
  for (const coin of [...new Set(s.perCoin.map((c) => c.coin))]) {
    const rows = names.map((n) => s.perCoin.find((c) => c.coin === coin && c.model === n));
    L.push(`| ${coin} | ${rows[0]?.markets ?? 0} | ${rows.map((r) => f3(r?.brier30 ?? NaN)).join(" | ")} | ${rows.map((r) => usd(r?.pnlUsdc ?? 0)).join(" | ")} |`);
  }
  L.push("");
  L.push("## Desk P&L against a pool nobody else trades");
  L.push("");
  L.push("The pool opens at fair and only the desk moves it, so this measures whether the model's updates beat a stale price after the 2% fee. It is not a forecast of live returns.");
  L.push("");
  L.push("| Model | Markets traded | Trades | USDC in | Fees | P&L | Markets won | Worst market |");
  L.push("|---|---|---|---|---|---|---|---|");
  for (const m of s.models) {
    const t = m.trading;
    L.push(`| ${m.model} | ${t.marketsTraded} | ${t.trades} | ${usd(t.spentUsdc)} | ${usd(t.feesUsdc)} | ${usd(t.pnlUsdc)} | ${t.winningMarkets} | ${usd(t.worstMarketUsdc)} |`);
  }
  L.push("");
  if (Object.keys(s.skipped).length) {
    L.push(`Skipped markets: ${Object.entries(s.skipped).map(([r, n]) => `${n} ${r}`).join(", ")}.`);
    L.push("");
  }
  L.push("Every decision, with the price it saw, how old that price was, the sigma, the fair value, the proposal and the cage verdict, is in decisions.jsonl.gz, with one traded market in decisions-sample.jsonl.");
  return L.join("\n") + "\n";
}
