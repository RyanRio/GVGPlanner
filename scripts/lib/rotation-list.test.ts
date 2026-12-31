// The Rotations tab: which rotations a leader has, what they need, and their damage at full investment.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import type { AttackChain } from "../../src/lib/attack-chains-data";
import { readPlay, type AttemptPlay } from "../../src/lib/attempt-play";
import { chainsWith, otherUses, partLines, partsOnlyIn } from "../../src/lib/rotation-parts";
import { battleFolderName, battlesOfRotations, folderPath, rotationTree } from "../../src/lib/rotation-tree";
import { folderCircuits, memberFolders, rotationFolders, rotationType, rotationTypes } from "../../shared/rotation-folders.mjs";
import { newBuild } from "../../src/lib/battle-builds";
import { maxSlot, playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { damageOf, rankedRun, setupPays } from "../../src/lib/max-runs";
import { pairsInRotations, rotationBuildsFor, sameSetup } from "../../src/lib/rotation-builds";
import { clearVerdict, damagePerTicket, isNeutral, latestVersions, lineOf, onePerRotation, rotationsForLeader, runNeeds, runsToClear, teamHasPairs, usesTeam, type EnemyFigure } from "../../src/lib/rotation-list";
import { circuitOf, circuitRanges, isGeneral, isMeantFor, shownOn } from "../../src/lib/rotation-circuits";
import { rotationRecord } from "../../src/lib/rotation-record";
import { readRecipe, recipeOf } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { TeamTemplate } from "../../src/lib/team-planning";
import type { GymChallenge, PairCatalog } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";
import { starterRotations } from "./starter-rotations";

const kit = skip ? null : await testKit();
const RED = "084|0025|2", HILBERT = "067|0642", BLUE = "065|0145", BALL_GUY = "165|0101", KIERAN = "234|1019|2";
const challenge = { id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Grass" }, { slotNumber: 2, leaderName: "B", weaknessType: "Ice" }] } as unknown as GymChallenge;
const team = (id: string, pairs: string[], extra: Partial<TeamTemplate> = {}): TeamTemplate => ({ id, name: id, types: ["Grass"], challengeId: null, leaderSlot: null, purpose: "attack",
  slots: pairs.map((pairId) => ({ pairId, alternates: [] })) as TeamTemplate["slots"], estimates: {}, notes: "", ...extra });
const saved = (extra: Partial<SavedSimulation>): SavedSimulation => ({ id: "s", challengeId: "c", leaderSlot: 1, circuit: 4, teamId: null, memberId: null, pairIds: [BALL_GUY, KIERAN, RED], tickets: 1,
  name: "Mine", perEnemy: [], totalMax: 1, battlePlannerCommit: null, dataVersion: "", guestId: null, guestName: null, createdBy: "", createdAt: "", recipe: null, ...extra });
const starters = starterRotations();
const listed = (slot: number, own: SavedSimulation[] = [], teams: TeamTemplate[] = []) => rotationsForLeader(challenge, slot, teams, [...starters, ...own]);
const enemy = (mean: number, maxHp: number | null, extra: Partial<EnemyFigure> = {}): EnemyFigure => ({ label: "", mean, full: mean, min: mean, p25: mean, maxHp, ...extra });

test("a team has a rotation's pairs in any order and through alternates", () => {
  const t = team("t", [RED, "x", "y"]);
  t.slots[1]!.alternates = [HILBERT]; t.slots[2]!.alternates = [HILBERT, BLUE];
  assert.equal(teamHasPairs(t, [BLUE, HILBERT, RED]), true);
  assert.equal(teamHasPairs(t, [HILBERT, RED, RED]), false);
  assert.equal(teamHasPairs(t, [RED, HILBERT]), false);
});

test("leaders get their own rotations, and the ones that do the same everywhere", () => {
  const grass = listed(1, [saved({})], [team("conga", [KIERAN, BALL_GUY, RED])]);
  assert.deepEqual(grass.map((e) => e.name), ["Electric conga", "Grass conga", "Mine"]);
  assert.deepEqual(grass[0]!.runs.map((r) => r.label), ["First run", "Next runs"]);
  assert.ok(grass.slice(1).every((e) => e.runs[0]!.team?.id === "conga" && usesTeam(e, team("conga", [KIERAN, BALL_GUY, RED]))));
  assert.deepEqual(listed(2, [saved({})]).map((e) => e.name), ["Electric conga", "Grass conga"]);
  assert.deepEqual(rotationsForLeader(challenge, 1, [], []), []);
  // One for a type is only under its leaders, and one that stands alone has no run to pick.
  const alone = saved({ id: "g", challengeId: null, leaderSlot: null, recipe: { ...recipe(null), shared: { chain: "Prepared", run: "only", leaderType: "Ice", attackType: "Ice", note: "" } } });
  assert.deepEqual([1, 2].map((slot) => listed(slot, [alone]).filter((e) => e.name === "Prepared").map((e) => [e.anyLeader, e.runs.map((r) => r.label)])), [[], [[false, [""]]]]);
});

test("every rotation is in its type's folder, and in any of the gym's", () => {
  const shared = { attackType: "Electric" } as Parameters<typeof rotationType>[0];
  assert.equal(rotationType(shared, ["Grass"], "Grass"), "Electric");
  assert.equal(rotationType(null, ["Grass", "Fire", "Fire"], "Grass"), "Grass");
  assert.equal(rotationType(null, ["Ice", "Fire", "Fire"], "Grass"), "Fire");
  assert.equal(rotationType(null, ["Ice", "Fire", "Water"], "Grass"), "Other types");
  assert.equal(rotationType(null, [null, null, null], "Grass"), "Grass");
  const all = [...starters, saved({})], types = rotationTypes(all, { weaknessOf: (slot) => challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType, typeOf: (id) => (id === KIERAN ? "Grass" : "Electric") });
  // The ids are the ones of the list.
  assert.deepEqual([...types.keys()].sort(), listed(1, [saved({})]).map((e) => e.id).sort());
  const own = (name: string, rotations: string[], firstCircuit: number | null = null, lastCircuit = firstCircuit) => ({ id: name, name, firstCircuit, lastCircuit, rotations });
  assert.deepEqual(rotationFolders(types, [own("Z", []), own("Cheap", ["shared:Grass conga", "saved:s", "saved:old"], 4, 6)]).map((f) => [f.name, f.circuits, f.rotations.length]),
    [["Cheap", "C4 to C6", 2], ["Z", "", 0], ["Electric", "", 1], ["Grass", "", 2]]);
  assert.equal(folderCircuits(own("", [], 5)), "C5");
});

test("each member has a folder with what they play in the plan, also before anything is assigned", () => {
  const members = [{ id: "ash", name: "Ash" }, { id: "brock", name: "Brock" }, { id: "misty", name: "Misty" }];
  const rotations = [...starters, saved({ id: "a" }), saved({ id: "p1" }), saved({ id: "p2" })];
  const chains = [{ id: "both", attempts: [{ play: { rotation: "saved:p1", part: true as const } }, { play: { rotation: "saved:p2", part: true as const } }] }, { id: "other", attempts: [{ play: { rotation: "saved:p1", part: true as const } }] }, { id: "third", attempts: [{ play: { rotation: "saved:p2", part: true as const } }, { play: { rotation: "saved:a" } }] }];
  const conga = lineOf(starters.find((s) => s.recipe?.shared?.chain === "Grass conga")!);
  const cell = (leaderSlot: number, circuit: number, attempts: [string, AttemptPlay?][]) => ({ leaderSlot, circuit, attempts: attempts.map(([memberId, play]) => ({ memberId, play })) });
  const cells = [cell(1, 4, [["ash", { rotation: "saved:a" }], ["brock", { rotation: "saved:a#2" }], ["ash"]]), cell(1, 5, [["ash", { rotation: "saved:a" }], ["ash", { rotation: conga }]]),
    // Attacks that are only listed under a rotation with several, one that was deleted, one that is only described, and somebody who left.
    cell(2, 5, [["brock", { rotation: "saved:p1" }], ["ash", { rotation: "saved:p2" }]]), cell(2, 6, [["ash", { rotation: "saved:gone" }], ["gone", { rotation: "saved:a" }]])];
  const folders = memberFolders(members, cells, rotations, chains);
  assert.deepEqual(folders.map((f) => [f.name, f.rotations]), [["Ash", ["saved:a", "shared:Grass conga", "chain:both"]], ["Brock", ["saved:a", "chain:both", "chain:other"]], ["Misty", []]]);
  assert.deepEqual(folders[0]!.battles.get("saved:a"), [{ slot: 1, circuit: 4 }, { slot: 1, circuit: 5 }]);
  // Taken off the plan, it leaves the folder.
  assert.deepEqual(memberFolders(members, cells.slice(1, 2), rotations, chains).map((f) => f.rotations.length), [2, 0, 0]);
  // On the site they are in the folder of the plan's Gym Battle, with rotations filed under another one too.
  const homes = new Map([["saved:a", "5"], ["x", "6"]]), battles = [{ id: "6", name: "Pasio Gym Battle No. 6" }, { id: "5", name: "Pasio Gym Battle No. 5" }];
  const tree = rotationTree(battles, homes, new Map(), [], { battle: "6", members: folders });
  assert.deepEqual(folderPath(tree, "member-ash").map((f) => [f.name, f.battle, f.rotations.length]), [["Gym Battle 6", "6", 1], ["Members", "6", 4], ["Ash", "6", 3]]);
  assert.deepEqual(folderPath(tree, "member-misty").at(-1)!.rotations, []);
  assert.deepEqual(folderPath(rotationTree(battles, homes, new Map(), []), "member-ash"), [], "nobody who can't see the plan has them");
});

test("every Gym Battle has its folder with its types and the gym's own, and those for any leader stand apart", () => {
  const homes = new Map<string, string | null>([["a", "6"], ["b", "6"], ["c", null], ["d", "5"]]), types = new Map([["a", "Flying"], ["b", "Fairy"], ["c", "Grass"], ["d", "Rock"]]);
  const own = (id: string, rotations: string[]) => ({ id, name: id, firstCircuit: 9, lastCircuit: 9, rotations });
  const tree = rotationTree([{ id: "6", name: "Pasio Gym Battle No. 6" }, { id: "5", name: "Pasio Gym Battle No. 5" }], homes, types, [own("Tests", ["a", "gone"]), own("Empty", []), own("Both", ["a", "c", "d"])]);
  const text = (f: (typeof tree)[number]): string => `${f.name} ${f.rotations.length}${f.folders.length ? ` (${f.folders.map(text).join(", ")})` : ""}`;
  assert.deepEqual(tree.map(text), ["Gym Battle 6 2 (Fairy 1, Flying 1, Tests 1)", "Gym Battle 5 1 (Rock 1)", "Any Gym Battle 1 (Grass 1)", "Both 3 (Gym Battle 6 2, Gym Battle 5 2)", "Empty 0"]);
  assert.deepEqual(folderPath(tree, "battle:6/Flying").map((f) => [f.name, f.battle]), [["Gym Battle 6", "6"], ["Flying", "6"]]);
  assert.deepEqual(folderPath(tree, "Rock"), []);
  // One with several attacks is a rotation like the others.
  const withChain = rotationTree([{ id: "6", name: "Pasio Gym Battle No. 6" }, { id: "5", name: "Pasio Gym Battle No. 5" }], new Map([...homes, ["chain:x", "6"], ["chain:y", "5"]]), new Map([...types, ["chain:x", "Flying"], ["chain:y", "Rock"]]), [own("Tests", ["a", "chain:x"]), own("Chains", ["chain:y", "chain:deleted"])]);
  assert.deepEqual(withChain.map(text), ["Gym Battle 6 3 (Fairy 1, Flying 2, Tests 2)", "Gym Battle 5 2 (Rock 2, Chains 1)", "Any Gym Battle 1 (Grass 1)"]);
  assert.equal(battleFolderName("New Challenge (8/1/2026)"), "New Challenge (8/1/2026)");
});

test("an attack that is only a part of other rotations isn't listed on its own, and a change says where else it counts", () => {
  const chain = (id: string, ...plays: AttemptPlay[]) => ({ id, name: id, attempts: plays.map((play) => ({ play })) }) as unknown as AttackChain;
  const own = { steps: [], builds: ["a", "b", "c"].map((pairId) => ({ pairId, moveLevel: 5, gridCellIds: [], luckySkillId: null })), enemySetup: {}, tickets: 1 as const, teamId: null };
  const all = [chain("X", { rotation: "saved:1" }, { rotation: "saved:2", part: true }), chain("Y", { rotation: "saved:2" }, { rotation: "saved:3#2" }), chain("Z", { rotation: "saved:1", own })];
  assert.deepEqual([...partLines(all)], ["saved:2"]);
  assert.deepEqual(chainsWith(all, "saved:1").map((c) => c.id), ["X"]);
  assert.deepEqual(chainsWith(all, "saved:1", { changedToo: true }).map((c) => c.id), ["X", "Z"]);
  assert.deepEqual(chainsWith(all, "saved:3").map((c) => c.id), ["Y"]);
  assert.deepEqual(otherUses("saved:2", { chains: all, inside: "X", inPlan: [] }), ['"Y"']);
  assert.deepEqual(otherUses("saved:2", { chains: all.slice(0, 1), inside: "X", inPlan: [] }), []);
  assert.deepEqual(otherUses("saved:1", { chains: all, inside: "X", inPlan: ["Lear C9"] }), ["the battle plan (Lear C9)", "the list, as a rotation of its own"]);
  // What another one or the plan uses stays when this one is deleted, and so does what is listed on its own.
  assert.deepEqual(partsOnlyIn(all[0]!, all, () => false), []);
  assert.deepEqual(partsOnlyIn(all[0]!, all.slice(0, 1), () => false), ["saved:2"]);
  assert.deepEqual(partsOnlyIn(all[0]!, all.slice(0, 1), () => true), []);
  assert.deepEqual(readPlay({ rotation: "saved:2", part: true }), { rotation: "saved:2", part: true });
  assert.equal(readPlay({ own, part: true })!.part, undefined);
});

test("a rotation stays with the Gym Battle it was made for, whichever is picked", () => {
  const battle = (id: string, day: string, ...weak: string[]) => ({ id, name: id, createdAt: `2026-${day}T00:00:00Z`, leaders: weak.map((weaknessType, i) => ({ slotNumber: i + 1, leaderName: "", weaknessType })) }) as unknown as GymChallenge;
  const battles = [battle("5", "11-22", "Rock", "Fire"), battle("6", "12-23", "Rock", "Flying"), battle("7", "12-30", "Rock", "Fire")];
  const typed = (id: string, leaderType: string, day: string) => saved({ id, challengeId: null, leaderSlot: null, createdAt: `2026-${day}T00:00:00Z`, recipe: { ...recipe(null), shared: { chain: id, run: "only", leaderType, attackType: "Rock", note: "" } } });
  const rock = typed("rock", "Rock", "12-24"), later = { ...typed("rock2", "Rock", "12-31"), recipe: { ...rock.recipe!, line: "saved:rock" } };
  const homes = battlesOfRotations([later, rock, typed("fire", "Fire", "12-24"), typed("early", "Flying", "12-01"), typed("any", "any", "12-24"), typed("none", "Ice", "12-24"), saved({ id: "own", challengeId: "5" }), saved({ id: "lost", challengeId: "4" })], battles);
  assert.deepEqual(Object.fromEntries(homes), { "shared:rock": "6", "shared:fire": "5", "shared:early": "6", "shared:any": null, "saved:own": "5" });
  // Leader 1 of another Gym Battle is another leader.
  assert.deepEqual(rotationsForLeader(challenge, 1, [], [saved({}), saved({ id: "x", challengeId: "other" })]).map((e) => e.id), ["saved:s"]);
});

test("among all leaders a rotation for neutral damage stands where it is neutral, unless it does nothing there", () => {
  const weakness = (slot: number) => challenge.leaders[slot - 1]!.weaknessType;
  const [supereffective, neutral] = [1, 2].map((slot) => listed(slot).find((e) => e.name === "Grass conga")!);
  const own = rotationsForLeader(challenge, 1, [], [saved({})]).at(-1)!;
  const rows = (damage: number | null | undefined) => onePerRotation([{ entry: supereffective!, damage: 30 }, { entry: own, damage: 20 }, { entry: neutral!, damage }], weakness).map((r) => [r.entry.name, r.entry.slot]);
  assert.deepEqual(rows(10), [["Mine", 1], ["Grass conga", 2]]);
  assert.deepEqual(rows(0), [["Grass conga", 1], ["Mine", 1]]);
  assert.deepEqual([isNeutral(supereffective!, "Grass"), isNeutral(neutral!, "Ice"), isNeutral(own, "Ice")], [false, true, false]);
});

test("the builds a pair has in rotations, each once, and the gym's version of a shared one", () => {
  const list = () => rotationBuildsFor(RED, starters);
  assert.deepEqual(list().map((b) => b.rotations), [["Electric conga, first run", "Electric conga, next runs"], ["Grass conga, first run", "Grass conga, next runs"]]);
  assert.ok(list().every(({ build }) => build.pairId === RED && build.memberSlug === null && !build.isDefault && build.moveLevel === null && build.gridCellIds.length > 10));
  const cells = [...list()[1]!.build.gridCellIds].reverse(), luckySkillId = list()[1]!.build.luckySkillId;
  assert.equal(sameSetup(list()[1]!.build, { gridCellIds: cells, luckySkillId }), true);
  const builds = [{ pairId: RED, moveLevel: 5, gridCellIds: [1, 2], luckySkillId: 7 }];
  const edited = saved({ id: "e", name: "Grass conga, first run", recipe: { ...recipe("known:Grass conga, first run"), builds }, createdAt: at(1) }), mine = saved({ id: "m", recipe: { ...recipe(null), builds: [{ ...builds[0]!, gridCellIds: cells, luckySkillId }] }, createdAt: at(2) });
  assert.deepEqual(rotationBuildsFor(RED, [...starters, edited, mine]).map((b) => b.rotations), [["Electric conga, first run", "Electric conga, next runs"], ["Grass conga, first run"], ["Grass conga, next runs", "Mine"]]);
  // Kieran's grid is the player's own there.
  assert.deepEqual(rotationBuildsFor(KIERAN, starters), []);
});

const recipe = (line?: string | null) => ({ enemySetup: {}, steps: [], builds: [], found: false, ...(line === undefined ? {} : { line }) });
const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 4, minute)).toISOString();

