import type { RoundStat } from "./run-result.mjs";
export type Position = "center" | "left" | "right";
export type Hp = Record<Position, number | null>;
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
}
export interface ChainEntry<R extends ChainReport = ChainReport> {
  report: R;
  damage: Hp;
  total: number;
  complete: boolean;
  /** A clear or a side at 0 HP: the damage is only a minimum of what the team can do. */
  lowerBound: boolean;
  perTicket: number | null;
  hpAfter: Hp;
}
export interface TeamSlots { slots: { pairId: string; alternates?: string[] }[] }
export interface SavedTeam extends TeamSlots { id: string; name: string; purpose: string }
export const POSITIONS: Position[];
export function orderCellReports<R extends ChainReport>(attemptIds: string[], reports: R[], slot: number, circuit: number): R[];
export function chainDamage<R extends ChainReport>(startHp: Hp, ordered: R[]): ChainEntry<R>[];
export function reportMatchesTeam(team: TeamSlots, reportTeam: string[]): boolean;
export function savedTeamFor<T extends SavedTeam>(pairIds: string[], purpose: string, templates: T[]): T | null;
export interface Summary {
  attempts: number;
  tickets: number;
  perTicket: number | null;
  centerPerTicket: number | null;
  min: number;
  max: number;
  sidesDown: boolean;
  centerDown: boolean;
}
export interface RunComparison {
  damage: number | null;
  perTicket: number | null;
  center: number | null;
  centerPerTicket: number | null;
  mode: "total" | "center";
  sidesDown: boolean;
  centerDown: boolean;
  centerRatio: number | null;
  basis: "team" | "leader" | "none";
  team: { name: string | null } | null;
  reference: Summary | null;
  sameTickets: boolean;
  ratio: number | null;
  expectedScore: number | null;
  points: number | null;
  others: (Summary & { name: string | null; pairIds: string[] })[];
}
export function compareRun(
  run: { leaderSlot: number; circuit: number; tickets: number; purpose: string; team: string[]; damage: number | null; hpBefore?: Hp | null; hpAfter?: Hp | null; excludeAttemptId?: string | null },
  data: { reports: ChainReport[]; cells?: { leaderSlot: number; circuit: number; attemptIds: string[] }[]; roundStats: RoundStat[]; templates?: SavedTeam[] },
): RunComparison;
export function describeComparison(c: RunComparison, options?: { leaderName?: string; runScore?: number | null }): string[];
