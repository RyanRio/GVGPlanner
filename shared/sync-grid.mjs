// Sync grid logic shared by the website's grid editor, the Discord Activity and (optionally) the bot.
// Pure functions over a BattlePlanner StructuredPair grid (public/battle-data/pairs/<id>.json):
//   cell = { cellId, abilityId, energyCost, orbCost, requiredMoveLevel, x, y, z }   (cube hex coordinates, x+y+z=0)
// The rules mirror BattlePlanner's src/engine/grid.ts (validateGridSelection / gridEnergyLimit) exactly:
// * energy limit = 60 + 2 × move level (superawakening adds no energy);
// * a selected cell must connect to the center through active cells (adjacent = cube distance 1);
// * a 0-energy cell turns on by itself once it is connected in the same way;
// * a selected cell needs move level >= its requiredMoveLevel.
// scripts/lib/sync-grid.test.ts checks parity with the engine and PoMaTools round-trips.
import { effectivePotential } from "./member-builds.mjs";

/** Energy available at a move level (BattlePlanner gridEnergyLimit). */
export function gridEnergyLimit(moveLevel) {
  return 60 + 2 * Math.min(5, Math.max(1, Number(moveLevel) || 1));
}

export const hexDistance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z));
export const adjacent = (a, b) => hexDistance(a, b) === 1;
/** Turns on by itself. A cell that teaches a move costs nothing either, but is a choice: an Academy pair learns only LEARNED_MOVES of them. */
export const isFreeCell = (cell) => cell.energyCost === 0 && cell.learnsMoveId === undefined;
/** Most moves a sync grid can teach (BattlePlanner LEARNED_MOVES). */
export const LEARNED_MOVES = 3;
const learned = (cells) => cells.filter((cell) => cell.learnsMoveId !== undefined).length;
/** Why a free cell can't be tapped on or off: it turns on by itself once it is unlocked and connected. */
const freeCellReason = (cell, moveLevel, on) => (cell.requiredMoveLevel > moveLevel ? `Free, but unlocks at move level ${cell.requiredMoveLevel} (this grid is at ${moveLevel})`
  : on ? "Free cell: on while it is connected" : "Free, but not connected yet: it turns on when you select a cell next to it");

/** The six cells around the center (and a center cell, where the data has one) need no active neighbour. */
const touchesCenter = (cell) => Math.max(Math.abs(cell.x), Math.abs(cell.y), Math.abs(cell.z)) <= 1;

/**
 * Ids of the cells that are on: selected or free, unlocked at the move level, and joined to the center through other cells that are on.
 * In the game data every cell outside the first ring, free or not, needs an active neighbour. Same as BattlePlanner's connectedGridCells.
 */
export function connectedCells(pair, selectedCellIds, moveLevel) {
  const selected = new Set(selectedCellIds);
  const waiting = new Set(pair.grid.filter((c) => c.requiredMoveLevel <= moveLevel && (isFreeCell(c) || selected.has(c.cellId))));
  const on = [...waiting].filter(touchesCenter);
  for (const cell of on) waiting.delete(cell);
  // `on` grows while it is walked.
  for (const cell of on) for (const next of waiting) if (adjacent(cell, next)) { waiting.delete(next); on.push(next); }
  return new Set(on.map((c) => c.cellId));
}

/** Same result and messages as BattlePlanner validateGridSelection. */
export function validateGrid(pair, selectedCellIds, moveLevel, energyLimit = gridEnergyLimit(moveLevel)) {
  const errors = [];
  const unique = new Set(selectedCellIds);
  if (unique.size !== selectedCellIds.length) errors.push("Grid selection contains duplicate cells.");
  const byId = new Map(pair.grid.map((c) => [c.cellId, c]));
  const selected = [...unique].flatMap((id) => {
    const cell = byId.get(id);
    if (!cell) { errors.push(`Unknown grid cell ${id}.`); return []; }
    return [cell];
  });
  for (const cell of selected) if (cell.requiredMoveLevel > moveLevel) errors.push(`Grid cell ${cell.cellId} requires move level ${cell.requiredMoveLevel}.`);
  const energy = selected.reduce((sum, c) => sum + c.energyCost, 0);
  if (energy > energyLimit) errors.push(`Grid uses ${energy} energy; limit is ${energyLimit}.`);
  if (learned(selected) > LEARNED_MOVES) errors.push(`Grid teaches ${learned(selected)} moves; limit is ${LEARNED_MOVES}.`);
  const reachable = connectedCells(pair, unique, moveLevel);
  for (const cell of selected) if (cell.requiredMoveLevel <= moveLevel && !reachable.has(cell.cellId)) errors.push(`Grid cell ${cell.cellId} is disconnected from the center.`);
  return { valid: errors.length === 0, energy, errors };
}

