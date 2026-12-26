// Saved sync pair builds (gym_member_builds): the pure parts shared by the planner (src/lib/battle-builds.ts
// re-exports them) and the Discord bot (/gvg build). No Supabase, no engine.
import { hasExRole, moveLevel } from "./team-fielding.mjs";

/* ---------------- Gear ----------------
 * Gear is the four totals the damage check uses today. Everything that reads, edits, validates or prints gear goes
 * through GEAR_FIELDS / normalizeGear / gearProblems / gearText, so a fuller gear model can replace this one place. */
export const GEAR_FIELDS = [
  { key: "attack", label: "Gear Attack", short: "Atk", max: 999, percent: false },
  { key: "specialAttack", label: "Gear Sp. Atk", short: "Sp. Atk", max: 999, percent: false },
  { key: "moveDamagePercent", label: "Move damage gear %", short: "Move dmg", max: 100, percent: true },
  { key: "syncDamagePercent", label: "Sync damage gear %", short: "Sync dmg", max: 100, percent: true },
];
export const NO_GEAR = Object.freeze({ attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 });

const finite = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** A stored or partial gear object as the four numbers (missing/invalid = 0). */
export function normalizeGear(raw) {
  return Object.fromEntries(GEAR_FIELDS.map((f) => [f.key, finite(raw?.[f.key])]));
}
export function gearProblems(gear) {
  const out = [];
  for (const f of GEAR_FIELDS) {
    const v = gear?.[f.key];
    if (!Number.isFinite(v) || v < 0 || v > f.max) out.push(`${f.label} must be 0–${f.max}.`);
  }
  return out;
}
/** Text inputs (key -> typed string) as gear; blank = 0. Throws on anything that isn't a number in range. */
export function parseGearInput(values) {
  const gear = {};
  for (const f of GEAR_FIELDS) {
    const text = String(values?.[f.key] ?? "").trim().replace(/%$/, "").replace(/^\+/, "");
    const n = text === "" ? 0 : Number(text);
    if (!Number.isFinite(n)) throw new Error(`${f.label}: "${values[f.key]}" is not a number.`);
    gear[f.key] = n;
  }
  const problems = gearProblems(gear);
  if (problems.length) throw new Error(problems.join(" "));
  return gear;
}
export const hasGear = (gear) => GEAR_FIELDS.some((f) => finite(gear?.[f.key]) !== 0);
/** "Atk +40 · Sp. Atk +0 · Move dmg 10% · Sync dmg 5%", or "none". */
export function gearText(gear) {
  if (!hasGear(gear)) return "none";
  return GEAR_FIELDS.map((f) => `${f.short} ${f.percent ? `${finite(gear[f.key])}%` : `+${finite(gear[f.key])}`}`).join(" · ");
}

/* ---------------- Builds ---------------- */

export const MAX_POTENTIAL = 20;
/** The potential that counts: going EX needs 20/20 first, so an EX pair always has it, whatever the build says. */
export const effectivePotential = (potential, isEx) => (isEx ? MAX_POTENTIAL : potential);

export function newBuild(pairId, memberSlug, name = "My build") {
  return {
    id: crypto.randomUUID(), memberSlug, pairId, name, isDefault: false,
    moveLevel: null, isEx: null, exRoleUnlocked: null, superawakening: null,
    potential: MAX_POTENTIAL, level: 200, luckySkillId: null, gridCellIds: [], gridLink: "", gear: { ...NO_GEAR }, notes: "", copiedFromId: null,
  };
}

/**
 * Copy a build (a gym-mate's or a standard build) for `memberSlug`. The grid, lucky skill, gear, potential and
 * level carry over; move level / EX / EX role / superawakening follow the new owner's roster unless `keepProgress`.
 */
export function copyBuild(source, memberSlug, sourceOwner, keepProgress = false) {
  return {
    ...source, id: crypto.randomUUID(), memberSlug, isDefault: false, copiedFromId: source.id,
    name: `${source.name} (from ${sourceOwner})`.slice(0, 60),
    gridCellIds: [...source.gridCellIds], gear: { ...source.gear },
    ...(keepProgress ? {} : { moveLevel: null, isEx: null, exRoleUnlocked: null, superawakening: null }),
  };
}

