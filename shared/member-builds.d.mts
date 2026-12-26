import type { FieldingPair } from "./team-fielding.mjs";

export interface SharedGear { attack: number; specialAttack: number; moveDamagePercent: number; syncDamagePercent: number }
export interface GearField { key: keyof SharedGear; label: string; short: string; max: number; percent: boolean }
export interface SharedBuild {
  id: string;
  memberSlug: string | null;
  pairId: string;
  name: string;
  isDefault: boolean;
  moveLevel: number | null;
  isEx: boolean | null;
  exRoleUnlocked: boolean | null;
  superawakening: number | null;
  potential: number;
  level: number;
  luckySkillId: number | null;
  gridCellIds: number[];
  gridLink: string;
  gear: SharedGear;
  notes: string;
  copiedFromId: string | null;
  updatedAt?: string;
}
export interface PomaSnapshot { trainerId: string; level: number; moveLevel: number; superawakeningLevel: number; potential: number; exRoleEnabled: boolean; rarity?: number; selectedGridIndices: number[] }

export const GEAR_FIELDS: readonly GearField[];
export const NO_GEAR: Readonly<SharedGear>;
export function normalizeGear(raw: unknown): SharedGear;
export function gearProblems(gear: SharedGear): string[];
export function parseGearInput(values: Partial<Record<keyof SharedGear, string>>): SharedGear;
export function hasGear(gear: SharedGear): boolean;
export function gearText(gear: SharedGear): string;

export const MAX_POTENTIAL: 20;
export function effectivePotential(potential: number, isEx: boolean | null | undefined): number;
export function newBuild(pairId: string, memberSlug: string | null, name?: string): SharedBuild;
export function copyBuild<B extends SharedBuild>(source: B, memberSlug: string | null, sourceOwner: string, keepProgress?: boolean): B;
export function rosterProgress(pair: Pick<FieldingPair, "rawValue" | "syncLevel" | "isEx">): {
  trackerLevel: number; moveLevel: 1 | 2 | 3 | 4 | 5; superawakening: 0 | 1 | 2 | 3 | 4 | 5; isEx: boolean; exRoleUnlocked: boolean;
};
export function buildSummary(b: SharedBuild): string;
export function buildProblems(b: SharedBuild): string[];
export function applyPomaSnapshot<B extends SharedBuild>(
  build: B, snapshots: readonly PomaSnapshot[], pair: { id: string; grid: ReadonlyArray<{ cellId: number; energyCost?: number; learnsMoveId?: number }> }, label: string,
): { build: B; message: string };
