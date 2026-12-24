// A battle as a saved rotation (gym_battle_simulations): used by the simulator and by the rotation finder in the Rotations tab.
import type { BattleSession } from "@battleplanner/engine";
import { damageDealt, type BattleKit } from "./battle-engine";
import type { EnemySetupState } from "./battle-engine-bridge";
import { recipeOf, type RecipeExtra, type SharedRotation } from "./rotation-replay";
import type { saveSimulation } from "./simulations-data";
import type { EnemyDealt } from "./simulation-estimates";
import type { TicketCount } from "./team-planning";

export interface RotationOrigin {
  slot: number; circuit: number; teamId: string | null; tickets: TicketCount;
  /** gym_roster_members id of the player it was started with. */
  memberId: string | null;
  /** The enemy after setup, as it was entered; null for rotations saved before it was stored. */
  enemySetup: EnemySetupState | null;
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

/** A copy's name, told apart from the rotation it is of. */
export const copyName = (name: string) => (/\(copy\)$/.test(name) ? name : `${name.trim().slice(0, 73)} (copy)`);

export function rotationRecord({ challengeId, kit, session, origin, name, found, rows, line = null, shared }: {
  challengeId: string; kit: BattleKit; session: BattleSession; origin: RotationOrigin; name: string; found?: boolean; rows?: number[];
  /** The rotation this replaces in the gym's list; left out: it is a new one. */
  line?: string | null;
  /** Set when it stays the gym's for every Gym Battle and leader. */
  shared?: SharedRotation | null;
}): Parameters<typeof saveSimulation>[0] {
  const perEnemy = enemiesDealt(session);
  return {
    challengeId: shared ? null : challengeId, leaderSlot: shared ? null : origin.slot, circuit: origin.circuit, teamId: origin.teamId, memberId: origin.memberId, pairIds: session.builds.map((b) => b.pair.trackerPairId),
    tickets: origin.tickets, name: name.trim().slice(0, 80), perEnemy, totalMax: perEnemy.reduce((s, e) => s + e.max, 0),
    battlePlannerCommit: kit.manifest.battlePlannerCommit, dataVersion: kit.manifest.dataVersion, reference: rotationReference(kit, session, origin.enemySetup, { found, rows, line, shared: shared ?? undefined }),
  };
}
