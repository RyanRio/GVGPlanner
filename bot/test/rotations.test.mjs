import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { allCommands } from "../src/commands.mjs";
import { createHandler } from "../src/handler.mjs";
import { chainEntries, createRotationFlow, filledFolders, readSeconds, rotationEntries, rotationMenu, rotationMessages, writeRotations } from "../src/rotations.mjs";

const sql = readFileSync(new URL("../../supabase/migrations/20261224070000_shared_rotations.sql", import.meta.url), "utf8");
const starters = JSON.parse(sql.split("$rotations$")[1]).map((r, i) => ({ id: `s${i}`, leaderSlot: null, name: r.name, pairIds: r.pairIds, tickets: r.tickets, createdAt: "2026-12-23T00:00:00Z", recipe: r.recipe }));
const own = (id, patch = {}) => ({ id, leaderSlot: 2, name: `Own ${id}`, pairIds: ["067|0642"], tickets: 2, createdAt: "2026-12-24T00:00:00Z", recipe: { line: null, steps: [], builds: [] }, ...patch });
const catalog = [["084|0025|2", "Red (1996) & Pikachu", "Electric"], ["067|0642", "Hilbert & Thundurus", "Electric"], ["065|0145", "Blue (Champion) & Zapdos"], ["224|1024", "Juliana (Anniversary 2026) & Terapagos"],
  ["165|0101", "Ball Guy (Sygna Suit) & Electrode"], ["234|1019|2", "Kieran (Arc Suit) & Hydrapple"]].map(([id, label, type]) => ({ id, label, type }));
const leaders = [{ slot: 2, name: "Misty", weakness: "Grass" }];
const context = async () => ({ challenge: { id: "c", leaders } });