test("saving a rotation again replaces it, and a copy stands on its own", () => {
  const all = [saved({ id: "a", recipe: recipe(null), createdAt: at(1) }), saved({ id: "b", name: "Renamed", recipe: recipe("saved:a"), createdAt: at(3) }), saved({ id: "x", recipe: recipe(null), createdAt: at(2) })];
  const own = listed(1, all).slice(2);
  assert.deepEqual(own.map((e) => [e.id, e.name, e.runs[0]!.saved!.id, e.runs[0]!.versions.length]), [["saved:a", "Renamed", "b", 2], ["saved:x", "Mine", "x", 1]]);
  assert.deepEqual(latestVersions(all).map((s) => s.id), ["b", "x"]);
  assert.equal(lineOf(all[1]!), "saved:a");
});

test("an edited run of a shared rotation shows inside it, under every leader it is for", () => {
  const first = "known:Electric conga, opener", pairIds = [BLUE, RED, HILBERT];
  // Made in one Gym Battle before shared rotations were in the database: it says which one it is of, not who it is for.
  const edit = saved({ id: "e", pairIds, tickets: 2, name: "Electric conga, first run", recipe: recipe(first), createdAt: at(5) });
  for (const slot of [1, 2]) {
    const [conga, ...rest] = listed(slot, [edit]);
    assert.deepEqual(conga!.runs.map((r) => [r.key, r.saved.id, r.tickets, r.versions.length, r.shared?.run]), [[first, "e", 2, 2, "first"], ["known:Electric conga, next runs", "Electric conga, next runs", 1, 1, "next"]]);
    assert.ok(rest.every((e) => !e.id.startsWith("saved:")));
  }
  assert.equal(lineOf({ ...edit, recipe: recipe() }), "saved:e");
});

