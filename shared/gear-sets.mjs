// Gear sets (gym_member_gear_sets) and which one a member uses for a team (gym_member_team_gear): the pure parts shared
// by the planner (Teams › Gear, damage check, simulator) and the Discord bot (/gvg gear). No Supabase, no engine.
// The gear math (what a pair gets, which effects apply to an action) is BattlePlanner's src/engine/gear.ts; the
// catalog labels used here come from BattlePlanner's gear catalog (public/battle-data/gear-catalog.json).
//
// A set's slots: { Bandana, Bracelet, Pin }, each null, { kind: "type", typeId } (1–18, or null = the team's attack
// type; always 3★ Lv 15) or { kind: "skill", featherId?, themeIds[1–3], stats[{ stat, value }] (≤3), effectIds[≤3] }.

export const GEAR_SLOTS = ["Bandana", "Bracelet", "Pin"];
export const GEAR_TYPE_NAMES = ["Normal", "Fire", "Water", "Electric", "Grass", "Ice", "Fighting", "Poison", "Ground", "Flying",
  "Psychic", "Bug", "Rock", "Ghost", "Dragon", "Dark", "Steel", "Fairy"];
export const GEAR_STATS = [
  { key: "attack", label: "Atk" }, { key: "specialAttack", label: "Sp. Atk" }, { key: "hp", label: "HP" },
  { key: "defense", label: "Def" }, { key: "specialDefense", label: "Sp. Def" }, { key: "speed", label: "Speed" },
];
/** Stats the damage engine uses; the rest are stored and shown but don't change damage. */
export const ENGINE_GEAR_STATS = ["attack", "specialAttack"];
const STAT_LABEL = Object.fromEntries(GEAR_STATS.map((s) => [s.key, s.label]));
export const gearStatLabel = (stat) => STAT_LABEL[stat] ?? stat;
export const gearTypeName = (typeId) => GEAR_TYPE_NAMES[typeId - 1] ?? `type ${typeId}`;
/** Engine type id (1–18) of a type name, or null. */
export const gearTypeId = (name) => {
  const i = GEAR_TYPE_NAMES.findIndex((t) => t.toLowerCase() === String(name ?? "").trim().toLowerCase());
  return i < 0 ? null : i + 1;
};

export const emptyGearSlots = () => ({ Bandana: null, Bracelet: null, Pin: null });

const ints = (list) => (Array.isArray(list) ? list.map(Number).filter((n) => Number.isFinite(n)) : []);
/** A stored or partial piece in the canonical shape; anything unreadable becomes an empty slot. */
export function normalizeGearPiece(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.kind === "type") {
    const t = raw.typeId === null || raw.typeId === undefined ? null : Number(raw.typeId);
    return { kind: "type", typeId: Number.isInteger(t) && t >= 1 && t <= 18 ? t : null };
  }
  if (raw.kind === "skill") {
    return {
      kind: "skill", featherId: raw.featherId ? String(raw.featherId) : null, themeIds: ints(raw.themeIds),
      stats: (Array.isArray(raw.stats) ? raw.stats : []).filter((s) => s && STAT_LABEL[s.stat]).map((s) => ({ stat: s.stat, value: Number(s.value) || 0 })),
      effectIds: ints(raw.effectIds),
    };
  }
  return null;
}
export const normalizeGearSlots = (raw) => Object.fromEntries(GEAR_SLOTS.map((slot) => [slot, normalizeGearPiece(raw?.[slot])]));

export function newGearSet(memberSlug, name = "My gear") {
  return { id: crypto.randomUUID(), memberSlug, name, isDefault: false, slots: emptyGearSlots(), notes: "" };
}
export function copyGearSet(source, memberSlug, sourceOwner) {
  return { ...source, id: crypto.randomUUID(), memberSlug, isDefault: false, name: `${source.name} (from ${sourceOwner})`.slice(0, 60), slots: normalizeGearSlots(source.slots) };
}

/** Problems the database also refuses (shape only); catalog checks are BattlePlanner's teamGearSetProblems. */
export function gearSetProblems(set) {
  const out = [];
  if (!String(set.name ?? "").trim() || set.name.length > 60) out.push("Name is required (up to 60 characters).");
  if (String(set.notes ?? "").length > 500) out.push("Notes are up to 500 characters.");
  for (const slot of GEAR_SLOTS) {
    const p = set.slots?.[slot];
    if (p?.kind !== "skill") continue;
    if (p.themeIds.length < 1 || p.themeIds.length > 3) out.push(`${slot}: pick 1–3 themes.`);
    if (p.stats.length > 3) out.push(`${slot}: up to 3 stats.`);
    if (p.effectIds.length > 3) out.push(`${slot}: up to 3 effects.`);
    for (const s of p.stats) if (!Number.isInteger(s.value) || s.value % 5 !== 0 || s.value < 5 || s.value > 100) out.push(`${slot}: ${gearStatLabel(s.stat)} must be a multiple of 5.`);
  }
  return out;
}

/**
 * The gear a member uses for a team: their choice for that team (a set, or `gearSetId: null` = the builds' manual
 * numbers), else their default set, else the builds' manual numbers.
 * → { kind: "set", set, via: "team" | "default" } | { kind: "manual", via: "team" | "none" }
 */
