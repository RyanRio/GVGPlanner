// /samuel: posts a random line and/or image that Samuel added himself. Entries are kept on the bot
// host under bot/state/samuel (gitignored), like purposes: samuel.json plus a copy of each image, so
// nothing depends on a Discord attachment link that expires.
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MessageFlags } from "discord.js";
import { postPublicly } from "./fun.mjs";
import { downloadAttachment } from "./screenshot.mjs";

/** Samuel's roster id. Whoever is linked to it (/gvg link) is the one who can add entries. */
export const SAMUEL_MEMBER_ID = "samuelhm";
export const MAX_ENTRIES = 100;
export const DEFAULT_SAMUEL_DIR = fileURLToPath(new URL("../state/samuel", import.meta.url));
const INDEX = "samuel.json";

export function createSamuelStore({ dir = DEFAULT_SAMUEL_DIR, fetchImpl = fetch } = {}) {
  const indexFile = path.join(dir, INDEX);
  async function load() {
    try {
      const data = JSON.parse(await readFile(indexFile, "utf8"));
      if (Array.isArray(data?.entries) && Number.isInteger(data.nextId)) return data;
    } catch (error) {
      if (error.code === "ENOENT") return { nextId: 1, entries: [] };
    }
    throw new Error("Samuel's saved lines can't be read.");
  }
  async function save(data) {
    await mkdir(dir, { recursive: true });
    const tmp = `${indexFile}.${randomUUID()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await rename(tmp, indexFile);
  }
  // One change at a time, so two quick adds can't overwrite each other.
  let last = Promise.resolve();
  const exclusive = (fn) => {
    const result = last.then(fn);
    last = result.catch(() => {});
    return result;
  };
  return {
    list: async () => (await load()).entries,
    /** Full path of an entry's image, or null. */
    imagePath: (entry) => (entry.image ? path.join(dir, entry.image) : null),
    /** Entry numbers are never reused, so a number from an older list can't remove the wrong one. */
    add: ({ text = "", imageUrl = null, imageName = null }) =>
      exclusive(async () => {
        const data = await load();
        if (data.entries.length >= MAX_ENTRIES) throw new Error(`Samuel already has ${MAX_ENTRIES} entries. Remove one first.`);
        const entry = { id: data.nextId, text, image: null, imageName: null };
        if (imageUrl) {
          const file = await downloadAttachment(imageUrl, fetchImpl, { gif: true });
          entry.image = `${randomUUID()}.${file.ext}`;
          entry.imageName = imageName;
          await mkdir(dir, { recursive: true });
          await writeFile(path.join(dir, entry.image), file.bytes);
        }
        data.nextId++;
        data.entries.push(entry);
        await save(data);
        return entry;
      }),
    remove: (id) =>
      exclusive(async () => {
        const data = await load();
        const entry = data.entries.find((e) => e.id === id);
        if (!entry) throw new Error(`There is no entry #${id}. Use /samuel list:True to see the numbers.`);
        data.entries = data.entries.filter((e) => e !== entry);
        await save(data);
        if (entry.image) await unlink(path.join(dir, entry.image)).catch(() => {});
        return entry;
      }),
  };
}

const describe = (e) => {
  const text = e.text.replace(/\s+/g, " ");
  return `**#${e.id}** ${[text.length > 80 ? `${text.slice(0, 79)}…` : text, e.image ? `🖼️ ${e.imageName ?? "image"}` : ""].filter(Boolean).join(" · ")}`;
};

/** Entry lines split into messages that fit Discord's 2000-character limit. */
function listMessages(entries) {
  const messages = [`**Samuel's entries (${entries.length})**. Remove one with \`/samuel remove:<number>\`.`];
  for (const line of entries.map(describe)) {
    if (messages.at(-1).length + line.length + 1 > 1900) messages.push(line);
    else messages[messages.length - 1] += `\n${line}`;
  }
  return messages;
}

/** /samuel [line] [image] [remove] [list]. The caller has deferred privately and checked the integration. */
export async function samuelReply(interaction, context, store, random = Math.random) {
  const line = interaction.options.getString("line")?.trim() ?? "";
  const image = interaction.options.getAttachment("image");
  const remove = interaction.options.getInteger("remove");
  const list = interaction.options.getBoolean("list");
  const reply = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
  const isSamuel = context.actor?.memberId === SAMUEL_MEMBER_ID;
  const mayRemove = isSamuel || Boolean(context.actor?.officer);

  if (line || image) {
    if (!isSamuel) throw new Error("Only Samuel can add to this. Use /samuel on its own to hear from him.");
    if (remove !== null || list) throw new Error("Add, remove or list: one at a time.");
    const entry = await store.add({ text: line, imageUrl: image?.url ?? null, imageName: image?.name ?? null });
    return reply(`Added ${describe(entry)}`);
  }
  if (remove !== null) {
    if (!mayRemove) throw new Error("Only Samuel or an officer can remove these.");
    return reply(`Removed ${describe(await store.remove(remove))}`);
  }
  const entries = await store.list();
  if (list) {
    if (!mayRemove) throw new Error("Only Samuel or an officer can see the list.");
    if (!entries.length) return reply("Nothing added yet. Samuel can add with `/samuel line:` and/or `image:`.");
    const [first, ...rest] = listMessages(entries);
    await reply(first);
    for (const content of rest) await interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  if (!entries.length)
    return reply(isSamuel ? "You haven't added anything yet. Use `/samuel line:` and/or `image:`." : "Samuel hasn't added anything yet. Go bother him.");
  const entry = entries[Math.floor(random() * entries.length)];
  const file = store.imagePath(entry);
  await postPublicly(interaction, `🗣️ **SAMUEL:**${entry.text ? ` ${entry.text}` : ""}`, "Samuel has been unleashed.", file ? [{ attachment: file, name: `samuel${path.extname(file)}` }] : []);
}
