// The rotation timeline: which actions share a row, what each action spent and changed, and the sync countdown.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { SessionEnemy } from "@battleplanner/engine";
import { effectIcon } from "../../src/lib/effect-icons";
import { playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe, recipeOf } from "../../src/lib/rotation-replay";
import { effectText, rowRanges, spentEffects, stateLines, syncCountdownReasons, timelineOf, toggleRow, turnChanges, usualRows, type Effect, type RowStep } from "../../src/lib/rotation-rows";
import { skip, testKit } from "./engine-test-kit";

const steps = (text: string): RowStep[] => [...text].map((c) => ({ action: c !== "-", sync: c === "S", flinch: c === "F" }));

test("a row holds a quad queue at most, and a sync move starts the next one", () => {
  assert.deepEqual(usualRows(steps("mmSmmmSmm")), { starts: [2, 6], lost: [] });
  assert.deepEqual(usualRows(steps("Smmmm")), { starts: [4], lost: [] });
  assert.deepEqual(usualRows(steps("mmmmm")), { starts: [4], lost: [] });
  assert.deepEqual(usualRows(steps("mm-mmm")), { starts: [5], lost: [] }, "HP and form changes take no action");
  assert.deepEqual(usualRows([]), { starts: [], lost: [] });
});

test("when all enemies flinch, one attack is lost and the row goes on", () => {
  assert.deepEqual(usualRows(steps("SmFmSm")), { starts: [], lost: [4] });
  assert.deepEqual(usualRows(steps("SmFmSmmmSm")), { starts: [8], lost: [4] });
});

test("rows can be split and joined by hand", () => {
  assert.deepEqual(rowRanges([6, 2, 2, 0, 99], 9), [[0, 2], [2, 6], [6, 9]]);
  assert.deepEqual(rowRanges([], 0), []);
  assert.deepEqual(toggleRow([2, 6], 4), [2, 4, 6]);
  assert.deepEqual(toggleRow([2, 6], 2), [6]);
});

test("enemies are named together only where they share an effect", () => {
  const enemy = (id: string, specialDefenseRank: number, conditions: string[]) => ({ id, label: id, conditions, defenseRank: -1, specialDefenseRank, attackRank: 0, specialAttackRank: 0, typeRebuffRanks: {} }) as unknown as SessionEnemy;
  const battle = { pairStates: {}, fields: [] } as never;
  const lines = (list: SessionEnemy[]) => stateLines({ battle, enemies: list }, { battle, enemies: list }, []).map((l) => `${l.who}: ${l.effects.map((e) => effectText(e)).join(", ")}`);
  assert.deepEqual(lines([enemy("c", -2, []), enemy("l", -2, []), enemy("r", -2, [])]), ["all: Sp. Def −2, Def −1"]);
  assert.deepEqual(lines([enemy("c", -6, []), enemy("l", -2, []), enemy("r", -2, ["Burned"])]), ["all: Def −1", "center: Sp. Def −6", "sides: Sp. Def −2", "r: Burned"]);
});

/* ---------- the electric conga, in Ryan's order ---------- */
const unit = (position: string, hp: number) => ({ position, hp, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300, weakness: "Grass", focus: null, passives: [], adjustments: [], damageReduction: null });
const context = { battles: [{ circuit: 9, slot: 1, rule: null, units: [unit("center", 1e8), unit("sides", 5e7)] }], slot: 1, circuit: 9, leaderType: "Grass", cheer: false, ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }],
  catalog: { byId: new Map() }, access: { builds: [], memberIds: new Map(), mySlug: null, gearSets: [], teamGear: [], gearError: "" } } as unknown as MaxContext;
