// The rotation timeline: which actions share a row, what each action spent and changed, and the sync countdown.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import type { SessionBattle, SessionEnemy } from "@battleplanner/engine";
import { effectIcons } from "../../src/lib/effect-icons";
import { playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { luckOdds, luckText, readRecipe, recipeOf } from "../../src/lib/rotation-replay";
import { effectText, enemyEffects, followRows, moveStep, nextPlace, rowRanges, rowsInBattle, rowSteps, shiftToRow, spentEffects, stateLines, syncCountdownReasons, timelineOf, toggleRow, turnChanges, usualRows, type Effect, type RowStep } from "../../src/lib/rotation-rows";
import { skip, testKit } from "./engine-test-kit";
import { starterRotations } from "./starter-rotations";

/** "aK": the first sync of an Arc Suit pair. "sL F! C": Leaf's sync, then Florian, who makes all enemies flinch (? = through a passive; 1 after it = only the enemy whose attack was due; "!-" = the countdown wasn't at 0 before it), then Carmine; "-" is no action. */
const steps = (text: string): RowStep[] => text.split(" ").filter(Boolean).map((w) => ({ action: w !== "-", sync: /^[sa]/.test(w), busy: w.startsWith("a"), actor: w.replace(/^[sa]|[!?]1?-?$/g, ""), flinch: w.includes("!") ? "move" : w.includes("?") ? "passive" : null, one: w.includes("1"), late: w.length > 1 && w.endsWith("-") }));

test("a row holds one move of each pair, and a sync move starts the next one", () => {
  assert.deepEqual(usualRows(steps("A B sA A B C sA A B")), { starts: [2, 6], lost: [] });
  assert.deepEqual(usualRows(steps("sA A B C A")), { starts: [4], lost: [] });
  assert.deepEqual(usualRows(steps("A A A")), { starts: [1, 2], lost: [] }, "no pair moves twice before the enemies do");
  assert.deepEqual(usualRows(steps("A B - C A")), { starts: [4], lost: [] }, "HP and form changes take no action");
  assert.deepEqual(usualRows([]), { starts: [], lost: [] });
});

test("Ryan's 3-ticket Bug rotation gets the rows he wrote", () => {
  // Leaf, Florian, Carmine. His sync alone goes with the row after it, and so does the move alone after "florian sync, paldea circle".
  const rows = ["L F C", "F", "sF L C F", "C", "sC L F", "L F C", "sL F C", "C F", "sF C F", "F C L", "sF C L F"];
  const all = rows.map((r) => r.split(" ").length), order = steps(rows.join(" "));
  assert.deepEqual(rowRanges(usualRows(order).starts, order.length).map(([from, to]) => to - from), all);
});

test("when all enemies flinch, one attack is lost and the row goes on, but not for the pair that did it", () => {
  assert.deepEqual(usualRows(steps("sJ H J! H sR R")), { starts: [], lost: [3] });
  assert.deepEqual(usualRows(steps("A B C! C")), { starts: [3], lost: [] });
  assert.deepEqual(usualRows(steps("A B C? C")), { starts: [], lost: [3] }, "a flinch from its passive (Staggering) lets it go on");
  assert.deepEqual(usualRows(steps("A B C! C A B C")), { starts: [3], lost: [6] }, "a trainer move doesn't use up the flinch");
});

test("when the enemy flinches whose attack is due, that attack is lost too, and Staggering lets the same pair go on", () => {
  assert.deepEqual(usualRows(steps("L C R!1 L C R")), { starts: [5], lost: [3] });
  assert.deepEqual(usualRows(steps("L C R?1 L C R L")), { starts: [6], lost: [3] });
  assert.deepEqual(usualRows(steps("L P?1 sL L D P L")), { starts: [6], lost: [2] }, "a sync move right after it");
  assert.deepEqual(usualRows(steps("L C R!1 R L C L")), { starts: [3, 6], lost: [] }, "the pair that is held up waits for another enemy, which uses it up");
});

test("after a flinch without Staggering a sync move needs a countdown that was at 0 before it", () => {
  assert.deepEqual(usualRows(steps("L C R! sL L C")), { starts: [], lost: [3] });
  assert.deepEqual(usualRows(steps("L C R!- sL L C")), { starts: [3], lost: [] });
  assert.deepEqual(usualRows(steps("L C R!1- sL L C")), { starts: [3], lost: [] });
  assert.deepEqual(usualRows(steps("L C R!- L sC C")), { starts: [4], lost: [3] });
  assert.deepEqual(usualRows(steps("L C R?1- sL L C R")), { starts: [], lost: [3] });
});

test("the rows of a played battle follow the enemy that flinched", { skip }, async () => {
  // Lusamine, Perrin with Staggering 4 on Head Smash, Drayton.
  const { engine, mechanics, loadPair } = await testKit(), ids = ["10120110000", "10338000000", "10360000000"], pairs = await Promise.all(ids.map((id) => loadPair(id)));
  const session = engine.startSession({ builds: pairs.map((pair) => ({ pair, moveLevel: 5, selectedGridCellIds: pair.id === ids[1] ? [1033800004, 1033800046, 1033800049, 1033800010] : [], gear: { attack: 0, specialAttack: 0 } })), lookup: mechanics,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] }, opponentCount: 3, weaknessTypeId: 13, syncCountdown: 2, syncBuffRanks: 0, enforceGauge: false, enemyPace: 1 } as never);
  const opening = (flinch: boolean) => [/Power Gem/, /^Head Smash/, null].reduce((s, label) => {
    const preview = engine.previewAction(s, s.actions.find((a) => (label ? a.kind !== "sync" && label.test(a.label) : a.kind === "sync" && a.actorPairId === ids[0]))!);
    return engine.commitAction(s, preview, { selected: preview.outcomes.filter((o) => !o.optional || (flinch && /flinch/i.test(o.label))).map((o) => o.id) });
  }, session);
  const rows = (flinch: boolean) => { const s = opening(flinch); return usualRows(rowSteps(s, s.history.map((turn) => ({ kind: "action", turn })))); };
  assert.deepEqual([rows(false), rows(true)], [{ starts: [2], lost: [] }, { starts: [], lost: [2] }]);
});

