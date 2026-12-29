// From /gvg next to a saved report: what a member sees and presses, on a battle whose attempts are a chain.
import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { rotationNames } from "../src/battle-state.mjs";
import { pingMessage, planMessages } from "../src/embeds.mjs";
import { said } from "./said.mjs";

const PAB = "333333333333333333", REI = "444444444444444444";
const LINE = "saved:00000000-0000-4000-8000-00000000000a";
/** Falkner C2: Rei's setup, only described by what it leaves, then Pab's attack with a saved rotation. */
function chain({ user = PAB } = {}) {
  const saved = [];
  const setup = { id: "a-setup", memberId: "rei", purpose: "setup", tickets: 1, day: null, team: [], notes: "", play: { ends: { defenseRank: -6, rebuffRanks: 3 } } };
  const attack = { id: "a-attack", memberId: "pab", purpose: "attack", tickets: 3, day: null, team: ["p1"], notes: "", play: { rotation: LINE } };
  const cleared = (slot) => ({ id: `c${slot}`, revision: 1, attempt_id: `x${slot}`, member_slug: "rei", leader_slot: slot, circuit: 1, purpose: "attack", tickets: 1, event_day: 1, team: [], status: "completed", cleared: true, hp: { center: 0, left: 0, right: 0 } });
  const ctx = {
    actor: { memberId: user === PAB ? "pab" : "rei", officer: false },
    challenge: { id: "c1", name: "No. 6", circuitCount: 17, leaders: [{ slot: 1, name: "Falkner", weakness: "Electric" }, { slot: 2, name: "Bugsy", weakness: "Fire" }],
      roundStats: [{ roundNumber: 1, points: 10000, middleHp: 1000000, sideHp: 500000 }, { roundNumber: 2, points: 35000, middleHp: 1000000, sideHp: 500000 }] },
    members: [{ id: "pab", name: "Pab" }, { id: "rei", name: "Rei" }], links: [{ userId: PAB, memberId: "pab" }, { userId: REI, memberId: "rei" }],
    workspace: { plan: { start_at: new Date(Date.now() - 86400000 / 2).toISOString(), circuit_count: 17 }, cells: [{ leader_slot: 1, circuit: 2, attempts: [setup, attack] }], reports: [cleared(1), cleared(2)] },
  };
  const handler = createHandler({ guildId: "g", allowAllChannels: true }, {
    context: async () => ctx, receipt: async () => null, evidence: async () => {},
    rotationTitles: async () => [{ id: LINE.slice(6), name: "Sky nuke", createdAt: "2026-12-01", recipe: {} }],
    report: async (_actor, _interaction, _challenge, id, revision, report) => {
      saved.push({ id, revision, report });
      ctx.workspace.reports = [...ctx.workspace.reports.filter((r) => r.id !== id), { id, revision: revision + 1, attempt_id: report.attemptId, member_slug: report.memberId, leader_slot: report.leaderSlot, circuit: report.circuit, purpose: report.purpose,
        tickets: report.tickets, event_day: report.day, team: report.team, status: report.status, cleared: report.cleared, hp: report.hp, notes: report.notes, updated_at: new Date().toISOString() }];
      return revision + 1;
    },
  });
  let form = null;
  const send = async (over) => {
    const i = {
      id: "999999999999999999", guildId: "g", channelId: "c", user: { id: user }, member: { roles: [] }, memberPermissions: { bitfield: 0n }, responses: [],
      isChatInputCommand: () => false, isAutocomplete: () => false, isButton: () => false, isStringSelectMenu: () => false, isModalSubmit: () => false,
      async deferReply() { this.deferred = true; }, async deferUpdate() { this.deferred = true; }, async showModal(m) { form = m.toJSON(); },
      ...Object.fromEntries(["editReply", "reply", "update", "followUp"].map((k) => [k, async function (p) { this.responses.push(p); }])), ...over,
    };
    await handler(i);
    return i.responses.at(-1);
  };
  const inputs = () => form.components.map((r) => r.components[0]);
  return {
    ctx, saved, inputs,
    press: (customId) => send({ customId, isButton: () => true }),
    pick: (customId, value) => send({ customId, values: [value], isStringSelectMenu: () => true }),
    /** Submits the open form; a field that isn't given keeps what it was filled with. */
    fill: (values) => send({ customId: form.custom_id, isModalSubmit: () => true, fields: { getTextInputValue: (id) => values[id] ?? inputs().find((f) => f.custom_id === id)?.value ?? "" } }),
    command: (sub, options = {}) => send({ commandName: "gvg", isChatInputCommand: () => true, options: { getSubcommand: () => sub, data: [{ options: Object.entries(options).map(([name, value]) => ({ name, value })) }] } }),
    setupDone: () => ctx.workspace.reports.push({ ...cleared(1), id: "rs", attempt_id: "a-setup", circuit: 2, purpose: "setup", cleared: false, hp: { center: 900000, left: 500000, right: 500000 }, updated_at: "2026-12-01T00:00:00Z" }),
  };
}
const idOf = (message, label) => message.components.flatMap((r) => r.toJSON().components).find((c) => c.label === label)?.custom_id;

