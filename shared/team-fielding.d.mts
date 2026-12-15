export interface FieldingPair { pairId: string; rawValue: string; syncLevel: number; isEx: boolean }
export interface FieldingTeam { slots: ReadonlyArray<{ pairId: string; alternates?: readonly string[] }> }
export type SlotFit = { slot: number; pairId: string | null; build: string; ok: boolean };
export type Fielding = { status: "full" | "partial" | "none"; pairIds: string[]; slots: SlotFit[]; missing: number };

export function moveLevel(pair: Pick<FieldingPair, "rawValue" | "syncLevel">): number;
export function hasExRole(pair: Pick<FieldingPair, "rawValue">): boolean;
export function buildLabel(pair: Pick<FieldingPair, "rawValue" | "syncLevel" | "isEx">): string;
export function fieldTeam(team: FieldingTeam, member: { pairs: ReadonlyArray<Pick<FieldingPair, "pairId" | "rawValue" | "syncLevel" | "isEx">> }): Fielding;
