import assert from "node:assert/strict";
import test from "node:test";
import {
  activeReport,
  datamineBattleStart,
  battleRule,
  battleRuleKey,
  applyBulk,
  cloneAttempts,
  emptyBattlePlan,
  eventDay,
  getCell,
  goalCircuit,
  isTentativeCircuit,
  pendingBattleAttempts,
  planSchedule,
  newAttempt,
  nextCircuit,
  playerBudget,
  scheduleProblems,
  replaceCell,
} from "../../src/lib/battle-plan";
import type { BattleReport } from "../../src/lib/battle-plan";
import { sameWorkspace } from "../../src/lib/battle-plan-mapping";
import type { GymChallenge } from "../../src/types";
import { buildBattlePlanWorkbook } from "../../src/lib/battle-plan-workbook";
import XLSX from "xlsx-js-style";

const challenge = {
  name: "Test",
  leaders: [{ slotNumber: 1, leaderName: "Leader", weaknessType: "Fire" }],
  modifiers: { modifier1: "A", modifier2: "B", modifier3: "C" },
} as GymChallenge;
const attempt = () => ({
  ...newAttempt(),
  memberId: "adam",
  tickets: 3,
  day: 1,
});
const report = (
  id: string,
  status: BattleReport["status"] = "completed",
): BattleReport => ({
  id: crypto.randomUUID(),
  revision: 1,
  attemptId: id,
  leaderSlot: 1,
  circuit: 1,
  memberId: "adam",
  purpose: "attack",
  tickets: status === "skipped" || status === "void" ? 0 : 2,
  day: 1,
  team: [],
  status,
  cleared: false,
  hp: { center: null, left: null, right: null },
  notes: "",
});
test("event days have explicit UTC reset boundaries", () => {
  const start = "2026-11-21T07:00:00Z";
  assert.equal(eventDay(start, Date.parse(start) - 1), 0);
  assert.equal(eventDay(start, Date.parse(start) + 86400000), 2);
  assert.equal(eventDay(start, Date.parse(start) + 20 * 86400000), 7);
  assert.equal(eventDay(null), null);
});
test("preparation drafts never assert a known battle rule or rotation", () => {
  const draft = {
    ...challenge,
    notes: "[Preparation draft] No. 5 details pending",
  };
  assert.match(battleRule(draft, 1, 1), /pending/);
  assert.match(battleRule(draft, 7, 1), /pending/);
  assert.equal(battleRuleKey(draft, 7, 1), "");
  // The announced super-effective-only rule is known from its circuit; the rest stays pending.
  const announced = { ...draft, modifiers: { ...challenge.modifiers, modifier1: "Rules pending datamine; zero damage when not super effective from circuit 4" } };
  assert.deepEqual([1, 3, 4, 15].map((c) => battleRuleKey(announced, c, 1)), ["", "", "zero damage when not super effective", "zero damage when not super effective"]);
  assert.match(battleRule(announced, 7, 1), /pending.*not super effective/i);
});
test("high-level ticket targets do not fabricate pending attempts or spending", () => {
  const plan = {
    ...emptyBattlePlan(),
    strategy: {
      allocations: [
        {
          id: crypto.randomUUID(),
          leaderSlot: 1,
          memberId: "adam",
          role: "attack" as const,
          ticketBudget: 30,
          conditional: false,
          pairIds: [],
          notes: "All tickets",
        },
      ],
      dayOneMemberIds: ["adam"],
      notes: "Main circuits",
    },
  };
  const b = playerBudget(plan, [], "adam", 1);
  assert.equal(b.spent, 0);
  assert.equal(b.pendingTotal, 0);
  assert.equal(b.totalCommitted, 0);
});
test("actual tickets replace commitments; skipped costs nothing and void reopens the plan", () => {
  const a = attempt();
  const plan = replaceCell(emptyBattlePlan(), {
    ...getCell(emptyBattlePlan(), 1, 1),
    attempts: [a],
  });
  const done = report(a.id);
  assert.equal(playerBudget(plan, [done], "adam", 1).totalCommitted, 2);
  assert.equal(playerBudget(plan, [done], "adam", 1).pendingTotal, 0);
  assert.equal(
    playerBudget(plan, [report(a.id, "in_progress")], "adam", 1).spent,
    2,
  );
  assert.equal(
    playerBudget(plan, [report(a.id, "skipped")], "adam", 1).totalCommitted,
    0,
  );
  assert.equal(
    playerBudget(plan, [report(a.id, "void")], "adam", 1).pendingTotal,
    3,
  );
  assert.equal(activeReport([report(a.id, "void")], a.id), undefined);
});
// No. 5: 12 tickets on day 1, then 3 a day.
const dailyPlan = () => ({ ...emptyBattlePlan(), datamineStart: "2026-12-03T06:00:00.000Z" });
test("future spending and unscheduled commitments do not consume today's income", () => {
  const a = { ...attempt(), day: 3 },
    b = { ...attempt(), day: null };
  const plan = replaceCell(dailyPlan(), {
    ...getCell(emptyBattlePlan(), 1, 1),
    attempts: [a, b],
  });
  const future = { ...report(crypto.randomUUID()), day: 4 };
  const budget = playerBudget(plan, [future], "adam", 1);
  assert.equal(budget.available, 12);
  assert.equal(budget.afterScheduled, 12);
  assert.equal(budget.unscheduled, 3);
  assert.equal(budget.totalCommitted, 8);
});
test("scheduled commitments detect daily bottlenecks independently from event totals", () => {
  const attempts = Array.from({ length: 5 }, attempt);
  const plan = replaceCell(dailyPlan(), {
    ...getCell(emptyBattlePlan(), 1, 1),
    attempts,
  });
  const budget = playerBudget(plan, [], "adam", 1);
  assert.deepEqual(budget.breaches, [1]);
  assert.equal(budget.afterScheduled, -3);
  assert.equal(budget.eventRemaining, 15);
});
test("bulk operations preserve overrides and reports, clone IDs, and retain rotation order", () => {
  let plan = emptyBattlePlan();
  const a = attempt();
  plan = replaceCell(plan, {
    ...getCell(plan, 1, 2),
    overridden: true,
    attempts: [a],
  });
  const result = applyBulk(
    plan,
    [{ ...report(crypto.randomUUID()), circuit: 3 }],
    challenge,
    1,
    {
      from: 1,
      to: 4,
      overwrite: false,
      source: {
        ...getCell(plan, 1, 1),
        attempts: [{ ...a, purpose: "setup" }, a],
      },
    },
  );
  assert.deepEqual(result.changed, [1, 4]);
  assert.deepEqual(result.overriddenCircuits, [2]);
  assert.deepEqual(result.protectedCircuits, [3]);
  const first = getCell(result.plan, 1, 1).attempts,
    last = getCell(result.plan, 1, 4).attempts;
  assert.deepEqual(
    first.map((a) => a.purpose),
    ["setup", "attack"],
  );
  assert.notEqual(first[0].id, last[0].id);
  assert.notEqual(first[0].id, a.id);
  assert.equal(plan.cells.length, 1);
});
test("setup default retains multiple setup positions and repeated attackers; rule presets only affect matching circuits", () => {
  const a = attempt();
  let plan = replaceCell(emptyBattlePlan(), {
    ...getCell(emptyBattlePlan(), 1, 1),
    attempts: [
      { ...a, purpose: "setup" },
      a,
      { ...a, id: crypto.randomUUID(), purpose: "setup" },
      a,
    ],
  });
  plan = applyBulk(plan, [], challenge, 1, {
    from: 1,
    to: 1,
    overwrite: true,
    setupMemberId: "tony",
  }).plan;
  assert.deepEqual(
    getCell(plan, 1, 1).attempts.map((a) => a.memberId),
    ["tony", "adam", "tony", "adam"],
  );
  const result = applyBulk(plan, [], challenge, 1, {
    from: 4,
    to: 6,
    overwrite: true,
    source: getCell(plan, 1, 1),
    rule: "B",
  });
  assert.deepEqual(result.changed, [5]);
  assert.notEqual(cloneAttempts([a])[0].id, a.id);
});
test("progress follows first uncleared circuit, independent of future clears and skipped attempts", () => {
  const plan = emptyBattlePlan();
  const reports = [
    { ...report("first"), cleared: true },
    { ...report("future"), circuit: 3, cleared: true },
  ];
  assert.equal(nextCircuit(plan, reports, 1), 2);
  assert.equal(nextCircuit(plan, reports, 2), 1);
});
test("a clear releases unused commitments for everyone; voiding the clear restores them", () => {
  const a = attempt(),
    b = { ...attempt(), memberId: "tony" };
  const plan = replaceCell(emptyBattlePlan(), {
    ...getCell(emptyBattlePlan(), 1, 1),
    attempts: [a, b],
  });
  const cleared = { ...report(a.id), cleared: true };
  assert.equal(playerBudget(plan, [cleared], "tony", 1).pendingTotal, 0);
  assert.equal(
    playerBudget(
      plan,
      [{ ...cleared, status: "void", tickets: 0, cleared: false }],
      "tony",
      1,
    ).pendingTotal,
    3,
  );
});
test("workbook includes actual spend, scheduled budgets, unplanned and void records", () => {
  const a = attempt();
  const plan = replaceCell(dailyPlan(), {
    ...getCell(emptyBattlePlan(), 1, 1),
    attempts: [a],
  });
  const reports = [report(a.id), report("unplanned"), report("void", "void")];
  const book = buildBattlePlanWorkbook(
    challenge,
    plan,
    reports,
    [{ id: "adam", displayName: "Adam" }],
    { byId: new Map(), totalPairs: 0 },
  );
  assert.deepEqual(book.SheetNames, [
    "Battle Plan",
    "Player Budgets",
    "Reports",
    "Settings",
    "Allocations",
  ]);
  const rows = XLSX.utils.sheet_to_json(book.Sheets["Battle Plan"], {
    header: 1,
  }) as unknown[][];
  assert.equal(rows.length, 3);
  assert.equal(rows[1][11], 2);
  assert.equal(rows[2][3], "Unplanned");
  const budgets = XLSX.utils.sheet_to_json(book.Sheets["Player Budgets"], {
    header: 1,
  }) as unknown[][];
  assert.equal(budgets[1][2], 12);
  assert.equal(budgets[1][3], 4);
});

