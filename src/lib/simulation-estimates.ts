// Calculated team estimates from simulations. Pure (no Supabase) so they can be unit tested.
// Recorded runs stay the source of truth: a calculated estimate is stored and shown apart from them.

/** Damage dealt to one enemy over a simulation (sum of each turn's per-enemy range). */
export interface EnemyDealt { enemyId: string; label: string; min: number; max: number; maxHp: number | null }

/** Center = the first enemy; side = the mean of the side enemies (0 when the battle had none). Max roll, as the engine scores. */
export function simulationUnitDamage(perEnemy: readonly EnemyDealt[]): { center: number; side: number } {
  const [center, ...sides] = perEnemy;
  return { center: Math.round(center?.max ?? 0), side: sides.length ? Math.round(sides.reduce((sum, e) => sum + e.max, 0) / sides.length) : 0 };
}

export interface EstimateKey { teamId: string; challengeId: string; leaderSlot: number; circuit: number; tickets: 1 | 2 | 3 }
export interface CalculatedEstimateValue { center: number; side: number }

/** Preview of saving a calculated estimate: what changes, in words, before anything is written. */
export function estimateChange(label: string, existing: CalculatedEstimateValue | null, next: CalculatedEstimateValue): { changed: boolean; text: string } {
  const fmt = (v: CalculatedEstimateValue) => `center ${v.center.toLocaleString()}, per side ${v.side.toLocaleString()}`;
  if (existing && existing.center === next.center && existing.side === next.side) return { changed: false, text: `${label}: already ${fmt(next)}.` };
  return { changed: true, text: existing ? `${label}: calculated estimate ${fmt(existing)} → ${fmt(next)}.` : `${label}: new calculated estimate ${fmt(next)}.` };
}
