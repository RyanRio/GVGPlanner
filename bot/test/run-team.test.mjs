// A run's team and rotation: asked for on the card, never required, and added to a saved report later.
import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { knownRotations, rotationsAgainst, teamOptions } from "../src/run-team.mjs";
import { rotationsOfRun } from "../../shared/report-rotations.mjs";
import { said } from "./said.mjs";

const PAB = "333333333333333333";
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const catalog = ["Red & Charizard", "Rei & Decidueye", "Korrina & Lucario", "Dendra & Falinks", "Red (1996) & Pikachu"].map((label, i) => ({ id: `p${i + 1}`, label }));
const title = (n, name, pairIds, tickets, over = {}) => ({ id: uuid(n), name, createdAt: "2026-12-01", leaderSlot: 1, pairIds, tickets, attacks: 1, recipe: {}, ...over });
const titles = [title(1, "Rei nuke", ["p2", "p3", "p1"], 3), title(2, "Rei nuke, late buddy", ["p1", "p2", "p3"], 3), title(3, "Short", ["p1", "p2", "p3"], 1), title(4, "Dendra", ["p4", "p2", "p1"], 2),
  title(5, "Another leader", ["p1", "p2", "p3"], 3, { leaderSlot: 2 }), title(6, "Water only", ["p1", "p2", "p3"], 3, { leaderSlot: null, recipe: { line: "w", shared: { chain: "w", run: "only", leaderType: "Water" } } })];
const templates = [{ id: "t1", name: "Fighting special", purpose: "attack", types: ["Fighting"], slots: [{ pairId: "p5", alternates: ["p1"] }, { pairId: "p3" }, { pairId: "p4" }] }, { id: "t2", name: "Water", purpose: "attack", types: ["Water"], slots: [{ pairId: "p1" }, { pairId: "p2" }, { pairId: "p4" }] }];
const rosters = [{ id: "pab", name: "Pab", active: true, pairs: ["p1", "p2", "p3", "p4"].map((pairId) => ({ pairId, syncLevel: 5, isEx: true, rawValue: "" })) }];

function setup({ planned = null, menus = true } = {}) {
  const saved = [];
  const ctx = {
    actor: { memberId: "pab", officer: false }, members: [{ id: "pab", name: "Pab" }], links: [{ userId: PAB, memberId: "pab" }],
    challenge: { id: "c1", name: "No. 6", circuitCount: 17, leaders: [{ slot: 1, name: "Brock", weakness: "Fighting" }], roundStats: [{ roundNumber: 1, points: 10000, middleHp: 1000000, sideHp: 500000 }] },
    workspace: { plan: { start_at: new Date(Date.now() - 43200000).toISOString(), circuit_count: 17 }, cells: planned ? [{ leader_slot: 1, circuit: 1, attempts: [planned] }] : [], reports: [] },
  };
  const ask = menus ? { teams: async () => templates, rosters: async () => rosters, pairCatalog: async () => catalog, rotationTitles: async () => titles } : { rosters: async () => { throw new Error("down"); } };
  const handler = createHandler({ guildId: "g", allowAllChannels: true }, {
    context: async () => ctx, receipt: async () => null, evidence: async () => {}, ...ask,
    report: async (_a, _i, _c, id, revision, report) => {
      saved.push(report);
      ctx.workspace.reports = [{ id, revision: revision + 1, attempt_id: report.attemptId, member_slug: "pab", leader_slot: 1, circuit: 1, purpose: report.purpose, tickets: report.tickets, event_day: 1, team: report.team, status: report.status, cleared: report.cleared, hp: report.hp, notes: "", rotation_text: report.rotationText ?? null }];
      return revision + 1;
    },
  });
  let form = null;
  const send = async (over) => {
    const i = { id: "999999999999999999", guildId: "g", channelId: "c", user: { id: PAB }, member: { roles: [] }, memberPermissions: { bitfield: 0n }, responses: [],
      isChatInputCommand: () => false, isAutocomplete: () => false, isButton: () => false, isStringSelectMenu: () => false, isModalSubmit: () => false,
      async deferReply() { this.deferred = true; }, async deferUpdate() { this.deferred = true; }, async showModal(m) { form = m.toJSON(); },
      ...Object.fromEntries(["editReply", "reply", "update", "followUp"].map((k) => [k, async function (p) { this.responses.push(p); }])), ...over };
    await handler(i);
    return i.responses.at(-1);
  };
  return { saved, press: (customId) => send({ customId, isButton: () => true }), pick: (customId, value) => send({ customId, values: [value], isStringSelectMenu: () => true }),
    fill: (values) => send({ customId: form.custom_id, isModalSubmit: () => true, fields: { getTextInputValue: (id) => values[id] ?? "" } }),
    run: (options) => send({ commandName: "gvg", isChatInputCommand: () => true, options: { getSubcommand: () => "run", data: [{ options: Object.entries(options).map(([name, value]) => ({ name, value })) }] } }) };
}
const parts = (message) => message.components.flatMap((r) => r.toJSON().components);
const menu = (message, action) => parts(message).find((c) => c.custom_id?.startsWith(`gvgrun:${action}:`));
const idOf = (message, label) => parts(message).find((c) => c.label === label)?.custom_id;

