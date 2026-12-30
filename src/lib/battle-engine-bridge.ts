// Bridge from GVGPlanner data to BattlePlanner engine inputs. Pure functions: no Supabase, no file IO,
// and no compile-time dependency on BattlePlanner; the shapes below are the structural subset of
// BattlePlanner's StructuredPair / PairBuildSelection / EnemyState that this bridge fills in.
//
// Identity rule: GVGPlanner pair ids are SyncPairsTracker canonical ids. BattlePlanner reads the same
// ids from SyncPairsTracker (`trackerPairId`); pairs it cannot map are `unmapped:<trainerId>` and are
// never joined. Display names are never used to match.
import { ruleWith } from "./battle-parameters.ts";
import type { EnemyMoveNames } from "./enemy-moves.ts";
import type { ExportBattle, ExportUnit, TicketRow } from "../../shared/challenge-export.mjs";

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

type BridgedStat = "attack" | "defense" | "specialAttack" | "specialDefense" | "speed" | "accuracy" | "evasiveness";
/** Structural copy of BattlePlanner's EnemyDamageRule. */
export type BridgedDamageRule =
  | { kind: "no-damage-from-category"; category: "physical" | "special" }
  | { kind: "super-effective-only"; exceptTypeIds?: number[] }
  | { kind: "no-damage-unless-affected" }
  | { kind: "super-effective-power-bonus"; additive: number }
  | { kind: "cheer"; additive: number };

/** Structural subset of BattlePlanner's EnemyState. */
export interface BridgedEnemy {
  defense: number;
  specialDefense: number;
  defenseRank: number;
  specialDefenseRank: number;
  typeRebuffRanks: Partial<Record<number, number>>;
  criticalProtection?: boolean;
  damageReductions?: Array<{ category: "physical" | "special" | "all"; fraction: number; source?: "passive" | "field"; scope?: "move"; weather?: "sun" }>;
  /** Share of a lowered Def / Sp. Def that is undone. */
  statReductionMitigations?: Partial<Record<"defense" | "specialDefense", number>>;
  damageRules?: BridgedDamageRule[];
  statDropImmunities?: BridgedStat[];
  /** Status conditions and interferences from the start. */
  conditions?: string[];
  /** Lower case, as BattlePlanner compares them. */
  conditionImmunities?: string[];
  /** Recorded only (BattlePlanner has no enemy HP model): shows which pairs get past it. */
  enduring?: boolean;
  canMakeMovesMiss?: boolean;
}
/** Structural subset of BattlePlanner's TimedField (fields the enemy starts the battle with). */
export interface BridgedField { kind: "weather"; id: string; side: "opponents"; remainingActions: null }

export type MoveBreak = "special" | "physical";
export const MOVE_BREAKS: readonly MoveBreak[] = ["special", "physical"];
export const breakName = (b: MoveBreak) => (b === "special" ? "Special Break" : "Physical Break");
/** The Move Breaks of a stored setup, once each. */
export const readBreaks = (raw: unknown): MoveBreak[] => (Array.isArray(raw) ? MOVE_BREAKS.filter((b) => raw.includes(b)) : []);

/** Places of enemies in a stored setup, once each, in order. */
export const readEnemyPlaces = (raw: unknown): number[] => (Array.isArray(raw) ? [0, 1, 2].filter((i) => raw.includes(i)) : []);

