// Who plays what in each battle (src/lib/gym-plan.ts), with a made-up engine: an attack takes its player's power, a battle needs `hp`.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, newAttempt, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { gymPlan, type Oracle, type PlanAttack, type PlanBattle, type PlanPick, type PlanPlayer } from "../../src/lib/gym-plan";
import { hardest, stillFits, toFill, withGymPlan } from "../../src/lib/gym-plan-runs";

/** `power` per ticket; attacks of 1 and 2 tickets, for everyone in `players`. */
function gym(power: Record<string, number>, { tickets = 30, attacks = 100, sizes = [1, 2] }: { tickets?: number | Record<string, number>; attacks?: number; sizes?: number[] } = {}) {
  const list: PlanAttack[] = sizes.map((t) => ({ tickets: t, players: Object.entries(power).map(([id, p]) => ({ id, power: p * t })) }));
  const players: PlanPlayer[] = Object.entries(power).map(([id, worth]) => ({ id, worth, attacks, tickets: typeof tickets === "number" ? tickets : tickets[id]! }));
  return { list, players };
}
const powerOf = (list: PlanAttack[], attack: number, player: string) => list[attack]!.players.find((p) => p.id === player)!.power;
const engine = (list: PlanAttack[], hp: (b: PlanBattle) => number): Oracle => ({
  ways: async (b, from, left) => {
    const fits = (o: PlanPick[]) => !left || o.every(({ player }) => { const theirs = o.filter((p) => p.player === player); return theirs.length <= left.get(player)!.attacks && theirs.reduce((s, p) => s + list[p.attack]!.tickets, 0) <= left.get(player)!.tickets; });
    for (let t = 1; t <= 9; t++) {
      const orders = (rest: number): PlanPick[][] => (rest === 0 ? [[]] : from.flatMap((p) => (list[p.attack]!.tickets <= rest ? orders(rest - list[p.attack]!.tickets).map((o) => [p, ...o]) : [])));
      const ways = orders(t).filter((o) => fits(o) && o.reduce((s, p) => s + powerOf(list, p.attack, p.player), 0) >= hp(b));
      if (ways.length) return ways.slice(0, 4);
    }
    return [];
  },
  chance: async (b, picks) => (picks.reduce((s, p) => s + powerOf(list, p.attack, p.player), 0) >= hp(b) ? 1 : 0),
});
const battle = (circuit: number, slot = 1): PlanBattle => ({ slot, circuit });
const run = ({ list, players }: ReturnType<typeof gym>, battles: PlanBattle[], hp: (b: PlanBattle) => number) => gymPlan({ battles, attacks: new Map(battles.map((b) => [b.slot, list])), players }, engine(list, hp));
const who = (plan: Awaited<ReturnType<typeof run>>) => plan.battles.map((b) => b.picks.map((p) => p.player).join("+"));

test("a strong player is used where that takes a ticket fewer, else the weakest who is enough", async () => {
  const plan = await run(gym({ strong: 10, middle: 6, weak: 4 }), [battle(1), battle(2), battle(3)], ({ circuit }) => [0, 9, 4, 8][circuit]!);
  // 9 takes one ticket only from the strong one; 4 the weak one does alone; 8 needs one of the strong one's.
  assert.deepEqual(who(plan), ["strong", "weak", "strong"]);
  assert.deepEqual(plan.battles.map((b) => b.tickets), [1, 1, 1]);
  assert.equal(plan.stops, null);
});

test("with the same tickets the weaker team goes, and the same team makes fewer attacks", async () => {
  const plan = await run(gym({ strong: 10, weak: 6 }), [battle(1)], () => 12);
  assert.deepEqual(who(plan), ["weak"]);
  assert.equal(plan.battles[0]!.picks.length, 1);
  // Only the shorter attacks: then it takes two.
  assert.deepEqual(who(await run(gym({ strong: 10, weak: 6 }, { sizes: [1] }), [battle(1)], () => 12)), ["weak+weak"]);
});

test("only the attack that needs it goes to the stronger player", async () => {
  const plan = await run(gym({ strong: 10, middle: 6, weak: 4 }, { sizes: [1] }), [battle(1)], () => 13);
  assert.equal(plan.battles[0]!.tickets, 2);
  assert.deepEqual(who(plan)[0]!.split("+").sort(), ["strong", "weak"]);
});

