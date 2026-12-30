import assert from "node:assert/strict";
import test from "node:test";
import { describeGate, describeUnfit, scheduleAttempts as schedule } from "./attempt-schedule.mjs";

// Daily income (up to No. 5) unless a test asks for the all-at-once rule.
const scheduleAttempts = (input) => schedule({ rules: { release: "daily", attacksPerDay: null, playerAttacksPerDay: {} }, ...input });
const allAtOnce = (input, attacksPerDay = 4, playerAttacksPerDay = {}) => schedule({ rules: { release: "all", attacksPerDay, playerAttacksPerDay }, reports: [], ...input });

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

test("tentative circuits after the goal get only the tickets left, after the leader's goal is done", () => {
  // Leader 1 (ann): goal C1–C2. Tentative C3 can't take tickets leader 2's goal needs.
  const t3 = at("ann", 3);
  const cells = [
    cell(1, 1, [at("ann", 3)]), cell(1, 2, [at("ann", 3)]), cell(1, 3, [t3]),
    cell(2, 1, [at("ann", 3)]), cell(2, 2, [at("ann", 3), at("ann", 3)]),
  ];
  const s = scheduleAttempts({ cells, reports: [], circuitCount: 3, goalCircuit: 2 });
  // Goal work: 15 tickets for ann → 12 on day 1, last 3 on day 2. The tentative C3 goes after: day 3.
  assert.deepEqual(s.days.get(t3.id), { day: 3, source: "auto", tentative: true });
  assert.equal(s.goalCircuit, 2);
  // The goal timeline stops at the goal; the tentative one shows C3.
  assert.deepEqual(s.timeline.at(-1).leaders.map((l) => [l.through, l.gate]), [[2, null], [2, null]]);
  assert.equal(s.tentativeTimeline[1].leaders[0].through, null);
  assert.equal(s.tentativeTimeline[2].leaders[0].through, 3);
});

test("a leader whose goal circuits don't fit doesn't start tentative circuits", () => {
  const t3 = at("bob", 1);
  // Goal C1–C2 needs 33 of bob's tickets, so C2 never finishes.
  const cells = [cell(1, 1, [at("bob", 3)]), cell(1, 2, [at("bob", 3)]), cell(1, 3, [t3])];
  cells[1].attempts.push(...Array.from({ length: 9 }, () => at("bob", 3)));
  const s = scheduleAttempts({ cells, reports: [], circuitCount: 3, goalCircuit: 2 });
  assert.deepEqual(s.days.get(t3.id), { day: null, source: "auto", tentative: true });
  assert.deepEqual(s.tentativeTimeline[0].leaders[0].gate, { circuit: 3, reason: "goal-first" });
  assert.equal(describeGate({ circuit: 3, reason: "goal-first" }), "C3: waits for the goal circuits");
});

test("without a goal the schedule is unchanged (no tentative timeline)", () => {
  const cells = [cell(1, 1, [at("ann", 3)]), cell(1, 2, [at("ann", 3)])];
  const s = scheduleAttempts({ cells, reports: [], circuitCount: 2 });
  assert.equal(s.tentativeTimeline, undefined);
  assert.equal(s.goalCircuit, undefined);
});

test("availability: attempts wait for a day their member can play; unlisted members are unrestricted", () => {
  const cells = [cell(1, 1, [at("ann", 3)]), cell(1, 2, [at("bob", 3)])];
  const s = scheduleAttempts({ cells, reports: [], availableDays: new Map([["ann", [3, 5]]]) });
  assert.deepEqual(s.days.get(cells[0].attempts[0].id), { day: 3, source: "auto" });
  assert.deepEqual(s.days.get(cells[1].attempts[0].id), { day: 3, source: "auto" });
  assert.deepEqual(s.timeline[0].leaders[0].gate, { circuit: 1, reason: "availability", memberId: "ann", tickets: 3, readyDay: 3 });
  assert.equal(describeGate(s.timeline[0].leaders[0].gate), "C1: ann isn't available (next on day 3)");
});

test("availability: with no data the schedule is exactly the ticket-only one", () => {
  const cells = [1, 2, 3, 4, 5, 6].map((c) => cell(1, c, [at("ann", 6)]));
  const plain = scheduleAttempts({ cells, reports: [], goalCircuit: 4 });
  assert.deepEqual(scheduleAttempts({ cells, reports: [], goalCircuit: 4, availableDays: new Map() }), plain);
  assert.deepEqual(scheduleAttempts({ cells, reports: [], goalCircuit: 4, availableDays: new Map([["ann", [1, 2, 3, 4, 5, 6, 7]]]) }), plain);
});

