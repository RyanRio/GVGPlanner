import assert from "node:assert/strict";
import test from "node:test";
import { suggestAttacks, suggestedAttempt, type AttackSuggestionInput } from "../../src/lib/attack-suggestions";
import { emptyBattlePlan, replaceCell, getCell, type BattleAttempt, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { clearChecker } from "../../src/lib/clear-check";
import { summarizeChallenge } from "../../src/lib/damage-log";
import { circuitPreference, rosterRanks } from "../../src/lib/roster-strength";
import { linearEstimates, type TeamTemplate } from "../../src/lib/team-planning";
import type { TypePairEntry } from "../../src/lib/type-pair-catalog";
import type { CatalogPair, GymChallenge, ImportedMember } from "../../src/types";

// Center 10M × circuit, sides 5M × circuit. C3 is special only; the other circuits share one rule. C5 has no stats.
const challenge = {
  id: "ch5", name: "No. 5", notes: "", modifiers: {},
  leaders: [{ slotNumber: 1, leaderName: "Brock", weaknessType: "Fighting" }, { slotNumber: 2, leaderName: "Misty", weaknessType: "Electric" }],
  datamine: { tiers: [1, 2, 3, 4, 5].map((c) => ({ leaders: [1, 2].map((slot) => ({ slot_number: slot, rules: [{ text: c === 3 ? "Zero physical damage" : "No rules" }] })) })) },
  roundStats: [1, 2, 3, 4, 5].map((c) => ({ roundNumber: c, points: 1000, middleHp: c === 5 ? 0 : 10e6 * c, sideHp: c === 5 ? 0 : 5e6 * c })),
} as unknown as GymChallenge;
const catalog = new Map(["a", "b", "c", "d"].map((id) => [id, { pairId: id, label: id, roleLabel: id === "a" ? "Strike (Physical)" : "Support" } as CatalogPair]));

const team = (id: string, pairs: string[], perTicket?: [number, number], patch: Partial<TeamTemplate> = {}): TeamTemplate => ({
  id, name: id, types: ["Fighting"], challengeId: null, leaderSlot: null, purpose: "attack", notes: "",
  slots: pairs.map((pairId) => ({ pairId, alternates: [] })),
  estimates: perTicket ? linearEstimates({ center: perTicket[0], side: perTicket[1] }) : {}, ...patch,
});
const member = (id: string, pairs: string[], level = 4) => ({
  id, displayName: id, pairs: pairs.map((pairId) => ({ pairId, label: pairId, rawValue: `${level}|0|0|0|1`, syncLevel: 5, isEx: true })),
}) as unknown as ImportedMember;
let n = 0;
const attempt = (patch: Partial<BattleAttempt> = {}): BattleAttempt =>
  ({ id: `a${++n}`, memberId: "ann", purpose: "attack", tickets: 3, day: null, team: ["a", "b"], notes: "", ...patch });
const report = (a: BattleAttempt, slot: number, circuit: number, patch: Partial<BattleReport> = {}): BattleReport => ({
  id: `r${++n}`, revision: 1, attemptId: a.id, leaderSlot: slot, circuit, memberId: a.memberId, purpose: a.purpose, tickets: a.tickets,
  day: 1, team: a.team, status: "completed", cleared: false, hp: { center: null, left: null, right: null }, notes: "",
  updatedAt: `2026-12-03T00:${String(n).padStart(2, "0")}:00Z`, ...patch,
});
const planOf = (...cells: [number, number, BattleAttempt[]][]): BattlePlan =>
  ({ ...emptyBattlePlan(), circuitCount: 5, cells: cells.map(([leaderSlot, circuit, attempts]) => ({ leaderSlot, circuit, attempts, overridden: false, notes: "" })) });
/** Tickets a member has already planned on the other leader. */
const spend = (memberId: string, tickets: number) =>
  Array.from({ length: Math.ceil(tickets / 3) }, (_, i) => attempt({ memberId, team: [], tickets: Math.min(3, tickets - i * 3) }));
function suggest(patch: Partial<AttackSuggestionInput>, slot = 1, circuit = 1) {
  const base = { challenge, plan: planOf(), reports: [], members: [member("ann", ["a", "b"])], templates: [team("T", ["a", "b"], [4e6, 2e6])], typeCatalog: [], catalog, ...patch };
  const checker = clearChecker(base);
  return suggestAttacks({ ...base, checker, cells: summarizeChallenge(challenge, base.plan, base.reports) }, slot, circuit);
}

test("picks the fewest tickets that finish, and the attempt keeps the team", () => {
  const { state, members } = suggest({});
  const { best } = members[0]!;
  assert.equal(state, "open");
  // C1 needs 10M / 5M: 3 tickets do 12M / 6M (120%), 2 tickets only 8M.
  assert.deepEqual([best.tickets, best.group, best.tight, best.unplanned, best.builds], [3, "finishes", false, 30, ["5EXR", "5EXR"]]);
  const a = suggestedAttempt(best, best.team.name);
  assert.deepEqual([a.memberId, a.purpose, a.tickets, a.team, a.notes, a.day], ["ann", "attack", 3, ["a", "b"], "T", null]);
});

test("every enemy has to fall, and damage past what one still needs isn't useful", () => {
  const centerOnly = team("Center", ["a", "c"], [20e6, 0]);
  const { members } = suggest({ templates: [centerOnly], members: [member("ann", ["a", "c"])] });
  const { best } = members[0]!;
  assert.equal(best.group, "helps");
  // 1 ticket already does all the useful center damage (10M plus the 15% margin).
  assert.deepEqual([best.tickets, Math.round(best.usefulPerTicket)], [1, 11.5e6]);
});

test("close figures go to the member with more unplanned tickets, clearly better ones don't", () => {
  const templates = [team("Strong", ["a", "b"], [2e6, 1e6]), team("Close", ["a", "c"], [1.7e6, 0.85e6]), team("Weak", ["a", "d"], [0.8e6, 0.4e6])];
  const members = [member("ann", ["a", "b"]), member("bob", ["a", "c"]), member("cat", ["a", "d"])];
  const plan = planOf([2, 1, [...spend("ann", 20), ...spend("bob", 5)]]);
  const s = suggest({ templates, members, plan }, 1, 4);
  // cat has the most tickets but is far less efficient: last, still listed.
  assert.deepEqual(s.members.map((m) => [m.best.memberId, m.best.unplanned]), [["bob", 25], ["ann", 10], ["cat", 30]]);
});

test("the better build goes first when everything else is equal", () => {
  const s = suggest({ members: [member("ann", ["a", "b"], 1), member("bob", ["a", "b"], 4)] }, 1, 4);
  assert.deepEqual(s.members.map((m) => m.best.memberId), ["bob", "ann"]);
});

test("a member is listed once, with the other teams behind the best", () => {
  const s = suggest({ templates: [team("Weak", ["a", "c"], [1e6, 1e6]), team("Strong", ["a", "b"], [3e6, 2e6])], members: [member("ann", ["a", "b", "c"])] }, 1, 4);
  assert.equal(s.members.length, 1);
  assert.deepEqual([s.members[0]!.best.team.name, s.members[0]!.others.map((o) => o.team.name)], ["Strong", ["Weak"]]);
});

test("ticket limits: no more than what's left, and nobody without tickets", () => {
  const members = [member("ann", ["a", "b"]), member("bob", ["a", "b"]), member("cat", ["a"])];
  const s = suggest({ members, plan: planOf([2, 1, [...spend("ann", 29), ...spend("bob", 30)]]) });
  assert.deepEqual(s.members.map((m) => [m.best.memberId, m.best.tickets]), [["ann", 1]]);
});

test("tentative circuits only use tickets left after tentative work", () => {
  const plan = { ...planOf([2, 4, spend("ann", 28)]), strategy: { allocations: [], dayOneMemberIds: [], notes: "", goalCircuit: 2 } };
  assert.equal(suggest({ plan }, 1, 4).members[0]!.best.unplanned, 2);
  assert.equal(suggest({ plan }, 1, 1).members[0]!.best.unplanned, 30);
});

test("teams that break the battle's rule are left out", () => {
  const s = suggest({}, 1, 3);
  assert.deepEqual([s.members, s.unknown], [[], []]);
});

test("a team without a figure is unknown and shows related teams, not a guess", () => {
  const templates = [team("Blank", ["a", "b", "c"]), team("Two shared", ["a", "b", "d"], [4e6, 2e6]), team("One shared", ["a", "d"], [9e6, 9e6])];
  const s = suggest({ templates, members: [member("ann", ["a", "b", "c"]), member("bob", ["a", "b", "c"])], plan: planOf([2, 1, spend("ann", 28)]) });
  assert.deepEqual(s.members, []);
  assert.deepEqual(s.unknown.map((u) => [u.team.name, u.members.map((m) => [m.memberId, m.tickets])]), [["Blank", [["bob", 3], ["ann", 2]]]]);
  assert.deepEqual(s.unknown[0]!.related.map((r) => [r.team.name, r.sharedPairs, r.damage.source]), [["Two shared", 2, "estimate"]]);
});

test("planned attacks count first; a battle that is likely to clear needs nothing more", () => {
  const one = suggest({ plan: planOf([1, 1, [attempt({ tickets: 2 })]]) });
  // 8M / 4M planned: 1 more ticket (4M / 2M) finishes.
  assert.deepEqual([one.members[0]!.best.tickets, one.members[0]!.best.group], [1, "finishes"]);
  assert.equal(suggest({ plan: planOf([1, 1, [attempt()]]) }).state, "covered");
  const done = attempt();
  assert.equal(suggest({ plan: planOf([1, 1, [done]]), reports: [report(done, 1, 1, { cleared: true })] }).state, "cleared");
});

test("HP left after reports is used, and minimum-only damage stays marked", () => {
  const done = attempt({ memberId: "bob" }), kill = attempt({ memberId: "bob" });
  const plan = planOf([1, 2, [done]], [2, 1, [kill]]);
  // bob did 18M / 9M on C2, leaving 2M / 1M.
  const left = suggest({ templates: [team("T", ["a", "b"])], plan, reports: [report(done, 1, 2, { hp: { center: 2e6, left: 1e6, right: 1e6 } })] }, 1, 2);
  assert.deepEqual([left.members[0]!.best.damage.source, left.members[0]!.best.tickets, left.members[0]!.best.own], ["scaled", 1, null]);
  const floor = suggest({ templates: [team("T", ["a", "b"])], plan, reports: [report(kill, 2, 1, { cleared: true })] }, 1, 4);
  assert.deepEqual(floor.members[0]!.best.damage.atLeast, { center: true, side: true });
});

test("a member's own runs are shown apart from the team's average", () => {
  const ann = attempt(), bob = attempt({ memberId: "bob" });
  const plan = planOf([2, 1, [ann]], [2, 2, [bob]]);
  const reports = [report(ann, 2, 1, { hp: { center: 4e6, left: 2e6, right: 2e6 } }), report(bob, 2, 2, { hp: { center: 8e6, left: 4e6, right: 4e6 } })];
  const { best } = suggest({ templates: [team("T", ["a", "b"])], plan, reports }, 1, 4).members[0]!;
  assert.deepEqual([best.damage.center, best.own], [9e6, { center: 6e6, side: 3e6, runs: 1 }]);
});

test("unknown enemy HP still ranks by damage but claims no finish", () => {
  const { best } = suggest({}, 1, 5).members[0]!;
  assert.equal(best.group, "helps");
  assert.ok(best.usefulPerTicket > 0);
});

test("copies are the later circuits with the same rule that filling would touch", () => {
  const plan = planOf([1, 4, [attempt()]]);
  assert.deepEqual(suggest({ plan }).copies, [2, 4, 5]);
  assert.deepEqual(suggest({ plan: replaceCell(plan, { ...getCell(plan, 1, 4), overridden: true }) }).copies, [2, 5]);
});

const useful = (...entries: [string, string][]) => entries.map(([usefulType, pairId]) => ({ usefulType, pairId })) as TypePairEntry[];

test("roster rank counts each catalog pair for the challenge once, by level, EX and EX role", () => {
  const typeCatalog = useful(["Fighting", "a"], ["Off-type", "a"], ["Off-type", "b"], ["Water", "c"]);
  // ann 7 + 7; bob and cat 4 (pair c is for another challenge's type).
  const members = [member("ann", ["a", "b"]), member("bob", ["a", "c"], 1), member("cat", ["b"], 1)];
  const ranks = rosterRanks(challenge, members, typeCatalog);
  assert.deepEqual([...ranks.values()], [{ rank: 1, of: 3, standing: 1 }, { rank: 2, of: 3, standing: -0.5 }, { rank: 2, of: 3, standing: -0.5 }]);
  assert.ok([...rosterRanks(challenge, members, []).values()].every((r) => r.standing === 0), "no catalog: no preference");
  assert.deepEqual([circuitPreference(-1, 1, 5), circuitPreference(-1, 3, 5), circuitPreference(-1, 5, 5), circuitPreference(1, 5, 5), circuitPreference(1, 1, 1)], [1.25, 1, 0.75, 1.25, 1]);
});

test("weaker rosters come first on early circuits and stronger ones on late circuits, as a preference only", () => {
  const typeCatalog = useful(["Fighting", "a"], ["Off-type", "b"]);
  const members = [member("strong", ["a", "b"]), member("weak", ["a", "b"], 1)];
  const order = (circuit: number, patch: Partial<AttackSuggestionInput> = {}) => suggest({ members, typeCatalog, ...patch }, 1, circuit).members.map((m) => m.best.memberId);
  assert.deepEqual([order(1), order(4)], [["weak", "strong"], ["strong", "weak"]]);
  // A far better attack still wins early on, and tickets left still decide close calls.
  const templates = [team("Good", ["a", "b"], [2e6, 1e6]), team("Poor", ["a", "d"], [0.8e6, 0.4e6])];
  assert.deepEqual(order(1, { templates, members: [members[0]!, member("weak", ["a", "d"], 1)] }), ["strong", "weak"]);
  assert.deepEqual(order(4, { plan: planOf([2, 1, spend("strong", 20)]) }), ["weak", "strong"]);
});