test("editing a shared rotation keeps it for every Gym Battle, and a copy belongs to the leader", { skip }, async () => {
  const source = conga().runs[0]!, run = await playAtMax(source, context(), kit!);
  const origin = { slot: 1, circuit: 4, teamId: null, tickets: 1 as const, memberId: null, enemySetup: run.enemySetup };
  const record = (line: string | null, shared: typeof source.shared) => rotationRecord({ challengeId: "c", kit: kit!, session: run.session, origin, name: "x", line, shared });
  const edit = record(source.key, source.shared), copy = record(null, null);
  assert.deepEqual([edit.challengeId, edit.leaderSlot, copy.challengeId, copy.leaderSlot], [null, null, "c", 1]);
  const stored = (r: typeof edit) => readRecipe(JSON.parse(JSON.stringify((r.reference as { gvgplanner: unknown }).gvgplanner)))!;
  assert.deepEqual([stored(edit).shared, stored(edit).line], [source.shared, source.key]);
  assert.deepEqual([stored(copy).shared, stored(copy).line], [undefined, null]);
});

test("the gym's version of a shared run is what gets played", { skip }, async () => {
  const original = await playAtMax(conga().runs[0]!, context(), kit!);
  const stored = readRecipe(JSON.parse(JSON.stringify({ ...recipeOf(original.session, {}, { line: "known:Grass conga, first run", rows: [2] }), steps: original.played.slice(0, 4) })))!;
  const run = listed(1, [saved({ recipe: stored, createdAt: at(1) })]).find((e) => e.name === "Grass conga")!.runs[0]!;
  const edited = await playAtMax(run, context(), kit!);
  assert.deepEqual([edited.played.length, edited.rows, edited.steps.every((s) => s.status === "done")], [4, [2], true]);
  assert.ok(edited.total < original.total);
});

