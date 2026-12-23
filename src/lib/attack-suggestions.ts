// Who could attack one battle, with which saved team, for how many tickets. Pure functions (no Supabase); the Battle
// Plan's "Suggest an attack" panel renders the result and the admin picks.
//
// - The gym wants every available ticket used, as efficiently as possible, so an inefficient attack is ranked low but
//   never hidden, and close calls go to the member with the most unplanned tickets.
// - Damage figures are rough (reports can name the wrong team or miss damage), so figures within CLOSE of the best one
//   count as equal.
// - Members with a role (see role-allocation.ts) move up where it applies and down elsewhere. For the others, weaker rosters are preferred on
//   early circuits and stronger ones on late circuits (see roster-strength.ts).
// - A clear needs the center and both sides at 0 HP. Damage past what an enemy still needs isn't useful.
// - A team with no figure is listed as unknown, with related teams for context. It is never counted as 0 or guessed.
import { applyBulk, battleRuleKey, getCell, isTentativeCircuit, newAttempt, playerBudget, type BattleAttempt, type BattlePlan, type BattleReport } from "./battle-plan";
import { TIGHT_MARGIN, type ClearChecker, type ClearUnit } from "./clear-check";
import { positions, type CellSummary, type Position } from "./damage-log";
import {
  buildLabel, damageProfile, fieldTeam, teamDamage, teamFitsBattle, teamsForLeader,
  type DamageValue, type EarlierDamage, type TeamTemplate, type TicketCount, type UnitDamage,
} from "./team-planning";
import { circuitPreference, pairReadiness, rosterRanks, type RosterRank } from "./roster-strength";
import { earlyCircuits, roleForBattle, type RoleFit } from "./role-allocation";
import type { TypePairEntry } from "./type-pair-catalog";
import type { CatalogPair, GymChallenge, ImportedMember } from "../types";

/** Damage per ticket within this share of the best counts as equal (about the spread between runs of one team). */
export const CLOSE = 0.25;
const TICKETS: TicketCount[] = [1, 2, 3];

/** finishes = the battle is expected to clear once this attack is added. */
export type SuggestionGroup = "finishes" | "helps";

export interface AttackSuggestion {
  memberId: string;
  team: TeamTemplate;
  pairIds: string[];
  /** Build of each pair, in pairIds order ("5EXR"). */
  builds: string[];
  /** How ready the lineup's move levels are (see pairReadiness), added up: only a last tie-break, since damage is per team. */
  investment: number;
  tickets: TicketCount;
  damage: DamageValue;
  /** The member's own recorded runs with this team at this ticket count. */
  own: (UnitDamage & { runs: number }) | null;
  group: SuggestionGroup;
  /** Finishes, but with less than the clear check's margin to spare. */
  tight: boolean;
  /** Damage the battle still needs that this attack would do, per ticket. */
  usefulPerTicket: number;
  /** The member's roster among the gym's, and the resulting multiplier on usefulPerTicket for the order. */
  roster: RosterRank;
  /** What the member's role says about this battle; it replaces the roster's part of the multiplier. */
  role: RoleFit;
  preference: number;
  /** The member's tickets with no planned use, before this attack. */
  unplanned: number;
}

export interface MemberSuggestion {
  best: AttackSuggestion;
  /** The member's other teams for this battle, best first. */
  others: AttackSuggestion[];
}

export interface RelatedTeam {
  team: TeamTemplate;
  sharedPairs: number;
  tickets: TicketCount;
  damage: DamageValue;
}

export interface UnknownTeam {
  team: TeamTemplate;
  /** Members who can field it and have tickets, most unplanned tickets first. */
  members: { memberId: string; pairIds: string[]; builds: string[]; unplanned: number; tickets: TicketCount }[];
  related: RelatedTeam[];
}

export interface AttackSuggestions {
  /** cleared / covered: the battle needs no further attack (covered = the plan is already likely to clear it). */
  state: "open" | "covered" | "cleared";
  members: MemberSuggestion[];
  unknown: UnknownTeam[];
  /** Later circuits with the same rule that "Fill later circuits" would copy this battle to. */
  copies: number[];
}

export interface AttackSuggestionInput {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  templates: TeamTemplate[];
  typeCatalog: TypePairEntry[];
  catalog: Map<string, CatalogPair>;
  checker: ClearChecker;
  /** This challenge's damage log, and earlier ones, for the member's own runs. */
  cells: CellSummary[];
  earlier?: EarlierDamage[];
}

const part = (p: Position) => (p === "center" ? "center" : "side");

