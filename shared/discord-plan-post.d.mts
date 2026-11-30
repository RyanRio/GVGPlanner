export interface PlanPostAttempt {
  id: string;
  memberId: string;
  purpose: "setup" | "attack";
  tickets: number;
  day: number | null;
  notes?: string;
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
  day: number;
  leaders: { slot: number; name: string; weakness?: string }[];
  cells: PlanPostCell[];
  reports: PlanPostReport[];
  /** Name for the UI copy, or a Discord mention for the bot. */
  memberLabel: (memberId: string) => string;
  ruleFor?: (leaderSlot: number, circuit: number) => string;
}
export interface PlanPost {
  chunks: string[];
  memberIds: string[];
  attemptCount: number;
  tickets: number;
}
export function buildPlanPost(input: PlanPostInput): PlanPost;
export function chunk(lines: string[], limit?: number): string[];
