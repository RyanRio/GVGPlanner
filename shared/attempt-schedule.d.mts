import type { TicketRules } from "./ticket-rules.mjs";

export interface ScheduleAttempt {
  id: string;
  memberId: string;
  tickets: number;
  /** Set by hand: played no earlier than this day. */
  day: number | null;
}
export interface ScheduleCell {
  leaderSlot: number;
  circuit: number;
  attempts: ScheduleAttempt[];
}
export interface ScheduleReport {
  attemptId: string;
  leaderSlot: number;
  circuit: number;
  memberId: string;
  tickets: number;
  day: number;
  status: string;
  cleared: boolean;
}
export interface ScheduleInput {
  cells: ScheduleCell[];
  reports: ScheduleReport[];
  /** When tickets arrive and the daily attack limit (see ticketRules in ticket-rules.mjs). */
  rules: TicketRules;
  /** Leaders to schedule (default: every leader with a cell). */
  leaderSlots?: number[];
  /** Last circuit of the event (default: highest planned). */
  circuitCount?: number;
  /** First day open attempts may use, e.g. today's event day (default 1). */
  fromDay?: number;
  /** Last circuit the gym commits to; later circuits are tentative (scheduled with leftover tickets). */
  goalCircuit?: number;
  /** Event days each member can play (see eventAvailability). Members not listed can play any day. */
  availableDays?: Map<string, number[]>;
}
export interface ScheduledDay {
  /** null = doesn't fit in the event (see reason). */
  day: number | null;
  source: "reported" | "planned" | "auto";
  /** Set by hand for an earlier day than tickets/circuit order allow. */
  late?: boolean;
  /** The member isn't available that day: set by hand, or it fitted on no earlier day. */
  away?: boolean;
  /** The member already has their daily limit of attacks that day: set by hand, or it fitted on no earlier day. */
  overLimit?: boolean;
  /**
   * Why day is null, when its own tickets aren't the cause: an earlier attempt is stuck, or an earlier circuit has nothing planned.
   */
  reason?: "waiting" | "unplanned";
  /** In a circuit after the goal. */
  tentative?: boolean;
}
export type Gate =
  | { circuit: number; reason: "no-attempts" }
  /** Tentative circuit of a leader whose goal circuits don't fit. */
  | { circuit: number; reason: "goal-first" }
  /** Another leader's earlier planned circuit isn't done. */
  | { circuit: number; reason: "other-leaders" }
  /** The member already has their daily limit of attacks. */
  | { circuit: number; reason: "limit"; memberId: string; tickets: number; limit: number }
  | { circuit: number; reason: "unassigned"; tickets: number }
  | { circuit: number; reason: "planned-day"; memberId: string; tickets: number; day: number }
  | { circuit: number; reason: "tickets"; memberId: string; tickets: number; available: number; readyDay: number | null }
  /** Has the tickets, but the member can't play that day. readyDay = their next available day. */
  | { circuit: number; reason: "availability"; memberId: string; tickets: number; readyDay: number | null };
export interface DayStatus {
  day: number;
  /** through = last circuit done by the end of the day (null = none yet); gate = what stops the next one (null = plan done). */
  leaders: { slot: number; through: number | null; gate: Gate | null }[];
}
export interface Schedule {
  days: Map<string, ScheduledDay>;
  /** Goal circuits only. */
  timeline: DayStatus[];
  /** Set when the plan has tentative circuits (after goalCircuit). */
  goalCircuit?: number;
  /** Tentative circuits: how far each leader gets on the tickets left after the goal. */
  tentativeTimeline?: DayStatus[];
}
export function scheduleAttempts(input: ScheduleInput): Schedule;
export function describeUnfit(scheduled: ScheduledDay | undefined): string;
export function describeGate(gate: Gate | null, memberLabel?: (memberId: string) => string): string;
/** Runs reported, not cleared, and no planned attempt left: needs another (unplanned) attack. */
export function isStalled(
  attempts: { id: string }[],
  reports: { attemptId: string; status: string; cleared: boolean }[],
): boolean;
