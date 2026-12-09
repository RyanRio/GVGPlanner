import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPurposeStore, memberListChoices, resolveMembers } from "../src/purpose.mjs";
import { createHandler } from "../src/handler.mjs";

const context = {
  members: [
    { id: "pab", name: "pab", active: true },
    { id: "sunyshore", name: "sunyshore", active: true },
    { id: "sid", name: "Sid", active: true },
    { id: "samuelhm", name: "samuelhm", active: true },
    { id: "gone", name: "Gone", active: false },
  ],
  links: [{ userId: "444444444444444444", memberId: "sid" }],
};

test("resolveMembers: names, ids, mentions, all; unknown and ambiguous names are errors", () => {
  assert.deepEqual(resolveMembers(context, "pab, Sunyshore"), ["pab", "sunyshore"]);
  assert.deepEqual(resolveMembers(context, "<@444444444444444444>; suny"), ["sid", "sunyshore"]);
  assert.deepEqual(resolveMembers(context, "all"), ["pab", "sunyshore", "sid", "samuelhm"], "inactive members are left out");
  assert.throws(() => resolveMembers(context, "pab, nobody"), /Couldn't match "nobody"/);
  assert.throws(() => resolveMembers(context, "s"), /could be sunyshore, Sid, samuelhm/);
  assert.throws(() => resolveMembers(context, " , "), /at least one player/);
});

test("memberListChoices completes the last name in the list", () => {
  assert.equal(memberListChoices(context, "")[0].value, "all");
  assert.deepEqual(memberListChoices(context, "pab, sun").map((c) => c.value), ["pab, sunyshore"]);
  assert.ok(!memberListChoices(context, "pab, ").some((c) => c.value === "pab, pab"), "already chosen names aren't offered again");
});

test("store: keeps its own copy of the image, shares it between members, clears and cleans up", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "purpose-"));
  try {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const fetchImpl = async () => new Response(png, { headers: { "content-type": "image/png" } });
    const store = createPurposeStore({ purposeDir: dir }, fetchImpl);
    assert.equal(await store.get("pab"), null);
    await store.set(["pab", "sid"], { imageUrl: "https://cdn.discordapp.com/attachments/1/2/p.png", text: "Pass the butter" });
    const pab = await store.get("pab");
    assert.equal(pab.text, "Pass the butter");
    assert.deepEqual(await readFile(pab.image), png);
    assert.equal((await store.get("sid")).image, pab.image);
    // A new purpose for both drops the old image file.
    await store.set(["pab", "sid"], { text: "Text only" });
    assert.equal((await store.get("pab")).image, null);
    assert.deepEqual(await readdir(dir), ["purposes.json"]);
    await store.set(["pab"], { clear: true });
    assert.equal(await store.get("pab"), null);
    assert.equal((await store.get("sid")).text, "Text only");
    await assert.rejects(store.set(["pab"], { imageUrl: "https://example.com/x.png" }), /Only Discord attachments/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const config = { guildId: "111111111111111111", channelIds: ["222222222222222222"] };
function interaction(sub, options = []) {
  return {
    commandName: "gvg", id: "555555555555555555", guildId: config.guildId, channelId: config.channelIds[0],
    user: { id: "444444444444444444" }, member: { roles: [] }, memberPermissions: { bitfield: 0n },
    options: { data: [{ options }], getSubcommand: () => sub },
    isChatInputCommand: () => true, isAutocomplete: () => false,
    responses: [],
    async deferReply(p) { this.responses.push({ defer: p }); },
    async editReply(p) { this.responses.push(p); },
    async reply(p) { this.responses.push(p); },
    async followUp(p) { this.responses.push({ followUp: p }); },
  };
}

test("/gvg purpose posts your image and text publicly; none set is a private note", async () => {
  const saved = new Map([["sid", { text: "Hold the line", image: "/x/abc.png", imageName: "abc.png" }]]);
  const backend = { context: async () => ({ ...context, actor: { memberId: "sid", officer: false } }), purposes: { get: async (id) => saved.get(id) ?? null } };
  const i = interaction("purpose");
  await createHandler(config, backend)(i);
  const post = i.responses.find((r) => r.followUp).followUp;
  assert.equal(post.content, "**Sid**, your purpose:\nHold the line");
  assert.deepEqual(post.files, [{ attachment: "/x/abc.png", name: "purpose.png" }]);
  assert.equal(post.flags, 0);
  saved.clear();
  const none = interaction("purpose");
  await createHandler(config, backend)(none);
  assert.ok(!none.responses.some((r) => r.followUp));
  assert.match(none.responses.at(-1).content, /don't have a purpose yet/);
});

test("/gvg set_purpose is officer-only and sets one, several or all", async () => {
  const calls = [];
  const backend = (officer) => ({
    context: async () => ({ ...context, actor: { memberId: "sid", officer } }),
    purposes: { set: async (ids, opts) => { calls.push({ ids, opts }); return ids.length; } },
  });
  const image = { name: "image", attachment: { url: "https://cdn.discordapp.com/a/b/c.png", contentType: "image/png", size: 10 } };
  const denied = interaction("set_purpose", [{ name: "members", value: "pab" }, image]);
  await createHandler(config, backend(false))(denied);
  assert.match(denied.responses.at(-1).content, /Only gym officers/);
  assert.equal(calls.length, 0);

  const some = interaction("set_purpose", [{ name: "members", value: "pab, sunyshore" }, image, { name: "text", value: "Carry" }]);
  await createHandler(config, backend(true))(some);
  assert.deepEqual(calls[0].ids, ["pab", "sunyshore"]);
  assert.equal(calls[0].opts.imageUrl, "https://cdn.discordapp.com/a/b/c.png");
  assert.equal(calls[0].opts.text, "Carry");
  assert.match(some.responses.at(-1).content, /Set the purpose of pab, sunyshore \(with image\)/);

  const all = interaction("set_purpose", [{ name: "members", value: "all" }, { name: "clear", value: true }]);
  await createHandler(config, backend(true))(all);
  assert.equal(calls[1].ids.length, 4);
  assert.equal(calls[1].opts.clear, true);
  assert.match(all.responses.at(-1).content, /Cleared the purpose of pab, sunyshore, Sid, samuelhm/);

  const empty = interaction("set_purpose", [{ name: "members", value: "pab" }]);
  await createHandler(config, backend(true))(empty);
  assert.match(empty.responses.at(-1).content, /Attach an image, add text, or set clear:true/);
});
