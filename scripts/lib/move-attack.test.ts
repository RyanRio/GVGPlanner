// Moving a planned attack a day (src/lib/move-attack.ts).
//   npm.cmd run test:battle-plan
import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, newAttempt, planSchedule, scheduleProblems, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { canMove, moveAttack, type AttackMove } from "../../src/lib/move-attack";

const attack = (id: string, memberId = "ann", tickets = 1) => ({ ...newAttempt(), id, memberId, tickets });
const planOf = (circuits: ReturnType<typeof attack>[][], attacksPerDay = 2): BattlePlan => ({ ...emptyBattlePlan(), circuitCount: circuits.length, strategy: { ticketRelease: "all", attacksPerDay } as never,
  cells: circuits.map((attempts, i) => ({ leaderSlot: 1, circuit: i + 1, overridden: false, notes: "", attempts })) });
const days = (plan: BattlePlan, fromDay = 1, reports: BattleReport[] = []) => { const s = planSchedule(plan, reports, { fromDay }).days; return Object.fromEntries(plan.cells.flatMap((c) => c.attempts.map((a) => [a.id, s.get(a.id)!.day]))); };
const planIn = (move: AttackMove | null) => { assert.ok(move && "plan" in move, JSON.stringify(move)); return move.plan; };

const byHand = (plan: BattlePlan, id: string) => plan.cells.flatMap((c) => c.attempts).find((a) => a.id === id)!.day;

test("what doesn't fit is on the last day, and can go to an earlier one over the daily limit", () => {
  // Two a day over the last two days: two are too many.
  const plan = planOf([["a", "b", "c", "d", "e", "f"].map((id) => attack(id))]);
  assert.deepEqual(days(plan, 6), { a: 6, b: 6, c: 7, d: 7, e: 7, f: 7 });
  assert.deepEqual(scheduleProblems(plan, planSchedule(plan, [], { fromDay: 6 })).map((p) => [p.attempt.id, p.day, p.byHand]), [["e", 7, false], ["f", 7, false]]);
  const next = planIn(moveAttack(plan, [], "c", -1, { fromDay: 6 }));
  assert.deepEqual(days(next, 6), { a: 6, b: 6, c: 6, d: 7, e: 7, f: 7 });
  assert.deepEqual(scheduleProblems(next, planSchedule(next, [], { fromDay: 6 })).map((p) => [p.attempt.id, p.day, p.byHand]), [["c", 6, true], ["f", 7, false]]);
  assert.equal(next.cells[0]!.overridden, false, "planning by tickets may still replace the battle");
});

test("nobody else of that day makes way for it", () => {
  // One a day: z is on day 6 already, and would make way for c there.
  const free = planOf([[attack("a"), { ...attack("c"), day: 7 }]], 1), second = { ...free, cells: [...free.cells, { leaderSlot: 2, circuit: 1, overridden: false, notes: "", attempts: [attack("z"), attack("q", "bob")] }] };
  assert.deepEqual(days(second, 5), { a: 5, c: 7, z: 6, q: 6 });
  const next = planIn(moveAttack(second, [], "c", -1, { fromDay: 5 }));
  assert.deepEqual(days(next, 5), { a: 5, c: 6, z: 6, q: 6 });
});

test("it can't go before the attacks it waits for, and says which", () => {
  const plan = planOf([[attack("a"), attack("b"), attack("c")], [attack("d", "bob")]]);
  assert.deepEqual(days(plan, 6), { a: 6, b: 6, c: 7, d: 7 });
  const move = moveAttack(plan, [], "d", -1, { fromDay: 6 });
  assert.ok(move && "waitsFor" in move);
  assert.equal(move.waitsFor?.attempt.id, "c");
  // Once that one moves, the other comes along by itself.
  assert.deepEqual(days(planIn(moveAttack(plan, [], "c", -1, { fromDay: 6 })), 6), { a: 6, b: 6, c: 6, d: 6 });
});

test("later and back again is automatic again; what comes after it follows", () => {
  const plan = planOf([[attack("a")], [attack("b", "bob")]]), later = planIn(moveAttack(plan, [], "a", 1, { fromDay: 1 }));
  assert.deepEqual(days(later), { a: 2, b: 2 });
  assert.equal(byHand(later, "a"), 2);
  const back = planIn(moveAttack(later, [], "a", -1, { fromDay: 1 }));
  assert.deepEqual([days(back), byHand(back, "a")], [{ a: 1, b: 1 }, null]);
});

test("not before today, not after the event, and nothing without a day", () => {
  assert.deepEqual([canMove(3, -1, 3), canMove(3, 1, 3), canMove(7, 1, 1), canMove(null, -1, 1)], [false, true, false, false]);
  assert.equal(moveAttack(planOf([[attack("a", "ann", 3)]]), [], "a", -1, { fromDay: 1 }), null);
});

test("tickets that only arrive later aren't there earlier", () => {
  const plan = planOf([[attack("a", "ann", 3), attack("b", "ann", 3), attack("c", "ann", 3), attack("d", "ann", 3), attack("e", "ann", 3)]]);
  plan.strategy = { ...plan.strategy, ticketRelease: "daily", attacksPerDay: null } as never;
  assert.deepEqual(days(plan), { a: 1, b: 1, c: 1, d: 1, e: 2 });
  assert.deepEqual(moveAttack(plan, [], "e", -1, { fromDay: 1 }), { waitsFor: null });
});
