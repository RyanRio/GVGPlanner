// What a setup team can leave on the enemy, from its pairs' tags and the Pair Catalog. Tags say that a pair can cause an
// effect, not how many ranks a run leaves, so these are upper limits to start from, never a measured result.
import type { CatalogPair } from "../types";
import type { EnemySetupState } from "./battle-engine-bridge";
import type { ChainEnds } from "./chain-ends";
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

/** SyncPairsTracker's words for the conditions a setup can ask for; it has no tag for "Restrained". */
const CONDITION_TAGS: Readonly<Record<string, readonly string[]>> = {
  Poisoned: ["Status: Poison", "Status: Badly Poison"], "Badly Poisoned": ["Status: Badly Poison"], Burned: ["Status: Burn"], Paralyzed: ["Status: Paralysis"], Asleep: ["Status: Sleep"], Frozen: ["Status: Freeze"],
  Confused: ["Interference: Confusion"], Trapped: ["Interference: Trap"],
};

/** The most that attempts nobody described can have left, by their pairs' tags; a team nobody named (not three pairs) can have left everything. */
export function mostLeft(teams: readonly (readonly string[])[], weaknessType: string, catalog: ReadonlyMap<string, CatalogPair>): ChainEnds {
  const known = teams.every((t) => new Set(t).size === 3), pairIds = [...new Set(teams.flat())];
  const e = setupEffects({ slots: pairIds.map((pairId) => ({ pairId, alternates: [] })) }, weaknessType, catalog, []), has = ({ pairIds: from }: SetupEffect) => !known || from.length > 0;
  const tags = pairIds.flatMap((id) => catalog.get(id)?.tags ?? []), conditions = Object.keys(CONDITION_TAGS).filter((c) => !known || CONDITION_TAGS[c]!.some((t) => tags.includes(t)));
  return { defenseRank: has(e.defense) ? LOWEST_STAT_RANK : 0, specialDefenseRank: has(e.specialDefense) ? LOWEST_STAT_RANK : 0, rebuffRanks: has(e.rebuff) ? MOST_REBUFF_RANKS : 0, ...(conditions.length ? { conditions } : {}) };
}

export interface SetupSuggestion {
  team: TeamTemplate;
  /** Parts of the setup none of its pairs has a tag for. */
  missing: string[];
  /** Pairs that can leave another status condition than the one needed. An enemy keeps the first it gets. */
  otherStatus: { pairId: string; statuses: string[] }[];
}

/**
 * The saved setup teams that can leave what a rotation needs, best first: most parts of the setup, then the fewest pairs that can spoil its
 * status condition, then drops on all opponents at once. Teams that can't leave half of it are no suggestion.
 */
export function suggestSetupTeams(teams: readonly TeamTemplate[], setup: EnemySetupState, weaknessType: string, catalog: ReadonlyMap<string, CatalogPair>, typeCatalog: readonly TypePairEntry[]): SetupSuggestion[] {
  const conditions = setup.conditions ?? [];
  const status = conditions.find((c) => CONDITION_TAGS[c]?.some((t) => t.startsWith("Status: ")));
  return teams.filter((t) => t.purpose === "setup").map((team) => {
    const e = setupEffects(team, weaknessType, catalog, typeCatalog);
    const tagged = team.slots.map(({ pairId }) => ({ pairId, tags: catalog.get(pairId)?.tags ?? [] }));
    const needs: [string, boolean][] = [
      ...((setup.defenseRank ?? 0) < 0 ? [["Def drops", e.defense.pairIds.length > 0] as [string, boolean]] : []),
      ...((setup.specialDefenseRank ?? 0) < 0 ? [["Sp. Def drops", e.specialDefense.pairIds.length > 0] as [string, boolean]] : []),
      ...(setup.rebuffRanks ? [[`${weaknessType} rebuff`, e.rebuff.pairIds.length > 0] as [string, boolean]] : []),
      ...(setup.affected && !conditions.length ? [["a status or interference", e.affected.pairIds.length > 0] as [string, boolean]] : []),
      ...conditions.map((c): [string, boolean] => [c, tagged.some((p) => p.tags.some((t) => CONDITION_TAGS[c]?.includes(t)))]),
    ];
    const otherStatus = !status ? [] : tagged.map((p) => ({ pairId: p.pairId, statuses: p.tags.filter((t) => t.startsWith("Status: ") && !CONDITION_TAGS[status]!.includes(t) && !(status === "Badly Poisoned" && t === "Status: Poison")).map((t) => t.slice(8)) })).filter((p) => p.statuses.length);
    return { team, missing: needs.filter(([, met]) => !met).map(([what]) => what), otherStatus, needed: needs.length, wide: Number(e.defense.allOpponents) + Number(e.specialDefense.allOpponents) };
  }).filter((x) => x.needed > 0 && x.missing.length <= x.needed / 2)
    .sort((a, b) => a.missing.length - b.missing.length || a.otherStatus.length - b.otherStatus.length || b.wide - a.wide || a.team.name.localeCompare(b.team.name))
    .map(({ team, missing, otherStatus }) => ({ team, missing, otherStatus }));
}