/**
 * Everything the editor shows for a selection: energy, limit, remaining, which cells are on, which selected cells
 * break a rule, and which unselected cells can be added right now.
 */
export function gridState(pair, selectedCellIds, moveLevel) {
  const limit = gridEnergyLimit(moveLevel);
  const validation = validateGrid(pair, selectedCellIds, moveLevel, limit);
  const selected = new Set(selectedCellIds);
  const reachable = connectedCells(pair, selected, moveLevel);
  const on = pair.grid.filter((c) => reachable.has(c.cellId));
  const problems = new Map();
  for (const cell of pair.grid) {
    if (!selected.has(cell.cellId)) continue;
    if (cell.requiredMoveLevel > moveLevel) problems.set(cell.cellId, `Needs move level ${cell.requiredMoveLevel}`);
    else if (!reachable.has(cell.cellId)) problems.set(cell.cellId, "Not connected to the center");
  }
  const remaining = limit - validation.energy;
  const learnedNow = learned(pair.grid.filter((c) => selected.has(c.cellId)));
  const addable = new Set(pair.grid.filter((c) => !selected.has(c.cellId) && !isFreeCell(c) && selectReason(c) === null).map((c) => c.cellId));
  function selectReason(cell) {
    if (cell.requiredMoveLevel > moveLevel) return `Unlocks at move level ${cell.requiredMoveLevel}`;
    if (cell.energyCost > remaining) return `Needs ${cell.energyCost} energy; ${Math.max(0, remaining)} left`;
    if (cell.learnsMoveId !== undefined && learnedNow >= LEARNED_MOVES) return `Only ${LEARNED_MOVES} moves can be learned`;
    if (!on.some((o) => adjacent(cell, o))) return "Not next to an active cell";
    return null;
  }
  return {
    energy: validation.energy, limit, remaining, valid: validation.valid, errors: validation.errors,
    active: new Set([...reachable, ...pair.grid.filter((c) => selected.has(c.cellId)).map((c) => c.cellId)]),
    problems, addable,
    /** Why an unselected cell can't be added now (null = it can). */
    whyNot: (cellId) => {
      const cell = pair.grid.find((c) => c.cellId === cellId);
      if (!cell) return "Unknown cell";
      if (isFreeCell(cell)) return freeCellReason(cell, moveLevel, reachable.has(cellId));
      if (selected.has(cellId)) return null;
      return selectReason(cell);
    },
  };
}

/** Drop selected cells that no longer connect to the center (keeps order). */
function dropDisconnected(pair, ids, moveLevel) {
  const reachable = connectedCells(pair, ids, moveLevel);
  return ids.filter((id) => reachable.has(id));
}

/**
 * Toggle a cell as the editor does: adding is refused (reason) if the cell is locked, too expensive or not adjacent
 * to an active cell; removing also removes the cells that were connected only through it.
 * Returns { selection, changed, added, removed: number[], reason }.
 */
export function toggleCell(pair, selectedCellIds, moveLevel, cellId) {
  const cell = pair.grid.find((c) => c.cellId === cellId);
  if (!cell) return { selection: selectedCellIds, changed: false, added: false, removed: [], reason: "Unknown cell" };
  if (selectedCellIds.includes(cellId)) {
    const without = selectedCellIds.filter((id) => id !== cellId);
    const kept = dropDisconnected(pair, without, moveLevel);
    return { selection: kept, changed: true, added: false, removed: [cellId, ...without.filter((id) => !kept.includes(id))], reason: null };
  }
  const reason = gridState(pair, selectedCellIds, moveLevel).whyNot(cellId);
  if (reason) return { selection: selectedCellIds, changed: false, added: false, removed: [], reason };
  return { selection: [...selectedCellIds, cellId], changed: true, added: true, removed: [], reason: null };
}

