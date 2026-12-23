import assert from "node:assert/strict";
import test from "node:test";
import {
  editValue, filterPairs, importDiff, maxGrid, NEW_PAIR_VALUE, NO_FILTER, normalizeValue, parseTrackerExport, readValue, rosterRow, savedValue,
  searchScore, setDraft, starOptions, trackerExport,
} from "../../src/lib/roster-edit";
import type { CatalogPair } from "../../src/types";

const make = (pairId: string, trainerName: string, pokemonName: string, extra: Partial<CatalogPair> = {}): CatalogPair => ({
  pairId, label: `${trainerName}${extra.trainerAlt ? ` (${extra.trainerAlt})` : ""} & ${pokemonName}`, trainerName, trainerAlt: "", pokemonName, pokemonForm: "",
  roleCategory: "strike", roleLabel: "Strike (Physical)", exRoleCategory: "tech", exRoleLabel: "Tech", type: "Fire", region: "Kanto",
  acquisition: "Poké Fair Scout", premiumCategory: "poke_fair", starRarity: 5, superawakening: false,
  imagePaths: [`icons/${trainerName}_1_5.png`, `icons/${trainerName}_1_EX.png`], ...extra,
});
const red = make("004|0006", "Red", "Charizard");
const surge = make("010|0101", "Lt. Surge", "Electrode", { type: "Electric", starRarity: 3, imagePaths: ["3", "4", "5", "EX"].map((s) => `icons/Lt. Surge_0101_${s}.png`), superawakening: true });
const player = make("001|0025", "Player", "Pikachu", { starRarity: 3, imagePaths: ["3", "4", "5", "EX"].flatMap((s) => [`icons/Scottie_0025_${s}.png`, `icons/Bettie_0025_${s}.png`]) });
const early = make("259|0545", "Corbeau", "Scolipede", { imagePaths: [], type: "Poison" });
const catalog = new Map([red, surge, player, early].map((p) => [p.pairId, p]));

test("reads and edits SyncPairsTracker values", () => {
  assert.deepEqual(readValue(surge, "7|3|0|000|1|5"), { level: 8, star: "EX", role: true, grid: 5 });
  assert.deepEqual(starOptions(surge), ["3", "4", "5", "EX"]);
  // Favourites (hex) and star are kept.
  assert.equal(editValue(red, "2|0|1|0A1|0|2", { star: "EX", role: true, level: 5 }), "4|1|1|0A1|1|2");
  // Leaving EX locks the EX role again; it can't be unlocked without EX.
  assert.equal(editValue(red, "4|1|0|000|1|5", { star: "5" }), "4|0|0|000|0|5");
  assert.equal(editValue(red, "4|0|0|000|0|0", { role: true }), "4|0|0|000|0|0");
  // Energy is limited to one step per move level, as in the tracker.
  assert.equal(editValue(red, "4|1|0|000|1|5", { level: 2 }), "1|1|0|000|1|2");
  assert.equal(maxGrid(9), 5);
});

test("keeps the chosen picture when a pair has several per rarity", () => {
  assert.equal(editValue(player, "0|1|0|000|0|0", { star: "EX" }), "0|7|0|000|0|0");
  assert.equal(editValue(player, "0|6|0|000|0|0", { star: "5" }), "0|4|0|000|0|0");
});

test("pairs without pictures yet still have rarities", () => {
  assert.deepEqual(starOptions(early), ["5", "EX"]);
  const value = editValue(early, NEW_PAIR_VALUE, { star: "EX", role: true });
  assert.equal(value, "0|1|0|000|1|0");
  assert.deepEqual(rosterRow(early, value), { pair_id: early.pairId, raw_value: value, sync_level: 1, is_ex: true });
});

