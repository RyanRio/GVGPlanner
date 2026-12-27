import type { AttemptPlay } from "../src/lib/attempt-play";

export interface PlanPostAttempt {
  id: string;
  memberId: string;
  purpose: "setup" | "attack";
  tickets: number;
  day: number | null;
  /** Pair ids (SyncPairsTracker canonical ids). */
  team?: string[];
  notes?: string;
  play?: AttemptPlay;
}
export interface PlanPostCell {
  leaderSlot: number;
  circuit: number;
  notes?: string;
  attempts: PlanPostAttempt[];
}
export interface PlanPostReport {
  attemptId: string;
  leaderSlot: number;
  circuit: number;
  status: string;
  cleared: boolean;
}
export interface PlanPostInput {
  challengeName: string;
  /** One event day, or null for every day. */
  day: number | null;
  /** Only these circuits (inclusive). Omit for all. */
  circuits?: { from?: number; to?: number };
  leaders: { slot: number; name: string; weakness?: string }[];
  cells: PlanPostCell[];
  reports: PlanPostReport[];
  /** Name for the UI copy, or a Discord mention for the bot. */
  memberLabel: (memberId: string) => string;
  /** Battle rule shown after the leader, e.g. "Physical only"; "" for none. */
  ruleFor?: (leaderSlot: number, circuit: number) => string;
  /** Display name for a pair id. Default: the id. */
  pairLabel?: (pairId: string) => string;
  /** Team library names: an attempt note equal to one of these is dropped, since the pairs are shown. */
  teamNames?: string[];
  /** The saved team's notes for an attempt (shown on a line under it); "" for none. */
  teamNotes?: (attempt: PlanPostAttempt) => string;
  /** What to play, or what to leave on the enemies (attempt-play-text.mjs); "" for none. */
  playOf?: (attempt: PlanPostAttempt, cell: PlanPostCell) => string;
  /** Day each attempt is played (e.g. automatic days from attempt-schedule). Default: its set day. */
  dayOf?: (attempt: PlanPostAttempt) => number | null;
  /** Only these players' attempts (e.g. one player's own). */
  memberIds?: string[];
  /** Only these leaders' battles (e.g. a leader channel post); a single leader is named in the title. */
  leaderSlots?: number[];
}
export interface PlanPost {
  chunks: string[];
  memberIds: string[];
  /** Ids of the attempts listed. */
  attemptIds: string[];
  attemptCount: number;
  /** Battles shown as needing another attack (runs reported, not cleared, nothing left planned). */
  stalledCount: number;
  tickets: number;
}
export function buildPlanPost(input: PlanPostInput): PlanPost;
export function chunk(lines: string[], limit?: number): string[];