test("what a run needs is said in words", () => {
  assert.deepEqual(runNeeds({}, "Grass"), []);
  assert.deepEqual(runNeeds({ cheer: true, defenseRank: -6, rebuffRanks: 3, affected: true }, "Grass"),
    ["Needs a cheer (+50% power)", "Needs a setup run first, usually 1 ticket, that leaves the enemies with Def −6, a −3 Grass rebuff, and a status condition or interference"]);
  assert.deepEqual(runNeeds({ otherRebuffs: { 4: 2 } }, "Grass", { afterFirstRun: true }), ["Needs the enemies as the first run leaves them: with a −2 Electric rebuff"]);
  assert.deepEqual(runNeeds({ specialDefenseRank: -6, affected: true, conditions: ["Paralyzed"] }, "Grass", { freshShare: 0.8 }),
    ["Does more after a setup run, usually 1 ticket, that leaves the enemies paralyzed, with Sp. Def −6"]);
  assert.deepEqual(runNeeds({ conditions: ["Paralyzed"] }, "Grass", { freshShare: 1 }), ["Made for enemies that a setup run left paralyzed, but does as much here without one"]);
});

test("a run for prepared enemies is ranked with its setup ticket, or on fresh enemies when that is more", () => {
  const run = (total: number, fresh: number | null) => ({ total, figures: [], fresh: fresh === null ? null : { total: fresh, figures: [] } });
  const of = (total: number, fresh: number | null) => { const r = rankedRun(run(total, fresh), 3); return [r.total, r.tickets, r.setup]; };
  assert.deepEqual([of(105, 55), of(139, 111), of(90, null)], [[105, 4, "counted"], [111, 3, "skipped"], [90, 3, "none"]]);
});