test("battle start comes from the datamine schedule (day/month/year, 06:00 UTC reset)", () => {
  const challenge = { datamine: { schedule: [
    { phase: "Announce", start: "1/12/2026 06:00:00", end: "3/12/2026 06:00:00" },
    { phase: "Battle", start: "3/12/2026 06:00:00", end: "10/12/2026 06:00:00" },
  ] } } as unknown as GymChallenge;
  assert.equal(datamineBattleStart(challenge), "2026-12-03T06:00:00.000Z");
  assert.equal(eventDay(datamineBattleStart(challenge), Date.parse("2026-12-03T05:59:00Z")), 0);
  assert.equal(eventDay(datamineBattleStart(challenge), Date.parse("2026-12-04T06:00:00Z")), 2);
  assert.equal(datamineBattleStart({ datamine: null } as unknown as GymChallenge), null);
});

test("fill forward: applyBulk rules filter only touches circuits with a listed battle rule", () => {
  const plan = replaceCell(emptyBattlePlan(), {
    ...getCell(emptyBattlePlan(), 1, 7),
    attempts: [attempt(), attempt()],
  });
  const source = getCell(plan, 1, 7);
  const ruleAt = (c: number) => battleRuleKey(challenge, c, 1);
  const none = applyBulk(plan, [], challenge, 1, { from: 8, to: 10, overwrite: false, source, rules: ["no-such-rule"] });
  assert.deepEqual(none.changed, []);
  const same = applyBulk(plan, [], challenge, 1, { from: 8, to: 10, overwrite: false, source, rules: [ruleAt(8)] });
  assert.deepEqual(same.changed, [8, 9, 10].filter((c) => ruleAt(c) === ruleAt(8)));
  assert.equal(getCell(same.plan, 1, 8).attempts.length, 2);
  assert.equal(getCell(same.plan, 1, 8).overridden, false);
  const all = applyBulk(plan, [], challenge, 1, { from: 8, to: 10, overwrite: false, source, rules: [] });
  assert.deepEqual(all.changed, [8, 9, 10]);
});
test("circuits after the goal are tentative: counted apart from the goal budget", () => {
  const goalWork = { ...attempt(), id: "g1", tickets: 3 };
  const extra = { ...attempt(), id: "t1", tickets: 2 };
  let plan = { ...emptyBattlePlan(), circuitCount: 16, strategy: { allocations: [], dayOneMemberIds: [], notes: "", goalCircuit: 15 } };
  plan = replaceCell(plan, { ...getCell(plan, 1, 15), attempts: [goalWork] });
  plan = replaceCell(plan, { ...getCell(plan, 1, 16), attempts: [extra] });
  assert.equal(goalCircuit(plan), 15);
  assert.ok(isTentativeCircuit(plan, 16) && !isTentativeCircuit(plan, 15));
  assert.deepEqual(pendingBattleAttempts(plan, [], "tentative").map(({ attempt: a }) => a.id), ["t1"]);
  const schedule = planSchedule(plan, [], { leaderSlots: [1] });
  const b = playerBudget(plan, [], "adam", 7, schedule);
  assert.equal(b.pendingTotal, 3);
  assert.equal(b.eventRemaining, 27);
  assert.equal(b.tentativeTotal, 2);
  assert.equal(b.afterTentative, 25);
  assert.equal(schedule.days.get("t1")?.tentative, true);
  // No goal (or a goal past the circuits shown): everything is goal work.
  assert.equal(goalCircuit({ ...plan, strategy: { ...plan.strategy, goalCircuit: null } }), 16);
  assert.equal(goalCircuit({ ...plan, strategy: { ...plan.strategy, goalCircuit: 40 } }), 16);
});

