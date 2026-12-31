// "Which build do I play this pair with": one tile per pair with the member's progress, the build that's ready for them (the
// rotation's of a job, else their own, else the gym's fitted to their move level) and a small sync grid. Used by the job and team pictures.
import { ActionRowBuilder, StringSelectMenuBuilder } from "discord.js";
import { rosterProgress } from "../../shared/member-builds.mjs";
import { gridEnergyLimit, validateGrid } from "../../shared/sync-grid.mjs";
import { bold, clampText, INK, MUTED, pairIcon, svgPage, text, tidy, WARN } from "./card-kit.mjs";
import { fitHex, gridDrawing } from "./grid-card.mjs";
import { pairLabel } from "./pairs.mjs";
import { fitGrid, playedMoveLevel, readyBuild } from "./ready-build.mjs";

export const JOBS_PREFIX = "gvgj1:";
const GAP = 12;
const OWN = "#6fb1f5", GYM = "#8fd19e";

/** "5/5 EX · EX role · SA 2" from the roster; `short`: "5/5 EX+R". */
export function progressText(roster, short = false) {
  const p = rosterProgress(roster);
  if (short) return `${p.moveLevel}/5${p.isEx ? " EX" : ""}${p.exRoleUnlocked ? "+R" : ""}${p.superawakening ? ` SA${p.superawakening}` : ""}`;
  return [`${p.moveLevel}/5${p.isEx ? " EX" : ""}`, p.exRoleUnlocked ? "EX role" : "", p.superawakening ? `SA ${p.superawakening}` : ""].filter(Boolean).join(" · ");
}

/** The grid of a ready build as the member plays it: { kit, cellIds, moveLevel, energy, limit, removed, valid }, or null without one. */
export async function playedGrid(battle, ready, roster) {
  if (!ready?.build.gridCellIds.length) return null;
  const moveLevel = playedMoveLevel(ready.build, roster);
  const kit = await battle.grid(ready.build.pairId);
  if (ready.source !== "own") return { kit, moveLevel, valid: true, ...fitGrid(kit.pair, ready.build.gridCellIds, moveLevel) };
  const check = validateGrid(kit.pair, ready.build.gridCellIds, moveLevel);
  return { kit, moveLevel, cellIds: ready.build.gridCellIds, removed: 0, energy: check.energy, limit: gridEnergyLimit(moveLevel), valid: check.valid };
}

/** Everything the tiles show, by pair id. A pair whose grid can't be read keeps its build without a drawing. */
export async function loadTiles({ backend, battle }, memberSlug, pairIds) {
  const ids = [...new Set(pairIds)];
  const [catalog, rosters, builds] = await Promise.all([backend.pairCatalog(), backend.rosters(), backend.buildsFor(memberSlug, ids)]);
  const pairs = rosters.find((m) => m.id === memberSlug)?.pairs ?? [];
  return new Map(await Promise.all(ids.map(async (pairId) => {
    const roster = pairs.find((p) => p.pairId === pairId) ?? null;
    const ready = readyBuild(builds.filter((b) => b.pairId === pairId), memberSlug);
    const grid = await playedGrid(battle, ready, roster).catch(() => null);
    const lucky = ready?.build.luckySkillId ? (await battle.luckySkills(pairId)).find((s) => s.id === ready.build.luckySkillId)?.name ?? "" : "";
    return [pairId, { pairId, name: tidy(pairLabel(catalog, pairId)), image: catalog.find((p) => p.id === pairId)?.image, roster, ready, grid, lucky }];
  })));
}

