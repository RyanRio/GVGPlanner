import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETUP, evaluateIdeal, maxedBuild } from "../../shared/ideal-damage.mjs";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { compareSvg, compareText, loadIcons, renderPng, resultText, wrapText } from "../src/compare-card.mjs";
import { compareCommand, compareRequest, runComparison } from "../src/compare.mjs";
import { createHandler } from "../src/handler.mjs";
import { loadKit } from "../src/ideal-kit.mjs";

const catalog = [
  { id: "247|0464", label: "Sabi & Rhyperior", image: "icons/Sabi_0464_5.png" },
  { id: "234|1019|2", label: "Arc Suit Kieran & Hydrapple", image: null },
  { id: "084|0025|2", label: "Red (1996) & Pikachu", image: null },
  { id: "201|0984", label: "Rika & Great Tusk", image: null },
];
const row = (patch = {}) => ({
  pairId: "247|0464", name: "Sabi  & <Rhyperior>", typeId: 9, setup: DEFAULT_SETUP, source: "known", attack: { name: "Drill", typeId: 9, category: "physical", kind: "sync" },
  team: [{ pairId: "a", name: "Red", gives: ["Kanto circles"] }, { pairId: "b", name: "Rika", gives: [] }],
  first: { min: 4_740_291, max: 5_266_990, always: false, can: false, buffsToCap: 13 }, later: { min: 11e6, max: 12e6, always: true, can: true, buffsToCap: 3 },
  awakening: 0, conditions: ["EX Ground Zone"], grid: [], steps: [], incomplete: [], ...patch,
});
const interaction = (options) => ({
  commandName: "compare", guildId: "1", channelId: "2", user: { id: "3" }, member: { roles: [] }, memberPermissions: { bitfield: 0n },
  options: { data: options, getSubcommand: () => null }, isChatInputCommand: () => true, isAutocomplete: () => false, responses: [],
  async deferReply(p) { this.deferred = true; this.responses.push({ defer: p }); },
  async editReply(p) { this.responses.push(p); },
  async followUp(p) { this.responses.push({ followUp: p }); },
});

