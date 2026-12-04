import test from "node:test";
import assert from "node:assert/strict";
import { snapBaseScore, circuitsForBaseScore, damageFraction, interpretRun, matchLeader, parseHpPercentText, describeRun } from "./run-result.mjs";

const tiers = [10000, 35000, 80000, 100000, 125000, 150000, 175000, 200000, 225000, 260000, 295000, 330000, 370000, 410000, 450000];
const roundStats = tiers.map((points, i) => ({ roundNumber: i + 1, points, middleHp: 500500 * (i + 1), sideHp: 250250 * (i + 1) }));
const leaders = [{ slot: 1, name: "Falkner" }, { slot: 2, name: "Lt. Surge" }, { slot: 3, name: "Blue" }];

test("parses quick HP text", () => {
  assert.deepEqual(parseHpPercentText("41/23/33"), { center: 41, left: 23, right: 33 });
  assert.deepEqual(parseHpPercentText("41 23, 33%"), { center: 41, left: 23, right: 33 });
  assert.equal(parseHpPercentText("41/23"), null);
  assert.equal(parseHpPercentText("120/1/1"), null);
});

test("matches leaders from the header", () => {
  assert.equal(matchLeader("Challenge Falkner", leaders), 1);
  assert.equal(matchLeader("Lt Surge", leaders), 2);
  assert.equal(matchLeader("Misty", leaders), null);
});

test("base score identifies the circuit; the last tier is shared by later circuits", () => {
  assert.deepEqual(circuitsForBaseScore(80000, roundStats), [3]);
  assert.deepEqual(circuitsForBaseScore(450000, roundStats, 17), [15, 16, 17]);
  assert.deepEqual(circuitsForBaseScore(12345, roundStats), []);
});

test("reads the Falkner screenshot into a report draft", () => {
  assert.ok(Math.abs(damageFraction(138953, 450000) - 0.30878) < 1e-4);
  const run = interpretRun(
    { leaderName: "Challenge Falkner", tickets: 3, baseScore: 450000, score: 138953,
      units: [{ hpPercent: 41, damagePercent: 27 }, { hpPercent: 23, damagePercent: 37 }, { hpPercent: 33, damagePercent: 30 }] },
    { leaders, roundStats, circuitCount: 20, openCircuit: (_slot, c) => c[1] },
  );
  assert.equal(run.leaderSlot, 1);
  assert.equal(run.circuit, 16);
  assert.equal(run.tickets, 3);
  assert.equal(run.cleared, false);
  // C16 repeats C15 stats.
  assert.deepEqual(run.hp, { center: Math.round(0.41 * 500500 * 15), left: Math.round(0.23 * 250250 * 15), right: Math.round(0.33 * 250250 * 15) });
  assert.equal(run.damage, Math.round((138953 / 450000) * 1001000 * 15));
  assert.deepEqual(run.warnings, []);
  assert.match(describeRun(run, "Falkner"), /Falkner · C16 · 3t · HP left 41% \/ 23% \/ 33% · dealt 30\.9%/);
});

test("flags disagreement and unknowns instead of guessing", () => {
  const run = interpretRun(
    { leaderName: "Someone", baseScore: 80000, score: 8000, units: [{ hpPercent: 5, damagePercent: 90 }, { hpPercent: 5, damagePercent: 90 }, { hpPercent: 5, damagePercent: 90 }] },
    { leaders, roundStats },
  );
  assert.equal(run.leaderSlot, null);
  assert.equal(run.cleared, false);
  assert.ok(run.warnings.some((w) => /leader/.test(w)));
  assert.ok(run.warnings.some((w) => /Ticket/.test(w)));
  assert.ok(run.warnings.some((w) => /disagree/.test(w)));
});