/**
 * Make a selection valid for a move level: drop unknown/duplicate cells, cells above the move level, then the
 * newest cells while over the energy limit or the learned moves, then disconnected cells. Returns { selection, removed }.
 */
export function pruneSelection(pair, selectedCellIds, moveLevel) {
  const byId = new Map(pair.grid.map((c) => [c.cellId, c]));
  let ids = [...new Set(selectedCellIds)].filter((id) => byId.has(id) && byId.get(id).requiredMoveLevel <= moveLevel);
  ids = dropDisconnected(pair, ids, moveLevel);
  const limit = gridEnergyLimit(moveLevel);
  const energy = (list) => list.reduce((s, id) => s + byId.get(id).energyCost, 0);
  while (energy(ids) > limit || learned(ids.map((id) => byId.get(id))) > LEARNED_MOVES) ids = dropDisconnected(pair, ids.slice(0, -1), moveLevel);
  return { selection: ids, removed: selectedCellIds.filter((id) => !ids.includes(id)) };
}

/* ---------------- Layout (flat-top hexes) ---------------- */

/** Pixel centres for a flat-top hex layout of radius `size`, plus the bounding box (with the centre at 0,0). */
export function hexLayout(grid, size = 30) {
  const points = grid.map((cell) => ({ cell, cx: size * 1.5 * cell.x, cy: size * Math.sqrt(3) * (cell.z + cell.x / 2) }));
  const xs = points.map((p) => p.cx).concat(0), ys = points.map((p) => p.cy).concat(0);
  const pad = size * 1.15;
  return { points, minX: Math.min(...xs) - pad, minY: Math.min(...ys) - pad, width: Math.max(...xs) - Math.min(...xs) + 2 * pad, height: Math.max(...ys) - Math.min(...ys) + 2 * pad };
}

/** SVG polygon points of a flat-top hex. */
export function hexPolygon(cx, cy, r) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i;
    return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
  }).join(" ");
}

/* ---------------- Cell text ---------------- */

const STAT_NAMES = { hp: "HP", attack: "Attack", defense: "Defense", specialAttack: "Sp. Atk", specialDefense: "Sp. Def", speed: "Speed" };
const STAT_SHORT = { hp: "HP", attack: "Atk", defense: "Def", specialAttack: "SpA", specialDefense: "SpD", speed: "Spe" };

/** Colour/legend group of a grid mechanic. */
export function cellKind(mechanic) {
  switch (mechanic?.kind) {
    case "stat-add": return "stat";
    case "move-power-add": return "power";
    case "move-accuracy-add": return "accuracy";
    case "passive-reference": return "passive";
    case "additional-move-effect": return "effect";
    case "learn-move": return "learn";
    default: return "other";
  }
}
export const CELL_KIND_LABELS = { stat: "Stat", power: "Move power", accuracy: "Accuracy", passive: "Passive skill", effect: "Move effect", learn: "New move", other: "Other" };

function shortLines(text, width = 9) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [""];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if (!cur) lines[lines.length - 1] = w;
    else if ((cur + " " + w).length <= width) lines[lines.length - 1] = cur + " " + w;
    else lines.push(w);
  }
  const out = lines.slice(0, 2).map((l) => (l.length > width ? l.slice(0, width - 1) + "…" : l));
  if (lines.length > 2) out[1] = out[1].slice(0, width - 1) + "…";
  return out;
}

/** The moves a pair's grid texts can name: its own, then every move that only grids name (`moveNames` of mechanics.json: form, max and learned moves). */
export const gridTextMoves = (pair, moveNames = {}) => [...pair.moves, ...(pair.syncMove ? [pair.syncMove] : []),
  ...Object.entries(moveNames).map(([id, name]) => ({ id: Number(id), name }))];

/**
 * Text for one cell. `mechanic` from mechanics.json gridAbilities; `moves` = gridTextMoves();
 * `passives` maps passive id -> { name, description }.
 * Returns { kind, title, detail, lines } (lines = up to two short lines for the hex).
 */
