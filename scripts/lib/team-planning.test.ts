import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import {
  applyCascade, buildLabel, damageProfile, fieldTeam, linearEstimates, reportMatchesTeam, ruleDamageMultiplier,
  ruleTags, runCascade, teamDamage, teamFitsBattle, teamsForLeader, type TeamTemplate,
} from "../../src/lib/team-planning";
import { summarizeChallenge } from "../../src/lib/damage-log";
import type { TypePairEntry } from "../../src/lib/type-pair-catalog";
import type { CatalogPair, GymChallenge, ImportedMember } from "../../src/types";

// No. 5-shaped rules: C1–3 none, C4–6 rotate, C7+ add super-effective-only with the +50% boost.
const rulesFor = (circuit: number, slot: number) => {
  if (circuit <= 3) return "No rules";
  const base = ["Zero special damage", "Zero damage when unaffected", "Ally move gauge max -2"][(circuit - 4 + slot - 1) % 3];
  return circuit >= 7 ? `${base}; Normal or supereffective only; ally supereffective power ↑5` : base;
};
const challenge = {
  id: "ch5", name: "No. 5", notes: "", modifiers: {},
  leaders: [
    { slotNumber: 1, leaderName: "Brock", weaknessType: "Fighting", importantPairs: [], rebuffPairs: [] },
    { slotNumber: 2, leaderName: "Misty", weaknessType: "Electric", importantPairs: [], rebuffPairs: [] },
  ],
  datamine: { tiers: Array.from({ length: 15 }, (_, i) => ({ leaders: [1, 2].map((slot) => ({ slot_number: slot, rules: [{ text: rulesFor(i + 1, slot) }] })) })) },
  roundStats: Array.from({ length: 15 }, (_, i) => ({ roundNumber: i + 1, points: 10_000 * (i + 1), middleHp: 2_000_000 * (i + 1), sideHp: 1_000_000 * (i + 1) })),
} as unknown as GymChallenge;

const cat = (pairId: string, roleLabel: string) => [pairId, { pairId, label: pairId, roleLabel } as CatalogPair] as const;
const catalog = new Map<string, CatalogPair>([cat("phys", "Strike (Physical)"), cat("spec", "Strike (Special)"), cat("sup", "Support"), cat("sprinter", "Sprint"), cat("off", "Strike (Physical)")]);
const typeCatalog: TypePairEntry[] = [{ usefulType: "Fighting", pairId: "sprinter", damageCategory: "physical", notes: "" }];
const pair = (pairId: string, level = 5, ex = true, exRole = true) => ({
  pairId, label: pairId, syncLevel: Math.min(5, level), isEx: ex, rawValue: `${level - 1}|${ex ? 1 : 0}|0|000|${exRole ? 1 : 0}|0`,
  roleCategory: "", roleLabel: "", exRoleCategory: "", exRoleLabel: "", type: "", premiumCategory: "general",
});
const member = (id: string, pairs: ReturnType<typeof pair>[]): ImportedMember =>
  ({ id, displayName: id, pairs, unmatchedKeys: [], premiumCounts: {} }) as unknown as ImportedMember;
const team = (patch: Partial<TeamTemplate>): TeamTemplate => ({
  id: crypto.randomUUID(), name: "T", types: ["Fighting"], challengeId: null, leaderSlot: null, purpose: "attack",
  slots: [{ pairId: "phys", alternates: [] }, { pairId: "sup", alternates: [] }], estimates: {}, notes: "", ...patch,
});
const run = (templates: TeamTemplate[], members: ImportedMember[], extra: Partial<Parameters<typeof runCascade>[0]["options"]> = {}, reports: BattleReport[] = [], plan = emptyBattlePlan()) =>
  runCascade({ challenge, plan, reports, members, templates, typeCatalog, catalog, options: { startDay: 1, maxCircuit: 15, ...extra } });