test("availability: no suitable day means the last day, no tickets means none", () => {
  const cells = [cell(1, 1, [at("ann", 3)]), cell(1, 2, [at("bob", 3)]), cell(1, 3, [at("bob", 3)]), cell(2, 1, [at("cat", 31)])];
  const s = scheduleAttempts({ cells, reports: [], fromDay: 4, goalCircuit: 2, availableDays: new Map([["ann", [1, 2]], ["cat", [4]]]) });
  const [ann, bob, tentative, cat] = cells.map((c) => s.days.get(c.attempts[0].id));
  assert.deepEqual(ann, { day: 7, source: "auto", away: true });
  // Cat never has the tickets, so what comes after that circuit waits.
  assert.deepEqual(bob, { day: null, source: "auto", reason: "waiting" });
  assert.deepEqual(tentative, { day: null, source: "auto", reason: "waiting", tentative: true });
  assert.deepEqual(cat, { day: null, source: "auto" });
  assert.equal(describeGate(s.timeline.at(-2).leaders[0].gate), "C1: ann isn't available on any day left");
  assert.deepEqual([bob, cat].map(describeUnfit), ["waits for an attempt that doesn't fit in tickets", "doesn't fit in tickets"]);
});

test("availability: a day set by hand is kept but flagged; once it slips, it needs an available day", () => {
  const cells = [cell(1, 1, [at("ann", 3, 2)])];
  const availableDays = new Map([["ann", [6]]]);
  const id = cells[0].attempts[0].id;
  assert.deepEqual(scheduleAttempts({ cells, reports: [], availableDays }).days.get(id), { day: 2, source: "planned", away: true });
  assert.deepEqual(scheduleAttempts({ cells, reports: [], availableDays, fromDay: 3 }).days.get(id), { day: 6, source: "planned", late: true });
});

test("availability: a tentative leader that hasn't started isn't called unavailable", () => {
  const cells = [cell(1, 1, [at("ann", 3, 3)]), cell(1, 2, [at("bob", 3)])];
  const s = scheduleAttempts({ cells, reports: [], goalCircuit: 1, availableDays: new Map([["bob", [1, 2, 3]]]) });
  assert.equal(s.tentativeTimeline[0].leaders[0].gate.reason, "tickets");
  assert.equal(s.days.get(cells[1].attempts[0].id).day, 3);
});

test("all tickets on day 1: the daily limit spreads attacks, not income", () => {
  const cells = [cell(1, 1, Array.from({ length: 11 }, () => at("ann", 3)))];
  const s = allAtOnce({ cells });
  // 30 tickets = 10 attacks of 3; the 11th is over the event's total, not over the limit.
  assert.deepEqual(cells[0].attempts.map((a) => s.days.get(a.id).day), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, null]);
  assert.equal(s.days.get(cells[0].attempts[10].id).reason, undefined);
  assert.deepEqual(s.timeline[0].leaders[0].gate, { circuit: 1, reason: "limit", memberId: "ann", tickets: 3, limit: 4 });
  assert.equal(describeGate(s.timeline[0].leaders[0].gate), "C1: ann has their 4 attacks for the day");
  assert.equal(allAtOnce({ cells }, null).days.get(cells[0].attempts[9].id).day, 1, "no limit: everything affordable on day 1");
});

test("daily limit: today's reported runs count, skipped ones don't; a day set by hand is kept but flagged", () => {
  const [done, skipped, open, byHand] = [at("ann", 1), at("ann", 1), at("ann", 1), at("ann", 1, 2)];
  const cells = [cell(1, 1, [done, skipped, byHand, open])];
  const report = (a, status) => ({ attemptId: a.id, leaderSlot: 1, circuit: 1, memberId: "ann", tickets: status === "skipped" ? 0 : 1, day: 2, status, cleared: false });
  const s = allAtOnce({ cells, reports: [report(done, "completed"), report(skipped, "skipped")], fromDay: 2 }, 1);
  assert.deepEqual(s.days.get(byHand.id), { day: 2, source: "planned", overLimit: true });
  assert.deepEqual(s.days.get(open.id), { day: 3, source: "auto" });
});

