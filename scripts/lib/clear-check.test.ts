import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattleAttempt, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { clearChecker, clearLabel, type ClearCheckInput } from "../../src/lib/clear-check";
import { summarizeChallenge } from "../../src/lib/damage-log";
import { linearEstimates, type TeamTemplate } from "../../src/lib/team-planning";
import type { CatalogPair, GymChallenge } from "../../src/types";

// C1 10M center / 5M sides, C2 20M / 10M, C3 30M / 15M; C4 has no stats yet (0 HP).
const challenge = {
  id: "ch5", name: "No. 5", notes: "", modifiers: {},
  leaders: [
    { slotNumber: 1, leaderName: "Brock", weaknessType: "Fighting" },
    { slotNumber: 2, leaderName: "Misty", weaknessType: "Electric" },
  ],
  datamine: { tiers: [1, 2, 3, 4].map((c) => ({ leaders: [1, 2].map((slot) => ({ slot_number: slot, rules: [{ text: c === 3 ? "Zero physical damage" : "No rules" }] })) })) },
  roundStats: [1, 2, 3, 4].map((c) => ({ roundNumber: c, points: 1000 * c, middleHp: c === 4 ? 0 : 10e6 * c, sideHp: c === 4 ? 0 : 5e6 * c })),
} as unknown as GymChallenge;
const catalog = new Map([["phys", { pairId: "phys", label: "phys", roleLabel: "Strike (Physical)" } as CatalogPair]]);

const team = (patch: Partial<TeamTemplate> = {}): TeamTemplate => ({
  id: "t1", name: "Punchers", types: ["Fighting"], challengeId: null, leaderSlot: null, purpose: "attack",
  slots: [{ pairId: "phys", alternates: [] }, { pairId: "sup", alternates: [] }], estimates: {}, notes: "", ...patch,
});
let n = 0;
const attempt = (patch: Partial<BattleAttempt> = {}): BattleAttempt =>
  ({ id: `a${++n}`, memberId: "ryan", purpose: "attack", tickets: 3, day: null, team: ["phys", "sup"], notes: "", ...patch });
const report = (a: BattleAttempt, slot: number, circuit: number, patch: Partial<BattleReport> = {}): BattleReport => ({
  id: `r${++n}`, revision: 1, attemptId: a.id, leaderSlot: slot, circuit, memberId: a.memberId, purpose: a.purpose, tickets: a.tickets,
  day: 1, team: a.team, status: "completed", cleared: false, hp: { center: null, left: null, right: null }, notes: "",
  updatedAt: `2026-12-03T00:${String(n).padStart(2, "0")}:00Z`, ...patch,
});
const planOf = (...cells: [number, number, BattleAttempt[]][]): BattlePlan =>
  ({ ...emptyBattlePlan(), circuitCount: 4, cells: cells.map(([leaderSlot, circuit, attempts]) => ({ leaderSlot, circuit, attempts, overridden: false, notes: "" })) });
const checker = (patch: Partial<ClearCheckInput>) =>
  clearChecker({ challenge, plan: emptyBattlePlan(), reports: [], templates: [team()], typeCatalog: [], catalog, ...patch });
/** 3 tickets: 10M center, 5M per side. */
const estimated = team({ estimates: linearEstimates({ center: 10e6 / 3, side: 5e6 / 3 }) });

test("recorded damage is preferred to the manual estimate and sets the verdict", () => {
  const past = attempt();
  // Misty C1: the team really did 6M center and 3M per side.
  const reports = [report(past, 2, 1, { hp: { center: 4e6, left: 2e6, right: 2e6 } })];
  const plan = planOf([2, 1, [past]], [1, 1, [attempt()]], [1, 2, [attempt(), attempt(), attempt(), attempt()]]);
  const check = checker({ plan, reports, templates: [estimated] });
  const c1 = check.battle(1, 1);
  assert.equal(c1.status, "short");
  assert.equal(c1.runs[0]!.damage!.source, "measured");
  assert.deepEqual([c1.limiting, c1.units.center.gap, c1.units.left.gap], ["center", 4e6, 2e6]);
  assert.equal(clearLabel(c1), "Likely short · 60% of center HP · rough");
  assert.equal(check.battle(1, 2).status, "likely"); // 24M against 20M
  // No runs yet: the manual estimate is used, and exactly enough is only tight.
  const manual = checker({ plan: planOf([1, 1, [attempt()]]), templates: [estimated] }).battle(1, 1);
  assert.deepEqual([manual.runs[0]!.damage!.source, manual.status], ["estimate", "tight"]);
});

