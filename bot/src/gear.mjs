// /gvg gear: a member's gear sets (three pieces their team shares; BattlePlanner docs/GEAR.md) and which set they use
// for each team. Same data and rules as the planner's Teams › Gear (gym_member_gear_sets, gym_member_team_gear):
// members change their own, officers anyone's (checked again in the database, migration 20261214050000).
//
// Skill gear themes, stats and effects are entered with the slash command (autocomplete for themes, effects and
// feathers; Discord select menus hold only 25 options); the card has a type-gear select per slot, a Stats modal and
// buttons. Custom ids are `gvgg1:<action>:<ref>[:<more>]`, ref = a set id or a member slug, so cards survive restarts.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from "discord.js";
import {
  GEAR_SLOTS, GEAR_TYPE_NAMES, emptyGearSlots, gearChoiceText, gearSetLines, gearSetProblems, gearStatsText, gearTypeId,
  newGearSet, parseGearStats, resolvedGearText, teamAttackTypeId, teamGearChoice,
} from "../../shared/gear-sets.mjs";
import { gearText, hasGear } from "../../shared/member-builds.mjs";
import { targetMember } from "./builds.mjs";
import { memberName } from "./domain.mjs";
import { pairLabel } from "./pairs.mjs";

export const GEAR_PREFIX = "gvgg1:";
const COLOR = 0xfee75c;
const PAGE = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function gearCustomId(action, ...parts) {
  const id = [`${GEAR_PREFIX}${action}`, ...parts].join(":");
  if (id.length > 100) throw new Error("That id is too long for a Discord button.");
  return id;
}
export function parseGearCustomId(customId) {
  if (!String(customId ?? "").startsWith(GEAR_PREFIX)) return null;
  const [action, ...parts] = customId.slice(GEAR_PREFIX.length).split(":");
  return action ? { action, parts } : null;
}

/* ---------------- Pure: names ↔ catalog ids ---------------- */

const norm = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/↑/g, " up ").replace(/[^a-z0-9%]+/g, " ").trim();
const splitList = (text) => String(text ?? "").split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);

/** "Fire, Kanto" → theme ids (by id or exact name). */
export function resolveThemes(catalog, text) {
  const themes = Object.values(catalog.skillGear.themes);
  return [...new Set(splitList(text).map((part) => {
    const t = themes.find((x) => String(x.themeId) === part) ?? themes.find((x) => norm(x.name) === norm(part));
    if (!t) throw new Error(`No skill gear theme "${part}". Pick themes from the list.`);
    return t.themeId;
  }))];
}
/** "30010103, Fire Moves ↑ 3%" → effect ids (by id or exact name). */
export function resolveEffects(catalog, text) {
  const effects = Object.values(catalog.skillGear.effects);
  // A piece can roll the same effect more than once, and every one counts.
  return splitList(text).map((part) => {
    const e = effects.find((x) => String(x.passiveSkillId) === part) ?? effects.find((x) => norm(x.name) === norm(part));
    if (!e) throw new Error(`No skill gear effect "${part}". Pick effects from the list.`);
    return e.passiveSkillId;
  });
}
export function resolveFeather(catalog, text) {
  const t = String(text ?? "").trim();
  if (!t || t === "-") return null;
  const f = catalog.skillGear.feathers.find((x) => x.itemId === t) ?? catalog.skillGear.feathers.find((x) => norm(x.name) === norm(t));
  if (!f) throw new Error(`No skill feather "${t}".`);
  return f.itemId;
}

