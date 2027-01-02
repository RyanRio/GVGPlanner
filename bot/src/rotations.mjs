// /rotation: a menu of the gym's folders of saved rotations, then of the rotations in the one picked. Picking one shows it as text, only to whoever picked it, and a button posts it in the
// channel. With a link, or with the button under a rotation, it also draws the timeline and the sync grids (rotation-share.mjs). "Takes too long" records how long a move or the whole rotation really takes, for a time model later. The text is the site's own ("Copy as text", src/lib/rotation-text.ts), written in a worker thread (rotation-worker.mjs).
import { nameWithGuest } from "../../shared/guest-tag.mjs";
import { fileURLToPath } from "node:url";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown, MessageFlags, ModalBuilder, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { leavesText } from "../../shared/attempt-play-text.mjs";
import { memberFolders, OTHER_TYPES, partLines, rotationFolders, rotationTypes } from "../../shared/rotation-folders.mjs";
import { lineOf, rotationId, rotationVersions, runLabel, runOrder, sharedOf } from "../../shared/rotation-versions.mjs";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { tidy } from "./card-kit.mjs";
import { pairLabel } from "./pairs.mjs";
import { createRotationShare, readRotationLink, splitLines } from "./rotation-share.mjs";
import { pingInThread, postInThread } from "./rotation-thread.mjs";
import { createQueue, runWorker } from "./run-worker.mjs";

export const ROTATION_COMMAND = "rotation";
export const ROTATION_PREFIX = "gvgr1:";
const PAGE = 25;
const MORE = "more:";
const KEEP_MS = 5 * 60_000;

export const rotationCommand = new SlashCommandBuilder()
  .setName(ROTATION_COMMAND)
  .setDescription("Pick one of the gym's saved rotations to read it as text or post it here")
  .setDMPermission(false)
  .addStringOption((o) => o.setName("link").setDescription("A rotation's link or id from the site: its timeline and sync grids as pictures").setMaxLength(500))
  .addBooleanOption((o) => o.setName("post").setDescription("With a link: post it in a thread right away (default: only you see it first)"))
  .addUserOption((o) => o.setName("ping").setDescription("With a link: post it in a thread and ping this person there (you can pick more afterwards)"));

/** The folders that have something to pick, each with its rotations in the order of `entries`. Attacks that are only a part of one of `chains` are listed there. */
export function filledFolders(entries, saved, own, catalog, leaders = [], chains = [], members = [], me = null) {
  const typeOf = new Map(catalog.map((p) => [p.id, p.type])), weaknessOf = new Map(leaders.map((l) => [l.slot, l.weakness]));
  const types = rotationTypes(saved, { typeOf: (id) => typeOf.get(id), weaknessOf: (slot) => weaknessOf.get(slot) });
  for (const line of partLines(chains)) types.delete(line);
  for (const c of chains) types.set(chainId(c), weaknessOf.get(c.slot) || OTHER_TYPES);
  return rotationFolders(types, own, members, me).filter((f) => f.rotations.length).map((f) => ({ ...f, entries: entries.filter((e) => f.rotations.includes(e.id)) }));
}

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
    const id = rotationId(line, shared);
    const entry = entries.get(id) ?? {
      id, name: nameWithGuest({ name: shared?.chain ?? (newest.name || "Untitled"), guestName: versions.find((v) => v.guestName)?.guestName }), slot: shared ? 0 : newest.leaderSlot ?? 0, runs: [], ids: new Set(),
      target: !shared ? leader?.name ?? `Leader ${newest.leaderSlot}` : shared.leaderType === "any" ? "Any leader" : `${shared.leaderType}-weak leaders`,
    };
    versions.forEach((v) => entry.ids.add(v.id));
    const weakness = !shared ? leader?.weakness : shared.leaderType === "any" ? shared.attackType : shared.leaderType;
    entry.runs = [...entry.runs, { ...newest, shared, weakness }].sort((a, b) => runOrder(a.shared) - runOrder(b.shared));
    // Attacks in a row, saved as one rotation (src/lib/attack-chain.ts): each goes on from the one before.
    const next = shared ? [] : newest.recipe?.next ?? [];
    if (next.length) entry.runs[0].attack = 0;
    next.forEach((a, i) => entry.runs.push({ ...newest, shared, weakness, pairIds: a.builds.map((b) => b.pairId), tickets: a.tickets, attack: i + 1 }));
    entries.set(id, entry);
  }
  return [...entries.values()].sort((a, b) => a.slot - b.slot || a.name.localeCompare(b.name));
}

