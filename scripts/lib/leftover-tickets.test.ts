import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattleAttempt, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { clearChecker } from "../../src/lib/clear-check";
import { leftoverTickets, type LeftoverInput } from "../../src/lib/leftover-tickets";
import { linearEstimates, type TeamTemplate } from "../../src/lib/team-planning";
import type { TypePairEntry } from "../../src/lib/type-pair-catalog";
import type { CatalogPair, GymChallenge, ImportedMember } from "../../src/types";

// Center 10M × circuit, sides 5M × circuit, two leaders, two circuits.
const challenge = {
  id: "ch5", name: "No. 5", notes: "", modifiers: {},
  leaders: [{ slotNumber: 1, leaderName: "Brock", weaknessType: "Fighting" }, { slotNumber: 2, leaderName: "Misty", weaknessType: "Electric" }],
  datamine: { tiers: [1, 2].map(() => ({ leaders: [1, 2].map((slot) => ({ slot_number: slot, rules: [{ text: "No rules" }] })) })) },
  roundStats: [1, 2].map((c) => ({ roundNumber: c, points: 1000, middleHp: 10e6 * c, sideHp: 5e6 * c })),
} as unknown as GymChallenge;
const catalog = new Map(["a", "b", "c"].map((id) => [id, { pairId: id, label: id, roleLabel: "Support" } as CatalogPair]));
const team = (id: string, pairs: string[], perTicket: [number, number] | null, types = ["Fighting"]): TeamTemplate => ({
  id, name: id, types, challengeId: null, leaderSlot: null, purpose: "attack", notes: "",
  slots: pairs.map((pairId) => ({ pairId, alternates: [] })), estimates: perTicket ? linearEstimates({ center: perTicket[0], side: perTicket[1] }) : {},
});
const member = (id: string, pairs: string[]) => ({
  id, displayName: id, pairs: pairs.map((pairId) => ({ pairId, label: pairId, rawValue: "4|0|0|0|1", syncLevel: 5, isEx: true })),
}) as unknown as ImportedMember;
let n = 0;
/** Tickets already spent, on a report outside the leaders' battles. */
const spent = (memberId: string, tickets: number): BattleReport[] => Array.from({ length: Math.ceil(tickets / 3) }, (_, i) => ({
  id: `r${++n}`, revision: 1, attemptId: `x${n}`, leaderSlot: 9, circuit: 1, memberId, purpose: "attack", tickets: Math.min(3, tickets - i * 3),
  day: 1, team: [], status: "completed", cleared: false, hp: { center: null, left: null, right: null }, notes: "",
}));
const attempt = (patch: Partial<BattleAttempt> = {}): BattleAttempt =>
  ({ id: `a${++n}`, memberId: "zed", purpose: "attack", tickets: 3, day: null, team: ["a", "b"], notes: "", ...patch });
const planOf = (circuitCount: number, ...cells: [number, number, BattleAttempt[]][]): BattlePlan =>
  ({ ...emptyBattlePlan(), circuitCount, cells: cells.map(([leaderSlot, circuit, attempts]) => ({ leaderSlot, circuit, attempts, overridden: false, notes: "" })) });
const strong = team("Strong", ["a", "b"], [4e6, 2e6]);
function run(patch: Partial<LeftoverInput>) {
  const base = { challenge, plan: planOf(1), reports: [], members: [member("ann", ["a", "b"])], templates: [strong], typeCatalog: [], catalog, ...patch };
  return leftoverTickets({ ...base, checker: clearChecker(base) });
}
const brief = (rows: ReturnType<typeof run>) => rows.map((r) => [r.memberId, r.uses.map((u) => `${u.leaderSlot}/C${u.circuit} ${u.team.name} ${u.tickets}t ${u.group}`), r.idle, r.reason]);

test("works circuits in order and stops when nothing needs damage", () => {
  const rows = run({ plan: planOf(2) });
  // C1 needs 3 tickets (12M). C2 needs 20M: 3 + 2 is exactly enough, and 1 more gives it the margin to be likely.
  assert.deepEqual(brief(rows), [["ann", ["1/C1 Strong 3t finishes", "1/C2 Strong 3t helps", "1/C2 Strong 2t finishes", "1/C2 Strong 1t finishes"], 21, "no-team"]]); // nobody has a team for leader 2
});

