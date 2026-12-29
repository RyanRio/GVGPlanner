import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { allCommands } from "../src/commands.mjs";
import { createHandler } from "../src/handler.mjs";
import { createDatamineStore, deliverDatamineReminder, fetchSchedule, fetchVersions, formatEvents, formatWhen, parseExpected, parseReleaseDates, REMINDER_GRACE_MS } from "../src/datamine.mjs";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const utc = (s) => Date.parse(`${s}Z`);
// Lines copied from the 2.75 file.
const FILE = `12/2026
--------------------
📖 Quests

[Recommended]
📖 Story Event
   Lusamine’s Love and Ideals
🗓️ Start: 18/12/2026 06:00
🗓️ End: 22/01/2027 06:00

[Event · Recommended]
📖 Special Monthly Event
   Pokémon Masters Day
🗓️ Start: 25/12/2026 06:00
🗓️ End: 26/12/2026 06:00

💸 Scouts

💸 Tech Master Fair Select Ticket Scout
🗓️ Start: 25/12/2026 06:00
🗓️ End: No end date

💸 Special Present!
   Sygna Suit Calem EX Master Fair
🗓️ Start: 30/11/2026 06:00
🗓️ End: 31/12/2026 06:00

💈 Trainer Lodge

💈 Trainer Lodge Updated!
🗓️ Start: 01/12/2026 06:00
   Special
   You can now invite Miriam!
`;

async function tempStore(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "datamine-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return createDatamineStore(path.join(dir, "state", "datamine.json"));
}

test("every command fits Discord's 8,000-character and 25-option limits", () => {
  const size = (o) => (o.name?.length ?? 0) + (o.description?.length ?? 0) + (o.choices ?? []).reduce((n, c) => n + c.name.length + String(c.value).length, 0) + (o.options ?? []).reduce((n, x) => n + size(x), 0);
  for (const c of allCommands.map((x) => x.toJSON())) {
    assert.ok(size(c) <= 8000, `${c.name}: ${size(c)}`);
    assert.ok((c.options ?? []).length <= 25, c.name);
  }
});

test("parseReleaseDates reads events and scouts as UTC, day first, and skips headings and other sections", () => {
  assert.deepEqual(parseReleaseDates(FILE), [
    { kind: "event", title: "Story Event · Lusamine’s Love and Ideals", start: utc("2026-12-18T06:00:00"), end: utc("2027-01-22T06:00:00") },
    { kind: "event", title: "Special Monthly Event · Pokémon Masters Day", start: utc("2026-12-25T06:00:00"), end: utc("2026-12-26T06:00:00") },
    { kind: "scout", title: "Tech Master Fair Select Ticket Scout", start: utc("2026-12-25T06:00:00"), end: null },
  ]);
});

test("the schedule comes from the two newest versions that have one", async () => {
  const dir = (name) => ({ type: "dir", name });
  const file = (v) => ({ type: "file", name: "📅 Content and Banner Scout Release Date.txt", download_url: `raw/${v}` });
  const moved = FILE.replace("26/12/2026", "27/12/2026");
  const pages = {
    "": [dir("2.9"), dir("2.10"), dir("2.11"), dir("docs"), { type: "file", name: "2.12" }],
    "/2.11": [{ type: "file", name: "de.txt" }], "/2.10": [file("2.10")], "/2.9": [file("2.9")],
  };
  const fake = async (url) => ({ ok: true, json: async () => pages[url.split("/contents")[1]], text: async () => (url === "raw/2.10" ? moved : FILE) });
  const versions = await fetchVersions(fake);
  assert.deepEqual(versions, ["2.11", "2.10", "2.9"]);
  const schedule = await fetchSchedule(fake);
  assert.equal(schedule.version, "2.10", "2.11 is only a placeholder folder");
  assert.equal(schedule.items.length, 3);
  assert.equal(schedule.items.find((i) => /Masters Day/.test(i.title)).end, utc("2026-12-27T06:00:00"), "the newer file wins");
  await assert.rejects(fetchVersions(async () => ({ ok: false, status: 403 })), /error 403/);
});

