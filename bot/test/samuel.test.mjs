import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { createSamuelStore, MAX_ENTRIES, SAMUEL_MEMBER_ID } from "../src/samuel.mjs";

const config = { guildId: "111111111111111111", channelIds: ["222222222222222222"] };
const GIF = Buffer.from("GIF89a");
const image = { url: "https://cdn.discordapp.com/attachments/1/2/rage.gif", name: "rage.gif" };

async function withSamuel(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "samuel-"));
  try {
    const fetchImpl = async () => new Response(GIF, { headers: { "content-type": "image/gif" } });
    const store = createSamuelStore({ dir, fetchImpl });
    const run = async (options = {}, actor = { memberId: SAMUEL_MEMBER_ID, officer: false }) => {
      const i = {
        commandName: "samuel", id: "1", guildId: config.guildId, channelId: config.channelIds[0], user: { id: "333333333333333333" },
        member: { roles: [] }, memberPermissions: { bitfield: 0n }, isChatInputCommand: () => true, isAutocomplete: () => false,
        options: Object.fromEntries(["String", "Attachment", "Integer", "Boolean"].map((t) => [`get${t}`, (name) => options[name] ?? null])),
        replies: [], posts: [],
        async deferReply(p) { this.deferred = p; },
        async editReply(p) { this.replies.push(p); },
        async followUp(p) { this.posts.push(p); },
      };
      await createHandler(config, { context: async () => ({ actor }), samuel: store }, undefined, { battle: {} })(i);
      return { ...i, last: i.replies.at(-1).content };
    };
    await fn({ run, store, dir });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const member = { memberId: "pab", officer: false };
const officer = { memberId: "rei", officer: true };

test("Samuel adds a line with an image; anyone can then make the bot post it", () => withSamuel(async ({ run, dir }) => {
  const empty = await run({}, member);
  assert.match(empty.last, /hasn't added anything/);
  assert.equal(empty.posts.length, 0);

  assert.match((await run({ line: "KILL @everyone", image })).last, /Added \*\*#1\*\* KILL @everyone · 🖼️ rage\.gif/);
  const { posts } = await run({}, member);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].content, "🗣️ **SAMUEL:** KILL @everyone");
  assert.equal(posts[0].flags, 0);
  assert.deepEqual(posts[0].allowedMentions, { parse: [] });
  assert.equal(posts[0].files[0].name, "samuel.gif");
  assert.equal(path.dirname(posts[0].files[0].attachment), dir);
  assert.deepEqual(await readFile(posts[0].files[0].attachment), GIF);
}));

test("only Samuel adds; Samuel and officers list and remove", () => withSamuel(async ({ run, store, dir }) => {
  assert.match((await run({ line: "hi" }, member)).last, /Only Samuel can add/);
  assert.match((await run({ line: "hi" }, officer)).last, /Only Samuel can add/);
  assert.match((await run({ line: "hi" }, { memberId: null, officer: false })).last, /Only Samuel can add/);
  await run({ image });
  await run({ line: "two" });
  assert.match((await run({ list: true }, member)).last, /Only Samuel or an officer/);
  assert.match((await run({ remove: 1 }, member)).last, /Only Samuel or an officer/);
  assert.match((await run({ list: true }, officer)).last, /#1\*\* 🖼️ rage\.gif\n\*\*#2\*\* two/);
  assert.match((await run({ remove: 1 }, officer)).last, /Removed \*\*#1/);
  assert.deepEqual(await readdir(dir), ["samuel.json"]);
  assert.match((await run({ remove: 1 })).last, /no entry #1/);
  await run({ line: "three" });
  assert.deepEqual((await store.list()).map((e) => e.id), [2, 3]);
}));

test("quick adds are all kept, the list splits into private messages, and entries are capped", () => withSamuel(async ({ run, store }) => {
  await Promise.all(Array.from({ length: MAX_ENTRIES }, () => store.add({ text: "K".repeat(200) })));
  assert.equal(new Set((await store.list()).map((e) => e.id)).size, MAX_ENTRIES);
  const listed = await run({ list: true });
  const messages = [listed.last, ...listed.posts.map((p) => p.content)];
  assert.ok(messages.length > 1 && messages.every((m) => m.length <= 2000));
  assert.ok(listed.posts.every((p) => p.flags === 64));
  assert.match((await run({ line: "one more" })).last, /already has 100/);
}));