/** The post-setup state the user states for the enemy: ranks and rebuff are inputs, never inferred. */
export interface EnemySetupState {
  defenseRank?: number; specialDefenseRank?: number; rebuffRanks?: number;
  /** Rebuff of types other than the weakness, left by earlier runs: ranks (1 to 3) by engine type id. */
  otherRebuffs?: Readonly<Record<number, number>>;
  /** The enemy has a status condition or interference throughout: lifts the "zero damage when unaffected" rule. */
  affected?: boolean;
  /** Status conditions and interferences an earlier run left (`ENEMY_CONDITIONS`), at most one of them a status condition. */
  conditions?: readonly string[];
  /** Move Breaks an earlier run left. */
  breaks?: readonly MoveBreak[];
  /** The attack has the cheer of a player who went before: +50% power, added to the other boosts. */
  cheer?: boolean;
  /** The parameter it is played with instead of the battle's own (battle-parameters.ts). */
  parameter?: string;
  /** The Move Breaks this attack has on the enemies have run out when it ends, so the next one starts without them. */
  breakOver?: true;
  /** Enemies (0 = center, then the sides) whose Move Breaks don't run out by the calculated enemy moves: a step says when they end. */
  breakByHand?: readonly number[];
  /** What the enemies did in some of their turns, when it wasn't what is calculated (enemy-moves.ts). */
  enemyMoves?: EnemyMoveNames;
  /** A pair's weather is only there to end the boss's endless one and wear off itself (Sunny Day over an endless sun), so no damage counts the weather. */
  weatherOff?: true;
}

/** What of a setup is about the attack's own moves. */
export const aboutMoves = ({ breakOver, breakByHand, enemyMoves, weatherOff }: EnemySetupState): EnemySetupState => ({ ...(breakOver ? { breakOver } : {}), ...(breakByHand?.length ? { breakByHand } : {}),
  ...(enemyMoves && Object.keys(enemyMoves).length ? { enemyMoves } : {}), ...(weatherOff ? { weatherOff } : {}) });
export const notAboutMoves = ({ breakOver: _over, breakByHand: _hand, enemyMoves: _moves, weatherOff: _weather, ...rest }: EnemySetupState): EnemySetupState => rest;

/** What an enemy can still have from an earlier run, as BattlePlanner names it. It keeps only one status condition at a time. */
const STATUS_CONDITIONS = ["Poisoned", "Badly Poisoned", "Burned", "Paralyzed", "Asleep", "Frozen"];
export const ENEMY_CONDITIONS: readonly string[] = [...STATUS_CONDITIONS, "Confused", "Trapped", "Restrained"];

/** The conditions of a stored setup: known ones, once each, and only the first status condition. */
export function readConditions(raw: unknown): string[] {
  const named = (Array.isArray(raw) ? raw : []).flatMap((c) => ENEMY_CONDITIONS.find((known) => known.toLowerCase() === String(c).trim().toLowerCase()) ?? []);
  const status = named.find((c) => STATUS_CONDITIONS.includes(c));
  return [...new Set(named)].filter((c) => c === status || !STATUS_CONDITIONS.includes(c));
}

export type ProtectionKey = "critical-protection" | "damage-reduction-passives" | "damage-reduction-fields" | "enduring" | "miss";
export interface MappedEffect { text: string; modelled: string; protection?: ProtectionKey }

/**
 * Share of a lowered Def (Trained Body) or Sp. Def (Trained Mind) that is undone, by passive rank. Ranks 3 and 5 are
 * user-confirmed (2026-12-22); other ranks stay unmodelled.
 */
const TRAINED_FRACTIONS: Readonly<Record<number, number>> = { 3: 0.3, 5: 0.5 };

/**
 * Gym enemies' default "Passive Damage Reduction (Enemy)" levels that affect our damage. Level 4 includes Trained
 * Body 5 and Trained Mind 5; its other passives (condition chances, Attack / Speed / accuracy drops, weather and damage
 * field damage) do not change the damage we deal. Source: absolutelypm/pokemas-datamine, 2.75 "Passive Damage Reduction
 * (Enemy) | Update Gym Mode". A unit's adjustments override it.
 * Challenges imported before the parser kept the level have none: Level 4 is assumed, as in every battle of No. 3, 4 and 5.
 */
const ASSUMED_REDUCTION_LEVEL = "All Enemies - Level 4 (GvG)";
const DEFAULT_REDUCTIONS: ReadonlyArray<{ level: RegExp; passives: readonly string[] }> = [
  { level: /Level 4(?: \(GvG\))?$/i, passives: ["Trained Body 5", "Trained Mind 5"] },
];

const UNAFFECTED_RULE = /^zero damage when unaffected$/i;

