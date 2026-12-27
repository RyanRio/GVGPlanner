// Which team a run was played with, and with which rotation: the plan knows both, unless the run wasn't planned or somebody took another
// team. Then the card offers teams the player has, and the rotations saved for the one picked. Nobody has to answer.
import { ActionRowBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { isTeam, pairsKey, rotationsOfRun } from "../../shared/report-rotations.mjs";
import { fieldTeam } from "../../shared/team-fielding.mjs";
import { nameWithGuest } from "../../shared/guest-tag.mjs";
import { rotationVersions, sharedOf } from "../../shared/rotation-versions.mjs";
import { rotationNames } from "./battle-state.mjs";
import { tidy } from "./card-kit.mjs";
import { pairLabel, resolvePairRef } from "./pairs.mjs";

const MOST = 23;
export const OTHER_TEAM = "other", NO_TEAM = "unknown";

/** "Red (1996), Korrina, Dendra" */
export const teamText = (catalog, team) => team.map((id) => tidy(pairLabel(catalog, id).split(" & ")[0])).join(", ");

/** Saved rotations by their line, as rotationsOfRun wants them, with their names. */
export function knownRotations(titles) {
  const names = rotationNames(titles);
  return [...rotationVersions(titles)].flatMap(([key, versions]) => (versions[0].pairIds?.length ? [{ key, name: names.get(key) ?? "Untitled", pairIds: versions[0].pairIds, tickets: versions[0].tickets,
    ids: versions.map((v) => v.id), slot: versions[0].leaderSlot ?? null, leaderType: sharedOf(versions)?.leaderType ?? null }] : []));
}

/** Those that can be against a leader: its own, and the gym's for its type or for any. */
export const rotationsAgainst = (rotations, slot, weakness) => rotations.filter((r) => (r.leaderType ? r.leaderType === "any" || r.leaderType === weakness : r.slot === null || r.slot === slot));

/** Everything the menus need; null for what can't be read, so a report never waits for it. */
export async function loadRunTeams(backend, challengeId) {
  const ask = (name, ...args) => (backend[name] ? Promise.resolve().then(() => backend[name](...args)).catch(() => null) : null);
  const [templates, rosters, catalog, titles] = await Promise.all([ask("teams"), ask("rosters"), ask("pairCatalog"), ask("rotationTitles", challengeId)]);
  return { templates: templates ?? [], rosters: rosters ?? [], catalog: catalog ?? [], rotations: knownRotations(titles ?? []) };
}

/**
 * Teams the player can have used against a leader, the likeliest first: planned for them there, used there before, saved for its type, and those
 * of rotations against it (`rotations`: rotationsAgainst). Each: { team, name }.
 */
export function teamOptions({ templates, rosters, rotations }, { workspace, memberId, slot, weakness, purpose }) {
  const player = rosters.find((m) => m.id === memberId), found = new Map();
  const add = (team, name) => { if (isTeam(team) && !found.has(pairsKey(team))) found.set(pairsKey(team), { team, name }); };
  const has = (team) => !player?.pairs.length || team.every((id) => player.pairs.some((p) => p.pairId === id));
  const nameOf = (team) => templates.find((t) => t.slots?.length === 3 && t.slots.every((s) => [s.pairId, ...(s.alternates ?? [])].some((id) => team.includes(id))))?.name ?? "";
  for (const cell of workspace.cells) if (cell.leader_slot === slot) for (const a of cell.attempts) if (a.memberId === memberId && isTeam(a.team)) add(a.team, nameOf(a.team));
  for (const r of workspace.reports) if (r.leader_slot === slot && r.memberId === memberId && r.status !== "void" && isTeam(r.team)) add(r.team, nameOf(r.team));
  const fits = templates.filter((t) => t.purpose !== "cheer" && (!t.types?.length || t.types.includes(weakness))).sort((a, b) => Number(b.purpose === purpose) - Number(a.purpose === purpose) || Number(Boolean(b.types?.length)) - Number(Boolean(a.types?.length)));
  for (const t of fits) {
    if (!player?.pairs.length) add(t.slots.map((s) => s.pairId), t.name);
    else { const { status, pairIds } = fieldTeam(t, player); if (status === "full") add(pairIds, t.name); }
  }
  for (const r of rotations) if (r.leaderType !== "any" && has(r.pairIds)) add(r.pairIds, r.name);
  return [...found.values()].slice(0, MOST);
}

/** The menu of teams; `customId` takes the answer: the pair ids, OTHER_TEAM or NO_TEAM (readTeam). */
export function teamMenu(customId, options, team, catalog, { unknown = true } = {}) {
  const shown = isTeam(team) ? pairsKey(team) : null, listed = options.some((o) => pairsKey(o.team) === shown);
  // One that isn't in the list, such as a typed one, is shown in place of the question.
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder((shown && !listed ? `Team: ${teamText(catalog, team)}` : "Which team did you use?").slice(0, 150)).addOptions([
    ...options.map((o) => ({ label: (o.name || teamText(catalog, o.team)).slice(0, 100), ...(o.name ? { description: teamText(catalog, o.team).slice(0, 100) } : {}), value: o.team.join(","), default: pairsKey(o.team) === shown })),
    { label: "Another team", description: "Type its three pairs", value: OTHER_TEAM }, ...(unknown ? [{ label: "Not sure", value: NO_TEAM }] : []),
  ]));
}
/** What was picked: three pair ids, or [] for not sure. */
export const readTeam = (value) => { const team = String(value ?? "").split(","); return isTeam(team) ? team : []; };
export function teamModal(customId, team, catalog) {
  return new ModalBuilder().setCustomId(customId).setTitle("The team you used").addComponents([0, 1, 2].map((i) => {
    const input = new TextInputBuilder().setCustomId(`pair${i}`).setLabel(`Pair ${i + 1}`).setPlaceholder("e.g. Red (1996), or Korrina Lucario").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100);
    const label = team?.[i] ? tidy(pairLabel(catalog, team[i])).slice(0, 100) : "";
    if (label) input.setValue(label);
    return new ActionRowBuilder().addComponents(input);
  }));
}
/** Three pair ids. Names are matched like everywhere in the bot, and one that fits several is refused with what it could be. */
export function readTeamModal(fields, catalog) {
  const team = [0, 1, 2].map((i) => resolvePairRef(catalog, fields.getTextInputValue(`pair${i}`)).id);
  if (!isTeam(team)) throw new Error("A team is three different pairs. Nothing changed, so open the menu and try again.");
  return team;
}

