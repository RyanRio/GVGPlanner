import { said } from "./said.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { formatOnline, nextReset } from "../src/availability.mjs";

const config = { guildId: "111111111111111111", channelIds: ["222222222222222222"] };
const ME = "333333333333333333";
const OTHER = "444444444444444444";
const rule = (memberId, kind, startTime, endTime, extra = {}) => ({
  id: `${memberId}-${kind}-${startTime}`, memberId, kind, startTime, endTime, days: null, startDate: null, endDate: null, startAt: null, endAt: null, note: null, ...extra,
});
const baseContext = (overrides = {}) => ({
  actor: { memberId: "ryan", officer: false },
  challenge: null,
  workspace: null,
  members: [
    { id: "ryan", name: "Ryan", active: true },
    { id: "rudy", name: "Rudy", active: true },
    { id: "vortex", name: "Vortex", active: true },
  ],
  links: [{ userId: ME, memberId: "ryan" }, { userId: OTHER, memberId: "rudy" }],
  availability: [
    { memberId: "ryan", timezone: "America/Los_Angeles", note: null },
    { memberId: "rudy", timezone: "America/New_York", note: "Convention 12/4–12/6" },
  ],
  scheduleEntries: [rule("ryan", "free", "18:00", "24:00"), rule("rudy", "free", "21:00", "11:00")],
  ...overrides,
});
const interaction = (sub, options = {}) => ({
  commandName: "gvg",
  id: "555555555555555555",
  guildId: config.guildId,
  channelId: config.channelIds[0],
  user: { id: ME },
  member: { roles: [] },
  memberPermissions: { bitfield: 0n },
  options: {
    data: [{ options: Object.entries(options).map(([name, value]) => ({ name, value })) }],
    getSubcommand: () => sub,
  },
  isChatInputCommand: () => true,
  isAutocomplete: () => false,
  deferred: false,
  replied: false,
  responses: [],
  async deferReply(payload) {
    this.deferred = true;
    this.responses.push({ defer: payload });
  },
  async editReply(payload) {
    this.responses.push(payload);
  },
  async reply(payload) {
    this.replied = true;
    this.responses.push(payload);
  },
});
const run = async (sub, options, context = baseContext(), extra = {}) => {
  const calls = [];
  const backend = {
    context: async () => context,
    setAvailability: async (...args) => {
      calls.push(["set", ...args.slice(1)]);
      return { memberId: args[1], timezone: args[2] ?? "America/Los_Angeles", note: args[3] || null };
    },
    addScheduleEntry: async (...args) => {
      calls.push(["add", ...args.slice(1)]);
      return "new-entry-id";
    },
    removeScheduleEntry: async (...args) => {
      calls.push(["remove", ...args.slice(1)]);
      return true;
    },
    ...extra,
  };
  const i = interaction(sub, options);
  await createHandler(config, backend)(i);
  return { reply: said(i.responses.at(-1)), calls };
};

test("online groups available, maybe, coming soon and missing timezones", () => {
  // 03:00 UTC: 7 PM in LA (Ryan's window), 10 PM in New York (Rudy's window).
  const now = Date.parse("2026-12-03T03:00:00Z");
  const text = formatOnline(baseContext(), null, { now, hours: 6 });
  assert.match(text, /Available \(2\)/);
  assert.match(text, /\*\*Ryan\*\* \(7 PM there\) until <t:1796284800:t>/);
  assert.match(text, /\*\*Rudy\*\* \(10 PM there\) until <t:1796313600:t>/);
  assert.match(text, /No timezone yet\*\*: Vortex/);
  // 20:00 UTC: noon in LA, 3 PM in NY — both come on in 6h (6 PM / 9 PM their time).
  const later = formatOnline(baseContext(), null, { now: Date.parse("2026-12-03T20:00:00Z"), hours: 6 });
  assert.match(later, /Coming on within 6h\*\*\n- \*\*Rudy\*\* from <t:1796349600:t> \(<t:1796349600:R>\)\n- \*\*Ryan\*\* from <t:1796349600:t> \(<t:1796349600:R>\)/);
  assert.doesNotMatch(later, /Away/);
  // With a 3h look-ahead they're listed as away, with when they're back.
  const short = formatOnline(baseContext(), null, { now: Date.parse("2026-12-03T20:00:00Z"), hours: 3 });
  assert.match(short, /Away \(2\)\*\*: Rudy \(back <t:1796349600:R>\), Ryan \(back <t:1796349600:R>\)/);
});

