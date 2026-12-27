import type {
  GymChallenge,
  GymChallengeLeader,
  ImportedMember,
} from "../types";
import type { AttemptPlay } from "./attempt-play";
import { draftKnownRule } from "../../shared/battle-rule.mjs";
import { parameterLabel, roundParameter } from "./ticket-parameters";
import type { OpeningStep } from "../../shared/opening-lineup.mjs";
import { battleStartFromSchedule } from "../../shared/event-start.mjs";
import { describeUnfit, scheduleAttempts, type Schedule, type ScheduledDay } from "../../shared/attempt-schedule.mjs";
import { dayAffording, EVENT_DAYS, EVENT_TICKETS, ticketRules, ticketsReleased, type TicketRelease, type TicketRules } from "../../shared/ticket-rules.mjs";
export type { Schedule, ScheduledDay, DayStatus, Gate } from "../../shared/attempt-schedule.mjs";
export { describeGate, describeUnfit, isStalled } from "../../shared/attempt-schedule.mjs";
export type { OpeningStep, OpeningCrewMember } from "../../shared/opening-lineup.mjs";

export interface BattleAttempt {
  id: string;
  memberId: string;
  purpose: "setup" | "attack";
  tickets: number;
  day: number | null;
  team: string[];
  notes: string;
  /** Its rotation, or what it leaves on the enemies (attempt-play.ts); left out: nobody said. */
  play?: AttemptPlay;
}
export interface BattleCell {
  leaderSlot: number;
  circuit: number;
  overridden: boolean;
  notes: string;
  attempts: BattleAttempt[];
}
export interface RotationPreset {
  id: string;
  name: string;
  leaderSlot: number;
  rule: string;
  attempts: BattleAttempt[];
}
export interface BattlePlan {
  strategy?: ChallengeStrategy;
  version: number;
  startAt: string | null;
  /** The datamine's battle start, set on load and never saved: the event start when startAt is empty. */
  datamineStart?: string | null;
  circuitCount: number;
  presets: RotationPreset[];
  cells: BattleCell[];
}
export interface PlayerAllocation {
  id: string;
  leaderSlot: number;
  memberId: string;
  role: "attack" | "setup" | "finisher" | "helper";
  ticketBudget: number | null;
  conditional: boolean;
  pairIds: string[];
  notes: string;
}
export interface ChallengeStrategy {
  allocations: PlayerAllocation[];
  dayOneMemberIds: string[];
  notes: string;
  /** Early circuits handled as group efforts by fixed crews (see shared/opening-lineup.mjs). */
  opening?: OpeningStep[];
  /**
   * Last circuit the gym commits to. Later circuits (up to circuitCount) are tentative: they get
   * their own ticket totals and only use tickets left after the goal. Unset = every circuit is goal.
   */
  goalCircuit?: number | null;
  /** How tickets arrive; unset = from the event's start date (see shared/ticket-rules.mjs). */
  ticketRelease?: TicketRelease | null;
  /** Most attacks a player is given per day; unset = the release's default. */
  attacksPerDay?: number | null;
  /** Players who do more or less than that per day, by member id. */
  playerAttacksPerDay?: Record<string, number>;
}
export const emptyStrategy = (): ChallengeStrategy => ({
  allocations: [],
  dayOneMemberIds: [],
  notes: "",
});
export interface BattleReport {
  id: string;
  revision: number;
  attemptId: string;
  leaderSlot: number;
  circuit: number;
  memberId: string;
  purpose: "setup" | "attack";
  tickets: number;
  day: number;
  team: string[];
  status: "in_progress" | "completed" | "skipped" | "void";
  cleared: boolean;
  hp: { center: number | null; left: number | null; right: number | null };
  notes: string;
  updatedAt?: string;
  /**
   * Run context, for comparing calculated with recorded damage (all optional; null = not recorded).
   * Absent keys keep the stored value when saving; null clears it.
   */
  /** Did a setup run before this one in the same battle? */
  setupBefore?: boolean | null;
  /** Roster player who cheered the run, and the cheering pair (SyncPairsTracker id). */
  cheerMemberId?: string | null;
  cheerPairId?: string | null;
  /** Rotation used: a saved simulator battle for this leader and/or a short note. */
  rotationSimulationId?: string | null;
  rotationText?: string | null;
  /** The report may be wrong (wrong team, damage that doesn't fit): it stays, but doesn't count for team damage. */
  uncertain?: boolean;
}
export const emptyBattlePlan = (): BattlePlan => ({
  version: 0,
  startAt: null,
  circuitCount: 15,
  presets: [],
  cells: [],
});
export const cellKey = (slot: number, circuit: number) => `${slot}:${circuit}`;
export const newAttempt = (
  purpose: BattleAttempt["purpose"] = "attack",
): BattleAttempt => ({
  id: crypto.randomUUID(),
  memberId: "",
  purpose,
  tickets: purpose === "setup" ? 1 : 3,
  day: null,
  team: [],
  notes: "",
});
export const cloneAttempts = (attempts: BattleAttempt[]): BattleAttempt[] =>
  attempts.map((attempt) => ({
    ...attempt,
    id: crypto.randomUUID(),
    team: [...attempt.team],
  }));