const cheap = { id: "11111111-1111-1111-1111-111111111111", name: "Off-type, few tickets", firstCircuit: 4, lastCircuit: 6, rotations: ["shared:Grass conga", "saved:a", "saved:gone"] };
const foldersOf = (saved, own = []) => filledFolders(rotationEntries(saved, leaders), saved, own, catalog, leaders);
const options = (row) => row.toJSON().components[0].options.map((o) => [o.label, o.description, o.value]);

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
test("attacks in a row are one entry with a run for each", () => {
  const next = [{ tickets: 1, steps: [], builds: [{ pairId: "084|0025|2" }] }];
  const [entry] = rotationEntries([own("c", { recipe: { line: null, steps: [{ kind: "action", actorId: "a", actionId: "b", label: "Hit" }], builds: [], next } })], leaders);
  assert.deepEqual(entry.runs.map((r) => [r.attack, r.tickets, r.pairIds]), [[0, 2, ["067|0642"]], [1, 1, ["084|0025|2"]]]);
  const [text] = rotationMessages(entry, ["Hit", "Bolt"], catalog);
  assert.equal(text, "**Own c** · Misty · 2-1 tickets\n__Attack 1__ · Hilbert\nHit\n\n__Attack 2__ · Red\nBolt");
});
test("the menu keeps to Discord's 25 options and pages the rest", () => {
  const folders = foldersOf(Array.from({ length: 30 }, (_, i) => own(`r${i}`)));
  const [first, second] = [0, 1].map((page) => rotationMenu(folders, catalog, { folder: folders[0], page }).slice(1).map((r) => r.toJSON()));
  assert.equal(first[0].components[0].options.length, 25);
  assert.equal(second[0].components[0].options.length, 5);
  assert.deepEqual(second[1].components.map((b) => [b.label, b.disabled]), [["Previous", false], ["Next", true]]);
  assert.equal(first[0].components[0].options[0].description, "Misty · 2 tickets · Hilbert");
});
test("the gym's folders come first, then one per type, and a rotation can be in several", () => {
  const folders = foldersOf([own("a"), ...starters], [cheap, { ...cheap, id: "empty", name: "Empty", rotations: ["saved:gone"] }]);
  assert.deepEqual(folders.map((f) => [f.name, f.entries.map((e) => e.name)]), [["Off-type, few tickets", ["Grass conga", "Own a"]], ["Electric", ["Electric conga", "Own a"]], ["Grass", ["Grass conga"]]]);
  assert.deepEqual(options(rotationMenu(folders, catalog)[0]), [["Off-type, few tickets", "C4 to C6 · 2 rotations", cheap.id], ["Electric", "2 rotations", "Electric"], ["Grass", "1 rotation", "Grass"]]);
});
test("members find what they play in the plan in their own folder, and outsiders don't", async () => {
  const flow = createRotationFlow({ privateRotations: async () => ({ rotations: [], chains: [] }), rotations: async () => [own("a"), own("b")], pairCatalog: async () => catalog, rotationFolders: async () => [], buildsFor: async () => [] }, { write: async ({ runs }) => runs.map(() => "x") });
  const attempts = [{ memberId: "ash", play: { rotation: "saved:a" } }, { memberId: "brock", play: { rotation: "saved:b" } }];
  const members = [["ash", "Ash"], ["brock", "Brock"], ["misty", "Misty"]].map(([id, name]) => ({ id, name, active: true }));
  const planned = async () => ({ ...(await context()), members, actor: { memberId: "brock" }, workspace: { cells: [{ leader_slot: 2, circuit: 4, attempts }] } });
  const all = interaction("gvgr1:folder", ["more:0"]), mine = interaction("gvgr1:folder", ["member-brock"]);
  await flow.component(all, { context: planned });
  assert.deepEqual(options(all.sent[0].edit.components[0]).map(([label]) => label), ["Brock", "Electric", "Ash"]);
  await flow.component(mine, { context: planned });
  assert.deepEqual(options(mine.sent[0].edit.components[1]).map(([label]) => label), ["Own b"]);
  // The database leaves a private plan out of an outsider's context.
  const guest = interaction("gvgr1:folder", ["more:0"]);
  await flow.component(guest, { context: async () => ({ ...(await planned()), actor: { planPrivate: true }, workspace: { cells: [] } }) });
  assert.deepEqual(options(guest.sent[0].edit.components[0]).map(([label]) => label), ["Electric"]);
});
test("more folders than a menu takes are paged, and ids stay within Discord's 100", async () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ ...cheap, id: `${cheap.id.slice(0, -2)}${i + 10}`, name: `F${i + 10}`, rotations: ["shared:Grass conga"] }));
  const flow = createRotationFlow({ privateRotations: async () => ({ rotations: [], chains: [] }), rotations: async () => starters, pairCatalog: async () => catalog, rotationFolders: async () => many, buildsFor: async () => [] }, { write: async ({ runs }) => runs.map(() => "x") });
  const next = interaction("gvgr1:folder", ["more:1"]);
  await flow.component(next, { context });
  const second = options(next.sent[0].edit.components[0]);
  assert.equal(next.sent[0].edit.components.length, 1);
  assert.deepEqual([second.length, second[0][0], second.at(-1)], [9, "F34", ["More folders", "Page 2 of 2", "more:0"]]);
  const pick = interaction(`gvgr1:pick:0:${many[29].id}`, ["s2"]);
  await flow.component(pick, { context });
  assert.ok(options(pick.sent[0].edit.components[0]).some(([label]) => label === "F39"), "the page of the open folder");
  assert.ok(pick.sent[0].edit.components.flatMap((r) => r.toJSON().components).every((c) => c.custom_id.length <= 100));
});
test("a long rotation is split between lines", () => {
  const [entry] = rotationEntries([own("a")], leaders);
  const messages = rotationMessages(entry, [Array(40).fill("Hilbert Wildbolt Storm (1 SMUN), ".repeat(3)).join("\n")], catalog);
  assert.ok(messages.length > 1 && messages.every((m) => m.length <= 2000));
});
test("picking shows it privately, the button posts it, and it is written once", async () => {
  let writes = 0;
  const flow = createRotationFlow({ privateRotations: async () => ({ rotations: [], chains: [] }), rotations: async () => starters, pairCatalog: async () => catalog, rotationFolders: async () => [cheap], buildsFor: async () => [] }, { write: async ({ runs }) => { writes++; return runs.map(() => "Blue sync"); } });
  const open = interaction("gvgr1:folder", ["Electric"]);
  await flow.component(open, { context });
  assert.match(open.sent[0].edit.content, /Pick a rotation/);
  assert.deepEqual(options(open.sent[0].edit.components[1]).map(([label]) => label), ["Electric conga"]);
  const pick = interaction(open.sent[0].edit.components[1].toJSON().components[0].custom_id, ["s0"]);
  await flow.component(pick, { context });
  assert.match(pick.sent[0].edit.content, /^\*\*Electric conga\*\* · Any leader · 1 ticket per run\n__First run__ · Red, Hilbert, Blue\nBlue sync\n\n__Next runs__ · Juliana, Hilbert, Red\nBlue sync$/);
  const button = pick.sent[0].edit.components[2].toJSON().components[0];
  assert.equal(button.custom_id, "gvgr1:post:0:s0");
  const post = interaction(button.custom_id);
  await flow.component(post, { context });
  assert.equal(post.sent[0].post.flags, 0);
  assert.equal(post.sent[0].post.content, pick.sent[0].edit.content);
  assert.equal(writes, 1);
  // A menu from before folders, and one whose folder was deleted meanwhile.
  const old = interaction("gvgr1:pick:0", ["s0"]), gone = interaction("gvgr1:page:1:deleted");
  await flow.component(old, { context });
  assert.equal(old.sent[0].edit.content, pick.sent[0].edit.content);
  await flow.component(gone, { context });
  assert.match(gone.sent[0].edit.content, /Pick a folder/);
  await assert.rejects(flow.component(interaction("gvgr1:pick:0", ["gone"]), { context }), /deleted/);
});
test("rotations that are private to the gym's players aren't listed or opened for others", async () => {
  const catalogs = { pairCatalog: async () => catalog, rotationFolders: async () => [], buildsFor: async () => [] };
  const flow = createRotationFlow({ ...catalogs, rotations: async () => [own("a"), own("b")], attackChains: async () => [],
    privateRotations: async (who) => ({ rotations: who.p_actor_id === "guest" ? ["a"] : [], chains: [] }) }, { write: async ({ runs }) => runs.map(() => "x") });
  const listed = async (p_actor_id) => {
    const i = interaction(""), actor = { p_actor_id };
    await flow.command(i, await context(), actor);
    const menu = i.sent[0].edit;
    return JSON.stringify(menu.components.map((r) => r.toJSON()));
  };
  assert.ok((await listed("player")).includes('"value":"a"'));
  const seen = await listed("guest");
  assert.ok(!seen.includes('"value":"a"') && seen.includes('"value":"b"'));
  await assert.rejects(flow.component(interaction("gvgr1:post:0:a"), { actor: { p_actor_id: "guest" }, context }), /was deleted/);
});
test("without a rotation to show, others learn that they are private and players that there are none", async () => {
  const says = async (rows, hidden) => {
    const i = interaction(""), flow = createRotationFlow({ pairCatalog: async () => catalog, rotationFolders: async () => [], buildsFor: async () => [], rotations: async () => rows, attackChains: async () => [],
      privateRotations: async () => ({ rotations: hidden, chains: [] }) }, { write: async () => [] });
    await flow.command(i, await context(), {});
    return i.sent[0].edit.content;
  };
  assert.match(await says([own("a")], ["a"]), /only for its members/);
  assert.match(await says([], []), /no saved rotations yet/);
});
test("a move that takes too long is reported about the version that was read", async () => {
  const saved = [], edit = { ...starters[2], id: "edit", createdAt: "2026-12-24T03:00:00Z", recipe: { ...starters[2].recipe, steps: starters[2].recipe.steps.slice(0, 1) } };
  const actor = { p_actor_id: "3" };
  const flow = createRotationFlow({ privateRotations: async () => ({ rotations: [], chains: [] }), rotations: async () => [...starters, edit], pairCatalog: async () => catalog, rotationFolders: async () => [], buildsFor: async () => [],
    reportRotationTime: async (who, report) => { saved.push([who, report]); return report.step === null ? null : "Meteor Quick Attack"; } }, { write: async ({ runs }) => runs.map(() => "x") });
  const post = interaction("gvgr1:post:0:edit");
  await flow.component(post, { actor, context });
  assert.equal(post.sent.at(-1).post.components[0].toJSON().components[0].custom_id, "gvgr1:slow:0:edit", "a posted rotation has the button too");
  const slow = interaction("gvgr1:slow:0:s2");
  await flow.component(slow, { actor, context });
  assert.equal(slow.sent[0].post.flags, 64);
  const listed = options(slow.sent[0].post.components[0]);
  assert.deepEqual(listed[0], ["The whole rotation", "Or you don't know which move", "s2:"]);
  assert.ok(listed.filter(([, , value]) => value.startsWith("s2:")).length > 5, "the steps of the version read, not of the edit");
  assert.ok(listed.some(([, description]) => /^First run · used \d times$/.test(description)) && listed.some(([, , value]) => value.startsWith("s3:")));
  assert.equal(new Set(listed.map(([, , value]) => value)).size, listed.length);

  let modal = null;
  const [label, , value] = listed[2];
  await flow.component({ ...interaction("gvgr1:slowpick", [value]), component: { options: [{ label, value }] }, async showModal(m) { assert.ok(!this.deferred); modal = m.toJSON(); } }, { actor, context });
  assert.deepEqual([modal.title, modal.custom_id], [label.slice(0, 45), `gvgr1:slowsave:${value}`]);
  const submit = async (customId, seconds, note = "") => {
    const i = { ...interaction(customId), member: { displayName: "Ash" }, fields: { getTextInputValue: (id) => ({ seconds, note })[id] } };
    await flow.component(i, { actor, context });
    return i.sent[0].edit;
  };
  const done = await submit(modal.custom_id, "15 s", "long animation");
  assert.match(done.content, /Meteor Quick Attack takes about 15 s/);
  assert.deepEqual(done.components, []);
  assert.match((await submit("gvgr1:slowsave:s2:", "")).content, /the rotation is too long/);
  assert.deepEqual(saved, [[actor, { simulationId: "s2", step: Number(value.split(":")[1]), seconds: 15, note: "long animation", actorName: "Ash" }], [actor, { simulationId: "s2", step: null, seconds: null, note: "", actorName: "Ash" }]]);
  await assert.rejects(submit(modal.custom_id, "a while"), /Nothing was recorded/);
  assert.deepEqual(["", "15", "7,5 sec", "20 seconds"].map(readSeconds), [null, 15, 8, 20]);
  for (const bad of ["0", "601", "-3", "1:30"]) assert.throws(() => readSeconds(bad));
});
test("/rotation opens the menu privately, in approved channels only", async () => {
  const backend = { context, privateRotations: async () => ({ rotations: [], chains: [] }), rotations: async () => starters, pairCatalog: async () => catalog, rotationFolders: async () => [] };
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
  assert.match(texts[0], /^Blue Discharge, Red TM \(I Better\)\n\nBlue sync, Hilbert Wildbolt \(1 SMUN\), .*\n\nRed sync, Hilbert TM \(Path on Red\), .*Red Glorious \(9 SMUN\)$/);
  assert.match(texts[1], /^Juliana sync/);
  const { shared: _, ...first } = entry.runs[0].recipe, next = [{ ...entry.runs[1].recipe, tickets: 1 }];
  const chain = rotationEntries([own("c", { pairIds: entry.runs[0].pairIds, recipe: { ...first, next } })], leaders)[0];
  const [one, two] = await writeRotations({ runs: chain.runs, builds: [], names });
  assert.equal(one, texts[0]);
  assert.match(two, /^Juliana sync/);
  await assert.rejects(writeRotations({ runs: [{ ...entry.runs[0], recipe: {} }], builds: [], names }), /without its steps/);
});

