// Which pairs the Builds tab shows, and in which groups. Pure, so it can be unit tested.
import type { CatalogPair } from "../types";
import { filterPairs, NO_FILTER } from "./roster-edit";
import type { TeamTemplate } from "./team-planning";
import { generalistSections, isGeneralistSection, type TypePairEntry } from "./type-pair-catalog";

/** Type filter values next to the Pokémon types. */
export const ANY_TYPE = "";
export const GENERALISTS = "Generalists";
export type BuildScope = "all" | "mine" | "built";
export interface BuildFilter { type: string; query: string; scope: BuildScope }
export interface PairGroup { title: string; pairs: CatalogPair[] }

const byLabel = (a: CatalogPair, b: CatalogPair) => a.label.localeCompare(b.label);

/**
 * A type shows the pairs on its saved teams first, then the Pair Catalog's picks against that weakness, then every
 * other pair of the type; each pair appears once. A search looks through every type.
 */
export function buildPairGroups({ catalog, typeCatalog, teams, filter, mine, built }: {
  catalog: ReadonlyMap<string, CatalogPair>;
  typeCatalog: readonly TypePairEntry[];
  teams: readonly Pick<TeamTemplate, "types" | "slots">[];
  filter: BuildFilter;
  /** Pair ids on the signed-in member's roster. */
  mine: ReadonlySet<string>;
  /** Pair ids with at least one build, saved or in a rotation. */
  built: ReadonlySet<string>;
}): PairGroup[] {
  const inScope = (id: string) => filter.scope === "all" || (filter.scope === "mine" ? mine : built).has(id);
  if (filter.query.trim()) {
    const hits = filterPairs(catalog.values(), { ...NO_FILTER, query: filter.query }, new Map(), new Map()).filter((p) => inScope(p.pairId));
    return hits.length ? [{ title: "Matches in every type", pairs: hits }] : [];
  }
  const seen = new Set<string>();
  const group = (title: string, ids: Iterable<string>): PairGroup => {
    const pairs: CatalogPair[] = [];
    for (const id of ids) {
      const pair = catalog.get(id);
      if (!pair || seen.has(id) || !inScope(id)) continue;
      seen.add(id);
      pairs.push(pair);
    }
    return { title, pairs: pairs.sort(byLabel) };
  };
  const section = (name: string) => typeCatalog.filter((e) => e.usefulType === name).map((e) => e.pairId);
  const { type } = filter;
  const groups = type === ANY_TYPE ? [group("All pairs", catalog.keys())]
    : type === GENERALISTS ? generalistSections.map((name) => group(name, section(name)))
      : [
          group(`On ${type} teams`, teams.filter((t) => t.types.includes(type)).flatMap((t) => t.slots.flatMap((s) => [s.pairId, ...s.alternates]))),
          group(`Useful against ${type}-weak leaders`, isGeneralistSection(type) ? [] : section(type)),
          group(`Other ${type}-type pairs`, [...catalog.values()].filter((p) => p.type === type).map((p) => p.pairId)),
        ];
  return groups.filter((g) => g.pairs.length);
}