const runs = () => rotationsForLeader({ id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Grass" }] } as never, 1, [], []).find((e) => e.name === "Electric conga")!.runs;
const play = async (which: number) => {
  const run = await playAtMax(runs()[which]!, context, await testKit());
  return { run, timeline: timelineOf(run.session, run.played.map((s, i) => ({ kind: s.kind, turn: run.steps[i]!.turn, damage: run.steps[i]!.damage }))) };
};
const text = (effects: Parameters<typeof effectText>[0][]) => effects.map((e) => effectText(e));

test("the opener's rows and sync countdown follow Ryan's queues", { skip }, async () => {
  const { run, timeline } = await play(0);
  assert.deepEqual(timeline.rows.map((r) => r.steps.length), [2, 4, 3]);
  assert.equal(timeline.start.countdown.to, 2);
  assert.equal(timeline.start.countdown.reasons.filter((r) => r.name.startsWith("Head Start")).reduce((s, r) => s + r.less, 0), 7);
  assert.deepEqual(timeline.rows.map((r) => r.countdown), [[2, 0], [0, 6, 0], [0, 6, 4]]);
  assert.deepEqual(timeline.rows.map((r) => r.buffs), [[0, 0], [0, 2], [2, 5]]);
  assert.deepEqual(syncCountdownReasons(timeline.rows[1]!.steps[0]!.turn!), [{ name: "Adrenaline 3", less: 3 }]);
  assert.deepEqual(text(spentEffects(timeline.rows[2]!.steps[2]!.turn!)), ["SMUN 7"]);
  const red = run.session.builds.find((b) => b.pair.trackerPairId.startsWith("084"))!.pair.id;
  assert.ok(text(timeline.rows[1]!.state.find((l) => l.who === red)!.effects).includes("SMUN 2"));
  assert.ok(!text(timeline.rows[2]!.state.find((l) => l.who === red)!.effects).some((t) => t.startsWith("SMUN")));
  const sync = turnChanges(timeline.rows[1]!.steps[0]!.turn!, run.session.builds.map((b) => b.pair.id));
  assert.deepEqual(sync.map((l) => [l.side, l.who, ...text(l.effects)]), [["pairs", "all", "SMUN +1"], ["enemies", "all", "Electric Rebuff −1", "Sp. Def −2", "Def −2"]]);
});

test("in the repeat the flinch keeps the row going, and the last hit uses the boosts and the Break", { skip }, async () => {
  const { timeline } = await play(1);
  assert.deepEqual(timeline.rows.map((r) => r.steps.length), [3, 6]);
  assert.deepEqual(timeline.rows[1]!.steps.map((s) => s.lostBefore), [false, false, false, false, true, false]);
  const spent = text(spentEffects(timeline.rows[1]!.steps[5]!.turn!));
  assert.match(spent[0]!, /^SMUN \d+$/);
  assert.equal(spent[1], "Sp. Break");
  const enemies = text(timeline.rows[1]!.state.find((l) => l.side === "enemies")!.effects);
  assert.ok(enemies.includes("Sp. Break") && enemies.includes("Paralyzed") && !enemies.includes("Flinching"));
});

test("rows set by hand are saved with the rotation", { skip }, async () => {
  const { run } = await play(0);
  const read = (rows?: number[]) => readRecipe(JSON.parse(JSON.stringify(recipeOf(run.session, {}, false, rows))))!.rows;
  assert.deepEqual(read([3, 5, 99]), [3, 5]);
  assert.deepEqual(read([]), []);
  assert.equal(read(), undefined);
});

test("effects wear the game's icons where there are some", () => {
  const icon = (icon: Effect["icon"], label: string, value: number | null = null, typeId?: number) => effectIcon({ key: "", full: "", signed: true, icon, label, value, ...(typeId ? { typeId } : {}) });
  assert.equal(icon("smun", "SMUN", 7), "images/category_special.png");
  assert.equal(icon("rebuff", "Electric Rebuff", -2, 4), "images/field/rebuffd_electric.png");
  assert.equal(icon("special-defense", "Sp. Def", -6), "images/stats/lower_spdef.png");
  assert.equal(icon("field", "EX Electric Terrain"), "images/field/terrain_electric.png");
  assert.equal(icon("field", "Normal Zone"), "images/field/zone_normal.png");
  assert.equal(icon("status", "Flinching"), "images/interference_flinch.png");
  assert.equal(icon("seun", "SEUN"), null);
});
