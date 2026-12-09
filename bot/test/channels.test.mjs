import assert from "node:assert/strict";
import test from "node:test";
import { ChannelType, OverwriteType, PermissionFlagsBits } from "discord.js";
import { categoryNameFor, channelName, ensurePlanChannel, grantable, leaderOverwrites, planLeaderChannels, syncLeaderChannels } from "../src/channels.mjs";
import { createHandler } from "../src/handler.mjs";
import { createDraftStore } from "../src/run.mjs";
import { mapWorkspace } from "../src/domain.mjs";

const BOT = "900000000000000000";
const GUILD = "111111111111111111";
const users = { pab: "300000000000000001", rei: "300000000000000002" };
const context = () => ({
  actor: { memberId: "pab", officer: true },
  challenge: { id: "c1", name: "Pasio Gym Battle No. 5", circuitCount: 15, roundStats: [], leaders: [{ slot: 1, name: "Brock", weakness: "Fighting" }, { slot: 3, name: "Lt. Surge", weakness: "Ground" }] },
  members: [{ id: "pab", name: "Pab" }, { id: "rei", name: "Rei" }, { id: "sid", name: "Sid" }],
  links: [{ userId: users.pab, memberId: "pab" }, { userId: users.rei, memberId: "rei" }],
  workspace: {
    plan: { start_at: new Date(Date.now() - 86400000).toISOString(), circuit_count: 15 },
    cells: [
      { leader_slot: 1, circuit: 1, attempts: [{ id: "a1", memberId: "pab", purpose: "attack", tickets: 3, day: null, team: [], notes: "" }, { id: "a2", memberId: "sid", purpose: "attack", tickets: 3, day: null, team: [], notes: "" }] },
      { leader_slot: 3, circuit: 4, attempts: [{ id: "a3", memberId: "pab", purpose: "attack", tickets: 3, day: null, team: [], notes: "" }] },
    ],
    // Rei ran Surge without a plan: still a contributor.
    reports: [{ id: "r1", revision: 1, attempt_id: "x", member_slug: "rei", leader_slot: 3, circuit: 4, purpose: "attack", tickets: 2, event_day: 1, team: [], status: "completed", cleared: false, hp: {} }],
  },
});
const config = { guildId: GUILD, channelIds: [], allowAllChannels: true, officerRoleIds: ["700000000000000000"], officerUserIds: [] };

/** Minimal discord.js guild: channels with permission overwrites, create, send. */
function fakeGuild(has = () => true) {
  let n = 0;
  const cache = new Map();
  const sent = [];
  const make = ({ name, type, parent = null, topic = null, permissionOverwrites = [] }) => {
    const id = `ch${++n}`;
    const overwrites = new Map();
    const setAll = (list) => {
      overwrites.clear();
      for (const o of list) overwrites.set(o.id, { id: o.id, type: o.type, allow: { has: (p) => (o.allow ?? []).includes(p) }, raw: o });
    };
    setAll(permissionOverwrites);
    const channel = {
      id, name, type, parentId: parent, topic,
      permissionOverwrites: { cache: overwrites, set: async (list) => setAll(list) },
      setTopic: async (t) => { channel.topic = t; },
      send: async (p) => { sent.push({ channel: name, ...p }); },
    };
    cache.set(id, channel);
    return channel;
  };
  return { id: GUILD, sent, members: { me: { permissions: { has } } }, channels: { cache, fetch: async () => cache, create: async (o) => make(o) } };
}

test("names: category from the challenge number, Discord-safe channel names", () => {
  assert.equal(categoryNameFor({ name: "Pasio Gym Battle No. 5" }), "gvg-5");
  assert.equal(categoryNameFor({ name: "x" }, "My GVG"), "my-gvg");
  assert.equal(channelName("Circuits 1 to 3!"), "circuits-1-to-3");
  assert.throws(() => channelName("!!!"), /letters or numbers/);
});

test("leader channels list planned and reporting players, linked or not", () => {
  const ctx = context();
  const plan = planLeaderChannels(ctx, mapWorkspace(ctx.workspace));
  assert.deepEqual(plan.map((l) => [l.name, l.userIds, l.unlinked]), [
    ["brock-fighting", [users.pab], ["Sid"]],
    ["lt-surge-ground", [users.pab, users.rei], []],
  ]);
});

