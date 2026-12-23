// The best remaining use for tickets no plan uses yet, across every leader. Pure functions (no Supabase); the Players &
// Tickets view renders the result and the admin picks.
//
// - Circuits are worked in order, because no leader's next circuit opens until every leader has cleared this one.
// - Within a circuit: attacks that finish a battle first, then useful damage per ticket, with close figures going to the
//   member with the most tickets left (same order as "Suggest an attack").
// - Weaker rosters are preferred on early circuits and stronger ones on late circuits (see roster-strength.ts).
// - Suggestions are worked out together: each one counts on the ones before it, so two members aren't sent to finish the
//   same battle. An inefficient attack is still suggested when it is the only use for a member's tickets.
// - Only known damage is used. What a member could try with an unmeasured team is mentioned, never counted.
import { stepsForCell } from "../../shared/opening-lineup.mjs";
import { attackTeamsFor, chooseTickets, lineupFor, rankClose, suggestedAttempt, type SuggestionGroup } from "./attack-suggestions";
import { battleRuleKey, getCell, planSchedule, playerBudget, replaceCell, type BattlePlan, type BattleReport, type ScheduledDay } from "./battle-plan";
import { TIGHT_MARGIN, type ClearChecker } from "./clear-check";
import { positions } from "./damage-log";
import { earlyCircuits, roleForBattle, type RoleFit } from "./role-allocation";
import { circuitPreference, rosterRanks, type RosterRank } from "./roster-strength";
import type { DamageValue, TeamTemplate, TicketCount } from "./team-planning";
import type { TypePairEntry } from "./type-pair-catalog";
import type { CatalogPair, GymChallenge, ImportedMember } from "../types";

const MAX_ATTEMPTS = 30;

export interface LeftoverUse {
  leaderSlot: number;
  circuit: number;
  memberId: string;
  team: TeamTemplate;
  pairIds: string[];
  builds: string[];
  investment: number;
  tickets: TicketCount;
  damage: DamageValue;
  group: SuggestionGroup;
  tight: boolean;
  usefulPerTicket: number;
  /** The member's roster among the gym's, and the resulting multiplier on usefulPerTicket for the order. */
  roster: RosterRank;
  role: RoleFit;
  preference: number;
  /** The member's tickets without a use before this one. */
  unplanned: number;
  /** The battle already has a planned attack with no damage figure, so it may need less than this counts on. */
  uncertain: boolean;
  /** When it would be played if every suggestion were added; null day = it doesn't fit (see reason). */
  scheduled: ScheduledDay | null;
}

export interface LeftoverMember {
  memberId: string;
  /** Tickets with no planned use, goal and tentative circuits both counted. */
  unplanned: number;
  uses: LeftoverUse[];
  /** Tickets the suggestions don't use. */
  idle: number;
  /** Why tickets stay idle: no day left to play, no saved team that helps, or nothing left that needs damage once the suggestions are counted. */
  reason: "away" | "no-team" | "covered" | null;
  /** First battle the suggestions leave short where they can field a team with no figure. */
  untested: { leaderSlot: number; circuit: number; team: TeamTemplate } | null;
}

export interface LeftoverInput {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  templates: TeamTemplate[];
  typeCatalog: TypePairEntry[];
  catalog: Map<string, CatalogPair>;
  checker: ClearChecker;
  /** Event days each member can play; members not listed can play any day. */
  availableDays?: Map<string, number[]>;
  fromDay?: number;
}

