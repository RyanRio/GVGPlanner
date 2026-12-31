import { said } from "./said.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { gridTotals } from "../src/grid-card.mjs";
import { jobsButton, teamNoteFor } from "../src/jobs.mjs";
import { deliverDuePings } from "../src/pings.mjs";
import { fitGrid, playedMoveLevel, readyBuild } from "../src/ready-build.mjs";
import { newBuild } from "../../shared/member-builds.mjs";

// Free center, then a line: 1 (10 energy) - 2 (move level 3) - 3.
const cell = (cellId, x, energyCost, requiredMoveLevel = 1) => ({ cellId, abilityId: String(cellId), energyCost, requiredMoveLevel, x, y: -x, z: 0 });
const pair = { id: "77", displayName: "Lear & Hoopa", rarity: 5, grid: [cell(100, 1, 0), cell(1, 2, 10), cell(2, 3, 10, 3), cell(3, 4, 10)] };
const about = (kind, title) => ({ kind, title, detail: title, lines: [title.slice(0, 6)] });
const cells = new Map([[100, about("stat", "HP +10")], [1, about("stat", "HP +20")], [2, about("passive", "Haymaker")], [3, about("power", "Slam: power +5")]]);
const battle = { luckySkills: async () => [{ id: 9, name: "Super Powered 3" }], checkGrid: async () => ({ unavailable: "test" }), grid: async () => ({ pair, cells }) };
const HOOPA = "010|0384", RED = "001|0025";
const build = (memberSlug, over = {}) => ({ ...newBuild(HOOPA, memberSlug, "B"), gridCellIds: [1, 2, 3], ...over });
const at = (level) => ({ pairId: HOOPA, syncLevel: level, isEx: false, rawValue: `${level - 1}|0|5|0|0` });

test("ready build: own before gym, default first, and a build without a grid only when none has one", () => {
  const gym = build(null), other = build("bob"), mine = build("ann"), star = build("ann", { isDefault: true }), empty = build("ann", { isDefault: true, gridCellIds: [] });
  assert.equal(readyBuild([gym, mine, star, other], "ann").build, star);
  assert.deepEqual(readyBuild([gym, empty], "ann"), { build: gym, source: "gym" });
  assert.equal(readyBuild([empty], "ann").source, "own");
  assert.equal(readyBuild([other], "ann"), null);
});

test("a gym build is fitted to the member's move level; an own build keeps its saved level", () => {
  assert.equal(playedMoveLevel(build(null, { moveLevel: 5 }), at(2)), 2);
  assert.equal(playedMoveLevel(build("ann", { moveLevel: 5 }), at(2)), 5);
  assert.equal(playedMoveLevel(build(null), null), 5);
  assert.deepEqual(fitGrid(pair, [100, 1, 2, 3], 2), { cellIds: [100, 1], energy: 10, limit: 64, removed: 2 });
  assert.deepEqual(gridTotals({ pair, cells }, [1, 2, 3], 5), [
    { kind: "passive", items: ["Haymaker"] }, { kind: "power", items: ["Slam: power +5"] }, { kind: "stat", items: ["HP +30"] },
  ]);
});

