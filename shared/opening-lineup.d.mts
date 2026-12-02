export interface OpeningCrewMember {
  memberId: string;
  /** Teams this player runs here, in preference order. Empty = any team they own that fits. */
  teamIds: string[];
}
export interface OpeningStep {
  id: string;
  name: string;
  circuits: number[];
  /** Empty = every leader. */
  leaderSlots: number[];
  crew: OpeningCrewMember[];
  /** Earliest event day the crew plays this step (null = any day). */
  day: number | null;
  /** When a team has no damage data yet: one run of this many tickets clears the battle. */
  ticketsPerClear: number | null;
  /** Let other players help once the crew can't continue (otherwise the battle waits for the crew). */
  othersHelp: boolean;
  notes: string;
}
export function stepCovers(step: Pick<OpeningStep, "circuits" | "leaderSlots">, leaderSlot: number, circuit: number): boolean;
export function stepsForCell<T extends Pick<OpeningStep, "circuits" | "leaderSlots">>(steps: T[] | undefined, leaderSlot: number, circuit: number): T[];
export function inCrew(step: Pick<OpeningStep, "crew">, memberId: string): boolean;
export function stepLabel(step: Pick<OpeningStep, "name" | "circuits" | "leaderSlots">, leaderName?: (slot: number) => string): string;
export function consumedLineupAttempts(
  steps: OpeningStep[] | undefined,
  cells: { leaderSlot: number; circuit: number; attempts: { id: string; memberId: string }[] }[],
  reports: { attemptId: string; memberId: string; leaderSlot: number; circuit: number; status: string }[],
): Set<string>;