/** Whether a battle's rule negates damage to enemies without a status condition or interference. */
export const needsAffectedTarget = (rule: string | null | undefined): boolean =>
  (rule ?? "").split(";").some((clause) => UNAFFECTED_RULE.test(clause.trim()));

/**
 * One clause of a battle's rule (`rule` is a short label; clauses are separated by ";"). The label is used, not
 * `ruleDescriptions`: from the last extra battle on, those list the rules of every rotation together. `damage: null` = the clause
 * does not change the damage we deal. Returns null for a clause that is not mapped.
 */
export function mapBattleRule(clause: string): { damage: BridgedDamageRule | null; modelled: string } | null {
  const t = clause.trim();
  const zero = t.match(/^Zero (physical|special) damage$/i);
  if (zero) {
    const category = zero[1]!.toLowerCase() as "physical" | "special";
    return { damage: { kind: "no-damage-from-category", category }, modelled: `${category} attacks deal no damage` };
  }
  if (UNAFFECTED_RULE.test(t)) return { damage: { kind: "no-damage-unless-affected" }, modelled: "no damage while the enemy has no status condition or interference" };
  if (/^Zero damage when not super ?effective$/i.test(t)) return { damage: { kind: "super-effective-only" }, modelled: "only super-effective attacks deal damage" };
  if (/^Normal or super ?effective only$/i.test(t))
    return { damage: { kind: "super-effective-only", exceptTypeIds: [ENGINE_TYPE_IDS.Normal!] }, modelled: "only Normal-type or super-effective attacks deal damage" };
  // In-game text: "Increases the damage allies deal with supereffective attacks by 50%."; additive: user-confirmed 2026-12-22.
  if (/^ally super ?effective power ↑5$/i.test(t))
    return { damage: { kind: "super-effective-power-bonus", additive: 0.5 }, modelled: "super-effective attacks get +50% power, added to their other boosts" };
  // In-game text: "Increases the damage opponents deal with moves by 50%."
  if (/^P-move power ↑ ?5$/i.test(t)) return { damage: null, modelled: "the enemy's moves hit harder; no effect on the damage we deal" };
  if (/^Ally move gauge max -2$/i.test(t)) return { damage: null, modelled: "no effect on damage per hit; the simulator keeps the normal move gauge" };
  return null;
}

/** Enemy passives that block one stat drop or condition ("Defense cannot be lowered.", "Prevents the user from getting burned."). */
const IMMUNITIES: Readonly<Record<string, { stats?: BridgedStat[]; conditions?: string[]; modelled: string }>> = {
  unbending: { stats: ["defense"], modelled: "Def cannot be lowered" },
  unflappable: { conditions: ["flinching"], modelled: "cannot flinch" },
  lithe: { conditions: ["paralyzed"], modelled: "cannot be paralyzed" },
  "escape artist": { conditions: ["trapped"], modelled: "cannot be trapped" },
  antitoxin: { conditions: ["poisoned", "badly poisoned"], modelled: "cannot be poisoned or badly poisoned" },
  flameproof: { conditions: ["burned"], modelled: "cannot be burned" },
  clearheaded: { conditions: ["confused"], modelled: "cannot be confused" },
};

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
    return { enemy: { damageReductions: [{ category: "physical", fraction, scope: "move" }] },
      effect: { text: t, modelled: `physical move damage taken −${Math.round(fraction * 100)}% (not sync moves)`, protection: "damage-reduction-passives" } };
  }
  // "Debut: Continuous Physical/Special DR on Field" (No. 5 Sabrina) is left out for now: at 50% (confirmed 2026-12-22) for the whole battle, teams came out at half of
  // what they really did, and how long it lasts isn't known (Ryan, 2026-12-27). It is listed as not modelled.
  // Only the ranks the user confirmed (2026-12-22); other ranks stay unmodelled.
  if (/^Sunscreen 5$/i.test(t)) return { enemy: { damageReductions: [{ category: "all", fraction: 0.5, scope: "move", weather: "sun" }] },
    effect: { text: t, modelled: "move damage taken −50% while sunny (not sync moves)", protection: "damage-reduction-passives" } };
  const trained = t.match(/^Trained (Body|Mind) (?:(\d+)|\(Remove\))$/i);
  if (trained) {
    const [stat, label] = trained[1]!.toLowerCase() === "body" ? ["defense", "Def"] as const : ["specialDefense", "Sp. Def"] as const;
    const fraction = trained[2] ? TRAINED_FRACTIONS[Number(trained[2])] : 0;
    if (fraction === undefined) return null;
    return { enemy: { statReductionMitigations: { [stat]: fraction } },
      effect: { text: t, modelled: fraction ? `${Math.round(fraction * 100)}% of a lowered ${label} is undone` : `a lowered ${label} counts in full` } };
  }
  if (/^Debut: Endure$/i.test(t)) return { enemy: { enduring: true }, effect: { text: t, modelled: "endures one hit (recorded only; no enemy HP model)", protection: "enduring" } };
  const immunity = IMMUNITIES[t.toLowerCase()];
  if (immunity) return {
    enemy: { ...(immunity.stats ? { statDropImmunities: [...immunity.stats] } : {}), ...(immunity.conditions ? { conditionImmunities: [...immunity.conditions] } : {}) },
    effect: { text: t, modelled: immunity.modelled } };
  const weather = t.match(/^Debut: Continuous (Sun|Sandstorm|Rain|Hail)$/i);
  if (weather) {
    const id = weather[1]![0]!.toUpperCase() + weather[1]!.slice(1).toLowerCase();
    return { field: { kind: "weather", id, side: "opponents", remainingActions: null }, effect: { text: t, modelled: `${id.toLowerCase()} from the start, no time limit` } };
  }
  return null;
}

