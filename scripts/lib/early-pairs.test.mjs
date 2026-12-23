import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mergeEarlyPairs, trackerPairId } from "./early-pairs.mjs";

const early = JSON.parse(await readFile(new URL("../data/early-sync-pairs.json", import.meta.url), "utf8"));
const base = [
  { trainerId: "10294000000", dexNumber: "192", pokemonNumber: "0975", trainerName: "Grusha", pokemonName: "Cetitan" },
  { trainerId: "10357000000", dexNumber: "234", pokemonNumber: "1019", trainerName: "Kieran", pokemonName: "Hydrapple" },
];

test("adds pairs the tracker lacks; a second pair with the same trainer and Pokémon gets |2", () => {
  const result = mergeEarlyPairs(base, early);
  assert.equal(result.pairs.length, base.length + early.length);
  assert.ok(result.added.includes("192|0975|2") && result.added.includes("234|1019|2"));
  assert.deepEqual(result.adopted, []);
  assert.equal(new Set(result.pairs.map(trackerPairId)).size, result.pairs.length);
});

test("the tracker's own entry replaces the early one under the same id", () => {
  const own = { ...early[0], images: ["icons/x_5.png"], tags: ["Limited"] };
  const result = mergeEarlyPairs([...base, own], early);
  assert.deepEqual(result.adopted, [trackerPairId(early[0])]);
  assert.deepEqual(result.pairs.filter((p) => p.trainerId === own.trainerId), [own]);
});

test("stops when the tracker uses another id, or gives the early id to another pair", () => {
  assert.throws(() => mergeEarlyPairs([...base, { ...early[0], pokemonNumber: "9999" }], early), /SyncPairsTracker uses .*9999/);
  assert.throws(() => mergeEarlyPairs([...base, { ...early[0], trainerId: "1" }], early), /nothing was written/);
});
