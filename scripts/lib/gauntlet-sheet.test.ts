import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { parseBossIntel, parseBossSheet, parseGauntletWorkbook, parseGridLink, parseLabel, resolveLabels, type TrackerPair } from "./gauntlet-sheet";

const pair = (dex: string, number: string, trainerId: string, trainerName: string, trainerAlt: string, pokemonName: string, acq: string, releaseDate = 1): TrackerPair => ({
  dexNumber: dex, pokemonNumber: number, trainerId, trainerName, trainerAlt, pokemonName, syncPairAcquisition: acq, releaseDate,
});
const catalog = [
  pair("101", "0795", "10120000000", "Lusamine", "", "Pheromosa", "Spotlight Scout / General Pool"),
  pair("101", "0800", "10120100000", "Lusamine", "Sygna Suit", "Necrozma", "Master Fair Scout"),
  pair("101", "0549", "10120000001", "Lusamine", "", "Lilligant", "Battle Points Exchange"),
  pair("101", "0350", "10120000002", "Lusamine", "", "Milotic", "Trainer Lodge Exchange"),
  pair("101", "0793", "10120110000", "Lusamine", "Sygna Suit (Alt.)", "Nihilego", "EX Master Fair Scout"),
  pair("021", "0018", "10021000000", "Blue", "", "Pidgeot", "Spotlight Scout / General Pool"),
  pair("021", "0018|2", "10021910000", "Blue", "Arc Suit", "Pidgeot", "Arc Suit Fair Scout"),
  pair("050", "0134", "10002000001", "Lyra", "", "Vaporeon", "Variety Scout", 1),
  pair("050", "0135", "10002000002", "Lyra", "", "Jolteon", "Variety Scout", 2),
  pair("001", "0025", "10090000000", "Player", "", "Pikachu", "Main Story: PML Arc"),
];
const id = (p: TrackerPair) => `${p.dexNumber}|${p.pokemonNumber}`;

test("parseLabel splits trainer, costume code and Player & Pokémon labels", () => {
  assert.deepEqual(parseLabel("Cynthia (SSA)"), { trainer: "Cynthia", pokemon: "", code: "SSA", extra: "" });
  assert.deepEqual(parseLabel("Victor (Academy) (Rapid)"), { trainer: "Victor", pokemon: "", code: "Academy", extra: "Rapid" });
  assert.deepEqual(parseLabel("Player & Pikachu"), { trainer: "Player", pokemon: "Pikachu", code: "", extra: "" });
  assert.deepEqual(parseLabel("Acerola"), { trainer: "Acerola", pokemon: "", code: "", extra: "" });
});

test("parseGridLink reads the PoMa Tools ids and pair level", () => {
  assert.deepEqual(parseGridLink("https://pomatools.github.io/#/pairs/15200/41600?s=3&l=140&r=5&p=0&a=1&g=AA"), { trainer: 15200, pokemon: 41600, level: 140 });
  assert.equal(parseGridLink("https://example.com"), null);
});

test("resolveLabels uses costume codes, acquisition codes and grid links", () => {
  const evidence = [
    { label: "Lusamine (SS)", links: new Set<string>() },
    { label: "Lusamine (SSA)", links: new Set<string>() },
    { label: "Lusamine (BP)", links: new Set<string>() },
    { label: "Lusamine (Lodge)", links: new Set<string>() },
    { label: "Lusamine", links: new Set(["12000/79500"]) },
    { label: "Blue (Arc)", links: new Set<string>() },
    { label: "Blue", links: new Set<string>() },
    { label: "Lyra (Variety)", links: new Set<string>() },
    { label: "Lyra (Variety 2)", links: new Set<string>() },
    { label: "Player & Pikachu", links: new Set<string>() },
    { label: "Nobody", links: new Set<string>() },
  ];
  const { resolved, unresolved } = resolveLabels(evidence, catalog);
  const ids = Object.fromEntries([...resolved].map(([label, r]) => [label, r.pairIds.join(",")]));
  assert.equal(ids["Lusamine (SS)"], id(catalog[1]!));
  assert.equal(ids["Lusamine (SSA)"], id(catalog[4]!));
  assert.equal(ids["Lusamine (BP)"], id(catalog[2]!));
  assert.equal(ids["Lusamine (Lodge)"], id(catalog[3]!));
  assert.equal(ids["Lusamine"], id(catalog[0]!));
  assert.equal(ids["Blue (Arc)"], id(catalog[6]!));
  assert.equal(ids["Blue"], id(catalog[5]!));
  assert.equal(ids["Lyra (Variety)"], id(catalog[7]!));
  assert.equal(ids["Lyra (Variety 2)"], id(catalog[8]!));
  assert.equal(ids["Player & Pikachu"], id(catalog[9]!));
  assert.deepEqual(unresolved, ["Nobody"]);
});

test("overrides win and must name a real pair; two labels can't share one pair", () => {
  const { resolved } = resolveLabels([{ label: "Mystery", links: new Set() }], catalog, { Mystery: "101|0793" });
  assert.deepEqual(resolved.get("Mystery")?.pairIds, ["101|0793"]);
  assert.throws(() => resolveLabels([{ label: "Mystery", links: new Set() }], catalog, { Mystery: "nope" }), /unknown pair id/);
  const dup = resolveLabels([{ label: "Lusamine (SS)", links: new Set() }, { label: "Lusamine (Alt)", links: new Set(["12001/80000"]) }], catalog);
  assert.equal(dup.resolved.size + dup.unresolved.length, 2);
  assert.ok(new Set([...dup.resolved.values()].flatMap((r) => r.pairIds)).size === [...dup.resolved.values()].flatMap((r) => r.pairIds).length);
});