test("runs to clear follow the slowest enemy, and a chain repeats its last run", () => {
  assert.equal(runsToClear([[enemy(10, 10), enemy(5, 20)]]), 4);
  assert.equal(runsToClear([[enemy(10, 100)], [enemy(30, 100)]]), 4);
  assert.equal(runsToClear([[enemy(10, 10), enemy(0, 20)]]), null);
  assert.equal(runsToClear([[enemy(100, 50)], [enemy(1, 50)]]), 1);
  assert.equal(clearVerdict([[enemy(10, 10)]]).text, "Clears in one run");
  assert.equal(clearVerdict([[enemy(9.9, 10, { full: 11, min: 8, p25: 9 })]]).kind, "maybe");
  assert.equal(clearVerdict([[enemy(5, 10)]]).text, "About 2 runs to clear");
  // The stage may be likelier to fall than the averages of one line of play say.
  assert.deepEqual([0.4, 0.6, 0.9].map((chance) => clearVerdict([[enemy(5, 10)]], chance).kind), ["short", "maybe", "clears"]);
  assert.equal(clearVerdict([[enemy(0, 10)]]).text, "No damage here");
  assert.equal(clearVerdict([[enemy(5, null)]]).kind, "none");
  assert.equal(damagePerTicket([{ total: 30, tickets: 3 }, { total: 20, tickets: 1 }]), 15);
});

