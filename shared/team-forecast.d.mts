export const MOVES_PER_SYNC: number;
export interface ForecastPair { id: string; trackerPairId: string }
export interface TeamForecast { attacker: string; sync: number; move: number; damage: number }
export function buildAtLevel(pair: unknown, level: number): { moveLevel: number; superawakeningLevel: number };
/** `kit`: BattlePlanner's engine and data (src/lib/battle-engine.ts BattleKit, or the bot's ideal-kit.mjs). */
export function forecastTeam(kit: unknown, members: ReadonlyArray<{ pair: unknown; level: number }>, battle: { weaknessTypeId: number; blocked?: "" | "physical" | "special" }): TeamForecast | null;
