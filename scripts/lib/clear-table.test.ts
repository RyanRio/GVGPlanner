// The cheapest ways to clear a battle (src/lib/clear-table.ts), against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleSession } from "@battleplanner/engine";
import type { ExportBattle, ExportUnit } from "../../shared/challenge-export.mjs";
import { fallsCounted, luckOfAttack, type ChainField } from "../../src/lib/attack-chain";
import { healthAtEnd } from "../../src/lib/enemy-health";
import { replayRotation } from "../../src/lib/rotation-replay";
import { prepareTeam, startPreparedSimulation } from "../../src/lib/battle-engine";
import { clearPlayers } from "../../src/lib/clear-table-runs";
import { gearTypeId, gymGearSet, newGearSet } from "../../shared/gear-sets.mjs";
import { lineupOf, planEngine, planWays } from "../../src/lib/gym-plan-engine";
import { atLevel } from "../../src/lib/rotation-compare";
import { attackOn, battleKey, circuitsText, clearRow, CLEARS, goingOn, openPool, overall, sameBattles, wayOf, type ClearPool, type ClearSettings, type PoolAttack } from "../../src/lib/clear-table";
import type { MemberBuild } from "../../src/lib/battle-builds";
import { maxSlot } from "../../src/lib/max-rotation";
import { findSteps } from "../../src/lib/rotation-finder";
import type { CatalogPair, ImportedMember, ImportedPair } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";

const kit = skip ? null : await testKit();
// Sabi & Rhyperior attacks (physical Ground), with Rika & Great Tusk and Red (1996).
const IDS = ["247|0464", "201|0984", "084|0025|2"], ticketTable = [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 2, seconds: 120, syncBuff: 2 }, { tickets: 3, seconds: 150, syncBuff: 5 }] as const;
const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 120, specialAttack: 300, specialDefense: 120, speed: 300,
  weakness: "Ground", focus: null, passives: [], adjustments: [], damageReduction: null });
const fieldWith = (hp: number, rule: string | null = null) => ({ center: unit("center", hp), side: unit("sides", hp / 2), battle: { rule, units: [unit("center", hp), unit("sides", hp / 2)] }, ticketTable }) as unknown as ChainField;

/** The same team with a short and a long attack. */
const attacks: PoolAttack[] = !kit ? [] : await Promise.all(([[1, 9], [2, 14]] as const).map(async ([tickets, maxActions]) => {
  const slots = await Promise.all(IDS.map((id) => maxSlot(kit, id, id, { builds: [] }, undefined)));
  const { session } = startPreparedSimulation(await prepareTeam(slots, undefined, kit), { ...fieldWith(900_000_000), opponentCount: 3, tickets, setup: {} });
  return { key: `${tickets}`, name: `${tickets}`, tickets, pairIds: IDS, team: null, attackType: "Ground",
    recipe: { steps: findSteps(kit, { session, maxActions }, { beamWidth: 3, tries: 60 }), builds: [], enemySetup: {}, tickets, teamId: null } };
}));
const poolWith = (settings: Partial<ClearSettings> = {}): ClearPool => ({ attacks, settings: { gear: 30, cheers: "none", level: 5, ...settings }, leaderType: "Ground", ticketTable, access: { builds: [] },
  pairs: IDS.map((id) => [id, { pairId: id, label: id, type: "Ground" } as unknown as CatalogPair]) });
const rowOf = (hp: number, settings?: Partial<ClearSettings>, rule?: string, brief = false) => clearRow(kit!, openPool(kit!, poolWith(settings)), fieldWith(hp, rule), { brief });

