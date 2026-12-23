// What a setup team can leave on the enemy, from its pairs' tags and the Pair Catalog. Tags say that a pair can cause an
// effect, not how many ranks a run leaves, so these are upper limits to start from, never a measured result.
import type { CatalogPair } from "../types";
import type { TeamTemplate } from "./team-planning";
import { entryRebuffs, type TypePairEntry } from "./type-pair-catalog";

export const LOWEST_STAT_RANK = -6;
export const MOST_REBUFF_RANKS = 3;
export interface SetupEffect { pairIds: string[]; allOpponents: boolean }
export interface SetupEffects { defense: SetupEffect; specialDefense: SetupEffect; rebuff: SetupEffect; affected: SetupEffect }

export function setupEffects(team: Pick<TeamTemplate, "slots">, weaknessType: string, catalog: ReadonlyMap<string, CatalogPair>, typeCatalog: readonly TypePairEntry[]): SetupEffects {
  const pairIds = team.slots.map((s) => s.pairId).filter(Boolean);
  const find = (test: (tag: string) => boolean, listed: (pairId: string) => boolean = () => false): SetupEffect => {
    const hits = pairIds.map((id) => ({ id, tags: (catalog.get(id)?.tags ?? []).filter(test) })).filter((x) => x.tags.length || listed(x.id));
    return { pairIds: hits.map((x) => x.id), allOpponents: hits.some((x) => x.tags.some((t) => t.endsWith(": All Opponents"))) };
  };
  const statDrop = (stat: string) => find((t) => t.startsWith(`Stat Drop: ${stat}: `) && !t.endsWith(": Self"));
  return {
    defense: statDrop("Defense"),
    specialDefense: statDrop("SpDef"),
    rebuff: find((t) => t === `Rebuff: ${weaknessType}` || t === "Rebuff: Weakness",
      (id) => typeCatalog.some((e) => e.pairId === id && e.usefulType === weaknessType && entryRebuffs(e))),
    affected: find((t) => /^(Status|Interference): /.test(t)),
  };
}