test("an unplanned run: the card asks for the team, then which of its rotations it was", async () => {
  const { saved, run, pick, press } = setup();
  let card = await run({ leader: "1", hp: "50/50/50", tickets: 3 });
  assert.match(said(card), /Team\nNot known/);
  // Only teams the player has, and only those for this leader's type.
  assert.deepEqual(menu(card, "ownteam").options.map((o) => o.label), ["Fighting special", "Rei nuke", "Dendra", "Another team", "Not sure"]);
  card = await pick(menu(card, "ownteam").custom_id, "p2,p3,p1");
  assert.match(said(card), /Team\nRei, Korrina, Red\nOne of 2 rotations/);
  assert.deepEqual(menu(card, "ownrotation").options.map((o) => o.label), ["Rei nuke", "Rei nuke, late buddy", "Not sure"]);
  card = await pick(menu(card, "ownrotation").custom_id, uuid(2));
  assert.match(said(card), /Rotation: Rei nuke, late buddy/);
  assert.ok(card.components.length <= 5);
  await press(idOf(card, "Confirm & save"));
  assert.deepEqual([saved[0].team, saved[0].rotationSimulationId], [["p2", "p3", "p1"], uuid(2)]);
});

test("a team can be typed, and a name that fits several pairs keeps the card", async () => {
  const { saved, run, pick, press, fill } = setup();
  let card = await run({ leader: "1", hp: "50/50/50", tickets: 3 });
  await pick(menu(card, "ownteam").custom_id, "other");
  card = await fill({ pair0: "Red", pair1: "Rei", pair2: "Dendra" });
  assert.match(said(card), /⚠ "Red" matches 2 pairs/);
  await pick(menu(card, "ownteam").custom_id, "other");
  card = await fill({ pair0: "Red 1996", pair1: "Rei", pair2: "Dendra" });
  assert.match(said(card), /Team\nRed \(1996\), Rei, Dendra\nNo saved rotation/);
  await press(idOf(card, "Confirm & save"));
  assert.deepEqual([saved[0].team, saved[0].rotationSimulationId], [["p5", "p2", "p4"], null]);
});

test("a planned run needs nothing: its team is picked and its rotation known", async () => {
  const planned = { id: "a1", memberId: "pab", purpose: "attack", tickets: 3, team: ["p1", "p2", "p3"], notes: "", play: { rotation: `saved:${uuid(2)}` } };
  const { saved, run, press } = setup({ planned });
  const card = await run({ leader: "1", hp: "50/50/50" });
  assert.match(said(card), /Rotation: Rei nuke, late buddy/);
  assert.equal(menu(card, "ownrotation"), undefined);
  assert.equal(menu(card, "ownteam").options.find((o) => o.default).value, "p1,p2,p3");
  const done = await press(idOf(card, "Confirm & save"));
  assert.deepEqual(saved[0].team, ["p1", "p2", "p3"]);
  assert.equal(idOf(done, "Add moves"), undefined);
});

test("nothing holds a report up: it saves without a team, which can be added later, and then its moves", async () => {
  const { saved, run, press, pick, fill } = setup();
  let card = await press(idOf(await run({ leader: "1", hp: "50/50/50", tickets: 3 }), "Confirm & save"));
  assert.deepEqual(saved[0].team, []);
  const ask = await press(idOf(card, "Add team"));
  card = await pick(menu(ask, "teamset").custom_id, "p1,p3,p4");
  assert.match(said(card), /Team saved/);
  assert.deepEqual([saved[1].team, saved[1].hp], [["p1", "p3", "p4"], saved[0].hp]);
  await press(idOf(card, "Add moves"));
  card = await fill({ moves: "Red sync, Korrina buddy" });
  assert.equal(saved[2].rotationText, "Red sync, Korrina buddy");
  assert.deepEqual(saved[2].team, ["p1", "p3", "p4"]);
  assert.equal(idOf(card, "Add moves"), undefined);
});

test("when teams can't be read the card still saves", async () => {
  const { saved, run, press } = setup({ menus: false });
  await press(idOf(await run({ leader: "1", hp: "50/50/50", tickets: 3 }), "Confirm & save"));
  assert.equal(saved.length, 1);
});

test("which rotations a run can have been", () => {
  const rotations = rotationsAgainst(knownRotations(titles), 1, "Fighting"), keys = (report, planned) => rotationsOfRun(report, planned, rotations).map((r) => r.name);
  const team = ["p3", "p1", "p2"];
  assert.deepEqual(keys({ team, tickets: 3 }), ["Rei nuke", "Rei nuke, late buddy"]);
  assert.deepEqual(keys({ team, tickets: 3, rotationSimulationId: uuid(2) }), ["Rei nuke, late buddy", "Rei nuke"]);
  assert.deepEqual(keys({ team, tickets: 1 }, { play: { rotation: `saved:${uuid(1)}` } }), ["Short"]);
  // Another team was used than planned, or nobody said.
  assert.deepEqual(keys({ team: ["p1", "p2", "p5"], tickets: 3 }, { play: { rotation: `saved:${uuid(1)}` } }), []);
  assert.deepEqual(keys({ team: [], tickets: 3 }), []);
});

test("teams used before come first, and one without a roster still gets the saved ones", () => {
  const workspace = { cells: [], reports: [{ leader_slot: 1, memberId: "pab", status: "completed", team: ["p5", "p2", "p3"] }] }, how = { workspace, memberId: "pab", slot: 1, weakness: "Fighting", purpose: "attack" };
  assert.deepEqual(teamOptions({ templates, rosters: [], rotations: [] }, how).map((o) => o.team), [["p5", "p2", "p3"], ["p5", "p3", "p4"]]);
});