/** Autocomplete for a comma list: keeps the entries before the last, completes the last. `entries` [{ name, value }]. */
function listChoices(typed, entries, { label = (e) => e.name, repeat = false } = {}) {
  const parts = String(typed ?? "").split(",");
  const last = norm(parts.pop());
  const before = parts.map((p) => p.trim()).filter(Boolean);
  const tokens = last.split(" ").filter(Boolean);
  return entries
    .filter((e) => (repeat || !before.includes(e.value)) && tokens.every((q) => norm(`${e.name} ${e.search ?? ""}`).includes(q)))
    .slice(0, 25)
    .map((e) => {
      const value = [...before, e.value].join(", ");
      const name = before.length ? `${label(e)} (+${before.length} before)` : label(e);
      return { name: name.slice(0, 100), value };
    })
    .filter((c) => c.value.length <= 100);
}
export const themeChoices = (catalog, typed) =>
  listChoices(typed, Object.values(catalog.skillGear.themes).map((t) => ({ name: t.name, value: t.name, search: t.category })),
    { label: (e) => `${e.name} · ${e.search}` });
/** Effect ids as values (names can be long); damage-reduction effects are marked as not modelled. */
export const effectChoices = (catalog, typed) =>
  listChoices(typed, Object.values(catalog.skillGear.effects).map((e) => ({ name: e.name, value: String(e.passiveSkillId), search: `${e.family} ${e.description}`, family: e.family })),
    { label: (e) => `${e.name}${e.family === "damageReduction" ? " (DR, not modelled)" : ""}`, repeat: true });
export const featherChoices = (catalog, typed) =>
  listChoices(typed, catalog.skillGear.feathers.map((f) => ({ name: f.name, value: f.itemId, search: f.kind })));

/** Slash options (slot, kind, type, themes, stats, effects, feather) applied to a set's slots. Returns { slots, changes }. */
export function applySlotOptions(set, options, catalog) {
  const touches = ["kind", "type", "themes", "stats", "effects", "feather"].filter((k) => options[k] !== undefined && options[k] !== null);
  if (!touches.length) return { slots: set.slots, changes: [] };
  const slot = options.slot;
  if (!GEAR_SLOTS.includes(slot)) throw new Error("Say which piece to change with slot: (Bandana, Bracelet or Pin).");
  const current = set.slots[slot];
  let kind = options.kind ?? (options.type !== undefined ? "type" : ["themes", "stats", "effects", "feather"].some((k) => options[k] !== undefined) ? "skill" : current?.kind);
  let piece;
  if (kind === "empty") piece = null;
  else if (kind === "type") {
    if (["themes", "stats", "effects", "feather"].some((k) => options[k] !== undefined)) throw new Error("Themes, stats, effects and feathers are for skill gear (kind: skill).");
    const t = options.type ?? (current?.kind === "type" ? (current.typeId ? GEAR_TYPE_NAMES[current.typeId - 1] : "team") : "team");
    piece = { kind: "type", typeId: t === "team" ? null : gearTypeId(t) };
    if (t !== "team" && !piece.typeId) throw new Error(`Unknown type "${t}".`);
  } else if (kind === "skill") {
    if (options.type !== undefined) throw new Error("type: is for type gear (kind: type).");
    if (!catalog) throw new Error("Skill gear needs the gear catalog on the bot host (npm.cmd run battle:data).");
    const base = current?.kind === "skill" ? current : { kind: "skill", featherId: null, themeIds: [], stats: [], effectIds: [] };
    piece = {
      ...base,
      ...(options.feather !== undefined ? { featherId: resolveFeather(catalog, options.feather) } : {}),
      ...(options.themes !== undefined ? { themeIds: resolveThemes(catalog, options.themes) } : {}),
      ...(options.stats !== undefined ? { stats: String(options.stats).trim() === "-" ? [] : parseGearStats(options.stats) } : {}),
      ...(options.effects !== undefined ? { effectIds: String(options.effects).trim() === "-" ? [] : resolveEffects(catalog, options.effects) } : {}),
    };
  } else throw new Error("kind: must be type, skill or empty.");
  return { slots: { ...set.slots, [slot]: piece }, changes: [`${slot} changed`] };
}

/* ---------------- Gear text for build and team cards ---------------- */

