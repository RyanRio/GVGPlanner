import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { allCommands } from "../src/commands.mjs";
import { createHandler } from "../src/handler.mjs";
import { createRotationFlow, rotationEntries, rotationMenu, rotationMessages, writeRotations } from "../src/rotations.mjs";

const sql = readFileSync(new URL("../../supabase/migrations/20261224070000_shared_rotations.sql", import.meta.url), "utf8");
const starters = JSON.parse(sql.split("$rotations$")[1]).map((r, i) => ({ id: `s${i}`, leaderSlot: null, name: r.name, pairIds: r.pairIds, tickets: r.tickets, createdAt: "2026-12-23T00:00:00Z", recipe: r.recipe }));
const own = (id, patch = {}) => ({ id, leaderSlot: 2, name: `Own ${id}`, pairIds: ["067|0642"], tickets: 2, createdAt: "2026-12-24T00:00:00Z", recipe: { line: null, steps: [], builds: [] }, ...patch });
const catalog = [["084|0025|2", "Red (1996) & Pikachu"], ["067|0642", "Hilbert & Thundurus"], ["065|0145", "Blue (Champion) & Zapdos"], ["224|1024", "Juliana (Anniversary 2026) & Terapagos"],
  ["165|0101", "Ball Guy (Sygna Suit) & Electrode"], ["234|1019|2", "Kieran (Arc Suit) & Hydrapple"]].map(([id, label]) => ({ id, label }));
const leaders = [{ slot: 2, name: "Misty", weakness: "Grass" }];
const context = async () => ({ challenge: { id: "c", leaders } });

const interaction = (customId, values) => ({
  customId, values, sent: [], guildId: "1", channelId: "2", user: { id: "3" }, member: { roles: [] }, isStringSelectMenu: () => Boolean(values), isButton: () => !values,
  async deferUpdate() { this.deferred = true; }, async editReply(p) { this.sent.push({ edit: p }); }, async followUp(p) { this.sent.push({ post: p }); },
});

test("a chain is one entry, and the newest version of each run counts", () => {
  const edit = { ...starters[0], id: "edit", createdAt: "2026-12-24T03:00:00Z" };
  const entries = rotationEntries([own("a"), ...starters, edit], leaders);
  assert.deepEqual(entries.map((e) => [e.name, e.target, e.runs.map((r) => r.id)]), [["Electric conga", "Any leader", ["edit", "s1"]], ["Grass conga", "Any leader", ["s2", "s3"]], ["Own a", "Misty", ["a"]]]);
  assert.ok(entries[0].ids.has("s0"), "a menu from before the edit still finds it");
  assert.deepEqual(entries.map((e) => e.runs[0].weakness), ["Electric", "Grass", "Grass"]);
});
test("the menu keeps to Discord's 25 options and pages the rest", () => {
  const entries = rotationEntries(Array.from({ length: 30 }, (_, i) => own(`r${i}`)), leaders);
  const [first, second] = [0, 1].map((page) => rotationMenu(entries, catalog, { page }).map((r) => r.toJSON()));
  assert.equal(first[0].components[0].options.length, 25);
  assert.equal(second[0].components[0].options.length, 5);
  assert.deepEqual(second[1].components.map((b) => [b.label, b.disabled]), [["Previous", false], ["Next", true]]);
  assert.equal(first[0].components[0].options[0].description, "Misty · 2 tickets · Hilbert");
});
test("a long rotation is split between lines", () => {
  const [entry] = rotationEntries([own("a")], leaders);
  const messages = rotationMessages(entry, [Array(40).fill("Hilbert Wildbolt Storm (1 SMUN), ".repeat(3)).join("\n")], catalog);
  assert.ok(messages.length > 1 && messages.every((m) => m.length <= 2000));
});
test("picking shows it privately, the button posts it, and it is written once", async () => {
  let writes = 0;
  const flow = createRotationFlow({ rotations: async () => starters, pairCatalog: async () => catalog, buildsFor: async () => [] }, { write: async ({ runs }) => { writes++; return runs.map(() => "Blue sync"); } });
  const pick = interaction("gvgr1:pick:0", ["s0"]);
  await flow.component(pick, { context });
  assert.match(pick.sent[0].edit.content, /^\*\*Electric conga\*\* · Any leader · 1 ticket per run\n__First run__ · Red, Hilbert, Blue\nBlue sync\n\n__Next runs__ · Juliana, Hilbert, Red\nBlue sync$/);
  const button = pick.sent[0].edit.components[1].toJSON().components[0];
  assert.equal(button.custom_id, "gvgr1:post:0:s0");
  const post = interaction(button.custom_id);
  await flow.component(post, { context });
  assert.equal(post.sent[0].post.flags, 0);
  assert.equal(post.sent[0].post.content, pick.sent[0].edit.content);
  assert.equal(writes, 1);
  await assert.rejects(flow.component(interaction("gvgr1:pick:0", ["gone"]), { context }), /deleted/);
});
test("/rotation opens the menu privately, in approved channels only", async () => {
  const backend = { context, rotations: async () => starters, pairCatalog: async () => catalog };
  const run = async (channelId) => {
    const i = { ...interaction(""), commandName: "rotation", channelId, options: { data: [], getSubcommand: () => null }, isChatInputCommand: () => true, isAutocomplete: () => false, isButton: () => false,
      async deferReply(p) { this.deferred = true; this.flags = p.flags; }, async reply(p) { this.sent.push({ edit: p }); } };
    await createHandler({ guildId: "1", channelIds: ["2"] }, backend)(i);
    return i;
  };
  const ok = await run("2");
  assert.equal(ok.flags, 64);
  assert.equal(ok.sent[0].edit.components[0].toJSON().components[0].options.length, 2);
  assert.match((await run("9")).sent[0].edit.content, /approved/);
  assert.ok(allCommands.some((c) => c.name === "rotation"));
});
test("the worker writes it as the site does", { skip: findBattlePlannerRoot() ? false : "needs a BattlePlanner checkout" }, async () => {
  const [entry] = rotationEntries(starters);
  const names = Object.fromEntries(catalog.map((p) => [p.id, p.label.split(" & ")[0]]));
  const texts = await writeRotations({ runs: entry.runs, builds: [], names });
  assert.match(texts[0], /^Blue Discharge, Red I Better Go!\n\nBlue sync, Hilbert Wildbolt Storm \(1 SMUN\), .*\n\nRed sync, Hilbert A Path to Victory! on Red, .*Red Glorious Thunder \(9 SMUN\)$/);
  assert.match(texts[1], /^Juliana sync/);
  await assert.rejects(writeRotations({ runs: [{ ...entry.runs[0], recipe: {} }], builds: [], names }), /without its steps/);
});
