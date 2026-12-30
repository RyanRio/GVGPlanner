// What the enemies did between the team's moves, where a player saw something else than the calculated order (BattlePlanner's turn-order.ts).
// Saved with the attack by the number of the enemies' turn, so it stays right when the team's moves change. Pure.
import type { BattleSession, EnemySince } from "@battleplanner/engine";

/** The enemies in the engine's order. */
export const ENEMY_PLACES = ["center", "left", "right"] as const;
type Place = (typeof ENEMY_PLACES)[number];
/** "right" = it attacked, "right-tm" = it used a trainer move, "none" = no enemy moved. */
export type EnemyMoveName = Place | `${Place}-tm` | "none";
/** By the number of the enemies' turn, from 1; the others are calculated. */
export type EnemyMoveNames = Readonly<Record<number, EnemyMoveName>>;

const NAMES: readonly string[] = [...ENEMY_PLACES.flatMap((p) => [p, `${p}-tm`]), "none"];
export const readEnemyMoves = (raw: unknown): EnemyMoveNames => Object.fromEntries(Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {})
  .filter(([turn, name]) => /^[1-9]\d?$/.test(turn) && NAMES.includes(name as string))) as EnemyMoveNames;

/** With one turn changed; null = calculated again. */
export const withEnemyMove = (moves: EnemyMoveNames | undefined, turn: number, name: EnemyMoveName | null): EnemyMoveNames => {
  const { [turn]: _, ...rest } = moves ?? {};
  return name ? { ...rest, [turn]: name } : rest;
};

/** As the engine takes them; `ids` = its enemies, center first. */
export const engineEnemyMoves = (moves: EnemyMoveNames | undefined, ids: readonly string[]) => Object.fromEntries(Object.entries(moves ?? {}).map(([turn, name]) => {
  const [place, tm] = name.split("-");
  return [turn, { enemyId: ids[ENEMY_PLACES.indexOf(place as Place)] ?? null, ...(tm ? { trainer: true } : {}) }];
}));

/** Who moved, in a few words. */
export function enemyTurnText({ enemies }: Pick<BattleSession, "enemies">, { lost, calculated, seen }: EnemySince): string {
  const label = (id: string) => enemies.find((e) => e.id === id)?.label ?? id;
  if (seen) return seen.enemyId === null ? "No enemy moves" : `${label(seen.enemyId)} ${seen.trainer ? "uses a trainer move" : "attacks"}`;
  if (lost) return "Flinch: attack lost";
  return calculated.length ? `${calculated.map(label).join(" and ")} ${calculated.length > 1 ? "attack" : "attacks"}` : "No enemy can attack";
}