test("more HP never takes fewer tickets, and what it shows clears", { skip }, async () => {
  const rows = [];
  for (const hp of [2e5, 1.2e6, 2.4e6, 5e6]) rows.push(await rowOf(hp));
  assert.equal(rows[0]!.tickets, 1);
  const tickets = rows.map((r) => r.tickets ?? 99);
  assert.ok(tickets.every((t, i) => !i || t >= tickets[i - 1]!) && tickets.at(-1)! > 1, tickets.join());
  for (const row of rows) for (const way of row.ways) {
    assert.equal(way.tickets, way.attacks.reduce((s, i) => s + attacks[i]!.tickets, 0));
    if (overall(way) >= CLEARS) assert.ok(way.tickets === row.tickets && way.gear !== null && way.gear <= 30);
    // Fewer tickets only with the gear that makes them enough.
    if (way.tickets < (row.tickets ?? 0)) assert.ok(way.gear! > 30);
  }
  assert.equal((await rowOf(2.4e6, {}, undefined, true)).tickets, rows[2]!.tickets);
});

test("an order that leaves more rebuff goes on next to those that did more damage", () => {
  const tried = [[1.0, 0], [1.1, 0], [1.2, 0], [1.3, 3], [1.4, 3], [1.5, 6], [1.6, 9], [1.7, 9.5]].map(([left, rebuff]) => ({ left: left!, rebuff: rebuff!, odds: 1 }));
  assert.deepEqual(goingOn([...tried].reverse(), 2).map((t) => t.left), [1, 1.1, 1.3, 1.5, 1.6]);
  // One that leaves no more than an order with less HP left adds nothing.
  assert.deepEqual(goingOn([{ left: 1, rebuff: 3, odds: 1 }, { left: 2, rebuff: 3, odds: 1 }], 1).length, 1);
});

test("the gear a way needs is enough when it is set, and one less isn't", { skip }, async () => {
  let checked = 0;
  for (const hp of [8e5, 1.5e6, 2.6e6]) for (const way of (await rowOf(hp)).ways) {
    if (!way.gear) continue;
    checked++;
    const chanceAt = async (gear: number) => { const row = await rowOf(hp, { gear }), same = row.ways.find((w) => w.attacks.join() === way.attacks.join()); return same ? overall(same) >= CLEARS : row.tickets !== null && row.tickets < way.tickets; };
    assert.ok(await chanceAt(way.gear), `${hp} ${way.attacks} ${way.gear}`);
    assert.ok(!(await chanceAt(way.gear - 1)), `${hp} ${way.attacks} ${way.gear - 1}`);
  }
  assert.ok(checked > 0);
});

test("cheers never cost a ticket, a lower move level never saves one", { skip }, async () => {
  const at = async (settings: Partial<ClearSettings>) => (await rowOf(3e6, settings, undefined, true)).tickets ?? 99;
  const [none, last, all, low] = [await at({}), await at({ cheers: "last" }), await at({ cheers: "all" }), await at({ level: 3 })];
  assert.ok(all <= last && last <= none && none <= low, [all, last, none, low].join());
});

test("a battle that nothing hurts stops early", { skip }, async () => {
  const row = await rowOf(1e6, {}, "Zero physical damage; Zero special damage");
  assert.deepEqual([row.tickets, row.ways.length, row.tried], [null, 0, 6]);
});

test("equal battles are one row", () => {
  const battle = (circuit: number, hp: number, rule: string | null = null) => ({ slot: 1, circuit, rule, units: [unit("center", hp)] }) as unknown as ExportBattle;
  const groups = sameBattles([battle(1, 5), battle(5, 9), battle(3, 9), battle(4, 9), battle(2, 5, "x"), battle(7, 9)], 1);
  assert.deepEqual(groups, [[1], [2], [3, 4, 5, 7]]);
  assert.equal(circuitsText(groups[2]!), "C3 to C5, C7");
});