export function gearChoiceFor({ sets, choices, memberSlug, teamId }) {
  const own = sets.filter((s) => s.memberSlug === memberSlug);
  const choice = teamId ? choices.find((c) => c.memberSlug === memberSlug && c.teamId === teamId) : undefined;
  if (choice) {
    if (choice.gearSetId === null) return { kind: "manual", via: "team" };
    const set = own.find((s) => s.id === choice.gearSetId);
    if (set) return { kind: "set", set, via: "team" };
  }
  const fallback = own.find((s) => s.isDefault);
  return fallback ? { kind: "set", set: fallback, via: "default" } : { kind: "manual", via: "none" };
}

/** "set "Fire" (chosen for this team)" etc. */
export function gearChoiceText(choice) {
  if (choice.kind === "set") return `gear set "${choice.set.name}" (${choice.via === "team" ? "chosen for this team" : "default set"})`;
  return choice.via === "team" ? "the builds' manual gear numbers (chosen for this team)" : "the builds' manual gear numbers (no gear set)";
}

/**
 * Pieces of a set that don't suit a team's pairs ({ typeId, themeIds? }): type gear of a type no pair has (everyone gets
 * the 50% mismatch rate, BattlePlanner docs/GEAR.md), and skill gear whose themes no pair has (it does nothing). Type gear
 * of "the team's type" isn't judged, nor skill gear when a pair's themes aren't known.
 */
export function gearMisfits(set, pairs) {
  return GEAR_SLOTS.flatMap((slot) => {
    const p = set.slots?.[slot];
    if (p?.kind === "type" && p.typeId && !pairs.some((x) => x.typeId === p.typeId)) return [{ slot, reason: "type", typeId: p.typeId }];
    if (p?.kind === "skill" && pairs.every((x) => x.themeIds) && !pairs.some((x) => x.themeIds.some((id) => p.themeIds.includes(id)))) return [{ slot, reason: "theme" }];
    return [];
  });
}

/** A team template's attack type id for "the team's type" type gear: its only type, else null. */
export const teamAttackTypeId = (team) => (team?.types?.length === 1 ? gearTypeId(team.types[0]) : null);

/** "Atk 80, HP 10" / "spa 60" → [{ stat, value }] (blank → []). Throws on an unknown stat or a non-number. */
export function parseGearStats(text) {
  const alias = { atk: "attack", attack: "attack", spa: "specialAttack", spatk: "specialAttack", "sp.atk": "specialAttack", specialattack: "specialAttack",
    hp: "hp", def: "defense", defense: "defense", spd: "specialDefense", spdef: "specialDefense", "sp.def": "specialDefense", specialdefense: "specialDefense",
    spe: "speed", speed: "speed" };
  return String(text ?? "").split(/[,;\n]/).map((s) => s.trim()).filter(Boolean).map((part) => {
    const m = part.match(/^([a-z.\s]+?)\s*[:=+]?\s*(\d+)$/i);
    const stat = m ? alias[m[1].toLowerCase().replace(/\s+/g, "")] : undefined;
    if (!m || !stat) throw new Error(`"${part}": write a stat and its value, e.g. "Atk 80" (Atk, Sp. Atk, HP, Def, Sp. Def, Speed).`);
    return { stat, value: Number(m[2]) };
  });
}
export const gearStatsText = (stats) => stats.map((s) => `${gearStatLabel(s.stat)} ${s.value}`).join(", ");

/* ---------------- Labels (need the gear catalog JSON) ---------------- */

export const themeName = (catalog, id) => catalog?.skillGear?.themes?.[id]?.name ?? `theme ${id}`;
export const effectName = (catalog, id) => catalog?.skillGear?.effects?.[id]?.name ?? `effect ${id}`;
export const featherName = (catalog, id) => catalog?.skillGear?.feathers?.find((f) => f.itemId === id)?.name ?? `feather ${id}`;

/** One slot as text: "Bracelet: skill — Fire, Grass · Atk 80 · Physical Moves ↑ 3%", "Pin: 3★ Fire type gear", "Pin: empty". */
export function gearPieceText(slot, piece, catalog) {
  if (!piece) return `${slot}: empty`;
  if (piece.kind === "type") return `${slot}: 3★ ${piece.typeId ? `${gearTypeName(piece.typeId)} type gear` : "type gear of the team's type"}`;
  return `${slot}: skill — ${piece.themeIds.map((id) => themeName(catalog, id)).join(", ") || "no theme"}${piece.stats.length ? ` · ${gearStatsText(piece.stats)}` : ""}${piece.effectIds.length ? ` · ${piece.effectIds.map((id) => effectName(catalog, id)).join(", ")}` : ""}${piece.featherId ? ` (${featherName(catalog, piece.featherId)})` : ""}`;
}
export const gearSetLines = (set, catalog) => GEAR_SLOTS.map((slot) => gearPieceText(slot, set.slots?.[slot] ?? null, catalog));

/** A pair's resolved gear (BattlePlanner resolvePairGear) in one line: "Atk +100 · Sp. Atk +30 · moves +3% physical · syncs +3% critical hits". */
export function resolvedGearText(gear, conditionText = () => "") {
  const parts = [`Atk +${gear.attack}`, `Sp. Atk +${gear.specialAttack}`];
  for (const [family, label] of [["moveDamage", "moves"], ["syncMoveDamage", "syncs"]]) {
    const list = gear.damageEffects.filter((e) => e.family === family);
    if (list.length) parts.push(`${label} ${list.map((e) => `+${e.percent}%${conditionText(e.condition) && conditionText(e.condition) !== "always" ? ` ${conditionText(e.condition)}` : ""}`).join(", ")}`);
  }
  return parts.join(" · ");
}
