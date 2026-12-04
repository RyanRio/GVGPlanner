export type Position = "center" | "left" | "right";
export type Hp = Record<Position, number | null>;
export interface RoundStat { roundNumber: number; points: number; middleHp: number; sideHp: number }
export interface RunExtraction {
  leaderName?: string | null;
  tickets?: number | null;
  baseScore?: number | null;
  score?: number | null;
  cleared?: boolean | null;
  cheer?: string | null;
  units?: { hpPercent: number; damagePercent?: number | null; effects?: string[] }[];
}
export interface RunContext {
  leaders: { slot: number; name: string }[];
  roundStats: RoundStat[];
  circuitCount?: number;
  openCircuit?: (slot: number, candidates: number[]) => number | null;
  previousHp?: (slot: number, circuit: number) => Hp | null;
}
export interface RunResult {
  leaderSlot: number | null;
  circuit: number | null;
  circuitCandidates: number[];
  tickets: number | null;
  cleared: boolean;
  hpPercent: Record<Position, number> | null;
  /** Sides whose HP was estimated (cut off in the screenshot). */
  hpEstimated: Position[];
  hp: Hp;
  damage: number | null;
  damageFraction: number | null;
  score: number | null;
  baseScore: number | null;
  warnings: string[];
}
export function parseHpPercentText(text: string): Record<Position, number> | null;
export function matchLeader(name: string | null | undefined, leaders: { slot: number; name: string }[]): number | null;
export function statsFor(roundStats: RoundStat[], circuit: number): RoundStat | null;
export function unitMaxHp(roundStats: RoundStat[], circuit: number): Record<Position, number> | null;
export function circuitsForBaseScore(baseScore: number | null | undefined, roundStats: RoundStat[], circuitCount?: number): number[];
export function snapBaseScore(baseScore: number | null | undefined, roundStats: RoundStat[]): number | null;
export function damageFraction(score: number | null | undefined, baseScore: number | null | undefined): number | null;
export function hpFromPercent(percent: Record<Position, number> | null, max: Record<Position, number> | null): Hp;
export function interpretRun(extraction: RunExtraction, context: RunContext): RunResult;
export function describeRun(run: RunResult, leaderName?: string): string;
