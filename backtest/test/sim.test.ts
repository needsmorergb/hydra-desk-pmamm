import { test } from "node:test";
import assert from "node:assert/strict";
import { Series } from "../src/series.ts";
import { backtestSeries, defaultParams, fixedSigma, invCdf, roundStrike, trailingSigma, type Decision, type MarketResult } from "../src/sim.ts";
import { brier, calibration, logLoss } from "../src/metrics.ts";
import { gbm } from "../src/synthetic.ts";
import { runAll } from "../src/run.ts";
import { cdf } from "../../shared/pmamm.ts";

const start = Date.UTC(2026, 10, 1) / 1000;

test("Series.at never returns a later reading", () => {
  const s = new Series([{ t: 100, p: 1 }, { t: 400, p: 2 }, { t: 700, p: 3 }], 300);
  assert.equal(s.at(50), null);
  assert.deepEqual(s.at(399), { price: 1, at: 100, lagSecs: 299 });
  assert.deepEqual(s.at(400), { price: 2, at: 400, lagSecs: 0 });
});

test("realized vol recovers the GBM sigma", () => {
  const f = gbm({ start, days: 10, stepSecs: 300, p0: 50, sigmaAnnual: 0.8, seed: 7 });
  const s = new Series(f.points, 300);
  const v = s.realizedVol(s.end, 9 * 86400)!;
  assert.ok(Math.abs(v - 0.8) < 0.05, `got ${v}`);
});

test("invCdf inverts the normal CDF", () => {
  for (const p of [0.001, 0.02, 0.3, 0.5, 0.8, 0.999]) assert.ok(Math.abs(cdf(invCdf(p)) - p) < 1e-6);
});

test("roundStrike keeps 4 significant figures", () => {
  assert.equal(roundStrike(60.6127), 60.61);
  assert.ok(Math.abs(roundStrike(0.0000213456) - 0.00002135) < 1e-12);
});

test("metrics", () => {
  assert.equal(brier([{ p: 1, y: 1 }, { p: 0, y: 0 }]), 0);
  assert.equal(brier([{ p: 0.5, y: 1 }]), 0.25);
  assert.ok(Math.abs(logLoss([{ p: 0.5, y: 0 }]) - Math.log(2)) < 1e-12);
  assert.equal(calibration([{ p: 0.15, y: 1 }, { p: 0.12, y: 0 }])[0].observed, 0.5);
});

test("backtest is deterministic and settles every market on the price at expiry", () => {
  const f = gbm({ start, days: 3, stepSecs: 300, p0: 140, sigmaAnnual: 0.7, seed: 3 });
  const s = new Series(f.points, 300);
  const a = backtestSeries("x", "x", s, fixedSigma(0.7));
  const b = backtestSeries("x", "x", s, fixedSigma(0.7));
  assert.deepEqual(a, b);
  const markets = a.filter((l): l is MarketResult => l.kind === "market");
  assert.ok(markets.length >= 60);
  for (const m of markets) {
    assert.equal(m.outcome, s.at(m.endTs)!.price > m.strike ? "yes" : "no");
    assert.ok(m.pnlUsdc >= -defaultParams.maxOpenUsdcPerMarket - 1e-9, "loss never beyond the open cap");
  }
});

test("no decision uses a price from after its own time", () => {
  const f = gbm({ start, days: 2, stepSecs: 300, p0: 1, sigmaAnnual: 1.2, seed: 9 });
  const s = new Series(f.points, 300);
  const lines = backtestSeries("x", "x", s, trailingSigma(6 * 3600));
  for (const l of lines.filter((x): x is Decision => x.kind === "decision")) {
    assert.ok(l.spotAt <= l.ts);
    assert.ok(l.minutesLeft * 60 >= defaultParams.noTradeLastSecs || l.cage !== "ok");
  }
});

test("a gap in the data skips markets instead of using stale prices", () => {
  const f = gbm({ start, days: 2, stepSecs: 300, p0: 10, sigmaAnnual: 0.5, seed: 4 });
  const pts = f.points.filter((p) => p.t < start + 20 * 3600 || p.t > start + 26 * 3600);
  const lines = backtestSeries("x", "x", new Series(pts, 300), fixedSigma(0.5));
  assert.ok(lines.some((l) => l.kind === "skipped" && l.reason.startsWith("no fresh price")));
});

test("end to end on synthetic data: trailing vol beats a wrong fixed sigma", () => {
  const files = [gbm({ start, days: 10, stepSecs: 300, p0: 5, sigmaAnnual: 1.6, seed: 11 })];
  const { summary } = runAll(files, { ...defaultParams, sigmaAnnual: 0.5 });
  const [fixed, trailing] = summary.models;
  assert.ok(summary.commonMarkets > 100);
  assert.ok(trailing.scores["30m"].brier < fixed.scores["30m"].brier, JSON.stringify(summary.models.map((m) => m.scores)));
});