export function getCell(
  plan: BattlePlan,
  leaderSlot: number,
  circuit: number,
): BattleCell {
  return (
    plan.cells.find(
      (cell) => cell.leaderSlot === leaderSlot && cell.circuit === circuit,
    ) ?? { leaderSlot, circuit, overridden: false, notes: "", attempts: [] }
  );
}
export function replaceCell(plan: BattlePlan, cell: BattleCell): BattlePlan {
  return {
    ...plan,
    cells: [
      ...plan.cells.filter(
        (old) =>
          cellKey(old.leaderSlot, old.circuit) !==
          cellKey(cell.leaderSlot, cell.circuit),
      ),
      cell,
    ],
  };
}
export function activeReport(reports: BattleReport[], attemptId: string) {
  return reports.find(
    (report) => report.attemptId === attemptId && report.status !== "void",
  );
}
export function cellReports(
  reports: BattleReport[],
  slot: number,
  circuit: number,
) {
  return reports.filter(
    (report) =>
      report.leaderSlot === slot &&
      report.circuit === circuit &&
      report.status !== "void",
  );
}
export function battleRule(
  challenge: GymChallenge,
  circuit: number,
  slot: number,
) {
  if (challenge.notes?.startsWith("[Preparation draft]")) {
    const known = draftKnownRule(Object.values(challenge.modifiers), circuit);
    return `Battle details pending — preparation draft${known ? `; ${parameterLabel(known)}` : ""}`;
  }
  try {
    return parameterLabel(
      roundParameter(
        challenge.datamine,
        Object.values(challenge.modifiers),
        circuit,
        slot,
      ),
    );
  } catch {
    return "Battle rules unavailable";
  }
}
export function battleRuleKey(
  challenge: GymChallenge,
  circuit: number,
  slot: number,
) {
  if (challenge.notes?.startsWith("[Preparation draft]")) return draftKnownRule(Object.values(challenge.modifiers), circuit);
  try {
    return roundParameter(
      challenge.datamine,
      Object.values(challenge.modifiers),
      circuit,
      slot,
    );
  } catch {
    return "";
  }
}
export function eventDay(
  startAt: string | null,
  now = Date.now(),
): number | null {
  if (!startAt) return null;
  return Math.max(
    0,
    Math.min(7, Math.floor((now - new Date(startAt).getTime()) / 86400000) + 1),
  );
}
/**
 * Battle-phase start from the datamine schedule ("3/12/2026 06:00:00", day/month/year).
 * Pokémon Masters resets at 06:00 UTC (15:00 JST), so datamine times are read as UTC.
 */
export function datamineBattleStart(challenge: Pick<GymChallenge, "datamine">): string | null {
  return battleStartFromSchedule((challenge.datamine as { schedule?: unknown } | null | undefined)?.schedule);
}
/** When this challenge's tickets arrive, and its daily attack limit. */
export const planTicketRules = (plan: Pick<BattlePlan, "startAt" | "datamineStart" | "strategy">): TicketRules =>
  ticketRules(plan.strategy, plan.startAt ?? plan.datamineStart);
/** Last goal circuit: the strategy's goal, capped at the circuits shown. */
export function goalCircuit(plan: Pick<BattlePlan, "circuitCount" | "strategy">) {
  const goal = plan.strategy?.goalCircuit;
  return goal && goal >= 1 ? Math.min(goal, plan.circuitCount) : plan.circuitCount;
}
/** A circuit after the goal: planned with leftover tickets, counted separately. */
export const isTentativeCircuit = (plan: Pick<BattlePlan, "circuitCount" | "strategy">, circuit: number) => circuit > goalCircuit(plan);
/**
 * Unreported attempts that still count (not on a cleared battle). scope: "goal" = circuits up to the
 * goal, "tentative" = after it; default both.
 */
export function pendingBattleAttempts(
  plan: BattlePlan,
  reports: BattleReport[],
  scope?: "goal" | "tentative",
) {
  const reported = new Set(
    reports.filter((r) => r.status !== "void").map((r) => r.attemptId),
  );
  const cleared = new Set(
    reports
      .filter((r) => r.status === "completed" && r.cleared)
      .map((r) => cellKey(r.leaderSlot, r.circuit)),
  );
  const goal = goalCircuit(plan);
  return plan.cells
    .filter((cell) => !cleared.has(cellKey(cell.leaderSlot, cell.circuit)))
    .filter((cell) => !scope || (scope === "goal") === (cell.circuit <= goal))
    .flatMap((cell) =>
      cell.attempts
        .filter((a) => !reported.has(a.id))
        .map((attempt) => ({ cell, attempt })),
    );
}
/**
 * Event day for every attempt: reported day, the day set by hand (a floor), or the earliest day
 * the member's tickets and daily attack limit allow in circuit order (see shared/attempt-schedule.mjs). fromDay keeps
 * open attempts off days already past; availableDays keeps them on days the member can play.
 */
