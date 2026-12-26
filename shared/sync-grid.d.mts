export interface GridCell { cellId: number; abilityId: string; energyCost: number; requiredMoveLevel: number; x: number; y: number; z: number; orbCost?: number; learnsMoveId?: number }
export interface GridPair { id: string; displayName?: string; rarity?: number; grid: GridCell[] }
export interface GridMechanic { kind: string; stat?: string; value?: number; moveId?: number; passiveSkillId?: number }
export interface GridMove { id: number; name: string }
export type CellKind = "stat" | "power" | "accuracy" | "passive" | "effect" | "learn" | "other";

export function gridEnergyLimit(moveLevel: number): number;
export function hexDistance(a: GridCell, b: GridCell): number;
export function adjacent(a: GridCell, b: GridCell): boolean;
export function isFreeCell(cell: Pick<GridCell, "energyCost" | "learnsMoveId">): boolean;
export const LEARNED_MOVES: number;
export function connectedCells(pair: GridPair, selectedCellIds: Iterable<number>, moveLevel: number): Set<number>;
export function validateGrid(pair: GridPair, selectedCellIds: readonly number[], moveLevel: number, energyLimit?: number): { valid: boolean; energy: number; errors: string[] };
export interface GridState {
  energy: number; limit: number; remaining: number; valid: boolean; errors: string[];
  active: Set<number>; problems: Map<number, string>; addable: Set<number>;
  whyNot(cellId: number): string | null;
}
export function gridState(pair: GridPair, selectedCellIds: readonly number[], moveLevel: number): GridState;
export function toggleCell(pair: GridPair, selectedCellIds: readonly number[], moveLevel: number, cellId: number): {
  selection: number[]; changed: boolean; added: boolean; removed: number[]; reason: string | null;
};
export function pruneSelection(pair: GridPair, selectedCellIds: readonly number[], moveLevel: number): { selection: number[]; removed: number[] };
export function hexLayout<C extends GridCell>(grid: readonly C[], size?: number): {
  points: Array<{ cell: C; cx: number; cy: number }>; minX: number; minY: number; width: number; height: number;
};
export function hexPolygon(cx: number, cy: number, r: number): string;
export function cellKind(mechanic: GridMechanic | undefined | null): CellKind;
export const CELL_KIND_LABELS: Record<CellKind, string>;
export function gridTextMoves(pair: { moves: readonly GridMove[]; syncMove: GridMove | null }, moveNames?: Record<string, string>): GridMove[];
export function describeCell(mechanic: GridMechanic | undefined | null, moves: readonly GridMove[], passives: ReadonlyMap<number, { name: string; description: string }>): {
  kind: CellKind; title: string; detail: string; lines: string[];
};

export interface PomaGear { hp: number; attack: number; defense: number; specialAttack: number; specialDefense: number; speed: number }
export interface PomaState { roleLowBits: number; statRanks: number[]; boosts: number[]; syncBuff: number; hpPercent: number; status: number; interference: number; rebuffs: Array<[number, number]> }
export interface PomaSlot {
  trainerId: string; level: number; moveLevel: number; bonusLevel: number; superawakeningLevel: number; potential: number; rarity: number;
  exRoleEnabled: boolean; luckySkillId: number | null; hasGear: boolean; gear: PomaGear; selectedGridIndices: number[]; state: PomaState;
}
export interface PomaSlotInput {
  trainerId: string; level?: number; moveLevel?: number; bonusLevel?: number; superawakeningLevel?: number; potential?: number; rarity?: number;
  exRoleEnabled?: boolean; luckySkillId?: number | null; hasGear?: boolean; gear?: Partial<PomaGear>; selectedGridIndices: number[]; state?: Partial<PomaState>;
}
export const POMATOOLS_BASE: string;
export const POMATOOLS_DEFAULT_STATE: Readonly<PomaState>;
export const POMATOOLS_DEFAULT_GEAR: Readonly<PomaGear>;
export function decodePomaToolsLink(linkOrData: string): Array<PomaSlot | null>;
export function encodePomaToolsSnapshot(slots: ReadonlyArray<PomaSlotInput | null>): string;
export function cellIdsToPomaIndices(pair: GridPair, cellIds: readonly number[]): number[];
export function pomaIndicesToCellIds(pair: GridPair, indices: readonly number[]): number[];
export function pomaToolsLinkFor(pair: GridPair, cellIds: readonly number[], build?: {
  level?: number; potential?: number; moveLevel?: number | null; superawakening?: number | null; isEx?: boolean | null; exRoleUnlocked?: boolean | null; luckySkillId?: number | null;
}): string;
export function importPomaToolsForPair(linkOrData: string, pair: GridPair, label?: string): PomaSlot & { cellIds: number[] };
