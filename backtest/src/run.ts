/**
 * Runs the backtest over backtest/data/*.json (or synthetic data with --synthetic)
 * and writes backtest/out/{decisions.jsonl, summary.json, report.md}.
 */
import { createGzip } from "node:zlib";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Series, type SeriesFile } from "./series.ts";
import { backtestSeries, defaultParams, fixedSigma, trailingSigma, type BacktestParams, type LogLine, type MarketResult } from "./sim.ts";
import { markdown, summarize, type Summary } from "./report.ts";
import { gbm } from "./synthetic.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(here, "..", "data");
const OUT_DIR = path.resolve(here, "..", "out");

const env = (k: string, d: number) => (process.env[k] ? Number(process.env[k]) : d);

export function paramsFromEnv(): BacktestParams {
  return {
    ...defaultParams,
    sigmaAnnual: env("SIGMA_ANNUAL", defaultParams.sigmaAnnual),
    edgeMargin: env("EDGE_MARGIN", defaultParams.edgeMargin),
    maxTradeUsdc: env("MAX_TRADE_USDC", defaultParams.maxTradeUsdc),
    maxOpenUsdcPerMarket: env("MAX_OPEN_USDC_PER_MARKET", defaultParams.maxOpenUsdcPerMarket),
    slippageBps: env("SLIPPAGE_BPS", defaultParams.slippageBps),
    noTradeLastSecs: env("NO_TRADE_LAST_SECS", defaultParams.noTradeLastSecs),
    seedUsdc: env("SEED_USDC", defaultParams.seedUsdc),
    strikeOffsetsPct: process.env.STRIKE_OFFSETS_PCT ? process.env.STRIKE_OFFSETS_PCT.split(",").map(Number) : defaultParams.strikeOffsetsPct,
  };
}

export function loadData(synthetic: boolean): SeriesFile[] {
  if (synthetic) {
    const start = Date.UTC(2026, 10, 1) / 1000;
    return [
      gbm({ start, days: 14, stepSecs: 300, p0: 140, sigmaAnnual: 0.6, seed: 1 }),
      gbm({ start, days: 14, stepSecs: 300, p0: 0.00002, sigmaAnnual: 1.4, seed: 2 }),
    ];
  }
  if (!existsSync(DATA_DIR)) return [];
  return readdirSync(DATA_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(path.join(DATA_DIR, f), "utf8")) as SeriesFile);
}

/** Median gap between the pool series and CoinGecko's hourly aggregate, in percent. */
function referenceGap(s: Series, f: SeriesFile): number | undefined {
  if (!f.reference?.length) return undefined;
  const gaps = f.reference
    .map((r) => {
      const a = s.at(r.t);
      return a && a.lagSecs <= 600 ? Math.abs(a.price / r.p - 1) * 100 : NaN;
    })
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : undefined;
}

export function runAll(files: SeriesFile[], prm: BacktestParams) {
  const models = [fixedSigma(prm.sigmaAnnual), trailingSigma(24 * 3600)];
  const lines: LogLine[] = [];
  const data: Summary["data"] = [];
  for (const f of files) {
    const s = new Series(f.points, f.stepSecs);
    if (s.length < 50) continue;
    data.push({
      coin: f.coinId,
      source: f.source,
      readings: s.length,
      from: new Date(s.start * 1000).toISOString().slice(0, 16) + "Z",
      to: new Date(s.end * 1000).toISOString().slice(0, 16) + "Z",
      referenceGapPct: referenceGap(s, f),
    });
    for (const m of models) lines.push(...backtestSeries(f.coinId, f.symbol, s, m, prm));
  }
  return { lines, summary: summarize(lines, data, prm.checkpointsMin) };
}

async function main() {
  const synthetic = process.argv.includes("--synthetic");
  const files = loadData(synthetic);
  if (files.length === 0) {
    console.error("No data in backtest/data. Run `node src/fetch.ts` with COINGECKO_API_KEY set, or `node src/run.ts --synthetic` for the demo.");
    process.exit(1);
  }
  const prm = paramsFromEnv();
  const { lines, summary } = runAll(files, prm);
  mkdirSync(OUT_DIR, { recursive: true });
  // the full log is large on real data, so it is gzipped; a readable sample sits beside it
  const gz = createGzip();
  const done = new Promise((r) => gz.pipe(createWriteStream(path.join(OUT_DIR, "decisions.jsonl.gz"))).on("finish", r));
  for (const l of lines) gz.write(JSON.stringify(l) + "\n");
  gz.end();
  await done;
  const firstMarket = lines.find((l): l is MarketResult => l.kind === "market" && l.trades > 0);
  const sample = firstMarket
    ? lines.filter((l): l is Exclude<LogLine, { kind: "skipped" }> => l.kind !== "skipped").filter((l) => l.coin === firstMarket.coin && l.model === firstMarket.model && l.market === firstMarket.market)
    : lines.slice(0, 50);
  writeFileSync(path.join(OUT_DIR, "decisions-sample.jsonl"), sample.map((l) => JSON.stringify(l)).join("\n") + "\n");
  writeFileSync(path.join(OUT_DIR, "summary.json"), JSON.stringify(summary, null, 2));
  const md = markdown(summary, synthetic);
  writeFileSync(path.join(OUT_DIR, "report.md"), md);
  console.log(md);
  console.log(`Wrote ${lines.length} log lines to backtest/out/decisions.jsonl.gz (one traded market in decisions-sample.jsonl).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
