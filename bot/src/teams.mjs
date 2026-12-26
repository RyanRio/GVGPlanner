// /gvg team: browse the team library (gym_team_templates) and, for officers, edit a team's slots, alternates,
// name and notes. Same rule as the website: everyone reads, only officers (website: admins) change teams; the
// database checks it again and refuses a save over a newer version (migration 20261214040000).
//
// Custom ids are `gvgt1:<action>:<team id>[:<slot>][:<version>]`; the version is the team's updated_at the card was
// drawn from, so a stale card can't overwrite a newer edit. Slash-command edits (slot/pair/alternates options)
// show a preview first; its Save button holds the change in memory for 15 minutes.
import { nameWithGuest } from "../../shared/guest-tag.mjs";
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from "discord.js";
import { fieldTeam } from "../../shared/team-fielding.mjs";
import { bold, clampText, INK, loadIcons, MUTED, renderPng, svgPage, text } from "./card-kit.mjs";
import { buildSelect, drawTiles, loadTiles, TILE_HEIGHT, tileText } from "./pair-tiles.mjs";
import { pairLabel, resolvePairList, resolvePairRef } from "./pairs.mjs";
import { teamGearLines } from "./gear.mjs";

export const TEAM_PREFIX = "gvgt1:";
const COLOR = 0x57f287;
const PAGE = 25;

/** updated_at (microseconds) ↔ a short base-36 token for custom ids. */
export function versionOf(updatedAt) {
  const m = String(updatedAt ?? "").match(/^(.*T\d\d:\d\d:\d\d)(?:\.(\d+))?(.*)$/);
  if (!m) throw new Error("Team has no version.");
  const seconds = Date.parse(`${m[1]}${m[3] || "Z"}`) / 1000;
  const micros = Number(((m[2] ?? "") + "000000").slice(0, 6));
  return (BigInt(Math.round(seconds)) * 1000000n + BigInt(micros)).toString(36);
}
export function versionIso(version) {
  const micros = [...String(version)].reduce((n, c) => n * 36n + BigInt(parseInt(c, 36)), 0n);
  const seconds = micros / 1000000n;
  const fraction = String(micros % 1000000n).padStart(6, "0");
  return `${new Date(Number(seconds) * 1000).toISOString().slice(0, 19)}.${fraction}Z`;
}

export function teamCustomId(action, ...parts) {
  const id = [`${TEAM_PREFIX}${action}`, ...parts].join(":");
  if (id.length > 100) throw new Error("Team id too long for a Discord button.");
  return id;
}
export function parseTeamCustomId(customId) {
  if (!String(customId ?? "").startsWith(TEAM_PREFIX)) return null;
  const [action, ...parts] = customId.slice(TEAM_PREFIX.length).split(":");
  return { action, parts };
}

/* ---------------- Pure views ---------------- */

export const typesLabel = (team) => (team.types?.length ? team.types.join(" / ") : "All types");
const purposeLabel = (p) => ({ attack: "Attack", setup: "Setup", cheer: "Cheer" })[p] ?? p;

/** Autocomplete over the team library by name, type or purpose. */
export function teamChoices(teams, query) {
  const tokens = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return teams
    .filter((t) => tokens.every((q) => `${nameWithGuest(t)} ${typesLabel(t)} ${t.purpose}`.toLowerCase().includes(q)))
    .slice(0, 25)
    .map((t) => ({ name: `${nameWithGuest(t)} · ${purposeLabel(t.purpose)} · ${typesLabel(t)}`.slice(0, 100), value: t.id }));
}
export function findTeam(teams, ref) {
  const text = String(ref ?? "").trim();
  const team = teams.find((t) => t.id === text) ?? teams.find((t) => t.name.toLowerCase() === text.toLowerCase());
  if (team) return team;
  const partial = teams.filter((t) => t.name.toLowerCase().includes(text.toLowerCase()));
  if (partial.length === 1) return partial[0];
  throw new Error(partial.length ? `"${text}" matches ${partial.length} teams. Pick one from the list.` : `No saved team "${text}".`);
}