test("/gvg channels previews, then creates the category and private leader channels; re-running updates access", async () => {
  const ctx = context();
  const guild = fakeGuild();
  const run = (apply) => syncLeaderChannels({ guild, botId: BOT, config, context: ctx, workspace: mapWorkspace(ctx.workspace), categoryName: "gvg-5", apply });
  const preview = await run(false);
  assert.equal(guild.channels.cache.size, 0);
  assert.equal(preview.created, true);
  assert.deepEqual(preview.leaders.map((l) => l.action), ["create", "create"]);

  await run(true);
  const all = [...guild.channels.cache.values()];
  const category = all.find((c) => c.type === ChannelType.GuildCategory);
  assert.equal(category.name, "gvg-5");
  const surge = all.find((c) => c.name === "lt-surge-ground");
  assert.equal(surge.parentId, category.id);
  const ow = surge.permissionOverwrites.cache;
  assert.ok(!ow.get(GUILD).raw.allow, "@everyone gets no allow");
  assert.deepEqual(ow.get(GUILD).raw.deny, [PermissionFlagsBits.ViewChannel]);
  assert.ok(ow.get(BOT).allow.has(PermissionFlagsBits.ViewChannel));
  assert.ok(ow.get("700000000000000000").allow.has(PermissionFlagsBits.SendMessages));
  assert.equal(ow.get(users.rei).type, OverwriteType.Member);
  assert.ok(!all.find((c) => c.name === "brock-fighting").permissionOverwrites.cache.has(users.rei));

  // Rei's report is voided: re-running removes Rei from Surge and creates nothing new.
  ctx.workspace.reports[0].status = "void";
  const again = await syncLeaderChannels({ guild, botId: BOT, config, context: ctx, workspace: mapWorkspace(ctx.workspace), categoryName: "gvg-5", apply: true });
  assert.equal(guild.channels.cache.size, 3);
  assert.deepEqual(again.leaders.find((l) => l.name === "lt-surge-ground").removed, [users.rei]);
  assert.ok(!surge.permissionOverwrites.cache.has(users.rei));
});

test("plan channels are created once under the category", async () => {
  const guild = fakeGuild();
  const first = await ensurePlanChannel({ guild, categoryName: "gvg-5", name: "circuits-1-to-3" });
  const second = await ensurePlanChannel({ guild, categoryName: "gvg-5", name: "circuits-1-to-3" });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(first.channel.id, second.channel.id);
  assert.equal(guild.channels.cache.size, 2);
});

function interaction(guild, sub, options, officer = true) {
  const responses = [];
  return {
    commandName: "gvg", id: "555555555555555555", guildId: GUILD, channelId: "222222222222222222", guild,
    client: { user: { id: BOT } }, user: { id: users.pab }, member: { roles: [] }, memberPermissions: { bitfield: 0n },
    options: { data: [{ options }], getSubcommand: () => sub }, isChatInputCommand: () => true, isAutocomplete: () => false,
    isButton: () => false, isStringSelectMenu: () => false, isMessageContextMenuCommand: () => false,
    deferred: false, replied: false, responses, officer,
    async deferReply(p) { this.deferred = true; responses.push({ defer: p }); },
    async editReply(p) { responses.push(p); },
    async reply(p) { responses.push(p); },
    async followUp(p) { responses.push({ followUp: p }); },
  };
}