/**
 * What a pair gets from a gear set, as one line ("Atk +80 · Sp. Atk +30 · moves +3% physical"), or a reason it can't
 * be computed here. `tools` is battle.gear() (or an Error).
 */
export function pairGearLine(tools, set, pairId, attackTypeId) {
  if (tools instanceof Error || !tools) return `totals not computed: ${tools?.message ?? "no gear catalog"}`;
  const ref = tools.pairRef(pairId);
  if (!ref) return "totals not computed: no battle data for this pair";
  const problems = tools.teamGearSetProblems(tools.catalog, set.slots);
  if (problems.length) return `set has problems: ${problems.slice(0, 2).join(" ")}`;
  return resolvedGearText(tools.resolvePairGear(tools.catalog, set.slots, ref, { attackTypeId }), tools.gearConditionText);
}

/** Build card lines: the member's default set for this pair, other sets chosen for teams, and the manual numbers. */
export function buildGearLines({ tools, sets, choices, pairId, build }) {
  const lines = [];
  const def = sets.find((s) => s.isDefault);
  if (def) lines.push(`Gear set (default) "${def.name}": ${pairGearLine(tools, def, pairId, null)}`);
  const teamSets = [...new Set(choices.filter((c) => c.gearSetId && c.gearSetId !== def?.id).map((c) => c.gearSetId))];
  for (const id of teamSets.slice(0, 3)) {
    const set = sets.find((s) => s.id === id);
    if (set) lines.push(`Gear set "${set.name}" (chosen for some teams): ${pairGearLine(tools, set, pairId, null)}`);
  }
  const manual = build && hasGear(build.gear) ? gearText(build.gear) : "none";
  if (manual !== "none") lines.push(`Manual gear numbers (used where no gear set applies${def ? ": teams set to manual" : ""}): ${manual}`);
  else if (!sets.length) lines.push("Gear: the gym's default for each team. `/gvg gear` saves your own.");
  if (sets.length && !def) lines.push("No default gear set: teams without their own choice use the manual numbers, else the gym's default gear for the team.");
  return lines;
}

/** The member's gear for a team, the gym's default included. Manual numbers in their builds aren't read here. */
const choiceForTeam = ({ tools, sets, choices, memberSlug }, team) =>
  teamGearChoice({ team, sets, choices, memberSlug, pairTypeId: (id) => (tools && !(tools instanceof Error) ? tools.pairRef(id)?.typeId ?? null : null) });

/** Team card lines: which gear the member uses for this team and what each pair gets. */
export function teamGearLines({ tools, sets, choices, memberSlug, memberName, team, catalog }) {
  const choice = choiceForTeam({ tools, sets, choices, memberSlug }, team);
  const lines = [`**${memberName}'s gear:** ${gearChoiceText(choice)}`];
  if (choice.kind === "set") {
    const type = teamAttackTypeId(team);
    const each = team.slots.map((s) => ({ name: pairLabel(catalog, s.pairId), gets: pairGearLine(tools, choice.set, s.pairId, type) }));
    if (each.length > 1 && each.every((e) => e.gets === each[0].gets)) lines.push(`· Each pair: ${each[0].gets}`);
    else lines.push(...each.map((e) => `· ${e.name}: ${e.gets}`));
    if (!type && GEAR_SLOTS.some((slot) => choice.set.slots[slot]?.kind === "type" && choice.set.slots[slot].typeId === null))
      lines.push("· Type gear of the team's type counts the battle's weakness type in the damage check (this team has no single type).");
  }
  return lines;
}

/* ---------------- Cards ---------------- */

const button = (action, ref, label, style = ButtonStyle.Secondary, disabled = false, ...more) =>
  new ButtonBuilder().setCustomId(gearCustomId(action, ref, ...more)).setLabel(label).setStyle(style).setDisabled(disabled);

