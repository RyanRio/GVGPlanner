// Who plays what in each battle (src/lib/gym-plan.ts), with a made-up engine: an attack takes its player's power, a battle needs `hp`.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, newAttempt, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { gymPlan, sharedDays, type Oracle, type PlanAttack, type PlanBattle, type PlanPick, type PlanPlayer } from "../../src/lib/gym-plan";
import { planDays } from "../../src/lib/gym-plan-days";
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

/** As the site has it: a plan for these battles, days from the real schedule. */
const paced = ({ list, players }: ReturnType<typeof gym>, battles: PlanBattle[], hp: (b: PlanBattle) => number, { plan = {}, reports = [], availableDays, fromDay = 1 }: { plan?: Partial<BattlePlan>; reports?: BattleReport[]; availableDays?: Map<string, number[]>; fromDay?: number } = {}) => {
  const whole: BattlePlan = { ...emptyBattlePlan(), circuitCount: 15, strategy: { ticketRelease: "all", attacksPerDay: 4 } as never, ...plan }, slots = [...new Set(battles.map((b) => b.slot))];
  const days = planDays({ plan: whole, reports, availableDays, fromDay, slots: [...new Set([...slots, ...whole.cells.map((c) => c.leaderSlot)])], filling: battles, tickets: (_, attack) => list[attack]!.tickets, players: players.map((p) => p.id) });
  return gymPlan({ battles, attacks: new Map(slots.map((s) => [s, list])), players, days }, engine(list, hp)).then((made) => ({ made, days }));
};
const circuits = (n: number, slots = [1]) => Array.from({ length: n }, (_, i) => slots.map((slot) => battle(i + 1, slot))).flat();

test("every attack gets a day within the daily limit, also when strong players are kept for the end", async () => {
  // Only the strong one is enough from C5 on: 12 battles, 3 a day over what is left of the week.
  const g = gym({ strong: 10, weak: 5 }), battles = circuits(7, [1, 2, 3, 4]), { made, days } = await paced(g, battles, ({ circuit }) => (circuit > 4 ? 10 : 5));
  assert.equal(made.stops, null, JSON.stringify(made.gaps));
  assert.equal(made.battles.length, battles.length);
  assert.ok(days.done(made.battles, 7)! <= 7);
  // The tickets are what they were without days.
  assert.equal(made.battles.reduce((s, b) => s + b.tickets, 0), (await run(g, battles, ({ circuit }) => (circuit > 4 ? 10 : 5))).battles.reduce((s, b) => s + b.tickets, 0));
});

test("days that run out end the plan, and it says so", async () => {
  // 4 attacks on the one day that is left.
  const { made } = await paced(gym({ a: 5 }), circuits(6), () => 5, { fromDay: 7 });
  assert.equal(made.battles.length, 4);
  assert.deepEqual(made.gaps, [{ slot: 1, circuit: 5, why: "days" }]);
  assert.equal(made.stops, 5);
  // Fewer attacks with more tickets each get further only where the engine offers them; with too few tickets it is still the tickets.
  assert.deepEqual((await paced(gym({ a: 5 }, { tickets: 2 }), circuits(4), () => 5)).made.gaps, [{ slot: 1, circuit: 3, why: "tickets" }]);
});

test("a player only attacks on days they can play", async () => {
  // The weaker one is there on day 1 only, the other one from day 2 on.
  const availableDays = new Map([["weak", [1]], ["strong", [2, 3, 4, 5, 6, 7]]]), { made } = await paced(gym({ strong: 10, weak: 5 }), circuits(10), () => 5, { availableDays });
  assert.deepEqual(who(made), [...Array(4).fill("weak"), ...Array(6).fill("strong")]);
  assert.deepEqual((await paced(gym({ a: 5 }), circuits(3), () => 5, { availableDays: new Map([["a", []]]) })).made.gaps, [{ slot: 1, circuit: 1, why: "days" }]);
});

test("what was attacked today and what is planned by hand takes its place", async () => {
  const attempt = (id: string) => ({ ...newAttempt(), id, memberId: "a", tickets: 1 }), report = (id: string) => ({ id, attemptId: id, leaderSlot: 2, circuit: 1, memberId: "a", tickets: 1, day: 7, status: "completed", cleared: true, hp: { center: 0, left: 0, right: 0 } }) as unknown as BattleReport;
  const plan = { cells: [{ leaderSlot: 2, circuit: 1, overridden: false, notes: "", attempts: [attempt("made")] }, { leaderSlot: 2, circuit: 2, overridden: true, notes: "", attempts: [attempt("byhand")] }] };
  // One made, one by hand for C2: two are left.
  const { made } = await paced(gym({ a: 5 }), circuits(4), () => 5, { plan, reports: [report("made")], fromDay: 7 });
  assert.deepEqual(made.battles.map((b) => b.circuit), [1, 2]);
  assert.equal(made.stops, 3);
});

test("when a circuit's other battles took who one needs, that one goes first", async () => {
  // One attack a day and one day left: the weaker one would do the first battle, but only they can do the second.
  const players: PlanPlayer[] = [["other", 9], ["flexible", 5]].map(([id, worth]) => ({ id: id as string, worth: worth as number, tickets: 30, attacks: 30 }));
  const lists = new Map([[1, [{ tickets: 1, players: players.map((p) => ({ id: p.id, power: 5 })) }]], [2, [{ tickets: 1, players: [{ id: "flexible", power: 5 }] }]]]), battles = circuits(1, [1, 2]);
  const days = planDays({ plan: { ...emptyBattlePlan(), circuitCount: 1, strategy: { ticketRelease: "all", attacksPerDay: 1 } as never }, reports: [], fromDay: 7, slots: [1, 2], filling: battles, tickets: () => 1, players: ["other", "flexible"] });
  const engines = new Map([...lists].map(([slot, list]) => [slot, engine(list, () => 5)])), oracle: Oracle = { ways: (b, ...rest) => engines.get(b.slot)!.ways(b, ...rest), chance: (b, picks) => engines.get(b.slot)!.chance(b, picks) };
  const made = await gymPlan({ battles, attacks: lists, players, days }, oracle);
  assert.deepEqual([made.gaps, Object.fromEntries(made.battles.map((b) => [b.slot, b.picks[0]!.player])), [...made.spent].sort()], [[], { 1: "other", 2: "flexible" }, [["flexible", 1], ["other", 1]]]);
});

test("a battle that nothing clears doesn't keep later circuits from their days", async () => {
  const { made } = await paced(gym({ a: 5 }), circuits(3, [1, 2]), ({ slot, circuit }) => (slot === 2 && circuit === 1 ? 1000 : 5));
  assert.deepEqual(made.gaps, [{ slot: 2, circuit: 1, why: "never" }]);
  assert.equal(made.battles.length, 5);
});

test("days are shared out by the attacks each circuit takes", () => {
  const until = sharedDays(circuits(4), ({ circuit }) => (circuit === 4 ? 4 : 1), { first: 1, last: 7 });
  assert.deepEqual([1, 2, 3, 4].map(until), [1, 2, 3, 7]);
  assert.deepEqual([1, 4].map(sharedDays(circuits(4), () => 1, { first: 6, last: 7 })), [6, 7]);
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
