import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattlePlan, type ChallengeStrategy } from "../../src/lib/battle-plan";
import { summarizeChallenge } from "../../src/lib/damage-log";
import { applyRoles, defaultEarlyPlayers, earlyCircuits, forecastQueries, proposeRoles, ROLE_WEIGHT, roleForBattle, type Forecast, type RoleInput } from "../../src/lib/role-allocation";
import { linearEstimates, type TeamTemplate } from "../../src/lib/team-planning";
import type { CatalogPair, GymChallenge, ImportedMember } from "../../src/types";

// C1-C2 have no rules; from C3 on only supereffective attacks count.
const challenge = {
  id: "ch", name: "No. 6", notes: "", modifiers: {},
  leaders: [{ slotNumber: 1, leaderName: "Roark", weaknessType: "Grass" }, { slotNumber: 2, leaderName: "Pryce", weaknessType: "Steel" }],
  datamine: { tiers: [1, 2, 3, 4, 5, 6].map((c) => ({ leaders: [1, 2].map((slot) => ({ slot_number: slot, rules: [{ text: c <= 2 ? "No rules" : "Zero damage when not super effective" }] })) })) },
  roundStats: [],
} as unknown as GymChallenge;
const catalog = new Map("abcdefxyz".split("").map((id) => [id, { pairId: id, label: id, roleLabel: "Strike (Special)" } as CatalogPair]));
const team = (id: string, pairs: string, types: string[], patch: Partial<TeamTemplate> = {}): TeamTemplate => ({
  id, name: id, types, challengeId: null, leaderSlot: null, purpose: "attack", notes: "", estimates: {}, slots: pairs.split("").map((pairId) => ({ pairId, alternates: [] })), ...patch,
});
const templates = [team("Grass", "abc", ["Grass"]), team("Steel", "def", ["Steel"]), team("Off", "xyz", []), team("Setup", "xy", [], { purpose: "setup" })];
/** `pairs`: "abc5" = those pairs at 5/5. */
const member = (id: string, ...pairs: string[]) => ({
  id, displayName: id, pairs: pairs.flatMap((p) => p.slice(0, 3).split("").map((pairId) => ({ pairId, label: pairId, rawValue: `${Number(p.slice(3)) - 1}|0|0|0|1`, syncLevel: 5, isEx: true }))),
}) as unknown as ImportedMember;
const plan = (strategy: Partial<ChallengeStrategy> = {}): BattlePlan => ({ ...emptyBattlePlan(), circuitCount: 6, strategy: { allocations: [], dayOneMemberIds: [], notes: "", ...strategy } });
const input = (members: ImportedMember[], patch: Partial<RoleInput> = {}): RoleInput =>
  ({ challenge, plan: plan(), members, templates, typeCatalog: [], catalog, cells: summarizeChallenge(challenge, plan(), []), ...patch });
/** A stand-in engine: damage follows the sum of the move levels. */
const engine = (i: RoleInput, factor: (type: string) => number = () => 1) =>
  new Map(forecastQueries(i).map((q): [string, Forecast] => [q.key, { attackers: [q.pairIds[0]!], sync: 0, move: 0, damage: q.levels.reduce((s, l) => s + l, 0) * factor(q.weaknessType) }]));
const propose = (i: RoleInput, earlyPlayers = 1, keepExisting = false) => proposeRoles(i, engine(i), { earlyPlayers, keepExisting });

test("early circuits end where the rules begin, and the usual early group can do them in a day", () => {
  assert.equal(earlyCircuits(challenge, 6), 2);
  assert.equal(defaultEarlyPlayers(challenge, plan(), 10), 1); // 2 leaders x 2 circuits, 4 attacks a day
  assert.equal(defaultEarlyPlayers(challenge, plan({ attacksPerDay: 1 }), 10), 4);
  assert.equal(defaultEarlyPlayers(challenge, plan({ attacksPerDay: 1 }), 3), 1); // a clearer per leader is left
});

test("a draft's supereffective-only rule at C7 instead of C4 changes nobody's role", () => {
  const draft = (from: number) => ({ ...challenge, notes: "[Preparation draft] x", datamine: undefined,
    modifiers: { modifier1: `Rules pending datamine; zero damage when not super effective from circuit ${from}`, modifier2: "", modifier3: "" } }) as unknown as GymChallenge;
  const members = [member("ann", "abc5"), member("bob", "abc4", "def3"), member("cat", "def5"), member("dan", "abc3", "xyz5")];
  const roles = (from: number) => {
    const p = propose(input(members, { challenge: draft(from), plan: { ...plan(), circuitCount: 15 } }));
    return { early: p.earlyThrough, clearers: p.clearers.map((c) => [c.memberId, c.leaderSlot, c.tickets]), setups: p.setups.map((x) => [x.memberId, x.leaderSlot, x.tickets]), first: p.early.map((e) => e.memberId) };
  };
  assert.equal(earlyCircuits(draft(7), 15), 3);
  assert.deepEqual(roles(7), roles(4));
});