test("nextReset follows the plan's day boundaries", () => {
  const workspace = { plan: { start_at: "2026-12-03T06:00:00Z" } };
  assert.equal(new Date(nextReset(workspace, Date.parse("2026-12-01T00:00:00Z"))).toISOString(), "2026-12-03T06:00:00.000Z");
  assert.equal(new Date(nextReset(workspace, Date.parse("2026-12-04T07:00:00Z"))).toISOString(), "2026-12-05T06:00:00.000Z");
  assert.equal(new Date(nextReset(workspace, Date.parse("2026-12-04T06:00:00Z"))).toISOString(), "2026-12-05T06:00:00.000Z");
  assert.equal(nextReset({ plan: {} }), null);
});

test("timezone: players set their own; abbreviations become places; '-' clears the note", async () => {
  const { reply, calls } = await run("timezone", { zone: "EST", note: "-" });
  assert.deepEqual(calls, [["set", "ryan", "America/New_York", ""]]);
  assert.match(reply, /Saved \*\*Ryan\*\*: timezone \*\*America\/New_York\*\*/);
  const bad = await run("timezone", { zone: "Narnia" });
  assert.match(bad.reply, /Unknown timezone "Narnia"/);
  assert.equal(bad.calls.length, 0);
});

test("members can't change someone else's schedule; officers can; anyone can view it", async () => {
  const denied = await run("busy", { player: OTHER, date: "today", from: "1pm" });
  assert.match(denied.reply, /Only gym officers/);
  assert.equal(denied.calls.length, 0);
  const view = await run("schedule", { player: OTHER });
  assert.match(view.reply, /Rudy's availability/);
  assert.match(view.reply, /Note: Convention/);
  const officer = baseContext({ actor: { memberId: "ryan", officer: true } });
  const ok = await run("busy", { player: OTHER, date: "12/4-12/6", from: "7am-11pm", note: "convention" }, officer);
  assert.equal(ok.calls[0][0], "add");
  assert.equal(ok.calls[0][1], "rudy");
  assert.deepEqual(
    { ...ok.calls[0][2] },
    { kind: "busy", days: null, startDate: "2026-12-04", endDate: "2026-12-06", startTime: "07:00", endTime: "23:00", startAt: null, endAt: null, note: "convention" },
  );
  assert.match(ok.reply, /Added for \*\*Rudy\*\*: Busy · every day · Dec 4–Dec 6 · 7 AM–11 PM/);
});

test("free with a date explains the whitelist; replace is passed through", async () => {
  const dated = await run("free", { from: "<t:1796353200:F>", to: "<t:1796396400:F>" });
  assert.match(dated.reply, /only these times count/);
  const usual = await run("free", { days: "daily", from: "5pm", to: "11pm", replace: true });
  assert.equal(usual.calls[0][3], true);
  assert.match(usual.reply, /Replaced the usual free windows/);
});

test("entries need a timezone and a day", async () => {
  const noZone = baseContext({ links: [{ userId: ME, memberId: "vortex" }], actor: { memberId: "vortex", officer: false } });
  assert.match((await run("busy", { date: "today", from: "1pm" }, noZone)).reply, /timezone first/);
  assert.match((await run("busy", { from: "1pm" })).reply, /Say which days/);
});

test("schedule remove deletes the chosen entry", async () => {
  const { reply, calls } = await run("schedule", { remove: "ryan-free-18:00" });
  assert.deepEqual(calls, [["remove", "ryan-free-18:00"]]);
  assert.match(reply, /Removed: Free · every day · 6 PM–12 AM/);
  assert.match(reply, /No times yet/);
});
