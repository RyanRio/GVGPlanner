import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import {
  buildLabel, cheerPairIds, damageProfile, damageValueText, damageValueTitle, fieldTeam, isOffType, linearEstimates, reportMatchesTeam,
  ruleTags, teamDamage, teamFitsBattle, teamsForLeader, type TeamTemplate,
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

test("only attack teams without a type are off-type; setup and cheer teams for every type aren't", () => {
  assert.ok(isOffType(team({ types: [] })));
  assert.ok(!isOffType(team({ types: ["Fighting"] })));
  assert.ok(!isOffType(team({ types: [], purpose: "setup" })) && !isOffType(team({ types: [], purpose: "cheer" })));
});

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

test("measured center/side damage overrides estimates, as reported", () => {
  const t = team({ estimates: linearEstimates({ center: 1e6, side: 0.5e6 }) });
  assert.ok(reportMatchesTeam(t, ["sup", "phys"]));
  const reports = [report({ circuit: 4, tickets: 3, hp: { center: 2_000_000, left: 2_000_000, right: 3_000_000 } })];
  const cells = summarizeChallenge(challenge, emptyBattlePlan(), reports);
  const d = teamDamage(t, cells);
  // C4: 8M center, 4M sides → dealt 6M center, (2M + 1M)/2 sides.
  assert.equal(d[3]!.source, "measured");
  assert.deepEqual([d[3]!.center, d[3]!.side], [6_000_000, 1_500_000]);
  assert.equal(d[1]!.source, "estimate");
});

test("a kill caps only that enemy: survivors of the same run count exactly; kills alone give a floor", () => {
  const t = team({ estimates: {} });
  const reports = [
    report({ leaderSlot: 1, circuit: 4, tickets: 3, hp: { center: 2_000_000, left: 0, right: 3_000_000 } }), // left side died
    report({ leaderSlot: 2, circuit: 4, tickets: 3, hp: { center: 4_000_000, left: 2_000_000, right: 2_000_000 } }),
  ];
  const d = teamDamage(t, summarizeChallenge(challenge, emptyBattlePlan(), reports));
  assert.equal(d[3]!.samples, 2);
  // Center: (6M + 4M) / 2, both exact. Sides: the right side of run 1 (1M) and both of run 2 (2M each); the killed left is out.
  assert.deepEqual([d[3]!.center, d[3]!.side], [5_000_000, 5_000_000 / 3]);
  assert.equal(d[3]!.atLeast, undefined);
  // Only a clear: everything died, so the values are floors.
  const floor = teamDamage(t, summarizeChallenge(challenge, emptyBattlePlan(), [report({ leaderSlot: 3, circuit: 4, tickets: 3, cleared: true })]));
  assert.deepEqual([floor[3]!.center, floor[3]!.side, floor[3]!.atLeast], [8_000_000, 4_000_000, { center: true, side: true }]);
  assert.equal(damageValueText(floor[3]!, (n) => `${n / 1e6}M`), "≥8M center · ≥4M sides");
});

test("tentative runs (unplanned, or score vs HP mismatch) stay out of team damage", () => {
  const t = team({ estimates: {} });
  const planned = report({ leaderSlot: 1, circuit: 4, tickets: 3, hp: { center: 4_000_000, left: 2_000_000, right: 2_000_000 } });
  const stray = report({ leaderSlot: 2, circuit: 4, tickets: 3, hp: { center: 1_000_000, left: 1_000_000, right: 1_000_000 } });
  const cell = (r: BattleReport) => ({ leaderSlot: r.leaderSlot, circuit: r.circuit, overridden: false, notes: "",
    attempts: [{ id: r.attemptId, memberId: r.memberId, purpose: r.purpose, tickets: r.tickets, day: 1, team: r.team, notes: "" }] });
  const plan = { ...emptyBattlePlan(), cells: [cell(planned)] };
  const d = teamDamage(t, summarizeChallenge(challenge, plan, [planned, stray]));
  assert.deepEqual([d[3]!.samples, d[3]!.center], [1, 4_000_000]);
  // The planned run's screenshot score says it dealt 16M (the whole C4), not the 8M HP drop: tentative too.
  const scores = new Map([[planned.id, { score: 160_000, baseScore: 160_000 }]]);
  const cells = summarizeChallenge(challenge, plan, [planned], scores);
  assert.equal(cells[0]!.entries[0]!.tentative?.reason, "mismatch");
  assert.equal(teamDamage(t, cells)[3], undefined);
  // Someone marked it as possibly wrong.
  const marked = summarizeChallenge(challenge, plan, [{ ...planned, uncertain: true }]);
  assert.equal(marked[0]!.entries[0]!.tentative?.reason, "uncertain");
  assert.equal(teamDamage(t, marked)[3], undefined);
  assert.equal(marked[0]!.entries[0]!.hpAfter.center, 4_000_000);
});

test("no qualifying run in this challenge: the most recent earlier challenge's runs, labelled, until one exists", () => {
  const t = team({ estimates: linearEstimates({ center: 1e6, side: 0.5e6 }) });
  // No. 5 had other HP: C4 = 20M center, 10M sides. The team did 5M center, 2M per side there.
  const no5 = { roundStats: [{ roundNumber: 4, points: 1, middleHp: 20_000_000, sideHp: 10_000_000 }] };
  const earlier = [{ challengeId: "c5", name: "Pasio Gym Battle No. 5",
    cells: summarizeChallenge(no5, emptyBattlePlan(), [report({ leaderSlot: 6, circuit: 4, tickets: 3, hp: { center: 15_000_000, left: 8_000_000, right: 8_000_000 } })]) }];
  const before = teamDamage(t, [], earlier);
  assert.deepEqual([before[3]!.source, before[3]!.from, before[3]!.center, before[3]!.side], ["measured", "No. 5", 5_000_000, 2_000_000]);
  assert.match(damageValueTitle(before[3]), /from No\. 5/);
  assert.equal(before[1]!.source, "estimate");
  const now = teamDamage(t, summarizeChallenge(challenge, emptyBattlePlan(), [report({ circuit: 4, tickets: 3, hp: { center: 4_000_000, left: 2_000_000, right: 2_000_000 } })]), earlier);
  assert.deepEqual([now[3]!.from, now[3]!.center], [undefined, 4_000_000]);
});

test("missing ticket counts scale by ratios fitted from teams with runs at both counts (≥3 teams), else linearly", () => {
  const teams = [["a", "b"], ["c", "d"], ["e", "f"]];
  // Each fitting team does 7× more with 3 tickets than with 1 (1M then 7M total; linear would be 3×), on separate leaders at C4.
  const fitting = teams.flatMap((team, i) => [
    report({ leaderSlot: i + 1, circuit: 4, tickets: 1, team, hp: { center: 7_500_000, left: 3_750_000, right: 3_750_000 } }),
    report({ leaderSlot: i + 1, circuit: 4, tickets: 3, team, hp: { center: 4_000_000, left: 2_000_000, right: 2_000_000 } }),
  ]);
  const own = report({ leaderSlot: 8, circuit: 4, tickets: 3, hp: { center: 4_000_000, left: 2_000_000, right: 2_000_000 } });
  const t = team({ estimates: {} });
  const fitted = teamDamage(t, summarizeChallenge(challenge, emptyBattlePlan(), [...fitting, own]));
  assert.equal(fitted[1]!.scaling, "fitted");
  assert.ok(Math.abs(fitted[1]!.center - 4_000_000 / 7) < 1e-6);
  const linear = teamDamage(t, summarizeChallenge(challenge, emptyBattlePlan(), [own]));
  assert.equal(linear[1]!.scaling, "linear");
  assert.equal(linear[1]!.center, 4_000_000 / 3);
});

const roster = [member("ryan", [pair("phys"), pair("sup"), pair("spec")]), member("pab", [pair("phys"), pair("sup")]), member("rei", [pair("off")])];

test("teams list the weakness types they're for; empty = every leader", () => {
  const fighting = team({ name: "fighting" });
  const both = team({ name: "both", types: ["Fighting", "Electric"], purpose: "setup" });
  const all = team({ name: "all", types: [], purpose: "cheer" });
  const water = team({ name: "water", types: ["Water"] });
  const names = (slot: number) => teamsForLeader([fighting, both, all, water], challenge, slot).map((t) => t.name);
  assert.deepEqual(names(1), ["fighting", "both", "all"]);
  assert.deepEqual(names(2), ["both", "all"]);
  // An attack team for every type is off-type: not on super-effective-only circuits.
  const offAttack = team({ types: [], slots: [{ pairId: "phys", alternates: [] }] });
  const profile = damageProfile(offAttack, typeCatalog, catalog);
  assert.ok(!teamFitsBattle(offAttack, profile, rulesFor(7, 1), "Fighting"));
});

test("cheer pairs: the catalog's Cheer section plus saved cheer teams, alternates included", () => {
  const ids = cheerPairIds(
    [
      { purpose: "cheer", slots: [{ pairId: "c1", alternates: ["c2"] }] },
      { purpose: "attack", slots: [{ pairId: "a1", alternates: [] }] },
    ],
    [{ usefulType: "Cheer", pairId: "c3" }, { usefulType: "Fire", pairId: "f1" }],
  );
  assert.deepEqual([...ids].sort(), ["c1", "c2", "c3"]);
});