test("every enemy has to fall: spare center damage doesn't cover a side", () => {
  const t = team({ estimates: linearEstimates({ center: 10e6, side: 1e6 }) });
  const c = checker({ plan: planOf([1, 1, [attempt()]]), templates: [t] }).battle(1, 1);
  assert.deepEqual([c.status, c.limiting, c.units.center.gap, c.units.left.gap], ["short", "left", 0, 2e6]);
  assert.equal(clearLabel(c), "Likely short · 60% of side HP · rough");
});

test("a missing attack figure is unknown, not short; enough known damage still clears", () => {
  const stranger = attempt({ team: ["x", "y"] }), blank = attempt({ team: [] });
  const c = checker({ plan: planOf([1, 2, [attempt(), stranger, blank]]), templates: [estimated] }).battle(1, 2);
  assert.equal(c.status, "unknown");
  assert.deepEqual(c.runs.map((r) => r.note), ["", "no recorded damage or estimate", "no team chosen"]);
  assert.equal(clearLabel(c), "Can't tell · ≥50% of center HP · rough");
  assert.equal(clearLabel(checker({ plan: planOf([1, 2, [stranger]]) }).battle(1, 2)), "Can't tell · no damage figures");
  const enough = checker({ plan: planOf([1, 1, [attempt(), attempt(), stranger]]), templates: [estimated] }).battle(1, 1);
  assert.equal(enough.status, "likely");
});

test("a setup without a figure counts as 0 and doesn't hide a shortfall", () => {
  const c = checker({ plan: planOf([1, 2, [attempt({ purpose: "setup", tickets: 1, team: ["s"] }), attempt()]]), templates: [estimated] }).battle(1, 2);
  assert.equal(c.status, "short");
  assert.ok(c.reasons.some((r) => r.startsWith("1 setup run with no damage figure")));
  // An attack team used as a setup: its attack estimate isn't setup damage.
  const reused = checker({ plan: planOf([1, 1, [attempt({ purpose: "setup" })]]), templates: [estimated] }).battle(1, 1);
  assert.equal(reused.runs[0]!.damage, null);
});

test("simulated damage is mentioned, never counted", () => {
  const calculated = [{ teamId: "t1", challengeId: "ch5", leaderSlot: 1, circuit: 1, tickets: 3 as const, center: 50e6, side: 50e6, simulationId: null, updatedAt: "" }];
  const c = checker({ plan: planOf([1, 1, [attempt()]]), calculated }).battle(1, 1);
  assert.equal(c.status, "unknown");
  assert.deepEqual([c.units.center.expected, c.runs[0]!.calculated], [0, { center: 50e6, side: 50e6 }]);
});

test("damage that is only a minimum can prove a clear but not a shortfall", () => {
  const past = attempt();
  const plan = planOf([2, 1, [past]], [1, 1, [attempt(), attempt()]], [1, 2, [attempt()]]);
  const check = checker({ plan, reports: [report(past, 2, 1, { cleared: true })] });
  assert.equal(check.battle(2, 1).status, "cleared");
  assert.equal(check.battle(1, 1).status, "likely");
  assert.equal(check.battle(1, 2).status, "unknown");
});