export function describeCell(mechanic, moves, passives) {
  const kind = cellKind(mechanic);
  const moveName = (id) => moves.find((m) => m.id === id)?.name ?? `Move ${id}`;
  // "The Original Thunder" reads "Original", not "The".
  const shortMove = (m) => shortLines(m.replace(/^The /, ""))[0];
  const passive = (id) => passives.get(id) ?? { name: `Passive ${id}`, description: "" };
  if (!mechanic) return { kind, title: "Unknown cell", detail: "No effect data for this cell.", lines: ["?"] };
  switch (mechanic.kind) {
    case "stat-add": {
      const s = STAT_NAMES[mechanic.stat] ?? String(mechanic.stat);
      return { kind, title: `${s} +${mechanic.value}`, detail: `Raises ${s} by ${mechanic.value}.`, lines: [STAT_SHORT[mechanic.stat] ?? s, `+${mechanic.value}`] };
    }
    case "move-power-add": {
      const m = moveName(mechanic.moveId);
      return { kind, title: `${m}: power +${mechanic.value}`, detail: `Increases the base power of ${m} by ${mechanic.value}.`, lines: [shortMove(m), `+${mechanic.value}`] };
    }
    case "move-accuracy-add": {
      const m = moveName(mechanic.moveId);
      return { kind, title: `${m}: accuracy +${mechanic.value}`, detail: `Increases the accuracy of ${m} by ${mechanic.value}.`, lines: [shortMove(m), `Acc+${mechanic.value}`] };
    }
    case "learn-move": {
      const m = moveName(mechanic.moveId);
      return { kind, title: `Learn ${m}`, detail: `The sync pair learns ${m}.`, lines: ["Learn", shortMove(m)] };
    }
    case "passive-reference":
    case "additional-move-effect": {
      const p = passive(mechanic.passiveSkillId);
      const target = mechanic.kind === "additional-move-effect" && mechanic.moveId ? `${moveName(mechanic.moveId)}: ` : "";
      return { kind, title: `${target}${p.name}`, detail: p.description || p.name, lines: shortLines(p.name) };
    }
    default: {
      const t = String(mechanic.kind).replaceAll("-", " ");
      return { kind, title: t, detail: t, lines: shortLines(t) };
    }
  }
}

/* ---------------- PoMaTools links ---------------- */
// Binary snapshot behind https://pomatools.site#/sync?data=… (base64url, no padding). Layout per BattlePlanner's
// src/importers/pomatools-link.ts decoder; this file also keeps the bytes that decoder skips so a link
// decodes and re-encodes byte for byte:
//   magic (254, or 253 = with gear) · slot count · per slot: present(0/1) [· trainer id (6 bytes BE) · level ·
//   bonus level (move level, or 5 + superawakening) · potential · role byte (rarity<<5 | EX role<<4 | low bits) ·
//   lucky skill id (4 bytes BE) · 4 packed stat-rank bytes · 2 boost bytes · sync buff · HP% · status ·
//   interference · rebuff count · rebuff pairs · [gear: 6 × u16 BE] · grid count · grid indices (pair.grid index)]

export const POMATOOLS_BASE = "https://pomatools.site#/sync?data=";
const MAGIC = 254;
const MAGIC_WITH_GEARS = 253;
/** Battle-state bytes as PoMaTools writes them for a fresh pair (seen in real links). */
export const POMATOOLS_DEFAULT_STATE = Object.freeze({
  roleLowBits: 0, statRanks: [204, 204, 204, 198], boosts: [0, 0], syncBuff: 0, hpPercent: 100, status: 0, interference: 0, rebuffs: [],
});
export const POMATOOLS_DEFAULT_GEAR = Object.freeze({ hp: 100, attack: 40, defense: 40, specialAttack: 40, specialDefense: 40, speed: 40 });
const GEAR_ORDER = ["hp", "attack", "defense", "specialAttack", "specialDefense", "speed"];

