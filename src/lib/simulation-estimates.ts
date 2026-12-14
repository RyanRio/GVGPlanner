// Calculated team estimates from simulations. Pure (no Supabase) so they can be unit tested.
// Recorded runs stay the source of truth: a calculated estimate is stored and shown apart from them.

/**
 * Damage dealt to one enemy over a simulation, capped at its max HP: min / max over the rolls, and the average and
 * quartiles (damage-distribution.ts). Simulations saved before averages were stored have only min / max.
 */
export interface EnemyDealt {
  enemyId: string; label: string; min: number; max: number; maxHp: number | null;
  mean?: number; p25?: number; p50?: number; p75?: number;
}

/** The figure an estimate uses for one enemy: the average of the rolls (max roll for older saves without one). */
export const dealtAverage = (e: EnemyDealt) => e.mean ?? e.max;

/** Center = the first enemy; side = the mean of the side enemies (0 when the battle had none). Average of the damage rolls. */
export function simulationUnitDamage(perEnemy: readonly EnemyDealt[]): { center: number; side: number } {
  const [center, ...sides] = perEnemy;
  return { center: Math.round(center ? dealtAverage(center) : 0), side: sides.length ? Math.round(sides.reduce((sum, e) => sum + dealtAverage(e), 0) / sides.length) : 0 };
}

export interface EstimateKey { teamId: string; challengeId: string; leaderSlot: number; circuit: number; tickets: 1 | 2 | 3 }
export interface CalculatedEstimateValue { center: number; side: number }

/** Preview of saving a calculated estimate: what changes, in words, before anything is written. */
export function estimateChange(label: string, existing: CalculatedEstimateValue | null, next: CalculatedEstimateValue): { changed: boolean; text: string } {
  const fmt = (v: CalculatedEstimateValue) => `center ${v.center.toLocaleString()}, per side ${v.side.toLocaleString()}`;
  if (existing && existing.center === next.center && existing.side === next.side) return { changed: false, text: `${label}: already ${fmt(next)}.` };
  return { changed: true, text: existing ? `${label}: calculated estimate ${fmt(existing)} → ${fmt(next)}.` : `${label}: new calculated estimate ${fmt(next)}.` };
}