test("clearers need a team of the leader's type; off-type teams only open the event", () => {
  const i = input([member("ann", "abc5"), member("bob", "def5"), member("cat", "xyz5")]);
  assert.deepEqual([...new Set(forecastQueries(i).map((q) => q.weaknessType))], ["Grass", "Steel"]);
  const p = propose(i);
  assert.deepEqual(p.clearers.map((c) => [c.memberId, c.leaderSlot, c.figure.team.name]), [["ann", 1, "Grass"], ["bob", 2, "Steel"]]);
  assert.deepEqual(p.early.map((e) => [e.memberId, e.team?.name]), [["cat", "Off"]]);
  assert.equal(p.figures.get("cat")!.size, 0);
});

test("the higher move levels clear, the lower ones open the event", () => {
  const p = propose(input([member("ann", "abc3"), member("bob", "abc5"), member("cat", "def5")]));
  assert.deepEqual(p.clearers.map((c) => c.memberId), ["bob", "cat"]);
  assert.deepEqual(p.early.map((e) => e.memberId), ["ann"]);
  assert.equal(p.figures.get("ann")!.get(1)!.share, 3 / 5);
});

test("clearers are spread so that no leader is left behind", () => {
  // Everyone is best at Grass; only the two who can also field Steel are able to cover it.
  const p = propose(input([member("ann", "abc5"), member("bob", "abc5", "def3"), member("cat", "abc5", "def3")]), 0);
  assert.deepEqual(p.clearers.map((c) => [c.leaderSlot, c.memberId]), [[1, "ann"], [2, "bob"], [2, "cat"]]);
});

test("recorded damage follows the member's levels and weighs in against the engine", () => {
  const estimated = [{ ...templates[0]!, estimates: linearEstimates({ center: 10e6, side: 0 }) }, ...templates.slice(1)];
  const i = input([member("ann", "abc5"), member("bob", "abc4"), member("cat", "abc3")], { templates: estimated });
  const own = (id: string) => propose(i).figures.get(id)!.get(1)!.damage;
  assert.ok(Math.abs(own("bob") - 30e6) < 1); // the middle member has the estimate itself
  assert.ok(Math.abs(own("ann") / own("cat") - 5 / 3) < 1e-9);
});

test("setups go to the free members, with the tickets the early circuits leave", () => {
  const p = propose(input([member("ann", "abc5"), member("bob", "def5"), member("cat", "xyz5")]));
  // 4 early battles x 3 tickets; 4 late circuits per leader.
  assert.equal(p.early[0]!.tickets, 12);
  assert.deepEqual(p.setups.map((s) => [s.memberId, s.leaderSlot, s.tickets]), [["cat", 1, 4], ["cat", 2, 4]]);
  const without = propose(input([member("ann", "abc5", "xyz5"), member("bob", "def5"), member("cat")]));
  assert.deepEqual(without.gaps, [{ leaderSlot: 1, role: "setup", able: ["ann"] }, { leaderSlot: 2, role: "setup", able: ["ann"] }]);
});

test("members without a day are left out, and kept roles stay and are planned around", () => {
  const members = [member("ann", "abc5"), member("bob", "abc5", "def5"), member("cat", "def5"), member("dan", "xyz5")];
  assert.deepEqual(propose(input(members, { availableDays: new Map([["cat", []]]) })).away, ["cat"]);
  const strategy = plan({ allocations: [{ id: "k", leaderSlot: 1, memberId: "ann", role: "attack", ticketBudget: 30, conditional: false, pairIds: [], notes: "mine" }] }).strategy!;
  const p = propose(input(members, { plan: plan(strategy) }), 1, true);
  assert.deepEqual(p.kept, ["ann"]);
  assert.ok(p.clearers.every((c) => c.leaderSlot === 2));
  const next = applyRoles(strategy, p);
  assert.equal(next.allocations[0]!.notes, "mine");
  assert.equal(applyRoles(strategy, propose(input(members, { plan: plan(strategy) }))).allocations.some((a) => a.id === "k"), false);
  // What save_battle_plan checks.
  assert.ok(next.allocations.every((a) => ["attack", "setup", "finisher", "helper"].includes(a.role) && a.ticketBudget! <= 30 && a.pairIds.length <= 12));
});

test("without the engine, move levels decide", () => {
  const i = input([member("ann", "abc1"), member("bob", "abc5"), member("cat", "def5")]);
  const p = proposeRoles(i, new Map(), { earlyPlayers: 1, keepExisting: false });
  assert.ok(p.withoutEngine > 0);
  assert.deepEqual(p.clearers.map((c) => c.memberId), ["bob", "cat"]);
});

test("a role moves a member up where it fits and down elsewhere", () => {
  const strategy = applyRoles(plan().strategy!, propose(input([member("ann", "abc5"), member("bob", "def5"), member("cat", "xyz5")])));
  const factor = (id: string, slot: number, circuit: number) => roleForBattle(strategy, id, slot, circuit, 2)?.factor ?? null;
  assert.deepEqual([factor("ann", 1, 4), factor("ann", 2, 4), factor("ann", 1, 1)], [ROLE_WEIGHT, 1 / ROLE_WEIGHT, 1 / ROLE_WEIGHT]);
  assert.deepEqual([factor("cat", 1, 1), factor("cat", 1, 4), factor("nobody", 1, 1)], [ROLE_WEIGHT, 1 / ROLE_WEIGHT, null]);
});
