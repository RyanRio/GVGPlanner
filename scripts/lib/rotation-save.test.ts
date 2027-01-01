// Saving rotations from a file (rotation-save.ts), against BattlePlanner's engine.
//   npm.cmd run test:agent
import assert from "node:assert/strict";
import test from "node:test";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { attackRun } from "../../src/lib/play-chain";
import { fieldEffects } from "../../src/lib/rotation-rows";
import { readRotationStart, rotationSteps, type RotationStep } from "../../src/lib/rotation-replay";
import { rotationText } from "../../src/lib/rotation-text";
import { openAttacks } from "../../src/lib/rotation-work";
import { pickChallenge } from "./agent-ops";
import { skip, testKit } from "./engine-test-kit";
import { attemptsFor, checkRotation, folderKey, insertSql, parseRotationFile, plainSources, splitMoves } from "./rotation-save";
import { rotationFile, savedRotations } from "./saved-rotations";
import { starterRotations } from "./starter-rotations";

const unit = (position: string, hp: number) => ({ position, hp, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300, weakness: "Electric", focus: null, passives: [], adjustments: [], damageReduction: null });
const exportedWith = (hp: number) => ({ schema: "gvgplanner.challenge.v1", challenge: { id: "11111111-1111-1111-1111-111111111111", name: "No. 6", draft: false }, leaders: [{ slot: 1, name: "A", weaknessType: "Electric" }, { slot: 2, name: "B", weaknessType: "Grass" }],
  tickets: [{ tickets: 1, seconds: 90, syncBuff: 0 }], battles: [1, 2].map((slot) => ({ circuit: 6, slot, rule: null, units: [unit("center", hp), unit("sides", hp / 2)] })) }) as unknown as ChallengeExport;
const kit = skip ? null : await testKit();
const opener = starterRotations().find((s) => s.recipe?.shared?.chain === "Electric conga" && s.recipe.shared.run === "first")!;
const team = opener.recipe!.builds;
const TEXT = `Blue Discharge, Red TM (I Better)

Blue sync, Hilbert Wildbolt (1 SMUN), Red Original (2 SMUN), Blue TM (Glory) (lucky: MP)

Red sync, Hilbert TM (Path on Red), Blue TM (Glory), Red Glorious (9 SMUN)`;
const attack = (extra = {}) => ({ name: "Opener", tickets: 1, team, moves: TEXT, ...extra });
const file = (extra = {}) => ({ name: "Opener", leader: "Electric", circuit: 6, attacks: [attack()], ...extra });
const check = (raw: unknown, hp = 1e8) => checkRotation(kit!, parseRotationFile(raw), plainSources(kit!, exportedWith(hp)));

test("moves are split at commas and line breaks, not inside brackets", () => {
  assert.deepEqual(splitMoves("Red A (9 SMUN, 1 PMUN), Blue sync\n\nRed B"), ["Red A (9 SMUN, 1 PMUN)", "Blue sync", "Red B"]);
});

