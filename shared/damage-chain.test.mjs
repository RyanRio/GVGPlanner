import assert from "node:assert/strict";
import test from "node:test";
import { chainDamage, compareRun, describeComparison } from "./damage-chain.mjs";

// C1: 2M total HP for 100k points; C2: 4M total HP for 150k points.
const roundStats = [
  { roundNumber: 1, points: 100000, middleHp: 1000000, sideHp: 500000 },
  { roundNumber: 2, points: 150000, middleHp: 2000000, sideHp: 1000000 },
];
let n = 0;
const report = (patch) => ({
  id: `r${++n}`, attemptId: `a${n}`, leaderSlot: 1, circuit: 1, memberId: "pab", purpose: "attack", tickets: 2,
  team: [], status: "completed", cleared: false, hp: { center: null, left: null, right: null }, updatedAt: `2026-12-0${n}T00:00:00Z`, ...patch,
});
const reports = [
  report({ team: ["a", "b", "c"], hp: { center: 500000, left: 250000, right: 250000 } }), // 1M over 2t
  report({ team: ["x", "y", "z"], tickets: 1, cleared: true }), // the other 1M in 1t
  report({ circuit: 2, team: ["a", "b", "c"], hp: { center: 1000000, left: 500000, right: 500000 } }), // 2M over 2t
];
const templates = [{ id: "t1", name: "Rock A", purpose: "attack", slots: [{ pairId: "a", alternates: ["q"] }, { pairId: "b" }, { pairId: "c" }] }];
const base = { leaderSlot: 1, circuit: 2, tickets: 2, purpose: "attack" };

test("chain: a clear counts as zero left; an in-progress report without HP keeps the chain", () => {
  const entries = chainDamage({ center: 10, left: 5, right: 5 }, [
    report({ hp: { center: 6, left: 5, right: 5 } }),
    report({ status: "in_progress" }),
    report({ cleared: true, tickets: 1 }),
  ]);
  assert.deepEqual(entries.map((e) => e.total), [4, 0, 16]);
  assert.equal(entries[2].perTicket, 16);
});

test("same saved team (alternates count) compares in absolute damage per ticket across circuits", () => {
  const c = compareRun({ ...base, team: ["q", "b", "c"], damage: 1500000 }, { reports, roundStats, templates });
  assert.equal(c.basis, "team");
  assert.equal(c.team.name, "Rock A");
  assert.equal(c.reference.perTicket, 750000); // (1M + 2M) / 4 tickets, C1 and C2 alike
  assert.equal(c.ratio, 1);
  assert.equal(c.expectedScore, 56250); // 750K × 2 / 4M × 150K
  const text = describeComparison(c, { leaderName: "Brock", runScore: 56000 }).join("\n");
  assert.match(text, /Rock A.*750K\/ticket/);
  assert.match(text, /\+0%, in line/);
  assert.match(text, /about 56,250 \(you got 56,000\)/);
});

test("no history for this team: compare with other teams on the leader, same tickets preferred", () => {
  const c = compareRun({ ...base, team: ["m", "n", "o"], damage: 1000000 }, { reports, roundStats, templates });
  assert.equal(c.basis, "leader");
  assert.equal(c.reference.attempts, 2); // the two 2-ticket runs; the 1-ticket clear is left out
  assert.equal(Math.round(c.ratio * 100), 67);
  assert.deepEqual(c.others.map((o) => [o.name, o.perTicket, o.attempts]), [[null, 1000000, 1], ["Rock A", 750000, 2]]);
  const text = describeComparison(c, { leaderName: "Brock" }).join("\n");
  assert.match(text, /No earlier Brock runs with this lineup; comparing with all Brock runs/);
  assert.match(text, /-33%, lower/);
  assert.match(text, /Teams on Brock: unsaved lineup 1.0M\/t \(1\) · Rock A 750K\/t \(2\)/);
});

test("nothing reported on the leader yet, and the run's own attempt is left out", () => {
  const none = compareRun({ ...base, leaderSlot: 2, team: ["a", "b", "c"], damage: 1 }, { reports, roundStats, templates });
  assert.equal(none.basis, "none");
  assert.match(describeComparison(none, { leaderName: "Misty" })[0], /No earlier Misty runs/);
  const own = compareRun({ ...base, team: ["a", "b", "c"], damage: 2000000, excludeAttemptId: "a3" }, { reports, roundStats, templates });
  assert.equal(own.reference.attempts, 1);
});

test("sides that died cap total damage, so the comparison uses center damage per ticket", () => {
  // Earlier: the same team at C1 killed both sides: 1.5M over 2t, only 500K of it on the center.
  const early = [report({ team: ["a", "b", "c"], hp: { center: 500000, left: 0, right: 0 } })];
  const c = compareRun(
    { ...base, team: ["a", "b", "c"], damage: 2000000,
      hpBefore: { center: 2000000, left: 1000000, right: 1000000 }, hpAfter: { center: 1000000, left: 500000, right: 500000 } },
    { reports: early, roundStats, templates },
  );
  assert.equal(c.mode, "center");
  assert.equal(c.reference.centerPerTicket, 250000);
  assert.equal(c.centerPerTicket, 500000);
  assert.equal(c.centerRatio, 2);
  const text = describeComparison(c, { leaderName: "Brock" }).join("\n");
  assert.match(text, /before: \*\*center 250K\/ticket\*\*/);
  assert.match(text, /Sides went down in earlier runs.*\*\*500K\/ticket\*\* → \+100%, higher/);
  assert.match(text, /Total: 1\.0M\/ticket vs 750K\/ticket before/);
  assert.doesNotMatch(text, /≥/);
  // No side died anywhere: plain total comparison.
  const plain = compareRun(
    { ...base, team: ["q", "b", "c"], damage: 1500000, hpBefore: { center: 2000000, left: 1000000, right: 1000000 }, hpAfter: { center: 1500000, left: 500000, right: 500000 } },
    { reports, roundStats, templates },
  );
  assert.equal(plain.mode, "total");
});
