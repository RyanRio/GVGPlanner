import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { applyCascade, OFF_TYPE, runCascade, type TeamTemplate } from "../../src/lib/team-planning";
import type { CatalogPair, GymChallenge, ImportedMember } from "../../src/types";
import { consumedLineupAttempts, stepLabel, stepsForCell, type OpeningStep } from "../../shared/opening-lineup.mjs";

// No. 5 shape: 8 leaders; C1–3 no rules, C4–6 rotate, C7 adds super-effective-only.
const names = ["Brock", "Misty", "Lt. Surge", "Erika", "Koga", "Sabrina", "Blaine", "Blue"];
const weak = ["Fighting", "Electric", "Ground", "Fire", "Psychic", "Ghost", "Rock", "Bug"];
const rule = (c: number, slot: number) => {
  if (c <= 3) return "No rules";
  const base = ["Zero special damage", "Zero damage when unaffected", "Ally move gauge max -2"][(c - 4 + slot - 1) % 3];
  return c >= 7 ? `${base}; Normal or supereffective only; ally supereffective power ↑5` : base;
};
const hp = [[500500, 250250], [3465000, 1732500], [5544000, 2772000], [7983360, 3991680], [10866240, 5433120], [14192640, 7096320], [22453200, 11226600]];
const pts = [10000, 35000, 80000, 100000, 125000, 150000, 175000];
const challenge = {
  id: "no5", name: "No. 5", notes: "", modifiers: {},
  leaders: names.map((leaderName, i) => ({ slotNumber: i + 1, leaderName, weaknessType: weak[i], importantPairs: [], rebuffPairs: [] })),
  datamine: { tiers: hp.map((_, i) => ({ leaders: names.map((_, j) => ({ slot_number: j + 1, rules: [{ text: rule(i + 1, j + 1) }] })) })) },
  roundStats: hp.map(([middleHp, sideHp], i) => ({ roundNumber: i + 1, points: pts[i], middleHp, sideHp })),
} as unknown as GymChallenge;