const chainId = (chain) => `chain:${chain.id}`;
/**
 * The runs that a planned attack (src/lib/attempt-play.ts) is played with, the last one being the attack itself; "<line>#2" is the second
 * attack of a rotation saved with several, and goes on from the one before it. null: its rotation was deleted.
 */
function runsOf(play, entries, weakness) {
  const find = (line, attack) => { const entry = entries.find((e) => e.runs.some((r) => lineOf(r) === line)); return entry && { entry, runs: entry.runs.filter((r) => lineOf(r) === line).slice(0, attack) }; };
  const [, line, attack] = play.rotation?.match(/^(.*)#(\d+)$/) ?? [], found = play.rotation ? find(play.rotation, 1) ?? (line ? find(line, Number(attack)) : null) : null;
  if (!play.own) return found ? { entry: found.entry, runs: found.runs } : null;
  return { entry: found?.entry ?? null, runs: [{ pairIds: play.own.builds.map((b) => b.pairId), tickets: play.own.tickets, shared: found?.runs.at(-1).shared ?? null, recipe: play.own, weakness }] };
}
/** Rotations with several attacks that point to other rotations, as entries. `write` = what is played for each attack's text. */
export function chainEntries(chains, entries, leaders = []) {
  return chains.map((c) => {
    const leader = leaders.find((l) => l.slot === c.slot);
    return { id: chainId(c), name: nameWithGuest(c), slot: c.slot, target: `${leader?.name ?? `Leader ${c.slot}`} C${c.circuit}`, ids: new Set([c.id]), updatedAt: c.updatedAt, runs: c.attempts.map(({ play, tickets, team }, attack) => {
      const played = play && !play.ends ? runsOf(play, entries, leader?.weakness)?.runs ?? null : null, moves = played?.at(-1).recipe?.steps?.length || played?.at(-1).attack;
      return { id: c.id, attack, tickets, pairIds: played?.at(-1).pairIds ?? team ?? [], write: moves ? played : [],
        note: moves ? "" : play?.ends ? `Leaves ${leavesText(play.ends, leader?.weakness ?? "") || "nothing"}` : !play ? "Only the team is planned" : played ? "Its moves aren't filled in yet" : "Its rotation was deleted" };
    }) };
  });
}

const isChain = (entry) => entry.runs.some((r) => r.attack > 0);
const labelOf = (run) => (run.attack === undefined ? runLabel(run.shared) : `Attack ${run.attack + 1}`);
/** "2 tickets", or "1-2 tickets" for a chain. */
const ticketsOf = (entry) => (isChain(entry) ? `${entry.runs.map((r) => r.tickets).join("-")} tickets` : count(entry.runs[0].tickets, "ticket"));
const pairsOf = (run, catalog) => run.pairIds.map((id) => shortTrainer(trainer(catalog, id))).join(", ");

/** The folders as options, with those past Discord's 25 behind a last one that shows the next ones. */
function folderRow(folders, open, page) {
  const paged = folders.length > PAGE, size = paged ? PAGE - 1 : PAGE;
  const pages = Math.ceil(folders.length / size);
  const at = page ?? (open ? Math.floor(folders.indexOf(open) / size) : 0);
  const options = folders.slice(at * size, (at + 1) * size).map((f) => ({
    label: f.name, description: `${f.circuits ? `${f.circuits} · ` : ""}${count(f.entries.length, "rotation")}`, value: f.key, default: f === open }));
  if (paged) options.push({ label: "More folders", description: `Page ${at + 1} of ${pages}`, value: `${MORE}${(at + 1) % pages}` });
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${ROTATION_PREFIX}folder`).setPlaceholder("Pick a folder").addOptions(options));
}

/** Under a rotation, posted ones too. It names the version shown, so a report is about what the player read. */
const slowButton = (entry) => new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}slow:0:${entry.runs[0].id}`).setLabel("Takes too long").setStyle(ButtonStyle.Secondary);

const slowButtons = (entry) => (entry.runs[0].write ? [] : [slowButton(entry)]);

/** What a report can be about: the whole rotation, or one of its moves, each once. Values are `<version>:<step>`. */
export function slowMenu(runs) {
  const options = [{ label: "The whole rotation", description: "Or you don't know which move", value: `${runs[0].id}:` }];
  for (const run of runs) {
    // A report names a step of the first attack.
    if (run.attack > 0) continue;
    const moves = new Map();
    (run.recipe?.steps ?? []).forEach((s, step) => {
      if (s.kind !== "action") return;
      const key = `${s.actorId}:${s.actionId}`;
      moves.set(key, { label: s.label, step: moves.get(key)?.step ?? step, times: (moves.get(key)?.times ?? 0) + 1 });
    });
    for (const { label, step, times } of moves.values())
      options.push({ label: label.slice(0, 100), description: [labelOf(run), times > 1 ? `used ${times} times` : "used once"].filter(Boolean).join(" · "), value: `${run.id}:${step}` });
  }
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${ROTATION_PREFIX}slowpick`).setPlaceholder("What takes too long?").addOptions(options.slice(0, PAGE)));
}
function slowModal(value, label) {
  const whole = value.endsWith(":");
  const seconds = new TextInputBuilder().setCustomId("seconds").setLabel(whole ? "About how many seconds too long is it?" : "About how many seconds does it take?").setPlaceholder("15").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(8);
  const note = new TextInputBuilder().setCustomId("note").setLabel("Anything else?").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500);
  return new ModalBuilder().setCustomId(`${ROTATION_PREFIX}slowsave:${value}`).setTitle((whole ? "Rotation takes too long" : label).slice(0, 45))
    .addComponents(new ActionRowBuilder().addComponents(seconds), new ActionRowBuilder().addComponents(note));
}
/** "15", "15s", "15 seconds" → 15; null for nothing. */
export function readSeconds(text) {
  if (!text.trim()) return null;
  const seconds = Math.round(Number(text.trim().match(/^(\d+(?:[.,]\d+)?)\s*(?:s|secs?|seconds?)?$/i)?.[1].replace(",", ".")));
  if (!(seconds >= 1 && seconds <= 600)) throw new Error("Nothing was recorded: give the seconds as a number from 1 to 600, or leave them out. Press Takes too long to try again.");
  return seconds;
}

/** The menus: the folders, and once one is open its rotations, 25 a page, and the button that posts the one shown. */
export function rotationMenu(folders, catalog, { folder = null, folderPage = null, page = 0, shown = null } = {}) {
  const rows = [folderRow(folders, folder, folderPage)];
  if (!folder) return rows;
  const { entries, key } = folder;
  const pages = Math.max(1, Math.ceil(entries.length / PAGE));
  const at = Math.min(Math.max(0, page), pages - 1);
  rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${ROTATION_PREFIX}pick:${at}:${key}`).setPlaceholder(`Pick a rotation in ${folder.name}`)
    .addOptions(entries.slice(at * PAGE, (at + 1) * PAGE).map((e) => ({
      label: e.name.slice(0, 100), description: `${e.target} · ${ticketsOf(e)} · ${pairsOf(e.runs[0], catalog)}`.slice(0, 100), value: e.runs[0].id, default: e === shown,
    })))));
  const buttons = [];
  // A time report is about one saved rotation.
  if (shown) buttons.push(new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}post:${at}:${shown.runs[0].id}`).setLabel("Post in this channel").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}see::${shown.runs[0].id}`).setLabel("Timeline & grids").setStyle(ButtonStyle.Secondary), ...slowButtons(shown));
  if (pages > 1) buttons.push(
    new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}page:${at - 1}:${key}`).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(at === 0),
    new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}page:${at + 1}:${key}`).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(at >= pages - 1));
  if (buttons.length) rows.push(new ActionRowBuilder().addComponents(...buttons));
  return rows;
}