const attempt = (id, over = {}) => ({ id, memberId: "ann", purpose: "attack", tickets: 3, day: 1, team: [HOOPA, RED], notes: "", ...over });
const attempts = [attempt("a1", { notes: "Nuke" }), attempt("a2", { team: [], tickets: 1 }), attempt("a3"), attempt("a4")];
function setup({ plays = {}, builds = [build(null, { luckySkillId: 9 })], level = 2, backend = {}, config = { allowAllChannels: true } } = {}) {
  const saved = [];
  const all = [...builds];
  const handler = createHandler({ guildId: "g", channelIds: ["c"], ...config }, {
    context: async () => ({
      actor: { memberId: "ann", officer: false }, members: [{ id: "ann", name: "Ann" }], links: [{ userId: "1", memberId: "ann" }],
      challenge: { id: "c", name: "No. 6", teamNames: ["Nuke"], leaders: [{ slot: 1, name: "Brock", weakness: "Fighting" }] },
      workspace: { plan: { start_at: "2099-01-01T00:00:00Z", circuit_count: 15 }, reports: [], cells: attempts.map((a, i) => ({ leader_slot: 1, circuit: i + 1, notes: "", attempts: [{ ...a, ...(plays[a.id] ? { play: plays[a.id] } : {}) }] })) },
    }),
    pairCatalog: async () => [{ id: HOOPA, label: "Lear & Hoopa" }, { id: RED, label: "Red & Pikachu" }],
    rosters: async () => [{ id: "ann", name: "Ann", active: true, pairs: [at(level)] }],
    teams: async () => [{ name: "Nuke", purpose: "attack", notes: "Sync 2nd", slots: [{ pairId: HOOPA }, { pairId: RED }] }],
    buildsFor: async () => all, buildsForPair: async (p) => all.filter((b) => b.pairId === p), build: async (id) => all.find((b) => b.id === id) ?? null,
    saveBuild: async (_, b) => { saved.push(b); all.push(b); return b; },
    ...backend,
  }, undefined, { battle });
  return { handler, saved };
}
const interaction = (over = {}) => ({
  commandName: "gvg", id: "5", guildId: "g", channelId: "c", user: { id: "1" }, member: { roles: [] }, responses: [], defers: [],
  options: { data: [{ options: [] }], getSubcommand: () => "next" }, isChatInputCommand: () => !over.customId, isAutocomplete: () => false, isButton: () => Boolean(over.customId),
  async deferReply(p) { this.deferred = true; this.defers.push(p); }, async deferUpdate() { this.deferred = true; },
  async editReply(p) { this.responses.push(p); }, async followUp(p) { this.responses.push(p); }, ...over,
});

test("next: a card with a picture for each of the first jobs, a dropdown to open the builds, and the rest as text", async () => {
  const { handler } = setup();
  const i = interaction();
  await handler(i);
  const { files, components, embeds } = i.responses.at(-1), text = said(i.responses.at(-1));
  assert.equal(files[0].attachment.subarray(1, 4).toString(), "PNG");
  assert.match(files[0].description, /^Brock C1: Lear & Hoopa \(gym build, 1 grid cells\); Red & Pikachu \(no build yet\)/);
  // C2 has no team, so no picture: everything to read is text anyway.
  assert.deepEqual([files.length, embeds.map((e) => e.toJSON().image?.url)], [2, ["attachment://job1.png", undefined, "attachment://job3.png", undefined]]);
  assert.match(text, /Brock C1 · attack · 3 tickets[\s\S]*Your turn[\s\S]*Team\*\* Lear, Red/);
  assert.match(text, /Brock C2 · attack · 1 ticket[\s\S]*Opens when C1 is cleared, Brock to go[\s\S]*No team picked/);
  assert.match(text, /After these\n\*\*Brock C4\*\* attack · 3 tickets/);
  assert.deepEqual(components.find((r) => r.toJSON().components[0].options).toJSON().components[0].options.map((o) => o.value), [HOOPA, RED]);
});

test("next still answers as text when builds can't be read", async () => {
  const error = console.error;
  console.error = () => {};
  try {
    const { handler } = setup({ backend: { buildsFor: async () => { throw new Error("down"); } } });
    const i = interaction();
    await handler(i);
    assert.deepEqual(i.responses.at(-1).files, []);
    assert.match(said(i.responses.at(-1)), /🟢 Brock C1 · attack · 3 tickets\nFighting weak · day 1\n\*\*Your turn/);
  } finally { console.error = error; }
});

test("the posted plan's button answers privately with the presser's own jobs", async () => {
  const { handler } = setup();
  const i = interaction({ customId: "gvgj1:mine" });
  await handler(i);
  assert.equal(i.defers[0].flags, 64);
  assert.match(said(i.responses.at(-1)), /Ann · day 1/);
  assert.equal(i.responses.at(-1).files.length, 2);
});