test("the engine and the rows agree on a sync move after Pebbly Rock Slide", { skip }, async () => {
  const { engine, mechanics, loadPair } = await testKit(), ids = ["10120110000", "10338000000", "10360000000"], pairs = await Promise.all(ids.map((id) => loadPair(id)));
  const turns = (syncCountdown: number) => {
    const session = engine.startSession({ builds: pairs.map((pair) => ({ pair, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } })), lookup: mechanics,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] }, opponentCount: 3, weaknessTypeId: 13, syncCountdown, syncBuffRanks: 0, enforceGauge: false, enemyPace: 1 } as never);
    const s = [/^Stealth Rock/, /^Pebbly/, null].reduce((at, label) => {
      const preview = engine.previewAction(at, at.actions.find((a) => (label ? a.kind !== "sync" && label.test(a.label) : a.kind === "sync" && a.actorPairId === ids[0]))!);
      return engine.commitAction(at, preview, { selected: preview.outcomes.filter((o) => !o.optional).map((o) => o.id) });
    }, session);
    const since = s.history.map((t) => t.before.enemyClock!.since);
    assert.deepEqual(usualRows(rowSteps(s, s.history.map((turn) => ({ kind: "action", turn })))), { starts: since.flatMap((t, i) => (t && !t.lost ? [i] : [])), lost: since.flatMap((t, i) => (t?.lost ? [i] : [])) });
    return [s.history[1]!.before.syncCountdown, s.history[2]!.before.syncCountdown, since[2]!.lost];
  };
  // The pairs' passives take two off at the start. The countdown is at 0 before Pebbly Rock Slide, or gets there with it.
  assert.deepEqual([turns(3), turns(4)], [[0, 0, true], [1, 0, false]]);
});

