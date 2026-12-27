import { said } from "./said.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { runCard } from "../src/run-cards.mjs";
import { comparisonLines, createDraftStore, draftRun, finalizeRun, leaderChoices, matchMemberName, resolveLeaderSlot } from "../src/run.mjs";
import { mapWorkspace } from "../src/domain.mjs";

const USER = "333333333333333333";
const config = { guildId: "111111111111111111", channelIds: ["222222222222222222"] };
const tiers = [10000, 35000, 80000, 100000, 125000, 150000, 175000, 200000, 225000, 260000, 295000, 330000, 370000, 410000, 450000];
const roundStats = tiers.map((points, i) => ({ roundNumber: i + 1, points, middleHp: 1000000, sideHp: 500000 }));
const attempt = { id: "a-planned", memberId: "pab", purpose: "attack", tickets: 3, day: 1, team: ["p1"], notes: "" };
const context = () => ({
  actor: { memberId: "pab", officer: false },
  challenge: { id: "c1", name: "No. 6", circuitCount: 17, roundStats, leaders: [{ slot: 1, name: "Falkner", weakness: "Electric" }, { slot: 2, name: "Bugsy", weakness: "Fire" }] },
  members: [{ id: "pab", name: "Pab" }, { id: "rei", name: "Rei" }],
  links: [{ userId: USER, memberId: "pab" }, { userId: "444444444444444444", memberId: "rei" }],
  workspace: {
    plan: { start_at: new Date(Date.now() - 2 * 86400000).toISOString(), circuit_count: 17 },
    cells: [{ leader_slot: 1, circuit: 15, attempts: [attempt] }],
    reports: Array.from({ length: 14 }, (_, i) => ({ id: `r${i}`, revision: 1, attempt_id: `x${i}`, member_slug: "rei", leader_slot: 1, circuit: i + 1, purpose: "attack", tickets: 3, event_day: 1, team: [], status: "completed", cleared: true, hp: { center: 0, left: 0, right: 0 } })),
  },
});
const falkner = { isResultScreen: true, leaderName: "Falkner", tickets: 3, baseScore: 450000, score: 138953, cleared: false,
  units: [{ hpPercent: 41, damagePercent: 27 }, { hpPercent: 23, damagePercent: 37 }, { hpPercent: 33, damagePercent: 30 }] };

test("a screenshot run finds the open circuit and the player's planned attempt", () => {
  const ctx = context();
  const draft = draftRun({ context: ctx, workspace: mapWorkspace(ctx.workspace), actorUserId: USER, interactionId: "i1", extraction: falkner, source: "screenshot", screenshotPath: "c1/x.png" });
  assert.equal(draft.run.circuit, 15);
  assert.equal(draft.attemptId, "a-planned");
  assert.equal(draft.day, 3);
  const saved = finalizeRun(draft, ctx);
  assert.equal(saved.report.attemptId, "a-planned");
  assert.equal(saved.report.tickets, 3);
  assert.deepEqual(saved.report.hp, { center: 410000, left: 115000, right: 165000 });
  assert.equal(saved.evidence.score, 138953);
  assert.equal(saved.evidence.screenshotFile, "c1/x.png");
});

test("non-officers can't report someone else's screenshot", () => {
  const ctx = context();
  assert.throws(() => draftRun({ context: ctx, workspace: mapWorkspace(ctx.workspace), actorUserId: USER, forUserId: "444444444444444444", interactionId: "i2", extraction: falkner, source: "screenshot" }), /officers/);
});

function fakeInteraction(extra) {
  return {
    id: "999999999999999999", guildId: config.guildId, channelId: config.channelIds[0], user: { id: USER },
    member: { roles: [] }, memberPermissions: { bitfield: 0n }, deferred: false, replied: false, responses: [],
    isChatInputCommand: () => false, isAutocomplete: () => false, isButton: () => false, isStringSelectMenu: () => false, isMessageContextMenuCommand: () => false,
    async deferReply(p) { this.deferred = true; this.responses.push({ defer: p }); },
    async deferUpdate() { this.deferred = true; },
    async editReply(p) { this.responses.push(p); },
    async reply(p) { this.replied = true; this.responses.push(p); },
    async update(p) { this.responses.push(p); },
    ...extra,
  };
}