export function gearDescription(view) {
  const s = view.set;
  const used = view.choices.filter((c) => c.gearSetId === s.id).map((c) => view.teams.find((t) => t.id === c.teamId)?.name).filter(Boolean);
  const manual = view.choices.filter((c) => c.gearSetId === null).map((c) => view.teams.find((t) => t.id === c.teamId)?.name).filter(Boolean);
  const lines = [
    `**${s.name}**${s.isDefault ? " ★ default" : ""} · ${view.memberName}${view.isMe ? " (you)" : ""}`,
    ...gearSetLines(s, view.catalog),
    used.length ? `Chosen for: ${used.slice(0, 15).join(", ")}${used.length > 15 ? ", …" : ""}` : "Not chosen for a team yet.",
  ];
  if (s.isDefault) lines.push("Default: used for every team without its own choice.");
  if (manual.length) lines.push(`Manual numbers for: ${manual.slice(0, 10).join(", ")}`);
  if (s.notes) lines.push(`Notes: ${s.notes}`);
  if (view.problems?.length) lines.push(`⚠ ${view.problems.slice(0, 4).join(" ")}`);
  lines.push("Type gear is 3★ Lv 15. Set skill gear with `/gvg gear set:… slot:… themes:… stats:… effects:…`.");
  return lines.join("\n").slice(0, 4000);
}

function slotSelect(set, slot) {
  const piece = set.slots[slot];
  const current = !piece ? "empty" : piece.kind === "skill" ? "skill" : piece.typeId ? String(piece.typeId) : "team";
  const options = [
    { label: `${slot}: empty`, value: "empty" },
    ...(piece?.kind === "skill" ? [{ label: `${slot}: skill gear (keep)`, value: "skill" }] : []),
    { label: `${slot}: type gear of the team's type`, value: "team" },
    ...GEAR_TYPE_NAMES.map((t, i) => ({ label: `${slot}: 3★ ${t} type gear`, value: String(i + 1) })),
  ].map((o) => ({ ...o, default: o.value === current }));
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(gearCustomId("slot", set.id, slot)).setPlaceholder(`${slot}`).addOptions(options.slice(0, 25)),
  );
}

export function gearCard(view, notice = "") {
  const s = view.set;
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(`Gear: ${s.name}`.slice(0, 256)).setDescription(gearDescription(view));
  const rows = [];
  if (view.canEdit) {
    for (const slot of GEAR_SLOTS) rows.push(slotSelect(s, slot));
    rows.push(new ActionRowBuilder().addComponents(
      button("stats", s.id, "Stats"),
      button("notes", s.id, "Name & notes"),
      button("def", s.id, s.isDefault ? "Unset default" : "Make default"),
      button("teams", s.id, "Teams…", ButtonStyle.Secondary, false, "0"),
      button("del", s.id, "Delete", ButtonStyle.Danger),
    ));
  }
  const tail = [];
  if (view.canEdit) tail.push(button("new", view.memberSlug, "New set", ButtonStyle.Primary));
  tail.push(button("list", view.memberSlug, "All sets"));
  rows.push(new ActionRowBuilder().addComponents(...tail));
  return { content: notice.slice(0, 1900), embeds: [embed], components: rows.slice(0, 5), allowedMentions: { parse: [] } };
}

export function gearListCard(view, notice = "") {
  const rows = [];
  if (view.sets.length)
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(gearCustomId("open", view.memberSlug)).setPlaceholder("Open a gear set")
        .addOptions(view.sets.slice(0, 25).map((s) => ({ label: `${s.isDefault ? "★ " : ""}${s.name}`.slice(0, 100), description: gearSetLines(s, view.catalog).join(" | ").slice(0, 100), value: s.id }))),
    ));
  if (view.canEdit) rows.push(new ActionRowBuilder().addComponents(button("new", view.memberSlug, "New set", ButtonStyle.Primary)));
  const text = view.sets.length
    ? `**${view.memberName}'s gear sets** (${view.sets.length}). ★ = default for teams without their own choice.`
    : `${view.memberName} has no gear sets yet, so the gym's default gear for each team counts. **New set** saves the Bandana, Bracelet and Pin you really use.`;
  return { content: [notice, text].filter(Boolean).join("\n").slice(0, 1900), embeds: [], components: rows, allowedMentions: { parse: [] } };
}

