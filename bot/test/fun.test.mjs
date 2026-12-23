import assert from "node:assert/strict";
import test from "node:test";
import { ChannelType } from "discord.js";
import { allCommands } from "../src/commands.mjs";
import { CLOSE_AFTER_MS, COOLDOWN_MS, createFun, ORPHAN_CLOSE_MS, PINEAPPLE_URL, RITES, SAMUEL_SCREAMS, SUMMON_CATEGORY, SUMMON_TOPIC, UNANSWERED_CLOSE_MS } from "../src/fun.mjs";
import { createHandler } from "../src/handler.mjs";

const GUILD = "111111111111111111";
const HOME = "222222222222222222";
const SUMMONER = "333333333333333333";
const TARGET = "444444444444444444";
const OTHER = "555555555555555555";
const MINUTE = 60_000;
const config = { guildId: GUILD, channelIds: [HOME] };

function setup({ officer = false, has = () => true, failSend = false, context } = {}) {
  const clock = { t: 1_800_000_000_000 };
  const fun = createFun({ now: () => clock.t, random: () => 0.5 });
  const handler = createHandler(config, { context: context ?? (async () => ({ actor: { officer } })) }, undefined, { fun, battle: {} });
  const cache = new Map();
  let n = 0;
  const create = async ({ name, type, parent = null, topic = null, permissionOverwrites }) => {
    const channel = {
      id: `ch${++n}`, name, type, parentId: parent, topic, permissionOverwrites, createdTimestamp: clock.t, sent: [],
      send: async (p) => { if (failSend) throw new Error("send failed"); channel.sent.push(p); },
      delete: async () => { cache.delete(channel.id); },
    };
    cache.set(channel.id, channel);
    return channel;
  };
  const guild = { id: GUILD, members: { me: { id: "900000000000000000", permissions: { has } } }, channels: { cache, fetch: async () => cache, create } };
  const base = (userId) => ({
    id: "1", guildId: GUILD, channelId: HOME, guild, user: { id: userId }, member: { roles: [] }, memberPermissions: { bitfield: 0n },
    responses: [], followUps: [],
    async deferReply(p) { this.deferred = p; },
    async editReply(p) { this.responses.push(p); },
    async reply(p) { this.responses.push(p); },
    async followUp(p) { this.followUps.push(p); },
  });
  const run = async (commandName, { by = SUMMONER, target = TARGET, bot = false, inGuild = true, times = null, reason = null, channelId = HOME, sub } = {}) => {
    const i = Object.assign(base(by), {
      commandName, channelId, isChatInputCommand: () => true, isAutocomplete: () => false,
      options: {
        data: [], getSubcommand: () => sub, getUser: () => ({ id: target, username: "rei", bot }),
        getMember: () => (inGuild ? { displayName: "Rei ✨" } : null), getInteger: () => times, getString: () => reason,
      },
    });
    await handler(i);
    return i;
  };
  const press = async (channel, action, by) => {
    const i = Object.assign(base(by), { customId: `gvgsummon1:${action}:${TARGET}:${SUMMONER}`, channelId: channel.id, channel, isButton: () => true });
    await handler(i);
    return i.responses.at(-1).content;
  };
  const circle = () => [...cache.values()].find((c) => c.type === ChannelType.GuildText);
  const advance = async (ms) => { clock.t += ms; await fun.tick(guild); };
  return { run, press, circle, advance, guild, cache, create };
}

test("commands fit Discord's limits", () => {
  for (const json of allCommands.map((c) => c.toJSON())) {
    let size = 0;
    const walk = (o) => {
      size += (o.name ?? "").length + (o.description ?? "").length + (typeof o.value === "string" ? o.value.length : 0);
      for (const child of [...(o.options ?? []), ...(o.choices ?? [])]) walk(child);
    };
    walk(json);
    assert.ok(size <= 8000, `/${json.name} is ${size} characters`);
    assert.ok((json.options ?? []).length <= 25);
  }
  for (const name of ["samuel", "summon"]) assert.ok(allCommands.some((c) => c.name === name));
});

test("samuel and pineapple post publicly without mentions", async () => {
  const { run } = setup();
  const samuel = await run("samuel");
  assert.equal(samuel.followUps.length, 1);
  assert.match(samuel.followUps[0].content, /KI+LL/);
  assert.deepEqual(samuel.followUps[0].allowedMentions, { parse: [] });
  assert.ok(SAMUEL_SCREAMS.every((s) => /KI+LL/.test(s)));
  const pineapple = await run("gvg", { sub: "pineapple" });
  assert.ok(pineapple.followUps[0].content.includes(PINEAPPLE_URL));
});

test("fun commands respect the channel allowlist and the integration switch", async () => {
  const s = setup();
  assert.match((await s.run("summon", { channelId: OTHER })).responses[0].content, /approved gym/);
  const off = setup({ context: async () => { throw new Error("Integration disabled"); } });
  assert.match((await off.run("samuel")).responses.at(-1).content, /Integration disabled/);
  assert.equal((await off.run("summon")).followUps.length, 0);
  assert.equal(s.cache.size + off.cache.size, 0);
});

