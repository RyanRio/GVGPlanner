// One player's saved teams, rated by how far their pairs are built. Pure functions.
//
// Uses the gym's investment rules in roster-strength.ts: only the move level counts, measured against what the pair's scout type needs, and a team
// is as built as its least built pair. EX and EX role are taken as given.
import { GROWS_PAST_3, pairReadiness } from "./roster-strength";
import { forAllTypes, moveLevel, type TeamTemplate } from "./team-planning";
import type { CatalogPair, GymChallenge, ImportedMember } from "../types";

/** Best first. "max": more move levels bring nothing the gym looks for; "ready": what the gym wants, with room to grow. */
export const INVESTMENT_TIERS = ["max", "ready", "partial", "low"] as const;
export type InvestmentTier = (typeof INVESTMENT_TIERS)[number];
export const tierLabels: Record<InvestmentTier, string> = { max: "Maxed", ready: "Ready", partial: "Partly built", low: "Underbuilt" };
const rank = (tier: InvestmentTier) => INVESTMENT_TIERS.indexOf(tier);

/** The move level after which a pair counts as maxed: 10/5 for EX Fair, 5/5 for the other fairs, 3/5 for the rest. */
export function maxUsefulLevel(acquisition: string | undefined) {
  if (acquisition === "EX Fair Scout") return 10;
  return acquisition && GROWS_PAST_3.includes(acquisition) ? 5 : 3;
}

export interface PairInvestment { pairId: string; level: number; /** The level the gym wants, as in pairReadiness. */ wantedLevel: number; maxLevel: number; tier: InvestmentTier }
export interface PlayerTeam {
  team: TeamTemplate;
  /** One entry per place in the team; null = the player owns neither the pair nor an alternate. */
  pairs: (PairInvestment | null)[];
  missing: number;
  /** The least built pair's tier; null while a pair is missing. */
  tier: InvestmentTier | null;
}
export interface PlayerTeamGroup { key: string; type: string | null; leaders: string[]; teams: PlayerTeam[] }

/**
 * A player's best lineup for a team. Where they own a pair and its alternate, the better built one counts; equally built ones go to the
 * team's own order.
 */
export function playerTeam(team: TeamTemplate, member: ImportedMember, catalog: Map<string, CatalogPair>): PlayerTeam {
  const options = team.slots.map((slot) => [...new Set([slot.pairId, ...slot.alternates])].flatMap((id): PairInvestment[] => {
    const owned = member.pairs.find((p) => p.pairId === id);
    if (!owned) return [];
    const acquisition = catalog.get(id)?.acquisition, level = moveLevel(owned), maxLevel = maxUsefulLevel(acquisition), readiness = pairReadiness(owned, acquisition);
    return [{ pairId: id, level, maxLevel, wantedLevel: acquisition === "EX Fair Scout" ? 10 : 3, tier: level >= maxLevel ? "max" : readiness >= 1 ? "ready" : readiness >= 0.5 ? "partial" : "low" }];
  }));
  let best: PlayerTeam["pairs"] = [], bestScore: number[] = [];
  const visit = (pairs: PlayerTeam["pairs"]) => {
    if (pairs.length < options.length) {
      for (const option of options[pairs.length]!) if (!pairs.some((p) => p?.pairId === option.pairId)) visit([...pairs, option]);
      visit([...pairs, null]);
      return;
    }
    const owned = pairs.filter((p) => p !== null);
    const score = [owned.length, -Math.max(0, ...owned.map((p) => rank(p.tier))), owned.reduce((sum, p) => sum + Math.min(1, p.level / p.maxLevel), 0)];
    const gap = score.map((n, i) => n - (bestScore[i] ?? -Infinity)).find((d) => Math.abs(d) > 1e-9) ?? 0;
    if (gap > 0) { best = pairs; bestScore = score; }
  };
  visit([]);
  const missing = best.filter((p) => !p).length;
  return { team, pairs: best, missing, tier: missing || !best.length ? null : INVESTMENT_TIERS[Math.max(...best.map((p) => rank(p!.tier)))]! };
}

/** Best built first; teams with a pair missing last. */
const byInvestment = (a: PlayerTeam, b: PlayerTeam) => {
  const place = (t: PlayerTeam) => (t.tier ? rank(t.tier) : INVESTMENT_TIERS.length);
  const purpose = (t: PlayerTeam) => ["attack", "setup", "cheer"].indexOf(t.team.purpose);
  return place(a) - place(b) || purpose(a) - purpose(b) || a.team.name.localeCompare(b.team.name);
};

/** Every saved team the player owns fully or all but one pair of. */
export function playerTeams(templates: TeamTemplate[], member: ImportedMember, catalog: Map<string, CatalogPair>, challenge: GymChallenge): PlayerTeam[] {
  return templates
    .filter((t) => t.slots.length > 0 && (!t.challengeId || t.challengeId === challenge.id))
    .map((t) => playerTeam(t, member, catalog))
    .filter((t) => t.missing === 0 || (t.missing === 1 && t.pairs.length > 1))
    .sort(byInvestment);
}

/**
 * Teams by weakness type: this challenge's types in leader order (listed even when empty), then the player's teams for every type, then types
 * no leader has. A team for two types is listed under both; a team saved for one leader is listed under that leader's type.
 */
export function groupByType(teams: PlayerTeam[], challenge: GymChallenge): PlayerTeamGroup[] {
  const leaderTypes = [...new Set(challenge.leaders.map((l) => l.weaknessType).filter(Boolean))];
  const typesOf = ({ team }: PlayerTeam) => {
    const pinned = team.challengeId ? challenge.leaders.find((l) => l.slotNumber === team.leaderSlot)?.weaknessType : undefined;
    return pinned ? [pinned] : team.types;
  };
  const isForAll = (t: PlayerTeam) => forAllTypes(t.team) && !typesOf(t).length;
  const others = [...new Set(teams.flatMap(typesOf))].filter((t) => !leaderTypes.includes(t)).sort();
  const group = (type: string): PlayerTeamGroup => ({
    key: type, type, leaders: challenge.leaders.filter((l) => l.weaknessType === type).map((l) => l.leaderName), teams: teams.filter((t) => typesOf(t).includes(type)),
  });
  return [
    ...leaderTypes.map(group),
    ...(teams.some(isForAll) ? [{ key: "all", type: null, leaders: [], teams: teams.filter(isForAll) }] : []),
    ...others.map(group),
  ];
}