/** Puts what the menus need on a draft; again when another attempt is picked. */
export function askTeam(draft, known, context, workspace) {
  const { leaderSlot: slot } = draft.run, weakness = context.challenge.leaders?.find((l) => l.slot === slot)?.weakness ?? "";
  draft.known = { ...known, rotations: rotationsAgainst(known.rotations, slot, weakness) };
  draft.teamChoices = teamOptions(draft.known, { workspace, memberId: draft.memberId, slot, weakness, purpose: chosen(draft)?.purpose ?? draft.purpose ?? "attack" });
  return draft;
}

/* ---------- the draft of a run ---------- */
const chosen = (draft) => draft.choices.find((c) => c.id === draft.attemptId)?.attempt ?? null;
/** Said on the card, else the planned one. */
export const teamOf = (draft) => draft.team ?? chosen(draft)?.team ?? [];
/** The rotations it can have been; the one said on the card first. */
export const rotationsOf = (draft) => rotationsOfRun({ team: teamOf(draft), tickets: draft.run.tickets ?? chosen(draft)?.tickets ?? null, rotationSimulationId: draft.rotationId ?? null }, chosen(draft), draft.known?.rotations ?? []);
/** Whether the plan or the player says which one it was, so nobody has to be asked. */
const sure = (draft, [first]) => Boolean(first) && (first.key === chosen(draft)?.play?.rotation || Boolean(draft.rotationId && first.ids.includes(draft.rotationId)));
export function rotationLine(draft) {
  const found = rotationsOf(draft);
  if (!isTeam(teamOf(draft)) || !draft.known?.rotations.length) return "";
  return !found.length ? "No saved rotation for this team with these tickets yet" : found.length === 1 || sure(draft, found) ? `Rotation: ${found[0].name}` : `One of ${found.length} rotations, pick it below if you know`;
}
/** Only when several fit and the plan doesn't say which. */
export function rotationMenu(customId, draft) {
  const found = rotationsOf(draft), meant = chosen(draft)?.play?.rotation;
  if (found.length < 2 || found.some((r) => r.key === meant)) return null;
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder("Which rotation was it?").addOptions([
    ...found.slice(0, 24).map((r) => ({ label: nameWithGuest(r).slice(0, 100), value: r.ids[0], default: Boolean(draft.rotationId && r.ids.includes(draft.rotationId)) })), { label: "Not sure", value: NO_TEAM, default: false }]));
}
