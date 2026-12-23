// How strong each member's roster is for a challenge, and whom to prefer on which circuit. Pure functions.
//
// Members with weaker rosters do more on early circuits, where bosses have less HP, so stronger ones keep their tickets
// for later (Ryan, 2026-12-22). This is a preference in the suggestions' order only: nobody is left out by it.
//
// Strength = the investment in every owned pair the Pair Catalog lists for the challenge's weakness types or as a
// generalist: move level, plus one for EX and one for an EX role. Members are compared by rank, not by the raw sum.
import { hasExRole, moveLevel } from "./team-planning";
import { isGeneralistSection, type TypePairEntry } from "./type-pair-catalog";
import type { GymChallenge, ImportedMember, ImportedPair } from "../types";

/** The strongest or weakest roster's edge on the first and last circuit: 25% more or less useful damage per ticket. */
export const STRENGTH_WEIGHT = 0.25;

export interface RosterRank {
  /** 1 = strongest; equal rosters share a rank. */
  rank: number;
  of: number;
  /** -1 (weakest) to 1 (strongest); 0 when all are equal. */
  standing: number;
}

export const pairInvestment = (pair: ImportedPair) => moveLevel(pair) + Number(pair.isEx) + Number(hasExRole(pair));

export function rosterRanks(challenge: Pick<GymChallenge, "leaders">, members: ImportedMember[], typeCatalog: TypePairEntry[]): Map<string, RosterRank> {
  const types = new Set(challenge.leaders.map((l) => l.weaknessType));
  const useful = new Set(typeCatalog.filter((e) => types.has(e.usefulType) || isGeneralistSection(e.usefulType)).map((e) => e.pairId));
  const strengths = members.map((m) => ({ id: m.id, strength: m.pairs.reduce((sum, p) => sum + (useful.has(p.pairId) ? pairInvestment(p) : 0), 0) }));
  return new Map(strengths.map(({ id, strength }) => {
    const stronger = strengths.filter((s) => s.strength > strength).length;
    const weaker = strengths.filter((s) => s.strength < strength).length;
    return [id, { rank: stronger + 1, of: members.length, standing: members.length > 1 ? (weaker - stronger) / (members.length - 1) : 0 }];
  }));
}

/** Multiplier on useful damage per ticket when ordering: above 1 for weak rosters early and strong ones late. */
export function circuitPreference(standing: number, circuit: number, circuitCount: number) {
  const position = circuitCount > 1 ? (2 * (circuit - 1)) / (circuitCount - 1) - 1 : 0;
  return 1 + STRENGTH_WEIGHT * standing * position;
}
