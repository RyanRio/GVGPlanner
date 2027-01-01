// A battle as a saved rotation (gym_battle_simulations): used by the rotation window (rotation-work.ts) and the finder in the Rotations tab.
import type { BattleSession } from "@battleplanner/engine";
import { damageDealt, type BattleKit } from "./battle-engine";
import type { EnemySetupState } from "./battle-engine-bridge";
import { recipeOf, rewindSession, type RecipeExtra, type RotationGear, type RotationRecipe, type SharedRotation } from "./rotation-replay";
import { nextAttackOf, type ChainAttack } from "./attack-chain";
import type { saveSimulation } from "./simulations-data";
import type { EnemyDealt } from "./simulation-estimates";
import type { TicketCount } from "./team-planning";

export interface RotationOrigin {
  slot: number; circuit: number; teamId: string | null; tickets: TicketCount;
  /** gym_roster_members id of the player it was started with. */
  memberId: string | null;
  /** The enemy after setup, as it was entered; null for rotations saved before it was stored. */
  enemySetup: EnemySetupState | null;
  /** Gear saved with the rotation; without it the team's default. */
  gear?: RotationGear | null;
}

export function enemiesDealt(session: BattleSession): EnemyDealt[] {
  const dealt = damageDealt(session);
  return session.enemies.map((e) => {
    const d = dealt.perEnemy[e.id];
    return { enemyId: e.id, label: e.label, min: d?.min ?? 0, max: d?.max ?? 0, maxHp: e.maxHp ?? null, mean: d?.mean ?? 0, p25: d?.p25 ?? 0, p50: d?.p50 ?? 0, p75: d?.p75 ?? 0 };
  });
}

/** BattlePlanner's reference with what this site needs to play it with other builds. */
export const rotationReference = (kit: BattleKit, session: BattleSession, enemySetup: EnemySetupState | null, extra: RecipeExtra = {}) => ({
  ...kit.engine.toReference(session), ...(enemySetup ? { gvgplanner: recipeOf(session, enemySetup, extra) } : {}),
});
/** The attacks after the first one: their moves with the recipe, and their builds and gear as battles without turns. */
const chainReference = (kit: BattleKit, session: BattleSession, enemySetup: EnemySetupState | null, extra: RecipeExtra, later: readonly ChainAttack[]) => (later.length
  ? { ...rotationReference(kit, session, enemySetup ?? {}, { ...extra, next: later.map(nextAttackOf) }), next: later.map((a) => kit.engine.toReference(rewindSession(a.session))) }
  : rotationReference(kit, session, enemySetup, extra));

/** A copy's name, told apart from the rotation it is of. */
export const copyName = (name: string) => (/\(copy\)$/.test(name) ? name : `${name.trim().slice(0, 73)} (copy)`);

export function rotationRecord({ challengeId, kit, session, origin, name, found, rows, line = null, from, shared, later = [] }: {
  challengeId: string; kit: BattleKit; session: BattleSession; origin: RotationOrigin; name: string; found?: boolean; rows?: number[];
  /** The rotation this replaces in the gym's list; left out: it is a new one. */
  line?: string | null;
  /** The rotation for the other mode it was made from. */
  from?: string;
  /** Set when it stays the gym's for every Gym Battle and leader. */
  shared?: SharedRotation | null;
  /** The attacks after this one; the damage saved next to the battle is the first one's. */
  later?: readonly ChainAttack[];
}): Parameters<typeof saveSimulation>[0] {
  const perEnemy = enemiesDealt(session);
  return {
    challengeId: shared ? null : challengeId, leaderSlot: shared ? null : origin.slot, circuit: origin.circuit, teamId: origin.teamId, memberId: origin.memberId, pairIds: session.builds.map((b) => b.pair.trackerPairId),
    tickets: origin.tickets, name: name.trim().slice(0, 80), perEnemy, totalMax: perEnemy.reduce((s, e) => s + e.max, 0),
    battlePlannerCommit: kit.manifest.battlePlannerCommit, dataVersion: kit.manifest.dataVersion, reference: chainReference(kit, session, origin.enemySetup, { found, rows, line, from, shared: shared ?? undefined, gear: origin.gear }, later),
  };
}

/** Marks a row that holds the steps and builds, but not the battle: the Rotations tab plays it. */
const STEPS_ONLY = "steps only";
/**
 * A rotation with steps that weren't played, or builds that follow the gym's, as a saved one. It keeps every step as it was, also those these builds can't do or this circuit
 * doesn't need, so nothing is lost by saving. `record` = the battle as it goes with the new builds.
 */
export function rebuiltRecord(record: ReturnType<typeof rotationRecord>, recipe: RotationRecipe, { line = null, shared }: { line?: string | null; shared?: SharedRotation | null }): ReturnType<typeof rotationRecord> {
  const { shared: _shared, line: _line, ...rest } = recipe;
  const gvgplanner: RotationRecipe = { ...rest, line, ...(shared ? { shared } : {}) };
  return recipe.next?.length ? { ...record, reference: { ...(record.reference as object), gvgplanner } }
    : { ...record, dataVersion: STEPS_ONLY, reference: { schemaVersion: 2, app: "GVGPlanner", gvgplanner } };
}