export function leftoverTickets(input: LeftoverInput): LeftoverMember[] {
  const { challenge, plan, reports, members, checker, availableDays, fromDay = 1 } = input;
  const ranks = rosterRanks(input);
  const earlyThrough = earlyCircuits(challenge, plan.circuitCount);
  const rows = members.map((member) => {
    const unplanned = Math.max(0, playerBudget(plan, reports, member.id, 7).afterTentative);
    const days = availableDays?.get(member.id);
    return { member, unplanned, left: unplanned, away: Boolean(days && !days.some((d) => d >= fromDay)), uses: [] as LeftoverUse[], untested: null as LeftoverMember["untested"] };
  }).filter((r) => r.unplanned > 0);
  const players = rows.filter((r) => !r.away);

  // Who can field what depends only on the leader and its rule, so it is worked out once per rule.
  interface Lineup {
    team: TeamTemplate;
    pairIds: string[];
    members: { row: (typeof rows)[number]; builds: string[]; investment: number }[];
    figure: (tickets: TicketCount) => DamageValue | null;
  }
  const lineups = new Map<string, Lineup[]>();
  const lineupsFor = (slot: number, circuit: number) => {
    const key = `${slot}:${battleRuleKey(challenge, circuit, slot)}`;
    let list = lineups.get(key);
    if (list) return list;
    const byPairs = new Map<string, Lineup>();
    for (const team of attackTeamsFor(input, slot, circuit)) for (const row of players) {
      const fit = lineupFor(team, row.member, input.catalog);
      if (!fit) continue;
      const pairs = [...fit.pairIds].sort().join(",");
      let entry = byPairs.get(pairs);
      if (!entry) {
        const known = new Map<TicketCount, DamageValue | null>();
        entry = { team, pairIds: fit.pairIds, members: [], figure: (tickets) => {
          if (!known.has(tickets)) known.set(tickets, checker.project(slot, circuit, [{ purpose: "attack", tickets, team: fit.pairIds }]).runs[0]?.damage ?? null);
          return known.get(tickets)!;
        } };
        byPairs.set(pairs, entry);
      }
      if (!entry.members.some((m) => m.row === row)) entry.members.push({ row, builds: fit.builds, investment: fit.investment });
    }
    list = [...byPairs.values()];
    lineups.set(key, list);
    return list;
  };

  let needed = false;
  for (let circuit = 1; circuit <= plan.circuitCount; circuit++) {
    const battles = challenge.leaders.flatMap(({ slotNumber: slot }) => {
      // Opening-lineup battles are the crew's group effort.
      if (stepsForCell(plan.strategy?.opening ?? [], slot, circuit).length) return [];
      const check = checker.battle(slot, circuit);
      if (check.status === "cleared" || check.status === "likely" || positions.some((p) => check.units[p].hp === null)) return [];
      return [{ slot, units: structuredClone(check.units), attempts: getCell(plan, slot, circuit).attempts.length, uncertain: check.runs.some((r) => r.open && r.purpose === "attack") }];
    });
    for (;;) {
      const options = battles.filter((b) => b.attempts < MAX_ATTEMPTS).flatMap((battle) => lineupsFor(battle.slot, circuit).flatMap((lineup) =>
        // Members sharing a lineup differ only in what they can afford.
        [1, 2, 3].flatMap((cap) => {
          const able = lineup.members.filter((m) => (cap === 3 ? m.row.left >= 3 : m.row.left === cap));
          const pick = able.length ? chooseTickets(battle.units, lineup.figure, cap) : null;
          if (!pick || pick.usefulPerTicket <= 0) return [];
          return able.map((m) => ({ ...m, role: roleForBattle(plan.strategy, m.row.member.id, battle.slot, circuit, earlyThrough) })).map((m) => ({ battle, row: m.row, use: {
            leaderSlot: battle.slot, circuit, memberId: m.row.member.id, team: lineup.team, pairIds: lineup.pairIds, builds: m.builds, investment: m.investment,
            ...pick, roster: ranks.get(m.row.member.id)!, role: m.role, preference: m.role?.factor ?? circuitPreference(ranks.get(m.row.member.id)!.standing, circuit, plan.circuitCount), unplanned: m.row.left, uncertain: battle.uncertain, scheduled: null,
          } satisfies LeftoverUse as LeftoverUse }));
        })));
      const finishing = options.filter((o) => o.use.group === "finishes");
      const best = rankClose((finishing.length ? finishing : options).map((o) => ({ ...o.use, option: o })))[0]?.option;
      if (!best) break;
      best.row.uses.push(best.use);
      best.row.left -= best.use.tickets;
      best.battle.attempts++;
      for (const p of positions) best.battle.units[p].expected += p === "center" ? best.use.damage.center : best.use.damage.side;
    }
    // What still needs damage once the suggestions above are counted.
    const open = battles.filter((b) => b.attempts < MAX_ATTEMPTS && positions.some((p) => b.units[p].expected < b.units[p].hp! * TIGHT_MARGIN));
    if (open.length) needed = true;
    for (const row of players) if (row.left > 0 && !row.untested) {
      const battle = open.find((b) => lineupsFor(b.slot, circuit).some((l) => !l.figure(3) && l.members.some((m) => m.row === row)));
      if (battle) row.untested = { leaderSlot: battle.slot, circuit, team: lineupsFor(battle.slot, circuit).find((l) => !l.figure(3) && l.members.some((m) => m.row === row))!.team };
    }
  }

  // Days if all of them were added, with tickets, circuit order, availability and the daily limit.
  let next = plan;
  const ids = new Map<LeftoverUse, string>();
  for (const use of rows.flatMap((r) => r.uses)) {
    const attempt = suggestedAttempt(use, use.team.name);
    ids.set(use, attempt.id);
    const cell = getCell(next, use.leaderSlot, use.circuit);
    next = replaceCell(next, { ...cell, attempts: [...cell.attempts, attempt] });
  }
  const { days } = planSchedule(next, reports, { leaderSlots: challenge.leaders.map((l) => l.slotNumber), fromDay, availableDays });
  for (const [use, id] of ids) use.scheduled = days.get(id) ?? null;

  return rows.map((r): LeftoverMember => ({
    memberId: r.member.id, unplanned: r.unplanned, uses: r.uses, idle: r.left, untested: r.left > 0 ? r.untested : null,
    reason: !r.left ? null : r.away ? "away" : needed ? "no-team" : "covered",
  })).sort((a, b) => b.unplanned - a.unplanned || a.memberId.localeCompare(b.memberId));
}