test("all tickets on day 1: every ticket is available at once and the budget counts the day's attacks", () => {
  const plan = replaceCell({ ...emptyBattlePlan(), datamineStart: "2027-02-03T06:00:00.000Z" }, {
    ...getCell(emptyBattlePlan(), 1, 1),
    attempts: Array.from({ length: 6 }, () => ({ ...attempt(), day: null })),
  });
  const schedule = planSchedule(plan, [], { leaderSlots: [1] });
  const day1 = playerBudget(plan, [], "adam", 1, schedule);
  assert.deepEqual([day1.released, day1.scheduled, day1.attacksToday, day1.breaches, day1.eventRemaining], [30, 12, 4, [], 12]);
  assert.deepEqual([playerBudget(plan, [], "adam", 2, schedule).attacksToday, day1.affordableFrom(3), day1.affordableFrom(31)], [2, 1, null]);
});

test("scheduleProblems says whether availability or the daily limit is in the way", () => {
  const attempts = Array.from({ length: 3 }, () => ({ ...attempt(), day: 7 }));
  const plan = { ...replaceCell(emptyBattlePlan(), { ...getCell(emptyBattlePlan(), 1, 1), attempts }),
    strategy: { allocations: [], dayOneMemberIds: [], notes: "", attacksPerDay: 2 } };
  assert.deepEqual(scheduleProblems(plan, planSchedule(plan, [])).map((p) => [p.day, p.cause]), [[7, "limit"]]);
  assert.deepEqual(scheduleProblems(plan, planSchedule(plan, [], { availableDays: new Map([["adam", []]]) })).map((p) => [p.day, p.cause]),
    [[7, "availability"], [7, "availability"], [7, "availability"]]);
});

test("a reload that brings the same plan and reports counts as nothing new", () => {
  const plan = { version: 1, startAt: null, circuitCount: 1, cells: [{ leaderSlot: 1, circuit: 1, notes: "", attempts: [] }], strategy: { allocations: [], dayOneMemberIds: [], notes: "" } } as unknown as Parameters<typeof sameWorkspace>[0]["plan"];
  const report = { id: "r", leaderSlot: 1, circuit: 1, revision: 1 } as unknown as BattleReport, now = { plan, reports: [report] };
  assert.ok(sameWorkspace(now, structuredClone(now)));
  assert.ok(!sameWorkspace(now, { plan, reports: [{ ...report, revision: 2 }] }) && !sameWorkspace(now, { plan: { ...plan, version: 2 }, reports: [report] }));
});