/** The rotation as messages Discord takes, split between lines where it is too long for one. */
export function rotationMessages(entry, texts, catalog) {
  const parts = entry.runs.flatMap((run, i) => [
    ...(entry.runs.length > 1 ? [`__${labelOf(run)}__ · ${escapeMarkdown(pairsOf(run, catalog))}`] : []), ...escapeMarkdown(texts[i]).split("\n"), ""]);
  const lines = [`**${escapeMarkdown(entry.name)}** · ${entry.target} · ${ticketsOf(entry)}${isChain(entry) ? "" : entry.runs.length > 1 ? " per run" : ` · ${escapeMarkdown(pairsOf(entry.runs[0], catalog))}`}`, ...parts];
  return splitLines(lines);
}

/** Plays the runs in a worker thread and writes them as text. */
export async function writeRotations(request, { root = findBattlePlannerRoot(fileURLToPath(new URL("../../", import.meta.url))), timeoutMs = 60_000 } = {}) {
  if (!root) throw new Error("No BattlePlanner checkout on the bot host (git submodule update --init vendor/battleplanner).");
  return (await runWorker("./rotation-worker.mjs", { ...request, root }, { timeoutMs, late: "Writing the rotation took too long.", stopped: "Writing the rotation stopped unexpectedly." })).texts;
}