test("an Arc Suit pair can't queue a move right after its first sync, the other pairs can", () => {
  assert.deepEqual(usualRows(steps("sK R B K")), { starts: [], lost: [] });
  assert.deepEqual(usualRows(steps("aK R B K sK K")), { starts: [3, 4], lost: [] });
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
  assert.deepEqual(followRows([3], steps("A B C sA A B"), true), [3]);
  assert.deepEqual(followRows([3], steps("A B C sA A B C A"), true), [3, 7]);
  assert.deepEqual(followRows([3], steps("A B C A sA"), true), [3, 4]);
  assert.deepEqual(followRows([3, 5], steps("A B C sA A"), false), [3]);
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
const runs = () => rotationsForLeader({ id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Grass" }] } as never, 1, [], starterRotations()).find((e) => e.name === "Electric conga")!.runs;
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

test("a second use counts on MP Refresh and says so", { skip }, async () => {
  const names = (run: Awaited<ReturnType<typeof play>>["run"]) => run.played.map((s) => s.label.replace(/ →.*/, ""));
  const opener = (await play(0)).run;
  assert.equal(names(opener).filter((n) => n === "Glory of Leadership!").length, 2);
  assert.deepEqual(opener.steps.map((s) => s.luck).filter((l) => l.length), [["30% chance: MP +1"]]);
  assert.ok(opener.steps.every((s) => s.status === "done"));
  // The next runs don't: Juliana's Stellar Shine! stands where Hilbert's second A Path to Victory! would need a refresh.
  const plain = (await play(1)).run;
  assert.ok(names(plain).includes("Stellar Shine!") && plain.steps.every((s) => !s.luck.length && s.status === "done"));
});

test("in the repeat the flinch keeps the row going, and the last hit uses the boosts and the Break", { skip }, async () => {
  const { timeline } = await play(1);
  // Juliana made them flinch, so the pair's Stellar Shine! waits for a trainer move of theirs; then the lost attack lets Red sync and attack at once.
  assert.deepEqual(timeline.rows.map((r) => r.steps.length), [3, 3, 3]);
  assert.deepEqual(timeline.rows[2]!.steps.map((s) => s.lostBefore), [false, true, false]);
  const spent = text(spentEffects(timeline.rows[2]!.steps[2]!.turn!));
  assert.match(spent[0]!, /^SMUN \d+$/);
  assert.equal(spent[1], "Sp. Break");
  const enemies = text(timeline.rows[2]!.state.find((l) => l.side === "enemies")!.effects);
  assert.ok(enemies.includes("Sp. Break") && enemies.includes("Paralyzed") && !enemies.includes("Flinching"));
});

test("rows set by hand are saved with the rotation", { skip }, async () => {
  const { run } = await play(0);
  const read = (rows?: number[]) => readRecipe(JSON.parse(JSON.stringify(recipeOf(run.session, {}, { rows }))))!.rows;
  assert.deepEqual(read([3, 5, 99]), [3, 5]);
  assert.deepEqual(read([]), []);
  assert.equal(read(), undefined);
});

test("weather, terrain and zone say how long they last in all, also when they are set again", () => {
  const battle = (...fields: object[]) => ({ pairStates: {}, fields }) as never;
  const zone = (totalDurationSeconds: number, variant = "normal") => ({ kind: "zone", id: "Rock Zone", side: "allies", variant, totalDurationSeconds, remainingDurationSeconds: 1 });
  const change = (before: never, after: never) => turnChanges({ action: { kind: "sync", actorPairId: "a" }, before, after, enemiesBefore: [], enemiesAfter: [], perEnemy: [] } as never, []).flatMap((l) => l.effects.map((e) => `${effectText(e)}${e.ended ? " ended" : ""}`));
  assert.deepEqual(change(battle(), battle(zone(80))), ["Rock Zone 1m 20s"]);
  assert.deepEqual(change(battle(zone(50)), battle(zone(110))), ["Rock Zone 1m 50s"]);
  assert.deepEqual(change(battle(zone(90)), battle(zone(120))), ["Rock Zone 2m"]);
  assert.deepEqual(change(battle(zone(80)), battle(zone(80))), []);
  assert.deepEqual(change(battle(zone(80)), battle(zone(50, "ex"))), ["EX Rock Zone 50s", "Rock Zone ended"]);
  assert.deepEqual(change(battle(), battle({ kind: "weather", id: "sun", side: "opponents" })), ["sun"]);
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
  assert.equal(icon("rebuff", "Stellar Rebuff", -3, 19), "images/field/rebuffd_stellar.png");
  assert.equal(icon("special-defense", "Sp. Def", -6), "images/stats/lower_spdef.png");
  assert.equal(icon("field", "EX Electric Terrain"), "images/field/terrain_electric.png");
  assert.equal(icon("field", "Normal Zone"), "images/field/zone_normal.png");
  assert.equal(icon("status", "Flinching"), "images/interference_flinch.png");
  assert.equal(icon("seun", "SEUN"), "");
});

test("Terapagos's Stellar rebuff, which is none of the 18 types, has its name and icon", () => {
  const [rebuff] = enemyEffects({} as SessionBattle, { conditions: [], typeRebuffRanks: { 19: -3 } } as unknown as SessionEnemy);
  assert.equal(rebuff!.label, "Stellar Rebuff");
  assert.match(effectIcons(rebuff!)[0]!, /rebuffd_stellar\.png$/);
});
