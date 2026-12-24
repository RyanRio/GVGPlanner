// /rotation: a menu of the gym's saved rotations. Picking one shows it as text, only to whoever picked it, and a button posts it in the
// channel. The text is the site's own ("Copy as text", src/lib/rotation-text.ts), written in a worker thread (rotation-worker.mjs).
import { fileURLToPath } from "node:url";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown, SlashCommandBuilder, StringSelectMenuBuilder } from "discord.js";
import { rotationVersions, runLabel, runOrder, sharedOf } from "../../shared/rotation-versions.mjs";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { tidy } from "./card-kit.mjs";
import { pairLabel } from "./pairs.mjs";
import { createQueue, runWorker } from "./run-worker.mjs";

export const ROTATION_COMMAND = "rotation";
export const ROTATION_PREFIX = "gvgr1:";
const PAGE = 25;
const LIMIT = 1900;
const KEEP_MS = 5 * 60_000;

export const rotationCommand = new SlashCommandBuilder()
  .setName(ROTATION_COMMAND)
  .setDescription("Pick one of the gym's saved rotations to read it as text or post it here")
  .setDMPermission(false);

/** "Red (1996) & Pikachu" → "Red (1996)". */
const trainer = (catalog, id) => tidy(pairLabel(catalog, id).split(" & ")[0]);
const shortTrainer = (name) => name.replace(/\s*\(.*\)/, "");
const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * The saved rotations as the menu lists them: a chain such as a conga is one, with its first run and its next runs. Those for every Gym
 * Battle come first, then each leader's own. `ids` are all versions of all runs, so a menu from before an edit still finds it.
 */
export function rotationEntries(saved, leaders = []) {
  const entries = new Map();
  for (const [line, versions] of rotationVersions(saved)) {
    const shared = sharedOf(versions), newest = versions[0], leader = leaders.find((l) => l.slot === newest.leaderSlot);
    const id = shared ? `shared:${shared.chain}` : line;
    const entry = entries.get(id) ?? {
      name: shared?.chain ?? (newest.name || "Untitled"), slot: shared ? 0 : newest.leaderSlot ?? 0, runs: [], ids: new Set(),
      target: !shared ? leader?.name ?? `Leader ${newest.leaderSlot}` : shared.leaderType === "any" ? "Any leader" : `${shared.leaderType}-weak leaders`,
    };
    versions.forEach((v) => entry.ids.add(v.id));
    entry.runs = [...entry.runs, { ...newest, shared, weakness: !shared ? leader?.weakness : shared.leaderType === "any" ? shared.attackType : shared.leaderType }].sort((a, b) => runOrder(a.shared) - runOrder(b.shared));
    entries.set(id, entry);
  }
  return [...entries.values()].sort((a, b) => a.slot - b.slot || a.name.localeCompare(b.name));
}

const pairsOf = (run, catalog) => run.pairIds.map((id) => shortTrainer(trainer(catalog, id))).join(", ");

/** The menu, 25 rotations a page, and the button that posts the one shown. */
export function rotationMenu(entries, catalog, { page = 0, shown = null } = {}) {
  const pages = Math.max(1, Math.ceil(entries.length / PAGE));
  const at = Math.min(Math.max(0, page), pages - 1);
  const rows = [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${ROTATION_PREFIX}pick:${at}`).setPlaceholder("Pick a rotation")
    .addOptions(entries.slice(at * PAGE, (at + 1) * PAGE).map((e) => ({
      label: e.name.slice(0, 100), description: `${e.target} · ${count(e.runs[0].tickets, "ticket")} · ${pairsOf(e.runs[0], catalog)}`.slice(0, 100), value: e.runs[0].id, default: e === shown,
    }))))];
  const buttons = [];
  if (shown) buttons.push(new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}post:${at}:${shown.runs[0].id}`).setLabel("Post in this channel").setStyle(ButtonStyle.Primary));
  if (pages > 1) buttons.push(
    new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}page:${at - 1}`).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(at === 0),
    new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}page:${at + 1}`).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(at >= pages - 1));
  if (buttons.length) rows.push(new ActionRowBuilder().addComponents(...buttons));
  return rows;
}

