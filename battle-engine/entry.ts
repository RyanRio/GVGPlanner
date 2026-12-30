// The only file that imports BattlePlanner sources. Vite resolves `@battleplanner-src` to the checkout found by
// scripts/lib/battleplanner-root.mjs; GVGPlanner's own code imports `@battleplanner/engine` (typed in
// src/types/battleplanner-engine.d.ts) and loads it lazily, so the engine is a separate chunk.
// Engine, domain and search modules only: never BattlePlanner's ui/ or development/ folders.
export { actionsForBuilds, evaluateActionDamage, enemyStatRanks } from "@battleplanner-src/engine/action-damage.ts";
export { applyTeamEntryMechanics, hasMove, initialBattleState, resolveVariableGaugeAction } from "@battleplanner-src/engine/battle-state.ts";
export { mechanicsByTeam } from "@battleplanner-src/engine/pair-mechanics.ts";
export { TERRAIN_TYPE_IDS } from "@battleplanner-src/engine/terrain.ts";
export { resolvePassiveMechanics } from "@battleplanner-src/engine/resolve-passives.ts";
export { gridEnergyLimit, validateGridSelection } from "@battleplanner-src/engine/grid.ts";
export { decodePomaToolsSnapshot } from "@battleplanner-src/importers/pomatools-link.ts";
export { luckySkillsFor } from "@battleplanner-src/domain/lucky-skills.ts";
// What shared/ideal-damage.mjs and shared/team-forecast.mjs need (the bot loads the same modules in bot/src/ideal-kit.mjs).
export { evaluateAttack } from "@battleplanner-src/engine/scenario.ts";
export { circleMultiplier } from "@battleplanner-src/engine/action-damage.ts";
export { optimizeGridForScore } from "@battleplanner-src/engine/optimize-grid.ts";
export { pairInForm, teraFormOf } from "@battleplanner-src/engine/forms.ts";
export { multistrikeOf } from "@battleplanner-src/engine/multistrike.ts";
export { findPairMove, formsWithout, isSyncMove, makesWayOnceUsed, pairMoves } from "@battleplanner-src/engine/pair-moves.ts";
export { usesAroundSync } from "@battleplanner-src/engine/move-uses.ts";
export { FIELD_SECONDS_PER_ACTION, gaugeInTime, searchRotation, SECONDS_PER_ACTION } from "@battleplanner-src/search/rotation-search.ts";
export { ENEMY_PACE, enemiesActBefore, enemyTurnLimits } from "@battleplanner-src/search/turn-order.ts";
export { gaugeGains } from "@battleplanner-src/search/gauge-gain.ts";
export { searchRotationAndGrids } from "@battleplanner-src/search/rotation-builds.ts";
export const available = true;
export { targetProtectionBypasses } from "@battleplanner-src/engine/proc-chance.ts";
export { loadGearCatalog } from "@battleplanner-src/domain/gear.ts";
export {
  resolvePairGear, teamGearSetProblems, gearPieceProblems, gearForAction, gearConditionText, skillStatPool, allowedThemeIds, allowedEffectIds,
} from "@battleplanner-src/engine/gear.ts";
export {
  startSession, previewAction, defaultSelection, commitAction, recordHp, recordForm, recordInterference, recordFlinch, recordStatus,
  clearEnemyCondition, endBreak, toggleFainted, setTarget, recordOpponentAction, undo, changeStartingSyncBuffs, toReference, fromReference,
  aliveEnemies, selectedEnemy,
} from "@battleplanner-src/engine/battle-session.ts";