/** What one more attack changes. Uses the check's own totals, so its caveats (stale HP, runs under way) carry over. */
function effect(units: Record<Position, Pick<ClearUnit, "hp" | "expected">>, damage: UnitDamage) {
  let useful = 0;
  let coverage = Infinity;
  for (const p of positions) {
    const { hp, expected } = units[p];
    if (hp === 0) continue;
    // Unknown HP: nothing to cap against, and no finish can be claimed.
    useful += hp === null ? damage[part(p)] : Math.min(damage[part(p)], Math.max(0, hp * TIGHT_MARGIN - expected));
    coverage = Math.min(coverage, hp === null ? 0 : (expected + damage[part(p)]) / hp);
  }
  return { useful, coverage };
}

/**
 * How many tickets a lineup should spend on a battle: the fewest that finish it, otherwise the most among the counts
 * that are about as efficient as the best (the gym wants every ticket used). null = no damage figure at any count.
 */
export function chooseTickets(units: Parameters<typeof effect>[0], figure: (tickets: TicketCount) => DamageValue | null, available: number) {
  const alreadyTight = effect(units, { center: 0, side: 0 }).coverage >= 1;
  const options = TICKETS.filter((t) => t <= available).flatMap((tickets) => {
    const damage = figure(tickets);
    if (!damage) return [];
    const { useful, coverage } = effect(units, damage);
    const finishes = coverage >= TIGHT_MARGIN || (coverage >= 1 && !alreadyTight);
    return [{ tickets, damage, group: (finishes ? "finishes" : "helps") as SuggestionGroup, tight: finishes && coverage < TIGHT_MARGIN, usefulPerTicket: useful / tickets }];
  });
  if (!options.length) return null;
  const top = Math.max(...options.map((o) => o.usefulPerTicket));
  return options.find((o) => o.group === "finishes") ?? [...options].reverse().find((o) => o.usefulPerTicket >= top * (1 - CLOSE))!;
}

/** A member's pairs for a team, with builds; null when they can't field it. */
export function lineupFor(team: TeamTemplate, member: ImportedMember, catalog: Map<string, CatalogPair>) {
  const fit = fieldTeam(team, member);
  if (fit.status !== "full") return null;
  const pairs = fit.pairIds.map((id) => member.pairs.find((p) => p.pairId === id)!);
  return {
    pairIds: fit.pairIds, builds: pairs.map(buildLabel),
    investment: pairs.reduce((sum, p) => sum + pairReadiness(p, catalog.get(p.pairId)?.acquisition), 0),
  };
}

/** Saved attack teams that can do damage in this battle under its rule. */
export function attackTeamsFor(input: Pick<AttackSuggestionInput, "challenge" | "templates" | "typeCatalog" | "catalog">, slot: number, circuit: number) {
  const { challenge, templates, typeCatalog, catalog } = input;
  const rule = battleRuleKey(challenge, circuit, slot);
  const weakness = challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "";
  return teamsForLeader(templates, challenge, slot).filter((t) =>
    t.purpose === "attack" && t.slots.length > 0 && teamFitsBattle(t, damageProfile(t, typeCatalog, catalog), rule, weakness));
}

/** Best first after the roster preference; figures within CLOSE of a band's best are equal, and there more unplanned tickets come first. */
export function rankClose<T extends Pick<AttackSuggestion, "usefulPerTicket" | "preference" | "unplanned" | "investment" | "memberId" | "team">>(list: T[]): T[] {
  const score = (s: T) => s.usefulPerTicket * s.preference;
  const sorted = [...list].sort((a, b) => score(b) - score(a));
  const out: T[] = [];
  while (sorted.length) {
    const floor = score(sorted[0]!) * (1 - CLOSE);
    const size = sorted.findIndex((s) => score(s) < floor);
    out.push(...sorted.splice(0, size < 0 ? sorted.length : size).sort((a, b) =>
      b.unplanned - a.unplanned || score(b) - score(a) || b.investment - a.investment || a.memberId.localeCompare(b.memberId) || a.team.name.localeCompare(b.team.name)));
  }
  return out;
}

/** Slots of `team` that another team can also fill, alternates included; each of the other team's slots counts once. */
function sharedPairs(team: TeamTemplate, other: TeamTemplate) {
  const left = other.slots.map((s) => [s.pairId, ...s.alternates]);
  let shared = 0;
  for (const slot of team.slots) {
    const at = left.findIndex((ids) => ids.includes(slot.pairId) || slot.alternates.some((id) => ids.includes(id)));
    if (at >= 0) { left.splice(at, 1); shared++; }
  }
  return shared;
}

