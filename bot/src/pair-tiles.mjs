// "Which build do I play this pair with": one tile per pair with the member's progress, the build that's ready for them (their own, or
// the gym's fitted to their move level) and a small sync grid. Used by the job and team pictures.
import { ActionRowBuilder, StringSelectMenuBuilder } from "discord.js";
import { rosterProgress } from "../../shared/member-builds.mjs";
import { gridEnergyLimit, validateGrid } from "../../shared/sync-grid.mjs";
import { bold, clampText, INK, MUTED, pairIcon, text, tidy, WARN } from "./card-kit.mjs";
import { fitHex, gridDrawing } from "./grid-card.mjs";
import { pairLabel } from "./pairs.mjs";
import { fitGrid, playedMoveLevel, readyBuild } from "./ready-build.mjs";

export const TILE_HEIGHT = 262;
export const JOBS_PREFIX = "gvgj1:";
const GAP = 16;
const OWN = "#6fb1f5", GYM = "#8fd19e";

/** "5/5 EX · EX role · SA 2" from the roster. */
export function progressText(roster) {
  const p = rosterProgress(roster);
  return [`${p.moveLevel}/5${p.isEx ? " EX" : ""}`, p.exRoleUnlocked ? "EX role" : "", p.superawakening ? `SA ${p.superawakening}` : ""].filter(Boolean).join(" · ");
}

/** The grid of a ready build as the member plays it: { kit, cellIds, moveLevel, energy, limit, removed, valid }, or null without one. */
export async function playedGrid(battle, ready, roster) {
  if (!ready?.build.gridCellIds.length) return null;
  const moveLevel = playedMoveLevel(ready.build, roster);
  const kit = await battle.grid(ready.build.pairId);
  if (ready.source === "gym") return { kit, moveLevel, valid: true, ...fitGrid(kit.pair, ready.build.gridCellIds, moveLevel) };
  const check = validateGrid(kit.pair, ready.build.gridCellIds, moveLevel);
  return { kit, moveLevel, cellIds: ready.build.gridCellIds, removed: 0, energy: check.energy, limit: gridEnergyLimit(moveLevel), valid: check.valid };
}

/** Everything the tiles show, by pair id. A pair whose grid can't be read keeps its build without a drawing. */
export async function loadTiles({ backend, battle }, memberSlug, pairIds) {
  const ids = [...new Set(pairIds)];
  const [catalog, rosters, builds, luckySkills] = await Promise.all([backend.pairCatalog(), backend.rosters(), backend.buildsFor(memberSlug, ids), battle.luckySkills()]);
  const pairs = rosters.find((m) => m.id === memberSlug)?.pairs ?? [];
  return new Map(await Promise.all(ids.map(async (pairId) => {
    const roster = pairs.find((p) => p.pairId === pairId) ?? null;
    const ready = readyBuild(builds.filter((b) => b.pairId === pairId), memberSlug);
    const grid = await playedGrid(battle, ready, roster).catch(() => null);
    const lucky = ready?.build.luckySkillId ? luckySkills.find((s) => s.id === ready.build.luckySkillId)?.name ?? "" : "";
    return [pairId, { pairId, name: tidy(pairLabel(catalog, pairId)), image: catalog.find((p) => p.id === pairId)?.image, roster, ready, grid, lucky }];
  })));
}

/** "Gym build, 22 cells" as one phrase for text replies and the dropdown. */
export function tileText(tile) {
  if (!tile.ready) return "no build yet";
  const cells = tile.grid?.cellIds.length ?? tile.ready.build.gridCellIds.length;
  return `${tile.ready.source === "gym" ? "gym build" : `your build "${tile.ready.build.name}"`}, ${cells ? `${cells} grid cells` : "no grid"}`;
}

function drawTile(tile, x, y, width, icons, alternates) {
  const inner = width - 24;
  const out = [`<rect x="${x}" y="${y}" width="${width}" height="${TILE_HEIGHT - 12}" rx="10" fill="#232323"/>`, pairIcon(x + 12, y + 12, 56, tile.name, icons.get(tile.pairId))];
  const name = clampText(tile.name, 17, inner - 68, 2);
  name.forEach((line, i) => out.push(text(x + 80, y + 30 + i * 21, 17, INK, line, bold)));
  out.push(text(x + 80, y + 30 + name.length * 21, 14.5, tile.roster ? MUTED : WARN, tile.roster ? progressText(tile.roster) : "Not on the roster"));
  const top = y + 92, box = 142;
  if (tile.grid) {
    const size = fitHex(tile.grid.kit.pair.grid, box, box);
    const drawing = gridDrawing(tile.grid.kit, tile.grid.cellIds, tile.grid.moveLevel, 0, 0, size);
    out.push(`<g transform="translate(${(x + 12 + (box - drawing.width) / 2).toFixed(1)} ${(top + (box - drawing.height) / 2).toFixed(1)})">${drawing.svg}</g>`);
  }
  const { build, source } = tile.ready ?? {};
  const facts = [];
  if (!build) facts.push([WARN, "No build yet", bold]);
  else {
    facts.push([source === "gym" ? GYM : OWN, source === "gym" ? "Gym build" : "Own build", bold]);
    if (source === "own") facts.push([INK, build.name]);
    if (tile.grid?.removed && !tile.grid.cellIds.length) facts.push([WARN, `No cells fit ${tile.grid.moveLevel}/5`]);
    else if (tile.grid) facts.push([tile.grid.valid ? MUTED : WARN, tile.grid.valid ? `${tile.grid.energy}/${tile.grid.limit} energy` : "Grid needs a fix"]);
    else facts.push([build.gridCellIds.length ? MUTED : WARN, build.gridCellIds.length ? `${build.gridCellIds.length} grid cells` : "No grid yet"]);
    if (tile.grid?.removed && tile.grid.cellIds.length) facts.push([MUTED, `fitted to ${tile.grid.moveLevel}/5`]);
    if (tile.lucky) facts.push([MUTED, tile.lucky]);
  }
  if (alternates) facts.push([MUTED, `or: ${alternates}`]);
  const tx = tile.grid ? x + 12 + box + 10 : x + 12, room = x + width - 8 - tx;
  let ty = top + 18;
  for (const [color, content, extra] of facts)
    for (const line of clampText(content, 14.5, room, 2)) if (ty < y + TILE_HEIGHT - 18) { out.push(text(tx, ty, 14.5, color, line, extra)); ty += 20; }
  return out.join("");
}

/** Up to three tiles side by side. `alternates`: pair id → text. */
export function drawTiles(tiles, x, y, width, icons, alternates = new Map()) {
  const w = (width - 2 * GAP) / 3;
  return tiles.slice(0, 3).map((tile, i) => drawTile(tile, x + i * (w + GAP), y, w, icons, alternates.get(tile.pairId))).join("");
}

/** Dropdown that opens the member's build card for a pair, or null without pairs. */
export function buildSelect(memberSlug, tiles, placeholder = "Open or change a build") {
  const customId = `${JOBS_PREFIX}build:${memberSlug}`;
  if (!tiles.length || customId.length > 100) return null;
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder)
      .addOptions(tiles.slice(0, 25).map((t) => ({ label: t.name.slice(0, 100), description: tileText(t).slice(0, 100), value: t.pairId }))),
  );
}