test("the moves of a planned attempt: a saved rotation, its second attack, or the attempt's own", { skip: findBattlePlannerRoot() ? false : "needs a BattlePlanner checkout" }, async () => {
  const { shared: _, ...first } = starters[0].recipe, { shared: __, ...second } = starters[1].recipe, next = [{ ...second, tickets: 1 }];
  const saved = [own("a", { name: "Bolts", pairIds: starters[0].pairIds, recipe: { ...first, line: null } }), own("c", { name: "Two hits", pairIds: starters[0].pairIds, recipe: { ...first, line: null, next } })];
  const flow = createRotationFlow({ privateRotations: async () => ({ rotations: [], chains: [] }), rotations: async () => saved, pairCatalog: async () => catalog, rotationFolders: async () => [], buildsFor: async () => [] });
  const moves = async (play) => { const { messages, components } = await flow.moves({ challenge: { id: "c", leaders } }, { play, weakness: "Electric", title: "Misty C4 attack" }); return [messages.join("\n"), components.length]; };
  const [[one, slow], [two], [mine, none]] = await Promise.all([moves({ rotation: "saved:a" }), moves({ rotation: "saved:c#2" }), moves({ own: { ...first, tickets: 2, teamId: null } })]);
  assert.match(one, /^\*\*Misty C4 attack\*\* · Bolts · 2 tickets\nRed, Hilbert, Blue\n\nBlue Discharge/);
  assert.match(two, /Two hits · attack 2 · 1 ticket\n.*\n\nJuliana sync/);
  assert.match(mine, /Moves made for this battle · 2 tickets\n.*\n\nBlue Discharge/);
  assert.deepEqual([slow, none], [1, 0], "a time report is about a saved rotation");
  await assert.rejects(moves({ rotation: "saved:gone" }), /was deleted/);
});