function snapshotData(linkOrData) {
  const trimmed = String(linkOrData ?? "").trim();
  if (!trimmed.includes("data=")) return trimmed;
  const match = trimmed.match(/[?&]data=([^&#]+)/);
  if (!match) throw new Error("PoMaTools link has no data parameter.");
  return decodeURIComponent(match[1]);
}

/**
 * Decode a PoMaTools link (or its data). Empty slots are null. Each slot has the fields BattlePlanner's
 * decodePomaToolsSnapshot returns plus luckySkillId, hasGear and `state` (the battle-state bytes).
 */
export function decodePomaToolsLink(linkOrData) {
  const normalized = snapshotData(linkOrData).replace(/-/g, "+").replace(/_/g, "/");
  let binary;
  try { binary = globalThis.atob(normalized); } catch { throw new Error("Not a PoMaTools link."); }
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  const magic = bytes[0];
  if (magic !== MAGIC && magic !== MAGIC_WITH_GEARS) throw new Error(`Unsupported PoMaTools snapshot format ${magic ?? "empty"}.`);
  const hasGear = magic === MAGIC_WITH_GEARS;
  let offset = 1;
  const take = () => {
    const v = bytes[offset++];
    if (v === undefined) throw new Error("Truncated PoMaTools snapshot.");
    return v;
  };
  const take16 = () => (take() << 8) | take();
  const count = take();
  const slots = [];
  for (let slot = 0; slot < count; slot++) {
    if (take() === 0) { slots.push(null); continue; }
    let trainerId = 0n;
    for (let i = 0; i < 6; i++) trainerId = (trainerId << 8n) | BigInt(take());
    const level = take(), bonusLevel = take(), potential = take(), role = take();
    const luckySkillId = ((take() << 24) >>> 0) + (take() << 16) + (take() << 8) + take();
    const statRanks = [take(), take(), take(), take()];
    const boosts = [take(), take()];
    const syncBuff = take(), hpPercent = take(), status = take(), interference = take();
    const rebuffs = Array.from({ length: take() }, () => [take(), take()]);
    const gear = hasGear ? Object.fromEntries(GEAR_ORDER.map((k) => [k, take16()])) : { ...POMATOOLS_DEFAULT_GEAR };
    const selectedGridIndices = Array.from({ length: take() }, () => take());
    slots.push({
      trainerId: trainerId.toString(), level, moveLevel: Math.min(5, bonusLevel), bonusLevel, superawakeningLevel: Math.max(0, bonusLevel - 5),
      potential, rarity: (role >>> 5) & 7, exRoleEnabled: ((role >>> 4) & 1) === 1, luckySkillId: luckySkillId || null, hasGear, gear,
      selectedGridIndices, state: { roleLowBits: role & 15, statRanks, boosts, syncBuff, hpPercent, status, interference, rebuffs },
    });
  }
  return slots;
}

/**
 * Encode slots (as decodePomaToolsLink returns, or { trainerId, level, moveLevel, superawakeningLevel, potential,
 * rarity, exRoleEnabled, luckySkillId?, gear?, selectedGridIndices }) into the data string. Missing battle-state
 * bytes and gear use PoMaTools' fresh-pair defaults; gear is written (format 253) unless every slot has hasGear false.
 */
export function encodePomaToolsSnapshot(slots) {
  const withGear = slots.some((s) => s && s.hasGear !== false);
  const out = [withGear ? MAGIC_WITH_GEARS : MAGIC, slots.length];
  const byte = (v, what) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error(`PoMaTools ${what} must be 0-255 (got ${v}).`);
    out.push(n);
  };
  for (const s of slots) {
    if (!s) { out.push(0); continue; }
    out.push(1);
    let id = BigInt(s.trainerId);
    const idBytes = [];
    for (let i = 0; i < 6; i++) { idBytes.unshift(Number(id & 255n)); id >>= 8n; }
    out.push(...idBytes);
    byte(s.level ?? 200, "level");
    const sa = Number(s.superawakeningLevel ?? 0);
    byte(s.bonusLevel ?? (sa > 0 ? 5 + sa : Math.min(5, Math.max(1, Number(s.moveLevel ?? 5)))), "bonus level");
    byte(s.potential ?? 0, "potential");
    const st = { ...POMATOOLS_DEFAULT_STATE, ...(s.state ?? {}) };
    byte(((Number(s.rarity ?? 5) & 7) << 5) | ((s.exRoleEnabled ? 1 : 0) << 4) | (st.roleLowBits & 15), "role");
    const lucky = Number(s.luckySkillId ?? 0) >>> 0;
    out.push((lucky >>> 24) & 255, (lucky >>> 16) & 255, (lucky >>> 8) & 255, lucky & 255);
    st.statRanks.forEach((v) => byte(v, "stat rank"));
    st.boosts.forEach((v) => byte(v, "boost"));
    byte(st.syncBuff, "sync buff"); byte(st.hpPercent, "HP %"); byte(st.status, "status"); byte(st.interference, "interference");
    byte(st.rebuffs.length, "rebuff count");
    for (const [a, b] of st.rebuffs) { byte(a, "rebuff"); byte(b, "rebuff"); }
    if (withGear) {
      const gear = { ...POMATOOLS_DEFAULT_GEAR, ...(s.gear ?? {}) };
      for (const k of GEAR_ORDER) {
        const v = Number(gear[k]);
        if (!Number.isInteger(v) || v < 0 || v > 65535) throw new Error(`PoMaTools gear ${k} must be 0-65535.`);
        out.push((v >> 8) & 255, v & 255);
      }
    }
    byte(s.selectedGridIndices.length, "grid count");
    s.selectedGridIndices.forEach((i) => byte(i, "grid index"));
  }
  let binary = "";
  for (const b of out) binary += String.fromCharCode(b);
  return globalThis.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Grid cell ids -> PoMaTools grid indices (positions in pair.grid), keeping order. */
export function cellIdsToPomaIndices(pair, cellIds) {
  const index = new Map(pair.grid.map((c, i) => [c.cellId, i]));
  return cellIds.map((id) => {
    if (!index.has(id)) throw new Error(`Grid cell ${id} is not on ${pair.displayName ?? "this pair"}'s grid.`);
    return index.get(id);
  });
}
/** PoMaTools grid indices -> grid cell ids. */
export function pomaIndicesToCellIds(pair, indices) {
  return indices.map((i) => {
    const cell = pair.grid[i];
    if (!cell) throw new Error(`${pair.displayName ?? "This pair"} has no grid cell at PoMaTools index ${i}.`);
    return cell.cellId;
  });
}

/**
 * A one-pair PoMaTools link for a build. `build` = { level, potential, moveLevel, superawakening, isEx,
 * exRoleUnlocked, luckySkillId } (missing = 200 / 0 / 5 / 0 / no / no / none). Gear: PoMaTools defaults
 * (GVGPlanner's gear model is not PoMaTools' per-stat gear). PoMaTools only shows a cell as on when the link lists it,
 * so the free cells that are on, which builds leave out, are added.
 */
export function pomaToolsLinkFor(pair, cellIds, build = {}) {
  const moveLevel = build.moveLevel ?? 5, chosen = new Set(cellIds);
  const free = [...connectedCells(pair, cellIds, moveLevel)].filter((id) => !chosen.has(id));
  const data = encodePomaToolsSnapshot([{
    trainerId: pair.id, level: build.level ?? 200, potential: effectivePotential(build.potential ?? 0, build.isEx),
    moveLevel, superawakeningLevel: build.superawakening ?? 0,
    rarity: build.isEx ? 6 : pair.rarity ?? 5, exRoleEnabled: Boolean(build.isEx && build.exRoleUnlocked),
    luckySkillId: build.luckySkillId ?? null, selectedGridIndices: cellIdsToPomaIndices(pair, [...free, ...cellIds]),
  }]);
  return POMATOOLS_BASE + data;
}

/** The slot for `pair` in a PoMaTools link, with its paid grid cells as cell ids (free cells turn on by themselves). Throws if the link has no such pair. */
export function importPomaToolsForPair(linkOrData, pair, label = pair.displayName ?? pair.id) {
  const slots = decodePomaToolsLink(linkOrData).filter(Boolean);
  const slot = slots.find((s) => s.trainerId === pair.id);
  if (!slot) throw new Error(`The link has ${slots.length} pair(s), none of them ${label}.`);
  const free = new Set(pair.grid.filter(isFreeCell).map((c) => c.cellId));
  return { ...slot, cellIds: pomaIndicesToCellIds(pair, slot.selectedGridIndices).filter((id) => !free.has(id)) };
}