test("two members aren't sent to finish the same battle", () => {
  const rows = run({ members: [member("ann", ["a", "b"]), member("bob", ["a", "b"])], reports: spent("bob", 3) });
  assert.deepEqual(brief(rows), [["ann", ["1/C1 Strong 3t finishes"], 27, "no-team"], ["bob", [], 27, "no-team"]].sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
});

test("an inefficient attack is suggested when it is a member's only use", () => {
  const weak = team("Weak", ["c"], [0.5e6, 0.25e6]);
  const rows = run({ templates: [strong, weak], members: [member("ann", ["a", "b"]), member("bob", ["c"])], reports: [...spent("ann", 28), ...spent("bob", 27)] });
  assert.deepEqual(brief(rows), [["bob", ["1/C1 Weak 3t helps"], 0, null], ["ann", ["1/C1 Strong 2t helps"], 0, null]]);
});

test("already planned attacks count, and covered battles need nothing", () => {
  const rows = run({ plan: planOf(1, [1, 1, [attempt()]], [2, 1, [attempt({ team: ["c"] })]]), templates: [strong, team("Zap", ["c"], [9e6, 9e6], ["Electric"])] });
  assert.deepEqual(brief(rows), [["ann", [], 30, "covered"]]);
});

test("a battle the suggestions cover is not offered as somewhere to test a team", () => {
  const electric = team("Zap", ["c"], [4e6, 2e6], ["Electric"]);
  const rows = run({ templates: [strong, electric, team("Blank", ["a", "c"], null)], members: [member("ann", ["a", "b", "c"])] });
  assert.deepEqual([rows[0]!.uses.length, rows[0]!.reason, rows[0]!.untested], [2, "covered", null]);
});

test("tentative work is a planned use: only tickets left after it count", () => {
  const plan = { ...planOf(2, [2, 2, Array.from({ length: 9 }, () => attempt({ memberId: "ann", team: [] }))]), strategy: { allocations: [], dayOneMemberIds: [], notes: "", goalCircuit: 1 } };
  const [ann] = run({ plan });
  assert.deepEqual([ann!.unplanned, ann!.uses.map((u) => u.circuit)], [3, [1]]);
});

test("a team without a figure is mentioned, not counted; a planned one marks the battle uncertain", () => {
  const blank = team("Blank", ["c"], null);
  const [bob] = run({ templates: [strong, blank], members: [member("bob", ["c"])] });
  assert.deepEqual([bob!.uses, bob!.idle, bob!.untested?.team.name, bob!.untested?.circuit], [[], 30, "Blank", 1]);
  const [ann] = run({ templates: [strong, blank], plan: planOf(1, [1, 1, [attempt({ team: ["c"] })]]) });
  assert.equal(ann!.uses[0]!.uncertain, true);
});

test("members who can't play any more are left out; others get a day they can play", () => {
  const members = [member("ann", ["a", "b"]), member("bob", ["a", "b"])];
  const rows = run({ members, availableDays: new Map([["ann", [1, 2]], ["bob", [5]]]), fromDay: 3 });
  assert.deepEqual(brief(rows), [["ann", [], 30, "away"], ["bob", ["1/C1 Strong 3t finishes"], 27, "no-team"]]);
  assert.equal(rows[1]!.uses[0]!.scheduled?.day, 5);
});

test("opening-lineup battles are left to the crew", () => {
  const plan = { ...planOf(2), strategy: { allocations: [], dayOneMemberIds: [], notes: "", opening: [{ id: "s", circuits: [1], leaderSlots: [], crew: [] }] } } as unknown as BattlePlan;
  assert.deepEqual([...new Set(run({ plan })[0]!.uses.map((u) => u.circuit))], [2]);
});

test("a full gym with 18 circuits is worked out quickly", () => {
  const big = { ...challenge, roundStats: Array.from({ length: 18 }, (_, i) => ({ roundNumber: i + 1, points: 1, middleHp: 5e6 * (i + 1), sideHp: 2.5e6 * (i + 1) })),
    leaders: Array.from({ length: 8 }, (_, i) => ({ slotNumber: i + 1, leaderName: `L${i}`, weaknessType: "Fighting" })) } as unknown as GymChallenge;
  const templates = ["ab", "ac", "bc", "a", "b", "c"].map((p, i) => team(p, [...p], [(i + 2) * 1e6, (i + 2) * 0.5e6]));
  const start = performance.now();
  const rows = run({ challenge: big, plan: planOf(18), templates, members: Array.from({ length: 20 }, (_, i) => member(`m${i}`, ["a", "b", "c"])) });
  assert.equal(rows.reduce((s, r) => s + r.idle, 0), 0);
  assert.ok(performance.now() - start < 3000);
});

test("the weaker roster takes the early battle and the stronger one starts the late one, with no more tickets idle", () => {
  const typeCatalog = [{ usefulType: "Off-type", pairId: "c" }] as TypePairEntry[];
  const input = { plan: planOf(2), members: [member("ann", ["a", "b", "c"]), member("bob", ["a", "b"])] };
  const rows = run({ ...input, typeCatalog });
  const circuits = (id: string) => rows.find((r) => r.memberId === id)!.uses.map((u) => u.circuit);
  assert.deepEqual([circuits("ann")[0], circuits("bob")[0]], [2, 1]);
  const idle = (list: typeof rows) => list.reduce((sum, r) => sum + r.idle, 0);
  assert.equal(idle(rows), idle(run(input)));
});
