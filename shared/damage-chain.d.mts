import type { RoundStat } from "./run-result.mjs";
import type { OpeningStep } from "./opening-lineup.mjs";
export type Position = "center" | "left" | "right";
export type Hp = Record<Position, number | null>;
export type Flags = Record<Position, boolean>;
export interface ChainReport {
  id: string;
  attemptId: string;
  leaderSlot: number;
  circuit: number;
  memberId: string;
  purpose: "setup" | "attack";
  tickets: number;
  team: string[];
  status: string;
  cleared: boolean;
  hp: Hp;
  updatedAt?: string | null;
  /** Marked by a person as possibly wrong: shown, but left out of team damage. */
  uncertain?: boolean;
}
export interface Tentative {
  reason: "uncertain" | "unplanned" | "mismatch";
  text: string;
}
export interface ChainEntry<R extends ChainReport = ChainReport> {
  report: R;
  damage: Hp;
  total: number;
  complete: boolean;
  /** A clear or an enemy at 0 HP: some of the damage is only a minimum (see killed/exact). */
  lowerBound: boolean;
  /** The enemy went from alive to 0 HP in this run: its damage is a minimum. */
  killed: Flags;
  /** The enemy survived the run: its damage is exact. */
  exact: Flags;
  perTicket: number | null;
  hpAfter: Hp;
  /** Set by markTentative: recorded and shown, but left out of team damage. */
  tentative: Tentative | null;
}
export interface TeamSlots { slots: { pairId: string; alternates?: string[] }[] }
export interface SavedTeam extends TeamSlots { id: string; name: string; purpose: string }
export type RunScores = Map<string, { score: number; baseScore: number | null }> | Record<string, { score: number; baseScore: number | null }>;
export interface ChallengeRuns {
  reports: ChainReport[];
  cells?: { leaderSlot: number; circuit: number; attemptIds: string[] }[];
  roundStats: RoundStat[];
  scores?: RunScores | null;
  opening?: OpeningStep[];
}
export const POSITIONS: Position[];
export const TENTATIVE_TOLERANCE: number;
export function orderCellReports<R extends ChainReport>(attemptIds: string[], reports: R[], slot: number, circuit: number): R[];
export function chainDamage<R extends ChainReport>(startHp: Hp, ordered: R[]): ChainEntry<R>[];
export function scoreDamage(score: { score: number; baseScore: number | null } | null | undefined, fullTotal: number | null, points?: number | null): number | null;
export function tentativeReason(input: { uncertain?: boolean; planned?: boolean; chainTotal?: number | null; scoreTotal?: number | null; fullTotal?: number | null }): Tentative | null;
export function isPlannedReport(report: Pick<ChainReport, "attemptId" | "leaderSlot" | "circuit" | "memberId">, plannedIds: Set<string> | null, opening?: OpeningStep[]): boolean;
export function markTentative<E extends ChainEntry>(entries: E[], options?: { plannedIds?: Set<string> | null; opening?: OpeningStep[]; scores?: RunScores | null; fullHp?: Hp | null; points?: number | null }): E[];
export function challengeEntries(data: ChallengeRuns, leaderSlot?: number | null): ChainEntry[];
export interface EnemyPart { value: number | null; atLeast: boolean; samples: number }
export function enemySummary(entries: ChainEntry<any>[], options?: { perTicket?: boolean }): { center: EnemyPart; side: EnemyPart; total: EnemyPart };
export function describeHits(damage: Hp, killed: Flags): string;
export function challengeShortName(name: string | null | undefined): string;
export function setupRanBefore(attemptIds: string[], reports: ChainReport[], run: { leaderSlot: number; circuit: number; attemptId?: string | null }): boolean;
export function reportMatchesTeam(team: TeamSlots, reportTeam: string[]): boolean;
export function savedTeamFor<T extends SavedTeam>(pairIds: string[], purpose: string, templates: T[]): T | null;
export interface Summary {
  attempts: number;
  tickets: number;
  perTicket: number | null;
  totalAtLeast: boolean;
  centerPerTicket: number | null;
  centerAtLeast: boolean;
  sidePerTicket: number | null;
  sideAtLeast: boolean;
  min: number | null;
  max: number | null;
  sidesDown: boolean;
  centerDown: boolean;
}
export interface RunComparison {
  damage: number | null;
  perTicket: number | null;
  center: number | null;
  centerPerTicket: number | null;
  hits: Hp;
  killed: Flags;
  mode: "total" | "center";
  sidesDown: boolean;
  centerDown: boolean;
  centerRatio: number | null;
  basis: "team" | "earlier" | "leader" | "none";
  /** Short name of the earlier challenge used (basis "earlier"), e.g. "No. 5". */
  from: string | null;
  team: { name: string | null } | null;
  reference: Summary | null;
  sameTickets: boolean;
  ratio: number | null;
  expectedScore: number | null;
  points: number | null;
  others: (Summary & { name: string | null; pairIds: string[] })[];
  tentative: Tentative | null;
  /** Tentative runs on this leader left out of the reference. */
  leftOut: number;
}
export function compareRun(
  run: { leaderSlot: number; circuit: number; tickets: number; purpose: string; team: string[]; damage: number | null; hpBefore?: Hp | null; hpAfter?: Hp | null; excludeAttemptId?: string | null; planned?: boolean; scoreDamage?: number | null },
  data: ChallengeRuns & { templates?: SavedTeam[]; earlier?: (ChallengeRuns & { name: string })[] },
): RunComparison;
export function describeComparison(c: RunComparison, options?: { leaderName?: string; runScore?: number | null }): string[];