/* ---------- against the engine ---------- */
const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300,
  weakness: "Grass", focus: null, passives: [], adjustments: [], damageReduction: null });
const battle = (circuit: number, scale: number) => ({ circuit, slot: 1, rule: null, units: [unit("center", 7_983_360 * scale), unit("sides", 3_991_680 * scale)] });
const context = (extra: Partial<MaxContext> = {}): MaxContext => ({ battles: [battle(4, 1), battle(9, 20)] as unknown as MaxContext["battles"], slot: 1, circuit: 4, leaderType: "Grass", cheer: false,
  ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 3, seconds: 150, syncBuff: 4 }], catalog: { byId: new Map() } as unknown as PairCatalog,
  access: { builds: [], memberIds: new Map(), mySlug: null, gearSets: [], teamGear: [], gearError: "" }, ...extra });
const conga = () => listed(1).find((e) => e.name === "Grass conga")!;

test("a shared rotation plays completely at full investment, and more with a cheer", { skip }, async () => {
  const [first, next] = conga().runs;
  const ctx = context({ circuit: 9 });
  const run = await playAtMax(first!, ctx, kit!);
  assert.ok(run.session.builds.every((b) => b.moveLevel === 5 && b.isEx && b.exRoleUnlocked && b.potential === 20));
  assert.ok(run.session.builds.some((b) => b.superawakeningLevel === 5));
  assert.ok(run.total > 5_000_000, String(run.total));
  assert.ok((await playAtMax(first!, { ...ctx, cheer: true }, kit!)).total > run.total * 1.1);
  const later = await playAtMax(next!, ctx, kit!);
  assert.ok(later.total > run.total);
  assert.equal(damageOf(conga(), (r) => (r.key === first!.key ? run : later)), (run.total + later.total) / 2);
  assert.equal(damageOf(conga(), (r) => (r.key === first!.key ? run : undefined)), undefined);
  assert.equal(damageOf(conga(), () => ({ error: "x" })), null);
});

