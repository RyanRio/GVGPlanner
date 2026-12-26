// shared/sync-grid.mjs: parity with BattlePlanner's grid rules and PoMaTools decoder, editor toggling, round trips.
//   npm.cmd run test:sync-grid
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  cellIdsToPomaIndices, decodePomaToolsLink, describeCell, encodePomaToolsSnapshot, gridEnergyLimit, gridState, hexLayout,
  gridTextMoves, importPomaToolsForPair, pomaToolsLinkFor, pruneSelection, toggleCell, validateGrid, type GridPair,
} from "../../shared/sync-grid.mjs";
import { findBattlePlannerRoot } from "./battleplanner-root.mjs";

const root = findBattlePlannerRoot();
const pairsDir = join("public", "battle-data", "pairs");
const hasData = Boolean(root) && existsSync(pairsDir);
const skip = hasData ? false : "needs a BattlePlanner checkout and npm.cmd run battle:data";
const engineGrid = root ? await import(pathToFileURL(join(root, "src", "engine", "grid.ts")).href) : null;
const enginePoma = root ? await import(pathToFileURL(join(root, "src", "importers", "pomatools-link.ts")).href) : null;
const loadPair = (id: string) => JSON.parse(readFileSync(join(pairsDir, `${id}.json`), "utf8")) as GridPair & { rarity: number };

// Real PoMaTools links (BattlePlanner tests/pomatools-link.test.ts).
const CYNTHIA = "https://pomatools.site#/sync?data=_QEBAAJZhixgyAUAoAAAAADMzMzGAAAAZAAAAABkACgAKAAoACgAKAUACg4QCw";
const BALL_GUY = "https://pomatools.site#/sync?data=_QEBAAJk3GUgjAoAoADGhqvMzMzGAAAAZAAAAABkACgAKAAoACgAKBUDBAUtLzIzDxETAAwBAiAiJSQmIyg";
const dataOf = (link: string) => link.split("data=")[1];

/** Deterministic PRNG so failures reproduce. */
function rng(seed: number) {
  return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
}

test("energy limit matches the engine", { skip: !engineGrid && "no BattlePlanner checkout" }, () => {
  for (const ml of [1, 2, 3, 4, 5] as const) assert.equal(gridEnergyLimit(ml), engineGrid.gridEnergyLimit(ml));
});

test("validateGrid matches BattlePlanner validateGridSelection on random selections", { skip }, () => {
  const ids = readdirSync(pairsDir).slice(0, 120).map((f) => f.replace(/\.json$/, ""));
  const rand = rng(7);
  let checked = 0;
  for (const id of ids) {
    const pair = loadPair(id);
    if (!pair.grid.length) continue;
    for (let n = 0; n < 6; n++) {
      const ml = (1 + Math.floor(rand() * 5)) as 1 | 2 | 3 | 4 | 5;
      const picked = pair.grid.filter(() => rand() < 0.3).map((c) => c.cellId);
      assert.deepEqual(validateGrid(pair, picked, ml), engineGrid.validateGridSelection(pair, picked, ml), `${id} ML${ml}`);
      checked++;
    }
  }
  assert.ok(checked > 100);
});

test("toggleCell only builds selections the engine accepts", { skip }, () => {
  const ids = readdirSync(pairsDir).slice(0, 60).map((f) => f.replace(/\.json$/, ""));
  const rand = rng(11);
  for (const id of ids) {
    const pair = loadPair(id);
    if (!pair.grid.length) continue;
    const ml = (1 + Math.floor(rand() * 5)) as 1 | 2 | 3 | 4 | 5;
    let selection: number[] = [];
    for (let step = 0; step < 80; step++) {
      const cell = pair.grid[Math.floor(rand() * pair.grid.length)]!;
      const result = toggleCell(pair, selection, ml, cell.cellId);
      if (!result.changed) assert.ok(result.reason, "a refused toggle says why");
      selection = result.selection;
      const check = engineGrid.validateGridSelection(pair, selection, ml);
      assert.ok(check.valid, `${id} ML${ml} after toggling ${cell.cellId}: ${check.errors.join(" ")}`);
      assert.equal(gridState(pair, selection, ml).energy, check.energy);
    }
  }
});