/** Who can field the team: active roster players owning every slot (or an alternate), and those missing one. */
export function teamFielders(team, rosters) {
  const full = [];
  const partial = [];
  for (const m of rosters.filter((r) => r.active !== false && !r.guest).sort((a, b) => a.name.localeCompare(b.name))) {
    const f = fieldTeam(team, m);
    if (f.status === "full") full.push(m.name);
    else if (f.status === "partial") partial.push(`${m.name} (no slot ${f.slots.find((s) => !s.ok).slot + 1})`);
  }
  return { full, partial };
}

const nameList = (names, max = 30) => (names.length ? `${names.slice(0, max).join(", ")}${names.length > max ? `, +${names.length - max} more` : ""}` : "nobody");

export function teamDescription(team, { catalog, fielders, leaderName, gearLines = [] }) {
  const label = (id) => pairLabel(catalog, id);
  const lines = [
    `${purposeLabel(team.purpose)} · ${typesLabel(team)}${team.leaderSlot ? ` · for ${leaderName?.(team.leaderSlot) ?? `leader ${team.leaderSlot}`}` : ""}`,
    ...team.slots.map((s, i) => `**${i + 1}.** ${label(s.pairId)}${s.alternates.length ? ` (alternates: ${s.alternates.map(label).join(", ")})` : ""}`),
  ];
  if (team.notes) lines.push(`Notes: ${team.notes}`);
  lines.push(`Can field (${fielders.full.length}): ${nameList(fielders.full)}`);
  if (fielders.partial.length) lines.push(`Missing one pair (${fielders.partial.length}): ${nameList(fielders.partial, 20)}`);
  lines.push(...gearLines);
  return lines.join("\n").slice(0, 4000);
}

export function teamCard(team, view, notice = "") {
  const v = versionOf(team.updatedAt);
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(nameWithGuest(team).slice(0, 256)).setDescription(teamDescription(team, view));
  if (view.picture) embed.setImage("attachment://team.png");
  const rows = view.select ? [view.select] : [];
  if (view.canEdit) {
    const slots = team.slots.map((_, i) => new ButtonBuilder().setCustomId(teamCustomId("slot", team.id, i, v)).setLabel(`Edit slot ${i + 1}`).setStyle(ButtonStyle.Secondary));
    if (team.slots.length < 3) slots.push(new ButtonBuilder().setCustomId(teamCustomId("slot", team.id, team.slots.length, v)).setLabel("Add slot").setStyle(ButtonStyle.Secondary));
    rows.push(new ActionRowBuilder().addComponents(...slots));
  }
  const tail = [];
  if (view.canEdit) tail.push(new ButtonBuilder().setCustomId(teamCustomId("note", team.id, v)).setLabel("Name & notes").setStyle(ButtonStyle.Secondary));
  tail.push(new ButtonBuilder().setCustomId(teamCustomId("show", team.id)).setLabel("Refresh").setStyle(ButtonStyle.Secondary));
  tail.push(new ButtonBuilder().setCustomId(teamCustomId("list", "0")).setLabel("All teams").setStyle(ButtonStyle.Secondary));
  rows.push(new ActionRowBuilder().addComponents(...tail));
  const hint = view.canEdit ? "" : "\nOnly officers can edit the team library.";
  return { content: `${notice}${hint}`.trim().slice(0, 1900), embeds: [embed], components: rows, files: view.picture ? [view.picture] : [], attachments: [], allowedMentions: { parse: [] } };
}

/** The library, 25 teams a page, as a select plus paging buttons. */
export function teamListCard(teams, page = 0) {
  const pages = Math.max(1, Math.ceil(teams.length / PAGE));
  const p = Math.min(Math.max(0, page), pages - 1);
  const shown = teams.slice(p * PAGE, p * PAGE + PAGE);
  const rows = [];
  if (shown.length)
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(teamCustomId("open", String(p))).setPlaceholder("Open a team")
        .addOptions(shown.map((t) => ({ label: nameWithGuest(t).slice(0, 100), description: `${purposeLabel(t.purpose)} · ${typesLabel(t)}`.slice(0, 100), value: t.id }))),
    ));
  if (pages > 1)
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(teamCustomId("list", String(p - 1))).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
      new ButtonBuilder().setCustomId(teamCustomId("list", String(p + 1))).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1),
    ));
  return {
    content: teams.length ? `**Team library** · ${teams.length} teams${pages > 1 ? ` · page ${p + 1} of ${pages}` : ""}. Or type /gvg team team:<name>.` : "The team library is empty. Add teams in the planner (Teams tab).",
    embeds: [], attachments: [], components: rows, allowedMentions: { parse: [] },
  };
}