test("a run made for prepared enemies also says what it does on fresh ones", { skip }, async () => {
  const [first, next] = conga().runs, ctx = context({ circuit: 9 });
  const plain = await playAtMax(first!, ctx, kit!), after = await playAtMax(next!, ctx, kit!);
  assert.deepEqual([plain.fresh, after.fresh], [null, null]);
  const enemySetup = { defenseRank: -6, specialDefenseRank: -6, rebuffRanks: 2, conditions: ["Badly Poisoned"] };
  const recipe = readRecipe(JSON.parse(JSON.stringify({ ...recipeOf(plain.session, enemySetup), steps: plain.played })))!;
  assert.deepEqual(recipe.enemySetup.conditions, ["Badly Poisoned"]);
  const run = await playAtMax({ ...first!, saved: saved({ recipe }) }, ctx, kit!);
  assert.ok(run.session.initialEnemies.every((e) => e.conditions.includes("Badly Poisoned") && e.specialDefenseRank === -6));
  assert.equal(run.fresh!.total, plain.total);
  assert.deepEqual(run.fresh!.figures, plain.figures);
  assert.ok(run.total > plain.total * 1.05);
  assert.deepEqual([setupPays(run), setupPays(plain), setupPays({ ...run, fresh: run })], [true, false, false]);
  // The one without setup is a whole run of its own, to look at.
  assert.ok(run.fresh!.session.initialEnemies.every((e) => !e.conditions.length) && run.fresh!.steps.length === run.steps.length && !run.fresh!.enemySetup.rebuffRanks);
  const cheered = await playAtMax({ ...first!, saved: saved({ recipe }) }, { ...ctx, cheer: true }, kit!);
  assert.ok(cheered.fresh!.total > run.fresh!.total * 1.1);
});

test("a saved rotation keeps its steps through storage and is raised to full investment on another circuit", { skip }, async () => {
  const run = await playAtMax(conga().runs[0]!, context(), kit!);
  const stored = JSON.parse(JSON.stringify(recipeOf(run.session, { rebuffRanks: 1 }, { found: true })));
  const recipe = readRecipe(stored)!;
  assert.deepEqual(recipe.steps, JSON.parse(JSON.stringify(recipeOf(run.session, {}).steps)));
  assert.equal(recipe.found, true);
  assert.equal(readRecipe({ enemySetup: {} }), null);
  assert.equal(readRecipe({ ...stored, steps: [{ kind: "action" }] }), null);
  assert.equal(readRecipe(null), null);
  const source = rotationsForLeader(challenge, 1, [], [saved({ recipe })]).at(-1)!.runs[0]!;
  const again = await playAtMax(source, context({ circuit: 9 }), kit!);
  assert.equal(again.steps.filter((s) => s.status === "skipped").length, 0);
  assert.equal(again.enemySetup.rebuffRanks, 1);
  assert.equal(again.figures[0]!.maxHp, 7_983_360 * 20);
  await assert.rejects(playAtMax(source, context({ circuit: 5 }), kit!), /C5 has no enemy stats/);
});

test("a 5/5 rotation keeps its own grid; a lower one takes the gym's", { skip }, async () => {
  const gym = { ...newBuild(RED, null, "Gym"), isDefault: true, moveLevel: 3 as const, gridCellIds: [1, 2], luckySkillId: 7 };
  const own = { pairId: RED, gridCellIds: [3], luckySkillId: null, moveLevel: 5 };
  const access = { builds: [gym] };
  const build = async (...args: [typeof access | { builds: [] }, typeof own?]) => (await maxSlot(kit!, RED, "Red", ...args)).build;
  assert.deepEqual([(await build(access, own))!.gridCellIds, (await build(access, own))!.luckySkillId], [[3], 7]);
  const raised = (await build(access, { ...own, moveLevel: 3 }))!;
  assert.deepEqual([raised.gridCellIds, raised.moveLevel, raised.potential], [[1, 2], null, 20]);
  assert.deepEqual((await build({ builds: [] }, { ...own, moveLevel: 3 }))!.gridCellIds, [3]);
  assert.equal(await build({ builds: [] }), null);
  // Without a grid it only sets the lucky skill.
  const lucky = (await build(access, { ...own, gridCellIds: [], luckySkillId: 9 }))!;
  assert.deepEqual([lucky.gridCellIds, lucky.luckySkillId], [[1, 2], 9]);
});

