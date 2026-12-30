// What an enemy did between two moves of the team, in the steps of a rotation: calculated, or as it was in the battle. Move Breaks follow it.
import type { BattleSession } from "@battleplanner/engine";
import { ENEMY_PLACES, enemyTurnText, type EnemyMoveName } from "./lib/enemy-moves";

export type OnEnemyMove = (turn: number, move: EnemyMoveName | null) => void;

export function EnemyTurn({ session, step, onMove }: { session: BattleSession; /** The step right after it, as a place in the battle. */ step: number; /** Null: it can't be changed here. */ onMove: OnEnemyMove | null }) {
  const turn = session.history[step], since = turn?.before.enemyClock?.since;
  if (!turn || !since) return <span>Enemies attack</span>;
  if (!onMove) return <span>{enemyTurnText(session, since)}</span>;
  const { seen } = since, at = seen ? session.enemies.findIndex((e) => e.id === seen.enemyId) : -1;
  const value = !seen ? "" : at < 0 ? "none" : `${ENEMY_PLACES[at]!}${seen.trainer ? "-tm" : ""}`;
  return (
    <select className={`enemy-turn ${seen ? "seen" : ""} ${since.lost && !seen ? "lost" : ""}`} aria-label={`What the enemies did before step ${step + 1}`} title="If it was different in the battle, choose what happened. Breaks follow it"
      value={value} onChange={(e) => onMove(since.turn, (e.target.value || null) as EnemyMoveName | null)}>
      <option value="">{enemyTurnText(session, { ...since, seen: undefined })}{seen ? " (calculated)" : ""}</option>
      <optgroup label="It was different">
        {session.enemies.flatMap((enemy, i) => (turn.enemiesBefore[i]?.fainted ? [] : [<option key={enemy.id} value={ENEMY_PLACES[i]}>{enemy.label} attacked</option>, <option key={`${enemy.id}-tm`} value={`${ENEMY_PLACES[i]}-tm`}>{enemy.label} used a trainer move</option>]))}
        <option value="none">No enemy moved</option>
      </optgroup>
    </select>
  );
}