test("normalises older values and refuses bad ones", () => {
  assert.equal(normalizeValue("4|1"), "4|1|0|000|0|0");
  assert.equal(normalizeValue("4|1|0|0|1"), "4|1|0|000|1|0");
  assert.equal(normalizeValue("4|1|0|0a1|1|3"), "4|1|0|0A1|1|3");
  for (const bad of ["", "x|1", "10|0|0|000|0|0", "0|0|0|000|2|0", "0|0|0|000|0|6", 5, null]) assert.equal(normalizeValue(bad), null);
  assert.equal(savedValue(red, { rawValue: "", syncLevel: 3, isEx: true }), "2|1|0|000|0|0");
});

test("a draft only holds real differences", () => {
  const saved = new Map([[red.pairId, "0|0|0|000|0|0"]]);
  let draft = setDraft(new Map(), saved, red.pairId, null);
  draft = setDraft(draft, saved, surge.pairId, NEW_PAIR_VALUE);
  assert.equal(draft.size, 2);
  draft = setDraft(draft, saved, red.pairId, "0|0|0|000|0|0");
  draft = setDraft(draft, saved, surge.pairId, null);
  assert.equal(draft.size, 0);
});

test("import sorts out unknown and unreadable pairs and compares with the roster", () => {
  const data = parseTrackerExport(JSON.stringify({ "004|0006": "4|1|0|000|1|0", "010|0101": "99|0|0|000|0|0", "234|1019|2": "2|0|0|000|0|0" }), catalog);
  assert.deepEqual([...data.values], [["004|0006", "4|1|0|000|1|0"]]);
  assert.deepEqual(data.unknown, ["234|1019|2"]);
  assert.deepEqual(data.unreadable, ["010|0101"]);
  const saved = new Map([["004|0006", "3|1|0|000|1|0"], ["259|0545", NEW_PAIR_VALUE]]);
  assert.deepEqual(importDiff(saved, data.values), { added: [], changed: ["004|0006"], same: [], missing: ["259|0545"] });
  for (const bad of ["", "Red & Charizard [5/5]", "[]", "{}", '{"name":"x"}', '{"004|0006":5}']) assert.throws(() => parseTrackerExport(bad, catalog), /SyncPairsTracker code/);
});

test("export round-trips and gives back pairs the site doesn't list", () => {
  const code = trackerExport(new Map([["010|0101", "7|3|0|0A1|1|5"]]), ["234|1019|2", "9|9"], { "234|1019|2": "2|0|0|000|0|0" });
  assert.deepEqual(JSON.parse(code), { "010|0101": "7|3|0|0A1|1|5", "234|1019|2": "2|0|0|000|0|0" });
  const back = parseTrackerExport(code, catalog);
  assert.deepEqual([...back.values], [["010|0101", "7|3|0|0A1|1|5"]]);
});

test("search finds names first, ignoring accents, dots and word order", () => {
  for (const q of ["surge", "lt surge", "ltsurge", "Lt. Surge", "electrode surge", "lectro"]) assert.ok(searchScore(surge, q) > 0, q);
  assert.equal(searchScore(red, "surge"), 0);
  assert.equal(searchScore(red, "red electrode"), 0);
  assert.ok(searchScore(red, "poke fair fire") > 0);
  const list = (patch: object) => filterPairs(catalog.values(), { ...NO_FILTER, ...patch }, new Map([[surge.pairId, "7|0|0|000|0|0"], [red.pairId, "1|0|0|000|0|0"]]), new Map()).map((p) => p.trainerName);
  // "electr": Electrode by name ranks above anything matching by type.
  assert.equal(list({ query: "electr" })[0], "Lt. Surge");
  assert.deepEqual(list({ ownership: "missing" }), ["Corbeau", "Player"]);
  assert.deepEqual(list({ ownership: "owned", sort: "lowest" }), ["Red", "Lt. Surge"]);
  // Just added under "Not owned": stays listed.
  const added = new Map([[red.pairId, NEW_PAIR_VALUE]]);
  assert.ok(filterPairs(catalog.values(), { ...NO_FILTER, ownership: "missing" }, added, added).includes(red));
  assert.deepEqual(list({ type: "Poison", role: "tech" }), ["Corbeau"]);
});