test("a member's own levels and builds count, and only teams they have", { skip }, async () => {
  const member = (id: string, levels: (number | null)[]) => ({ id, displayName: id, pairs: IDS.flatMap((pairId, i) => (levels[i] ? [atLevel(null, pairId, levels[i]!) as ImportedPair] : [])) }) as ImportedMember;
  const members = [member("full", [10, 10, 10]), member("low", [3, 3, 3]), member("none", [5, 5, null])];
  const grid = { id: "b", memberSlug: "low", pairId: IDS[0]!, name: "Empty", isDefault: true, moveLevel: null, isEx: null, exRoleUnlocked: null, superawakening: null, potential: 0, level: 200, luckySkillId: null, gridCellIds: [], gridLink: "",
    gear: { attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 }, notes: "", copiedFromId: null } as unknown as MemberBuild;
  const players = clearPlayers({ members, access: { builds: [grid] } as never }, poolWith());
  assert.deepEqual(players.map((p) => [p.id, p.builds.length]), [["full", 0], ["low", 1]]);
  const rowOfPlayer = (p: (typeof players)[number], brief = true) => clearRow(kit!, openPool(kit!, poolWith(), p), fieldWith(2.4e6), { brief });
  const all = await rowOf(2.4e6), [full, low] = [await rowOfPlayer(players[0]!, false), await rowOfPlayer(players[1]!)];
  // Someone who has everything gets what full investment gets.
  assert.deepEqual(full, all);
  assert.ok((low.tickets ?? 99) > all.tickets!, `${low.tickets} vs ${all.tickets}`);
  if (low.tickets) assert.equal(low.ways[0]!.tickets, low.tickets);
  // Without a build of their own the gym's counts, as in an opened way.
  const gym = { ...grid, id: "g", memberSlug: null, pairId: IDS[0]! }, pool = poolWith();
  const withGym = { ...pool, access: { builds: [...pool.access.builds.filter((b) => b.pairId !== IDS[0]), gym] } }, bare = { ...players[1]!, builds: [] };
  assert.deepEqual(await clearRow(kit!, openPool(kit!, withGym, bare), fieldWith(2.4e6), { brief: true }), low);
  // A rotation's grid and lucky skill count, whatever build they or the gym have.
  const builds = await Promise.all(IDS.map(async (pairId) => ({ pairId, moveLevel: 5, gridCellIds: (await kit!.loadPair(kit!.crosswalk([pairId]).byGvgId.get(pairId)!)).grid.slice(0, 12).map((c) => c.cellId), luckySkillId: null })));
  const recipes = { ...withGym, attacks: attacks.map((a) => ({ ...a, recipe: { ...a.recipe, builds } })) } as ClearPool;
  const opened = async (own: MemberBuild[]) => (await openPool(kit!, recipes, { ...players[0]!, builds: own }).all(fieldWith(2.4e6)))[0]!.builds.map((b) => b.selectedGridCellIds);
  assert.ok((await opened([]))[0]!.length > 0);
  assert.deepEqual(await opened([{ ...grid, memberSlug: "full" }]), await opened([]));
  // Nobody's team: nothing is tried.
  assert.deepEqual(await rowOfPlayer({ id: "none", pairs: members[2]!.pairs, builds: [] }), { tickets: null, tried: 0, ways: [] });
});

test("reported damage counts only for the member who did it, on the same battle, as early in it", { skip }, async () => {
  const field = fieldWith(3e6), battle = battleKey(field.battle as unknown as ExportBattle), member = { id: "m", pairs: [], builds: [] };
  const run = (key: string, reported: Partial<NonNullable<PoolAttack["reported"]>>): PoolAttack => ({ ...attacks[0]!, key, pairIds: ["x", "y", key], reported: { memberId: "m", battle, first: true, damage: { center: 2e6, side: 8e5 }, ...reported } });
  const pool = (list: PoolAttack[]) => openPool(kit!, { ...poolWith(), attacks: list }, member), row = (list: PoolAttack[]) => clearRow(kit!, pool(list), field, { brief: true });
  // Two different ones, the second only after another: 2M + 2M and 0.8M + 0.8M are enough for 3M and 1.5M.
  const found = await row([run("a", {}), run("b", { first: false })]);
  assert.deepEqual([found.tickets, found.ways[0]!.attacks], [2, [0, 1]]);
  for (const list of [[run("a", {})], [run("b", { first: false })], [run("a", { battle: "other" }), run("b", { first: false })], [run("a", { memberId: "z" }), run("b", { first: false })]]) assert.equal((await row(list)).tickets, null);
  // The moves of a rotation go on from what the reported attack left.
  const all = { id: "m", pairs: IDS.map((id) => atLevel(null, id, 5) as ImportedPair), builds: [] }, alone = await clearRow(kit!, openPool(kit!, poolWith(), all), field, { brief: true });
  const both = await clearRow(kit!, openPool(kit!, { ...poolWith(), attacks: [...attacks, run("c", { damage: { center: 2_900_000, side: 1_450_000 } })] }, all), field);
  assert.ok(both.tickets !== null && both.tickets <= (alone.tickets ?? 99) && both.tickets <= 2, `${both.tickets}`);
});

