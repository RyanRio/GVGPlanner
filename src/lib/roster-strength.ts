// How strong each member's roster is for a challenge, and whom to prefer on which circuit. Pure functions.
//
// Members with weaker rosters do more on early circuits, where bosses have less HP, so stronger ones keep their tickets
// for later (Ryan, 2026-12-22). This is a preference in the suggestions' order only: nobody is left out by it.
//
// Strength = having the teams (Ryan): for each leader, how ready the member's best saved attack team of that leader's type
// is, added up. A team is as ready as its least ready pair, and a pair's readiness is its move level against what its
// scout type needs. EX and EX role are taken as given; a roster without them is missing input. Off-type teams don't
// count, since late circuits only take supereffective damage. Ties go to the readiness of the owned Pair Catalog pairs.
// Members are compared by rank, not by the raw sum.
import { fieldTeam, forAllTypes, moveLevel, teamsForLeader, type TeamTemplate } from "./team-planning";
import { isGeneralistSection, type TypePairEntry } from "./type-pair-catalog";
import type { CatalogPair, GymChallenge, ImportedMember, ImportedPair } from "../types";

/** The strongest or weakest roster's edge on the first and last circuit: 25% more or less useful damage per ticket. */
export const STRENGTH_WEIGHT = 0.25;

export interface RosterRank {
  /** 1 = strongest; equal rosters share a rank. */
  rank: number;
  of: number;
  /** -1 (weakest) to 1 (strongest); 0 when all are equal. */
  standing: number;
}

/** Pairs whose sync grid keeps growing at 4/5 and 5/5. Every other scout's grid is complete at 3/5. */
export const GROWS_PAST_3 = ["Master Fair Scout", "EX Master Fair Scout", "Arc Suit Fair Scout", "Poké Fair Scout"];

/**
 * 0 (no use) to 1 (what the gym wants), from the move level: 10/5 for EX Fair, 3/5 for the rest. Below 3/5, pairs that
 * stop growing there are no use, while fair pairs count in part. Poké Fair is treated like Master Fair.
 */
export function pairReadiness(pair: ImportedPair, acquisition: string | undefined) {
  const level = moveLevel(pair);
  if (acquisition === "EX Fair Scout") return Math.min(1, level / 10);
  if (level >= 3) return 1;
  return acquisition && GROWS_PAST_3.includes(acquisition) ? level / 3 : 0;
}

export interface RosterRankInput {
  challenge: GymChallenge;
  members: ImportedMember[];
  templates: TeamTemplate[];
  typeCatalog: TypePairEntry[];
  catalog: Map<string, CatalogPair>;
}

export function rosterRanks({ challenge, members, templates, typeCatalog, catalog }: RosterRankInput): Map<string, RosterRank> {
  const types = new Set(challenge.leaders.map((l) => l.weaknessType));
  const useful = new Set(typeCatalog.filter((e) => types.has(e.usefulType) || isGeneralistSection(e.usefulType)).map((e) => e.pairId));
  const attack = templates.filter((t) => t.purpose === "attack" && t.slots.length > 0 && !forAllTypes(t));
  const teams = challenge.leaders.map((l) => teamsForLeader(attack, challenge, l.slotNumber));
  const strengths = members.map((member) => {
    const ready = new Map(member.pairs.map((p) => [p.pairId, pairReadiness(p, catalog.get(p.pairId)?.acquisition)]));
    const teamReadiness = (team: TeamTemplate) => {
      const fit = fieldTeam(team, member);
      return fit.status === "full" ? Math.min(...fit.pairIds.map((id) => ready.get(id)!)) : 0;
    };
    const byTeams = teams.reduce((sum, list) => sum + Math.max(0, ...list.map(teamReadiness)), 0);
    const byPairs = member.pairs.reduce((sum, p) => sum + (useful.has(p.pairId) ? ready.get(p.pairId)! : 0), 0);
    return { id: member.id, byTeams, byPairs };
  });
  // Sums of tenths and thirds: differences this small are rounding.
  const compare = (a: (typeof strengths)[number], b: (typeof strengths)[number]) => {
    const teamGap = a.byTeams - b.byTeams;
    const gap = Math.abs(teamGap) > 1e-9 ? teamGap : a.byPairs - b.byPairs;
    return Math.abs(gap) > 1e-9 ? gap : 0;
  };
  return new Map(strengths.map((own) => {
    const stronger = strengths.filter((s) => compare(s, own) > 0).length;
    const weaker = strengths.filter((s) => compare(s, own) < 0).length;
    return [own.id, { rank: stronger + 1, of: members.length, standing: members.length > 1 ? (weaker - stronger) / (members.length - 1) : 0 }];
  }));
}

/** Multiplier on useful damage per ticket when ordering: above 1 for weak rosters early and strong ones late. */
export function circuitPreference(standing: number, circuit: number, circuitCount: number) {
  const position = circuitCount > 1 ? (2 * (circuit - 1)) / (circuitCount - 1) - 1 : 0;
  return 1 + STRENGTH_WEIGHT * standing * position;
}