test("removing a cell also removes cells only connected through it", () => {
  // Root (free) at (1,-1,0); a chain (2,-2,0) -> (3,-3,0).
  const pair: GridPair = { id: "1", grid: [
    { cellId: 1, abilityId: "a", energyCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 },
    { cellId: 2, abilityId: "a", energyCost: 2, requiredMoveLevel: 1, x: 2, y: -2, z: 0 },
    { cellId: 3, abilityId: "a", energyCost: 2, requiredMoveLevel: 1, x: 3, y: -3, z: 0 },
    { cellId: 4, abilityId: "a", energyCost: 70, requiredMoveLevel: 1, x: 1, y: 0, z: -1 },
    { cellId: 5, abilityId: "a", energyCost: 1, requiredMoveLevel: 3, x: 0, y: -1, z: 1 },
  ] };
  assert.equal(toggleCell(pair, [], 5, 3).reason, "Not next to an active cell");
  let s = toggleCell(pair, [], 5, 2).selection;
  s = toggleCell(pair, s, 5, 3).selection;
  assert.deepEqual(s, [2, 3]);
  assert.match(toggleCell(pair, s, 5, 4).reason ?? "", /Needs 70 energy; 66 left/);
  assert.equal(toggleCell(pair, s, 2, 5).reason, "Unlocks at move level 3");
  assert.equal(toggleCell(pair, s, 5, 1).reason, "Free cell: on while it is connected");
  // A free cell away from the center turns on, and connects others, only once a path reaches it (game data: a neighbour must be active).
  const island: GridPair = { id: "2", grid: [...pair.grid, { cellId: 9, abilityId: "a", energyCost: 0, requiredMoveLevel: 4, x: 4, y: -4, z: 0 },
    { cellId: 10, abilityId: "a", energyCost: 1, requiredMoveLevel: 1, x: 5, y: -5, z: 0 }] };
  assert.ok(!gridState(island, [], 5).active.has(9));
  assert.match(toggleCell(island, [], 5, 9).reason ?? "", /^Free, but not connected yet/);
  assert.equal(toggleCell(island, [], 5, 10).reason, "Not next to an active cell");
  assert.ok(gridState(island, [2, 3], 5).active.has(9));
  assert.ok(!gridState(island, [2, 3], 3).active.has(9));
  assert.deepEqual(toggleCell(island, [2, 3], 5, 10).selection, [2, 3, 10]);
  assert.deepEqual(pruneSelection(island, [10], 5), { selection: [], removed: [10] });
  assert.equal(toggleCell(island, [], 3, 9).reason, "Free, but unlocks at move level 4 (this grid is at 3)");
  const removed = toggleCell(pair, s, 5, 2);
  assert.deepEqual(removed.selection, []);
  assert.deepEqual(removed.removed, [2, 3]);
  // Pruning for a lower move level drops locked cells; over-budget drops the newest.
  assert.deepEqual(pruneSelection(pair, [2, 5, 3], 2), { selection: [2, 3], removed: [5] });
  assert.deepEqual(pruneSelection(pair, [2, 3, 4], 5).selection, [2, 3]);
});

test("PoMaTools: real links decode like BattlePlanner and re-encode byte for byte", { skip: !enginePoma && "no BattlePlanner checkout" }, () => {
  for (const link of [CYNTHIA, BALL_GUY]) {
    const mine = decodePomaToolsLink(link);
    const theirs = enginePoma.decodePomaToolsSnapshot(link);
    assert.equal(mine.length, theirs.length);
    mine.forEach((slot, i) => {
      const { luckySkillId, hasGear, state, ...shared } = slot!;
      assert.deepEqual(shared, theirs[i]);
      assert.ok(hasGear && state && luckySkillId !== undefined);
    });
    assert.equal(encodePomaToolsSnapshot(mine), dataOf(link));
  }
  assert.equal(decodePomaToolsLink(BALL_GUY)[0]!.luckySkillId, 13010603); // Critical Strike 3
});

test("PoMaTools: a build's link round-trips through both decoders", { skip }, () => {
  const pair = loadPair("10282100000"); // Sygna Suit Ball Guy
  const imported = importPomaToolsForPair(BALL_GUY, pair);
  assert.ok(engineGrid.validateGridSelection(pair, imported.cellIds, 5).valid);
  const link = pomaToolsLinkFor(pair, imported.cellIds, { level: 200, potential: 20, moveLevel: 5, superawakening: 5, isEx: true, exRoleUnlocked: true, luckySkillId: 13010603 });
  const back = enginePoma.decodePomaToolsSnapshot(link)[0];
  assert.equal(back.trainerId, pair.id);
  assert.equal(back.moveLevel, 5);
  assert.equal(back.superawakeningLevel, 5);
  assert.equal(back.potential, 20);
  assert.equal(back.exRoleEnabled, true);
  // The link lists the free cells too (PoMaTools shows only listed cells as on); a build keeps just the paid ones.
  const free = pair.grid.filter((c) => c.energyCost === 0).map((c) => c.cellId);
  assert.ok(free.length > 0 && !imported.cellIds.some((id) => free.includes(id)));
  assert.deepEqual([...back.selectedGridIndices].sort(), [...enginePoma.decodePomaToolsSnapshot(BALL_GUY)[0].selectedGridIndices].sort());
  assert.deepEqual(back.selectedGridIndices, cellIdsToPomaIndices(pair, [...free, ...imported.cellIds]));
  assert.deepEqual(importPomaToolsForPair(link, pair).cellIds, imported.cellIds);
  assert.equal(decodePomaToolsLink(link)[0]!.luckySkillId, 13010603);
  // Move level 3, no superawakening.
  const low = enginePoma.decodePomaToolsSnapshot(pomaToolsLinkFor(pair, [], { moveLevel: 3 }))[0];
  assert.equal(enginePoma.decodePomaToolsSnapshot(pomaToolsLinkFor(pair, [], { isEx: true, potential: 0 }))[0].potential, 20);
  assert.equal(low.moveLevel, 3);
  assert.equal(low.superawakeningLevel, 0);
  assert.throws(() => importPomaToolsForPair(CYNTHIA, pair), /none of them/);
  assert.throws(() => decodePomaToolsLink("https://pomatools.site#/sync?data=AAAA"), /Unsupported/);
});