type Asks = ReturnType<typeof planEngine>;
const waysWith = (ask: Asks, how: Pick<Parameters<typeof planWays>[1], "field" | "from"> & Partial<Parameters<typeof planWays>[1]>) => planWays((q) => ask(q) as never, { slot: 1, circuit: 1, battle: battleKey(how.field.battle as never), attacks,
  chance: (picks) => ask({ kind: "chance", slot: 1, field: how.field, start: how.start, picks }) as Promise<number>, ...how });

test("the planner's questions: more investment does more, and an order stays within everyone's tickets", { skip }, async () => {
  const player = (id: string, level: number) => ({ id, builds: [], pairs: IDS.map((pairId) => atLevel(null, pairId, level) as ImportedPair) });
  const ask = planEngine(kit!, new Map([[1, poolWith()]]), [player("strong", 10), player("weak", 3)]), field = fieldWith(2.4e6);
  const power = (id: string) => ask({ kind: "power", slot: 1, field: fieldWith(2.4e7), attack: 0, player: id }) as Promise<number>;
  assert.ok((await power("strong")) > (await power("weak")) && (await power("weak")) > 0);
  const strong = [0, 1].map((attack) => ({ attack, player: "strong" })), row = await rowOf(2.4e6), size = (way: number[], from: { attack: number }[]) => way.reduce((s, i) => s + attacks[from[i]!.attack]!.tickets, 0);
  const ways = (how: Partial<Parameters<typeof planWays>[1]>) => waysWith(ask, { field, from: strong, ...how });
  const best = await ways({});
  assert.ok(best.length && best.every((way) => size(way, strong) === row.tickets), JSON.stringify(best));
  for (const way of best) assert.ok((await ask({ kind: "chance", slot: 1, field, picks: way.map((i) => strong[i]!) })) as number >= CLEARS);
  // The strong one has a ticket less than that takes, so the weak one has to help, with more tickets.
  const both = [...strong, ...[0, 1].map((attack) => ({ attack, player: "weak" }))], mixed = await ways({ from: both, left: new Map([["strong", { tickets: row.tickets! - 1, attacks: 9 }], ["weak", { tickets: 9, attacks: 9 }]]) });
  assert.ok(mixed.length);
  for (const way of mixed) {
    assert.ok(size(way, both) >= row.tickets!);
    assert.ok(size(way.filter((i) => both[i]!.player === "strong"), both) < row.tickets!);
  }
});