test("/gvg next: whose turn it is, what to play, and what should be on the enemies", async () => {
  const { ctx, command, setupDone } = chain();
  assert.match(said(await command("next")), /⏳ Falkner C2 · attack · 3 tickets\nElectric weak · day 1\n\*\*After Rei's setup\*\*\n▸ \*\*Play “Sky nuke”\*\*\nBefore it, the enemies should have Def −6, Electric rebuff −3/);
  setupDone();
  const next = await command("next");
  assert.match(said(next), /🟢 Falkner C2[\s\S]*Your turn\*\* · HP left: center 90%, left 100%, right 100%/);
  assert.ok(idOf(next, "Moves: Falkner C2"));
  // Before every leader of C1 is down, C2 isn't open.
  ctx.workspace.reports = ctx.workspace.reports.filter((r) => r.id === "c1");
  assert.match(said(await command("next")), /⏳ Falkner C2[\s\S]*Opens when C1 is cleared, Bugsy to go/);
});

test("a described attempt has a goal instead of moves, in the plan too, and its report names what the plan counts on", async () => {
  const { command } = chain({ user: REI });
  const next = await command("next");
  assert.match(said(next), /Your turn\*\* · enemies at full HP\n▸ \*\*Goal: leave the enemies with Def −6, Electric rebuff −3/);
  assert.equal(idOf(next, "Moves: Falkner C2"), undefined);
  assert.match(said(await command("run", { leader: "1", hp: "100/100/100" })), /The plan counts on it leaving\nDef −6, Electric rebuff −3\nIf you got less/);
  assert.match(said(await command("plan")), /1\. Setup · \*\*Rei \(you\)\*\* · 1t\n   ▸ Goal: leave the enemies with Def −6, Electric rebuff −3\n2\. Attack · Pab · 3t · p1\n   ▸ Play “Sky nuke”/);
});

test("report from the job's button, then fix, share and remove it without any id", async () => {
  const { saved, command, press, pick, fill, inputs, setupDone } = chain();
  setupDone();
  const next = await command("next");
  await press(idOf(next, "Report Falkner C2"));
  assert.deepEqual(inputs().map((f) => [f.custom_id, f.value]), [["center", undefined], ["left", undefined], ["right", undefined], ["tickets", "3"], ["note", undefined]]);
  assert.match(said(await fill({ center: "x", left: "0", right: "0" })), /Center: give the HP/);
  const check = await fill({ center: "41%", left: "0", right: "33,5", note: "Sides first" });
  assert.match(said(check), /Nothing is saved yet[\s\S]*\*\*41%\*\* Center[\s\S]*\*\*down\*\* Left side[\s\S]*The planned attack\nDetails\nNote: Sides first/);
  assert.equal(saved.length, 0);
  const done = await press(idOf(check, "Confirm & save"));
  assert.deepEqual([saved[0].report.attemptId, saved[0].report.tickets, saved[0].report.hp], ["a-attack", 3, { center: 410000, left: 0, right: 167500 }]);
  assert.match(said(done), /✅ Saved[\s\S]*Note\nSides first\nNext up\nNobody is planned after this/);

  // The old button doesn't save an unplanned run by accident.
  await press(idOf(next, "Report Falkner C2"));
  assert.match(said(await fill({ center: "1", left: "1", right: "1" })), /already reported/);

  // What isn't changed in the form keeps its exact HP; all down is a clear.
  await press(idOf(done, "Fix"));
  await fill({ center: "40" });
  assert.deepEqual([saved[1].id, saved[1].report.hp], [saved[0].id, { center: 400000, left: 0, right: 167500 }]);
  const shared = await press(idOf(done, "Share in this channel"));
  assert.deepEqual([shared.components, shared.allowedMentions], [[], { parse: [] }]);
  assert.match(said(shared), /\*\*40%\*\* Center/);
  await press(idOf(done, "Fix"));
  assert.match(said(await fill({ center: "0", right: "0" })), /🎉 Falkner C2 cleared[\s\S]*C2 still needs Bugsy/);

  // Removing asks first. The attempt is open again, and its one report is used again.
  const runs = await press("gvgj1:runs");
  const open = await pick("gvgrun:open:pick", runs.components[0].toJSON().components[0].options[0].value);
  const ask = await press(idOf(open, "Remove"));
  assert.equal(saved.at(-1).report.status, "completed");
  assert.match(said(await press(idOf(ask, "Remove it"))), /Removed/);
  assert.equal(saved.at(-1).report.status, "void");
  await press(idOf(await command("next"), "Report Falkner C2"));
  await press(idOf(await fill({ center: "5", left: "5", right: "5" }), "Confirm & save"));
  assert.deepEqual([saved.at(-1).id, saved.at(-1).revision, saved.at(-1).report.status], [saved[0].id, 4, "completed"]);
});

test("/gvg run without a result offers the open battles instead of an error", async () => {
  const asked = await chain().command("run");
  assert.match(said(asked), /Press the battle you played/);
  assert.ok(idOf(asked, "Report Falkner C2"));
});

test("a member can't open, change or share somebody else's report", async () => {
  const { saved, press } = chain();
  for (const action of ["open", "fix", "remove", "removeok", "share"]) assert.match(said(await press(`gvgrun:${action}:c1`)), /Only officers/);
  assert.equal(saved.length, 0);
});

test("rotation names are the site's: a chain's runs, and attacks saved together", () => {
  const at = (id, name, recipe, attacks = 1) => ({ id, name, recipe, attacks, createdAt: "2026-12-01" });
  const names = rotationNames([at("a", "Two hits", {}, 2), at("b", "b", { line: "conga-next", shared: { chain: "Grass conga", run: "next" } })]);
  assert.deepEqual([...names], [["saved:a", "Two hits · attack 1"], ["saved:a#2", "Two hits · attack 2"], ["conga-next", "Grass conga · next runs"]]);
});

test("cards: pings stay in the message, and a long plan is split within Discord's limits", () => {
  const post = { chunks: [`**No. 6 plan**\n${"1. Attack · Pab · 3t\n".repeat(80)}`, "2. Attack · Rei · 3t\n".repeat(200)] };
  const messages = planMessages(post, { users: [PAB] });
  assert.equal(messages[0].content, `<@${PAB}>`);
  assert.deepEqual(messages.map((m) => m.content).slice(1), Array(messages.length - 1).fill(""));
  assert.ok(messages.length > 1 && messages.every((m) => m.embeds[0].toJSON().description.length <= 4096));
  const ping = pingMessage(`⏰ <@${PAB}> your jobs:\n**No. 6 plan**\nBrock`);
  assert.deepEqual([ping.content, ping.embeds[0].toJSON().title, ping.embeds[0].toJSON().description], [`⏰ <@${PAB}> your jobs:`, "No. 6 plan", "Brock"]);
});

test("a run that can't be right is questioned before it is saved: too many tickets, a cleared battle, a circuit that isn't open", async () => {
  const { ctx, command } = chain();
  assert.doesNotMatch(said(await command("run", { leader: "1", tickets: 3, hp: "10/0/0" })), /The event gives|already reported as cleared|opens after/);
  assert.match(said(await command("run", { leader: "1", circuit: 1, tickets: 1, cleared: true })), /Falkner C1 is already reported as cleared/);
  assert.match(said(await command("run", { leader: "2", circuit: 5, tickets: 1, cleared: true })), /C5 opens after C4, but C2 still has leaders standing/);
  ctx.workspace.reports.push({ ...ctx.workspace.reports[0], id: "many", attempt_id: "many", member_slug: "pab", cleared: false, circuit: 1, tickets: 28 });
  assert.match(said(await command("run", { leader: "1", tickets: 3, hp: "10/0/0" })), /This makes 31 tickets for Pab\. The event gives 30/);
  ctx.workspace.reports.at(-1).tickets = 31;
  assert.match(said(await command("tickets")), /31 tickets reported, 30 received/);
});