test("a rotation with several attacks is one entry, and what is only a part of it isn't listed on its own", async () => {
  const step = [{ kind: "action", actorId: "a", actionId: "b", label: "Hit" }], recipe = { line: null, steps: step, builds: [] }, id = "22222222-2222-2222-2222-222222222222";
  const saved = [own("a", { recipe, tickets: 1 }), own("b", { recipe }), own("c", { recipe: { ...recipe, next: [{ tickets: 1, steps: step, builds: [{ pairId: "084|0025|2" }] }] } })];
  const attempts = [{ tickets: 1, team: [], play: { ends: { defenseRank: -6 } } }, { tickets: 1, team: [], play: { rotation: "saved:a" } }, { tickets: 2, team: [], play: { rotation: "saved:b", part: true } }, { tickets: 1, team: [], play: { rotation: "saved:c#2" } }, { tickets: 1, team: [], play: { rotation: "saved:gone" } }];
  const chains = [{ id, name: "One two", guestName: null, slot: 2, circuit: 9, attempts, updatedAt: "x" }], asked = [];
  const flow = createRotationFlow({ privateRotations: async () => ({ rotations: [], chains: [] }), rotations: async () => saved, pairCatalog: async () => catalog, rotationFolders: async () => [{ ...cheap, rotations: [`chain:${id}`, "saved:b"] }], buildsFor: async () => [], attackChains: async () => chains },
    { write: async ({ runs }) => { asked.push(...runs.map((r) => [r.pairIds[0], r.attack])); return runs.map((_, i) => `text ${i}`); } });
  const menu = interaction("");
  await flow.command(menu, await context());
  const open = interaction("gvgr1:folder", [cheap.id]), type = interaction("gvgr1:folder", ["Electric"]), grass = interaction("gvgr1:folder", ["Grass"]);
  for (const i of [open, type, grass]) await flow.component(i, { context });
  assert.deepEqual(options(open.sent[0].edit.components[1]), [["One two", "Misty C9 · 1-1-2-1-1 tickets · ", id]]);
  assert.deepEqual(options(type.sent[0].edit.components[1]).map(([label]) => label), ["Own a", "Own c"]);
  assert.deepEqual(options(grass.sent[0].edit.components[1]).map(([label]) => label), ["One two"]);
  const pick = interaction(open.sent[0].edit.components[1].toJSON().components[0].custom_id, [id]);
  await flow.component(pick, { context });
  const { content, components } = pick.sent[0].edit;
  assert.match(content, /Attack 1.*\nLeaves Def −6\n[^]*Attack 2.*\ntext 0\n[^]*Attack 3.*\ntext 1\n[^]*Attack 4.*\ntext 3\n[^]*Attack 5.*\nIts rotation was deleted/);
  assert.deepEqual(asked, [["067|0642", 0], ["067|0642", 0], ["067|0642", 0], ["084|0025|2", 1]]);
  assert.deepEqual(components.at(-1).toJSON().components.map((b) => b.custom_id), [`gvgr1:post:0:${id}`, `gvgr1:see::${id}`]);
  const post = interaction(`gvgr1:post:0:${id}`);
  await flow.component(post, { context });
  assert.deepEqual([post.sent[0].post.content, post.sent[0].post.components.length], [content, 0]);
  assert.equal(chainEntries(chains, []).length, 1);
});