test("a member's real gear counts instead of the setting, in the table and the planner", { skip }, async () => {
  const pairs = IDS.map((id) => atLevel(null, id, 10) as ImportedPair), set = { ...newGearSet("m", "Own"), isDefault: true }, none = { id: "m", builds: [], pairs };
  const chance = async (player: typeof none, settings: Partial<ClearSettings> = {}) => planEngine(kit!, new Map([[1, poolWith(settings)]]), [player])({ kind: "power", slot: 1, field: fieldWith(2.4e7), attack: 1, player: "m" }) as Promise<number>;
  const [bare, usual, most] = [await chance(none, { gear: 0 }), await chance(none), await chance(none, { gear: 45 })];
  assert.ok(bare < usual && usual < most);
  const real = { ...none, gearSets: [{ ...set, slots: gymGearSet(gearTypeId("Ground"))!.slots }] };
  // The gym's own set as theirs: 30%, whatever the setting says.
  assert.ok(Math.abs((await chance(real, { gear: 0 })) - usual) < 1e-9);
  assert.equal(await chance(real, { gear: 45 }), await chance(real));
  assert.notEqual(lineupOf(attacks[0]!, real), lineupOf(attacks[0]!, none));
});

test("a battle that was started goes on from what is left, with the drops the attack before left", { skip }, async () => {
  const player = { id: "m", builds: [], pairs: IDS.map((id) => atLevel(null, id, 10) as ImportedPair) }, ask = planEngine(kit!, new Map([[1, poolWith()]]), [player]), field = fieldWith(1.2e7);
  const start = (hp: (number | null)[]) => ask({ kind: "start", ready: { steps: [{ kind: "reported", id: "r", hp, planned: null }], field, slot: 1, circuit: 1, ticketTable, leaderType: "Ground", access: { builds: [] }, pairs: [], brief: false } as never }) as Promise<BattleSession>;
  let circuit = 0;
  const from = [0, 1].map((attack) => ({ attack, player: "m" })), tickets = async (hp: number[] | null) => {
    const begin = hp && structuredClone(await start(hp)), ways = await waysWith(ask, { circuit: ++circuit, field, start: begin, from });
    for (const way of ways) assert.ok((await ask({ kind: "chance", slot: 1, field, start: begin, picks: way.map((i) => from[i]!) }) as number) >= CLEARS);
    return ways.length ? ways[0]!.reduce((s, i) => s + attacks[i]!.tickets, 0) : 99;
  };
  const [whole, half, little] = [await tickets(null), await tickets([1.2e6, 6e5, 6e5]), await tickets([1000, 0, 1000])];
  assert.equal(little, 1);
  assert.ok(little <= half && half < whole, `${little} ${half} ${whole}`);
});

test("an attack that was played before on enemies with other HP comes out as if it was played anew", { skip }, async () => {
  const stage = (hp: number) => fieldWith(hp), orders = [[0], [1], [0, 0], [1, 0], [0, 1, 1]];
  const play = async (hp: number, own: ClearPool) => { const field = stage(hp), all = await openPool(kit!, own).all(field); return orders.map((o) => { const way = wayOf(kit!, own, field, all, o, false); return [way.chance, way.left, way.luck, way.odds, way.withoutLuck]; }); };
  // One pool sees every HP; the other ones are new each time, so nothing of them is known yet.
  const same = poolWith(), opened = await openPool(kit!, same).all(stage(1e6));
  for (const hp of [3e5, 1e6, 2.2e6, 4e6, 9e6]) assert.deepEqual(orders.map((o) => { const way = wayOf(kit!, same, stage(hp), opened, o, false); return [way.chance, way.left, way.luck, way.odds, way.withoutLuck]; }), await play(hp, poolWith()), `${hp}`);
  // And as without remembering anything.
  for (const hp of [1e6, 4e6]) {
    const field = stage(hp), attack = opened[1]!, { session } = startPreparedSimulation({ kit: kit!, builds: attack.builds as never, labels: attack.labels, assumptions: [], gridProblems: [] }, { ...field, opponentCount: 3, tickets: attack.tickets, setup: attack.setup });
    const plain = replayRotation(kit!.engine, session, attack.plan, { delaySync: true }).session, known = attackOn(kit!, field, attack, null, { cheer: false });
    const read = (s: BattleSession) => [healthAtEnd(s), fallsCounted(s), luckOfAttack(s), s.battle, s.enemies.map((e) => ({ ...e, maxHp: 0 }))];
    assert.deepEqual(read(known), read(plain));
  }
});