/** A rotation's grid for a pair as a build that follows the member's roster. */
export const rotationBuild = ({ pairId, gridCellIds, luckySkillId = null }) => ({ pairId, memberSlug: null, name: "This rotation's build", moveLevel: null, gridCellIds, luckySkillId });
/** The tiles of a job's pairs. Its rotation's grid always counts, also when the member saved another. `job` = { attempt, team, grids }. */
export async function jobTiles(battle, tiles, { attempt, team, grids = [] }) {
  return Promise.all(team.filter((id) => tiles.has(id)).map(async (id) => {
    const tile = tiles.get(id), own = grids.find((g) => g.pairId === id);
    if (!own?.gridCellIds?.length) return tile;
    const ready = { build: rotationBuild(own), source: "rotation" };
    return { ...tile, ready, attemptId: attempt.id, grid: await playedGrid(battle, ready, tile.roster).catch(() => null) };
  }));
}

/** "Gym build, 22 cells" as one phrase for text replies and the dropdown. */
export function tileText(tile) {
  if (!tile.ready) return "no build yet";
  const cells = tile.grid?.cellIds.length ?? tile.ready.build.gridCellIds.length;
  return `${tile.ready.source === "rotation" ? "the rotation's grid" : tile.ready.source === "gym" ? "gym build" : `your build "${tile.ready.build.name}"`}, ${cells ? `${cells} grid cells` : "no grid"}`;
}

/** Trainer without the outfit: the card's text has the full name. */
const shortName = (name) => tidy(name.split("&")[0].replace(/\(.*?\)/g, ""));
const W = 600, H = 216;

function drawTile(tile, x, width, icons) {
  const { build, source } = tile.ready ?? {}, box = width - 78;
  const line = (y, size, color, content, extra) => text(x + 12, y, size, color, clampText(content, size, width - 16)[0], extra);
  const out = [`<rect x="${x}" y="0" width="${width}" height="${H}" rx="12" fill="#232323"/>`, pairIcon(x + 10, 12, 56, tile.name, icons.get(tile.pairId))];
  if (tile.grid) {
    const drawing = gridDrawing(tile.grid.kit, tile.grid.cellIds, tile.grid.moveLevel, 0, 0, fitHex(tile.grid.kit.pair.grid, box, 120));
    out.push(`<g transform="translate(${(x + 70 + (box - drawing.width) / 2).toFixed(1)} ${(10 + (120 - drawing.height) / 2).toFixed(1)})">${drawing.svg}</g>`);
  }
  out.push(line(158, 23, INK, shortName(tile.name), bold), line(182, 19, tile.roster ? MUTED : WARN, tile.roster ? progressText(tile.roster, true) : "Not on roster"));
  const cells = tile.grid?.cellIds.length ?? build?.gridCellIds.length;
  out.push(!build ? line(205, 19, WARN, "No build yet", bold) : tile.grid?.removed && !cells ? line(205, 19, WARN, `No cells at ${tile.grid.moveLevel}/5`, bold)
    : tile.grid && !tile.grid.valid ? line(205, 19, WARN, "Grid needs a fix", bold) : line(205, 19, source === "own" ? OWN : GYM, cells ? (source === "rotation" ? "Rotation's grid" : source === "gym" ? "Gym build" : "Your build") : "No grid yet", bold));
  return out.join("");
}

/**
 * Up to three pairs side by side as one wide, low picture. Discord shows it about 400 pixels wide on a computer and 290 on a phone, so the
 * letters are big and everything else that has to be read is text on the card.
 */
export function stripSvg(tiles, icons = new Map()) {
  const w = (W - 2 * GAP) / 3, shown = tiles.slice(0, 3);
  return svgPage(shown.length * (w + GAP) - GAP, H, shown.map((tile, i) => drawTile(tile, i * (w + GAP), w, icons)));
}

/** Dropdown that opens the member's build card for a pair, or null without pairs. */
export function buildSelect(memberSlug, tiles, placeholder = "Open or change a build") {
  const customId = `${JOBS_PREFIX}build:${memberSlug}`;
  if (!tiles.length || customId.length > 100) return null;
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder)
      .addOptions(tiles.slice(0, 25).map((t) => ({ label: t.name.slice(0, 100), description: [t.job, tileText(t)].filter(Boolean).join(" · ").slice(0, 100), value: t.attemptId ? `${t.attemptId}~${t.pairId}` : t.pairId }))),
  );
}
