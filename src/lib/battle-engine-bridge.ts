// Bridge from GVGPlanner data to BattlePlanner engine inputs. Pure functions: no Supabase, no file IO,
// and no compile-time dependency on BattlePlanner; the shapes below are the structural subset of
// BattlePlanner's StructuredPair / PairBuildSelection / EnemyState that this bridge fills in.
//
// Identity rule: GVGPlanner pair ids are SyncPairsTracker canonical ids. BattlePlanner reads the same
// ids from SyncPairsTracker (`trackerPairId`); pairs it cannot map are `unmapped:<trainerId>` and are
// never joined. Display names are never used to match.
import type { ExportUnit, TicketRow } from "../../shared/challenge-export.mjs";

export interface EnginePairRef {
  id: string;
  trackerPairId: string;
  displayName: string;
  exAvailable: boolean;
}
export interface EngineGridCell { cellId: number; requiredMoveLevel: number }

export const UNMAPPED_PREFIX = "unmapped:";

export interface PairCrosswalk {
  /** GVGPlanner (SyncPairsTracker) pair id -> BattlePlanner structured pair id. */
  byGvgId: Map<string, string>;
  /** GVGPlanner ids with no battle data in BattlePlanner. */
  noBattleData: string[];
  /** GVGPlanner ids with several BattlePlanner candidates and no override to choose one. */
  ambiguous: Array<{ gvgId: string; candidates: string[] }>;
}

/**
 * Join GVGPlanner pair ids to BattlePlanner pairs on the tracker id. `overrides` (gvgId -> structured id) is
 * an explicit, reviewed fix list; an override naming an unknown structured id is an error.
 */
export function buildPairCrosswalk(
  gvgIds: readonly string[],
  enginePairs: readonly Pick<EnginePairRef, "id" | "trackerPairId">[],
  overrides: Readonly<Record<string, string>> = {},
): PairCrosswalk {
  const engineIds = new Set(enginePairs.map((pair) => pair.id));
  for (const [gvgId, engineId] of Object.entries(overrides))
    if (!engineIds.has(engineId)) throw new Error(`Crosswalk override ${gvgId} -> ${engineId}: no BattlePlanner pair has that id.`);
  const byTracker = new Map<string, string[]>();
  for (const pair of enginePairs) {
    if (pair.trackerPairId.startsWith(UNMAPPED_PREFIX)) continue;
    byTracker.set(pair.trackerPairId, [...(byTracker.get(pair.trackerPairId) ?? []), pair.id]);
  }
  const byGvgId = new Map<string, string>();
  const noBattleData: string[] = [];
  const ambiguous: PairCrosswalk["ambiguous"] = [];
  for (const gvgId of new Set(gvgIds)) {
    const override = overrides[gvgId];
    if (override) { byGvgId.set(gvgId, override); continue; }
    const candidates = gvgId.startsWith(UNMAPPED_PREFIX) ? [] : byTracker.get(gvgId) ?? [];
    if (candidates.length === 1) byGvgId.set(gvgId, candidates[0]!);
    else if (candidates.length === 0) noBattleData.push(gvgId);
    else ambiguous.push({ gvgId, candidates });
  }
  return { byGvgId, noBattleData, ambiguous };
}

export type MoveLevel = 1 | 2 | 3 | 4 | 5;
export type Superawakening = 0 | 1 | 2 | 3 | 4 | 5;
export interface Gear { attack: number; specialAttack: number; moveDamagePercent: number; syncDamagePercent: number }

/** Every input of an engine build, fully resolved (see battle-builds.ts for where each value comes from). */
export interface BuildSettings {
  moveLevel: MoveLevel;
  isEx: boolean;
  exRoleUnlocked: boolean;
  superawakening: Superawakening;
  potential: number;
  level: number;
  luckySkillId: number | null;
  gridCellIds: number[];
  gear: Gear;
}

/** Structural subset of BattlePlanner's PairBuildSelection. */
export interface BridgedBuild<P> {
  pair: P;
  level: number;
  potential: number;
  moveLevel: MoveLevel;
  superawakeningLevel: Superawakening;
  luckySkillId: number | null;
  selectedGridCellIds: number[];
  gear: Gear;
  isEx: boolean;
  exRoleUnlocked: boolean;
}

/**
 * Settings as an engine build. Refuses what the engine would silently ignore: EX on a pair without EX, an EX
 * role without EX, grid cells that are not on the grid or need a higher move level. (Energy and connectivity are
 * checked by the engine's validateGridSelection.)
 */