test("a guest's rotation keeps its tag, and a guest's team leaves the gym's rotations alone", () => {
  const recipe = { enemySetup: {}, steps: [], builds: [], found: false, line: "saved:g" };
  const own = listed(1, [saved({ id: "g", guestId: "bob", guestName: "Bob", createdAt: "2026-01-01" }), saved({ id: "h", guestId: "bob", guestName: "Bob", createdAt: "2026-01-02", recipe })]).at(-1)!;
  assert.deepEqual([own.runs[0]!.saved.id, own.runs[0]!.guestName, own.runs[0]!.guestId], ["h", "Bob", "bob"]);
  const pairs = [KIERAN, BALL_GUY, RED], conga = (teams: TeamTemplate[]) => listed(1, [], teams).find((e) => e.name === "Grass conga")!.runs[0]!;
  assert.equal(conga([team("guest", pairs, { guestName: "Bob" })]).team, null);
  assert.equal(conga([team("guest", pairs, { guestName: "Bob" }), team("gym", pairs)]).team?.id, "gym");
});

test("free cells don't tell builds apart", () => {
  const builds = [{ pairId: RED, moveLevel: 5, gridCellIds: [1, 2], luckySkillId: 7 }];
  const list = [saved({ id: "a", name: "A", recipe: { ...recipe(null), builds } }), saved({ id: "b", name: "B", recipe: { ...recipe(null), builds: [{ ...builds[0]!, gridCellIds: [1, 2, 9] }] } })];
  assert.deepEqual(rotationBuildsFor(RED, list).map((b) => b.rotations), [["A"], ["B"]]);
  assert.deepEqual(rotationBuildsFor(RED, list, [{ cellId: 9, energyCost: 0 }]).map((b) => b.rotations), [["A", "B"]]);
  assert.deepEqual([...pairsInRotations(list)], [RED]);
});

test("a rotation is meant for the circuit it was saved on and those of its folders", () => {
  const [entry] = rotationsForLeader(challenge, 1, [], [saved({ id: "x", circuit: 7 })]);
  assert.equal(circuitOf(entry!), 7);
  const folders = [{ firstCircuit: 4, lastCircuit: 6, rotations: [entry!.id] }, { firstCircuit: 9, lastCircuit: 9, rotations: ["other"] }, { firstCircuit: null, lastCircuit: null, rotations: [entry!.id] }];
  assert.deepEqual([1, 3, 4, 5, 6, 7, 8, 9].filter((c) => isMeantFor(entry!.id, 7, c, folders)), [4, 5, 6, 7]);
  assert.equal(isGeneral(entry!), false);
  assert.deepEqual([4, 7].filter((c) => isMeantFor(entry!.id, null, c, folders)), [4], "a general one only counts for its folders' circuits");
  assert.equal(circuitRanges([1, 2, 3, 4, 5, 6, 9]), "C1 to C6, C9");
});

test("damage is shown on the rotation's own circuit unless the filter or folder is for another", () => {
  const all = { filter: "any" as const, folder: null, hasStats: () => true };
  assert.equal(shownOn(7, all), 7);
  assert.equal(shownOn(7, { ...all, filter: 5 }), 5);
  assert.equal(shownOn(7, { ...all, folder: { firstCircuit: 4, lastCircuit: 6 } }), 4);
  assert.equal(shownOn(5, { ...all, folder: { firstCircuit: 4, lastCircuit: 6 } }), 5);
  assert.equal(shownOn(15, { ...all, hasStats: (c) => c <= 10 }), 10, "the nearest one with enemy stats");
  assert.equal(shownOn(3, { ...all, hasStats: () => false }), 3);
});

test("a rotation for every Gym Battle is general", () => {
  const recipe = { shared: { chain: "Grass, searched", run: "only", leaderType: "Grass", attackType: "Grass", note: "" } } as SavedSimulation["recipe"];
  const [entry] = rotationsForLeader(challenge, 1, [], [saved({ id: "x", circuit: 7, challengeId: null, leaderSlot: null, recipe })]);
  assert.equal(isGeneral(entry!), true);
});