test("fit is derived from the pairs: damage kind, and super-effective-only needs the leader's weakness type", () => {
  const physical = team({});
  const sprintTeam = team({ slots: [{ pairId: "sprinter", alternates: [] }] });
  const offType = team({ types: [], slots: [{ pairId: "off", alternates: [] }] });
  const p = damageProfile(physical, typeCatalog, catalog);
  assert.deepEqual(p, { physical: true, special: false });
  // The Type Pair Catalog knows a Sprint pair attacks physically for Fighting.
  assert.deepEqual(damageProfile(sprintTeam, typeCatalog, catalog), { physical: true, special: false });
  assert.ok(teamFitsBattle(physical, p, "No rules", "Fighting"));
  assert.ok(teamFitsBattle(physical, p, "Zero special damage", "Fighting"));
  assert.ok(!teamFitsBattle(physical, p, "Zero physical damage", "Fighting"));
  assert.ok(teamFitsBattle(physical, p, "Zero damage when unaffected", "Fighting"));
  assert.ok(teamFitsBattle(physical, p, "Ally move gauge max -2", "Fighting"));
  const op = damageProfile(offType, typeCatalog, catalog);
  assert.ok(teamFitsBattle(offType, op, "Zero special damage", "Fighting"), "off-type teams work before C7");
  assert.ok(!teamFitsBattle(offType, op, rulesFor(7, 1), "Fighting"), "but not on super-effective-only circuits");
  assert.deepEqual(ruleTags(rulesFor(7, 1)), ["physical_only", "supereffective_only"]);
  // Unclassified attackers are not blocked (flagged in the UI instead).
  const unknown = team({ slots: [{ pairId: "sup", alternates: [] }] });
  const up = damageProfile(unknown, typeCatalog, catalog);
  assert.equal(up.unknown, true);
  assert.ok(teamFitsBattle(unknown, up, "Zero special damage", "Fighting"));
  assert.ok(!teamFitsBattle({ ...unknown, types: [] }, up, rulesFor(7, 1), "Fighting"));
  assert.equal(ruleDamageMultiplier(physical, rulesFor(7, 1), "Fighting"), 1.5);
  assert.equal(ruleDamageMultiplier(offType, rulesFor(7, 1), "Fighting"), 1);
});

test("fielding is ownership (with alternates); builds are shown, not required", () => {
  const t = team({ slots: [{ pairId: "phys", alternates: [] }, { pairId: "sup", alternates: ["sup2"] }, { pairId: "x", alternates: [] }] });
  assert.equal(fieldTeam(t, member("a", [pair("phys", 1, false, false), pair("sup2"), pair("x")])).status, "full");
  assert.equal(fieldTeam(t, member("b", [pair("phys"), pair("sup")])).status, "partial");
  assert.equal(fieldTeam(t, member("c", [pair("phys")])).status, "none");
  assert.deepEqual(fieldTeam(t, member("a", [pair("phys", 10), pair("sup2", 3, true, false), pair("x", 1, false, false)])).slots.map((s) => s.build), ["10EXR", "3EX", "1"]);
  assert.equal(buildLabel(pair("phys", 5, true, true)), "5EXR");
});

let n = 0;
const report = (patch: Partial<BattleReport>): BattleReport => ({
  id: `r${++n}`, revision: 1, attemptId: `a${n}`, leaderSlot: 1, circuit: 1, memberId: "ryan", purpose: "attack", tickets: 3,
  day: 1, team: ["phys", "sup"], status: "completed", cleared: false, hp: { center: null, left: null, right: null }, notes: "",
  updatedAt: `2026-12-03T00:${String(n).padStart(2, "0")}:00Z`, ...patch,
});

test("measured center/side damage overrides estimates; boosted runs normalise to a baseline", () => {
  const t = team({ estimates: linearEstimates({ center: 1e6, side: 0.5e6 }) });
  assert.ok(reportMatchesTeam(t, ["sup", "phys"]));
  const reports = [report({ circuit: 4, tickets: 3, hp: { center: 2_000_000, left: 2_000_000, right: 3_000_000 } })];
  const cells = summarizeChallenge(challenge, emptyBattlePlan(), reports);
  const d = teamDamage(t, cells);
  // C4: 8M center, 4M sides → dealt 6M center, (2M + 1M)/2 sides.
  assert.equal(d[3]!.source, "measured");
  assert.deepEqual([d[3]!.center, d[3]!.side], [6_000_000, 1_500_000]);
  assert.equal(d[1]!.source, "estimate");
  assert.equal(teamDamage(t, cells, () => 1.5)[3]!.center, 4_000_000);
});

const roster = [member("ryan", [pair("phys"), pair("sup"), pair("spec")]), member("pab", [pair("phys"), pair("sup")]), member("rei", [pair("off")])];

test("cascade tracks center and sides separately; a circuit clears only when all three are down", () => {
  // Single-target heavy team: lots of center damage, little on the sides.
  const st = team({ name: "single target", estimates: { 3: { center: 20e6, side: 0.4e6 } } });
  const result = run([st], roster, { leaderSlots: [1], maxCircuit: 3 });
  // C1 sides have 1M each: three 3-ticket runs (0.4M + 0.4M + 0.4M) are needed even though the center dies at once.
  assert.equal(result.attempts.filter((a) => a.circuit === 1).length, 3);
  assert.equal(result.clears[0].circuit, 1);
  for (const a of result.attempts) assert.ok(a.tickets >= 1 && a.tickets <= 3);
});

