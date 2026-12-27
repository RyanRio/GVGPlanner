// The cheapest ways to clear a battle (src/lib/clear-table.ts), against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { ExportBattle, ExportUnit } from "../../shared/challenge-export.mjs";
import type { ChainField } from "../../src/lib/attack-chain";
import { prepareTeam, startPreparedSimulation } from "../../src/lib/battle-engine";
import { circuitsText, clearRow, CLEARS, openPool, overall, sameBattles, type ClearPool, type ClearSettings, type PoolAttack } from "../../src/lib/clear-table";
import { maxSlot } from "../../src/lib/max-rotation";
import { findSteps } from "../../src/lib/rotation-finder";
import type { CatalogPair } from "../../src/types";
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