const catalog = new Map<string, CatalogPair>(
  ["elec", "fly", "drag", "fairy", "norm", "big1", "big2"].map((id) => [id, { pairId: id, label: id, roleLabel: id.startsWith("big") ? "Multi" : "Strike (Special)" } as CatalogPair]),
);
const pair = (pairId: string) => ({ pairId, label: pairId, syncLevel: 5, isEx: true, rawValue: "4|1|0|000|1|0", roleCategory: "", roleLabel: "", exRoleCategory: "", exRoleLabel: "", type: "", premiumCategory: "general" });
const member = (id: string, pairs: string[]): ImportedMember => ({ id, displayName: id, pairs: pairs.map(pair), unmatchedKeys: [], premiumCounts: {} }) as unknown as ImportedMember;
const team = (id: string, pairId: string, patch: Partial<TeamTemplate> = {}): TeamTemplate => ({
  id, name: `${id} team`, type: OFF_TYPE, challengeId: null, leaderSlot: null, purpose: "attack",
  slots: [{ pairId, alternates: [] }], estimates: {}, notes: "", ...patch,
});
const templates = [
  team("electric", "elec"), team("flying", "fly"), team("dragon", "drag"), team("fairy", "fairy"), team("normal", "norm"),
  // A strong off-type team other players own: it must not take lineup battles.
  team("bigoff", "big1", { estimates: { 3: { center: 30e6, side: 15e6 } } }),
  ...weak.map((w) => team(`typed-${w}`, "big2", { type: w, estimates: { 3: { center: 30e6, side: 15e6 } } })),
];
const members = [
  member("wally", ["fly"]), // electric team is listed for Wally but not in his roster: trusted
  member("chere", ["fly"]),
  member("melissa", ["drag"]),
  member("sid", ["fairy", "elec"]),
  member("anthamin", ["elec"]),
  member("penguin", ["elec"]),
  member("pab", ["norm"]),
  member("other1", ["big1", "big2"]),
  member("other2", ["big1", "big2"]),
];
const crew = (memberId: string, ...teamIds: string[]) => ({ memberId, teamIds });
const step = (patch: Partial<OpeningStep>): OpeningStep => ({
  id: crypto.randomUUID(), name: "", circuits: [], leaderSlots: [], crew: [], day: 1, ticketsPerClear: null, othersHelp: false, notes: "", ...patch,
});
const opening: OpeningStep[] = [
  step({ name: "C1 first hour", circuits: [1], crew: [crew("wally", "electric"), crew("chere", "flying")], ticketsPerClear: 1 }),
  step({ name: "C2 Melissa", circuits: [2], crew: [crew("melissa", "dragon")], ticketsPerClear: 3 }),
  step({ name: "C2–C3 finish", circuits: [2, 3], crew: [crew("sid", "fairy", "electric"), crew("anthamin", "electric"), crew("penguin", "electric")], ticketsPerClear: 3 }),
  step({ name: "Pab", circuits: [4], leaderSlots: [3], crew: [crew("pab", "normal")], day: null, ticketsPerClear: 3, othersHelp: true }),
  step({ name: "Pab", circuits: [5], leaderSlots: [7], crew: [crew("pab", "normal")], day: null, ticketsPerClear: 3, othersHelp: true }),
  step({ name: "Pab", circuits: [6], leaderSlots: [3, 7], crew: [crew("pab", "normal")], day: null, ticketsPerClear: 3, othersHelp: true }),
];
const planWith = (steps: OpeningStep[]): BattlePlan => ({ ...emptyBattlePlan(), strategy: { allocations: [], dayOneMemberIds: [], notes: "", opening: steps } });
const run = (plan: BattlePlan, reports: BattleReport[] = [], options = {}) =>
  runCascade({ challenge, plan, reports, members, templates, typeCatalog: [], catalog, options: { startDay: 1, maxCircuit: 7, ...options } });

test("C1–C3 are played only by the lineup crews, in order, on day 1", () => {
  const result = run(planWith(opening));
  const early = result.attempts.filter((a) => a.circuit <= 3);
  assert.equal(early.length, 8 + 8 + 8);
  assert.ok(early.every((a) => a.day === 1 && a.lineup));
  const by = (c: number) => early.filter((a) => a.circuit === c).map((a) => a.memberId);
  // C1: Wally and Chere split the eight battles, one ticket each.
  assert.deepEqual([...new Set(by(1))].sort(), ["chere", "wally"]);
  assert.equal(by(1).filter((m) => m === "wally").length, 4);
  assert.ok(early.filter((a) => a.circuit === 1).every((a) => a.tickets === 1));
  // C2: Melissa spends her 12 tickets first (4 clears), Sid/Anthamin/Penguin take the rest and all of C3.
  assert.equal(by(2).filter((m) => m === "melissa").length, 4);
  assert.deepEqual([...new Set(by(3))].sort(), ["anthamin", "penguin", "sid"]);
  assert.ok(!early.some((a) => a.memberId.startsWith("other")));
  // Sid runs his first listed team; the issue list flags Wally's team as not in his roster.
  assert.ok(early.filter((a) => a.memberId === "sid").every((a) => a.teamId === "fairy"));
  assert.ok(result.issues.some((i) => /wally is lined up with "electric team"/.test(i)));
  // Everyone in the crew spent exactly what the lineup needs on day 1.
  const spent = (m: string) => early.filter((a) => a.memberId === m).reduce((s, a) => s + a.tickets, 0);
  assert.equal(spent("melissa"), 12);
  assert.equal(spent("sid") + spent("anthamin") + spent("penguin"), 36);
});

