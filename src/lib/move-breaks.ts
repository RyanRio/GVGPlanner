// The Move Breaks (Special Break, Physical Break) on the enemies, which stay for the next attack of a chain. The engine ends one
// after two moves of its enemy (ENEMY_PACE); whoever plays the attack can also say when each enemy's ended (breakByHand and a step), or that all ran out (breakOver). Pure.
import type { BattleSession } from "@battleplanner/engine";
import { MOVE_BREAKS, type MoveBreak } from "./battle-engine-bridge";

/** The Move Breaks on each enemy, by its id. */
export type OpponentBreaks = NonNullable<BattleSession["battle"]["opponentBreaks"]>;
export const breaksOn = (session: Pick<BattleSession, "battle">, enemyId: string): MoveBreak[] => MOVE_BREAKS.filter((b) => session.battle.opponentBreaks?.[enemyId]?.[b]);
/** BattlePlanner's MOVE_BREAK, as fresh as when a move applies it. */
export const freshBreaks = (enemyIds: readonly string[], breaks: readonly MoveBreak[]): OpponentBreaks =>
  Object.fromEntries(enemyIds.map((id) => [id, Object.fromEntries(breaks.map((b) => [b, { multiplier: 1.5, remainingMoves: 2 }]))]));
/** With these Move Breaks too; one that is there already stays as it is. */
export function addBreaks<S extends Pick<BattleSession, "battle">>(session: S, more: OpponentBreaks | undefined): S {
  if (!more || !Object.values(more).some((b) => Object.keys(b).length)) return session;
  const had = session.battle.opponentBreaks ?? {}, ids = new Set([...Object.keys(had), ...Object.keys(more)]);
  return { ...session, battle: { ...session.battle, opponentBreaks: Object.fromEntries([...ids].map((id) => [id, { ...structuredClone(more[id]), ...had[id] }])) } };
}
/** Set on a battle whose Move Breaks run out when it ends (EnemySetupState.breakOver). */
export interface BreakOver { breakOver?: true }
/** An attack that ended, without the Move Breaks that ran out with it. */
export function atItsEnd<S extends BattleSession>(session: S & BreakOver): S {
  if (!session.breakOver) return session;
  const { breakOver: _, ...rest } = session;
  return { ...rest, battle: { ...session.battle, opponentBreaks: {} } } as unknown as S;
}
