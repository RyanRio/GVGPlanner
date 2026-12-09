// /gvg purpose and /gvg set_purpose: an officer gives players a "purpose" (an image and/or a line
// of text) that the bot posts when a player asks for theirs. Kept on the bot host under
// bot/state/purposes (gitignored): purposes.json maps roster member ids to the saved image, so the
// image never depends on a Discord attachment link that expires.
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadAttachment } from "./screenshot.mjs";

export const DEFAULT_PURPOSE_DIR = fileURLToPath(new URL("../state/purposes", import.meta.url));
const INDEX = "purposes.json";

const squash = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Members named in "pab, sunyshore, @Rei" (names, roster ids or Discord mentions), or every
 * active member for "all". Unknown or ambiguous names are an error that lists them.
 */
export function resolveMembers(context, text) {
  const active = (context.members ?? []).filter((m) => m.active !== false);
  const tokens = String(text ?? "").split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean);
  if (!tokens.length) throw new Error("Name at least one player, separated by commas, or `all`.");
  if (tokens.some((t) => t.toLowerCase() === "all" || t.toLowerCase() === "everyone")) return active.map((m) => m.id);
  const userLink = new Map((context.links ?? []).map((l) => [l.userId, l.memberId]));
  const ids = new Set();
  const problems = [];
  for (const token of tokens) {
    const mention = token.match(/^<@!?(\d{17,20})>$/);
    if (mention) {
      const id = userLink.get(mention[1]);
      if (id) ids.add(id);
      else problems.push(`${token} (not linked)`);
      continue;
    }
    const want = squash(token);
    const exact = active.filter((m) => squash(m.id) === want || squash(m.name) === want);
    const hits = exact.length ? exact : active.filter((m) => squash(m.name).startsWith(want) || squash(m.id).startsWith(want));
    if (hits.length === 1) ids.add(hits[0].id);
    else problems.push(hits.length ? `"${token}" (could be ${hits.map((m) => m.name).join(", ")})` : `"${token}"`);
  }
  if (problems.length) throw new Error(`Couldn't match ${problems.join("; ")}. Use roster names separated by commas, or \`all\`.`);
  return [...ids];
}

/** Autocomplete for members: completes the last name in a comma-separated list. */
export function memberListChoices(context, typed) {
  const parts = String(typed ?? "").split(",");
  const last = squash(parts.pop());
  const before = parts.map((p) => p.trim()).filter(Boolean);
  const chosen = new Set(before.map(squash));
  const prefix = before.length ? `${before.join(", ")}, ` : "";
  const members = (context.members ?? []).filter((m) => m.active !== false && !chosen.has(squash(m.name)) && !chosen.has(squash(m.id)));
  const matches = members.filter((m) => !last || squash(m.name).includes(last) || squash(m.id).includes(last));
  const choices = before.length || last ? [] : [{ name: "all (every active member)", value: "all" }];
  for (const m of matches) {
    const value = `${prefix}${m.name}`;
    if (value.length <= 100) choices.push({ name: value, value });
  }
  return choices;
}

export function createPurposeStore(config = {}, fetchImpl = fetch) {
  const dir = config.purposeDir || DEFAULT_PURPOSE_DIR;
  const indexFile = path.join(dir, INDEX);

  async function load() {
    try {
      const data = JSON.parse(await readFile(indexFile, "utf8"));
      return data && typeof data.members === "object" ? data : { members: {} };
    } catch (error) {
      if (error.code === "ENOENT") return { members: {} };
      throw new Error("The saved purposes file can't be read.");
    }
  }

  async function save(data) {
    await mkdir(dir, { recursive: true });
    const tmp = `${indexFile}.${randomUUID()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await rename(tmp, indexFile);
    // Drop images no member points at any more.
    const used = new Set(Object.values(data.members).map((p) => p.image).filter(Boolean));
    for (const name of await readdir(dir))
      if (name !== INDEX && !name.endsWith(".tmp") && !used.has(name)) await unlink(path.join(dir, name)).catch(() => {});
  }

  return {
    /** Set (or with clear, remove) the purpose of these members. Returns how many changed. */
    async set(memberIds, { imageUrl = null, text = "", clear = false, setBy = null } = {}) {
      const data = await load();
      if (clear) {
        for (const id of memberIds) delete data.members[id];
        await save(data);
        return memberIds.length;
      }
      let image = null;
      if (imageUrl) {
        const file = await downloadAttachment(imageUrl, fetchImpl);
        image = `${randomUUID()}.${file.ext}`;
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, image), file.bytes);
      }
      const setAt = new Date().toISOString();
      for (const id of memberIds) data.members[id] = { image, text: String(text ?? "").trim(), setBy, setAt };
      await save(data);
      return memberIds.length;
    },
    /** { text, image: absolute path | null, imageName } or null when none is set. */
    async get(memberId) {
      const entry = (await load()).members[memberId];
      if (!entry) return null;
      return { text: entry.text ?? "", image: entry.image ? path.join(dir, entry.image) : null, imageName: entry.image ?? null, setAt: entry.setAt ?? null };
    },
    async list() {
      return (await load()).members;
    },
  };
}
