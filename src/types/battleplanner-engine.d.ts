// Types for the BattlePlanner engine entry (battle-engine/entry.ts, resolved by the Vite alias in vite.config.ts).
// Only the surface GVGPlanner calls, written structurally so GVGPlanner's tsc never compiles BattlePlanner sources.
// Keep in step with BattlePlanner's src/engine/action-damage.ts, battle-state.ts, grid.ts and domain/scenario.ts.
declare module "@battleplanner/engine" {
  export interface EnginePlannerAction {
    id: string; actorPairId: string; label: string; moveName?: string; damageCategory?: string; kind?: string; buddyMove?: boolean; guaranteedCritical?: boolean; typeId?: number;
  }
  /** Terrains the engine calculates, by field id. */
  export const TERRAIN_TYPE_IDS: Readonly<Record<string, number>>;
  export interface EngineDamageTraceStep { label: string; operation: string; input: number; output: number }
  export interface EngineAttackEvaluation {
    exact: boolean;
    pair: string;
    move: string;
    damage: { movePower: number; attack: number; defense: number; environmentMultiplier: number; trace: EngineDamageTraceStep[] };
    scoreRolls: Array<{ roll: number; damage: number }>;
    targetsHit: number;
    hits: number;
    activeGridCellIds: number[];
    /** Absent from BattlePlanner checkouts older than the gear model. */
    gear?: { source: "gear-set" | "manual"; stat: number; damagePercent: number; applied: string[]; notApplied: string[] };
    assumptions: string[];
    warnings: Array<{ code: string; message: string; sourceId?: string }>;
  }
  export interface EngineMechanicsLookup { passives: Map<number, unknown[]>; gridAbilities: Map<string, unknown> }
  export type EngineBattleState = Record<string, unknown> & { syncBuffRanks: number; history: string[] };
  export const available: boolean;
  export function actionsForBuilds(builds: readonly unknown[]): EnginePlannerAction[];
  export function evaluateActionDamage(before: EngineBattleState, action: EnginePlannerAction, context: {
    builds: [unknown, unknown, unknown]; mechanics: EngineMechanicsLookup; enemy: unknown; weaknessTypeId: number; opponentCount: 1 | 3; targetId?: string;
  }): EngineAttackEvaluation | null;
  export function enemyStatRanks(enemy: unknown): Record<string, number>;
  export function initialBattleState(pairIds?: string[]): EngineBattleState;
  export function applyTeamEntryMechanics(current: EngineBattleState, team: Array<{ pairId: string; themes: string[]; mechanics: unknown[] }>,
    opponents?: ReadonlyArray<{ targetId: string; weaknessTypeId: number; typeRebuffRanks: Partial<Record<number, number>>; statRanks: Record<string, number>; conditions: string[];
      statDropImmunities?: string[]; conditionImmunities?: string[] }>): EngineBattleState;
  export function mechanicsByTeam(builds: readonly unknown[], lookup: EngineMechanicsLookup): ReadonlyMap<string, readonly unknown[]>;
  export function resolvePassiveMechanics(passives: unknown[]): Map<number, unknown[]>;
  export function gridEnergyLimit(moveLevel: 1 | 2 | 3 | 4 | 5): number;
  export function validateGridSelection(pair: unknown, selectedCellIds: number[], moveLevel: 1 | 2 | 3 | 4 | 5): { valid: boolean; energy: number; errors: string[] };
  export function decodePomaToolsSnapshot(linkOrData: string): Array<{
    trainerId: string; level: number; moveLevel: number; bonusLevel: number; superawakeningLevel: number; potential: number;
    exRoleEnabled: boolean; gear: { attack: number; specialAttack: number }; selectedGridIndices: number[];
  }>;
  export interface LuckyCookieSkill { id: number; name: string; cookie: "gym-battle" | "own" | "tower" }
  /** Lucky skills the pair can have: its own cookies' first (with `cookie`), then the ones every pair can get. */
  export function luckySkillsFor(pair: { luckyCookies?: LuckyCookieSkill[] }): Array<{ id: number; name: string; cookie?: LuckyCookieSkill["cookie"] }>;
  export function targetProtectionBypasses(mechanics: readonly unknown[]): Set<"damage-reduction-passives" | "damage-reduction-fields" | "critical-protection" | "enduring" | "miss">;