test("checks against the previous report", () => {
  const run = interpretRun(
    { leaderName: "Blue", tickets: 2, baseScore: 10000, score: 5000, units: [{ hpPercent: 50 }, { hpPercent: 50 }, { hpPercent: 50 }] },
    { leaders, roundStats, previousHp: () => ({ center: 500500, left: 250250, right: 250250 }) },
  );
  assert.deepEqual(run.warnings, []);
  const off = interpretRun(
    { leaderName: "Blue", tickets: 2, baseScore: 10000, score: 5000, units: [{ hpPercent: 10 }, { hpPercent: 10 }, { hpPercent: 10 }] },
    { leaders, roundStats, previousHp: () => ({ center: 500500, left: 250250, right: 250250 }) },
  );
  assert.ok(off.warnings.some((w) => /missed/.test(w)));
});

test("a base score one digit off a tier snaps to it, with a warning", () => {
  assert.equal(snapBaseScore(470000, roundStats), null); // 410000 and 450000 are both one digit away: ambiguous
  assert.equal(snapBaseScore(100007, roundStats), 100000);
  assert.equal(snapBaseScore(450000, roundStats), 450000);
  const run = interpretRun({ leaderName: "Blue", tickets: 1, baseScore: 87000, score: 800, units: [{ hpPercent: 99 }, { hpPercent: 99 }, { hpPercent: 99 }] }, { leaders, roundStats });
  assert.equal(run.circuit, 3);
  assert.ok(run.warnings.some((w) => /Read base score 87000 as 80000/.test(w)));
});

test("cleared screens and cut-off cards", () => {
  const cleared = interpretRun({ leaderName: "Blue", tickets: 2, baseScore: 100000, score: 100000, cleared: true, units: [] }, { leaders, roundStats });
  assert.equal(cleared.cleared, true);
  assert.deepEqual(cleared.warnings, []);
  const partial = interpretRun({ leaderName: "Blue", tickets: 3, baseScore: 100000, score: 5000, units: [{ hpPercent: 27 }, { hpPercent: 0 }] }, { leaders, roundStats });
  assert.ok(partial.warnings.some((w) => /Right side cut off/.test(w)));
  const one = interpretRun({ leaderName: "Blue", tickets: 3, baseScore: 100000, score: 5000, units: [{ hpPercent: 27 }] }, { leaders, roundStats });
  assert.ok(one.warnings.some((w) => /Read 1 of 3 HP bars/.test(w)));
});

test("all bars at 0% is a clear", () => {
  const run = interpretRun({ leaderName: "Blue", tickets: 1, baseScore: 80000, units: [{ hpPercent: 0 }, { hpPercent: 0 }, { hpPercent: 0 }] }, { leaders, roundStats });
  assert.equal(run.cleared, true);
  assert.deepEqual(run.hp, { center: 0, left: 0, right: 0 });
});

test("a cut-off right side is estimated from the score, else copied from the left side", () => {
  const two = { leaderName: "Blue", tickets: 2, baseScore: 10000, score: 5000, units: [{ hpPercent: 50 }, { hpPercent: 50 }] };
  const full = () => ({ center: 500500, left: 250250, right: 250250 });
  const fromScore = interpretRun(two, { leaders, roundStats, previousHp: full });
  assert.deepEqual(fromScore.hpPercent, { center: 50, left: 50, right: 50 });
  assert.deepEqual(fromScore.hpEstimated, ["right"]);
  assert.equal(fromScore.hp.right, 125125);
  assert.ok(fromScore.warnings.some((w) => /estimated 50% from the score/.test(w)));
  assert.match(describeRun(fromScore, "Blue"), /HP left 50% \/ 50% \/ ~50%/);

  const noHistory = interpretRun({ ...two, units: [{ hpPercent: 27 }, { hpPercent: 0 }] }, { leaders, roundStats });
  assert.deepEqual(noHistory.hpPercent, { center: 27, left: 0, right: 0 });
  assert.equal(noHistory.cleared, false);
  assert.ok(noHistory.warnings.some((w) => /assumed 0% like the left side/.test(w)));

  // Last report that can't lead to this run (e.g. HP typed as 99 instead of 99%): fall back and say so.
  const bogus = interpretRun(two, { leaders, roundStats, previousHp: () => ({ center: 99, left: 99, right: 99 }) });
  assert.equal(bogus.hpPercent.right, 50);
  assert.ok(bogus.warnings.some((w) => /like the left side/.test(w)));
  assert.ok(bogus.warnings.some((w) => /missed/.test(w)));
});