/** The rotation as messages Discord takes, split between lines where it is too long for one. */
export function rotationMessages(entry, texts, catalog) {
  const parts = entry.runs.flatMap((run, i) => [
    ...(entry.runs.length > 1 ? [`__${runLabel(run.shared)}__ · ${escapeMarkdown(pairsOf(run, catalog))}`] : []), ...escapeMarkdown(texts[i]).split("\n"), ""]);
  const lines = [`**${escapeMarkdown(entry.name)}** · ${entry.target} · ${count(entry.runs[0].tickets, "ticket")}${entry.runs.length > 1 ? " per run" : ` · ${escapeMarkdown(pairsOf(entry.runs[0], catalog))}`}`, ...parts];
  const messages = [""];
  for (const line of lines) {
    if (messages.at(-1).length + line.length + 1 > LIMIT) messages.push("");
    messages[messages.length - 1] += `${line}\n`;
  }
  return messages.map((m) => m.trim()).filter(Boolean);
}

/** Plays the runs in a worker thread and writes them as text. */
export async function writeRotations(request, { root = findBattlePlannerRoot(fileURLToPath(new URL("../../", import.meta.url))), timeoutMs = 60_000 } = {}) {
  if (!root) throw new Error("No BattlePlanner checkout on the bot host (git submodule update --init vendor/battleplanner).");
  return (await runWorker("./rotation-worker.mjs", { ...request, root }, { timeoutMs, late: "Writing the rotation took too long.", stopped: "Writing the rotation stopped unexpectedly." })).texts;
}

export function createRotationFlow(backend, { write = writeRotations, now = Date.now } = {}) {
  const queued = createQueue();
  /** Newest version ids → { at, texts }: posting right after reading doesn't play it again. */
  const written = new Map();

  async function load(context) {
    const [saved, catalog] = await Promise.all([backend.rotations(context.challenge?.id ?? null), backend.pairCatalog()]);
    return { catalog, entries: rotationEntries(saved, context.challenge?.leaders ?? []) };
  }
  async function messagesOf(entry, catalog) {
    const key = entry.runs.map((r) => r.id).join();
    for (const [k, { at }] of written) if (now() - at > KEEP_MS) written.delete(k);
    if (!written.has(key)) {
      const pairIds = [...new Set(entry.runs.flatMap((r) => r.pairIds))];
      const builds = await backend.buildsFor(null, pairIds);
      const runs = entry.runs.map(({ pairIds: ids, tickets, shared, recipe, weakness }) => ({ pairIds: ids, tickets, shared, recipe, weakness: weakness || "Normal" }));
      const texts = await queued(() => write({ runs, builds, names: Object.fromEntries(pairIds.map((id) => [id, trainer(catalog, id)])) }));
      written.set(key, { at: now(), texts });
    }
    return rotationMessages(entry, written.get(key).texts, catalog);
  }
  const menu = (entries, catalog, options) => (entries.length
    ? { content: "Pick a rotation. Only you see it until you post it.", components: rotationMenu(entries, catalog, options), allowedMentions: { parse: [] } }
    : { content: "The gym has no saved rotations yet. Save one on the site, under Builds & Damage.", components: [], allowedMentions: { parse: [] } });

  return {
    async command(interaction, context) {
      const { entries, catalog } = await load(context);
      await interaction.editReply(menu(entries, catalog));
    },
    async component(interaction, { context }) {
      const [action, page, id] = interaction.customId.slice(ROTATION_PREFIX.length).split(":");
      await interaction.deferUpdate();
      const { entries, catalog } = await load(await context());
      if (action === "page") {
        await interaction.editReply(menu(entries, catalog, { page: Number(page) }));
        return;
      }
      const wanted = action === "pick" ? interaction.values?.[0] : id;
      const entry = entries.find((e) => e.ids.has(wanted));
      if (!entry) throw new Error("This rotation was deleted. Run /rotation again.");
      const messages = await messagesOf(entry, catalog);
      if (action === "post") {
        for (const content of messages) await interaction.followUp({ content, flags: 0, allowedMentions: { parse: [] } });
        return;
      }
      const more = messages.length > 1 ? `\n…and ${count(messages.length - 1, "more message")} when posted.` : "";
      await interaction.editReply({ content: messages[0] + more, components: rotationMenu(entries, catalog, { page: Number(page), shown: entry }), allowedMentions: { parse: [] } });
    },
  };
}
