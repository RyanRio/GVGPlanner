import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyGridLink, applyProgressInput, buildCard, buildCustomId, copyCard, createBuildFlow, parseBuildCustomId, shareCard, slotRef, targetMember, luckyOptions } from "../src/builds.mjs";
import { createBattleData } from "../src/battle-data.mjs";
import { createHandler } from "../src/handler.mjs";
import { pairChoices, pairListChoices, resolvePairList, resolvePairRef } from "../src/pairs.mjs";
import { gearText, newBuild, parseGearInput } from "../../shared/member-builds.mjs";

const catalog = [
  { id: "001|0025", label: "Red & Pikachu" },
  { id: "002|0006", label: "Red & Charizard" },
  { id: "010|0384", label: "Lear & Hoopa" },
  { id: "020|0445", label: "Cynthia & Garchomp" },
];
const roster = { pairId: "010|0384", syncLevel: 5, isEx: true, rawValue: "7|1|5|0|1" }; // tracker 8 = 5/5 + SA 3, EX role
const context = (actor = { memberId: "ann", officer: false }) => ({
  actor,
  members: [{ id: "ann", name: "Ann", active: true }, { id: "bob", name: "Bob", active: true }],
  links: [{ userId: "111111111111111111", memberId: "ann" }, { userId: "222222222222222222", memberId: "bob" }],
});
const build = (over = {}) => ({ ...newBuild("010|0384", "ann", "Crit"), updatedAt: "2026-12-14T10:00:00.000000+00:00", ...over });
const view = (over = {}) => ({
  memberSlug: "ann", pairId: "010|0384", pairLabel: "Lear & Hoopa", memberName: "Ann", isMe: true, canEdit: true,
  build: build(), builds: [build()], others: [], roster, grid: null, luckySkills: [{ id: 13016403, name: "Super Powered 3" }], catalog,
  ...over,
});
const rowsJson = (card) => card.components.map((r) => r.toJSON());
const customIds = (card) => rowsJson(card).flatMap((r) => r.components.map((c) => c.custom_id).filter(Boolean));

test("custom ids are versioned, stable and fit Discord's 100 characters", () => {
  const id = "0b3c8e1a-1111-4222-8333-944445555666";
  assert.deepEqual(parseBuildCustomId(buildCustomId("gear", id)), { action: "gear", buildId: id });
  assert.deepEqual(parseBuildCustomId(buildCustomId("new", slotRef("ann", "010|0384"))), { action: "new", memberSlug: "ann", pairId: "010|0384" });
  assert.equal(parseBuildCustomId("gvgb0:gear:x"), null);
  assert.equal(parseBuildCustomId("gvgb1:gear:nonsense"), null);
  assert.throws(() => buildCustomId("new", slotRef("x".repeat(90), "010|0384")), /too long/);
});

test("progress modal: blank follows the roster, yes/no and level/potential are parsed and validated", () => {
  const b = applyProgressInput(build(), { moveLevel: "", ex: "yes", exRole: "", superawakening: "2", levelPotential: "200/20" });
  assert.deepEqual([b.moveLevel, b.isEx, b.exRoleUnlocked, b.superawakening, b.level, b.potential], [null, true, null, 2, 200, 20]);
  assert.equal(applyProgressInput(build({ potential: 7 }), { levelPotential: "150" }).potential, 7);
  assert.throws(() => applyProgressInput(build(), { moveLevel: "6", levelPotential: "200/0" }), /Move level must be 1–5/);
  assert.throws(() => applyProgressInput(build(), { ex: "maybe", levelPotential: "200/0" }), /EX: type yes, no/);
  assert.throws(() => applyProgressInput(build(), { ex: "no", exRole: "yes", levelPotential: "200/0" }), /An EX role needs EX/);
  assert.throws(() => applyProgressInput(build(), { levelPotential: "200/25" }), /Potential is 0–20/);
});

