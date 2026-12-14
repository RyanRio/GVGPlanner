import { test } from "node:test";
import assert from "node:assert/strict";
import { damageDistribution, rollStats, rollsFromRange } from "../../src/lib/damage-distribution.ts";

const rolls = (base: number) => Array.from({ length: 11 }, (_, i) => base * (0.9 + i / 100));

test("one roll list: exact mean and percentiles of 11 equally likely values", () => {
  const s = rollStats([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(s, { mean: 5, p25: 2, p50: 5, p75: 8, min: 0, max: 10, method: "exact" });
});

test("two independent hits convolve exactly", () => {
  const { total, perEnemy } = damageDistribution([{ enemyId: "a", rolls: [0, 10] }, { enemyId: "a", rolls: [0, 1] }]);
  // Sums 0, 1, 10, 11 each with probability 1/4.
  assert.deepEqual(total, { mean: 5.5, p25: 0, p50: 1, p75: 10, min: 0, max: 11, method: "exact" });
  assert.deepEqual(perEnemy.a, total);
});

test("HP caps clip each enemy's sum, not the total", () => {
  const hits = [{ enemyId: "c", rolls: [0, 10] }, { enemyId: "c", rolls: [0, 10] }, { enemyId: "s", rolls: [5] }];
  const { total, perEnemy } = damageDistribution(hits, { hpCaps: { c: 12, s: null } });
  // Center sums 0, 10, 10, 20 -> capped 0, 10, 10, 12: mean 8.
  assert.equal(perEnemy.c!.mean, 8);
  assert.equal(perEnemy.c!.max, 12);
  assert.equal(perEnemy.s!.mean, 5);
  assert.equal(total.mean, 13);
  assert.equal(total.max, 17);
  assert.equal(total.min, 5);
});

test("large rotations fall back to a deterministic Monte Carlo; uncapped mean stays exact", () => {
  const hits = Array.from({ length: 12 }, (_, i) => ({ enemyId: i % 3 === 0 ? "enemy" : "enemy-2", rolls: rolls(10_000 + i * 137) }));
  const a = damageDistribution(hits), b = damageDistribution(hits);
  assert.equal(a.total.method, "monte-carlo");
  assert.deepEqual(a, b);
  const exactMean = hits.reduce((s, h) => s + h.rolls.reduce((x, y) => x + y, 0) / 11, 0);
  assert.ok(Math.abs(a.total.mean - exactMean) < 1e-6);
  assert.ok(a.total.min < a.total.p25 && a.total.p25 <= a.total.p50 && a.total.p50 <= a.total.p75 && a.total.p75 < a.total.max);
  // The median of a symmetric sum sits within ~1% of the mean.
  assert.ok(Math.abs(a.total.p50 - exactMean) / exactMean < 0.01);
});

test("Monte Carlo quartiles agree with exact convolution", () => {
  const hits = Array.from({ length: 4 }, (_, i) => ({ enemyId: "e", rolls: rolls(1000 + i * 31) }));
  const exact = damageDistribution(hits).total;
  const mc = damageDistribution(hits, { exactLimit: 10 }).total;
  assert.equal(exact.method, "exact");
  assert.equal(mc.method, "monte-carlo");
  for (const k of ["p25", "p50", "p75"] as const) assert.ok(Math.abs(exact[k] - mc[k]) / exact[k] < 0.005, `${k}: ${exact[k]} vs ${mc[k]}`);
  assert.equal(mc.mean, exact.mean);
});

test("no hits is zero; ranges expand to 11 evenly spaced rolls", () => {
  assert.equal(damageDistribution([]).total.mean, 0);
  assert.deepEqual(rollsFromRange([90, 100]), [90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100]);
});