export type BattleContext = Pick<ExportBattle, "rule" | "units">;

/**
 * A challenge unit as an engine enemy: Def / Sp. Def, weakness, the stated setup, and the passives
 * mapEnemyPassive() understands. Everything else (other passives, adjustments, damage reduction levels) is
 * listed as unmodelled with its text: no result is exact for the battle while any remain.
 *
 * `battle` adds what reaches the unit from outside its own passives: the battle's rule, and field effects (weather,
 * damage reduction on the field) of the other enemies.
 */
export function enemyFromUnit(unit: ExportUnit, setup: EnemySetupState = {}, battle?: BattleContext): {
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
  const rebuffs = { ...setup.otherRebuffs, [weaknessTypeId]: Math.max(rebuff, setup.otherRebuffs?.[weaknessTypeId] ?? 0) };
  for (const r of [rebuff, ...Object.values(rebuffs)]) if (!Number.isInteger(r) || r < 0 || r > 3) throw new Error(`Rebuff ${r} is outside 0..3.`);
  const enemy: BridgedEnemy = {
    defense: unit.defense, specialDefense: unit.specialDefense,
    defenseRank: rank(setup.defenseRank, "Def"), specialDefenseRank: rank(setup.specialDefenseRank, "Sp. Def"),
    typeRebuffRanks: Object.fromEntries(Object.entries(rebuffs).filter(([, r]) => r).map(([type, r]) => [type, -r])),
    ...(setup.cheer ? { damageRules: [{ kind: "cheer", additive: 0.5 }] } : {}),
  };
  const fields: BridgedField[] = [];
  const modelled: MappedEffect[] = [];
  const unmodelled: string[] = [];
  const setupNotes: string[] = [];
  // A field is there once, however many enemies set it.
  const others = (battle?.units ?? []).filter((other) => other.position !== unit.position).flatMap((other) => other.passives)
    .filter((passive) => { const mapped = mapEnemyPassive(passive); return mapped?.field && !unit.passives.includes(passive); });
  // Adjustments are passives the circuit adds ("Trained Mind 3") or takes away ("Trained Body (Remove)").
  // The battle's default level comes first, minus what an adjustment replaces.
  const family = (name: string) => name.replace(/ (\d+|\(Remove\))$/i, "").toLowerCase();
  const adjusted = new Set(unit.adjustments.map(family));
  const defaults = DEFAULT_REDUCTIONS.find((entry) => entry.level.test((unit.damageReduction ?? ASSUMED_REDUCTION_LEVEL).trim()));
  const effects = [...(defaults?.passives ?? []).filter((name) => !adjusted.has(family(name))).map((name) => ({ name, from: "default" })),
    ...[...unit.passives, ...new Set(others)].map((name) => ({ name, from: "passive" })),
    ...unit.adjustments.map((name) => ({ name, from: "adjustment" }))];
  for (const { name, from } of effects) {
    const mapped = mapEnemyPassive(name);
    if (!mapped) { unmodelled.push(`${from}: ${name}`); continue; }
    modelled.push(mapped.effect);
    if (mapped.field) fields.push(mapped.field);
    if (mapped.enemy?.damageReductions) enemy.damageReductions = [...(enemy.damageReductions ?? []), ...mapped.enemy.damageReductions];
    if (mapped.enemy?.statDropImmunities) enemy.statDropImmunities = [...(enemy.statDropImmunities ?? []), ...mapped.enemy.statDropImmunities];
    if (mapped.enemy?.conditionImmunities) enemy.conditionImmunities = [...(enemy.conditionImmunities ?? []), ...mapped.enemy.conditionImmunities];
    if (mapped.enemy?.statReductionMitigations) enemy.statReductionMitigations = { ...enemy.statReductionMitigations, ...mapped.enemy.statReductionMitigations };
    if (mapped.enemy?.criticalProtection) enemy.criticalProtection = true;
    if (mapped.enemy?.enduring) enemy.enduring = true;
    if (mapped.enemy?.canMakeMovesMiss) enemy.canMakeMovesMiss = true;
  }
  for (const [stat, key, label] of [["defense", "defenseRank", "Def"], ["specialDefense", "specialDefenseRank", "Sp. Def"]] as const)
    if (enemy.statDropImmunities?.includes(stat) && enemy[key] < 0) {
      setupNotes.push(`${label} ${signed(enemy[key])} was entered but this enemy's ${label} cannot be lowered: calculated at 0.`);
      enemy[key] = 0;
    }
  const conditions = readConditions(setup.conditions), left = conditions.filter((c) => !enemy.conditionImmunities?.includes(c.toLowerCase()));
  if (left.length) {
    enemy.conditions = left;
    setupNotes.push(`${left.join(" and ")} from the start, as entered.`);
  }
  for (const c of conditions) if (!left.includes(c)) setupNotes.push(`${c} was entered but this enemy cannot have it: left out.`);
  const rule = ruleWith(battle?.rule, setup.parameter)?.trim();
  for (const clause of rule && !/^no rules?$/i.test(rule) ? rule.split(";").map((c) => c.trim()).filter(Boolean) : []) {
    const mapped = mapBattleRule(clause);
    if (!mapped) { unmodelled.push(`rule: ${clause}`); continue; }
    const lifted = mapped.damage?.kind === "no-damage-unless-affected" && setup.affected === true;
    modelled.push({ text: `Rule: ${clause}`, modelled: lifted ? "met: the enemy is stated to have a status condition or interference throughout" : mapped.modelled });
    if (mapped.damage && !lifted) enemy.damageRules = [...(enemy.damageRules ?? []), mapped.damage];
  }
  unmodelled.push(...(unit.damageReduction && !defaults ? [`damage reduction: ${unit.damageReduction}`] : []));
  const assumptions = [
    `Enemy (${unit.position}): Def ${unit.defense} / Sp. Def ${unit.specialDefense} from the challenge; Def ${signed(enemy.defenseRank)}, Sp. Def ${signed(enemy.specialDefenseRank)} and ${unit.weakness} rebuff ${rebuff}${setupNotes.length ? "" : " as entered"}.`,
    ...setupNotes,
    ...(unit.damageReduction ? [] : [`The challenge does not store the enemies' damage reduction level: Level 4 is assumed (Trained Body 5 and Trained Mind 5 unless changed), as in every battle of Pasio Gym Battle No. 3 to 5.`]),
    ...modelled.map((m) => `Enemy effect modelled: ${m.text} = ${m.modelled}.`),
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
