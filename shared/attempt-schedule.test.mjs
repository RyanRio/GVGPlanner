import assert from "node:assert/strict";
import test from "node:test";
import { describeGate, scheduleAttempts } from "./attempt-schedule.mjs";

let n = 0;
const at = (memberId, tickets, day = null) => ({ id: `a${++n}`, memberId, tickets, day });
const cell = (leaderSlot, circuit, attempts) => ({ leaderSlot, circuit, attempts });

test("attempts take the earliest day their member can afford, in circuit order", () => {
  // ann: 3+3+3+3 = 12 on day 1, then needs day 2 (15) for the next 3.
  const cells = [1, 2, 3, 4, 5].map((c) => cell(1, c, [at("ann", 3)]));
  const { days, timeline } = scheduleAttempts({ cells, reports: [] });
  assert.deepEqual(cells.map((c) => days.get(c.attempts[0].id).day), [1, 1, 1, 1, 2]);
  assert.equal(timeline[0].leaders[0].through, 4);
  assert.deepEqual(timeline[0].leaders[0].gate, { circuit: 5, reason: "tickets", memberId: "ann", tickets: 3, available: 0, readyDay: 2 });
  assert.equal(timeline[1].leaders[0].through, 5);
  assert.equal(timeline[1].leaders[0].gate, null);
  assert.equal(describeGate(timeline[0].leaders[0].gate), "C5: ann needs 3t, has 0 (enough on day 2)");
});

test("a circuit waits for the previous one; leaders on lower circuits get shared tickets first", () => {
  const cells = [
    cell(1, 1, [at("bob", 3)]), cell(1, 2, [at("ann", 3)]),
    cell(2, 1, [at("ann", 3), at("ann", 3), at("ann", 3)]), cell(2, 2, [at("ann", 3)]),
  ];
  const { days, timeline } = scheduleAttempts({ cells, reports: [] });
  // Leader 2's C1 (circuit 1) goes before leader 1's C2: ann spends 9 there, 3 on L1 C2, L2 C2 waits.
  assert.equal(days.get(cells[1].attempts[0].id).day, 1);
  assert.equal(days.get(cells[3].attempts[0].id).day, 2);
  assert.equal(timeline[0].leaders[1].through, 1);
});

test("reports count as spent; hand-set days are a floor; a battle with nothing planned gates the leader", () => {
  const done = at("ann", 3);
  const later = at("ann", 3, 3);
  const cells = [cell(1, 1, [done]), cell(1, 2, [later]), cell(1, 4, [at("ann", 1)])];
  const reports = [{ attemptId: done.id, leaderSlot: 1, circuit: 1, memberId: "ann", tickets: 3, day: 1, status: "completed", cleared: true }];
  const { days, timeline } = scheduleAttempts({ cells, reports, circuitCount: 4 });
  assert.deepEqual(days.get(done.id), { day: 1, source: "reported" });
  assert.deepEqual(days.get(later.id), { day: 3, source: "planned" });
  assert.equal(timeline[0].leaders[0].gate.reason, "planned-day");
  assert.deepEqual(timeline[6].leaders[0].gate, { circuit: 3, reason: "no-attempts" });
});

test("fromDay keeps open attempts off past days; over-budget attempts get no day", () => {
  const cells = [cell(1, 1, Array.from({ length: 11 }, () => at("cy", 3)))];
  const { days } = scheduleAttempts({ cells, reports: [], fromDay: 4 });
  const got = cells[0].attempts.map((a) => days.get(a.id).day);
  assert.deepEqual(got, [4, 4, 4, 4, 4, 4, 4, 5, 6, 7, null]);
});

test("isStalled: reported, not cleared, every planned attempt used up", async () => {
  const { isStalled } = await import("./attempt-schedule.mjs");
  const r = (attemptId, status = "completed", cleared = false) => ({ attemptId, status, cleared });
  const attempts = [{ id: "a" }, { id: "b" }];
  assert.equal(isStalled(attempts, []), false, "no runs yet");
  assert.equal(isStalled(attempts, [r("a")]), false, "b still open");
  assert.equal(isStalled(attempts, [r("a"), r("b", "skipped")]), true);
  assert.equal(isStalled(attempts, [r("a"), r("b", "completed", true)]), false, "cleared");
  assert.equal(isStalled(attempts, [r("a"), r("b", "in_progress")]), false, "a run is in progress");
  assert.equal(isStalled(attempts, [r("a"), r("b", "void")]), false, "a voided report reopens b");
  assert.equal(isStalled([], [r("extra")]), true, "unplanned run, nothing planned");
});