/**
 * The team with one slot changed: `pair` (id, or null to remove the slot) and/or `alternates` (ids). Slot index may
 * be one past the end to add a slot. Returns the new slots.
 */
export function changeSlot(team, index, { pairId, alternates }) {
  if (!Number.isInteger(index) || index < 0 || index > Math.min(2, team.slots.length)) throw new Error("A team has slots 1–3.");
  const slots = team.slots.map((s) => ({ pairId: s.pairId, alternates: [...s.alternates] }));
  const current = slots[index];
  if (pairId === null) {
    if (!current) throw new Error(`Slot ${index + 1} is already empty.`);
    if (slots.length === 1) throw new Error("A team needs at least one slot.");
    slots.splice(index, 1);
    return slots;
  }
  const next = { pairId: pairId ?? current?.pairId, alternates: alternates ?? current?.alternates ?? [] };
  if (!next.pairId) throw new Error(`Slot ${index + 1} needs a pair.`);
  next.alternates = next.alternates.filter((a) => a !== next.pairId);
  if (current) slots[index] = next;
  else slots.push(next);
  return slots;
}

/** "Slot 2: A → B; alternates: C, D" lines between two slot lists. */
export function slotDiff(before, after, catalog) {
  const label = (id) => pairLabel(catalog, id);
  const text = (s) => (s ? `${label(s.pairId)}${s.alternates.length ? ` (alternates: ${s.alternates.map(label).join(", ")})` : ""}` : "(none)");
  const out = [];
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const a = text(before[i]);
    const b = text(after[i]);
    if (a !== b) out.push(`Slot ${i + 1}: ${a} → ${b}`);
  }
  return out;
}

