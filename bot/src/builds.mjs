// /gvg build: a member's saved builds for one sync pair, as a private card with buttons, selects and modals.
// Same data and rules as the planner's Teams › Builds (gym_member_builds): members change their own builds,
// officers anyone's (enforced again in the database, migration 20261214040000). Gym builds can be copied
// here but are edited on the website.
//
// Every component custom id is `gvgb1:<action>:<ref>`, where ref is a build id or `<member slug>~<pair id>`, so a
// card keeps working after a bot restart and long after the slash command's 15-minute token: each click reloads the
// build from the database and re-renders. A deleted build shows a short notice instead of failing.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, StringSelectMenuBuilder,
  TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from "discord.js";
import {
  GEAR_FIELDS, applyPomaSnapshot, buildProblems, copyBuild, gearText, newBuild, normalizeGear, parseGearInput, rosterProgress,
} from "../../shared/member-builds.mjs";
import { memberName as nameOfMember } from "./domain.mjs";
import { pomaToolsLinkFor } from "../../shared/sync-grid.mjs";
import { buildLabel } from "../../shared/team-fielding.mjs";
import { pairChoices, pairLabel, resolvePairRef } from "./pairs.mjs";
import { buildGearLines } from "./gear.mjs";
import { launchGridEditor, OPEN_GRID_EDITOR_LABEL } from "./activity-entry.mjs";
import { renderPng } from "./card-kit.mjs";
import { gridFields, gridProblems, gridSvg } from "./grid-card.mjs";
import { playedGrid, progressText, rotationBuild } from "./pair-tiles.mjs";
import { fitGrid, playedMoveLevel, readyBuild } from "./ready-build.mjs";

export const BUILD_PREFIX = "gvgb1:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LINK_BUTTON = 512;
const COLOR = 0x5865f2;

/* ---------------- Custom ids ---------------- */

export const slotRef = (memberSlug, pairId) => `${memberSlug}~${pairId}`;
export function buildCustomId(action, ref) {
  const id = `${BUILD_PREFIX}${action}:${ref}`;
  if (id.length > 100) throw new Error("That player or pair id is too long for a Discord button.");
  return id;
}
/** `gvgb1:<action>:<ref>` → { action, buildId } or { action, memberSlug, pairId }; null for anything else. */
export function parseBuildCustomId(customId) {
  if (!String(customId ?? "").startsWith(BUILD_PREFIX)) return null;
  const rest = customId.slice(BUILD_PREFIX.length);
  const i = rest.indexOf(":");
  if (i < 1) return null;
  const action = rest.slice(0, i);
  const ref = rest.slice(i + 1);
  if (UUID.test(ref)) return { action, buildId: ref };
  const j = ref.indexOf("~");
  if (j < 1 || j === ref.length - 1) return null;
  return { action, memberSlug: ref.slice(0, j), pairId: ref.slice(j + 1) };
}

/* ---------------- Pure parsing ---------------- */

const YES = new Set(["y", "yes", "true", "1", "on", "unlocked", "ex"]);
const NO = new Set(["n", "no", "false", "0", "off", "locked", "none"]);
function triState(text, what) {
  const t = String(text ?? "").trim().toLowerCase();
  if (!t || t === "roster" || t === "-") return null;
  if (YES.has(t)) return true;
  if (NO.has(t)) return false;
  throw new Error(`${what}: type yes, no, or leave it blank to follow the roster.`);
}
function intOrNull(text, min, max, what) {
  const t = String(text ?? "").trim().toLowerCase();
  if (!t || t === "roster" || t === "-") return null;
  const n = Number(t.replace(/\/5$/, ""));
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${what} must be ${min}–${max}, or blank to follow the roster.`);
  return n;
}
/** Progress modal values → the build with them; blank = follow the roster. */
export function applyProgressInput(build, values) {
  const moveLevel = intOrNull(values.moveLevel, 1, 5, "Move level");
  const isEx = triState(values.ex, "EX");
  const exRoleUnlocked = triState(values.exRole, "EX role");
  const superawakening = intOrNull(values.superawakening, 0, 5, "Superawakening");
  const m = String(values.levelPotential ?? "").trim().match(/^(\d{1,3})\s*(?:[/,\s]\s*(\d{1,2}))?$/);
  if (!m) throw new Error('Level / potential: type the level and potential, e.g. "200/20".');
  const next = { ...build, moveLevel, isEx, exRoleUnlocked, superawakening, level: Number(m[1]), potential: m[2] === undefined ? build.potential : Number(m[2]) };
  const problems = buildProblems(next);
  if (problems.length) throw new Error(problems.join(" "));
  return next;
}

/**
 * A pasted PoMaTools link applied to a build with BattlePlanner's decoder (as the planner's build editor does).
 * Blank clears the grid. When the bot host can't run the decoder, the link is stored as is and the reply says so.
 */
export async function applyGridLink(build, link, battle, label) {
  const text = String(link ?? "").trim();
  if (!text) return { build: { ...build, gridLink: "", gridCellIds: [] }, message: "Grid and link cleared." };
  if (text.length > 4000) throw new Error("That link is longer than 4000 characters.");
  let decoded;
  try {
    decoded = await battle.decodeLink(build.pairId, text);
  } catch (error) {
    if (!error.unavailable) throw new Error(`Couldn't read that PoMaTools link: ${error.message}`);
    return { build: { ...build, gridLink: text }, message: `Link saved, but the grid wasn't read: ${error.message} Import it in the planner's build editor.` };
  }
  const result = applyPomaSnapshot(build, decoded.snapshots, decoded.pair, label);
  return { build: { ...result.build, gridLink: text }, message: result.message };
}