test("screenshot → confirm card → nothing saved until Confirm → report + evidence", async () => {
  const saved = [];
  const evidence = [];
  const backend = {
    context: async () => context(),
    receipt: async () => null,
    readScreenshot: async (url, challengeId) => { assert.equal(url, "https://cdn.discordapp.com/a.png"); assert.equal(challengeId, "c1"); return { extraction: falkner, file: "c1/2026-12-01/a.png" }; },
    report: async (...args) => { saved.push(args); return 1; },
    evidence: async (...args) => { evidence.push(args); },
  };
  const drafts = createDraftStore();
  const handler = createHandler(config, backend, drafts);
  const cmd = fakeInteraction({
    commandName: "gvg", isChatInputCommand: () => true,
    options: { getSubcommand: () => "run", data: [{ options: [{ name: "screenshot", attachment: { url: "https://cdn.discordapp.com/a.png", contentType: "image/png", size: 1000 } }] }] },
  });
  await handler(cmd);
  const card = cmd.responses.at(-1);
  assert.match(said(card), /Nothing is saved yet/);
  assert.match(said(card), /Falkner C15\nPab · 3 tickets · day 3 .*\nHP left\n.*\*\*41%\*\* Center\n.*\*\*23%\*\* Left side\n.*\*\*33%\*\* Right side/);
  assert.match(said(card), /The planned attack/);
  assert.equal(saved.length, 0);
  const confirmId = card.components.at(-1).components[0].data.custom_id;
  const click = fakeInteraction({ customId: confirmId, isButton: () => true });
  await handler(click);
  assert.equal(saved.length, 1);
  const [, interactionId, challengeId, , revision, report] = saved[0];
  assert.equal(interactionId, cmd.id);
  assert.equal(challengeId, "c1");
  assert.equal(revision, 0);
  assert.equal(report.attemptId, "a-planned");
  assert.equal(evidence[0][3].screenshotFile, "c1/2026-12-01/a.png");
  assert.match(said(click.responses.at(-1)), /✅ Saved[\s\S]*Pab · attack · 3 tickets/);
  // A second click finds no draft and saves nothing.
  const again = fakeInteraction({ customId: confirmId, isButton: () => true });
  await handler(again);
  assert.equal(saved.length, 1);
  assert.match(said(again.responses.at(-1)), /expired/);
});

test("quick text run uses the in-progress attempt and typed HP %", async () => {
  const ctx = context();
  ctx.workspace.reports.push({ id: "rp", revision: 2, attempt_id: "a-planned", member_slug: "pab", leader_slot: 1, circuit: 15, purpose: "attack", tickets: 3, event_day: 3, team: ["p1"], status: "in_progress", cleared: false, hp: { center: null, left: null, right: null } });
  const saved = [];
  const handler = createHandler(config, { context: async () => ctx, receipt: async () => null, report: async (...a) => { saved.push(a); return 3; }, evidence: async () => {} }, createDraftStore());
  const cmd = fakeInteraction({ commandName: "gvg", isChatInputCommand: () => true,
    options: { getSubcommand: () => "run", data: [{ options: [{ name: "hp", value: "50/0/10" }, { name: "score", value: 100000 }] }] } });
  await handler(cmd);
  const card = cmd.responses.at(-1);
  assert.match(said(card), /The planned attack you have in progress/);
  await handler(fakeInteraction({ customId: card.components.at(-1).components[0].data.custom_id, isButton: () => true }));
  const [, , , id, revision, report] = saved[0];
  assert.equal(id, "rp");
  assert.equal(revision, 2);
  assert.deepEqual(report.hp, { center: 500000, left: 0, right: 50000 });
});

