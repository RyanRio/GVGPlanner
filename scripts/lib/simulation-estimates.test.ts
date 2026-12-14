import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateChange, simulationUnitDamage } from "../../src/lib/simulation-estimates.ts";

test("unit damage: center is the first enemy, side is the mean of the sides, max roll", () => {
  const e = (enemyId: string, max: number) => ({ enemyId, label: enemyId, min: max * 0.9, max, maxHp: null });
  assert.deepEqual(simulationUnitDamage([e("enemy", 1000), e("enemy-2", 400), e("enemy-3", 601)]), { center: 1000, side: 501 });
  assert.deepEqual(simulationUnitDamage([e("enemy", 1000)]), { center: 1000, side: 0 });
  assert.deepEqual(simulationUnitDamage([]), { center: 0, side: 0 });
});

test("estimate preview says what changes before anything is written", () => {
  assert.deepEqual(estimateChange("Team A, C3", null, { center: 10, side: 5 }), { changed: true, text: "Team A, C3: new calculated estimate center 10, per side 5." });
  assert.equal(estimateChange("T", { center: 10, side: 5 }, { center: 10, side: 5 }).changed, false);
  assert.match(estimateChange("T", { center: 9, side: 5 }, { center: 10, side: 5 }).text, /center 9, per side 5 → center 10, per side 5/);
});