/** Teams, 25 a page: pick one to choose this member's gear for it. */
export function teamPickCard(view, page = 0) {
  const pages = Math.max(1, Math.ceil(view.teams.length / PAGE));
  const p = Math.min(Math.max(0, page), pages - 1);
  const shown = view.teams.slice(p * PAGE, p * PAGE + PAGE);
  const rows = [];
  const describe = (t) => gearChoiceText(choiceForTeam(view, t));
  if (shown.length)
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(gearCustomId("team", view.set.id)).setPlaceholder("Pick a team")
        .addOptions(shown.map((t) => ({ label: t.name.slice(0, 100), description: describe(t).slice(0, 100), value: t.id }))),
    ));
  const nav = [button("show", view.set.id, "Back")];
  if (pages > 1) nav.push(button("teams", view.set.id, "Previous", ButtonStyle.Secondary, p === 0, String(p - 1)), button("teams", view.set.id, "Next", ButtonStyle.Secondary, p >= pages - 1, String(p + 1)));
  rows.push(new ActionRowBuilder().addComponents(...nav));
  return { content: `Which team should use **${view.set.name}**?${pages > 1 ? ` Page ${p + 1} of ${pages}.` : ""}`, embeds: [], components: rows, allowedMentions: { parse: [] } };
}

export function teamChoiceCard(view, team) {
  const def = view.sets.find((s) => s.isDefault);
  return {
    content: `**${team.name}** for ${view.memberName}: now ${gearChoiceText(choiceForTeam(view, team))}.`,
    embeds: [], allowedMentions: { parse: [] },
    components: [
      new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(gearCustomId("tch", view.set.id, team.id)).setPlaceholder("Gear for this team")
        .addOptions([
          { label: `Use ${view.set.name}`.slice(0, 100), value: "set" },
          { label: `Automatic (${def ? `${def.name} if it suits, else ` : ""}the gym's default)`.slice(0, 100), value: "default" },
          { label: "Manual numbers from the builds", value: "manual" },
        ])),
      new ActionRowBuilder().addComponents(button("teams", view.set.id, "Back", ButtonStyle.Secondary, false, "0")),
    ],
  };
}

const input = (id, label, { value = "", placeholder = "", required = false, max = 100, paragraph = false } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(required).setMaxLength(max);
  if (value) t.setValue(String(value).slice(0, max));
  if (placeholder) t.setPlaceholder(placeholder.slice(0, 100));
  return new ActionRowBuilder().addComponents(t);
};
export function statsModal(set) {
  return new ModalBuilder().setCustomId(gearCustomId("statsm", set.id)).setTitle(`Stats: ${set.name}`.slice(0, 45)).addComponents(
    ...GEAR_SLOTS.map((slot) => input(slot, `${slot} skill gear stats`, {
      value: set.slots[slot]?.kind === "skill" ? gearStatsText(set.slots[slot].stats) : "",
      placeholder: set.slots[slot]?.kind === "skill" ? "e.g. Atk 80, HP 10 (multiples of 5)" : "not skill gear", max: 60,
    })),
  );
}
export function notesModal(set) {
  return new ModalBuilder().setCustomId(gearCustomId("notesm", set.id)).setTitle("Name & notes").addComponents(
    input("name", "Gear set name", { value: set.name, required: true, max: 60 }),
    input("notes", "Notes", { value: set.notes, max: 500, paragraph: true }),
  );
}
export function newSetModal(memberSlug) {
  return new ModalBuilder().setCustomId(gearCustomId("newm", memberSlug)).setTitle("New gear set").addComponents(input("name", "Gear set name", { value: "My gear", required: true, max: 60 }));
}

