import test from "node:test";
import assert from "node:assert/strict";
import { compareWithDatamine, findDatamineEntry, mergePairSources, parseDataminePairs, scoutFromGame, scoutFromMethod, trackerPairId } from "./pair-sources.mjs";

const game = (extra = {}) => ({ trainerId: "10369000000", dexNumber: "259", trainerName: "Corbeau", trainerAlt: "", pokemonNumber: "0545", pokemonName: "Scolipede",
  pokemonGender: "♂", pokemonForm: ["Mega Evolution"], pokemonType: "Poison", pokemonWeak: "Fire", syncPairRole: "Field", syncPairRoleEX: "Sprint",
  syncPairSuperawakening: true, syncPairRarity: "5", releaseDate: 1798729200, syncPairRegion: "Kalos", themes: ["Poison", "Kalos", "Glasses"], scoutMethod: 1, exclusivity: 7, ...extra });
const listed = (extra = {}) => { const { scoutMethod, exclusivity, ...pair } = game(); return { ...pair, syncPairAcquisition: "EX Fair Scout", images: ["icons/x_5.png"], tags: ["Limited"], ...extra }; };

const TEXT = `=====
1. No. 259 Corbeau & Scolipede (Male♂️)
=====

No. 259 Corbeau & Scolipede (Male♂️)

Method: 🎈🌟 EX Fair Scout

⚔️ Moves Details ⚔️
Move 1: Poison Jab
Type: Poison
Power: 92 (1)/110 (5↑ MAX) | Accuracy: 100

Move 4: I’ll Lend a Hand!
Category: Status
Power: -- | Accuracy: --

Sync Move: Rust Syndicate Lumiose Protector Gunk Shot
Type: Poison
Power: 160 (1)/192 (5↑ MAX) | Accuracy: --

🛡️ Passive Details 🌟
(🌅🌟) Superawakened Passive: Outlaw Hero for the Masses
Text.

Passive 1(🏅): Kalos Rush
Text.

📊 Base Stats 📊
Lv. 200
HP : 829 | Attack : 464 | Defense : 252 | Sp. Atk : 444 | Sp. Def : 247 | Speed : 444

📌 Mega Details 📌
Lv. 200
HP : 829 | Attack : 556 | Defense : 302 | Sp. Atk : 444 | Sp. Def : 247 | Speed : 444
`;
const [entry] = parseDataminePairs(TEXT, "2.76");

test("reads a pair from the datamine: scout, moves, passives and base stats, not the Mega form's", () => {
  assert.deepEqual([entry.version, entry.number, entry.method], ["2.76", "259", "🎈🌟 EX Fair Scout"]);
  assert.deepEqual(entry.moves, [{ name: "Poison Jab", power: 92 }, { name: "I’ll Lend a Hand!", power: 0 }, { name: "Rust Syndicate Lumiose Protector Gunk Shot", power: 160 }]);
  assert.deepEqual([entry.passives, entry.stats], [["Kalos Rush"], [829, 464, 252, 444, 247, 444]]);
  assert.equal(parseDataminePairs(TEXT).length, 1, "the list of pairs at the top is skipped");
});

test("a pair only Brybry has is added under its id, with the datamine's scout", () => {
  const result = mergePairSources([], [game()], [entry]);
  assert.deepEqual(result.added, ["259|0545"]);
  assert.equal(result.pairs[0].syncPairAcquisition, "EX Fair Scout");
  assert.deepEqual([result.pairs[0].images, result.pairs[0].tags, "exclusivity" in result.pairs[0]], [[], [], false]);
  assert.deepEqual(mergePairSources([], [game()]).unknownScout, ["Corbeau & Scolipede"], "an EX Fair and an EX Master Fair share a code");
});

test("a tracker pair keeps its id, names, icons and tags; Brybry decides the game facts", () => {
  const same = mergePairSources([listed()], [game()]);
  assert.deepEqual([same.pairs, same.added, same.changed], [[listed()], [], []]);
  const fixed = mergePairSources([listed({ trainerName: "Corbeau!", syncPairRoleEX: "" })], [game()]);
  assert.deepEqual([fixed.pairs[0].trainerName, fixed.pairs[0].syncPairRoleEX, fixed.changed.length], ["Corbeau!", "Sprint", 1]);
  const twice = [listed({ pokemonNumber: "1" }), listed({ pokemonNumber: "2" })];
  assert.deepEqual(mergePairSources(twice, [game()]).pairs, twice, "a trainer id the tracker lists twice is left alone");
});

test("stops when the sources give a pair different ids, or one id to two pairs", () => {
  assert.throws(() => mergePairSources([listed({ pokemonNumber: "9999" })], [game()]), /SyncPairsTracker uses 259\|9999/);
  assert.throws(() => mergePairSources([listed({ trainerId: "1" })], [game()]), /nothing was written/);
});

test("scout names follow the tracker's wording", () => {
  assert.equal(scoutFromMethod("🎈✨🌟 EX Master Fair Scout"), "EX Master Fair Scout");
  assert.equal(scoutFromMethod("🏨 Exchange - Friendship Level-Up 100 in Lodge"), "Trainer Lodge Exchange");
  assert.equal(scoutFromMethod("Something new"), null);
  assert.equal(scoutFromGame(game({ exclusivity: 3 })), "Seasonal Scout");
  assert.equal(scoutFromGame(game({ exclusivity: 2, trainerAlt: "Arc Suit" })), "Arc Suit Fair Scout");
  assert.equal(scoutFromGame(game({ exclusivity: 2 })), null, "Poké Fair or Master Fair");
});

test("compares battle data with the datamine", () => {
  const pair = { moves: [{ name: "Poison Jab", basePower: 92 }, { name: "I'll Lend a Hand!", basePower: 0 }], syncMove: { name: "Rust Syndicate Lumiose Protector Gunk Shot", basePower: 160 },
    stats: { maxLevel: { hp: 829, attack: 464, defense: 252, specialAttack: 444, specialDefense: 247, speed: 444 } } };
  assert.equal(findDatamineEntry([entry], { dexNumber: "259", pokemonName: "Scolipede" }), entry);
  assert.equal(findDatamineEntry([entry], { dexNumber: "259", pokemonName: "Garbodor" }), null);
  assert.deepEqual(compareWithDatamine(entry, pair, ["Kalos Rush"]), []);
  assert.deepEqual(compareWithDatamine(entry, { ...pair, syncMove: { ...pair.syncMove, basePower: 200 } }, []).length, 2);
});

test("trackerPairId keeps the |2 of a second pair with the same Pokémon", () => {
  assert.equal(trackerPairId({ dexNumber: "234", pokemonNumber: "1019|2" }), "234|1019|2");
});