/* ---------------- Card ---------------- */

const yesNo = (v, yes, no) => (v ? yes : no);
/** Effective value with where it comes from: "5/5", "5/5 (roster)" or "not set". */
function progressParts(build, roster) {
  const p = roster ? rosterProgress(roster) : null;
  const part = (saved, fromRoster, fmt) =>
    saved !== null && saved !== undefined ? fmt(saved) : p ? `${fmt(fromRoster)} (roster)` : "not set";
  // Mostly everything follows the roster: say so once.
  if (p && [build.moveLevel, build.isEx, build.exRoleUnlocked, build.superawakening].every((v) => v === null || v === undefined)) return [`${progressText(roster)} (from the roster)`];
  return [
    `Move level ${part(build.moveLevel, p?.moveLevel, (v) => `${v}/5`)}`,
    `EX ${part(build.isEx, p?.isEx, (v) => yesNo(v, "yes", "no"))}`,
    `EX role ${part(build.exRoleUnlocked, p?.exRoleUnlocked, (v) => yesNo(v, "unlocked", "locked"))}`,
    `SA ${part(build.superawakening, p?.superawakening, String)}`,
  ];
}
const COOKIES = { "gym-battle": "Gym Battle cookie", own: "Own cookie", tower: "Tower cookie" };
/** The dropdown's lucky skills. Discord takes 25 options, so the last ones (the website has them all) make way; the saved one always stays. */
export function luckyOptions(skills, id) {
  const option = (s) => ({ label: `${s.cookie ? `${COOKIES[s.cookie]}: ` : ""}${s.name}`.slice(0, 100), description: s.description ? s.description.slice(0, 100) : undefined, value: String(s.id), default: s.id === id });
  const saved = id ? skills.find((s) => s.id === id) ?? { id, name: `Lucky skill ${id}` } : null;
  const listed = skills.slice(0, 24);
  if (saved && !listed.some((s) => s.id === id)) listed.splice(Math.min(listed.length, 23), 1, saved);
  return [{ label: "No lucky skill", value: "none", default: !id }, ...listed.map(option)];
}
export const luckyName = (skills, id) => (id ? skills.find((s) => s.id === id)?.name ?? `Lucky skill ${id}` : "none");
const isUrl = (s) => /^https?:\/\/\S+$/i.test(String(s ?? ""));

function gridLine(build, grid) {
  const n = build.gridCellIds.length;
  let line = !n ? "Grid: no cells selected" : `Grid: ${n} cell${n === 1 ? "" : "s"}`;
  if (n && grid?.unavailable) line += " (not checked right now)";
  else if (n && grid) line += ` · ${grid.energy}/${grid.limit} energy at move level ${grid.moveLevel}${grid.valid ? " ✓" : ` ⚠ ${gridProblems(grid.errors)}`}`;
  if (build.gridLink) line += isUrl(build.gridLink) && build.gridLink.length <= MAX_LINK_BUTTON ? "" : " · PoMaTools link saved";
  return line;
}

/** Potential the pair is played at: reaching EX needs 20/20, so an EX pair always has it. */
const playedPotential = (build, roster) => (build.isEx ?? roster?.isEx ? 20 : build.potential);

