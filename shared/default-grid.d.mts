import type { SharedBuild } from "./member-builds.mjs";

export interface DefaultGrid { cellIds: number[]; kind: "damage" | "support"; attacks: string[] }
export const DEFAULT_BUILD_NAME: string;
export function defaultBuildKind(pair: unknown, category?: string | null): "damage" | "support";
/** `kit`: BattlePlanner's engine and data (src/lib/battle-engine.ts BattleKit, or the bot's ideal-kit.mjs). */
export function defaultGrid(kit: unknown, pair: unknown, options?: { category?: string | null; moveLevel?: number }): DefaultGrid;
export function defaultGymBuild(pairId: string, grid: DefaultGrid, options?: { isDefault?: boolean }): SharedBuild;
