import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattleAttempt, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { buildOutlook } from "../../src/lib/outlook";
import type { GymChallenge } from "../../src/types";

const challenge = {
  leaders: [
    { slotNumber: 1, leaderName: "Brock", weaknessType: "Fighting" },
    { slotNumber: 2, leaderName: "Misty", weaknessType: "Electric" },
  ],
  roundStats: [
    { roundNumber: 1, middleHp: 10_000_000, sideHp: 5_000_000 },
    { roundNumber: 2, middleHp: 12_000_000, sideHp: 6_000_000 },
    { roundNumber: 3, middleHp: 20_000_000, sideHp: 10_000_000 },
  ],
} as unknown as GymChallenge;
// Circuits 1 and 3 share a rule; 2 differs.
const ruleKey = (circuit: number) => (circuit === 2 ? "B" : "A");

let n = 0;
const attempt = (memberId: string, tickets: number, purpose: BattleAttempt["purpose"] = "attack"): BattleAttempt =>
  ({ id: `a${++n}`, memberId, purpose, tickets, day: null, team: [], notes: "" });
const report = (a: BattleAttempt, slot: number, circuit: number, patch: Partial<BattleReport> = {}): BattleReport => ({
  id: `r${++n}`, revision: 1, attemptId: a.id, leaderSlot: slot, circuit, memberId: a.memberId, purpose: a.purpose,
  tickets: a.tickets, day: 1, team: [], status: "completed", cleared: false, hp: { center: null, left: null, right: null },
  notes: "", updatedAt: `2026-12-03T00:${String(n).padStart(2, "0")}:00Z`, ...patch,
});
const cell = (slot: number, circuit: number, attempts: BattleAttempt[]) => ({ leaderSlot: slot, circuit, overridden: false, notes: "", attempts });

function scenario() {
  const b1 = attempt("pab", 3), m1 = attempt("sid", 2);
  const b2 = attempt("pab", 2), m2a = attempt("sid", 1, "setup"), m2b = attempt("ann", 2);
  const b3s = attempt("ann", 1, "setup"), b3 = attempt("pab", 3), m3 = attempt("sid", 3);
  const plan: BattlePlan = {
    ...emptyBattlePlan(), circuitCount: 3,
    cells: [cell(1, 1, [b1]), cell(2, 1, [m1]), cell(1, 2, [b2]), cell(2, 2, [m2a, m2b]), cell(1, 3, [b3s, b3]), cell(2, 3, [m3])],
  };
  const reports = [
    report(b1, 1, 1, { cleared: true }),
    report(m1, 2, 1, { cleared: true }),
    report(b2, 1, 2, { cleared: true }),
    report(m2a, 2, 2, { hp: { center: 9_000_000, left: 3_000_000, right: 6_000_000 } }),
  ];
  return { plan, reports };
}

test("the gate is the lowest uncleared circuit across leaders", () => {
  const { plan, reports } = scenario();
  const o = buildOutlook(challenge, plan, reports, ["pab", "sid", "ann"], ruleKey);
  assert.equal(o.gate, 2);
  assert.equal(o.next, 3);
  assert.deepEqual(o.open.map((b) => [b.leaderSlot, b.cleared]), [[1, true], [2, false]]);
  const misty = o.open[1];
  assert.deepEqual(misty.remaining, { center: 9_000_000, left: 3_000_000, right: 6_000_000 });
  assert.deepEqual(misty.pending.map((r) => [r.memberId, r.tickets]), [["ann", 2]]);
  assert.equal(o.toCloseGate, 2);
});

test("next-circuit lanes keep rotation order and compare with the same rule's last clear", () => {
  const { plan, reports } = scenario();
  const o = buildOutlook(challenge, plan, reports, ["pab", "sid", "ann"], ruleKey);
  const brock = o.lanes[0];
  assert.deepEqual(brock.runs.map((r) => [r.memberId, r.purpose, r.tickets]), [["ann", "setup", 1], ["pab", "attack", 3]]);
  assert.equal(brock.planned, 4);
  // C1 (same rule "A") took 3 tickets on 20M total HP; C3 has 40M → ~6 tickets.
  assert.deepEqual(brock.pace, { circuit: 1, tickets: 3, expected: 6 });
  assert.equal(o.onNext, 7);
});

test("member ledger splits what's left across the gate, next circuit and later", () => {
  const { plan, reports } = scenario();
  const o = buildOutlook(challenge, plan, reports, ["pab", "sid", "ann"], ruleKey);
  const by = Object.fromEntries(o.members.map((m) => [m.memberId, m]));
  assert.deepEqual(by.pab, { memberId: "pab", left: 25, current: 0, next: 3, later: 0, rest: 22 });
  assert.deepEqual(by.sid, { memberId: "sid", left: 27, current: 0, next: 3, later: 0, rest: 24 });
  assert.deepEqual(by.ann, { memberId: "ann", left: 30, current: 2, next: 1, later: 0, rest: 27 });
  assert.equal(o.ticketsLeft, 82);
});

test("unplanned reports show in the lane as done runs; void reports don't count", () => {
  const { plan, reports } = scenario();
  const extra = attempt("zed", 2);
  const o = buildOutlook(challenge, plan, [...reports, report(extra, 1, 3), report(attempt("sid", 3), 2, 3, { status: "void" })], ["zed"], ruleKey);
  const brock = o.lanes[0];
  assert.deepEqual(brock.runs.map((r) => [r.memberId, r.reported, r.unplanned]), [["ann", false, false], ["pab", false, false], ["zed", true, true]]);
  assert.equal(o.lanes[1].runs.length, 1);
});

test("everything cleared means no gate", () => {
  const plan = { ...emptyBattlePlan(), circuitCount: 1, cells: [] };
  const a = attempt("pab", 1), b = attempt("pab", 1);
  const o = buildOutlook(challenge, plan, [report(a, 1, 1, { cleared: true }), report(b, 2, 1, { cleared: true })], [], ruleKey);
  assert.equal(o.gate, null);
  assert.equal(o.lanes.length, 0);
});

test("a run without HP falls back to the last known HP, marked stale", () => {
  const { plan, reports } = scenario();
  const later = attempt("zed", 2);
  const o = buildOutlook(challenge, plan, [...reports, report(later, 2, 2)], [], ruleKey);
  const misty = o.open[1];
  assert.deepEqual(misty.remaining, { center: 9_000_000, left: 3_000_000, right: 6_000_000 });
  assert.deepEqual(misty.stale, { center: true, left: true, right: true });
  assert.deepEqual(o.open[0].stale, { center: false, left: false, right: false });
});