export function engineBuild<P extends EnginePairRef & { grid: EngineGridCell[] }>(pair: P, settings: BuildSettings): BridgedBuild<P> {
  const name = pair.displayName;
  if (![1, 2, 3, 4, 5].includes(settings.moveLevel)) throw new Error(`${name}: move level ${settings.moveLevel} is outside 1-5.`);
  if (![0, 1, 2, 3, 4, 5].includes(settings.superawakening)) throw new Error(`${name}: superawakening ${settings.superawakening} is outside 0-5.`);
  if (!Number.isInteger(settings.potential) || settings.potential < 0 || settings.potential > 20) throw new Error(`${name}: potential ${settings.potential} is outside 0-20.`);
  if (!Number.isInteger(settings.level) || settings.level < 1 || settings.level > 200) throw new Error(`${name}: level ${settings.level} is outside 1-200.`);
  if (settings.isEx && !pair.exAvailable) throw new Error(`${name}: the build says EX but the pair has no EX.`);
  if (settings.exRoleUnlocked && !settings.isEx) throw new Error(`${name}: an EX role needs EX.`);
  const cells = new Map(pair.grid.map((cell) => [cell.cellId, cell.requiredMoveLevel]));
  for (const cellId of settings.gridCellIds) {
    const required = cells.get(cellId);
    if (required === undefined) throw new Error(`${name}: grid cell ${cellId} is not on this pair's grid.`);
    if (required > settings.moveLevel) throw new Error(`${name}: grid cell ${cellId} needs move level ${required}.`);
  }
  return {
    pair, level: settings.level, potential: settings.potential, moveLevel: settings.moveLevel,
    superawakeningLevel: settings.superawakening, luckySkillId: settings.luckySkillId,
    selectedGridCellIds: [...settings.gridCellIds], gear: { ...settings.gear },
    isEx: settings.isEx, exRoleUnlocked: settings.exRoleUnlocked,
  };
}

/** BattlePlanner's type ids (src/domain/pokemon-types.ts). */
export const ENGINE_TYPE_IDS: Readonly<Record<string, number>> = {
  Normal: 1, Fire: 2, Water: 3, Electric: 4, Grass: 5, Ice: 6, Fighting: 7, Poison: 8, Ground: 9,
  Flying: 10, Psychic: 11, Bug: 12, Rock: 13, Ghost: 14, Dragon: 15, Dark: 16, Steel: 17, Fairy: 18,
};

/** Structural subset of BattlePlanner's EnemyState. */
export interface BridgedEnemy {
  defense: number;
  specialDefense: number;
  defenseRank: number;
  specialDefenseRank: number;
  typeRebuffRanks: Partial<Record<number, number>>;
  criticalProtection?: boolean;
  damageReductions?: Array<{ category: "physical" | "special" | "all"; fraction: number }>;
  /** Recorded only (BattlePlanner has no enemy HP model): shows which pairs get past it. */
  enduring?: boolean;
  canMakeMovesMiss?: boolean;
}
/** Structural subset of BattlePlanner's TimedField (fields the enemy starts the battle with). */
export interface BridgedField { kind: "weather"; id: string; side: "opponents"; remainingActions: null }

/** The post-setup state the user states for the enemy: ranks and rebuff are inputs, never inferred. */
export interface EnemySetupState { defenseRank?: number; specialDefenseRank?: number; rebuffRanks?: number }

export type ProtectionKey = "critical-protection" | "damage-reduction-passives" | "enduring" | "miss";
export interface MappedEffect { text: string; modelled: string; protection?: ProtectionKey }

/**
 * Strength of the Physical / Special Damage Reduction field effect. Neither the game text nor PoMaTools states it;
 * 50% is a placeholder (user decision 2026-12-14: model it, fix the number when known).
 */
export const FIELD_DR_FRACTION = 0.5;

/**
 * Enemy passive texts mapped onto engine inputs, ONLY where the text says exactly what it does. Conditional
 * effects (e.g. Survivor Mentality, only while in a pinch) stay unmodelled: the damage check has no enemy HP state.
 * Returns null for a text that is not mapped.
 */
export function mapEnemyPassive(text: string): { enemy?: Partial<BridgedEnemy>; field?: BridgedField; effect: MappedEffect } | null {
  const t = text.trim();
  const sterner = t.match(/^Sterner Stuff (\d+)$/i);
  if (sterner) {
    const fraction = Math.min(0.7, Number(sterner[1]) / 10);
    return { enemy: { damageReductions: [{ category: "physical", fraction }] },
      effect: { text: t, modelled: `physical damage taken −${Math.round(fraction * 100)}%`, protection: "damage-reduction-passives" } };
  }
  const fieldDr = t.match(/^Debut: Continuous (Physical|Special) DR on Field$/i);
  if (fieldDr) {
    const category = fieldDr[1]!.toLowerCase() as "physical" | "special";
    return { enemy: { damageReductions: [{ category, fraction: FIELD_DR_FRACTION }] },
      effect: { text: t, modelled: `${category} damage taken −${Math.round(FIELD_DR_FRACTION * 100)}% for the whole battle (placeholder strength, unconfirmed)`, protection: "damage-reduction-passives" } };
  }
  if (/^Debut: Endure$/i.test(t)) return { enemy: { enduring: true }, effect: { text: t, modelled: "endures one hit (recorded only; no enemy HP model)", protection: "enduring" } };
  const weather = t.match(/^Debut: Continuous (Sun|Sandstorm|Rain|Hail)$/i);
  if (weather) {
    const id = weather[1]![0]!.toUpperCase() + weather[1]!.slice(1).toLowerCase();
    return { field: { kind: "weather", id, side: "opponents", remainingActions: null }, effect: { text: t, modelled: `${id.toLowerCase()} from the start, no time limit` } };
  }
  return null;
}