test("cascade clears in order, respects 30 tickets and daily releases, and earns points on clear", () => {
  const aoe = team({ name: "aoe", estimates: { 3: { center: 6e6, side: 3e6 } } });
  const result = run([aoe], roster);
  const brock = result.attempts.filter((a) => a.leaderSlot === 1);
  assert.equal(brock[0].circuit, 1);
  for (const a of brock) assert.ok(a.circuit === 1 || result.clears.some((c) => c.leaderSlot === 1 && c.circuit === a.circuit - 1));
  assert.equal(result.points, result.clears.reduce((s, c) => s + c.points, 0));
  for (const p of result.players) assert.ok(p.planned + p.spentBefore <= 30);
  for (const id of ["ryan", "pab"])
    for (let d = 1; d <= 7; d++) assert.ok(result.attempts.filter((a) => a.memberId === id && a.day <= d).reduce((s, a) => s + a.tickets, 0) <= 12 + 3 * (d - 1));
  assert.ok(result.issues.some((i) => /Misty C1: no teams/.test(i)));
});

test("off-type teams carry a leader until the super-effective-only circuits", () => {
  const off = team({ types: [], name: "off", slots: [{ pairId: "off", alternates: [] }], estimates: { 3: { center: 100e6, side: 50e6 } } });
  const result = run([off], roster, { leaderSlots: [2] });
  const misty = result.leaders[0];
  assert.equal(misty.circuit, 7);
  assert.match(misty.stall, /No team fits/);
});

test("cascade resumes from reported per-unit HP", () => {
  const aoe = team({ estimates: { 1: { center: 1e6, side: 0.5e6 } } });
  const reports = [report({ circuit: 1, cleared: true }), report({ circuit: 2, memberId: "pab", hp: { center: 500_000, left: 0, right: 200_000 } })];
  const result = run([aoe], roster, { leaderSlots: [1], startDay: 2 }, reports);
  assert.equal(result.attempts[0].circuit, 2);
  assert.equal(result.attempts[0].tickets, 1);
  assert.equal(result.attempts[0].expectedDamage, 700_000);
  assert.equal(result.players.find((p) => p.memberId === "ryan")!.spentBefore, 3);
});

test("applying keeps reported attempts in place, replaces the rest, and skips manual overrides", () => {
  const plan: BattlePlan = { ...emptyBattlePlan(), cells: [
    { leaderSlot: 1, circuit: 2, overridden: false, notes: "", attempts: [
      { id: "done", memberId: "pab", purpose: "attack", tickets: 3, day: 1, team: [], notes: "" },
      { id: "stale", memberId: "rei", purpose: "attack", tickets: 3, day: 2, team: [], notes: "" },
    ] },
    { leaderSlot: 1, circuit: 3, overridden: true, notes: "hand plan", attempts: [] },
  ] };
  const attempt = (circuit: number) => ({ leaderSlot: 1, circuit, day: 2, memberId: "ryan", teamId: "t", teamName: "Fighting phys", purpose: "attack" as const, tickets: 2, pairIds: ["phys"], expected: { center: 4e6, side: 2e6 }, expectedDamage: 8e6, damageSource: "estimate" as const });
  let id = 0;
  const applied = applyCascade(plan, [report({ attemptId: "done", circuit: 2 })], { attempts: [attempt(2), attempt(3)] }, { newId: () => `g${++id}` });
  const cell = applied.plan.cells.find((c) => c.circuit === 2)!;
  assert.deepEqual(cell.attempts.map((a) => a.id), ["done", "g1"]);
  assert.match(cell.attempts[1].notes, /est 4\.0M center \/ 2\.0M sides \[cascade\]/);
  assert.deepEqual(applied.skippedOverridden, ["1:3"]);
});

test("teams list the weakness types they're for; empty = every leader", () => {
  const fighting = team({ name: "fighting" });
  const both = team({ name: "both", types: ["Fighting", "Electric"], purpose: "setup" });
  const all = team({ name: "all", types: [], purpose: "cheer" });
  const water = team({ name: "water", types: ["Water"] });
  const names = (slot: number) => teamsForLeader([fighting, both, all, water], challenge, slot).map((t) => t.name);
  assert.deepEqual(names(1), ["fighting", "both", "all"]);
  assert.deepEqual(names(2), ["both", "all"]);
  // An attack team for every type is off-type: not on super-effective-only circuits, no SE boost.
  const offAttack = team({ types: [], slots: [{ pairId: "phys", alternates: [] }] });
  const profile = damageProfile(offAttack, typeCatalog, catalog);
  assert.ok(!teamFitsBattle(offAttack, profile, rulesFor(7, 1), "Fighting"));
  assert.equal(ruleDamageMultiplier(offAttack, "ally supereffective power ↑5", "Fighting"), 1);
  assert.equal(ruleDamageMultiplier(team({ types: ["Electric", "Fighting"] }), "ally supereffective power ↑5", "fighting"), 1.5);
});