/** The build's details as embed text (also used for the public Share card). */
export function buildDescription(view) {
  const b = view.build;
  const lines = [
    `**${b.name}**${b.isDefault ? " ★ default" : ""} · ${view.memberName}${view.isMe ? " (you)" : ""}${view.builds.length > 1 ? ` · build ${view.builds.findIndex((x) => x.id === b.id) + 1} of ${view.builds.length}` : ""}`,
    progressParts(b, view.roster).join(" · "),
    `Level ${b.level} · Potential ${playedPotential(b, view.roster)} · Lucky skill: ${luckyName(view.luckySkills, b.luckySkillId)}`,
    gridLine(b, view.grid),
    ...(view.gearLines?.length ? view.gearLines : [`Gear: ${gearText(b.gear)}`]),
  ];
  if (b.notes) lines.push(`Notes: ${b.notes}`);
  if (b.copiedFromId) lines.push(`Copied from ${view.copiedFrom ?? "another build"}.`);
  if (!view.roster) lines.push(`Not on ${view.memberName}'s imported roster${b.moveLevel === null ? ": set a move level (Progress)" : ""}.`);
  return lines.join("\n");
}

/** "22 grid cells · 60/60 energy at move level 5 · Lucky skill: …", with what the member's move level leaves out. */
function fittedLine({ build, grid }, luckySkills) {
  const cells = grid ? `${grid.cellIds.length} grid cells · ${grid.energy}/${grid.limit} energy at move level ${grid.moveLevel}` : `${build.gridCellIds.length} grid cells`;
  return `${cells}${grid?.removed ? ` (${grid.removed} cell${grid.removed === 1 ? "" : "s"} left out: they need a higher move level)` : ""} · Lucky skill: ${luckyName(luckySkills, build.luckySkillId)}`;
}

/** The gym's build, offered to a member whose own builds have no grid. */
function gymDescription({ gym, memberName, roster, luckySkills }) {
  const { build } = gym;
  return [
    `**Gym build: ${build.name}**${roster ? ` · fitted to ${memberName}'s roster` : ""}`,
    fittedLine(gym, luckySkills),
    ...(build.notes ? [`Notes: ${build.notes}`] : []),
  ].join("\n");
}

function emptyDescription(view) {
  const roster = view.roster ? `${view.memberName}'s roster: ${buildLabel(view.roster)}.` : `Not on ${view.memberName}'s imported roster.`;
  if (view.gym) return `${roster} No own build yet, so this is the gym's.${view.canEdit ? " **Make it mine** saves a copy to change." : ""}`;
  return `No saved build of this pair for **${view.memberName}** yet. ${roster}\nUse **New build** (empty progress follows the roster) or **Copy from…** a gym-mate's build.`;
}

/** "PoMaTools" link button, or null when the saved link can't be one (not http(s), too long, rejected by discord.js). */
function linkButton(link) {
  if (!isUrl(link) || link.length > MAX_LINK_BUTTON) return null;
  try {
    return new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(link).setLabel("PoMaTools");
  } catch {
    return null;
  }
}

const button = (action, ref, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(buildCustomId(action, ref)).setLabel(label).setStyle(style).setDisabled(disabled);

/** The grid picture as a new attachment; `attachments: []` drops the one from the previous render. */
const pictureOf = (view) => ({ files: view.picture ? [view.picture] : [], attachments: [] });

/** The private build card: { content, embeds, components }. `notice` goes above it (what just happened). */
export function buildCard(view, notice = "") {
  const ref = slotRef(view.memberSlug, view.pairId);
  const b = view.build;
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(view.pairLabel.slice(0, 256)).setDescription([b ? buildDescription(view) : emptyDescription(view), view.gym ? gymDescription(view) : ""].filter(Boolean).join("\n\n").slice(0, 4000));
  if (view.gridFields?.length) embed.addFields(view.gridFields);
  if (view.picture) embed.setImage("attachment://grid.png");
  const rows = [];
  if (view.builds.length > 1) {
    const shown = view.builds.slice(0, 25);
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(buildCustomId("pick", ref)).setPlaceholder(`Switch build (${view.builds.length})`)
        .addOptions(shown.map((x) => ({ label: `${x.isDefault ? "★ " : ""}${x.name}`.slice(0, 100), description: x.notes ? x.notes.slice(0, 100) : undefined, value: x.id, default: x.id === b?.id }))),
    ));
  }
  if (b && view.canEdit) {
    const skills = view.luckySkills;
    const options = luckyOptions(skills, b.luckySkillId);
    if (options.length > 1)
      rows.push(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId(buildCustomId("lucky", b.id)).setPlaceholder("Lucky skill").addOptions(options),
      ));
    rows.push(new ActionRowBuilder().addComponents(
      button("prog", b.id, "Progress"),
      button("gear", b.id, "Manual gear"),
      button("grid", b.id, "Grid"),
      button("notes", b.id, "Name & notes"),
      button("def", b.id, b.isDefault ? "★ Default" : "Make default", ButtonStyle.Secondary, b.isDefault),
    ));
    // The Activity opens the clicker's own builds, so only offer it on their own card.
    if (view.gridActivity && view.isMe) rows.push(new ActionRowBuilder().addComponents(button("act", b.id, OPEN_GRID_EDITOR_LABEL, ButtonStyle.Primary)));
  }
  const last = [];
  if (view.gym && view.canEdit) last.push(button("gym", ref, "Make it mine", ButtonStyle.Success));
  if (view.canEdit) last.push(button("new", ref, "New build", view.gym ? ButtonStyle.Secondary : ButtonStyle.Primary), button("copy", ref, "Copy from…"));
  if (b) last.push(button("share", b.id, "Share"));
  if (b && view.canEdit) last.push(button("del", b.id, "Delete", ButtonStyle.Danger));
  const link = linkButton(view.link ?? view.build?.gridLink);
  // With an own build and a gym build on offer the row can be full; Discord allows five.
  if (link && last.length < 5) last.push(link);
  if (last.length) rows.push(new ActionRowBuilder().addComponents(...last.slice(0, 5)));
  return { content: notice ? notice.slice(0, 1900) : "", embeds: [embed], components: rows.slice(0, 5), ...pictureOf(view), allowedMentions: { parse: [] } };
}

