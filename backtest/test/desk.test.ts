import { test } from "node:test";
import assert from "node:assert/strict";
import { cage, decide, type Observation } from "../../shared/desk.ts";
import { defaultParams, openPool } from "../src/sim.ts";

const T0 = 1_800_000_000;
const obs = (o: Partial<Observation>): Observation => ({
  marketPda: "m",
  name: "m",
  strike: 100,
  spot: 100,
  spotSource: "test",
  secondsLeft: 1800,
  pmPriceYes: 0.5,
  holdingYes: 0,
  holdingNo: 0,
  ...o,
});

test("holds inside the fee plus margin", () => {
  assert.equal(decide(obs({}), defaultParams).action, "hold");
});

test("buys YES when spot runs above strike and the pool has not moved", () => {
  const p = decide(obs({ spot: 101 }), defaultParams);
  assert.equal(p.action, "buy");
  assert.equal(p.action === "buy" && p.side, "yes");
});

test("sells held YES first when YES turns rich", () => {
  const p = decide(obs({ spot: 99, pmPriceYes: 0.6, holdingYes: 5_000_000 }), defaultParams);
  assert.equal(p.action, "sell");
});

test("cage clamps size, never crosses fair, and respects the open cap", () => {
  const m = openPool(0.5, 100, T0, T0 + 3600);
  const now = T0 + 1800;
  const p = { action: "buy" as const, side: "yes" as const, usdc: 50, fair: 0.6, reason: "t" };
  const v = cage(p, m, 0, { yes: 0, no: 0 }, defaultParams, now);
  assert.ok(v.ok);
  if (v.ok) {
    assert.ok(v.order.amountIn <= 10_000_000);
    assert.ok(v.order.priceAfter <= 0.6);
  }
  const full = cage(p, m, 30, { yes: 0, no: 0 }, defaultParams, now);
  assert.equal(full.ok, false);
});

test("cage refuses trades in the last minute", () => {
  const m = openPool(0.5, 100, T0, T0 + 3600);
  const p = { action: "buy" as const, side: "yes" as const, usdc: 10, fair: 0.9, reason: "t" };
  const v = cage(p, m, 0, { yes: 0, no: 0 }, defaultParams, T0 + 3600 - 30);
  assert.equal(v.ok, false);
});

test("cage keeps the price inside [0.02, 0.98]", () => {
  const m = openPool(0.97, 100, T0, T0 + 3600);
  const p = { action: "buy" as const, side: "yes" as const, usdc: 10, fair: 0.999, reason: "t" };
  const v = cage(p, m, 0, { yes: 0, no: 0 }, defaultParams, T0 + 600);
  if (v.ok) assert.ok(v.order.priceAfter <= 0.98);
});