test("summon pings only the target once a minute with different rites, then stops and cleans up", async () => {
  const { run, circle, advance, cache } = setup();
  const i = await run("summon", { times: 3, reason: "C8 @everyone" });
  const channel = circle();
  assert.match(i.responses.at(-1).content, new RegExp(`<#${channel.id}>`));
  assert.equal(channel.name, "summoning-rei");
  assert.equal(cache.get(channel.parentId).name, SUMMON_CATEGORY);
  assert.equal(channel.sent.length, 1);
  await advance(15_000);
  assert.equal(channel.sent.length, 1);
  for (let k = 0; k < 6; k++) await advance(MINUTE);
  assert.equal(channel.sent.length, 3);
  assert.equal(new Set(channel.sent.map((m) => m.content)).size, 3);
  for (const m of channel.sent) {
    assert.ok(m.content.includes(`<@${TARGET}>`));
    assert.deepEqual(m.allowedMentions, { parse: [], users: [TARGET] });
  }
  await advance(UNANSWERED_CLOSE_MS);
  assert.ok(!cache.has(channel.id));
});

test("arriving stops the pings; only the target can arrive", async () => {
  const { run, press, circle, advance, cache } = setup();
  await run("summon");
  const channel = circle();
  assert.match(await press(channel, "arrive", SUMMONER), /Only the one being summoned/);
  await press(channel, "arrive", TARGET);
  assert.match(channel.sent.at(-1).content, /has arrived/);
  const count = channel.sent.length;
  await advance(2 * MINUTE);
  assert.equal(channel.sent.length, count);
  assert.match(await press(channel, "stop", SUMMONER), /already closed/);
  await advance(CLOSE_AFTER_MS);
  assert.ok(!cache.has(channel.id));
});

test("breaking the circle: summoner, target or officer", async () => {
  const s = setup();
  await s.run("summon");
  assert.match(await s.press(s.circle(), "stop", OTHER), /Only the summoner/);
  assert.match(await s.press(s.circle(), "stop", SUMMONER), /broken/);
  const o = setup({ officer: true });
  await o.run("summon");
  assert.match(await o.press(o.circle(), "stop", OTHER), /broken/);
});

test("limits: cooldown per target, one circle per summoner, no bots or outsiders", async () => {
  const { run, advance } = setup();
  assert.match((await run("summon", { bot: true })).responses.at(-1).content, /Bots/);
  assert.match((await run("summon", { inGuild: false })).responses.at(-1).content, /isn't in this server/);
  await run("summon");
  assert.match((await run("summon", { by: OTHER })).responses.at(-1).content, /summoned recently/);
  assert.match((await run("summon", { target: OTHER })).responses.at(-1).content, /already have a summoning/);
  for (let k = 0; k < 5; k++) await advance(MINUTE);
  await advance(COOLDOWN_MS);
  assert.match((await run("summon", { by: OTHER })).responses.at(-1).content, /circle is drawn/);
});

test("missing permissions or a failed first post leave nothing behind and no cooldown", async () => {
  const denied = setup({ has: () => false });
  assert.match((await denied.run("summon")).responses.at(-1).content, /missing server permission/);
  assert.equal(denied.cache.size, 0);
  const failed = setup({ failSend: true });
  assert.match((await failed.run("summon")).responses.at(-1).content, /send failed/);
  assert.equal(failed.circle(), undefined);
  assert.match((await failed.run("summon")).responses.at(-1).content, /send failed/);
});

test("after a restart: leftover circles expire, their buttons work, other channels are never touched", async () => {
  const { create, advance, press, cache } = setup();
  const category = await create({ name: SUMMON_CATEGORY, type: ChannelType.GuildCategory });
  const old = await create({ name: "summoning-rei", type: ChannelType.GuildText, parent: category.id, topic: SUMMON_TOPIC });
  const answered = await create({ name: "summoning-pab", type: ChannelType.GuildText, parent: category.id, topic: SUMMON_TOPIC });
  const chat = await create({ name: "chat", type: ChannelType.GuildText, parent: category.id });
  const elsewhere = await create({ name: "summoning-x", type: ChannelType.GuildText, topic: SUMMON_TOPIC });
  await press(answered, "arrive", TARGET);
  await advance(CLOSE_AFTER_MS);
  assert.deepEqual([cache.has(old.id), cache.has(answered.id)], [true, false]);
  await advance(ORPHAN_CLOSE_MS);
  assert.deepEqual([old, chat, elsewhere].map((c) => cache.has(c.id)), [false, true, true]);
});

test("every rite names the target and there are enough for the longest summoning", () => {
  assert.ok(RITES.length >= 10);
  for (const r of RITES) assert.ok(r.text("WHO").includes("WHO"), r.name);
});