test("what fits on no day goes on the last one: within the limit first, then flagged", () => {
  const cells = [cell(1, 1, [at("ann", 1), at("ann", 1), at("ann", 1)]), cell(1, 2, [at("bob", 1)])];
  const s = allAtOnce({ cells, availableDays: new Map([["ann", [6]]]) }, 1);
  assert.deepEqual(cells[0].attempts.map((a) => s.days.get(a.id)), [
    { day: 6, source: "auto" }, { day: 7, source: "auto", away: true }, { day: 7, source: "auto", away: true, overLimit: true },
  ]);
  assert.deepEqual(s.days.get(cells[1].attempts[0].id), { day: 7, source: "auto" }, "the next circuit still opens");
  // On the last day of the event there is only that one.
  assert.deepEqual(allAtOnce({ cells: [cells[0]], fromDay: 7 }, 1).days.get(cells[0].attempts[2].id), { day: 7, source: "auto", overLimit: true });
});

test("a circuit opens once every leader's earlier planned circuits are done", () => {
  const cells = [cell(1, 1, [at("ann", 3)]), cell(1, 2, [at("ann", 3)]), cell(2, 1, [at("bob", 3)]), cell(3, 2, [at("cat", 3)])];
  const input = { cells, reports: [], leaderSlots: [1, 2, 3], availableDays: new Map([["bob", [4]]]) };
  const dayOf = (s, i) => s.days.get(cells[i].attempts[0].id).day;
  const s = allAtOnce(input);
  assert.deepEqual([0, 1, 2].map((i) => dayOf(s, i)), [1, 4, 4]);
  assert.deepEqual(s.timeline[0].leaders[0].gate, { circuit: 2, reason: "other-leaders" });
  assert.equal(dayOf(scheduleAttempts(input), 1), 4, "the same under daily tickets");
  // Nothing planned for leader 2: its gap doesn't hold up leader 1.
  assert.equal(dayOf(allAtOnce({ cells: cells.slice(0, 2), leaderSlots: [1, 2] }), 1), 1);
  // Bob never available: later circuits wait for the last day everywhere.
  assert.equal(dayOf(allAtOnce({ ...input, availableDays: new Map([["bob", []]]) }), 1), 7);
});

test("tentative circuits start once every leader's goal work is done", () => {
  const cells = [cell(1, 1, [at("ann", 3)]), cell(1, 2, [at("ann", 3)]), cell(2, 1, [at("bob", 3)])];
  const run = (days) => allAtOnce({ cells, leaderSlots: [1, 2], circuitCount: 2, goalCircuit: 1, availableDays: new Map([["bob", days]]) }).days.get(cells[1].attempts[0].id);
  assert.deepEqual(run([3]), { day: 3, source: "auto", tentative: true });
  assert.deepEqual(run([]), { day: 7, source: "auto", tentative: true });
});

test("a player's own daily limit replaces the gym's", () => {
  const cells = [cell(1, 1, Array.from({ length: 6 }, () => at("ann", 1))), cell(2, 1, Array.from({ length: 2 }, () => at("bob", 1)))];
  const s = allAtOnce({ cells }, 4, { ann: 6, bob: 1 });
  assert.deepEqual(cells.flatMap((c) => c.attempts.map((a) => s.days.get(a.id).day)), [1, 1, 1, 1, 1, 1, 1, 2]);
});

test("attacks after a circuit of the leader that nobody planned say so", () => {
  const cells = [cell(1, 1, [at("ann", 1)]), cell(1, 3, [at("ann", 1)]), cell(2, 1, [at("bob", 1)]), cell(2, 2, [at("bob", 1)]), cell(2, 3, [at("bob", 1)])];
  const days = (goalCircuit) => { const s = allAtOnce({ cells, leaderSlots: [1, 2], circuitCount: 3, goalCircuit }); return cells.map((c) => s.days.get(c.attempts[0].id)); };
  assert.deepEqual(days(3).map((d) => d.day), [1, null, 1, 1, 1]);
  assert.equal(days(3)[1].reason, "unplanned");
  assert.equal(describeUnfit(days(3)[1]), "an earlier circuit of this leader has nothing planned");
  assert.deepEqual(days(2)[1], { day: null, source: "auto", reason: "unplanned", tentative: true });
  // A day set by hand isn't overruled: lists of a day still show the attack.
  cells[1].attempts[0].day = 2;
  assert.equal(days(3)[1], undefined);
});