test("a gym build opens from the jobs dropdown and becomes the member's own, fitted copy", async () => {
  const { handler, saved } = setup();
  const open = interaction({ customId: "gvgj1:build:ann", values: [HOOPA] });
  await handler(open);
  assert.equal(open.defers[0].flags, 64);
  const card = open.responses.at(-1);
  assert.match(card.embeds[0].toJSON().description, /Gym build: B.*fitted to Ann's roster[\s\S]*1 grid cells · 10\/64 energy at move level 2 \(2 cells left out/);
  assert.equal(card.embeds[0].toJSON().image.url, "attachment://grid.png");
  const buttons = card.components.flatMap((r) => r.toJSON().components);
  const make = buttons.find((b) => b.label === "Make it mine");
  await handler(interaction({ customId: make.custom_id }));
  assert.deepEqual([saved[0].memberSlug, saved[0].gridCellIds, saved[0].isDefault, saved[0].luckySkillId], ["ann", [1], true, 9]);
});

test("the button is left out where the bot wouldn't answer, and pings carry it", async () => {
  assert.equal(jobsButton({ allowAllChannels: false, channelIds: ["c"] }, "other").length, 0);
  assert.equal(jobsButton({ allowAllChannels: false, channelIds: ["c"] }, "c").length, 1);
  const sent = [];
  const store = { duePings: async () => [{ id: "p", channel_id: "c", discord_user_id: "1", due_at: new Date().toISOString(), content: "hi" }], claimPing: async () => true, finishPing: async () => {} };
  await deliverDuePings(store, async (_, m) => sent.push(m), Date.now(), { components: (id) => jobsButton({ allowAllChannels: true }, id) });
  assert.equal(sent[0].components[0].toJSON().components[0].custom_id, "gvgj1:mine");
});

test("team notes: the team named in the attempt wins over another with the same pairs", () => {
  const t = (name, notes) => ({ name, notes, purpose: "attack", slots: [{ pairId: HOOPA }] });
  assert.equal(teamNoteFor({ team: [HOOPA], purpose: "attack", notes: "second" }, [t("First", "one"), t("Second", "two")]), "two");
  assert.equal(teamNoteFor({ team: [RED], purpose: "attack", notes: "" }, [t("First", "one")]), "");
});

test("a job's rotation gives the grid, also over a build of their own, and the dropdown opens it", async () => {
  const saved = (id, at) => ({ id, name: "Nuke", createdAt: at, recipe: id === "r1" ? {} : { line: "saved:r1" }, attacks: 2 }), asked = [];
  const grids = (gridCellIds) => [{ pairId: HOOPA, moveLevel: 5, gridCellIds, luckySkillId: 9 }, { pairId: RED, moveLevel: 5, gridCellIds: [], luckySkillId: null }];
  const { handler } = setup({ level: 5, builds: [build("ann", { gridCellIds: [1], isDefault: true })], plays: { a1: { rotation: "saved:r1" }, a3: { rotation: "saved:r1#2" }, a4: { rotation: "saved:gone" } }, backend: {
    rotationTitles: async () => [saved("r1", "2026-12-01"), saved("r2", "2026-12-02")],
    rotationBuilds: async (ids) => { asked.push(ids); return new Map([["r2", [grids([1, 2]), grids([1, 2, 3])]]]); },
  } });
  const i = interaction();
  await handler(i);
  // The newest version counts.
  assert.deepEqual(asked, [["r2"]]);
  const { files, components } = i.responses.at(-1);
  assert.match(files[0].description, /Lear & Hoopa \(the rotation's grid, 2 grid cells\); Red & Pikachu \(no build yet\)/);
  assert.match(files[1].description, /the rotation's grid, 3 grid cells/);
  const menu = components.find((r) => r.toJSON().components[0].options).toJSON().components[0];
  assert.deepEqual(menu.options.map((o) => [o.value, o.description]), [[`a1~${HOOPA}`, "Brock C1 · the rotation's grid, 2 grid cells"], [RED, "no build yet"], [`a3~${HOOPA}`, "Brock C3 · the rotation's grid, 3 grid cells"], [HOOPA, 'your build "B", 1 grid cells']]);
  const open = interaction({ customId: menu.custom_id, values: [`a3~${HOOPA}`] });
  await handler(open);
  const card = open.responses.at(-1);
  assert.match(card.embeds[0].toJSON().description, /Set up this grid for \*\*Brock C3\*\*[\s\S]*3 grid cells[\s\S]*Lucky skill: Super Powered 3/);
  assert.equal(card.files.length, 1);
});

test("jobs still show the member's build when a rotation's grid can't be read", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { handler } = setup({ plays: { a1: { rotation: "saved:r1" } }, backend: { rotationTitles: async () => [{ id: "r1", name: "Nuke", createdAt: "2026-12-01", recipe: {} }], rotationBuilds: async () => { throw new Error("down"); } } });
    const i = interaction();
    await handler(i);
    assert.match(i.responses.at(-1).files[0].description, /gym build, 1 grid cells/);
  } finally { console.warn = warn; }
});