test("only the HP left after reports counts, and only runs still to come", () => {
  const first = attempt(), second = attempt({ tickets: 3 });
  const plan = planOf([1, 2, [first, second]]);
  const after = (hp: BattleReport["hp"], patch: Partial<BattleReport> = {}) =>
    checker({ plan, reports: [report(first, 1, 2, { hp, ...patch })], templates: [estimated] }).battle(1, 2);
  const c = after({ center: 12e6, left: 0, right: 4e6 });
  // The run did 8M center and 6M to the surviving side; the dead side needs nothing.
  assert.deepEqual([c.runs.length, c.status, c.units.center.gap, c.units.left.gap, c.units.right.gap], [1, "short", 4e6, 0, 0]);
  // HP not recorded: full HP is only an upper bound, so a gap proves nothing.
  const blind = after({ center: null, left: null, right: null });
  assert.deepEqual([blind.status, blind.units.center.stale, blind.units.center.hp], ["unknown", true, 20e6]);
  // A run in progress without HP is still to come; with HP it may do more.
  assert.equal(after({ center: null, left: null, right: null }, { status: "in_progress" }).runs.length, 2);
  assert.equal(after({ center: 15e6, left: 8e6, right: 8e6 }, { status: "in_progress" }).status, "unknown");
  // A voided report reopens the attempt.
  assert.equal(after({ center: 1, left: 1, right: 1 }, { status: "void" }).runs.length, 2);
});

test("no runs left and not cleared is short; nothing planned says nothing", () => {
  const a = attempt();
  const c = checker({ plan: planOf([1, 1, [a]]), reports: [report(a, 1, 1, { hp: { center: 4e6, left: 0, right: 0 } })] }).battle(1, 1);
  assert.equal(c.status, "short");
  assert.equal(clearLabel(c), "Likely short · 4.0M center HP left");
  const none = checker({}).battle(1, 1);
  assert.deepEqual([none.status, clearLabel(none)], ["none", ""]);
});

test("missing enemy stats are unknown, never a clear", () => {
  const c = checker({ plan: planOf([1, 4, [attempt()]]), templates: [estimated] }).battle(1, 4);
  assert.equal(c.status, "unknown");
  assert.equal(clearLabel(c), "Can't tell · HP unknown");
});

test("a team the battle's rule blocks counts as 0", () => {
  const c = checker({ plan: planOf([1, 3, [attempt()]]), templates: [estimated] }).battle(1, 3);
  assert.equal(c.status, "short");
  assert.match(c.runs[0]!.note, /no special damage dealer/);
});

test("runs from an earlier challenge are used and named", () => {
  const past = attempt();
  const cells = summarizeChallenge(challenge, emptyBattlePlan(), [report(past, 1, 2, { hp: { center: 8e6, left: 4e6, right: 4e6 } })]);
  const c = checker({ plan: planOf([1, 1, [attempt()]]), earlier: [{ challengeId: "old", name: "Pasio Gym Battle No. 4", cells }] }).battle(1, 1);
  assert.equal(c.status, "likely");
  assert.ok(c.reasons.includes("Uses runs recorded in No. 4."));
});

test("an answer is rough until the team has enough recorded runs", () => {
  const verdict = (runs: number) => {
    const past = Array.from({ length: runs }, () => attempt());
    // Each run did 4M center and 2M per side, on its own battle.
    const reports = past.map((a, i) => report(a, i + 1, 2, { hp: { center: 16e6, left: 8e6, right: 8e6 } }));
    const plan = planOf([1, 1, [attempt()]], ...past.map((a, i): [number, number, BattleAttempt[]] => [i + 1, 2, [a]]));
    return checker({ plan, reports }).battle(1, 1);
  };
  assert.deepEqual([verdict(2).status, verdict(2).rough], ["short", true]);
  assert.ok(verdict(2).reasons.some((r) => r.startsWith("Rough: 1 run")));
  assert.deepEqual([verdict(3).status, verdict(3).rough], ["short", false]);
});

test("hypothetical attempts can be checked against any HP, without being in the plan", () => {
  const check = checker({ templates: [estimated] });
  const run = { purpose: "attack" as const, tickets: 3, team: ["phys", "sup"] };
  assert.equal(check.project(1, 2, [run]).status, "short");
  assert.equal(check.project(1, 2, [run, run, run]).status, "likely");
  assert.equal(check.project(1, 2, [run], { center: 5e6, left: 0, right: 1e6 }).status, "likely");
  assert.equal(check.project(1, 2, [run, { ...run, team: ["x"] }]).status, "unknown");
});