test("nobody spends more than they have, and it starts over to get further", async () => {
  // The strong one saves a ticket on C1 and C2, but then C3 can't be done.
  const g = gym({ strong: 10, weak: 5 }, { tickets: { strong: 2, weak: 30 }, sizes: [1] });
  const plan = await run(g, [battle(1), battle(2), battle(3)], ({ circuit }) => (circuit === 3 ? 50 : 10));
  assert.equal(plan.stops, null, JSON.stringify(plan.gaps));
  for (const p of g.players) assert.ok((plan.spent.get(p.id) ?? 0) <= p.tickets);
  // Nine tickets of the weak one aren't enough on C3, so the strong one has to have some left.
  assert.equal(plan.battles.length, 3);
  assert.ok(plan.battles.at(-1)!.picks.some((p) => p.player === "strong"));
});

test("a strong player with few tickets left goes together with others", async () => {
  // Five of the strong one's tickets would do, but there are two: two of them and six of the weak one's.
  const plan = await run(gym({ strong: 10, weak: 5 }, { tickets: { strong: 2, weak: 30 }, sizes: [1] }), [battle(1)], () => 50);
  assert.equal(plan.battles[0]?.tickets, 8);
  assert.deepEqual([...plan.spent].sort(), [["strong", 2], ["weak", 6]]);
});

test("tickets that run out end the plan there; a battle nobody can clear doesn't", async () => {
  const plan = await run(gym({ one: 5 }, { tickets: 3 }), [battle(1), battle(1, 2), battle(2), battle(3), battle(4)], ({ circuit, slot }) => (slot === 2 ? 1000 : circuit === 1 ? 5 : 10));
  assert.deepEqual(plan.gaps, [{ slot: 2, circuit: 1, why: "never" }, { slot: 1, circuit: 3, why: "tickets" }]);
  assert.equal(plan.stops, 3);
  assert.equal(plan.battles.length, 2);
});

test("attacks are spread over the circuits, unless nobody else can", async () => {
  const battles = Array.from({ length: 10 }, (_, i) => battle(i + 1));
  const plan = await run(gym({ a: 5, b: 5.1, c: 5.2 }, { attacks: 5 }), battles, () => 5);
  // Each may have made half of their attacks, at least 2, when half of the circuits are done.
  for (const id of ["a", "b", "c"]) assert.ok(plan.battles.slice(0, 5).filter((b) => b.picks.some((p) => p.player === id)).length <= 2);
  assert.equal(plan.battles.length, 10);
  assert.equal((await run(gym({ a: 5 }, { attacks: 10 }), battles.slice(0, 4), () => 15)).battles.length, 4);
});

test("only empty battles are filled, and what is planned or reported counts against the tickets", () => {
  const unit = { position: "center", hp: 100 }, sources = new Map([[1, { exported: { battles: [1, 2, 3, 4].map((circuit) => ({ circuit, slot: 1, units: [unit] })), tickets: [] } }]]) as never;
  const attempt = (tickets: number) => ({ ...newAttempt(), memberId: "a", tickets });
  const plan: BattlePlan = { ...emptyBattlePlan(), circuitCount: 4, cells: [{ leaderSlot: 1, circuit: 1, overridden: false, notes: "", attempts: [attempt(3)] }, { leaderSlot: 1, circuit: 2, overridden: true, notes: "", attempts: [attempt(2)] }, { leaderSlot: 1, circuit: 3, overridden: false, notes: "", attempts: [] }] };
  const report = { id: "r", attemptId: "x", leaderSlot: 1, circuit: 3, memberId: "a", tickets: 1, day: 1, status: "completed", cleared: false, hp: { center: 50, left: null, right: null } } as unknown as BattleReport;
  const fill = (replace: boolean, reports: BattleReport[] = []) => { const f = toFill({ sources, plan, reports, fromDay: 1 }, { through: 4, replace }); return [f.battles.map((b) => b.circuit), f.left("a").tickets]; };
  assert.deepEqual(fill(false), [[3, 4], 25]);
  assert.deepEqual(fill(true), [[1, 3, 4], 28]);
  assert.deepEqual(fill(true, [report]), [[1, 3, 4], 27]);
});