test("a file with mistakes is refused, with what to change", () => {
  const bad = (raw: unknown, why: RegExp) => assert.throws(() => parseRotationFile(raw), why);
  bad(file({ leaders: 1 }), /"leaders", which isn't known/);
  bad(file({ name: "x".repeat(81) }), /81 characters/);
  bad(file({ attacks: [attack({ tickets: 4 })] }), /tickets: 1, 2 or 3/);
  bad(file({ attacks: [attack({ team: team.slice(1) })] }), /3 pairs/);
  bad(file({ attacks: [attack({ team: [team[0], team[0], team[1]] })] }), /same pair twice/);
  bad(file({ attacks: [attack({ setup: { rebuffRanks: 3 } }), attack()] }), /starts from what the ones before it leave/);
  bad(file({ attacks: [attack({ name: undefined }), attack()] }), /attack 1 needs a name/);
});

test("the text the site copies gives the same moves", { skip }, async () => {
  const { recipes: [recipe], problems, lines, slot } = await check(file());
  assert.deepEqual(problems, []);
  assert.equal(slot, 1);
  const ids = (steps: RotationStep[]) => steps.map((s) => (s.kind === "action" ? `${s.actorId} ${s.actionId}` : s.kind));
  assert.deepEqual(ids(recipe!.steps), ids(opener.recipe!.steps));
  assert.deepEqual(recipe!.builds, team);
  assert.ok(lines.includes(TEXT.replace(" (lucky: MP)", "")), lines.join("\n"));
  assert.equal(recipe!.found, true);
  assert.match((await check(file({ attacks: [attack({ moves: TEXT.replace(" (lucky: MP)", "") })] }))).problems.join(), /no uses remaining.*lucky: MP/);
});

test("the engine's ids work too, and a whole move name, a side and a note", { skip }, async () => {
  const steps = opener.recipe!.steps.map((s) => (s.kind === "action" ? { actorId: s.actorId, actionId: s.actionId } : null));
  assert.deepEqual((await check(file({ attacks: [attack({ moves: steps })] }))).recipes[0]!.steps.map((s) => s.label), opener.recipe!.steps.map((s) => s.label));
  const { recipes: [recipe] } = await check(file({ attacks: [attack({ moves: "Blue Discharge (note: at once), Red I Better Go!, Blue sync on left" })] }));
  const [first, , sync] = recipe!.steps;
  assert.equal(first!.note, "at once");
  assert.ok(sync!.kind === "action" && sync!.targetId !== "enemy");
});

test("an MP trick behind an ally's sync move is played, named in the text, and read back", { skip }, async () => {
  const misty = { ...team[1]!, pairId: kit!.index.find((p) => p.displayName.startsWith("Arc Suit Misty"))!.trackerPairId, moveLevel: 1 as const, gridCellIds: [], luckySkillId: null };
  const moves = `Arc Suit Misty TM (Kanto), ${"Blue Discharge, ".repeat(8)}Blue sync`, attackOf = (text: string) => file({ attacks: [attack({ team: [team[0], misty, team[2]], moves: text })] });
  const { problems, lines } = await check(attackOf(`${moves}, Arc Suit Misty TM (Kanto)`));
  assert.deepEqual(problems, []);
  assert.match(lines.join("\n"), /Blue sync, .*Misty TM \(Kanto\) \(MP trick\)/);
  assert.deepEqual((await check(attackOf(`${moves}, Arc Suit Misty TM (Kanto) (MP trick)`))).problems, []);
  // Once the chance is over, the use counts like any other (at 5/5 a passive gave Kanto Analysis one MP back).
  const over = await check(attackOf(`${moves}, Red Everlasting, Red Everlasting, Arc Suit Misty TM (Kanto)`));
  assert.deepEqual(over.problems, []);
  assert.doesNotMatch(over.lines.join("\n"), /MP trick/);
});

test("moves that don't exist or aren't possible stop it", { skip }, async () => {
  await assert.rejects(check(file({ attacks: [attack({ moves: "Red Surf" })] })), /isn't a move of this team\. Moves: .*Red Original/);
  await assert.rejects(check(file({ attacks: [attack({ moves: "Blue Discharge (twice)" })] })), /can't read "\(twice\)"/);
  const { problems } = await check(file({ attacks: [attack({ moves: "Red sync, Blue Discharge" })] }));
  assert.match(problems.join(), /move 1, Red sync: .*countdown/);
  assert.match((await check(file({ attacks: [attack({ moves: "Blue Discharge (lucky: pizza)" })] }))).problems.join(), /"lucky: pizza" fits no effects/);
});

test("several attacks go on from each other, and one that isn't needed is said", { skip }, async () => {
  const two = file({ name: "Twice", attacks: [attack({ name: "One" }), attack({ name: "Two", cheer: true })] });
  const { lines, problems, recipes } = await check(two);
  assert.deepEqual(problems, []);
  assert.match(lines.join("\n"), /The stage still stands after 2 attacks/);
  assert.deepEqual(recipes[1]!.enemySetup.cheer, undefined);
  assert.match((await check(two, 1000)).warnings.join("\n"), /Attack 2 isn't needed/);
  const attempts = attemptsFor(parseRotationFile(two), ["a", "b"]);
  assert.deepEqual(attempts.map((a) => a.play), [{ rotation: "saved:a", version: "a", cheer: false, part: true }, { rotation: "saved:b", version: "b", cheer: true, part: true }]);
  assert.equal(folderKey(["a", "b"], "c"), "chain:c");
  assert.equal(folderKey(["a"], null), "saved:a");
});

test("weather that has to wear off doesn't count for damage, and the text says so", { skip }, async () => {
  const sunny = exportedWith(1e8);
  for (const b of sunny.battles) for (const u of b.units) u.passives.push("Debut: Continuous Sun", "Sunscreen 5");
  const rock = ["002|0095|2", "237|0058", "258|0500"].map((pairId) => ({ pairId, moveLevel: 5 }));
  const played = async (moves: string) => {
    const { recipes: [recipe], problems } = await checkRotation(kit!, parseRotationFile(file({ attacks: [attack({ team: rock, moves })] })), plainSources(kit!, sunny));
    assert.deepEqual(problems, []);
    const saved = readRotationStart({ gvgplanner: { enemySetup: recipe!.enemySetup } })!.enemySetup;
    const { kit: engine, attacks: [open] } = await openAttacks([attackRun({ recipe: { ...recipe!, tickets: 1, teamId: null, enemySetup: saved }, shared: null, team: null }, 6)],
      { battles: sunny.battles, slot: 1, circuit: 6, ticketTable: sunny.tickets, leaderType: "Rock", cheer: false, ...plainSources(kit!, sunny) }, kit!);
    const { session } = open!, steps = rotationSteps(session);
    return { setup: saved.weatherOff, damage: session.history.at(-1)!.calculatedDamage, weather: fieldEffects(session.battle).filter((e) => e.key.startsWith("weather")).map((e) => e.label),
      text: rotationText({ kit: engine, session, played: steps, rows: null }, (id) => ({ "258|0500": "Paxton", "002|0095|2": "Arc Suit Brock" })[id] ?? "Perrin") };
  };
  const counts = await played("Paxton Sunny, Arc Suit Brock Almighty Rock"), off = await played("Paxton Sunny (let the sun wear off), Arc Suit Brock Almighty Rock");
  assert.deepEqual([counts.setup, off.setup], [undefined, true]);
  // Sunscreen 5 halves attacks in the sun, which the team also gets something out of.
  assert.ok(off.damage > 1.5 * counts.damage, `${off.damage} vs ${counts.damage}`);
  assert.deepEqual([counts.weather, off.weather], [["sun"], ["sun (wears off)"]]);
  assert.match(off.text, /^Paxton Sunny \(let the sun wear off\), Arc Suit Brock/);
  assert.equal(counts.text, off.text.replace(" (let the sun wear off)", ""));
});

test("the SQL quotes names and refuses ids that aren't any", { skip }, async () => {
  const id = (n: number) => `${String(n).repeat(8)}-1111-1111-1111-111111111111`, parsed = parseRotationFile(file({ name: "Ryan's", folder: "It's", attacks: [attack({ name: "Ryan's" })] }));
  const checked = await checkRotation(kit!, parsed, plainSources(kit!, exportedWith(1e8))), to = { challengeId: id(1), by: id(2), ids: [id(3)], chainId: id(4) };
  const sql = insertSql(parsed, checked, to);
  assert.match(sql, /'Ryan''s'/);
  assert.match(sql, /lower\('It''s'\)/);
  assert.doesNotMatch(sql, /insert into public\.gym_attack_chains/);
  assert.throws(() => insertSql(parsed, checked, { ...to, by: "x'; drop" }), /isn't an id/);
});

test("a Gym Battle by a part of its name", () => {
  const all = [{ id: "a", name: "Pasio Gym Battle No. 5" }, { id: "b", name: "Pasio Gym Battle No. 6" }];
  assert.equal(pickChallenge(all, "No. 6").id, "b");
  assert.equal(pickChallenge(all, "a").id, "a");
  assert.throws(() => pickChallenge(all, "Pasio"), /ambiguous/);
  assert.throws(() => pickChallenge(all, "No. 7"), /not found/);
});

test("what rotation-show writes plays the same", { skip }, async () => {
  const [found] = savedRotations([{ ...opener, name: "Opener", circuit: 6, recipe: { ...opener.recipe!, line: null } }], []);
  const { file: written, left } = rotationFile(found!, 1), { recipes: [again], problems } = await check(written);
  assert.deepEqual([left, problems], [[], []]);
  const key = (steps: RotationStep[]) => steps.map((s) => (s.kind === "action" ? [s.actorId, s.actionId, s.targetId, s.selected] : s.kind));
  assert.deepEqual(key(again!.steps), key(opener.recipe!.steps));
});