/**
 * A challenge unit as an engine enemy: Def / Sp. Def, weakness, the stated setup, and the passives
 * mapEnemyPassive() understands. Everything else (other passives, adjustments, damage reduction levels) is
 * listed as unmodelled with its text: no result is exact for the battle while any remain.
 */
export function enemyFromUnit(unit: ExportUnit, setup: EnemySetupState = {}): {
  enemy: BridgedEnemy; weaknessTypeId: number; fields: BridgedField[]; modelled: MappedEffect[]; assumptions: string[]; unmodelled: string[];
} {
  if (unit.defense === null || unit.specialDefense === null) throw new Error(`The ${unit.position} unit has no Def / Sp. Def in the challenge.`);
  const weaknessTypeId = unit.weakness ? ENGINE_TYPE_IDS[unit.weakness] : undefined;
  if (!weaknessTypeId) throw new Error(`The ${unit.position} unit has no known weakness type (${unit.weakness ?? "none"}).`);
  const rank = (value: number | undefined, label: string) => {
    const r = value ?? 0;
    if (!Number.isInteger(r) || r < -6 || r > 6) throw new Error(`${label} rank ${r} is outside -6..+6.`);
    return r;
  };
  const rebuff = setup.rebuffRanks ?? 0;
  if (!Number.isInteger(rebuff) || rebuff < 0 || rebuff > 3) throw new Error(`Rebuff ${rebuff} is outside 0..3.`);
  const enemy: BridgedEnemy = {
    defense: unit.defense, specialDefense: unit.specialDefense,
    defenseRank: rank(setup.defenseRank, "Def"), specialDefenseRank: rank(setup.specialDefenseRank, "Sp. Def"),
    typeRebuffRanks: rebuff ? { [weaknessTypeId]: -rebuff } : {},
  };
  const fields: BridgedField[] = [];
  const modelled: MappedEffect[] = [];
  const unmodelled: string[] = [];
  for (const passive of unit.passives) {
    const mapped = mapEnemyPassive(passive);
    if (!mapped) { unmodelled.push(`passive: ${passive}`); continue; }
    modelled.push(mapped.effect);
    if (mapped.field) fields.push(mapped.field);
    if (mapped.enemy?.damageReductions) enemy.damageReductions = [...(enemy.damageReductions ?? []), ...mapped.enemy.damageReductions];
    if (mapped.enemy?.criticalProtection) enemy.criticalProtection = true;
    if (mapped.enemy?.enduring) enemy.enduring = true;
    if (mapped.enemy?.canMakeMovesMiss) enemy.canMakeMovesMiss = true;
  }
  unmodelled.push(...unit.adjustments.map((name) => `adjustment: ${name}`), ...(unit.damageReduction ? [`damage reduction: ${unit.damageReduction}`] : []));
  const assumptions = [
    `Enemy (${unit.position}): Def ${unit.defense} / Sp. Def ${unit.specialDefense} from the challenge; Def ${signed(enemy.defenseRank)}, Sp. Def ${signed(enemy.specialDefenseRank)} and ${unit.weakness} rebuff ${rebuff} as entered.`,
    ...modelled.map((m) => `Enemy passive modelled: ${m.text} = ${m.modelled}.`),
    ...(unmodelled.length ? [`Enemy (${unit.position}) effects not modelled: ${unmodelled.join("; ")}.`] : []),
  ];
  return { enemy, weaknessTypeId, fields, modelled, assumptions, unmodelled };
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** Starting sync buffs for a ticket count, from the challenge's own ticket table (never hard-coded). */
export function startingSyncBuffs(tickets: readonly TicketRow[], ticketCount: 1 | 2 | 3): number {
  const row = tickets.find((entry) => entry.tickets === ticketCount);
  if (!row || row.syncBuff === null) throw new Error(`The challenge has no sync-buff value for ${ticketCount} ticket(s).`);
  return row.syncBuff;
}