function bossSheet() {
  const aoa: Array<Array<string | number | null>> = [
    [null, "Sync Pair", "JP", "Move level & Upgrades", "Level", "Grid", "Lucky Skill", "Source", "Difficulty Icons", "Notes"],
    [null, "Cresselia Unique Solo Count:", 2, "Return", null, null, "Legendary Arena Info", null, "In Current LG", null],
    ["Icon", "Sync Pair", "JP", "Move level & Upgrades", "Level", "Grid", "Lucky Skill", "Source", "Difficulty Icons", "Notes"],
    ["", "Lusamine (SS)", "", "3 EX", 140, "Grid", "Vigilance", "Elek", "⚠️🔁", "Hit Water Gun"],
    ["", "Lusamine (SS)", "", "5 EX R", 150, "Grid", "Vigilance", "Rian", null, null],
    ["", "Blue", "", "1", 200, "Grid", "Lithe", "Dawn", "✔️", null],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["F4"]!.l = { Target: "https://pomatools.github.io/#/pairs/12001/80000?s=3&l=140&r=5" };
  ws["H4"]!.l = { Target: "https://youtu.be/abc" };
  return ws;
}

test("parseBossSheet reads solos, links, the current-LG flag and the count", () => {
  const sheet = parseBossSheet(bossSheet(), "💜Cresselia💜");
  assert.equal(sheet.inCurrentLG, true);
  assert.equal(sheet.soloCount, 2);
  assert.equal(sheet.solos.length, 3);
  assert.deepEqual({ label: sheet.solos[0]!.label, ml: sheet.solos[0]!.ml, lv: sheet.solos[0]!.lv, vid: sheet.solos[0]!.vid, diff: sheet.solos[0]!.diff }, { label: "Lusamine (SS)", ml: "3 EX", lv: 140, vid: "https://youtu.be/abc", diff: "⚠️🔁" });
  assert.equal(sheet.solos[1]!.lv, 150);
});

const infoRows = () => [
  ["Cresselia", null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, "Stats", "Bar 1", "Bar 2", "Bar 3", "Mitigation", "Status", "Mitigation"],
  [null, null, "HP", "31950", "31950", "31950", "-", "(Bad) Poison", "10"],
  [null, null, "Defense", "123", "77", "77", "0", "Sync move", "Psychic"],
  [null, null, "Weakness", "Bug", "Bug", "Dark", "-", "60 power", "Special"],
  ["Bar 1", null, null, null, null, null, null, null, null],
  ["Skills", null, "Go Viral 9: spreads statuses", null, null, null, null, null, null],
  [null, null, "Troublemaker 9: accuracy", null, null, null, null, null, null],
  ["Summary", null, "Thunder Wave never misses.", null, null, null, null, null, null],
  ["Bar start", null, "+1 Sp. Atk", null, "Moves order", null, "A → B → A", null, null],
  ["Half bar", null, "Cleanses status", null, "Moves order", null, "C → D", null, null],
  ["Tornadus", null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [null, null, "Stats", "Bar 1", "Bar 2", "Bar 3", "Mitigation", "Status", "Mitigation"],
  [null, null, "HP", "1", "1", "1", "-", "Burn", "3"],
];

test("parseBossIntel reads stats, status mitigation, weakness and bars for one boss", () => {
  const intel = parseBossIntel(infoRows(), "Cresselia")!;
  assert.deepEqual(intel.stats.map((s) => [s.stat, s.mitigation]), [["HP", "-"], ["Defense", "0"]]);
  assert.deepEqual(intel.statuses, [{ status: "(Bad) Poison", mitigation: "10" }]);
  assert.deepEqual(intel.weakness, ["Bug", "Bug", "Dark"]);
  assert.deepEqual(intel.syncMove, { type: "Psychic", power: "60 power", category: "Special" });
  assert.equal(intel.bars.length, 1);
  assert.deepEqual(intel.bars[0], { summary: "Thunder Wave never misses.", skills: ["Go Viral 9: spreads statuses", "Troublemaker 9: accuracy"], start: ["+1 Sp. Atk"], startMoves: "A → B → A", half: ["Cleanses status"], halfMoves: "C → D" });
  assert.equal(parseBossIntel(infoRows(), "Tornadus")!.statuses[0]!.status, "Burn");
  assert.equal(parseBossIntel(infoRows(), "Missing"), null);
});

test("parseGauntletWorkbook ties a workbook's solos to pairs and keeps the current LG", () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Nav", "Sync Pairs"], ["README", "LAs", null, "Cresselia\nクレセリア", "Total"]]), "💠Navigation");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["LG29"]]), "⚜️LG29");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(infoRows()), "💡LAs Info");
  XLSX.utils.book_append_sheet(wb, bossSheet(), "💜Cresselia💜");
  const { data, report } = parseGauntletWorkbook(wb, { catalog, source: { url: "u", fetchedAt: "t" } });
  assert.equal(data.source.lgName, "LG29");
  assert.deepEqual(data.bosses.map((b) => [b.name, b.inCurrentLG, b.intel !== null]), [["Cresselia", true, true]]);
  assert.deepEqual(data.solos.map((s) => [s.b, s.p, s.ml]), [[0, "101|0800", "3 EX"], [0, "101|0800", "5 EX R"], [0, "021|0018", "1"]]);
  assert.deepEqual(report.unresolved, []);
});