test("layout and cell text", { skip }, () => {
  const pair = loadPair("10000800000") as GridPair & { moves: Array<{ id: number; name: string }> };
  const layout = hexLayout(pair.grid, 30);
  assert.equal(layout.points.length, pair.grid.length);
  const centres = new Set(layout.points.map((p) => `${p.cx.toFixed(1)},${p.cy.toFixed(1)}`));
  assert.equal(centres.size, pair.grid.length, "no two cells overlap");
  for (const p of layout.points) {
    assert.ok(p.cx >= layout.minX && p.cx <= layout.minX + layout.width);
    assert.ok(p.cy >= layout.minY && p.cy <= layout.minY + layout.height);
  }
  const passives = new Map([[11010201, { name: "Critical Strike 1", description: "Raises crits." }]]);
  assert.deepEqual(describeCell({ kind: "stat-add", stat: "attack", value: 5 }, pair.moves, passives).lines, ["Atk", "+5"]);
  assert.equal(describeCell({ kind: "move-power-add", moveId: 34, value: 25 }, pair.moves, passives).title, "Body Slam: power +25");
  const effect = describeCell({ kind: "additional-move-effect", moveId: 34, passiveSkillId: 11010201 }, pair.moves, passives);
  assert.equal(effect.kind, "effect");
  assert.equal(effect.detail, "Raises crits.");
  assert.equal(describeCell(undefined, [], passives).kind, "other");
});

test("every move a grid names has its real name", { skip }, () => {
  const { gridAbilities, moveNames } = JSON.parse(readFileSync(join("public", "battle-data", "mechanics.json"), "utf8"));
  const mechanics = new Map(gridAbilities.map((g: { abilityId: string; mechanic: unknown }) => [g.abilityId, g.mechanic]));
  for (const file of readdirSync(pairsDir)) {
    const pair = loadPair(file.replace(/\.json$/, "")) as GridPair & { moves: Array<{ id: number; name: string }>; syncMove: { id: number; name: string } | null };
    const moves = gridTextMoves(pair, moveNames);
    for (const cell of pair.grid) assert.doesNotMatch(describeCell(mechanics.get(cell.abilityId) as never, moves, new Map()).title, /Move \d/, `${pair.displayName} ${cell.cellId}`);
    if (pair.id === "10365000000") assert.ok(pair.grid.some((c) => describeCell(mechanics.get(c.abilityId) as never, moves, new Map()).title === "Glorious Thunder: power +500"));
  }
});

test("an Academy pair picks at most three cells that teach a move", { skip }, () => {
  const victor = loadPair(readdirSync(pairsDir).map((f) => f.replace(/\.json$/, "")).find((id) => (loadPair(id) as { trackerPairId?: string }).trackerPairId === "157|0892|2")!);
  const lessons = victor.grid.filter((c) => c.learnsMoveId !== undefined);
  assert.equal(lessons.length, 8);
  let selection: number[] = [];
  assert.ok(!lessons.some((c) => gridState(victor, [], 5).active.has(c.cellId)), "none is on by itself");
  for (let n = 0; n < 3; n++) selection = toggleCell(victor, selection, 5, lessons.find((c) => gridState(victor, selection, 5).addable.has(c.cellId))!.cellId).selection;
  assert.equal(selection.length, 3);
  assert.equal(gridState(victor, selection, 5).addable.size, 0);
  const four = [...selection, lessons.find((c) => !selection.includes(c.cellId))!.cellId];
  assert.equal(validateGrid(victor, four, 5).valid, false);
  assert.ok(validateGrid(victor, pruneSelection(victor, four, 5).selection, 5).valid);
});