test("Pab plays C4 Surge, C5 Blaine and C6 Surge + Blaine; others take the remaining C4–C6", () => {
  const result = run(planWith(opening));
  const pab = result.attempts.filter((a) => a.memberId === "pab").map((a) => `${a.leaderSlot}:${a.circuit}`);
  assert.deepEqual(pab.sort(), ["3:4", "3:6", "7:5", "7:6"]);
  const mid = result.attempts.filter((a) => a.circuit >= 4 && a.circuit <= 6);
  assert.ok(mid.filter((a) => ["3:4", "7:5", "3:6", "7:6"].includes(`${a.leaderSlot}:${a.circuit}`)).every((a) => a.memberId === "pab"));
  assert.ok(mid.some((a) => a.memberId.startsWith("other")));
});

test("a crew that can't continue holds its battles unless others may help", () => {
  const tired = [step({ name: "C1 solo", circuits: [1], leaderSlots: [1, 2], crew: [crew("chere", "flying")], ticketsPerClear: 1 })];
  const reports = Array.from({ length: 12 }, (_, i) => ({
    id: `r${i}`, revision: 1, attemptId: `a${i}`, leaderSlot: 8, circuit: 1, memberId: "chere", purpose: "attack", tickets: 1, day: 1, team: [],
    status: "completed", cleared: false, hp: { center: null, left: null, right: null }, notes: "",
  })) as BattleReport[];
  const held = run(planWith(tired), reports, { leaderSlots: [1, 2], maxCircuit: 1, startDay: 1 });
  const day1 = held.attempts.filter((a) => a.day === 1);
  assert.equal(day1.length, 0, "Chere has no day-1 tickets left and nobody else may play");
  assert.ok(held.attempts.every((a) => a.memberId === "chere"), "she finishes on day 2");
  const helped = run(planWith([{ ...tired[0], othersHelp: true }]), reports, { leaderSlots: [1, 2], maxCircuit: 1 });
  assert.ok(helped.attempts.some((a) => a.day === 1 && a.memberId.startsWith("other")));
});

test("applied lineup attempts say which step they belong to", () => {
  const result = run(planWith(opening));
  let n = 0;
  const applied = applyCascade(emptyBattlePlan(), [], result, { newId: () => `id${++n}` });
  const c1 = applied.plan.cells.find((c) => c.leaderSlot === 1 && c.circuit === 1)!;
  assert.match(c1.attempts[0].notes, /lineup: C1 first hour/);
});

test("lineup helpers: coverage, labels and group runs using up planned attempts", () => {
  assert.deepEqual(stepsForCell(opening, 3, 6).map((s) => s.circuits), [[6]]);
  assert.deepEqual(stepsForCell(opening, 1, 2).map((s) => s.name), ["C2 Melissa", "C2–C3 finish"]);
  assert.equal(stepLabel(opening[2]), "C2–C3 finish: C2–C3 · all leaders");
  assert.equal(stepLabel(opening[5], (s) => names[s - 1]), "Pab: C6 · Lt. Surge + Blaine");
  const cells = [
    { leaderSlot: 1, circuit: 1, attempts: [{ id: "w1", memberId: "wally" }] },
    { leaderSlot: 2, circuit: 1, attempts: [{ id: "c2", memberId: "chere" }] },
    { leaderSlot: 3, circuit: 1, attempts: [{ id: "w3", memberId: "wally" }] },
  ];
  // Wally ran Misty C1 (planned for Chere): it uses up his first open C1 attempt, not Chere's.
  const used = consumedLineupAttempts(opening, cells, [{ attemptId: "x", memberId: "wally", leaderSlot: 2, circuit: 1, status: "completed" }]);
  assert.deepEqual([...used], ["w1"]);
  // A run on the planned battle itself (own attempt id) uses up nothing extra; void runs never count.
  assert.equal(consumedLineupAttempts(opening, cells, [{ attemptId: "w1", memberId: "wally", leaderSlot: 1, circuit: 1, status: "completed" }]).size, 0);
  assert.equal(consumedLineupAttempts(opening, cells, [{ attemptId: "x", memberId: "wally", leaderSlot: 2, circuit: 1, status: "void" }]).size, 0);
});