export function suggestAttacks(input: AttackSuggestionInput, slot: number, circuit: number): AttackSuggestions {
  const { challenge, plan, reports, members, checker, cells, earlier = [] } = input;
  const base = checker.battle(slot, circuit);
  const rule = battleRuleKey(challenge, circuit, slot);
  const none: AttackSuggestions = { state: "open", members: [], unknown: [], copies: [] };
  if (base.status === "cleared") return { ...none, state: "cleared" };
  if (base.status === "likely") return { ...none, state: "covered" };

  const teams = attackTeamsFor(input, slot, circuit);
  const ranks = rosterRanks(input);

  // The check's own figure for a lineup, so the answer after adding the attack matches what was suggested.
  const figures = new Map<string, DamageValue | null>();
  const figure = (pairIds: string[], tickets: TicketCount) => {
    const key = `${tickets}:${[...pairIds].sort().join(",")}`;
    if (!figures.has(key)) figures.set(key, checker.project(slot, circuit, [{ purpose: "attack", tickets, team: pairIds }]).runs[0]?.damage ?? null);
    return figures.get(key)!;
  };
  const tentative = isTentativeCircuit(plan, circuit);
  const budgets = members.map((member) => {
    const b = playerBudget(plan, reports, member.id, 7);
    const mine = (list: CellSummary[]) => list.map((c) => ({ ...c, entries: c.entries.filter((e) => e.report.memberId === member.id) }));
    return { member, unplanned: tentative ? b.afterTentative : b.eventRemaining, cells: mine(cells), earlier: earlier.map((e) => ({ ...e, cells: mine(e.cells) })) };
  }).filter((b) => b.unplanned > 0);

  const earlyThrough = earlyCircuits(challenge, plan.circuitCount);
  const rows: AttackSuggestion[] = [];
  const unknown: UnknownTeam[] = [];
  const seen = new Set<string>();
  for (const team of teams) {
    const without: UnknownTeam["members"] = [];
    for (const { member, unplanned, cells: ownCells, earlier: ownEarlier } of budgets) {
      const fit = lineupFor(team, member, input.catalog);
      if (!fit) continue;
      // Two saved teams can come down to the same pairs for one member.
      const key = `${member.id}:${[...fit.pairIds].sort().join(",")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const pick = chooseTickets(base.units, (t) => figure(fit.pairIds, t), unplanned);
      if (!pick) {
        without.push({ memberId: member.id, pairIds: fit.pairIds, builds: fit.builds, unplanned, tickets: Math.min(3, unplanned) as TicketCount });
        continue;
      }
      const own = teamDamage({ ...team, estimates: {} }, ownCells, ownEarlier)[pick.tickets];
      const role = roleForBattle(plan.strategy, member.id, slot, circuit, earlyThrough);
      rows.push({
        memberId: member.id, team, ...fit, ...pick, unplanned,
        roster: ranks.get(member.id)!, role, preference: role?.factor ?? circuitPreference(ranks.get(member.id)!.standing, circuit, plan.circuitCount),
        own: own?.source === "measured" ? { center: own.center, side: own.side, runs: own.samples } : null,
      });
    }
    if (without.length) {
      without.sort((a, b) => b.unplanned - a.unplanned || a.memberId.localeCompare(b.memberId));
      unknown.push({ team, members: without, related: [] });
    }
  }

  for (const u of unknown)
    u.related = teams.flatMap((team) => {
      const shared = team.id === u.team.id ? 0 : sharedPairs(u.team, team);
      if (shared < 2) return [];
      const known = [...TICKETS].reverse().map((tickets) => ({ tickets, damage: figure(team.slots.map((s) => s.pairId), tickets) })).filter((k) => k.damage);
      const best = known.find((k) => k.damage!.source === "measured") ?? known.find((k) => k.damage!.source === "estimate");
      return best ? [{ team, sharedPairs: shared, tickets: best.tickets, damage: best.damage! }] : [];
    }).sort((a, b) => b.sharedPairs - a.sharedPairs || Number(b.damage.source === "measured") - Number(a.damage.source === "measured") || a.team.name.localeCompare(b.team.name));

  // One entry per member: the first of their attacks in the overall order, the rest behind it.
  const byMember = new Map<string, MemberSuggestion>();
  for (const s of (["finishes", "helps"] as const).flatMap((g) => rankClose(rows.filter((r) => r.group === g)))) {
    const entry = byMember.get(s.memberId);
    if (entry) entry.others.push(s);
    else byMember.set(s.memberId, { best: s, others: [] });
  }
  const copies = rule && circuit < plan.circuitCount
    ? applyBulk(plan, reports, challenge, slot, { from: circuit + 1, to: plan.circuitCount, overwrite: false, source: getCell(plan, slot, circuit), rules: [rule] }).changed
    : [];
  return { state: "open", members: [...byMember.values()], unknown, copies };
}

/** The planned attempt a suggestion turns into; the team's name goes in the notes, as when picking a team by hand. */
export function suggestedAttempt(s: { memberId: string; tickets: TicketCount; pairIds: string[] }, teamName: string): BattleAttempt {
  return { ...newAttempt("attack"), memberId: s.memberId, tickets: s.tickets, team: [...s.pairIds], notes: teamName };
}