/** Public card for Share: the build only, no controls. */
export function shareCard(view, userId) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(view.pairLabel.slice(0, 256)).setDescription(buildDescription({ ...view, isMe: false }).slice(0, 4000));
  if (view.gridFields?.length) embed.addFields(view.gridFields);
  if (view.picture) embed.setImage("attachment://grid.png");
  const link = linkButton(view.link ?? view.build?.gridLink);
  const components = link ? [new ActionRowBuilder().addComponents(link)] : [];
  return { content: `Shared by <@${userId}>`, embeds: [embed], components, ...pictureOf(view), allowedMentions: { parse: [] } };
}

export function deleteConfirmCard(view) {
  return {
    content: `Delete **${view.build.name}** (${view.pairLabel}) for ${view.memberName}? This can't be undone.`,
    embeds: [], attachments: [], allowedMentions: { parse: [] },
    components: [new ActionRowBuilder().addComponents(
      button("delok", view.build.id, "Delete", ButtonStyle.Danger),
      button("show", view.build.id, "Keep it"),
    )],
  };
}

/** Copy picker: a gym-mate (user select) or one of the other builds of this pair (≤25). */
export function copyCard(view, sources, notice = "") {
  const ref = slotRef(view.memberSlug, view.pairId);
  const rows = [new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder().setCustomId(buildCustomId("copyu", ref)).setPlaceholder("Pick a gym-mate").setMinValues(1).setMaxValues(1),
  )];
  if (sources.length)
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(buildCustomId("copyb", ref)).setPlaceholder(`Or pick a build${sources.length > 25 ? " (first 25)" : ""}`)
        .addOptions(sources.slice(0, 25).map((s) => ({ label: `${s.owner} — ${s.build.name}`.slice(0, 100), description: s.summary.slice(0, 100), value: s.build.id }))),
    ));
  rows.push(new ActionRowBuilder().addComponents(button("show", view.build?.id ?? ref, "Back")));
  return {
    content: [notice, `Copy a build of **${view.pairLabel}** to **${view.memberName}**. The grid, lucky skill, gear, level and potential are copied; move level, EX, EX role and superawakening follow ${view.memberName}'s roster.`].filter(Boolean).join("\n"),
    embeds: [], attachments: [], components: rows, allowedMentions: { parse: [] },
  };
}

/* ---------------- Modals ---------------- */

const input = (id, label, { value = "", placeholder = "", paragraph = false, required = false, max = 100 } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(required).setMaxLength(max);
  if (value !== "" && value !== null && value !== undefined) t.setValue(String(value).slice(0, max));
  if (placeholder) t.setPlaceholder(placeholder.slice(0, 100));
  return new ActionRowBuilder().addComponents(t);
};
const tri = (v) => (v === null || v === undefined ? "" : v ? "yes" : "no");

