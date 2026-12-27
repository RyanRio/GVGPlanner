import { said } from "./said.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { deliverDuePings, eventDayEnd, planPings, PING_GRACE_MS } from "../src/pings.mjs";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const rule = (memberId, startTime, endTime) => ({
  id: `${memberId}-${startTime}`, memberId, kind: "free", startTime, endTime, days: null, startDate: null, endDate: null, startAt: null, endAt: null, note: null,
});
const availability = {
  availability: [
    { memberId: "later", timezone: "UTC", note: null },
    { memberId: "on", timezone: "UTC", note: null },
  ],
  scheduleEntries: [rule("later", "18:00", "22:00"), rule("on", "10:00", "14:00")],
};

test("planPings: on now or no timezone → now; otherwise at the next window before the deadline", () => {
  const p = planPings(availability, ["later", "on", "nozone"], { now: NOW });
  assert.deepEqual(p.now.map((x) => [x.memberId, x.reason]), [["on", "on now"], ["nozone", "no timezone"]]);
  assert.deepEqual(p.later, [{ memberId: "later", at: Date.parse("2026-12-03T18:00:00Z"), tentative: false }]);
  const capped = planPings(availability, ["later"], { now: NOW, deadline: Date.parse("2026-12-03T15:00:00Z") });
  assert.deepEqual(capped.now, [{ memberId: "later", reason: "not on before the day ends" }]);
  assert.equal(eventDayEnd({ plan: { start_at: "2026-12-01T06:00:00Z" } }, 3), Date.parse("2026-12-04T06:00:00Z"));
  assert.equal(eventDayEnd({ plan: { start_at: null } }, 3), null);
});

function fakeStore(rows, reported = []) {
  const state = new Map(rows.map((r) => [r.id, { ...r, status: "pending" }]));
  return {
    state,
    duePings: async (iso) => [...state.values()].filter((r) => r.status === "pending" && Date.parse(r.due_at) <= Date.parse(iso)),
    claimPing: async (id) => (state.get(id).status === "pending" ? (state.get(id).status = "sending", true) : false),
    finishPing: async (id, status) => void (state.get(id).status = status),
    reportedAttempts: async (ids) => ids.filter((id) => reported.includes(id)),
  };
}

test("deliverDuePings sends due pings, skips reported ones and drops very late ones", async () => {
  const row = (id, due, attempts) => ({ id, channel_id: "chan", discord_user_id: "u1", due_at: new Date(due).toISOString(), content: `hi ${id}`, attempt_ids: attempts });
  const store = fakeStore(
    [row("due", NOW - 60_000, ["a1"]), row("done", NOW, ["a2"]), row("stale", NOW - PING_GRACE_MS - 1, ["a3"]), row("future", NOW + 60_000, ["a4"])],
    ["a2"],
  );
  const sent = [];
  const done = await deliverDuePings(store, async (channelId, message) => sent.push({ channelId, message }), NOW);
  assert.deepEqual(Object.fromEntries(done.map((d) => [d.id, d.status])), { due: "sent", done: "skipped", stale: "expired" });
  assert.equal(store.state.get("future").status, "pending");
  assert.deepEqual(sent, [{ channelId: "chan", message: { content: "hi due", allowedMentions: { parse: [], users: ["u1"] } } }]);
  const failing = fakeStore([row("x", NOW, ["a1"])]);
  assert.deepEqual(await deliverDuePings(failing, async () => { throw new Error("no access"); }, NOW), [{ id: "x", member: undefined, status: "failed", error: "no access" }]);
  // Reports can't be checked: the ping still goes out.
  const blind = fakeStore([row("y", NOW, ["a2"])], ["a2"]);
  blind.reportedAttempts = async () => { throw new Error("permission denied"); };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual((await deliverDuePings(blind, async () => {}, NOW)).map((d) => d.status), ["sent"]);
  } finally {
    console.warn = warn;
  }
});

test("plan ping_online mentions players who are on now and schedules the rest", async () => {
  const config = { guildId: "111111111111111111", channelIds: ["222222222222222222"] };
  const scheduled = [];
  const scopes = [];
  const context = {
    actor: { memberId: "on", officer: true },
    challenge: { id: "c", name: "No. 5", leaders: [{ slot: 1, name: "Brock", weakness: "Fighting" }] },
    members: [{ id: "on", name: "Onny" }, { id: "later", name: "Lata" }],
    links: [{ userId: "700000000000000001", memberId: "on" }, { userId: "700000000000000002", memberId: "later" }],
    ...availability,
    workspace: {
      plan: { start_at: null, circuit_count: 15 },
      cells: [{ leader_slot: 1, circuit: 4, notes: "", attempts: [
        { id: "a1", memberId: "on", purpose: "attack", tickets: 2, day: 2, team: [], notes: "" },
        { id: "a2", memberId: "later", purpose: "attack", tickets: 1, day: 2, team: [], notes: "" },
      ] }],
      reports: [],
    },
  };
  const handler = createHandler(config, { context: async () => context, schedulePings: async (rows, scope) => { scheduled.push(...rows); scopes.push(scope); } });
  const responses = [];
  const i = {
    commandName: "gvg", id: "555555555555555555", guildId: config.guildId, channelId: config.channelIds[0],
    user: { id: "333333333333333333" }, member: { roles: [] }, memberPermissions: { bitfield: 0n },
    options: { data: [{ options: [{ name: "day", value: 2 }, { name: "post", value: true }, { name: "ping_online", value: true }] }], getSubcommand: () => "plan" },
    isChatInputCommand: () => true, isAutocomplete: () => false, deferred: false, replied: false, responses,
    async deferReply(p) { this.deferred = true; responses.push({ defer: p }); },
    async editReply(p) { responses.push(p); },
    async reply(p) { this.replied = true; responses.push(p); },
    async followUp(p) { responses.push({ followUp: p }); },
  };
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    await handler(i);
  } finally {
    Date.now = realNow;
  }
  const post = responses.find((r) => r.followUp).followUp;
  assert.match(said(post), /Attack · <@700000000000000001> · 2t/);
  assert.match(said(post), /Attack · Lata · 1t/);
  assert.deepEqual(post.allowedMentions.users, ["700000000000000001"]);
  assert.equal(scheduled.length, 1);
  assert.deepEqual(scopes, [{ guild_id: config.guildId, challenge_id: "c", member_slugs: ["on", "later"] }], "replaces pending pings for everyone in the post");
  assert.equal(scheduled[0].member_slug, "later");
  assert.equal(scheduled[0].channel_id, config.channelIds[0]);
  assert.equal(scheduled[0].due_at, "2026-12-03T18:00:00.000Z");
  assert.deepEqual(scheduled[0].attempt_ids, ["a2"]);
  assert.match(said(scheduled[0]), /^⏰ <@700000000000000002> you're usually on now/);
  assert.match(said(scheduled[0]), /Attack · Lata · 1t/);
  assert.doesNotMatch(said(scheduled[0]), /Onny/);
  assert.match(said(responses.at(-1)), /pinging 1 linked player now/);
  assert.match(said(responses.at(-1)), /Scheduled pings: Lata <t:\d+:R>/);
});
