// The rotation timeline: which actions share a row, what each action spent and changed, and the sync countdown.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import type { SessionEnemy } from "@battleplanner/engine";
import { effectIcons } from "../../src/lib/effect-icons";
import { newBuild } from "../../src/lib/battle-builds";
import { playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { luckOdds, luckText, readRecipe, recipeOf } from "../../src/lib/rotation-replay";
import { effectText, followRows, moveStep, nextPlace, rowRanges, rowsInBattle, shiftToRow, spentEffects, stateLines, syncCountdownReasons, timelineOf, toggleRow, turnChanges, usualRows, type Effect, type RowStep } from "../../src/lib/rotation-rows";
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

test("a dragged step changes its row, and the order only when it passes another step", () => {
  // Rows 0 1 | 2 3 4 5 | 6 7 8
  const starts = [2, 6], same = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(moveStep(starts, 9, 2, { row: 0, at: 2 }), { order: same, starts: [3, 6] });
  assert.deepEqual(moveStep(starts, 9, 5, { row: 2, at: 0 }), { order: same, starts: [2, 5] });
  assert.deepEqual(moveStep(starts, 9, 8, { row: 3, at: 0 }), { order: same, starts: [2, 6, 8] }, "past the last row is a new one");
  assert.deepEqual(moveStep(starts, 9, 7, { row: 0, at: 0 }), { order: [7, 0, 1, 2, 3, 4, 5, 6, 8], starts: [3, 7] });
  assert.deepEqual(moveStep([1], 3, 0, { row: 1, at: 1 }), { order: [1, 0, 2], starts: [] }, "a row left empty is gone");
});

test("one place at a time, the enemies' attack counts as a place", () => {
  const starts = [2, 6];
  assert.deepEqual(nextPlace(starts, 9, 3, -1), { row: 1, at: 0 });
  assert.deepEqual(nextPlace(starts, 9, 2, -1), { row: 0, at: 2 });
  assert.deepEqual(nextPlace(starts, 9, 5, 1), { row: 2, at: 0 });
  assert.deepEqual(nextPlace(starts, 9, 6, 1), { row: 2, at: 1 });
  assert.deepEqual(nextPlace(starts, 9, 8, 1), { row: 3, at: 0 });
  assert.equal(nextPlace(starts, 9, 0, -1), null);
  assert.equal(nextPlace([2], 3, 2, 1), null);
});

test("in the timeline the steps between come along, so the order stays", () => {
  assert.deepEqual(shiftToRow([2, 6], 9, 3, 0), [4, 6]);
  assert.deepEqual(shiftToRow([2, 6], 9, 7, 0), [8]);
  assert.deepEqual(shiftToRow([2, 6], 9, 4, 2), [2, 4]);
  assert.deepEqual(shiftToRow([2, 6], 9, 8, 3), [2, 6, 8]);
  assert.deepEqual(shiftToRow([2, 6], 9, 5, 0), [6]);
  assert.deepEqual(shiftToRow([2, 6], 9, 4, 1), [2, 6]);
});

test("rows set by hand go on by the rule when steps are added", () => {
  assert.deepEqual(followRows([3], steps("mmmSmm"), true), [3]);
  assert.deepEqual(followRows([3], steps("mmmSmmmm"), true), [3, 7]);
  assert.deepEqual(followRows([3], steps("mmmmS"), true), [3, 4]);
  assert.deepEqual(followRows([3, 5], steps("mmmSm"), false), [3]);
});

test("steps that weren't possible are left out of the battle's rows", () => {
  assert.deepEqual(rowsInBattle([2, 4], [0, null, null, 1, 2]), [1, 2]);
  assert.deepEqual(rowsInBattle([1], [0, null]), []);
  assert.deepEqual(rowsInBattle([2, 6], [0, 1, 2, 3, 4, 5, 6]), [2, 6]);
});

test("chances are written out and multiplied", () => {
  assert.equal(luckText("Proc (30%): MP +1"), "30% chance: MP +1");
  assert.equal(luckOdds([{ luck: ["30% chance: MP +1"] }, { luck: [] }, { luck: ["50% chance: x"] }]), 0.15);
  assert.equal(luckOdds([{ luck: ["something"] }]), null);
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
const play = async (which: number, ctx = context) => {
  const run = await playAtMax(runs()[which]!, ctx, await testKit());
  return { run, timeline: timelineOf(run.session, run.played.map((s, i) => ({ kind: s.kind, turn: run.steps[i]!.turn, damage: run.steps[i]!.damage }))) };
};
const text = (effects: Parameters<typeof effectText>[0][]) => effects.map((e) => effectText(e));

test("the opener's rows and sync countdown follow Ryan's queues", { skip }, async () => {
  const { run, timeline } = await play(0);
  assert.deepEqual(timeline.rows.map((r) => r.steps.length), [2, 4, 4]);
  assert.equal(timeline.start.countdown.to, 2);
  assert.equal(timeline.start.countdown.reasons.filter((r) => r.name.startsWith("Head Start")).reduce((s, r) => s + r.less, 0), 7);
  assert.deepEqual(timeline.rows.map((r) => r.countdown), [[2, 0], [0, 6, 0], [0, 6, 3]]);
  assert.deepEqual(timeline.rows.map((r) => r.buffs), [[0, 0], [0, 2], [2, 5]]);
  assert.deepEqual(syncCountdownReasons(timeline.rows[1]!.steps[0]!.turn!), [{ name: "Adrenaline 3", less: 3 }]);
  assert.deepEqual(text(spentEffects(timeline.rows[2]!.steps[3]!.turn!)), ["SMUN 9"]);
  const red = run.session.builds.find((b) => b.pair.trackerPairId.startsWith("084"))!.pair.id;
  assert.ok(text(timeline.rows[1]!.state.find((l) => l.who === red)!.effects).includes("SMUN 2"));
  assert.ok(!text(timeline.rows[2]!.state.find((l) => l.who === red)!.effects).some((t) => t.startsWith("SMUN")));
  const sync = turnChanges(timeline.rows[1]!.steps[0]!.turn!, run.session.builds.map((b) => b.pair.id));
  assert.deepEqual(sync.map((l) => [l.side, l.who, ...text(l.effects)]), [["pairs", "all", "SMUN +1"], ["enemies", "all", "Electric Rebuff −1", "Sp. Def −2", "Def −2"]]);
});

test("second uses count on MP Refresh and say so", { skip }, async () => {
  const names = (run: Awaited<ReturnType<typeof play>>["run"]) => run.played.map((s) => s.label.replace(/ →.*/, ""));
  const opener = (await play(0)).run;
  assert.equal(names(opener).filter((n) => n === "Glory of Leadership!").length, 2);
  assert.deepEqual(opener.steps.map((s) => s.luck).filter((l) => l.length), [["30% chance: MP +1"]]);
  assert.ok(opener.steps.every((s) => s.status === "done"));
  // Hilbert's second A Path to Victory! needs the refresh cell in his grid (1002000142); without it Juliana uses Stellar Shine!.
  const plain = (await play(1)).run;
  assert.ok(names(plain).includes("Stellar Shine!") && plain.steps.every((s) => !s.luck.length));
  const build = { ...newBuild("067|0642", null, "Gym"), isDefault: true, gridCellIds: [115, 116, 119, 122, 124, 108, 111, 113, 139, 142, 126, 127, 130, 112].map((n) => 1002000000 + n) };
  const refreshed = (await play(1, { ...context, access: { ...context.access, builds: [build] } })).run;
  assert.equal(names(refreshed).filter((n) => n === "A Path to Victory!").length, 2);
  assert.equal(luckOdds(refreshed.steps), 0.3);
  assert.ok(refreshed.steps.every((s) => s.status === "done") && refreshed.total > plain.total * 1.05);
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
  const icon = (icon: Effect["icon"], label: string, value: number | null = null, typeId?: number, kinds?: string[]) => effectIcons({ key: "", full: "", signed: true, icon, label, value, ...(typeId ? { typeId } : {}), ...(kinds ? { kinds } : {}) }).map((src) => src.replace("https://pomasters.github.io/SyncPairsTracker/", "")).join(" ");
  const own = (...files: string[]) => { for (const f of files) assert.ok(existsSync(`public/effect-icons/${f}.png`), f); return files.map((f) => `/effect-icons/${f}.png`).join(" "); };
  assert.equal(icon("smun", "SMUN", 7), own("boost_special"));
  assert.equal(icon("pmun", "PMUN", 7), own("boost_physical"));
  assert.equal(icon("syncmun", "Sync MUN", 7), own("boost_sync"));
  assert.equal(icon("circle", "Kanto Circle", null, undefined, ["Physical", "Special", "Defensive"]), own("circle_physical", "circle_special", "circle_defensive"));
  assert.equal(icon("reduction", "Special DR"), own("reduction_special"));
  assert.equal(icon("reduction", "Enemy Physical DR"), own("reduction_physical"));
  assert.equal(icon("reduction", "Move Gauge Acceleration"), own("gauge_acceleration"));
  assert.equal(icon("rebuff", "Electric Rebuff", -2, 4), "images/field/rebuffd_electric.png");
  assert.equal(icon("special-defense", "Sp. Def", -6), "images/stats/lower_spdef.png");
  assert.equal(icon("field", "EX Electric Terrain"), "images/field/terrain_electric.png");
  assert.equal(icon("field", "Normal Zone"), "images/field/zone_normal.png");
  assert.equal(icon("status", "Flinching"), "images/interference_flinch.png");
  assert.equal(icon("seun", "SEUN"), "");
});
