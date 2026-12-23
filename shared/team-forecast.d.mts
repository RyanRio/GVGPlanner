import type { IdealSetup, IdealTarget } from "./ideal-damage.mjs";
export const MOVES_PER_SYNC: number;
export interface ForecastPair { id: string; trackerPairId: string }
/** Center damage; `sync` and `move` are sums over the attackers. */
export interface TeamForecast { attackers: string[]; sync: number; move: number; damage: number }
export function buildAtLevel(pair: unknown, level: number): { moveLevel: number; superawakeningLevel: number };
/** `kit`: BattlePlanner's engine and data (src/lib/battle-engine.ts BattleKit, or the bot's ideal-kit.mjs). */
export function forecastTeam(kit: unknown, members: ReadonlyArray<{ pair: unknown; level: number }>, battle: { weaknessTypeId: number; blocked?: "" | "physical" | "special" }): TeamForecast | null;
export function damageDealers(kit: object, pairs: readonly unknown[], setup?: Partial<IdealSetup> & { target?: IdealTarget }): number[];
/** `dealers`: the counted attackers' places in the team, strongest first. `damage` = center + both sides. */
export interface TeamScore { dealers: number[]; center: number; sides: number; damage: number }
export function teamScore(kit: object, builds: readonly object[], setup?: Partial<IdealSetup> & { target?: IdealTarget }): TeamScore;