test("someone else can't confirm your card; Cancel saves nothing", async () => {
  const saved = [];
  const backend = { context: async () => context(), receipt: async () => null, readScreenshot: async () => ({ extraction: falkner }), report: async (...a) => { saved.push(a); return 1; }, evidence: async () => {} };
  const handler = createHandler(config, backend, createDraftStore());
  const cmd = fakeInteraction({ commandName: "gvg", isChatInputCommand: () => true,
    options: { getSubcommand: () => "run", data: [{ options: [{ name: "screenshot", attachment: { url: "https://cdn.discordapp.com/a.png", contentType: "image/png" } }] }] } });
  await handler(cmd);
  const [confirm, cancel] = cmd.responses.at(-1).components.at(-1).components.map((b) => b.data.custom_id);
  const intruder = fakeInteraction({ customId: confirm, isButton: () => true, user: { id: "444444444444444444" } });
  await handler(intruder);
  assert.match(said(intruder.responses.at(-1)), /Only the person/);
  const c = fakeInteraction({ customId: cancel, isButton: () => true });
  await handler(c);
  assert.match(said(c.responses.at(-1)), /Nothing was saved/);
  assert.equal(saved.length, 0);
});

test("right-click on a non-screenshot or a bot message is refused before reading", async () => {
  let reads = 0;
  const handler = createHandler(config, { context: async () => context(), readScreenshot: async () => { reads++; } }, createDraftStore());
  const i = fakeInteraction({ commandName: "Report GVG run", isMessageContextMenuCommand: () => true,
    targetMessage: { author: { id: USER }, attachments: new Map([["1", { url: "https://cdn.discordapp.com/a.txt", contentType: "text/plain" }]]) } });
  await handler(i);
  assert.match(said(i.responses.at(-1)), /no screenshot/);
  assert.equal(reads, 0);
});

