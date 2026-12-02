import type {
  CatalogPair,
  DamageCategory,
  GymChallenge,
  GymChallengeLeader,
  ImportantPair,
} from "../types";

export const pokemonTypes = [
  "Bug",
  "Dark",
  "Dragon",
  "Electric",
  "Fairy",
  "Fighting",
  "Fire",
  "Flying",
  "Ghost",
  "Grass",
  "Ground",
  "Ice",
  "Normal",
  "Poison",
  "Psychic",
  "Rock",
  "Steel",
  "Water",
];
/** Pair Catalog sections that aren't a Pokémon type: generalists usable on any leader. */
export const generalistSections = ["Physical break", "Special break", "Support & debuff", "Off-type", "Cheer"] as const;
export const catalogSections: string[] = [...pokemonTypes, ...generalistSections];
export const isGeneralistSection = (section: string) => (generalistSections as readonly string[]).includes(section);
/** Categories offered per section: type sections classify attackers/support/rebuff; Off-type attackers need a damage kind. */
export function sectionCategories(section: string): DamageCategory[] {
  if (section === "Off-type") return ["physical", "special", "both"];
  if (isGeneralistSection(section)) return ["sub_dps"];
  return ["physical", "special", "both", "sub_dps", "rebuff"];
}
export type ExtraRole = "sub_dps" | "rebuff";
export const extraRoleLabels: Record<ExtraRole, string> = { sub_dps: "support", rebuff: "rebuff" };
export interface TypePairEntry {
  usefulType: string;
  pairId: string;
  /** Main role. */
  damageCategory: DamageCategory;
  notes: string;
  /** Roles on top of the main one (type sections): e.g. a physical attacker that also applies rebuff. */
  extraRoles?: ExtraRole[];
}
/** Does this entry support (main or extra role)? */
export const entrySupports = (e: TypePairEntry) => e.damageCategory === "sub_dps" || Boolean(e.extraRoles?.includes("sub_dps"));
/** Does this entry apply rebuff (main or extra role)? */
export const entryRebuffs = (e: TypePairEntry) => e.damageCategory === "rebuff" || Boolean(e.extraRoles?.includes("rebuff"));
/** Extra roles that add something to the main role, in display order. */
export const extraRolesOf = (e: TypePairEntry): ExtraRole[] =>
  (["sub_dps", "rebuff"] as const).filter((r) => r !== e.damageCategory && e.extraRoles?.includes(r));
export interface CatalogSelection {
  types: string[];
  damage: "physical" | "special" | "both";
  includeSubDps: boolean;
  excludedPairIds: string[];
  baseline: { pairId: string; damageCategory: DamageCategory }[];
}
export function defaultSelection(weaknessType: string): CatalogSelection {
  return {
    types: weaknessType ? [weaknessType] : [],
    damage: "both",
    includeSubDps: true,
    excludedPairIds: [],
    baseline: [],
  };
}