export function progressModal(build) {
  return new ModalBuilder().setCustomId(buildCustomId("progm", build.id)).setTitle(`Progress: ${build.name}`.slice(0, 45)).addComponents(
    input("moveLevel", "Move level 1-5 (blank = roster)", { value: build.moveLevel ?? "", placeholder: "blank follows the imported roster", max: 3 }),
    input("ex", "EX: yes / no (blank = roster)", { value: tri(build.isEx), placeholder: "yes, no, or blank", max: 8 }),
    input("exRole", "EX role: yes / no (blank = roster)", { value: tri(build.exRoleUnlocked), placeholder: "yes, no, or blank", max: 8 }),
    input("superawakening", "Superawakening 0-5 (blank = roster)", { value: build.superawakening ?? "", placeholder: "blank follows the imported roster", max: 2 }),
    input("levelPotential", "Level / potential", { value: `${build.level}/${build.potential}`, placeholder: "e.g. 200/20", required: true, max: 10 }),
  );
}
/** Gear modal: one input per GEAR_FIELDS entry (the single place gear fields are defined). */
export function gearModal(build) {
  const gear = normalizeGear(build.gear);
  return new ModalBuilder().setCustomId(buildCustomId("gearm", build.id)).setTitle(`Gear: ${build.name}`.slice(0, 45)).addComponents(
    ...GEAR_FIELDS.slice(0, 5).map((f) => input(f.key, `${f.label} (0-${f.max})`, { value: gear[f.key], placeholder: "0", max: 6 })),
  );
}
export const gearFromModal = (fields) => parseGearInput(Object.fromEntries(GEAR_FIELDS.map((f) => [f.key, fields.getTextInputValue(f.key)])));
export function gridModal(build) {
  return new ModalBuilder().setCustomId(buildCustomId("gridm", build.id)).setTitle(`Grid: ${build.name}`.slice(0, 45)).addComponents(
    input("link", "PoMaTools link (blank clears the grid)", { value: build.gridLink, placeholder: "https://pomatools.site/#/sync?data=…", paragraph: true, max: 4000 }),
  );
}
export function notesModal(build) {
  return new ModalBuilder().setCustomId(buildCustomId("notesm", build.id)).setTitle("Name & notes").addComponents(
    input("name", "Build name", { value: build.name, required: true, max: 60 }),
    input("notes", "Notes", { value: build.notes, paragraph: true, max: 500, placeholder: "e.g. crit build for Rock leaders" }),
  );
}
export function newBuildModal(memberSlug, pairId, suggested) {
  return new ModalBuilder().setCustomId(buildCustomId("newm", slotRef(memberSlug, pairId))).setTitle("New build").addComponents(
    input("name", "Build name", { value: suggested, required: true, max: 60 }),
  );
}

/* ---------------- Flow (backend + Discord) ---------------- */

/** Which roster player's builds to open: yours, or (officers) the member: option. */
export function targetMember(context, memberOption) {
  const own = context.actor.memberId;
  if (memberOption) {
    const ref = String(memberOption).trim().toLowerCase();
    const member = (context.members ?? []).find((m) => m.id.toLowerCase() === ref || m.name.toLowerCase() === ref);
    if (!member) throw new Error(`Unknown roster player "${memberOption}". Pick one from the list.`);
    if (member.id !== own && !context.actor.officer) throw new Error("Only gym officers can open another player's builds. Use Copy from… on your own build to copy theirs.");
    return member.id;
  }
  if (!own) throw new Error("Link your Discord account to a roster player first (an officer can use /gvg link).");
  return own;
}

const sortBuilds = (list) => [...list].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
const memberName = (context, slug) => (slug ? nameOfMember(context, slug) : "Gym build");