  /* ---------- gear (domain/gear.ts, engine/gear.ts; see BattlePlanner docs/GEAR.md) ---------- */
  export type EngineGearSlot = "Bandana" | "Bracelet" | "Pin";
  export type EngineGearStat = "hp" | "attack" | "defense" | "specialAttack" | "specialDefense" | "speed";
  export interface EngineGearCatalog {
    schema: string; gameVersion: string;
    typeGear: { maxLevel: number; typeMatchRatePercent: number; typeMismatchRatePercent: number; items: Array<{ itemId: string; name: string; slot: EngineGearSlot; rarity: number; typeId: number }> };
    skillGear: {
      themes: Record<string, { themeId: number; name: string; category: string }>;
      effects: Record<string, { passiveSkillId: number; name: string; description: string; family: "moveDamage" | "syncMoveDamage" | "damageReduction"; group: number; percent: number; isBest: boolean; condition: Record<string, unknown> }>;
      feathers: Array<{ itemId: string; name: string; rarity: number; kind: "standard" | "special"; tagSetId: string; effectSetId: string; statPoolId: string }>;
      statPools: Record<string, Partial<Record<EngineGearSlot, Array<{ stat: EngineGearStat; min: number; max: number; coefficient: number; engineUses: boolean }>>>>;
    };
  }
  export type EngineGearPiece = { kind: "type"; typeId: number | null } | { kind: "skill"; featherId?: string | null; themeIds: number[]; stats: Array<{ stat: EngineGearStat; value: number }>; effectIds: number[] };
  export type EngineTeamGearSet = Partial<Record<EngineGearSlot, EngineGearPiece | null>>;
  export interface EngineResolvedGear {
    attack: number; specialAttack: number; stats: Record<EngineGearStat, number>;
    damageEffects: Array<{ slot: EngineGearSlot; passiveSkillId: number; name: string; family: "moveDamage" | "syncMoveDamage"; percent: number; condition: Record<string, unknown> }>;
    storedOnly: string[]; trace: string[];
  }
  export function loadGearCatalog(raw: unknown): EngineGearCatalog;
  export function resolvePairGear(catalog: EngineGearCatalog, set: EngineTeamGearSet, pair: { typeId: number; teamSkills: ReadonlyArray<{ themeId: number }> }, options?: { attackTypeId?: number | null }): EngineResolvedGear;
  export function teamGearSetProblems(catalog: EngineGearCatalog, set: EngineTeamGearSet): string[];
  export function gearPieceProblems(catalog: EngineGearCatalog, slot: EngineGearSlot, piece: EngineGearPiece | null): string[];
  export function gearConditionText(condition: Record<string, unknown>): string;
  export function skillStatPool(catalog: EngineGearCatalog, slot: EngineGearSlot, featherId?: string | null): Array<{ stat: EngineGearStat; min: number; max: number; coefficient: number; engineUses: boolean }>;
  export function allowedThemeIds(catalog: EngineGearCatalog, featherId?: string | null): number[];
  export function allowedEffectIds(catalog: EngineGearCatalog, featherId?: string | null): number[];