export function updateManualPicks(
  leader: GymChallengeLeader,
  pairs: ImportantPair[],
): GymChallengeLeader {
  if (!leader.catalogSelection) return { ...leader, importantPairs: pairs };
  const currentIds = new Set(pairs.map((pair) => pair.pairId));
  const removed = leader.importantPairs
    .filter((pair) => !currentIds.has(pair.pairId))
    .map((pair) => pair.pairId);
  return {
    ...leader,
    importantPairs: pairs,
    catalogSelection: {
      ...leader.catalogSelection,
      excludedPairIds: [
        ...new Set([
          ...leader.catalogSelection.excludedPairIds.filter(
            (id) => !currentIds.has(id),
          ),
          ...removed,
        ]),
      ],
      baseline: leader.catalogSelection.baseline.filter(
        (pair) => !removed.includes(pair.pairId),
      ),
    },
  };
}
export function mergeCategory(
  a: DamageCategory,
  b: DamageCategory,
): DamageCategory {
  if (a === b) return a;
  if (a === "unclassified") return b;
  if (b === "unclassified") return a;
  if (a === "sub_dps") return b;
  if (b === "sub_dps") return a;
  return "both";
}
export function selectCatalogPairs(
  entries: TypePairEntry[],
  catalog: Map<string, CatalogPair>,
  selection: CatalogSelection,
): ImportantPair[] {
  const matches = new Map<string, ImportantPair>();
  for (const entry of entries) {
    if (
      !selection.types.includes(entry.usefulType) ||
      selection.excludedPairIds.includes(entry.pairId)
    )
      continue;
    const category = entry.damageCategory;
    if (category === "unclassified") continue;
    if (
      category === "sub_dps"
        ? !selection.includeSubDps
        : selection.damage !== "both" &&
          category !== "both" &&
          category !== selection.damage
    )
      continue;
    const pair = catalog.get(entry.pairId);
    if (!pair) continue;
    const previous = matches.get(entry.pairId);
    matches.set(entry.pairId, {
      ...pair,
      damageCategory: previous
        ? mergeCategory(previous.damageCategory!, category)
        : category,
    });
  }
  return [...matches.values()].sort((a, b) => a.label.localeCompare(b.label));
}
// Three-way refresh: preserve manual additions, removals and reclassifications.
export function refreshCatalogSelection(
  leader: GymChallengeLeader,
  candidates: ImportantPair[],
  selection: CatalogSelection,
): GymChallengeLeader {
  const baseline = new Map(
    (leader.catalogSelection?.baseline ?? []).map((pair) => [
      pair.pairId,
      pair.damageCategory,
    ]),
  );
  const current = new Map(
    leader.importantPairs.map((pair) => [pair.pairId, pair]),
  );
  const next = new Map<string, ImportantPair>();
  for (const pair of candidates) {
    if (baseline.has(pair.pairId) && !current.has(pair.pairId)) continue;
    next.set(pair.pairId, pair);
  }
  for (const pair of leader.importantPairs) {
    if (
      !baseline.has(pair.pairId) ||
      baseline.get(pair.pairId) !== (pair.damageCategory ?? "unclassified")
    )
      next.set(pair.pairId, pair);
  }
  const removedManually = [...baseline.keys()].filter((id) => !current.has(id));
  return {
    ...leader,
    importantPairs: [...next.values()].sort((a, b) =>
      a.label.localeCompare(b.label),
    ),
    catalogSelection: {
      ...selection,
      excludedPairIds: [
        ...new Set([...selection.excludedPairIds, ...removedManually]),
      ],
      baseline: candidates
        .filter(
          (pair) =>
            !current.has(pair.pairId) ||
            (baseline.has(pair.pairId) &&
              baseline.get(pair.pairId) ===
                (current.get(pair.pairId)?.damageCategory ?? "unclassified")),
        )
        .map((pair) => ({
          pairId: pair.pairId,
          damageCategory: pair.damageCategory ?? "unclassified",
        })),
    },
  };
}
export interface LegacyCandidate extends TypePairEntry {
  sources: string[];
  conflicts: boolean;
}
export function legacyCandidates(
  challenges: GymChallenge[],
): LegacyCandidate[] {
  const entries = new Map<string, LegacyCandidate>();
  for (const challenge of challenges)
    for (const leader of challenge.leaders)
      for (const pair of leader.importantPairs) {
        if (!pokemonTypes.includes(leader.weaknessType)) continue;
        const key = `${leader.weaknessType}:${pair.pairId}`;
        const previous = entries.get(key);
        const category = pair.damageCategory ?? "unclassified";
        entries.set(key, {
          usefulType: leader.weaknessType,
          pairId: pair.pairId,
          damageCategory: previous
            ? mergeCategory(previous.damageCategory, category)
            : category,
          notes: previous?.notes ?? "",
          sources: [
            ...new Set([
              ...(previous?.sources ?? []),
              `${challenge.name} / ${leader.leaderName}`,
            ]),
          ],
          conflicts: Boolean(
            previous &&
            (previous.conflicts || previous.damageCategory !== category),
          ),
        });
      }
  return [...entries.values()];
}