export function createBuildFlow({ backend, battle, gear = null, gridActivity = false, render = renderPng }) {
  /** Everything a card shows, reloaded on every render. */
  async function loadView(context, { memberSlug, pairId, buildId }) {
    let build = buildId ? await backend.build(buildId) : null;
    if (buildId && !build) return null;
    if (build) ({ memberSlug, pairId } = build);
    const [catalog, rosters, all, luckySkills] = await Promise.all([backend.pairCatalog(), backend.rosters(), backend.buildsForPair(pairId), battle.luckySkills(pairId)]);
    const builds = sortBuilds(all.filter((b) => b.memberSlug === memberSlug));
    build = (build && builds.find((b) => b.id === build.id)) ?? build ?? builds[0] ?? null;
    const roster = rosters.find((m) => m.id === memberSlug)?.pairs.find((p) => p.pairId === pairId) ?? null;
    const effectiveMoveLevel = build?.moveLevel ?? (roster ? rosterProgress(roster).moveLevel : 5);
    const grid = build?.gridCellIds.length ? await battle.checkGrid(pairId, build.gridCellIds, effectiveMoveLevel) : null;
    const source = build?.copiedFromId ? all.find((b) => b.id === build.copiedFromId) : null;
    // Gear sets (/gvg gear) apply per team; the card shows the default set's totals for this pair and the manual numbers.
    let gearLines = null;
    if (gear && build) {
      try {
        const [{ sets, choices }, tools] = await Promise.all([backend.gearFor(memberSlug), gear.tools()]);
        gearLines = buildGearLines({ tools, sets, choices, pairId, build });
      } catch (error) {
        gearLines = [`Gear: ${gearText(build.gear)} (manual numbers; gear sets can't be shown right now)`];
        console.error(`Gear sets unavailable: ${error?.message ?? error}`);
      }
    }
    // The gym's build is offered when the member has no build with a grid of their own.
    const ready = memberSlug ? readyBuild(all, memberSlug) : null;
    const played = async (r) => { try { return await playedGrid(battle, r, roster); } catch { return null; } };
    const gym = ready?.source === "gym" ? { build: ready.build, grid: await played(ready) } : null;
    const shown = build?.gridCellIds.length ? { build, grid: await played({ build, source: "own" }) } : gym;
    return {
      gym, gridFields: shown?.grid ? gridFields(shown.grid) : [], picture: await gridPicture(shown, { title: pairLabel(catalog, pairId), gym: shown === gym }), link: shown === gym ? gridLinkOf(gym, roster) || gym?.build.gridLink : build.gridLink || gridLinkOf(shown, roster),
      memberSlug, pairId, build, builds, roster, grid, luckySkills, catalog, gearLines,
      others: all.filter((b) => b.memberSlug !== memberSlug),
      pairLabel: pairLabel(catalog, pairId),
      memberName: memberName(context, memberSlug),
      isMe: memberSlug === context.actor.memberId,
      canEdit: Boolean(memberSlug) && (Boolean(context.actor.officer) || memberSlug === context.actor.memberId),
      gridActivity,
      copiedFrom: source && !source.memberSlug ? `the gym build "${source.name}"` : source ? `${memberName(context, source.memberSlug)}'s "${source.name}"` : null,
    };
  }

  async function gridPicture(shown, { title, gym }) {
    const { build, grid } = shown ?? {};
    if (!grid) return null;
    const subtitle = `${gym ? "Gym build: " : ""}${build.name} · move level ${grid.moveLevel} · ${grid.cellIds.length} cells · ${grid.energy}/${grid.limit} energy`;
    try {
      return { attachment: await render(gridSvg(grid)), name: "grid.png", description: `Sync grid of ${title}. ${subtitle}` };
    } catch (error) {
      console.error(`Grid picture failed: ${error?.message ?? error}`);
      return null;
    }
  }

  async function save(actor, build) {
    const problems = buildProblems(build);
    if (problems.length) throw new Error(problems.join(" "));
    const saved = await backend.saveBuild(actor, { ...build, gear: normalizeGear(build.gear) });
    return { ...saved, gear: normalizeGear(saved.gear) };
  }

  /** The build card for a pair picked on another card (/gvg next, /gvg team). */
  async function open(interaction, context, { memberSlug, pairId }) {
    if (!context.members.some((m) => m.id === memberSlug) || !pairId) throw new Error("Pick a sync pair.");
    await interaction.editReply(buildCard(await loadView(context, { memberSlug, pairId })));
  }

  /** A rotation's own grid for a pair, picked under a job: what to set up for it. It's only read here; the rotation is changed on the site. */
  async function showRotation(interaction, context, { memberSlug, pairId, grid: own, job }) {
    const [catalog, rosters, luckySkills] = await Promise.all([backend.pairCatalog(), backend.rosters(), battle.luckySkills(pairId)]);
    const roster = rosters.find((m) => m.id === memberSlug)?.pairs.find((p) => p.pairId === pairId) ?? null, build = rotationBuild(own), title = pairLabel(catalog, pairId);
    const shown = { build, grid: await playedGrid(battle, { build, source: "rotation" }, roster).catch(() => null) }, link = linkButton(gridLinkOf(shown, roster)), picture = await gridPicture(shown, { title });
    const embed = new EmbedBuilder().setColor(COLOR).setTitle(title.slice(0, 256)).setDescription([`Set up this grid for **${job}**: its rotation is made for it.`,
      fittedLine(shown, luckySkills)].join("\n"));
    if (shown.grid) embed.addFields(gridFields(shown.grid));
    if (picture) embed.setImage("attachment://grid.png");
    await interaction.editReply({ content: "", embeds: [embed], components: link ? [new ActionRowBuilder().addComponents(link)] : [], ...pictureOf({ picture }), allowedMentions: { parse: [] } });
  }

  /** /gvg build pair:<id or name> [member:<slug>] */
  async function command(interaction, context, options) {
    const memberSlug = targetMember(context, options.member);
    if (!options.pair) throw new Error("Pick a sync pair.");
    const catalog = await backend.pairCatalog();
    const pair = resolvePairRef(catalog, options.pair);
    const view = await loadView(context, { memberSlug, pairId: pair.id });
    await interaction.editReply(buildCard(view));
  }

  async function autocomplete(interaction, context, focus, options) {
    const [catalog, rosters] = await Promise.all([backend.pairCatalog(), backend.rosters()]);
    let memberSlug = context.actor.memberId;
    try {
      if (options.member) memberSlug = targetMember(context, options.member);
    } catch {}
    const owned = rosters.find((m) => m.id === memberSlug)?.pairs ?? [];
    return pairChoices(catalog, owned, focus.value, { ownedLabel: memberSlug === context.actor.memberId ? "yours" : "on roster" });
  }

  /** Buttons, selects and modal submits on build cards. */
  async function component(interaction, { context: getContext, actor }) {
    const parsed = parseBuildCustomId(interaction.customId);
    if (!parsed) throw new Error("This card is from an older version of the bot. Run /gvg build again.");
    const { action } = parsed;
    // LAUNCH_ACTIVITY must be the interaction's first response: nothing may be deferred or sent before it.
    if (action === "act") { await launchGridEditor(interaction); return; }

    // Modals must open within 3 seconds: they only need the build itself.
    const opener = { prog: progressModal, gear: gearModal, grid: gridModal, notes: notesModal }[action];
    if (opener) {
      const build = await backend.build(parsed.buildId);
      if (!build) throw new Error("That build no longer exists. Run /gvg build again.");
      await interaction.showModal(opener(build));
      return;
    }
    if (action === "new") {
      await interaction.showModal(newBuildModal(parsed.memberSlug, parsed.pairId, "My build"));
      return;
    }
    if (action === "share") {
      await interaction.deferReply();
      const context = await getContext();
      const view = await loadView(context, parsed);
      if (!view?.build) throw new Error("That build no longer exists.");
      await interaction.editReply(shareCard(view, interaction.user.id));
      return;
    }

    await interaction.deferUpdate();
    const context = await getContext();
    const show = async (ref, notice = "") => {
      const view = await loadView(context, ref);
      if (!view) {
        await interaction.editReply({ content: "That build no longer exists. Run /gvg build again.", embeds: [], attachments: [], components: [] });
        return;
      }
      await interaction.editReply(buildCard(view, notice));
    };
    const current = async () => {
      const view = await loadView(context, parsed);
      if (!view?.build) throw Object.assign(new Error("That build no longer exists. Run /gvg build again."), { gone: true });
      if (!view.canEdit) throw new Error("You can only change your own builds (officers can change anyone's).");
      return view;
    };

    switch (action) {
      case "show":
        return show(parsed);
      case "pick":
        return show({ buildId: interaction.values?.[0] });
      case "lucky": {
        const view = await current();
        const value = interaction.values?.[0];
        const saved = await save(actor, { ...view.build, luckySkillId: value === "none" ? null : Number(value) });
        return show({ buildId: saved.id }, `Lucky skill: ${luckyName(view.luckySkills, saved.luckySkillId)}.`);
      }
      case "progm": {
        const view = await current();
        const values = Object.fromEntries(["moveLevel", "ex", "exRole", "superawakening", "levelPotential"].map((k) => [k, interaction.fields.getTextInputValue(k)]));
        const saved = await save(actor, applyProgressInput(view.build, values));
        return show({ buildId: saved.id }, "Saved progress.");
      }
      case "gearm": {
        const view = await current();
        const saved = await save(actor, { ...view.build, gear: gearFromModal(interaction.fields) });
        return show({ buildId: saved.id }, "Saved gear.");
      }
      case "gridm": {
        const view = await current();
        const result = await applyGridLink(view.build, interaction.fields.getTextInputValue("link"), battle, view.pairLabel);
        const saved = await save(actor, result.build);
        return show({ buildId: saved.id }, result.message);
      }
      case "notesm": {
        const view = await current();
        const saved = await save(actor, { ...view.build, name: interaction.fields.getTextInputValue("name").trim(), notes: interaction.fields.getTextInputValue("notes").trim() });
        return show({ buildId: saved.id }, "Saved.");
      }
      case "newm": {
        const view = await loadView(context, parsed);
        if (!view.canEdit) throw new Error("You can only add builds for yourself (officers can add anyone's).");
        const build = { ...newBuild(parsed.pairId, parsed.memberSlug, interaction.fields.getTextInputValue("name").trim()), isDefault: view.builds.length === 0 };
        const saved = await save(actor, build);
        return show({ buildId: saved.id }, `Created **${saved.name}**${saved.isDefault ? " (default)" : ""}. Empty progress follows the roster; set the rest with the buttons.`);
      }
      case "def": {
        const view = await current();
        await backend.setDefaultBuild(actor, view.build.id);
        return show({ buildId: view.build.id }, `**${view.build.name}** is now the default (★) for damage checks.`);
      }
      case "del": {
        const view = await current();
        await interaction.editReply(deleteConfirmCard(view));
        return;
      }
      case "delok": {
        const view = await loadView(context, parsed);
        if (!view?.build) {
          await interaction.editReply({ content: "Already deleted. Run /gvg build again.", embeds: [], attachments: [], components: [] });
          return;
        }
        await backend.deleteBuild(actor, view.build.id);
        return show({ memberSlug: view.memberSlug, pairId: view.pairId }, `Deleted **${view.build.name}**.`);
      }
      case "gym": {
        const view = await loadView(context, parsed);
        if (!view.canEdit) throw new Error("You can only add builds for yourself (officers can add anyone's).");
        if (!view.gym) throw new Error("There's no gym build to copy any more. Run /gvg build again.");
        const { build: source } = view.gym;
        const copy = copyBuild(source, view.memberSlug, "gym");
        // Keep only the cells this member can use, so the copy is valid as it is.
        const grid = await battle.grid(view.pairId).catch(() => null);
        const fit = grid ? fitGrid(grid.pair, source.gridCellIds, playedMoveLevel(source, view.roster)) : null;
        const saved = await save(actor, { ...copy, isDefault: view.builds.length === 0, ...(fit ? { gridCellIds: fit.cellIds, ...(fit.removed ? { gridLink: "" } : {}) } : {}) });
        return show({ buildId: saved.id }, `**${saved.name}** is now ${view.isMe ? "your" : `${view.memberName}'s`} own build. ${fit && !fit.cellIds.length ? "None of its grid cells fit this move level, so the grid is empty. " : ""}Change anything with the buttons; the gym's build stays as it is.`);
      }
      case "copy": {
        const view = await loadView(context, parsed);
        if (!view) return show(parsed);
        await interaction.editReply(copyCard(view, copySources(context, view, view.others)));
        return;
      }
      case "copyu": {
        const view = await loadView(context, parsed);
        const userId = interaction.values?.[0];
        const mate = context.links.find((l) => l.userId === userId)?.memberId;
        if (!mate) {
          await interaction.editReply(copyCard(view, copySources(context, view, view.others), `<@${userId}> isn't linked to a roster player.`));
          return;
        }
        const theirs = sortBuilds(view.others.filter((b) => b.memberSlug === mate));
        if (theirs.length !== 1) {
          const notice = theirs.length ? `Pick one of ${memberName(context, mate)}'s builds:` : `${memberName(context, mate)} has no saved build of ${view.pairLabel}.`;
          await interaction.editReply(copyCard(view, copySources(context, view, theirs.length ? theirs : view.others), notice));
          return;
        }
        return copyFrom(theirs[0]);
      }
      case "copyb":
        return copyFrom(await backend.build(interaction.values?.[0]));
      default:
        throw new Error("This card is from an older version of the bot. Run /gvg build again.");
    }

    async function copyFrom(source) {
      if (!source || source.pairId !== parsed.pairId) throw new Error("That build no longer exists.");
      if (!(context.actor.officer || parsed.memberSlug === context.actor.memberId)) throw new Error("You can only copy builds to yourself (officers can copy to anyone).");
      const copy = copyBuild(source, parsed.memberSlug, memberName(context, source.memberSlug));
      const saved = await save(actor, copy);
      return show({ buildId: saved.id }, `Copied ${memberName(context, source.memberSlug)}'s **${source.name}**. Move level, EX and superawakening follow ${memberName(context, parsed.memberSlug)}'s roster.`);
    }
  }

  return { command, autocomplete, component, loadView, open, showRotation };
}

/** A PoMaTools link for the grid as the member plays it (empty progress follows their roster). */
function gridLinkOf(shown, roster) {
  if (!shown?.grid) return "";
  try {
    return pomaToolsLinkFor(shown.grid.kit.pair, shown.grid.cellIds, {
      ...(roster ? rosterProgress(roster) : {}), ...Object.fromEntries(Object.entries(shown.build).filter(([, v]) => v !== null)), moveLevel: shown.grid.moveLevel,
      potential: playedPotential(shown.build, roster),
    });
  } catch {
    return "";
  }
}

function copySources(context, view, builds) {
  return sortBuilds(builds).map((b) => ({
    build: b,
    owner: memberName(context, b.memberSlug),
    summary: [b.gridCellIds.length ? `${b.gridCellIds.length} grid cells` : "no grid", b.luckySkillId ? luckyName(view.luckySkills, b.luckySkillId) : "", gearText(b.gear) === "none" ? "" : "gear"].filter(Boolean).join(" · "),
  }));
}
