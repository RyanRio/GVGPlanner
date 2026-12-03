import type { GymChallenge } from "../src/types";

export const CHALLENGE_EXPORT_SCHEMA: "gvgplanner.challenge.v1";
export interface TicketRow { tickets: number | null; seconds: number | null; syncBuff: number | null }
export const DEFAULT_TICKETS: TicketRow[];

export interface ExportPair { pairId: string; label: string }
export interface ExportUnit {
  position: "center" | "sides";
  hp: number | null; attack: number | null; defense: number | null;
  specialAttack: number | null; specialDefense: number | null; speed: number | null;
  weakness: string | null; focus: string | null; passives: string[]; adjustments: string[]; damageReduction: string | null;
}
export interface ExportBattle {
  circuit: number; slot: number; tierLabel: string | null; points: number | null; battleName: string | null;
  rule: string | null; ruleDescriptions: string[]; units: ExportUnit[];
}
export interface ChallengeExport {
  schema: "gvgplanner.challenge.v1";
  exportedAt: string;
  source: "hosted" | "local";
  challenge: { id: string; name: string; draft: boolean };
  tickets: TicketRow[];
  leaders: Array<{
    slot: number; name: string; bossType: string | null; weaknessType: string | null; effects: string[];
    importantPairs: Array<ExportPair & { damageCategory: string | null }>; rebuffPairs: ExportPair[];
  }>;
  setupPairs: Array<ExportPair & { category: string }>;
  battles: ExportBattle[];
}
export function buildChallengeExport(input: {
  challenge: GymChallenge; circuitCount: number; setupPairs?: Array<ExportPair & { category: string }>;
  exportedAt: string; source: "hosted" | "local";
}): ChallengeExport;