export function planSchedule(plan: BattlePlan, reports: BattleReport[], options: { leaderSlots?: number[]; fromDay?: number; availableDays?: Map<string, number[]> } = {}): Schedule {
  return scheduleAttempts({ cells: plan.cells, reports, rules: planTicketRules(plan), circuitCount: plan.circuitCount, goalCircuit: goalCircuit(plan), leaderSlots: options.leaderSlots, fromDay: options.fromDay, availableDays: options.availableDays });
}
/** The day an attempt is played on: scheduled when known, else the day set by hand. */
export const attemptDay = (attempt: Pick<BattleAttempt, "id" | "day">, schedule?: Schedule) =>
  schedule?.days.get(attempt.id)?.day ?? (schedule ? null : attempt.day);
export function dayLabel(attempt: Pick<BattleAttempt, "id" | "day">, schedule?: Schedule) {
  const s: ScheduledDay | undefined = schedule?.days.get(attempt.id);
  if (!s) return attempt.day ? `day ${attempt.day}` : "unscheduled";
  if (s.day === null) return describeUnfit(s);
  return `day ${s.day}${s.source === "auto" ? " (auto)" : s.late ? ` (set ${attempt.day})` : ""}${s.away ? " (not available)" : ""}${s.overLimit ? " (over the daily limit)" : ""}`;
}
export interface ScheduleProblem {
  cell: BattleCell;
  attempt: BattleAttempt;
  /** null = no suitable day exists; otherwise the unsuitable day set by hand. */
  day: number | null;
  cause: "availability" | "limit";
}
/** Open attempts availability or the daily limit gets in the way of: no day at all, or set by hand on such a day. */
export function scheduleProblems(plan: BattlePlan, schedule: Schedule): ScheduleProblem[] {
  return plan.cells.flatMap((cell) =>
    cell.attempts.flatMap((attempt): ScheduleProblem[] => {
      const s = schedule.days.get(attempt.id);
      if (s?.away || s?.reason === "availability") return [{ cell, attempt, day: s.day, cause: "availability" }];
      return s?.overLimit || s?.reason === "limit" ? [{ cell, attempt, day: s.day, cause: "limit" }] : [];
    }),
  );
}
export function playerBudget(
  plan: BattlePlan,
  reports: BattleReport[],
  memberId: string,
  day: number,
  /** Use scheduled days (auto days for attempts without one). Without it only hand-set days count. */
  schedule?: Schedule,
) {
  const { release } = planTicketRules(plan);
  const released = ticketsReleased(day, release);
  const dayOf = (a: BattleAttempt) => (schedule ? attemptDay(a, schedule) : a.day);
  const spentReports = reports.filter(
    (report) =>
      report.memberId === memberId &&
      ["completed", "in_progress"].includes(report.status),
  );
  // Goal work only; tentative circuits (after the goal) are counted separately below.
  const pending = pendingBattleAttempts(plan, reports, "goal")
    .map(({ attempt }) => attempt)
    .filter((attempt) => attempt.memberId === memberId);
  const tentative = pendingBattleAttempts(plan, reports, "tentative")
    .map(({ attempt }) => attempt)
    .filter((attempt) => attempt.memberId === memberId);
  const tentativeTotal = tentative.reduce((sum, attempt) => sum + attempt.tickets, 0);
  const spent = spentReports
    .filter((report) => report.day <= day)
    .reduce((sum, report) => sum + report.tickets, 0);
  const actualTotal = spentReports.reduce(
    (sum, report) => sum + report.tickets,
    0,
  );
  const scheduled = pending
    .filter((attempt) => dayOf(attempt) !== null && dayOf(attempt)! <= day)
    .reduce((sum, attempt) => sum + attempt.tickets, 0);
  const unscheduled = pending
    .filter((attempt) => dayOf(attempt) === null)
    .reduce((sum, attempt) => sum + attempt.tickets, 0);
  const pendingTotal = pending.reduce(
    (sum, attempt) => sum + attempt.tickets,
    0,
  );
  const breaches = Array.from({ length: EVENT_DAYS }, (_, index) => index + 1).filter(
    (d) =>
      spentReports
        .filter((r) => r.day <= d)
        .reduce((sum, r) => sum + r.tickets, 0) +
        pending
          .filter((a) => dayOf(a) !== null && dayOf(a)! <= d)
          .reduce((sum, a) => sum + a.tickets, 0) >
      ticketsReleased(d, release),
  );
  return {
    released,
    spent,
    actualTotal,
    scheduled,
    unscheduled,
    pendingTotal,
    available: released - spent,
    afterScheduled: released - spent - scheduled,
    /** Attacks on this day alone: runs reported plus attempts placed on it, tentative ones included. */
    attacksToday: spentReports.filter((r) => r.day === day).length + [...pending, ...tentative].filter((a) => dayOf(a) === day).length,
    /** First day the member has the tickets for one more attempt; null = over the event's total. */
    affordableFrom: (tickets: number) => dayAffording(spent + tickets, release),
    totalCommitted: actualTotal + pendingTotal,
    eventRemaining: EVENT_TICKETS - actualTotal - pendingTotal,
    /** Tickets planned on tentative circuits, the part that doesn't fit, and what's left after them. */
    tentativeTotal,
    tentativeUnfit: tentative.filter((a) => dayOf(a) === null).reduce((sum, a) => sum + a.tickets, 0),
    afterTentative: EVENT_TICKETS - actualTotal - pendingTotal - tentativeTotal,
    breaches,
  };
}
export interface BulkOptions {
  from: number;
  to: number;
  overwrite: boolean;
  setupMemberId?: string;
  preset?: RotationPreset;
  source?: BattleCell;
  rule?: string;
  /** Only these battle rules (parameters); empty/undefined = all. */
  rules?: string[];
}
export function applyBulk(
  plan: BattlePlan,
  reports: BattleReport[],
  challenge: GymChallenge,
  slot: number,
  options: BulkOptions,
) {
  let next = plan;
  const changed: number[] = [],
    protectedCircuits: number[] = [],
    overriddenCircuits: number[] = [];
  for (
    let circuit = options.from;
    circuit <= Math.min(options.to, plan.circuitCount);
    circuit++
  ) {
    if (
      options.rule &&
      battleRuleKey(challenge, circuit, slot) !== options.rule
    )
      continue;
    if (
      options.rules?.length &&
      !options.rules.includes(battleRuleKey(challenge, circuit, slot))
    )
      continue;
    const old = getCell(plan, slot, circuit);
    if (cellReports(reports, slot, circuit).length) {
      protectedCircuits.push(circuit);
      continue;
    }
    if (old.overridden && !options.overwrite) {
      overriddenCircuits.push(circuit);
      continue;
    }
    let attempts = cloneAttempts(
      options.preset?.attempts ?? options.source?.attempts ?? old.attempts,
    );
    if (options.setupMemberId !== undefined) {
      const setups = attempts.filter((a) => a.purpose === "setup");
      attempts = options.setupMemberId
        ? attempts.map((a) =>
            a.purpose === "setup"
              ? { ...a, memberId: options.setupMemberId! }
              : a,
          )
        : attempts.filter((a) => a.purpose !== "setup");
      if (options.setupMemberId && !setups.length)
        attempts.unshift({
          ...newAttempt("setup"),
          memberId: options.setupMemberId,
        });
    }
    next = replaceCell(next, {
      ...old,
      attempts,
      notes: options.source?.notes ?? old.notes,
      overridden: false,
    });
    changed.push(circuit);
  }
  return { plan: next, changed, protectedCircuits, overriddenCircuits };
}
export function nextCircuit(
  plan: BattlePlan,
  reports: BattleReport[],
  slot: number,
) {
  for (let circuit = 1; circuit <= plan.circuitCount; circuit++)
    if (
      !cellReports(reports, slot, circuit).some(
        (report) => report.status === "completed" && report.cleared,
      )
    )
      return circuit;
  return null;
}
export function seedSpecialists(
  plan: BattlePlan,
  leaders: GymChallengeLeader[],
  assignments: GymChallenge["manualAssignments"],
) {
  return {
    ...plan,
    presets: [
      ...plan.presets,
      ...leaders.flatMap((leader) => {
        const members = [
          assignments[leader.slotNumber]?.primaryMemberId,
          assignments[leader.slotNumber]?.secondaryMemberId,
        ].filter(Boolean);
        return members.length
          ? [
              {
                id: crypto.randomUUID(),
                name: `${leader.leaderName} specialists`,
                leaderSlot: leader.slotNumber,
                rule: "",
                attempts: members.map((memberId) => ({
                  ...newAttempt(),
                  memberId,
                })),
              },
            ]
          : [];
      }),
    ],
  };
}
export function ownershipWarnings(
  attempt: BattleAttempt,
  members: ImportedMember[],
) {
  const member = members.find((entry) => entry.id === attempt.memberId);
  return attempt.team.filter(
    (id) => !member?.pairs.some((pair) => pair.pairId === id),
  );
}
