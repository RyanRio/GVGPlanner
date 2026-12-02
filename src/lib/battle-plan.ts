import type {
  GymChallenge,
  GymChallengeLeader,
  ImportedMember,
} from "../types";
import { parameterLabel, roundParameter } from "./ticket-parameters";
import type { OpeningStep } from "../../shared/opening-lineup.mjs";
export type { OpeningStep, OpeningCrewMember } from "../../shared/opening-lineup.mjs";

export interface BattleAttempt {
  id: string;
  memberId: string;
  purpose: "setup" | "attack";
  tickets: number;
  day: number | null;
  team: string[];
  notes: string;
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
  if (challenge.notes?.startsWith("[Preparation draft]"))
    return "Battle details pending — preparation draft";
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
  if (challenge.notes?.startsWith("[Preparation draft]")) return "";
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
  const schedule = (challenge.datamine as { schedule?: { phase: string; start: string }[] } | null | undefined)?.schedule;
  const start = schedule?.find((s) => /^battle$/i.test(s.phase))?.start;
  const m = start?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, d, mo, y, h, mi, sec] = m.map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, sec || 0));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
export function ticketsReleased(day: number) {
  return day < 1 ? 0 : 12 + 3 * (Math.min(7, day) - 1);
}
export function pendingBattleAttempts(
  plan: BattlePlan,
  reports: BattleReport[],
) {
  const reported = new Set(
    reports.filter((r) => r.status !== "void").map((r) => r.attemptId),
  );
  const cleared = new Set(
    reports
      .filter((r) => r.status === "completed" && r.cleared)
      .map((r) => cellKey(r.leaderSlot, r.circuit)),
  );
  return plan.cells
    .filter((cell) => !cleared.has(cellKey(cell.leaderSlot, cell.circuit)))
    .flatMap((cell) =>
      cell.attempts
        .filter((a) => !reported.has(a.id))
        .map((attempt) => ({ cell, attempt })),
    );
}
export function earliestAffordableDay(tickets: number): number | null {
  for (let day = 1; day <= 7; day++)
    if (tickets <= ticketsReleased(day)) return day;
  return null;
}
export function playerBudget(
  plan: BattlePlan,
  reports: BattleReport[],
  memberId: string,
  day: number,
) {
  const spentReports = reports.filter(
    (report) =>
      report.memberId === memberId &&
      ["completed", "in_progress"].includes(report.status),
  );
  const pending = pendingBattleAttempts(plan, reports)
    .map(({ attempt }) => attempt)
    .filter((attempt) => attempt.memberId === memberId);
  const spent = spentReports
    .filter((report) => report.day <= day)
    .reduce((sum, report) => sum + report.tickets, 0);
  const actualTotal = spentReports.reduce(
    (sum, report) => sum + report.tickets,
    0,
  );
  const scheduled = pending
    .filter((attempt) => attempt.day !== null && attempt.day <= day)
    .reduce((sum, attempt) => sum + attempt.tickets, 0);
  const unscheduled = pending
    .filter((attempt) => attempt.day === null)
    .reduce((sum, attempt) => sum + attempt.tickets, 0);
  const pendingTotal = pending.reduce(
    (sum, attempt) => sum + attempt.tickets,
    0,
  );
  const breaches = Array.from({ length: 7 }, (_, index) => index + 1).filter(
    (d) =>
      spentReports
        .filter((r) => r.day <= d)
        .reduce((sum, r) => sum + r.tickets, 0) +
        pending
          .filter((a) => a.day !== null && a.day <= d)
          .reduce((sum, a) => sum + a.tickets, 0) >
      ticketsReleased(d),
  );
  return {
    released: ticketsReleased(day),
    spent,
    actualTotal,
    scheduled,
    unscheduled,
    pendingTotal,
    available: ticketsReleased(day) - spent,
    afterScheduled: ticketsReleased(day) - spent - scheduled,
    totalCommitted: actualTotal + pendingTotal,
    eventRemaining: 30 - actualTotal - pendingTotal,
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