test("formatEvents splits upcoming from running and stays within one message", () => {
  const items = parseReleaseDates(FILE);
  const text = formatEvents({ version: "2.75", items }, "event", NOW);
  assert.match(text, /Upcoming events\*\*\n<t:\d+:d> Special Monthly Event/);
  assert.match(text, /\[Brybry's schedule\]\(<https:/);
  assert.match(text, /Running now\*\*\nStory Event · Lusamine/);
  assert.match(formatEvents({ version: "2.75", items }, "event", utc("2027-03-01T00:00:00")), /Nothing later is listed yet/);
  const many = Array.from({ length: 80 }, (_, n) => ({ kind: "event", title: "x".repeat(200), start: NOW + (n % 2 ? 1e6 : -1e6), end: NOW + 2e6 }));
  const long = formatEvents({ version: "2.75", items: many }, "event", NOW);
  assert.ok(long.length <= 2000, String(long.length));
  assert.match(long, /…and \d+ more/);
});

test("parseExpected: date alone is 05:00 UTC, a time uses the officer's timezone", () => {
  assert.equal(parseExpected({ date: "1/27" }, "America/New_York", NOW), utc("2027-01-27T05:00:00"));
  assert.equal(parseExpected({ date: "Jan 26", time: "11pm" }, "America/New_York", NOW), utc("2027-01-27T04:00:00"));
  assert.equal(parseExpected({ date: "tomorrow", time: "6:30" }, null, NOW), utc("2026-12-24T06:30:00"));
  assert.equal(parseExpected({ date: `<t:${NOW / 1000 + 60}:F>` }, null, NOW), NOW + 60_000);
  assert.throws(() => parseExpected({ date: "12/20" }, null, NOW), /already passed/);
  assert.throws(() => parseExpected({ date: "1/20-1/22" }, null, NOW), /one date/);
});

test("formatWhen says it is an estimate, and what to do once the time passes", () => {
  const state = { expected: { at: NOW + 1000, note: "update on the 24th" }, reminder: null };
  assert.match(formatWhen(state, "2.76", NOW), /estimate[\s\S]*Note: update on the 24th[\s\S]*\*\*2\.76\*\*/);
  assert.match(formatWhen(state, null, NOW + 2000), /Was expected[\s\S]*may be late or already out/);
  assert.match(formatWhen({ expected: null }, null, NOW), /No date set yet/);
});

test("the reminder is sent once, mentions only subscribers, and is dropped when very late", async (t) => {
  const store = await tempStore(t);
  const sent = [];
  const send = async (channel, message) => sent.push({ channel, message });
  assert.equal(await deliverDatamineReminder(store, send, NOW), null);
  const arm = (at, subscribers) => store.update((s) => { s.expected = { at, note: "" }; s.reminder = { channelId: "c1", status: "pending" }; s.subscribers = subscribers; });
  await arm(NOW + 1, ["u1", "u2"]);
  assert.equal(await deliverDatamineReminder(store, send, NOW), null);
  assert.deepEqual(await deliverDatamineReminder(store, send, NOW + 1), { status: "sent" });
  assert.equal(await deliverDatamineReminder(store, send, NOW + 2), null);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channel, "c1");
  assert.match(sent[0].message.content, /<@u1> <@u2>$/);
  assert.deepEqual(sent[0].message.allowedMentions, { parse: [], users: ["u1", "u2"] });
  await arm(NOW, []);
  assert.deepEqual(await deliverDatamineReminder(store, send, NOW + REMINDER_GRACE_MS + 1), { status: "expired" });
  await arm(NOW, []);
  assert.deepEqual(await deliverDatamineReminder(store, send, NOW), { status: "sent" });
  assert.equal(sent.length, 2, "posted without mentions when nobody signed up");
  await arm(NOW, Array.from({ length: 81 }, (_, i) => `u${i}`));
  await deliverDatamineReminder(store, send, NOW);
  assert.deepEqual(sent.slice(2).map((s) => s.message.allowedMentions.users.length), [80, 1]);
  await arm(NOW, []);
  assert.deepEqual(await deliverDatamineReminder(store, async () => { throw new Error("no access"); }, NOW), { status: "failed", error: "no access" });
});

test("/datamine through the handler: officers set, anyone can opt in, posting is opt-in", async (t) => {
  const store = await tempStore(t);
  const config = { guildId: "111111111111111111", channelIds: ["222222222222222222"] };
  let officer = false;
  let githubDown = true;
  const handler = createHandler(config, {
    context: async () => ({ actor: { memberId: null, officer }, members: [] }),
    datamine: store,
    datamineSchedule: async () => { if (githubDown) throw new Error("GitHub down"); return { version: "2.75", items: [] }; },
  });
  const run = async (sub, options = {}, canPost = true) => {
    const out = [];
    await handler({
      commandName: "datamine", id: "555555555555555555", guildId: config.guildId, channelId: config.channelIds[0],
      user: { id: "333333333333333333" }, client: { user: { id: "999" } }, member: { roles: [] }, memberPermissions: { bitfield: 0n },
      options: {
        data: [{ options: Object.entries(options).map(([name, value]) => ({ name, value })) }], getSubcommand: () => sub,
        getChannel: () => ({ permissionsFor: () => ({ has: () => canPost }) }),
      },
      isChatInputCommand: () => true, isAutocomplete: () => false,
      async deferReply(p) { this.deferred = true; out.push({ defer: p }); },
      async editReply(p) { out.push(p); },
      async followUp(p) { out.push({ followUp: p }); },
    });
    return out;
  };
  assert.match((await run("set", { date: "tomorrow" })).at(-1).content, /Only gym officers/);
  assert.equal((await store.get()).expected, null);
  assert.match((await run("remind", { on: true })).at(-1).content, /on the list/);
  officer = true;
  assert.match((await run("set", { date: "tomorrow", remind_in: "888888888888888888" })).at(-1).content, /approved gym/);
  assert.match((await run("set", { date: "tomorrow", remind_in: config.channelIds[0] }, false)).at(-1).content, /can't post in/);
  assert.match((await run("set", { note: "soon" })).at(-1).content, /Set a date first/);
  assert.match((await run("set", { date: "tomorrow", time: "23:00", remind_in: config.channelIds[0] })).at(-1).content, /Saved[\s\S]*estimate/);
  const first = await store.get();
  assert.deepEqual(first.reminder, { channelId: config.channelIds[0], status: "pending" });
  assert.deepEqual(first.subscribers, ["333333333333333333"]);
  // The note can change alone; a new date re-arms the reminder in the same channel.
  await run("set", { note: "soon" });
  assert.deepEqual((await store.get()).expected, { ...first.expected, note: "soon" });
  await store.update((s) => { s.reminder.status = "sent"; });
  await run("set", { date: `<t:${Math.floor(Date.now() / 1000) + 9000}:F>` });
  assert.deepEqual((await store.get()).reminder, first.reminder);
  const when = await run("when");
  assert.equal(when[0].defer.flags, 64);
  assert.match(when.at(-1).content, /Expected <t:/, "works without GitHub");
  assert.ok(!when.some((r) => r.followUp));
  githubDown = false;
  const posted = (await run("events", { post: true })).find((r) => r.followUp).followUp;
  assert.equal(posted.flags, 0);
  assert.deepEqual(posted.allowedMentions, { parse: [] });
  await run("remind", { on: false });
  await run("set", { clear: true });
  assert.deepEqual(await store.get(), { expected: null, reminder: null, subscribers: [] });
});