  /* ---------- battle-session.ts (simulator) ---------- */
  export interface SessionPairState {
    /** The one max move the pair has per battle is used. */
    maxMoveUsed?: boolean;
    currentHPPercent?: number; form?: string; attackRank: number; specialAttackRank: number; defenseRank?: number; specialDefenseRank?: number;
    speedRank: number; criticalRateRank: number; physicalMovesUpNext: number; specialMovesUpNext: number; syncMoveUpNext: number;
    superEffectiveUpNext: boolean; statusConditions: string[]; confused: boolean; trapped: boolean; flinching: boolean; remainingUses: Record<string, number>; syncsUsed: number; freeMoveNext?: boolean;
  }
  export interface SessionField { kind: string; id: string; side: string; remainingActions: number | null; remainingDurationSeconds?: number; /** With every extension so far. */ totalDurationSeconds?: number; variant?: string }
  export interface SessionBattle {
    actionIndex: number; elapsedSeconds: number; moveGauge: number; enforceGauge: boolean; syncCountdown: number; syncBuffRanks: number;
    pairStates: Record<string, SessionPairState>; fields: SessionField[]; history: string[];
    /** Moves by pair that the last sync move took the last MP of: queued behind it, they cost none (MP trick). */
    mpTrick?: { moves: Record<string, string[]>; acted: string[] };
    /** The weather is only there to wear off: no damage counts it. */
    weatherWearsOff?: true;
    /** Every field in the order it was put up. */
    fieldApplications?: Array<{ pairId: string; kind: string; id: string }>;
    /** Enemies that haven't fainted. */
    opponentsOnField?: number;
    /** Physical/Special Break by enemy id, and after how many more moves of that enemy it ends. */
    opponentBreaks?: Record<string, Partial<Record<"physical" | "special", { multiplier: number; remainingMoves: number }>>>;
    /** Lets the enemies move, so that Breaks end: only in a battle started with `enemyPace`. */
    enemyClock?: { pace: number; order: { enemyTurns: number; /** The enemies lose their next turn; `held` is the pair that can't use that. `one`: only the enemy whose attack is due flinches. */ flinch?: { held: string | null; one?: boolean } | null }; /** Right before an action, when the enemies had a turn there. */ since?: EnemySince };
  }
  export interface EnemyMove { enemyId: string | null; trainer?: boolean }
  export interface EnemySince { turn: number; /** Lost to a flinch by the rule. */ lost: boolean; calculated: readonly string[]; /** What a player saw instead. */ seen?: EnemyMove }
  export interface SessionEnemy {
    id: string; label: string; maxHp?: number; fainted?: boolean; conditions: string[];
    defense: number; specialDefense: number; defenseRank: number; specialDefenseRank: number; attackRank: number; specialAttackRank: number;
    speedRank?: number; accuracyRank?: number; evasivenessRank?: number; criticalRateRank?: number;
    typeRebuffRanks: Partial<Record<number, number>>;
  }
  export interface SessionBuildPair { id: string; trackerPairId: string; displayName: string; forms?: Array<{ name: string; kind: string }>; baseForm?: string }
  export interface SessionAction extends EnginePlannerAction { kind?: string; gaugeCost?: number; variableGauge?: { minimum: number; maximum: number }; maximumUses?: number; targetPairId?: string }
  export interface SessionTurn {
    before: SessionBattle; after: SessionBattle; enemiesBefore: SessionEnemy[]; enemiesAfter: SessionEnemy[];
    action: SessionAction; targetId: string | null; perEnemy: Array<{ targetId: string; range: [number, number]; rolls?: Array<{ roll: number; damage: number }> }>;
    calculatedDamage: number; observedDamage: number | null; durationSeconds: number; note: string; range: [number, number] | null; outcomes: string[]; selectedOutcomeIds: string[];
  }
  export interface SessionBuild {
    pair: SessionBuildPair; level?: number; potential?: number; moveLevel: 1 | 2 | 3 | 4 | 5; superawakeningLevel?: 0 | 1 | 2 | 3 | 4 | 5; luckySkillId?: number | null;
    isEx?: boolean; exRoleUnlocked?: boolean; selectedGridCellIds: number[]; resolvedGear?: EngineResolvedGear;
    gear: { attack: number; specialAttack: number; moveDamagePercent?: number; syncDamagePercent?: number };
  }
  export interface BattleSession {
    builds: SessionBuild[]; actions: SessionAction[]; battle: SessionBattle; enemies: SessionEnemy[]; target: string;
    initialBattle: SessionBattle; initialEnemies: SessionEnemy[]; history: SessionTurn[]; context: { /** What damage is calculated with; `builds` of the session is what is shown. */ builds: SessionBuild[]; weaknessTypeId: number; opponentCount: 1 | 2 | 3 };
  }
  export interface OutcomeOption { id: string; label: string; optional: boolean; group?: string; enemyId?: string }
  export interface ActionPreview {
    action: SessionAction;
    damage: EngineAttackEvaluation | null;
    across: { hitIds: string[]; perEnemy: Array<{ targetId: string; evaluation: EngineAttackEvaluation; rolls: Array<{ roll: number; damage: number }> }>; total: Array<{ roll: number; damage: number }> } | null;
    hitIds: string[];
    outcomes: OutcomeOption[];
  }
  export interface BattleReference { schemaVersion: 1 | 2; app: string; builds: Array<{ pairId: string; pairName: string }>; totals: { calculatedDamage: number; observedDamage: number | null; elapsedSeconds: number }; turns: unknown[]; [key: string]: unknown }
  export interface SessionSetup {
    builds: [unknown, unknown, unknown]; lookup: EngineMechanicsLookup; enemy: unknown; enemyOverrides?: Array<object | undefined>; enemyHp?: number[]; opponentCount: 1 | 2 | 3; weaknessTypeId: number;
    syncCountdown: number; syncBuffRanks: number; enforceGauge: boolean; moveGauge?: number; initialFields?: unknown[]; weatherWearsOff?: boolean;
    /** How many moves the enemies make each time they act: center, right, center, left, and again. Without it a Move Break never ends. */
    enemyPace?: number;
    /** Enemies whose Move Breaks stay until endBreak. */
    breaksByHand?: readonly string[];
    /** What the enemies really did, by the number of their turn (from 1). */
    enemyMoves?: Readonly<Record<number, EnemyMove>>;
  }
  /** The pace a Gym Battle is calculated with. */
  export const ENEMY_PACE: number;
  /** The battle as the action finds it: the enemies have moved, if it is their turn before it. previewAction and commitAction do this themselves. */
  export function enemiesActBefore(s: BattleSession, action: SessionAction): BattleSession;
  export function startSession(setup: SessionSetup): BattleSession;
  /** Whether the pair has the move at this point: some moves need a form, or appear after the move they replace. */
  export function hasMove(battle: SessionBattle, action: SessionAction): boolean;
  /** A move that uses "up to N" gauge slots, at that many slots. */
  export function resolveVariableGaugeAction(action: SessionAction, gaugeUsed: number): SessionAction;
  /** How often the enemies can act in an attack, and what each turn beyond the usual ones takes off the number of actions. */
  export interface EnemyTurnLimits { usual: number; cost: number; most: number }
  export function enemyTurnLimits(tickets: number): EnemyTurnLimits;
  export interface RotationSearchOptions { maxActions: number; beamWidth?: number; starts?: number; tries?: number; maxGauge?: number; gaugeGain?: GaugeGainOf; secondsPerAction?: number; luck?: number; enemyHp?: readonly number[]; enemyTurns?: EnemyTurnLimits;
    settle?: (session: BattleSession, dealt: readonly number[]) => BattleSession }
  export interface RotationResult { session: BattleSession; steps: Array<{ action: SessionAction; damage: number[]; gauge: number; lucky?: { id: string; chance: number }; /** When it isn't the usual one: 0 for a move that fails. */ fieldSeconds?: number }>; perEnemy: number[]; total: number; gauge: number; enemyTurns: number }
  /** Battle timer per action, and how much of a field's duration an action uses up. */
  export const SECONDS_PER_ACTION: number;
  export const FIELD_SECONDS_PER_ACTION: number;
  /** Move gauge a team has for its moves in that many seconds; `returnsCounted` when the search also has `gaugeGain`. */
  export function gaugeInTime(seconds: number, returnsCounted?: boolean): number;
  /** Move gauge and free moves an action gives back through the team's passives, grid cells and move effects; chances count as averages. */
  export type GaugeGainOf = (before: BattleSession, action: SessionAction) => { slots: number; freeNext: string[] };
  /** `passives`: the catalog's records, for the passives a compound passive consists of. */
  export function gaugeGains(lookup: EngineMechanicsLookup, passives: ReadonlyArray<{ id: number; childIds?: readonly number[] }>): GaugeGainOf;
  export function searchRotation(start: BattleSession, options: RotationSearchOptions): RotationResult;
  /** searchRotation that also changes the sync grids of the three pairs, and their lucky skills if it is given some, starting from the ones in `setup`. */
  export function searchRotationAndGrids(setup: SessionSetup, options: RotationSearchOptions & { rounds?: number; gridTries?: number; seed?: number; luckySkills?: readonly number[] | ((pair: { luckyCookies?: LuckyCookieSkill[] }) => readonly number[]) }): RotationResult & { builds: SessionBuild[] };
  export function previewAction(s: BattleSession, action: SessionAction): ActionPreview;
  export function defaultSelection(preview: ActionPreview): string[];
  export function commitAction(s: BattleSession, preview: ActionPreview, pick: { selected: readonly string[]; observedDamage?: number | null; durationSeconds?: number; note?: string; record?: boolean }): BattleSession;
  export function recordHp(s: BattleSession, pairId: string, percent: number): BattleSession;
  export function recordForm(s: BattleSession, pairId: string, form: string): BattleSession;
  export function recordInterference(s: BattleSession, pairId: string, condition: "confused" | "trapped", event: "inflicted" | "end"): BattleSession;
  export function recordFlinch(s: BattleSession, pairId: string, event: "attempt" | "end"): BattleSession;
  export function recordStatus(s: BattleSession, pairId: string, condition: string): BattleSession;
  export function endBreak(s: BattleSession, enemyId: string, category: "physical" | "special"): BattleSession;
  export function clearEnemyCondition(s: BattleSession, enemyId: string, condition: string): BattleSession;
  export function toggleFainted(s: BattleSession, enemyId: string): BattleSession;
  export function setTarget(s: BattleSession, enemyId: string): BattleSession;
  export function undo(s: BattleSession): BattleSession;
  export function changeStartingSyncBuffs(s: BattleSession, startingBuffs: number): BattleSession;
  export function toReference(s: BattleSession): BattleReference;
  export function fromReference(raw: BattleReference, catalog: readonly unknown[], lookup: EngineMechanicsLookup): BattleSession;
  export function aliveEnemies(s: BattleSession): SessionEnemy[];
  export function selectedEnemy(s: BattleSession): SessionEnemy;
}