/** Stats modal values → slots (blank on a skill piece = no stats; text on a non-skill slot is refused). */
export function statsFromModal(set, values) {
  const slots = { ...set.slots };
  for (const slot of GEAR_SLOTS) {
    const text = String(values[slot] ?? "").trim();
    const piece = slots[slot];
    if (piece?.kind !== "skill") {
      if (text) throw new Error(`${slot} isn't skill gear: make it skill gear first with /gvg gear slot:${slot} kind:skill themes:…`);
      continue;
    }
    slots[slot] = { ...piece, stats: parseGearStats(text) };
  }
  return slots;
}

/* ---------------- Flow ---------------- */

export function createGearFlow({ backend, battle }) {
  const tools = async () => { try { return await battle.gear(); } catch (error) { return error instanceof Error ? error : new Error(String(error)); } };

  async function loadView(context, memberSlug, setId = null) {
    const [{ sets, choices }, teams, t] = await Promise.all([backend.gearFor(memberSlug), backend.teamLibrary(), tools()]);
    const set = setId ? sets.find((s) => s.id === setId) ?? null : null;
    const catalog = t instanceof Error ? null : t.catalog;
    return {
      memberSlug, memberName: memberName(context, memberSlug), isMe: memberSlug === context.actor.memberId,
      canEdit: Boolean(context.actor.officer) || memberSlug === context.actor.memberId,
      sets: [...sets].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name)),
      choices, teams, set, catalog, tools: t,
      problems: set && !(t instanceof Error) ? t.teamGearSetProblems(t.catalog, set.slots) : [],
    };
  }

  async function save(actor, set, t) {
    const problems = [...gearSetProblems(set), ...(t instanceof Error ? [] : t.teamGearSetProblems(t.catalog, set.slots))];
    if (problems.length) throw new Error(problems.join(" "));
    return backend.saveGearSet(actor, set);
  }

  function findSet(sets, ref) {
    const text = String(ref ?? "").trim();
    const set = sets.find((s) => s.id === text) ?? sets.find((s) => s.name.toLowerCase() === text.toLowerCase());
    if (!set) throw new Error(`No gear set "${text}". Pick one from the list (or create one with new:).`);
    return set;
  }

  /** /gvg gear [set|new] [member] [slot kind type themes stats effects feather] [team] [default] [name] */
  async function command(interaction, context, options, actor) {
    const memberSlug = targetMember(context, options.member);
    let view = await loadView(context, memberSlug);
    const editing = ["new", "slot", "kind", "type", "themes", "stats", "effects", "feather", "team", "default", "name"].some((k) => options[k] !== undefined && options[k] !== null);
    if (!options.set && !options.new) {
      if (editing) throw new Error("Pick the gear set with set:, or create one with new:<name>.");
      await interaction.editReply(gearListCard(view));
      return;
    }
    if (editing && !view.canEdit) throw new Error("You can only change your own gear (officers can change anyone's).");
    const notes = [];
    let set = options.new
      ? { ...newGearSet(memberSlug, String(options.new).trim()), isDefault: view.sets.length === 0 }
      : findSet(view.sets, options.set);
    if (options.new) notes.push(`Created **${set.name}**${set.isDefault ? " (default)" : ""}.`);
    const catalog = view.tools instanceof Error ? null : view.tools.catalog;
    const applied = applySlotOptions(set, options, catalog);
    const renamed = options.name ? String(options.name).trim() : null;
    if (applied.changes.length || renamed || options.new) {
      set = { ...set, slots: applied.slots, ...(renamed ? { name: renamed } : {}), ...(options.new && options.default ? { isDefault: true } : {}) };
      set = await save(actor, set, view.tools);
      notes.push(...applied.changes, ...(renamed ? [`Renamed to **${set.name}**.`] : []));
    }
    if (!options.new && options.default !== undefined && options.default !== null) {
      set = await backend.setDefaultGearSet(actor, set.id, Boolean(options.default));
      notes.push(set.isDefault ? "Now the default set." : "No longer the default set.");
    }
    if (options.team) {
      const team = view.teams.find((t) => t.id === options.team) ?? view.teams.find((t) => t.name.toLowerCase() === String(options.team).toLowerCase());
      if (!team) throw new Error(`No saved team "${options.team}". Pick one from the list.`);
      await backend.setTeamGear(actor, memberSlug, team.id, "set", set.id);
      notes.push(`Used for **${team.name}**.`);
    }
    view = await loadView(context, memberSlug, set.id);
    await interaction.editReply(gearCard(view, notes.join(" ")));
  }

  async function autocomplete(interaction, context, focus, options) {
    const t = await tools();
    if (focus.name === "set") {
      let memberSlug = context.actor.memberId;
      try { if (options.member) memberSlug = targetMember(context, options.member); } catch {}
      if (!memberSlug) return [];
      const { sets } = await backend.gearFor(memberSlug);
      const q = String(focus.value ?? "").toLowerCase();
      return sets.filter((s) => s.name.toLowerCase().includes(q)).slice(0, 25).map((s) => ({ name: `${s.isDefault ? "★ " : ""}${s.name}`.slice(0, 100), value: s.id }));
    }
    if (focus.name === "team") {
      const q = String(focus.value ?? "").toLowerCase();
      return (await backend.teamLibrary()).filter((x) => x.name.toLowerCase().includes(q)).slice(0, 25).map((x) => ({ name: x.name.slice(0, 100), value: x.id }));
    }
    if (t instanceof Error) return [];
    if (focus.name === "themes") return themeChoices(t.catalog, focus.value);
    if (focus.name === "effects") return effectChoices(t.catalog, focus.value);
    if (focus.name === "feather") return featherChoices(t.catalog, focus.value);
    return [];
  }

  async function component(interaction, { context: getContext, actor }) {
    const parsed = parseGearCustomId(interaction.customId);
    if (!parsed) throw new Error("This card is from an older version of the bot. Run /gvg gear again.");
    const { action, parts } = parsed;
    const ref = parts[0];
    const setRef = async () => {
      if (!UUID.test(ref ?? "")) throw new Error("This card is from an older version of the bot. Run /gvg gear again.");
      const set = await backend.gearSet(ref);
      if (!set) throw new Error("That gear set no longer exists. Run /gvg gear again.");
      return set;
    };
    // Modals must open within 3 seconds.
    if (action === "stats" || action === "notes") {
      const set = await setRef();
      await interaction.showModal(action === "stats" ? statsModal(set) : notesModal(set));
      return;
    }
    if (action === "new") {
      await interaction.showModal(newSetModal(ref));
      return;
    }
    await interaction.deferUpdate();
    const context = await getContext();
    const editable = (view) => {
      if (!view.canEdit) throw new Error("You can only change your own gear (officers can change anyone's).");
      return view;
    };
    const forSet = async () => {
      const set = await setRef();
      const view = await loadView(context, set.memberSlug, set.id);
      if (!view.set) throw new Error("That gear set no longer exists. Run /gvg gear again.");
      return view;
    };
    const show = async (memberSlug, setId, notice = "") => {
      const view = await loadView(context, memberSlug, setId);
      await interaction.editReply(view.set ? gearCard(view, notice) : gearListCard(view, notice));
    };
    switch (action) {
      case "show": {
        const view = await forSet();
        await interaction.editReply(gearCard(view));
        return;
      }
      case "list":
        return show(ref, null);
      case "open": {
        const set = await backend.gearSet(interaction.values?.[0]);
        if (!set) return show(ref, null, "That gear set no longer exists.");
        return show(set.memberSlug, set.id);
      }
      case "slot": {
        const view = editable(await forSet());
        const slot = parts[1];
        if (!GEAR_SLOTS.includes(slot)) throw new Error("Unknown gear slot.");
        const value = interaction.values?.[0];
        if (value === "skill") return show(view.memberSlug, view.set.id);
        const piece = value === "empty" ? null : { kind: "type", typeId: value === "team" ? null : Number(value) };
        const saved = await save(actor, { ...view.set, slots: { ...emptyGearSlots(), ...view.set.slots, [slot]: piece } }, view.tools);
        return show(view.memberSlug, saved.id, `${slot}: ${piece ? `3★ ${piece.typeId ? GEAR_TYPE_NAMES[piece.typeId - 1] : "team's type"} type gear` : "empty"}.`);
      }
      case "statsm": {
        const view = editable(await forSet());
        const values = Object.fromEntries(GEAR_SLOTS.map((slot) => [slot, interaction.fields.getTextInputValue(slot)]));
        const saved = await save(actor, { ...view.set, slots: statsFromModal(view.set, values) }, view.tools);
        return show(view.memberSlug, saved.id, "Saved stats.");
      }
      case "notesm": {
        const view = editable(await forSet());
        const saved = await save(actor, { ...view.set, name: interaction.fields.getTextInputValue("name").trim(), notes: interaction.fields.getTextInputValue("notes").trim() }, view.tools);
        return show(view.memberSlug, saved.id, "Saved.");
      }
      case "newm": {
        const view = editable(await loadView(context, ref));
        const saved = await save(actor, { ...newGearSet(ref, interaction.fields.getTextInputValue("name").trim()), isDefault: view.sets.length === 0 }, view.tools);
        return show(ref, saved.id, `Created **${saved.name}**${saved.isDefault ? " (default)" : ""}. Pick type gear below; set skill gear with /gvg gear set:${saved.name} slot:… themes:…`);
      }
      case "def": {
        const view = editable(await forSet());
        const saved = await backend.setDefaultGearSet(actor, view.set.id, !view.set.isDefault);
        return show(view.memberSlug, saved.id, saved.isDefault ? "Now the default set." : "No longer the default set.");
      }
      case "teams": {
        const view = editable(await forSet());
        await interaction.editReply(teamPickCard(view, Number(parts[1]) || 0));
        return;
      }
      case "team": {
        const view = editable(await forSet());
        const team = view.teams.find((t) => t.id === interaction.values?.[0]);
        if (!team) throw new Error("That team no longer exists.");
        await interaction.editReply(teamChoiceCard(view, team));
        return;
      }
      case "tch": {
        const view = editable(await forSet());
        const team = view.teams.find((t) => t.id === parts[1]);
        if (!team) throw new Error("That team no longer exists.");
        const choice = interaction.values?.[0];
        await backend.setTeamGear(actor, view.memberSlug, team.id, choice, choice === "set" ? view.set.id : null);
        return show(view.memberSlug, view.set.id, `**${team.name}**: ${choice === "set" ? `uses ${view.set.name}` : choice === "manual" ? "uses the builds' manual gear numbers" : "uses the default set"}.`);
      }
      case "del": {
        const view = editable(await forSet());
        await interaction.editReply({
          content: `Delete gear set **${view.set.name}** of ${view.memberName}? Teams that used it fall back to the default set.`, embeds: [], allowedMentions: { parse: [] },
          components: [new ActionRowBuilder().addComponents(button("delok", view.set.id, "Delete", ButtonStyle.Danger), button("show", view.set.id, "Keep it"))],
        });
        return;
      }
      case "delok": {
        const set = await backend.gearSet(ref);
        if (!set) {
          await interaction.editReply({ content: "Already deleted. Run /gvg gear again.", embeds: [], components: [] });
          return;
        }
        editable(await loadView(context, set.memberSlug));
        await backend.deleteGearSet(actor, set.id);
        return show(set.memberSlug, null, `Deleted **${set.name}**.`);
      }
      default:
        throw new Error("This card is from an older version of the bot. Run /gvg gear again.");
    }
  }

  return { command, autocomplete, component, loadView, tools };
}