test("command fits Discord's limits", () => {
  const json = compareCommand.toJSON();
  assert.ok(json.options.length <= 25);
  for (const o of json.options) assert.ok(o.description.length <= 100, o.name);
});
test("options become pairs, teams and setup", () => {
  assert.deepEqual(compareRequest({ pair1: "sabi", pair2: "234|1019|2", team1: "Red (1996) & Pikachu, Great Tusk", sync_buffs: 8, gear: 0 }, catalog), {
    pairs: [{ id: "247|0464", partners: ["084|0025|2", "201|0984"] }, { id: "234|1019|2", partners: null }],
    setup: { ...DEFAULT_SETUP, syncBuffs: 8, gear: 0 },
  });
  assert.throws(() => compareRequest({ pair1: "sabi", team1: "kieran" }, catalog), /two different partners/);
  assert.throws(() => compareRequest({ pair1: "sabi", pair2: "sabi" }, catalog), /different pairs/);
  assert.throws(() => compareRequest({ pair1: "sabi", team2: "kieran" }, catalog), /team2 needs pair2/);
});
test("results are cut to the cap", () => {
  assert.deepEqual(resultText(row().first), { value: "4,740,291–5,266,990", note: "53% of the cap, always caps from 13 buffs" });
  assert.equal(resultText(row().later).value, "9,999,999");
  assert.equal(resultText({ min: 9e6, max: 10.5e6, always: false, can: true, buffsToCap: 6 }).value, "9,000,000–9,999,999");
});
test("card: every move of a pair, with its boosts", () => {
  const move = (name, patch = {}) => ({ attack: { name, typeId: 9, category: "physical", kind: "move", power: 100, notes: ["1 use"] }, first: row().first, later: row().later, conditions: [], grid: [], steps: [], incomplete: [], boosts: [{ name: "Haymaker", percent: 100 }], ...patch });
  const rows = [row({ ...move("Slam"), others: [move("Jab", { later: row().first }), move("Crash", { first: null })] })];
  const svg = compareSvg(rows);
  assert.match(svg, /Slam · Ground physical · 100 power · 1 use/);
  assert.match(svg, /Haymaker \+100%/);
  assert.deepEqual([...svg.matchAll(/>(Before own sync|After own sync|Any time)</g)].map((m) => m[1]), ["Before own sync", "After own sync", "Any time", "After own sync"]);
  assert.match(compareText(rows), /_Jab · .*_\nAny time: 4,740,291/);
});
test("card: escaped names, warnings and a real PNG", async () => {
  const svg = compareSvg([row({ incomplete: ["Odd Passive"] })]);
  assert.doesNotMatch(svg, /<Rhyperior>/);
  assert.match(svg, /Not counted: Odd Passive/);
  assert.equal((await renderPng(svg)).subarray(1, 4).toString(), "PNG");
  assert.ok(wrapText("word ".repeat(80).trim(), 16, 300).length > 5);
});
test("icons: only tracker images, failures left out", async () => {
  const asked = [];
  const fetcher = async (url) => { asked.push(url); if (url.includes("bad")) throw new Error("offline"); return new Response("x", { headers: { "content-type": "image/png" } }); };
  const icons = await loadIcons([["a", "icons/ok 1.png"], ["b", "icons/bad.png"], ["c", "https://evil.example/x.png"], ["d", "icons/../x.png"], ["e", null]], { fetcher });
  assert.deepEqual([...icons.keys()], ["a"]);
  assert.equal(asked.length, 2);
});
test("/compare without a usable pair says why, privately", async () => {
  const handler = createHandler({ guildId: "1", channelIds: ["2"] }, { context: async () => ({ actor: {} }), pairCatalog: async () => catalog });
  const i = interaction([{ name: "pair1", value: "nobody" }]);
  await handler(i);
  assert.equal(i.responses[0].defer.flags, 64);
  assert.match(i.responses.at(-1).content, /No sync pair matches "nobody"/);
});
test("/compare suggests pairs and partner lists", async () => {
  const handler = createHandler({ guildId: "1", channelIds: ["2"] }, { context: async () => ({ actor: {} }), pairCatalog: async () => catalog });
  const ask = async (name, value) => {
    const i = { ...interaction([]), isChatInputCommand: () => false, isAutocomplete: () => true, options: { data: [{ name, value, focused: true }], getSubcommand: () => null, getFocused: () => ({ name, value }) } };
    let given;
    i.respond = async (v) => { given = v; };
    await handler(i);
    return given;
  };
  assert.deepEqual(await ask("pair2", "kieran"), [{ name: "Arc Suit Kieran & Hydrapple", value: "234|1019|2" }]);
  assert.equal((await ask("team1", "Rika & Great Tusk, red"))[0].value, "Rika & Great Tusk, Red (1996) & Pikachu");
});
test("answers with the picture; post makes it public; text when drawing fails", async () => {
  const { createCompareFlow } = await import("../src/compare.mjs");
  const deps = { run: async () => [row()], icons: async () => new Map(), render: async () => Buffer.from("png") };
  const backend = { pairCatalog: async () => catalog };
  const i = interaction([]);
  await createCompareFlow(backend, deps).command(i, { pair1: "sabi" });
  assert.equal(i.responses[0].files[0].name, "compare.png");
  assert.match(i.responses[0].files[0].description, /always caps from 13 buffs/);
  const p = interaction([]);
  await createCompareFlow(backend, deps).command(p, { pair1: "sabi", post: true });
  assert.equal(p.responses.find((r) => r.followUp).followUp.files.length, 1);
  const t = interaction([]);
  await createCompareFlow(backend, { ...deps, render: async () => { throw new Error("no binary"); } }).command(t, { pair1: "sabi" });
  assert.match(t.responses[0].content, /4,740,291/);
});
const root = findBattlePlannerRoot(new URL("../../", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"));
test("engine: Sabi and Arc Suit Kieran with their usual teams", { skip: !root && "no BattlePlanner checkout" }, async () => {
  const rows = await runComparison({ pairs: [{ id: "247|0464", partners: null }, { id: "234|1019|2", partners: null }], setup: DEFAULT_SETUP });
  const [sabi, kieran] = ["247|0464", "234|1019|2"].map((id) => rows.find((r) => r.pairId === id));
  assert.ok(sabi.conditions.includes("EX Ground Zone") && kieran.conditions.includes("EX Grassy Terrain"));
  assert.ok(sabi.first.max > kieran.first.max, "Sabi's first sync is doubled");
  assert.ok(kieran.later.max > kieran.first.max, "Kieran sets a second circle with the first sync");
  assert.ok(sabi.first.max > sabi.later.max && sabi.awakening === 5 && kieran.awakening === 0);
  assert.deepEqual([sabi.incomplete, kieran.incomplete], [[], []]);
  await assert.rejects(runComparison({ pairs: [{ id: "0|0", partners: null }], setup: DEFAULT_SETUP }), /No battle data/);
});
test("engine: Kieran's Big Attack Snack counts, and moves are best after the own sync", { skip: !root && "no BattlePlanner checkout" }, async () => {
  const pairs = [{ id: "234|1019|2", partners: ["165|0101", "149|0818"] }];
  const [sync] = await runComparison({ pairs, setup: { ...DEFAULT_SETUP, syncBuffs: 8 } });
  assert.deepEqual(sync.boosts[0], { name: "Big Attack Snack (while Sitrus Berry has MP, 3 at the start)", percent: 200 });
  assert.deepEqual([sync.first.min, sync.first.max, sync.first.buffsToCap, sync.later.buffsToCap], [9_282_948, 10_314_387, 9, 7]);
  const [move] = await runComparison({ pairs, setup: { ...DEFAULT_SETUP, attack: "move" } });
  assert.deepEqual([move.attack.name, ...move.others.map((o) => o.attack.name)], ["Almighty Syrup Bomb", "Almighty Energy Ball"]);
  assert.ok(move.later.max > move.first.max && move.conditions.includes("Special Move Break"));
  assert.ok(move.boosts.every((b) => !b.name.startsWith("Big Attack Snack")), "sync only");
  assert.match(move.others[0].attack.notes.join(), /50% chance/);
});
test("engine: Ryan's PoMaTools calculation for Sabi (2026-12-23)", { skip: !root && "no BattlePlanner checkout" }, async () => {
  const kit = await loadKit(root);
  const setup = { ...DEFAULT_SETUP, cheer: 50 };
  const builds = ["247|0464", "084|0025|2", "201|0984"].map((id) => maxedBuild(kit.pairs.find((p) => p.trackerPairId === id), setup));
  // That build: cheered, no lucky skill, partners without grids, 1602 Atk and these paid tiles.
  const cells = [9, 11, 12, 14, 24, 25, 28, 41, 47, 50, 52, 53].map((n) => 1031500000 + n);
  builds[0] = { ...builds[0], luckySkillId: null, selectedGridCellIds: cells };
  const range = (syncBuffs, afterFirstSync) => { const r = evaluateIdeal(kit, builds, builds[0].pair.syncMove, setup, { syncBuffs, afterFirstSync }); return [r.min, r.max]; };
  assert.equal(range(8, false)[1], 12_000_178);
  assert.deepEqual(range(9, true), [9_352_479, 10_391_644]);
});
test("engine: Ryan's PoMaTools calculation for Arc Suit Kieran (2026-12-23)", { skip: !root && "no BattlePlanner checkout" }, async () => {
  const real = await loadKit(root);
  // No gear, but his calculation has 20/20 potential on top of 6★ EX: 40 Sp. Atk that a pair doesn't have in game.
  const setup = { ...DEFAULT_SETUP, cheer: 50, gearStat: 40 };
  const builds = ["234|1019|2", "165|0101", "084|0025|2"].map((id) => maxedBuild(real.pairs.find((p) => p.trackerPairId === id), setup));
  const grid = (pair, wanted) => real.engine.optimizeGridForScore(pair, 5, (cells) => 1 + cells.filter((c) => wanted.includes(c)).length - cells.filter((c) => [1035790025, 1035790038, 1035790041].includes(c)).length).selection;
  // Both sync power tiles, Syrup Bomb +250 and the Grassy Terrain skill, without Brainpower or paid Sp. Atk; Red's "Circle: Team S-Moves ↑ 2".
  builds[0].selectedGridCellIds = grid(builds[0].pair, [1035790018, 1035790049, 1035790050, 1035790051]);
  builds[2].selectedGridCellIds = grid(builds[2].pair, [1036500063]);
  // His calculation has Paldea Circle and Supereffective ↑ Next on, which this team doesn't have before Kieran's sync.
  const circles = ["Kanto Circle (Physical)", "Kanto Circle (Special)", "Kanto Circle (Defensive)", "Paldea Circle (Special)"];
  const circleDamageBoost = real.engine.circleMultiplier(circles, "special", builds.map((b) => b.pair)) - 1;
  const kit = { ...real, engine: { ...real.engine, evaluateAttack: (s, m) => real.engine.evaluateAttack({ ...s, state: { ...s.state, superEffectiveUpNext: true, circleDamageBoost, alliedCircleIds: circles } }, m) } };
  const range = (syncBuffs) => { const r = evaluateIdeal(kit, builds, builds[0].pair.syncMove, setup, { syncBuffs }); return [r.min, r.max]; };
  assert.deepEqual(range(5), [7_045_154, 7_827_948]);
  assert.deepEqual(range(6), [8_051_604, 8_946_227]);
});