/** SyncPairsTracker levels 1–10: 1–5 are move levels, 6–10 are move level 5 with superawakening 1–5 (as in PoMaTools). */
export function rosterProgress(pair) {
  const level = moveLevel(pair);
  return {
    trackerLevel: level,
    moveLevel: Math.max(1, Math.min(5, level)),
    superawakening: Math.max(0, Math.min(5, level - 5)),
    isEx: pair.isEx,
    exRoleUnlocked: pair.isEx && hasExRole(pair),
  };
}

/** Compact summary, e.g. "5/5 EX R · SA 2 · 14 grid cells · lucky". Empty progress fields read "roster". */
export function buildSummary(b) {
  const progress = b.moveLevel === null && b.isEx === null && b.superawakening === null ? "roster progress"
    : [b.moveLevel ? `${b.moveLevel}/5` : "roster level", b.isEx ? `EX${b.exRoleUnlocked ? " R" : ""}` : b.isEx === false ? "no EX" : "", b.superawakening ? `SA ${b.superawakening}` : ""].filter(Boolean).join(" ");
  return [progress, b.gridCellIds.length ? `${b.gridCellIds.length} grid cells` : "no grid", b.luckySkillId ? "lucky skill" : "",
    b.isEx === false ? `potential ${b.potential}/${MAX_POTENTIAL}` : "", hasGear(b.gear) ? "gear" : ""]
    .filter(Boolean).join(" · ");
}

/** Validation the database also enforces, so forms can explain it before saving. */
export function buildProblems(b) {
  const out = [];
  if (!b.name.trim() || b.name.length > 60) out.push("Name is required (up to 60 characters).");
  if (b.exRoleUnlocked && b.isEx === false) out.push("An EX role needs EX.");
  if (!Number.isInteger(b.potential) || b.potential < 0 || b.potential > 20) out.push("Potential is 0–20.");
  if (!Number.isInteger(b.level) || b.level < 1 || b.level > 200) out.push("Level is 1–200.");
  for (const [k, v] of Object.entries(b.gear)) if (!Number.isFinite(v) || v < 0 || v > (k.endsWith("Percent") ? 100 : 999)) out.push(`Gear ${k} is out of range.`);
  if (b.notes.length > 500) out.push("Notes are up to 500 characters.");
  return out;
}

/**
 * Apply a decoded PoMaTools link (engine decodePomaToolsSnapshot output) to a build for `pair` (a BattlePlanner
 * structured pair: id + grid[] in PoMaTools order). Grid cells, move level, superawakening, potential, level and
 * the EX role come from the link; gear and lucky skill are not in links.
 */
export function applyPomaSnapshot(build, snapshots, pair, label) {
  const snap = snapshots.find((s) => s.trainerId === pair.id);
  if (!snap) throw new Error(`The link has ${snapshots.length} pair(s), none of them ${label}.`);
  const cells = snap.selectedGridIndices.flatMap((i) => {
    const cell = pair.grid[i];
    if (!cell) throw new Error(`${label} has no grid cell at PoMaTools index ${i}.`);
    // Links list the free cells too; they turn on by themselves, so a build stores only the paid ones.
    return cell.energyCost === 0 && cell.learnsMoveId === undefined ? [] : [cell.cellId];
  });
  // Rarity 6 in a link is EX.
  const isEx = snap.exRoleEnabled || snap.rarity >= 6;
  return {
    build: {
      ...build, gridCellIds: cells,
      moveLevel: Math.min(5, Math.max(1, snap.moveLevel)),
      superawakening: Math.min(5, Math.max(0, snap.superawakeningLevel)),
      potential: effectivePotential(snap.potential, isEx), level: snap.level, exRoleUnlocked: snap.exRoleEnabled, ...(isEx ? { isEx: true } : {}),
    },
    message: `Imported ${cells.length} grid cells, move level ${snap.moveLevel}, superawakening ${snap.superawakeningLevel}, potential ${effectivePotential(snap.potential, isEx)}, level ${snap.level}${snap.exRoleEnabled ? ", EX role" : ""}. Gear and lucky skill are not read from links.`,
  };
}
