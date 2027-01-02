// A rotation shared by its link: what counts as a link, who may see it, and the timeline and grids it becomes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { createWorld, find } from "../preview/world.mjs";
import { createBattleData } from "../src/battle-data.mjs";
import { iconsOf, timelineSvgs } from "../src/timeline-card.mjs";
import { createRotationShare, playShared, readRotationLink, splitFiles, splitLines } from "../src/rotation-share.mjs";

const ID = "50000000-0000-4000-8000-000000000000", PLAN = "60000000-0000-4000-8000-000000000000";
const skip = findBattlePlannerRoot() ? false : "needs a BattlePlanner checkout";
const battle = createBattleData({});

test("a link of a rotation, of attacks in a row, or only the id", () => {
  assert.deepEqual(readRotationLink(`https://example.com/?plan=${PLAN}&tool=rotations&rotation=${ID}`), { id: ID, plan: PLAN });
  assert.deepEqual(readRotationLink(` <https://example.com/?tool=rotations&chain=${ID.toUpperCase()}#top> `), { id: ID, plan: null });
  assert.deepEqual(readRotationLink(ID), { id: ID, plan: null });
  for (const wrong of ["", null, "https://example.com", "https://example.com/?rotation=12", "50000000"]) assert.throws(() => readRotationLink(wrong), /Copy link/);
});
test("long texts and large pictures go over several messages", () => {
  const parts = splitLines(Array.from({ length: 100 }, () => "x".repeat(99)));
  assert.ok(parts.length === 6 && parts.every((p) => p.length <= 2000));
  const file = (mb) => ({ attachment: { length: mb * 1_000_000 } });
  assert.deepEqual(splitFiles([file(5), file(3), file(2), file(12), file(1)]).map((g) => g.length), [2, 1, 1, 1]);
  assert.deepEqual(splitFiles(Array.from({ length: 12 }, () => file(0.1))).map((g) => g.length), [10, 2]);
});
test("a private or deleted rotation isn't drawn, also when somebody else just had it", async () => {
  const world = createWorld({ battle });
  let plays = 0;
  const share = createRotationShare({ ...world.backend, privateRotations: async (who) => ({ rotations: who.guest ? [ID] : [], chains: [] }) },
    { battle, icons: async () => new Map(), effectIcons: async () => new Map(), render: async () => Buffer.from("x"), play: async () => { plays++; return { name: "Conga", place: "Misty C1", outcome: "", attacks: [{ label: "", tickets: 1, damage: "", timeline: null, text: "Blue sync", notes: [], builds: [], pairIds: [] }] }; } });
  const open = (id, who) => share.messages({ id, plan: null }, world.context, who);
  assert.equal((await open(ID, {}))[0].content, "**Conga** · Misty C1 · 1 ticket\n1 ticket\n\nBlue sync");
  await open(ID, {});
  assert.equal(plays, 1);
  await assert.rejects(open(ID, { guest: true }), /only for the gym's members/);
  await assert.rejects(open(PLAN, {}), /can't find that rotation/);
});
test("the conga's two runs, each with every move in its timeline and a grid per pair", { skip }, async () => {
  const world = createWorld({ battle });
  let request, shared;
  const share = createRotationShare(world.backend, { battle, icons: async () => new Map(), effectIcons: async () => new Map(), render: async (svg) => Buffer.from(svg), play: async (r) => (shared = await playShared(request = r)) });
  const messages = await share.messages({ id: ID, plan: null }, world.context, {});
  assert.deepEqual(shared.attacks.map((a) => a.label), ["First run", "Next runs"]);
  const [first] = shared.attacks, steps = request.sims.find((s) => s.id === ID).recipe.steps, tiles = first.timeline.rows.flatMap((r) => r.tiles);
  assert.equal(tiles.length, steps.length);
  assert.ok(iconsOf(first.timeline).length > 10 && first.timeline.rows.every((r) => r.health.length === 3));
  assert.match(messages[0].content, /^\*\*Electric conga\*\*[\s\S]*__First run__[\s\S]*Blue Discharge/);
  const drawn = messages.flatMap((m) => m.files).filter((f) => f.name.startsWith("timeline-1")).map((f) => f.attachment.toString()).join("");
  for (const t of tiles) assert.ok(drawn.includes(t.move.split(" ")[0].replace("&", "&#38;")), t.move);
  assert.equal(messages.flatMap((m) => m.files).filter((f) => f.name.startsWith("grid-1")).length, 2, "Hilbert has no grid in it");
  assert.match(messages.map((m) => m.content).join("\n"), /\[Blue[^\]]*\]\(<https:\/\/pomatools/);
});
test("what everyone has is drawn again only where it changed", () => {
  const row = (state) => ({ enemies: "", countdown: [3], buffs: [0, 0], damage: "", tiles: [], health: [], state }), red = [{ name: "Red", chips: [{ icons: [], text: "Crit +3" }] }];
  const [svg] = timelineSvgs({ timeline: { start: { countdown: 3, health: [], state: [] }, rows: [row(red), row(structuredClone(red))] } }, { title: "A & B", about: "", pairs: new Map() });
  assert.equal(svg.split("Crit +3").length, 2);
  assert.ok(svg.includes("A &#38; B"));
});
test("a link is shown privately first, and its button posts it", { skip }, async () => {
  const world = createWorld({ battle }), { sent } = await world.command("rotation", { link: ID });
  const cards = sent.filter((m) => m.files?.length), last = sent.findLast((m) => m.components?.length);
  assert.ok(cards.length >= 3 && cards.every((m) => m.flags === 64));
  const posted = await world.press(find(last, "Post in this channel").custom_id);
  assert.ok(posted.sent.filter((m) => m.files?.length && !m.flags).length >= 3);
});