test("a foreign-language header falls back to the player's plan; cheers are matched to the roster", () => {
  const ctx = context();
  ctx.members.push({ id: "mek", name: "Mekanixx" });
  const draft = draftRun({ context: ctx, workspace: mapWorkspace(ctx.workspace), actorUserId: USER, interactionId: "i9", source: "screenshot",
    extraction: { ...falkner, leaderName: "Debora", cheer: "Mekanixe" } });
  assert.equal(draft.run.leaderSlot, 1);
  assert.equal(draft.run.circuit, 15);
  assert.ok(draft.run.warnings.some((w) => /isn't a leader name I know; using Falkner from your plan/.test(w)));
  assert.equal(draft.cheer, "Mekanixx");
  assert.match(finalizeRun(draft, ctx).report.notes, /Cheer: Mekanixx/);
  assert.equal(matchMemberName("zzzz", ctx.members), null);
});

test("leader: takes a name, weakness or slot; unknown names list the leaders", () => {
  const ctx = context();
  assert.equal(resolveLeaderSlot(ctx, "Bugsy"), 2);
  assert.equal(resolveLeaderSlot(ctx, "falk"), 1);
  assert.equal(resolveLeaderSlot(ctx, "fire"), 2);
  assert.equal(resolveLeaderSlot(ctx, "1"), 1);
  assert.equal(resolveLeaderSlot(ctx, undefined), null);
  assert.throws(() => resolveLeaderSlot(ctx, "Brock"), /Pick one from the list: Falkner, Bugsy/);
  // Autocomplete: your open run first, with its circuit and planned attempt.
  assert.deepEqual(leaderChoices(ctx, mapWorkspace(ctx.workspace), "pab"), [
    { name: "Falkner · C15 · your attack 3t", value: "1" },
    { name: "Bugsy · C1", value: "2" },
  ]);
});

async function quickRun(options) {
  const ctx = context();
  const saved = [];
  const handler = createHandler(config, { context: async () => ctx, receipt: async () => null, report: async (...a) => { saved.push(a); return 1; }, evidence: async () => {} }, createDraftStore());
  const cmd = fakeInteraction({ commandName: "gvg", isChatInputCommand: () => true,
    options: { getSubcommand: () => "run", data: [{ options }] } });
  await handler(cmd);
  return { card: cmd.responses.at(-1), saved, handler };
}

test("/gvg run leader:<name> hp:… fills in the open circuit, your planned attempt and its tickets", async () => {
  const { card, saved, handler } = await quickRun([{ name: "leader", value: "1" }, { name: "hp", value: "50/0/10" }]);
  assert.match(said(card), /The planned attack/);
  await handler(fakeInteraction({ customId: card.components.at(-1).components[0].data.custom_id, isButton: () => true }));
  const report = saved[0].at(-1);
  assert.equal(report.attemptId, "a-planned");
  assert.equal(report.circuit, 15);
  assert.equal(report.tickets, 3);
  assert.deepEqual(report.hp, { center: 500000, left: 0, right: 50000 });
});

test("/gvg run without leader uses your one open run; a typed name works too", async () => {
  const none = await quickRun([{ name: "cleared", value: true }]);
  assert.match(said(none.card), /The planned attack/);
  const typed = await quickRun([{ name: "leader", value: "falkner" }, { name: "hp", value: "10/10/10" }]);
  assert.match(said(typed.card), /The planned attack/);
  const wrong = await quickRun([{ name: "leader", value: "Brock" }, { name: "hp", value: "10/10/10" }]);
  assert.match(said(wrong.card), /No leader "Brock"/);
});

test("/gvg run skipped:true frees a planned run's tickets; nothing planned → error", async () => {
  const { card, saved, handler } = await quickRun([{ name: "leader", value: "1" }, { name: "skipped", value: true }]);
  assert.match(said(card), /skipped, 0 tickets/);
  assert.match(said(card), /Skips the planned attack/);
  await handler(fakeInteraction({ customId: card.components.at(-1).components[0].data.custom_id, isButton: () => true }));
  const report = saved[0].at(-1);
  assert.equal(report.status, "skipped");
  assert.equal(report.tickets, 0);
  assert.equal(report.cleared, false);
  const none = await quickRun([{ name: "leader", value: "2" }, { name: "skipped", value: true }]);
  assert.match(said(none.card), /nothing planned on Bugsy C1 to skip/);
});

test("/gvg run purpose:setup with nothing planned saves an unplanned setup run", async () => {
  const { card, saved, handler } = await quickRun([{ name: "leader", value: "Bugsy" }, { name: "hp", value: "90/90/90" }, { name: "purpose", value: "setup" }, { name: "tickets", value: 1 }]);
  assert.match(said(card), /An unplanned setup/);
  await handler(fakeInteraction({ customId: card.components.at(-1).components[0].data.custom_id, isButton: () => true }));
  const report = saved[0].at(-1);
  assert.equal(report.purpose, "setup");
  assert.equal(report.leaderSlot, 2);
  assert.equal(report.tickets, 1);
});

test("/gvg run takes day: when the plan has no event start", async () => {
  const ctx = context();
  ctx.workspace.plan.start_at = null;
  const handler = createHandler(config, { context: async () => ctx, receipt: async () => null, report: async () => 1, evidence: async () => {} }, createDraftStore());
  const run = async (options) => {
    const cmd = fakeInteraction({ commandName: "gvg", isChatInputCommand: () => true, options: { getSubcommand: () => "run", data: [{ options }] } });
    await handler(cmd);
    return said(cmd.responses.at(-1));
  };
  assert.match(await run([{ name: "leader", value: "1" }, { name: "hp", value: "1/1/1" }]), /Choose an event day/);
  assert.match(await run([{ name: "leader", value: "1" }, { name: "hp", value: "1/1/1" }, { name: "day", value: 4 }]), /day 4/);
});

test("compare: the picked attempt's team vs earlier runs, falling back to the leader's other runs", () => {
  const ctx = context();
  // The earlier runs were planned (unplanned runs are tentative and left out; see the next test).
  const planned = (id, circuit) => ({ leader_slot: 1, circuit, attempts: [{ id, memberId: "rei", purpose: "attack", tickets: 3, team: [] }] });
  ctx.workspace.cells.push(...ctx.workspace.reports.map((r) => planned(r.attempt_id, r.circuit)), planned("xt", 16));
  const workspace = mapWorkspace(ctx.workspace);
  const draft = draftRun({ context: ctx, workspace, actorUserId: USER, interactionId: "ic", extraction: falkner, source: "screenshot" });
  // Earlier Falkner runs: 14 three-ticket clears from full HP (2M) with no team recorded.
  const lines = comparisonLines(draft, ctx, workspace, []).join("\n");
  // This screenshot's score (618K) doesn't match its HP drop from full HP (1.3M): tentative.
  assert.match(lines, /⚠ Tentative \(score says 618K, HP drop 1\.3M\)/);
  assert.match(lines, /Damage: center 590K · left 385K · right 335K\./);
  // Those clears killed every enemy (overkill lost), so center damage per ticket is compared, as a floor.
  assert.match(lines, /comparing with all Falkner runs: \*\*center ≥333K\/ticket\*\* \(14 runs\)/);
  assert.match(lines, /Sides died in earlier runs.*this run \*\*197K\/ticket\*\* → -41%, lower/);
  assert.match(lines, /Total: 206K\/ticket vs ≥667K\/ticket before/);
  // Same team reported before on another circuit: compared with that run only.
  ctx.workspace.reports.push({ id: "rt", revision: 1, attempt_id: "xt", member_slug: "rei", leader_slot: 1, circuit: 16, purpose: "attack", tickets: 3, event_day: 2, team: ["p1"], status: "completed", cleared: false, hp: { center: 800000, left: 400000, right: 400000 } });
  const again = comparisonLines(draft, ctx, mapWorkspace(ctx.workspace), [{ id: "t", name: "Falkner team", purpose: "attack", slots: [{ pairId: "p1" }] }]).join("\n");
  assert.match(again, /\*\*Falkner team\*\* on Falkner before: \*\*133K\/ticket\*\* \(1 run\)/);
  assert.match(again, /This run: \*\*206K\/ticket\*\*.*\+54%, higher/);
  assert.match(again, /you got 138,953/);
  assert.deepEqual(comparisonLines({ ...draft, skipped: true }, ctx, workspace, []), []);
});

test("compare: unplanned runs are tentative; a team new here falls back to an earlier challenge, labelled", () => {
  const ctx = context(); // the 14 earlier Falkner clears have no planned attempt
  const workspace = mapWorkspace(ctx.workspace);
  const draft = draftRun({ context: ctx, workspace, actorUserId: USER, interactionId: "iu", extraction: { ...falkner, score: 290000 }, source: "screenshot" });
  const none = comparisonLines(draft, ctx, workspace, []).join("\n");
  assert.doesNotMatch(none, /Tentative/); // planned attempt, and the score (1.29M) matches the HP drop (1.31M)
  assert.match(none, /No earlier Falkner runs with known damage to compare against yet \(14 tentative left out\)/);
  const no5 = {
    name: "Pasio Gym Battle No. 5",
    roundStats: [{ roundNumber: 15, points: 450000, middleHp: 4000000, sideHp: 2000000 }],
    reports: [{ id: "old", attemptId: "o1", leaderSlot: 6, circuit: 15, memberId: "rei", purpose: "attack", tickets: 3, team: ["p1"], status: "completed", cleared: false, hp: { center: 3400000, left: 1700000, right: 1700000 } }],
    cells: [{ leaderSlot: 6, circuit: 15, attemptIds: ["o1"] }],
  };
  const lines = comparisonLines(draft, ctx, workspace, [], { scores: {}, earlier: [no5] }).join("\n");
  assert.match(lines, /this lineup has no Falkner runs yet; from No\. 5: \*\*400K\/ticket\*\* \(1 run\)/);
  // An unplanned run says so on the confirm card even without compare:.
  const card = said(runCard({ ...draft, attemptId: null }, ctx));
  assert.match(card, /Saved, but not used for team damage: unplanned run\./);
});

test("run context: setup before from the report chain (overridable), cheer pair, optional rotation", async () => {
  const ctx = context();
  ctx.members.push({ id: "mek", name: "Mekanixx" });
  // A setup already reported on Falkner C15 → this run defaults to "setup before: yes".
  ctx.workspace.reports.push({ id: "rs", revision: 1, attempt_id: "s-unplanned", member_slug: "rei", leader_slot: 1, circuit: 15, purpose: "setup", tickets: 1, event_day: 3, team: [], status: "completed", cleared: false, hp: { center: 900000, left: 400000, right: 400000 }, updated_at: "2026-12-01T00:00:00Z" });
  const saved = [];
  const asked = [];
  const backend = {
    context: async () => ctx, receipt: async () => null,
    readScreenshot: async () => ({ extraction: { ...falkner, cheer: "Mekanixe" } }),
    cheerPairs: async (actor, memberId) => { asked.push(memberId); return [{ pairId: "c1", label: "Cheer One" }, { pairId: "c2", label: "Cheer Two" }]; },
    report: async (...a) => { saved.push(a); return 1; }, evidence: async () => {},
  };
  const handler = createHandler(config, backend, createDraftStore());
  const cmd = fakeInteraction({ commandName: "gvg", isChatInputCommand: () => true,
    options: { getSubcommand: () => "run", data: [{ options: [{ name: "screenshot", attachment: { url: "https://cdn.discordapp.com/a.png", contentType: "image/png" } }] }] } });
  await handler(cmd);
  let card = cmd.responses.at(-1);
  assert.deepEqual(asked, ["mek"]);
  assert.match(said(card), /Cheered by Mekanixx, pick the pair below/);
  assert.doesNotMatch(said(card), /Setup run|Rotation/, "what nobody has to answer stays in the details");
  const ids = card.components.flatMap((row) => row.components.map((c) => c.data.custom_id));
  await handler(fakeInteraction({ customId: ids.find((id) => id.includes(":cheerpair:")), isStringSelectMenu: () => true, values: ["c2"] }));
  let modal = null;
  await handler(fakeInteraction({ customId: ids.find((id) => id.includes(":details:")), isButton: () => true, async showModal(m) { modal = m.toJSON(); } }));
  // A setup was reported before, so the form starts with yes.
  assert.equal(modal.components.map((r) => r.components[0]).find((f) => f.custom_id === "setup").value, "yes");
  const submit = (values) => fakeInteraction({ customId: modal.custom_id, isModalSubmit: () => true, fields: { getTextInputValue: (id) => values[id] ?? "" } });
  const wrong = submit({ setup: "maybe" });
  await handler(wrong);
  assert.match(said(wrong.responses.at(-1)), /Type yes or no/);
  const good = submit({ setup: "No", rotation: "  Sync, then S-move x2  ", note: " Def only −4 " });
  await handler(good);
  assert.match(said(good.responses.at(-1)), /Cheered by Mekanixx with Cheer Two\nSetup run before it: no\nRotation: Sync, then S-move x2\nNote: Def only −4/);
  await handler(fakeInteraction({ customId: ids.find((id) => id.includes(":confirm:")), isButton: () => true }));
  const report = saved[0].at(-1);
  assert.equal(report.setupBefore, false);
  assert.equal(report.cheerMemberId, "mek");
  assert.equal(report.cheerPairId, "c2");
  assert.equal(report.rotationText, "Sync, then S-move x2");
  assert.match(report.notes, /^Def only −4 · Cheer: Mekanixx/);
});

test("run context: no setup reported → no; slash options set cheer, setup and rotation; skipped runs carry none", () => {
  const ctx = context();
  ctx.members.push({ id: "mek", name: "Mekanixx" });
  const plain = draftRun({ context: ctx, workspace: mapWorkspace(ctx.workspace), actorUserId: USER, interactionId: "i20", extraction: falkner, source: "screenshot" });
  const report = finalizeRun(plain, ctx).report;
  assert.equal(report.setupBefore, false);
  assert.equal(report.cheerMemberId, null);
  assert.equal(report.cheerPairId, null);
  assert.equal(report.rotationText, null);
  const opts = draftRun({ context: ctx, workspace: mapWorkspace(ctx.workspace), actorUserId: USER, interactionId: "i21", extraction: falkner, source: "screenshot",
    options: { cheer: "mek", setup_before: true, rotation: " Max move first " } });
  const withOpts = finalizeRun(opts, ctx).report;
  assert.deepEqual([withOpts.setupBefore, withOpts.cheerMemberId, withOpts.rotationText], [true, "mek", "Max move first"]);
  assert.throws(() => draftRun({ context: ctx, workspace: mapWorkspace(ctx.workspace), actorUserId: USER, interactionId: "i22", extraction: falkner, source: "screenshot", options: { cheer: "qqqqqq" } }), /No roster player/);
  const skipped = draftRun({ context: ctx, workspace: mapWorkspace(ctx.workspace), actorUserId: USER, interactionId: "i23", extraction: quickSkip(ctx), source: "quick", options: { leader: 1, circuit: 15, skipped: true } });
  assert.equal("setupBefore" in finalizeRun(skipped, ctx).report, false);
});

function quickSkip() {
  return { leaderName: "Falkner", tickets: null, baseScore: 450000, score: null, cleared: false, units: [] };
}