function slotModal(team, index, version, catalog) {
  const slot = team.slots[index];
  const label = (id) => pairLabel(catalog, id);
  const text = (id, value, lbl, opts) => {
    const t = new TextInputBuilder().setCustomId(id).setLabel(lbl).setStyle(opts.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(false).setMaxLength(opts.max).setPlaceholder(opts.placeholder);
    if (value) t.setValue(value.slice(0, opts.max));
    return new ActionRowBuilder().addComponents(t);
  };
  return new ModalBuilder().setCustomId(teamCustomId("slotm", team.id, index, version)).setTitle(`${team.name}: slot ${index + 1}`.slice(0, 45)).addComponents(
    text("pair", slot ? label(slot.pairId) : "", "Pair (name or id; blank removes the slot)", { max: 100, placeholder: "e.g. Lear & Hoopa" }),
    text("alternates", slot ? slot.alternates.map(label).join(", ") : "", "Alternates (comma-separated)", { max: 1000, paragraph: true, placeholder: "e.g. Cynthia & Garchomp, Steven & Metagross" }),
  );
}
function noteModal(team, version) {
  const name = new TextInputBuilder().setCustomId("name").setLabel("Team name").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(80).setValue(team.name.slice(0, 80));
  const notes = new TextInputBuilder().setCustomId("notes").setLabel("Notes (order, sync timing…)").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(2000);
  if (team.notes) notes.setValue(team.notes.slice(0, 2000));
  return new ModalBuilder().setCustomId(teamCustomId("notem", team.id, version)).setTitle("Name & notes").addComponents(
    new ActionRowBuilder().addComponents(name), new ActionRowBuilder().addComponents(notes),
  );
}

/** The team as `name` would play it. */
export function teamSvg(team, name, tiles, icons, alternates) {
  return svgPage(1080, 116 + TILE_HEIGHT + 16, [
    text(40, 56, 28, INK, clampText(nameWithGuest(team), 28, 1000)[0], bold),
    text(40, 86, 18, MUTED, clampText(`${purposeLabel(team.purpose)} · ${typesLabel(team)} · with ${name}'s pairs and builds`, 18, 1000)[0]),
    drawTiles(tiles, 40, 112, 1000, icons, alternates),
  ]);
}

/* ---------------- Flow ---------------- */

export function createTeamFlow({ backend, gear = null, battle = null, icons = loadIcons, render = renderPng, ttlMs = 15 * 60_000, now = () => Date.now() }) {
  const drafts = new Map();
  const leaderNameFor = (context) => (slot) => context.challenge?.leaders?.find((l) => l.slot === slot)?.name ?? `leader ${slot}`;

  async function viewFor(context) {
    const [catalog, rosters] = await Promise.all([backend.pairCatalog(), backend.rosters()]);
    return { catalog, rosters, canEdit: Boolean(context.actor.officer), leaderName: leaderNameFor(context) };
  }
  /** The clicker's gear for this team (their set and per-pair totals), when they're linked to a roster player. */
  async function gearLinesFor(context, team, catalog) {
    const memberSlug = context.actor.memberId;
    if (!gear || !memberSlug) return [];
    try {
      const [{ sets, choices }, tools] = await Promise.all([backend.gearFor(memberSlug), gear.tools()]);
      const memberName = context.members?.find((m) => m.id === memberSlug)?.name ?? memberSlug;
      return teamGearLines({ tools, sets, choices, memberSlug, memberName, team, catalog });
    } catch (error) {
      return [`Your gear: unavailable (${error.message})`];
    }
  }
  async function card(context, team, notice) {
    const view = await viewFor(context);
    return teamCard(team, { ...view, ...(await pictureFor(context, team, view)), fielders: teamFielders(team, view.rosters), gearLines: await gearLinesFor(context, team, view.catalog) }, notice);
  }
  /** The clicker's version of the team as a picture with a build per pair, and a dropdown to open one. */
  async function pictureFor(context, team, { catalog, rosters }) {
    const memberSlug = context.actor.memberId;
    if (!battle || !memberSlug) return {};
    try {
      const member = rosters.find((m) => m.id === memberSlug);
      const fielded = member ? fieldTeam(team, member).slots.map((s) => s.pairId) : [];
      const picks = team.slots.map((s, i) => ({ pairId: fielded[i] ?? s.pairId, others: [s.pairId, ...s.alternates] }));
      const tiles = await loadTiles({ backend, battle }, memberSlug, picks.map((p) => p.pairId));
      const shown = picks.map((p) => tiles.get(p.pairId));
      const alternates = new Map(picks.map((p) => [p.pairId, p.others.filter((id) => id !== p.pairId).map((id) => pairLabel(catalog, id)).join(", ")]));
      const name = context.members?.find((m) => m.id === memberSlug)?.name ?? memberSlug;
      const select = buildSelect(memberSlug, shown);
      try {
        const svg = teamSvg(team, name, shown, await icons(shown.map((t) => [t.pairId, t.image])), alternates);
        const alt = `${team.name} for ${name}: ${shown.map((t) => `${t.name} (${tileText(t)})`).join("; ")}`;
        return { select, picture: { attachment: await render(svg), name: "team.png", description: alt.slice(0, 1000) } };
      } catch (error) {
        console.error(`Team picture failed: ${error?.message ?? error}`);
        return { select };
      }
    } catch (error) {
      console.error(`Team builds unavailable: ${error?.message ?? error}`);
      return {};
    }
  }
  async function saveChanges(actor, team, version, changes) {
    const saved = await backend.saveTeam(actor, team.id, versionIso(version), changes);
    return { ...team, ...saved, slots: (saved.slots ?? team.slots).map((s) => ({ pairId: s.pairId, alternates: s.alternates ?? [] })) };
  }

  /** /gvg team [team] [slot pair alternates] */
  async function command(interaction, context, options, actor) {
    const teams = await backend.teamLibrary();
    if (!options.team) {
      if (options.slot || options.pair || options.alternates) throw new Error("Pick the team to change with team:.");
      await interaction.editReply(teamListCard(teams, 0));
      return;
    }
    const team = findTeam(teams, options.team);
    if (!options.slot && !options.pair && options.alternates === undefined) {
      await interaction.editReply(await card(context, team));
      return;
    }
    if (!context.actor.officer) throw new Error("Only gym officers can edit the team library.");
    if (!options.slot) throw new Error("Say which slot to change with slot:1–3.");
    const catalog = await backend.pairCatalog();
    const slots = changeSlot(team, options.slot - 1, {
      pairId: options.pair ? resolvePairRef(catalog, options.pair).id : undefined,
      alternates: options.alternates === undefined ? undefined : options.alternates.trim() === "-" ? [] : resolvePairList(catalog, options.alternates),
    });
    const diff = slotDiff(team.slots, slots, catalog);
    if (!diff.length) throw new Error("That's what the team already has.");
    for (const [token, d] of drafts) if (now() - d.at > ttlMs) drafts.delete(token);
    const token = interaction.id;
    drafts.set(token, { teamId: team.id, version: versionOf(team.updatedAt), slots, userId: interaction.user.id, at: now() });
    await interaction.editReply({
      content: `**${team.name}** — not saved yet\n${diff.join("\n")}`,
      embeds: [], attachments: [], allowedMentions: { parse: [] },
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(teamCustomId("save", token)).setLabel("Save").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(teamCustomId("cancel", token)).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
      )],
    });
  }

  async function autocomplete(interaction, context, focus) {
    if (focus.name !== "team") return [];
    return teamChoices(await backend.teamLibrary(), focus.value);
  }

  async function component(interaction, { context: getContext, actor }) {
    const parsed = parseTeamCustomId(interaction.customId);
    if (!parsed) throw new Error("This card is from an older version of the bot. Run /gvg team again.");
    const { action, parts } = parsed;
    const teamById = async (id) => {
      const team = (await backend.teamLibrary()).find((t) => t.id === id);
      if (!team) throw new Error("That team no longer exists. Run /gvg team again.");
      return team;
    };

    if (action === "slot" || action === "note") {
      // Modals open within 3 seconds; the database re-checks officer rights on save.
      const [teamId, slotOrVersion, maybeVersion] = parts;
      const team = await teamById(teamId);
      const version = action === "slot" ? maybeVersion : slotOrVersion;
      if (version !== versionOf(team.updatedAt)) throw new Error("This team changed since the card was shown. Press Refresh and try again.");
      await interaction.showModal(action === "slot" ? slotModal(team, Number(slotOrVersion), version, await backend.pairCatalog()) : noteModal(team, version));
      return;
    }

    await interaction.deferUpdate();
    const context = await getContext();
    switch (action) {
      case "list":
        await interaction.editReply(teamListCard(await backend.teamLibrary(), Number(parts[0]) || 0));
        return;
      case "open":
        await interaction.editReply(await card(context, await teamById(interaction.values?.[0])));
        return;
      case "show":
        await interaction.editReply(await card(context, await teamById(parts[0])));
        return;
      case "slotm": {
        const [teamId, index, version] = parts;
        const team = await teamById(teamId);
        const catalog = await backend.pairCatalog();
        const pairText = interaction.fields.getTextInputValue("pair").trim();
        const slots = changeSlot(team, Number(index), {
          pairId: pairText ? resolvePairRef(catalog, pairText).id : null,
          alternates: pairText ? resolvePairList(catalog, interaction.fields.getTextInputValue("alternates")) : undefined,
        });
        const diff = slotDiff(team.slots, slots, catalog);
        if (!diff.length) {
          await interaction.editReply(await card(context, team, "No change."));
          return;
        }
        const saved = await saveChanges(actor, team, version, { slots });
        await interaction.editReply(await card(context, saved, `Saved. ${diff.join("; ")}`));
        return;
      }
      case "notem": {
        const [teamId, version] = parts;
        const team = await teamById(teamId);
        const saved = await saveChanges(actor, team, version, { name: interaction.fields.getTextInputValue("name").trim(), notes: interaction.fields.getTextInputValue("notes").trim() });
        await interaction.editReply(await card(context, saved, "Saved name and notes."));
        return;
      }
      case "save":
      case "cancel": {
        const draft = drafts.get(parts[0]);
        if (!draft || now() - draft.at > ttlMs) {
          drafts.delete(parts[0]);
          await interaction.editReply({ content: "This preview expired. Run /gvg team again.", embeds: [], attachments: [], components: [] });
          return;
        }
        if (draft.userId !== interaction.user.id) throw new Error("Only the officer who made this change can save it.");
        drafts.delete(parts[0]);
        const team = await teamById(draft.teamId);
        if (action === "cancel") {
          await interaction.editReply(await card(context, team, "Cancelled. Nothing was saved."));
          return;
        }
        const saved = await saveChanges(actor, team, draft.version, { slots: draft.slots });
        await interaction.editReply(await card(context, saved, "Saved."));
        return;
      }
      default:
        throw new Error("This card is from an older version of the bot. Run /gvg team again.");
    }
  }

  return { command, autocomplete, component };
}
