import { test } from "node:test";
import assert from "node:assert/strict";
import { afterSwap, marketState, quote, fairYes } from "../../shared/pmamm.ts";
import { openPool } from "../src/sim.ts";

const T0 = 1_800_000_000;

test("openPool opens at the requested price", () => {
  for (const p of [0.1, 0.35, 0.5, 0.77, 0.95]) {
    const m = openPool(p, 100, T0, T0 + 3600);
    assert.ok(Math.abs(marketState(m, T0).price - p) < 1e-6, `price ${p}`);
  }
});

test("price holds still as time passes with no trades", () => {
  const m = openPool(0.62, 100, T0, T0 + 3600);
  for (const dt of [60, 600, 1800, 3500]) assert.ok(Math.abs(marketState(m, T0 + dt).price - 0.62) < 1e-6);
});

test("afterSwap lands on the price quote predicts", () => {
  const m = openPool(0.5, 100, T0, T0 + 3600);
  const now = T0 + 900;
  for (const dir of ["usdcToYes", "usdcToNo"] as const) {
    const q = quote(m, dir, 10_000_000, now);
    const m2 = afterSwap(m, dir, 10_000_000, now);
    assert.ok(Math.abs(marketState(m2, now).price - q.priceAfter) < 1e-6, dir);
    assert.ok(dir === "usdcToYes" ? q.priceAfter > 0.5 : q.priceAfter < 0.5);
  }
});

test("buying then selling the same tokens loses about the fees", () => {
  const m = openPool(0.5, 100, T0, T0 + 3600);
  const now = T0 + 600;
  const buy = quote(m, "usdcToYes", 10_000_000, now);
  const m2 = afterSwap(m, "usdcToYes", 10_000_000, now);
  const sell = quote(m2, "yesToUsdc", buy.out, now);
  const m3 = afterSwap(m2, "yesToUsdc", buy.out, now);
  const lost = 10_000_000 - sell.out;
  assert.ok(lost > 0 && lost < 600_000, `round trip lost ${lost}`);
  assert.ok(Math.abs(marketState(m3, now).price - 0.5) < 0.01);
});

test("fairYes is 50% minus a little at the money, and moves the right way", () => {
  const atm = fairYes(100, 100, 3600, 0.7);
  assert.ok(atm < 0.5 && atm > 0.49);
  assert.ok(fairYes(101, 100, 3600, 0.7) > 0.8);
  assert.equal(fairYes(101, 100, 0, 0.7), 1);
  assert.equal(fairYes(100, 100, 0, 0.7), 0);
});