test("a battle with reports goes on from them, and the attacks that were made stay", () => {
  const unit = { position: "center", hp: 100 }, sources = new Map([[1, { exported: { battles: [1, 2, 3, 4].map((circuit) => ({ circuit, slot: 1, units: [unit] })), tickets: [] } }]]) as never;
  const attempt = (id: string, tickets: number) => ({ ...newAttempt(), id, memberId: "a", tickets }), cell = (circuit: number, attempts: ReturnType<typeof attempt>[], overridden = false) => ({ leaderSlot: 1, circuit, overridden, notes: "", attempts });
  const plan: BattlePlan = { ...emptyBattlePlan(), circuitCount: 4, cells: [cell(1, [attempt("1a", 1)]), cell(2, [attempt("2a", 1), attempt("2b", 3)]), cell(3, [attempt("3a", 1), attempt("3b", 3)], true), cell(4, [attempt("4a", 1), attempt("4b", 2)])] };
  const report = (attemptId: string, over = {}) => ({ id: attemptId, attemptId, leaderSlot: 1, circuit: Number(attemptId[0]), memberId: "a", tickets: 1, day: 1, status: "completed", cleared: false, hp: { center: 50, left: 0, right: 0 }, ...over }) as unknown as BattleReport;
  const reports = [report("1a", { cleared: true }), report("2a"), report("3a"), report("4a", { status: "in_progress" })];
  const fill = (replace: boolean, p = plan) => toFill({ sources, plan: p, reports, fromDay: 1 }, { through: 4, replace });
  // C1 is cleared, C3 was planned by hand, somebody is attacking C4.
  assert.deepEqual(fill(true).battles.map((b) => b.circuit), [2]);
  assert.deepEqual([...fill(true).started], ["1:2"]);
  assert.equal(fill(true).left("a").tickets, 30 - 4 - 3 - 2);
  assert.deepEqual(fill(false).battles, []);
  // Nothing is planned any more for C3, so nothing by hand is lost.
  assert.deepEqual(fill(false, { ...plan, cells: plan.cells.map((c) => ({ ...c, attempts: c.attempts.filter((a) => a.id !== "3b") })) }).battles.map((b) => b.circuit), [3]);
  const picks = [{ attack: 0, player: "a" }], pools = new Map([[1, { attacks: [{ tickets: 2, pairIds: ["x"], reported: { memberId: "a", damage: { center: 1, side: 1 } } }] }]]);
  const next = withGymPlan(plan, { plan: { battles: [{ slot: 1, circuit: 2, picks, tickets: 2, chance: 1 }] }, attacked: new Set(reports.map((r) => r.attemptId)), pools } as never, { sources, settings: { gear: 30, cheers: "none", level: 5 } });
  const after = next.cells.find((c) => c.circuit === 2)!.attempts;
  assert.deepEqual(after.map((a) => a.tickets), [1, 2]);
  assert.equal(after[0]!.id, "2a");
  assert.deepEqual(next.cells.filter((c) => c.circuit !== 2), plan.cells.filter((c) => c.circuit !== 2));
});

test("battles that were edited or reported while the plan was worked out are left out of it", () => {
  const cell = (circuit: number, id: string) => ({ leaderSlot: 1, circuit, overridden: false, notes: "", attempts: [{ ...newAttempt(), id }] }), plan: BattlePlan = { ...emptyBattlePlan(), cells: [cell(1, "a"), cell(2, "b"), cell(3, "c")] };
  const result = { plan: { battles: [1, 2, 3].map((circuit) => ({ slot: 1, circuit, picks: [], tickets: 1, chance: 1 })) }, attacked: new Set() } as never;
  const now = { plan: { ...plan, version: 5, cells: [cell(1, "a"), cell(2, "other"), cell(3, "c")] }, reports: [{ id: "r", attemptId: "a", leaderSlot: 1, circuit: 1, status: "completed" }] as unknown as BattleReport[] };
  now.plan.cells[2] = plan.cells[2]!;
  const fits = stillFits(result, { plan, reports: [] }, now);
  assert.deepEqual([fits.changed.map((b) => b.circuit), fits.result.plan.battles.map((b) => b.circuit), [...fits.result.attacked]], [[1, 2], [3], ["a"]]);
});

test("players are compared on the last circuit with known HP, not on the easy one that is planned", () => {
  const battle = (circuit: number, hp: number | null, slot = 1) => ({ circuit, slot, units: [{ position: "center", hp }] }), exported = { battles: [battle(1, 5), battle(8, 900), battle(9, null), battle(8, 7, 2)], tickets: [] } as never;
  assert.equal(hardest(exported, 1, 15)?.center.hp, 900);
  assert.equal(hardest(exported, 1, 5)?.center.hp, 5);
  assert.equal(hardest(exported, 3, 15), null);
});