test("/gvg plan channel:… posts the plan in a new channel under gvg-5 (officers only)", async () => {
  const guild = fakeGuild();
  const ctx = context();
  const handler = createHandler(config, { context: async () => ctx }, createDraftStore());
  const i = interaction(guild, "plan", [{ name: "from", value: 1 }, { name: "to", value: 3 }, { name: "channel", value: "Circuits 1 to 3" }]);
  await handler(i);
  assert.equal(guild.sent.length, 1);
  assert.equal(guild.sent[0].channel, "circuits-1-to-3");
  assert.match(guild.sent[0].content, /C1–C3 plan/);
  assert.match(i.responses.at(-1).content, /new channel <#ch2> \(gvg-5\)/);
  ctx.actor.officer = false;
  const denied = interaction(guild, "plan", [{ name: "channel", value: "x" }]);
  await handler(denied);
  assert.match(denied.responses.at(-1).content, /Only gym officers/);
});

test("/gvg channels is officer-only and previews by default", async () => {
  const guild = fakeGuild();
  const ctx = context();
  const handler = createHandler(config, { context: async () => ctx }, createDraftStore());
  const i = interaction(guild, "channels", []);
  await handler(i);
  assert.match(i.responses.at(-1).content, /Preview: category gvg-5/);
  assert.match(i.responses.at(-1).content, /#brock-fighting · new · 1 member · \+<@300000000000000001> · not linked: Sid/);
  assert.equal(guild.channels.cache.size, 0);
  ctx.actor.officer = false;
  const denied = interaction(guild, "channels", [{ name: "apply", value: true }]);
  await handler(denied);
  assert.match(denied.responses.at(-1).content, /Only gym officers/);
});

test("missing server permissions are named; previews still work; only held permissions are granted", async () => {
  const ctx = context();
  const noRoles = fakeGuild((bit) => bit !== PermissionFlagsBits.ManageRoles && bit !== PermissionFlagsBits.Administrator);
  const args = { guild: noRoles, botId: BOT, config, context: ctx, workspace: mapWorkspace(ctx.workspace), categoryName: "gvg-5" };
  await assert.doesNotReject(syncLeaderChannels({ ...args, apply: false }));
  await assert.rejects(syncLeaderChannels({ ...args, apply: true }), /missing server permission: Manage Roles/);
  assert.equal(noRoles.channels.cache.size, 0);
  // A bot without Attach Files can't grant it to members.
  const perms = { has: (bit) => bit !== PermissionFlagsBits.AttachFiles && bit !== PermissionFlagsBits.Administrator };
  const ow = grantable(leaderOverwrites({ guildId: GUILD, botId: BOT, userIds: [users.pab] }), perms);
  assert.ok(ow.every((o) => !(o.allow ?? []).includes(PermissionFlagsBits.AttachFiles)));
  assert.ok(ow.find((o) => o.id === users.pab).allow.includes(PermissionFlagsBits.ViewChannel));
});

test("a Discord refusal names the step", async () => {
  const ctx = context();
  const guild = fakeGuild();
  guild.channels.create = async () => { const e = new Error("Missing Permissions"); e.code = 50013; throw e; };
  await assert.rejects(
    syncLeaderChannels({ guild, botId: BOT, config, context: ctx, workspace: mapWorkspace(ctx.workspace), categoryName: "gvg-5", apply: true }),
    /Discord refused creating category gvg-5: missing permissions/,
  );
});

test("/gvg plan leader_pings: updates leader channel access, posts the plan without mentions, pings each leader's players in its channel", async () => {
  const guild = fakeGuild();
  const ctx = context();
  const handler = createHandler(config, { context: async () => ctx }, createDraftStore());
  const i = interaction(guild, "plan", [{ name: "from", value: 1 }, { name: "to", value: 4 }, { name: "leader_pings", value: true }]);
  await handler(i);
  // Main post here: names only, no mentions.
  const main = i.responses.filter((r) => r.followUp).map((r) => r.followUp);
  assert.equal(main.length, 1);
  assert.match(main[0].content, /C1–C4 plan/);
  assert.doesNotMatch(main[0].content, /<@/);
  assert.deepEqual(main[0].allowedMentions, { parse: [], users: [] });
  // Leader channels were created with access, and each got its own assignments.
  const brock = guild.sent.find((m) => m.channel === "brock-fighting");
  const surge = guild.sent.find((m) => m.channel === "lt-surge-ground");
  assert.match(brock.content, /Assignments on Brock\*\* for <@300000000000000001>/);
  assert.match(brock.content, /C1–C4 plan · Brock/);
  assert.match(brock.content, /Attack · <@300000000000000001> · 3t/);
  assert.match(brock.content, /Attack · Sid · 3t/, "unlinked players are named, not pinged");
  assert.doesNotMatch(brock.content, /Lt\. Surge/);
  assert.deepEqual(brock.allowedMentions, { parse: [], users: [users.pab] });
  assert.match(surge.content, /Assignments on Lt\. Surge/);
  const surgeChannel = [...guild.channels.cache.values()].find((c) => c.name === "lt-surge-ground");
  assert.ok(surgeChannel.permissionOverwrites.cache.get(users.rei).allow.has(PermissionFlagsBits.ViewChannel));
  const reply = i.responses.at(-1).content;
  assert.match(reply, /pinging 1 linked player in 2 leader channels/);
  assert.match(reply, /Leader channel access updated: #brock-fighting \(created\)/);
  assert.match(reply, /Not linked, so not pinged: Sid/);
});

test("/gvg plan leader_channels: posts each leader's part in its channel without pings, and no main post", async () => {
  const guild = fakeGuild();
  const ctx = context();
  const handler = createHandler(config, { context: async () => ctx }, createDraftStore());
  const i = interaction(guild, "plan", [{ name: "from", value: 1 }, { name: "to", value: 4 }, { name: "leader_channels", value: true }]);
  await handler(i);
  assert.equal(i.responses.filter((r) => r.followUp).length, 0, "no main post without post:true");
  const brock = guild.sent.find((m) => m.channel === "brock-fighting");
  assert.match(brock.content, /Assignments on Brock\*\* · report with \/gvg run/);
  assert.match(brock.content, /Attack · Pab · 3t/);
  assert.doesNotMatch(brock.content, /<@|full plan in/);
  assert.deepEqual(brock.allowedMentions, { parse: [], users: [] });
  assert.ok(guild.sent.some((m) => m.channel === "lt-surge-ground"));
  const reply = i.responses.at(-1).content;
  assert.match(reply, /Posted the C1–C4 plan to 2 leader channels \(.*\), without pings/);
  assert.doesNotMatch(reply, /pinging/);

  // With post:true the full plan goes here too, still without pings.
  const both = interaction(fakeGuild(), "plan", [{ name: "from", value: 1 }, { name: "to", value: 4 }, { name: "leader_channels", value: true }, { name: "post", value: true }]);
  await handler(both);
  const main = both.responses.filter((r) => r.followUp).map((r) => r.followUp);
  assert.equal(main.length, 1);
  assert.doesNotMatch(main[0].content, /<@/);
  assert.match(both.responses.at(-1).content, /and each leader's part to 2 leader channels .* without pings\./);
});

test("/gvg plan leader channel posts add the saved team's notes", async () => {
  const guild = fakeGuild();
  const ctx = context();
  ctx.workspace.cells[0].attempts[0] = { ...ctx.workspace.cells[0].attempts[0], team: ["p1", "p2", "p3"], notes: "Fighting nuke" };
  ctx.workspace.cells[0].attempts[1] = { ...ctx.workspace.cells[0].attempts[1], team: ["p1", "p2", "p9"] };
  const teams = async () => [
    { id: "t1", name: "Fighting nuke", purpose: "attack", slots: [{ pairId: "p1" }, { pairId: "p2" }, { pairId: "p3" }], notes: "Sync on turn 2; p2 sets up first" },
    { id: "t2", name: "Other", purpose: "attack", slots: [{ pairId: "p1" }, { pairId: "p2" }, { pairId: "p9", alternates: [] }], notes: "" },
  ];
  const handler = createHandler(config, { context: async () => ctx, teams }, createDraftStore());
  const i = interaction(guild, "plan", [{ name: "from", value: 1 }, { name: "to", value: 4 }, { name: "leader_channels", value: true }, { name: "post", value: true }]);
  await handler(i);
  const brock = guild.sent.find((m) => m.channel === "brock-fighting");
  assert.match(brock.content, /1\. Attack · Pab · 3t · .*\n   ↳ _Sync on turn 2; p2 sets up first_\n2\. Attack · Sid/);
  assert.equal((brock.content.match(/↳/g) ?? []).length, 1, "a team with no notes adds no line");
  const main = i.responses.filter((r) => r.followUp).map((r) => r.followUp.content).join(" ");
  assert.doesNotMatch(main, /↳/, "the full plan stays compact");
});

test("/gvg plan leader_pings is officer-only and changes nothing for others", async () => {
  const guild = fakeGuild();
  const ctx = context();
  ctx.actor.officer = false;
  const i = interaction(guild, "plan", [{ name: "leader_pings", value: true }]);
  await createHandler(config, { context: async () => ctx }, createDraftStore())(i);
  assert.match(i.responses.at(-1).content, /Only gym officers/);
  assert.equal(guild.channels.cache.size, 0);
  assert.equal(guild.sent.length, 0);
});