export function createRotationFlow(backend, { write = writeRotations, now = Date.now, battle = null, share = createRotationShare(backend, { battle }) } = {}) {
  const queued = createQueue();
  /** Newest version ids → { at, texts }: posting right after reading doesn't play it again. */
  const written = new Map();

  /** `actor`: who looks. What is private to the gym's players is left out for everyone else. */
  async function load(context, actor) {
    const id = context.challenge?.id ?? null;
    const [every, catalog, own, everyChain, hidden] = await Promise.all([backend.rotations(id), backend.pairCatalog(), backend.rotationFolders(), backend.attackChains?.(id) ?? [], backend.privateRotations(actor)]);
    const saved = every.filter((r) => !hidden.rotations.includes(r.id)), chains = everyChain.filter((c) => !hidden.chains.includes(c.id));
    const leaders = context.challenge?.leaders ?? [], single = rotationEntries(saved, leaders);
    const entries = [...single, ...chainEntries(chains, single, leaders)].sort((a, b) => a.slot - b.slot || a.name.localeCompare(b.name));
    // What each member plays in the plan, their own first. The context of whoever may not see a private plan has none of it.
    const cells = (context.workspace?.cells ?? []).map((c) => ({ leaderSlot: c.leader_slot, circuit: c.circuit, attempts: c.attempts ?? [] }));
    const members = memberFolders((context.members ?? []).filter((m) => m.active && !m.guest), cells, saved, chains), me = context.actor?.guest ? null : context.actor?.memberId ?? null;
    return { saved, catalog, entries, hidden: saved.length < every.length || chains.length < everyChain.length, folders: filledFolders(entries, saved, own, catalog, leaders, chains, members, me) };
  }
  async function textsOf(runs, catalog) {
    const pairIds = [...new Set(runs.flatMap((r) => r.pairIds))];
    const builds = await backend.buildsFor(null, pairIds);
    const asked = runs.map(({ pairIds: ids, tickets, shared, recipe, weakness, attack = 0 }) => ({ pairIds: ids, tickets, shared, recipe, weakness: weakness || "Normal", attack }));
    return queued(() => write({ runs: asked, builds, names: Object.fromEntries(pairIds.map((id) => [id, trainer(catalog, id)])) }));
  }
  async function messagesOf(entry, catalog) {
    const key = [entry.id, entry.updatedAt, ...entry.runs.flatMap((r) => r.write ?? r).map((r) => r.id)].join();
    for (const [k, { at }] of written) if (now() - at > KEEP_MS) written.delete(k);
    if (!written.has(key)) {
      const plays = entry.runs.map((r) => r.write ?? [r]), all = plays.some((p) => p.length) ? await textsOf(plays.flat(), catalog) : [];
      let done = 0;
      const texts = plays.map((p, i) => { done += p.length; return p.length ? all[done - 1] : entry.runs[i].note; });
      written.set(key, { at: now(), texts });
    }
    return rotationMessages(entry, written.get(key).texts, catalog);
  }
  /** With one folder there is nothing to choose, so it is open. */
  const menu = (folders, catalog, { folder = folders.length === 1 ? folders[0] : null, hidden = false, ...options } = {}) => (folders.length
    ? { content: `Pick a ${folder ? "rotation" : "folder"}. Only you see it until you post it.`, components: rotationMenu(folders, catalog, { folder, ...options }), allowedMentions: { parse: [] } }
    : { content: hidden ? "The gym's rotations for this Gym Battle are only for its members." : "The gym has no saved rotations yet. Save one on the site, under Builds & Damage.", components: [], allowedMentions: { parse: [] } });

  const PRIVATE = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
  const pingId = (place) => `${ROTATION_PREFIX}ping::${place}`;
  /** The timeline and grids, only for who asked, with a button that posts them. */
  async function showPictures(interaction, link, { messages }) {
    const post = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${ROTATION_PREFIX}share:${link.plan ?? ""}:${link.id}`).setLabel("Post in a thread").setStyle(ButtonStyle.Primary));
    for (const [i, m] of messages.entries()) await interaction.followUp({ ...m, components: i === messages.length - 1 ? [post] : [], ...PRIVATE });
  }

  return {
    /**
     * The moves of a planned attempt as messages: its rotation's, or its own. `play` is the plan's (src/lib/attempt-play.ts), where
     * "<line>#2" is the second attack of a rotation saved with several.
     */
    async moves(context, { actor, play, weakness, title }) {
      const { entries, catalog } = await load(context, actor);
      const found = runsOf(play, entries.filter((e) => !e.runs[0]?.write), weakness);
      if (!found) throw new Error("That rotation was deleted. Ask an officer what to play.");
      const { runs, entry } = found;
      if (!runs.at(-1).recipe?.steps?.length && !runs.at(-1).attack) throw new Error("Its moves aren't filled in yet. Ask an officer what to play.");
      // An attack in a row goes on from the ones before it, so those are played too.
      const text = (await textsOf(runs, catalog)).at(-1), run = runs.at(-1);
      const name = entry ? `${entry.name}${!play.own && labelOf(run) ? ` · ${labelOf(run).toLowerCase()}` : ""}${play.own ? " (changed for this battle)" : ""}` : "Moves made for this battle";
      const messages = splitLines([`**${escapeMarkdown(title)}** · ${escapeMarkdown(name)} · ${count(run.tickets, "ticket")}`, escapeMarkdown(pairsOf(run, catalog)), "", ...escapeMarkdown(text).split("\n")]);
      return { messages, components: entry && !play.own ? [new ActionRowBuilder().addComponents(slowButton(entry))] : [] };
    },
    async command(interaction, context, actor, { link: given, post = false, ping = null } = {}) {
      if (given) {
        const link = readRotationLink(given);
        // The first answer has to be finished before others can follow it.
        await interaction.editReply({ content: "Drawing the timeline and grids…", allowedMentions: { parse: [] } });
        const rotation = await share.drawn(link, context, actor);
        if (post || ping) { await interaction.editReply(await postInThread(interaction, rotation, { users: ping ? [ping] : [], pingId })); return; }
        await showPictures(interaction, link, rotation);
        await interaction.editReply({ content: "Only you see this until you post it.", allowedMentions: { parse: [] } });
        return;
      }
      const { folders, catalog, hidden } = await load(context, actor);
      await interaction.editReply(menu(folders, catalog, { hidden }));
    },
    async component(interaction, { actor, context }) {
      const [action, page, id] = interaction.customId.slice(ROTATION_PREFIX.length).split(":");
      // Discord only takes a form as the first answer, so nothing is loaded before it.
      if (action === "slowpick") {
        const [value] = interaction.values;
        await interaction.showModal(slowModal(value, interaction.component?.options?.find((o) => o.value === value)?.label ?? "Takes too long"));
        return;
      }
      if (action === "slowsave") {
        await interaction.deferUpdate();
        const seconds = readSeconds(interaction.fields.getTextInputValue("seconds"));
        const move = await backend.reportRotationTime(actor, { simulationId: page, step: id === "" ? null : Number(id), seconds, note: interaction.fields.getTextInputValue("note"),
          actorName: interaction.member?.displayName ?? interaction.user.username });
        const what = move ? `${escapeMarkdown(move)} takes ${seconds ? `about ${seconds} s` : "too long"}` : `the rotation is ${seconds ? `about ${seconds} s ` : ""}too long`;
        await interaction.editReply({ content: `Recorded: ${what}. It's listed with the rotation on the site.`, components: [], allowedMentions: { parse: [] } });
        return;
      }
      await interaction.deferUpdate();
      if (action === "ping") { await pingInThread(interaction, id); return; }
      if (action === "see" || action === "share") {
        const now = await context(), link = { id, plan: page || (action === "see" ? now.challenge?.id ?? null : null) }, rotation = await share.drawn(link, now, actor);
        if (action === "see") { await showPictures(interaction, link, rotation); return; }
        // Without its button, so it isn't posted twice by accident.
        await interaction.editReply({ components: [] });
        await interaction.followUp({ ...await postInThread(interaction, rotation, { pingId }), flags: MessageFlags.Ephemeral });
        return;
      }
      const { saved, entries, folders, catalog } = await load(await context(), actor);
      const value = interaction.values?.[0];
      // Gone when it was deleted or emptied meanwhile, or never there in a menu from before folders: then the folders are shown again.
      const folder = folders.find((f) => f.key === (action === "folder" ? value : id));
      if (action === "folder" || action === "page") {
        const more = action === "folder" && value.startsWith(MORE) ? { folderPage: Number(value.slice(MORE.length)) } : {};
        await interaction.editReply(menu(folders, catalog, { folder, page: action === "page" ? Number(page) : 0, ...more }));
        return;
      }
      const entry = entries.find((e) => e.ids.has(action === "pick" ? value : id));
      if (!entry) throw new Error("This rotation was deleted. Run /rotation again.");
      if (action === "slow") {
        const read = saved.find((v) => v.id === id);
        const runs = entry.runs.map((run) => (lineOf(run) === lineOf(read) ? { ...run, ...read } : run));
        await interaction.followUp({ content: `What takes too long in **${escapeMarkdown(entry.name)}**? We keep it to teach the rotation finder about time later.`, components: [slowMenu(runs)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return;
      }
      const messages = await messagesOf(entry, catalog);
      if (action === "post") {
        for (const [i, content] of messages.entries())
          await interaction.followUp({ content, components: i === messages.length - 1 && slowButtons(entry).length ? [new ActionRowBuilder().addComponents(slowButton(entry))] : [], flags: 0, allowedMentions: { parse: [] } });
        return;
      }
      const from = folder?.entries.includes(entry) ? folder : folders.find((f) => f.entries.includes(entry));
      const more = messages.length > 1 ? `\n…and ${count(messages.length - 1, "more message")} when posted.` : "";
      await interaction.editReply({ content: messages[0] + more, components: rotationMenu(folders, catalog, { folder: from, page: Math.floor(from.entries.indexOf(entry) / PAGE), shown: entry }), allowedMentions: { parse: [] } });
    },
  };
}
