// Which saved build a member plays a pair with, and how much of its grid they can use. Pure.
import { rosterProgress } from "../../shared/member-builds.mjs";
import { gridEnergyLimit, isFreeCell, pruneSelection, validateGrid } from "../../shared/sync-grid.mjs";

const byDefault = (a, b) => Number(b.isDefault) - Number(a.isDefault) || String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""));

/**
 * The build to show a member for one pair: { build, source: "own" | "gym" }, or null. Their own comes before the gym's and the default
 * before the others, but a build without a grid only counts when none has one. `builds`: this pair's builds (memberSlug null = gym).
 */
export function readyBuild(builds, memberSlug) {
  const own = builds.filter((b) => b.memberSlug === memberSlug && memberSlug !== null).sort(byDefault);
  const gym = builds.filter((b) => b.memberSlug === null).sort(byDefault);
  const build = [...own, ...gym].find((b) => b.gridCellIds.length) ?? own[0] ?? gym[0];
  return build ? { build, source: build.memberSlug === null ? "gym" : "own" } : null;
}

/** Move level the member plays a build at: a gym build uses their roster first, their own build its saved level first. */
export function playedMoveLevel(build, roster) {
  const fromRoster = roster ? rosterProgress(roster).moveLevel : null;
  return (build?.memberSlug === null ? fromRoster ?? build.moveLevel : build?.moveLevel ?? fromRoster) ?? 5;
}

/**
 * A build's grid at a move level: { cellIds, energy, limit, removed }. Cells the level can't unlock or pay for are left out; free cells
 * are on anyway, so they don't count as removed. `pair`: BattlePlanner's structured pair.
 */
export function fitGrid(pair, cellIds, moveLevel) {
  const { selection, removed } = pruneSelection(pair, cellIds, moveLevel);
  const free = new Set(pair.grid.filter(isFreeCell).map((c) => c.cellId));
  return { cellIds: selection, energy: validateGrid(pair, selection, moveLevel).energy, limit: gridEnergyLimit(moveLevel), removed: removed.filter((id) => !free.has(id)).length };
}