test("gear goes through the shared gear functions: blanks are 0, ranges enforced, % allowed", () => {
  assert.deepEqual(parseGearInput({ attack: "40", specialAttack: "", moveDamagePercent: "10%", syncDamagePercent: "+5" }), { attack: 40, specialAttack: 0, moveDamagePercent: 10, syncDamagePercent: 5 });
  assert.throws(() => parseGearInput({ moveDamagePercent: "150" }), /Move damage gear % must be 0–100/);
  assert.throws(() => parseGearInput({ attack: "lots" }), /not a number/);
  assert.equal(gearText({ attack: 40, specialAttack: 0, moveDamagePercent: 10, syncDamagePercent: 5 }), "Atk +40 · Sp. Atk +0 · Move dmg 10% · Sync dmg 5%");
  assert.equal(gearText({ attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 }), "none");
});

test("grid link: blank clears, a decoded link sets cells and progress, an unusable host stores the link and says so", async () => {
  assert.deepEqual((await applyGridLink(build({ gridCellIds: [1], gridLink: "x" }), " ", null, "Lear")).build.gridCellIds, []);
  const pair = { id: "10200000000", grid: [{ cellId: 11 }, { cellId: 12 }, { cellId: 13 }] };
  const battle = { decodeLink: async () => ({ pair, snapshots: [{ trainerId: "10200000000", level: 200, moveLevel: 5, superawakeningLevel: 2, potential: 20, exRoleEnabled: true, selectedGridIndices: [0, 2] }] }) };
  const done = await applyGridLink(build(), "https://pomatools.site/#/sync?data=abc", battle, "Lear & Hoopa");
  assert.deepEqual([done.build.gridCellIds, done.build.moveLevel, done.build.superawakening, done.build.isEx, done.build.gridLink], [[11, 13], 5, 2, true, "https://pomatools.site/#/sync?data=abc"]);
  assert.match(done.message, /Imported 2 grid cells/);
  const offline = { decodeLink: async () => { throw Object.assign(new Error("No battle data on the bot host."), { unavailable: true }); } };
  const kept = await applyGridLink(build({ gridCellIds: [5] }), "https://pomatools.site/#/sync?data=abc", offline, "Lear");
  assert.deepEqual(kept.build.gridCellIds, [5]);
  assert.equal(kept.build.gridLink, "https://pomatools.site/#/sync?data=abc");
  assert.match(kept.message, /Link saved, but the grid wasn't read: No battle data/);
  const broken = { decodeLink: async () => { throw new Error("Unsupported PoMaTools snapshot format 1."); } };
  await assert.rejects(applyGridLink(build(), "junk", broken, "Lear"), /Couldn't read that PoMaTools link: Unsupported/);
});

test("card: progress shows its source, edit controls only for editors, ≤5 rows, ≤25 options, link button only for short URLs", () => {
  const card = buildCard(view({ build: build({ superawakening: 1, gridLink: "https://pomatools.site/#/sync?data=abc", gear: { attack: 40, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 } }) }));
  const text = card.embeds[0].toJSON().description;
  assert.match(text, /Move level 5\/5 \(roster\) · EX yes \(roster\) · EX role unlocked \(roster\) · SA 1/);
  assert.match(text, /Gear: Atk \+40/);
  assert.ok(customIds(card).some((id) => id.startsWith("gvgb1:gear:")));
  assert.ok(rowsJson(card).flatMap((r) => r.components).some((c) => c.url === "https://pomatools.site/#/sync?data=abc"));
  assert.deepEqual(card.allowedMentions, { parse: [] });

  const many = Array.from({ length: 30 }, (_, i) => build({ id: crypto.randomUUID(), name: `B${i}` }));
  const big = buildCard(view({ build: many[0], builds: many, gridLink: "x".repeat(600) }));
  assert.ok(big.components.length <= 5);
  assert.equal(rowsJson(big)[0].components[0].options.length, 25);

  const readOnly = buildCard(view({ canEdit: false, isMe: false }));
  assert.deepEqual(customIds(readOnly).map((id) => id.split(":")[1]), ["share"]);

  const empty = buildCard(view({ build: null, builds: [] }));
  assert.match(empty.embeds[0].toJSON().description, /No saved build.*Ann's roster: 8EXR/s);
  assert.deepEqual(customIds(empty).map((id) => id.split(":")[1]), ["new", "copy"]);

  // "Open grid editor" only when the Activity is enabled, only on the clicker's own card, and the card stays ≤5 rows.
  assert.ok(!customIds(card).some((id) => id.startsWith("gvgb1:act:")));
  const withActivity = buildCard(view({ build: many[0], builds: many, gridActivity: true }));
  assert.ok(customIds(withActivity).some((id) => id.startsWith("gvgb1:act:")));
  assert.ok(withActivity.components.length <= 5);
  assert.ok(!customIds(buildCard(view({ gridActivity: true, isMe: false }))).some((id) => id.startsWith("gvgb1:act:")));

  const shared = shareCard(view(), "111111111111111111");
  assert.equal(shared.components.length, 0);
  assert.deepEqual(shared.allowedMentions, { parse: [] });
  const copy = copyCard(view(), [{ build: build({ memberSlug: "bob" }), owner: "Bob", summary: "no grid" }]);
  assert.deepEqual(rowsJson(copy).map((r) => r.components[0].type), [5, 3, 2]);
});

test("only officers open another player's builds; unlinked members are told to link", () => {
  assert.equal(targetMember(context(), undefined), "ann");
  assert.throws(() => targetMember(context(), "bob"), /Only gym officers/);
  assert.equal(targetMember(context({ memberId: null, officer: true }), "Bob"), "bob");
  assert.throws(() => targetMember(context({ memberId: null, officer: false }), undefined), /Link your Discord account/);
});

test("pairs: own roster first with its build, typed names resolve or explain the ambiguity", () => {
  const choices = pairChoices(catalog, [roster], "");
  assert.deepEqual(choices[0], { name: "Lear & Hoopa · on roster 8EXR", value: "010|0384" });
  assert.equal(choices.length, 4);
  assert.deepEqual(pairChoices(catalog, [], "red char").map((c) => c.value), ["002|0006"]);
  assert.equal(resolvePairRef(catalog, "lear").id, "010|0384");
  assert.equal(resolvePairRef(catalog, "001|0025").id, "001|0025");
  assert.throws(() => resolvePairRef(catalog, "Red"), /matches 2 pairs \(Red & Pikachu; Red & Charizard\)/);
  assert.throws(() => resolvePairRef(catalog, "Steven"), /No sync pair matches/);
  assert.deepEqual(resolvePairList(catalog, "Cynthia, Lear & Hoopa\ncynthia"), ["020|0445", "010|0384"]);
  assert.deepEqual(pairListChoices(catalog, "Lear & Hoopa, cyn").map((c) => c.value), ["Lear & Hoopa, Cynthia & Garchomp"]);
});

/* ---------------- Flow with a fake backend ---------------- */

function fakeBackend(builds) {
  const saved = [];
  return {
    saved,
    pairCatalog: async () => catalog,
    rosters: async () => [{ id: "ann", name: "Ann", active: true, pairs: [roster] }, { id: "bob", name: "Bob", active: true, pairs: [] }],
    buildsForPair: async (pairId) => builds.filter((b) => b.pairId === pairId),
    build: async (id) => builds.find((b) => b.id === id) ?? null,
    async saveBuild(actor, b) {
      saved.push(b);
      const i = builds.findIndex((x) => x.id === b.id);
      if (i >= 0) builds[i] = b;
      else builds.push(b);
      return b;
    },
    setDefaultBuild: async () => {},
    deleteBuild: async (actor, id) => builds.splice(builds.findIndex((b) => b.id === id), 1).length === 1,
  };
}
const battle = { luckySkills: async () => [], checkGrid: async () => ({ unavailable: "test" }), decodeLink: async () => { throw Object.assign(new Error("off"), { unavailable: true }); } };
function component(customId, { values, fields, userId = "111111111111111111" } = {}) {
  return {
    customId, values, user: { id: userId }, deferred: false, replied: false, responses: [],
    fields: fields && { getTextInputValue: (k) => fields[k] ?? "" },
    async deferUpdate() { this.deferred = true; },
    async deferReply() { this.deferred = true; },
    async editReply(p) { this.responses.push(p); },
    async showModal(m) { this.responses.push({ modal: m.toJSON() }); },
    async followUp(p) { this.responses.push({ followUp: p }); },
    async reply(p) { this.replied = true; this.responses.push(p); },
  };
}

test("card: an EX pair is always shown at 20 potential, from the build or else the roster", () => {
  const text = (b, r) => buildCard(view({ build: build({ potential: 5, ...b }), roster: r })).embeds[0].toJSON().description;
  assert.match(text({}, roster), /Potential 20/);
  assert.match(text({ isEx: true }, null), /Potential 20/);
  assert.match(text({ isEx: false }, roster), /Potential 5/);
  assert.match(text({}, { ...roster, isEx: false }), /Potential 5/);
});

test("flow: gear modal saves through the backend and re-renders the card", async () => {
  const mine = build();
  const backend = fakeBackend([mine]);
  const flow = createBuildFlow({ backend, battle });
  const i = component(`gvgb1:gearm:${mine.id}`, { fields: { attack: "40", moveDamagePercent: "10" } });
  await flow.component(i, { actor: {}, context: async () => context() });
  assert.deepEqual(backend.saved[0].gear, { attack: 40, specialAttack: 0, moveDamagePercent: 10, syncDamagePercent: 0 });
  assert.equal(i.responses.at(-1).content, "Saved gear.");
  assert.match(i.responses.at(-1).embeds[0].toJSON().description, /Gear: Atk \+40/);
});

test("flow: modals open from the stored build; a deleted build says so instead of failing", async () => {
  const mine = build({ notes: "hi" });
  const flow = createBuildFlow({ backend: fakeBackend([mine]), battle });
  const open = component(`gvgb1:notes:${mine.id}`);
  await flow.component(open, { actor: {}, context: async () => context() });
  assert.equal(open.responses[0].modal.custom_id, `gvgb1:notesm:${mine.id}`);
  const gone = component("gvgb1:show:0b3c8e1a-1111-4222-8333-944445555666");
  await flow.component(gone, { actor: {}, context: async () => context() });
  assert.match(gone.responses[0].content, /no longer exists/);
});

test("flow: copy from a gym-mate copies grid/gear/lucky, hands progress back to the roster; members can't edit others' builds", async () => {
  const theirs = build({ id: crypto.randomUUID(), memberSlug: "bob", name: "Bob max", moveLevel: 5, superawakening: 4, gridCellIds: [1, 2], luckySkillId: 13016403 });
  const backend = fakeBackend([theirs]);
  const flow = createBuildFlow({ backend, battle });
  const pick = component(`gvgb1:copyu:${slotRef("ann", "010|0384")}`, { values: ["222222222222222222"] });
  await flow.component(pick, { actor: {}, context: async () => context() });
  const copy = backend.saved[0];
  assert.deepEqual([copy.memberSlug, copy.moveLevel, copy.superawakening, copy.gridCellIds, copy.luckySkillId, copy.copiedFromId, copy.name],
    ["ann", null, null, [1, 2], 13016403, theirs.id, "Bob max (from Bob)"]);
  assert.match(pick.responses.at(-1).content, /Copied Bob's \*\*Bob max\*\*/);

  const edit = component(`gvgb1:lucky:${theirs.id}`, { values: ["none"] });
  await assert.rejects(flow.component(edit, { actor: {}, context: async () => context() }), /only change your own builds/);
  assert.equal(backend.saved.length, 1);
  // Officers can.
  await flow.component(edit, { actor: {}, context: async () => context({ memberId: "ann", officer: true }) });
  assert.equal(backend.saved.at(-1).luckySkillId, null);
});

test("flow: delete asks first, then removes the build and shows what's left", async () => {
  const mine = build();
  const backend = fakeBackend([mine]);
  const flow = createBuildFlow({ backend, battle });
  const ask = component(`gvgb1:del:${mine.id}`);
  await flow.component(ask, { actor: {}, context: async () => context() });
  assert.match(ask.responses[0].content, /Delete \*\*Crit\*\*/);
  const ok = component(`gvgb1:delok:${mine.id}`);
  await flow.component(ok, { actor: {}, context: async () => context() });
  assert.equal(ok.responses[0].content, "Deleted **Crit**.");
  assert.match(ok.responses[0].embeds[0].toJSON().description, /No saved build/);
});

test("handler: old card versions and errors reply privately without touching the card", async () => {
  const config = { guildId: "111111111111111111", channelIds: ["222222222222222222"], allowAllChannels: false };
  const handler = createHandler(config, { context: async () => context() }, undefined, { battle });
  const i = { ...component("gvgb0:gear:x"), guildId: config.guildId, channelId: config.channelIds[0], member: { roles: [] }, isButton: () => true };
  await handler(i);
  assert.match(i.responses[0].content, /older version of the bot/);
  assert.equal(i.responses[0].flags, 64);
});

/* ---------------- BattlePlanner on the bot host (skipped without generated data) ---------------- */

const root = fileURLToPath(new URL("../../", import.meta.url));
const indexFile = `${root}public/battle-data/index.json`;
test("battle data: a PoMaTools link decodes with BattlePlanner's own decoder and the grid validates", { skip: !existsSync(indexFile) && "no public/battle-data" }, async () => {
  const data = createBattleData();
  const index = JSON.parse(readFileSync(indexFile, "utf8"));
  const adjacentToCenter = (pair) => pair.grid.findIndex((c) => c.energyCost > 0 && c.requiredMoveLevel <= 1
    && pair.grid.some((o) => o.energyCost === 0 && Math.max(Math.abs(o.x - c.x), Math.abs(o.y - c.y), Math.abs(o.z - c.z)) === 1));
  let entry, pair, free = -1;
  for (const p of index) {
    if (p.trackerPairId.startsWith("unmapped:") || index.filter((o) => o.trackerPairId === p.trackerPairId).length !== 1) continue;
    const file = `${root}public/battle-data/pairs/${p.id}.json`;
    if (!existsSync(file)) continue;
    [entry, pair] = [p, JSON.parse(readFileSync(file, "utf8"))];
    free = adjacentToCenter(pair);
    if (free >= 0) break;
  }
  assert.ok(free >= 0, "no pair with a cell next to the center");
  // Snapshot format 254: one slot, trainer id (6 bytes), level, bonus level, potential, role, 4+4+2+3+1 skipped, 0 rebuffs, grid indices.
  const id = BigInt(entry.id);
  const bytes = [254, 1, 1, ...Array.from({ length: 6 }, (_, k) => Number((id >> BigInt(8 * (5 - k))) & 255n)), 200, 5, 20, 0, ...Array(14).fill(0), 0, 1, free];
  const link = `https://pomatools.site/#/sync?data=${Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_")}`;
  const done = await applyGridLink(build({ pairId: entry.trackerPairId }), link, data, entry.displayName);
  assert.deepEqual(done.build.gridCellIds, [pair.grid[free].cellId]);
  const check = await data.checkGrid(entry.trackerPairId, done.build.gridCellIds, 5);
  assert.equal(check.valid, true, JSON.stringify(check));
});

test("battle data: a pair's lucky skills start with its own cookies", { skip: !existsSync(indexFile) && "no public/battle-data" }, async () => {
  const data = createBattleData();
  const skills = await data.luckySkills("065|0018|2");
  assert.deepEqual([skills[0].name, skills[0].cookie], ["Blue’s Sense of Seniority", "gym-battle"]);
  assert.match(skills[0].description, /sync buff/);
  assert.deepEqual(await data.luckySkills("no such pair"), []);
});

test("the lucky skill dropdown fits Discord's 25 options and keeps the saved one", () => {
  const skills = [{ id: 1, name: "Blue’s Sense of Seniority", cookie: "gym-battle", description: "x".repeat(300) }, ...Array.from({ length: 34 }, (_, i) => ({ id: i + 2, name: `Skill ${i + 2}` }))];
  const options = luckyOptions(skills, 35);
  assert.equal(options.length, 25);
  assert.equal(options[1].label, "Gym Battle cookie: Blue’s Sense of Seniority");
  assert.equal(options[1].description.length, 100);
  assert.deepEqual(options.filter((o) => o.default).map((o) => o.value), ["35"]);
  assert.equal(new Set(options.map((o) => o.value)).size, 25);
  assert.equal(luckyOptions([], 7).at(-1).label, "Lucky skill 7");
  assert.deepEqual(luckyOptions(skills, null).filter((o) => o.default).map((o) => o.value), ["none"]);
});
