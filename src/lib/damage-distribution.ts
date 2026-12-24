// Damage-roll statistics. Pure (no engine, no Supabase) so it can be unit tested.
//
// Every hit of an action on one enemy has 11 equally likely damage rolls, independent of every other hit.
// Given those roll lists, this returns the mean and the 25th / 50th / 75th percentiles (plus min/max) of the damage
// dealt to each enemy and of the total, counting no damage past an enemy's HP (the cap applies to that enemy's sum).
//
// Method: exact convolution of the discrete distributions while their support stays small (one move, or a few hits);
// past EXACT_SUPPORT_LIMIT distinct values a deterministic Monte Carlo is used instead (seeded mulberry32,
// MONTE_CARLO_SAMPLES samples, so the same input always gives the same figures). The mean of an uncapped sum is always
// exact (sum of the per-hit means); min and max are always exact. Percentiles are the smallest value whose cumulative
// probability reaches p (no interpolation), so they are always values the battle can actually produce.

export interface RollHit { enemyId: string; rolls: readonly number[] }

export interface DamageStats {
  mean: number;
  p25: number;
  p50: number;
  p75: number;
  min: number;
  max: number;
  /** How the percentiles (and a capped mean) were found. */
  method: "exact" | "monte-carlo";
}

export interface DistributionOptions {
  /** Enemy id -> HP; damage past it is not counted. Missing / null / 0 = no cap. */
  hpCaps?: Readonly<Record<string, number | null | undefined>>;
  samples?: number;
  seed?: number;
  exactLimit?: number;
}

export const MONTE_CARLO_SAMPLES = 4000;
export const EXACT_SUPPORT_LIMIT = 20_000;
export const DISTRIBUTION_ASSUMPTION =
  "Damage figures are the average of the 11 equally likely damage rolls; the 25th/50th/75th percentiles assume every hit rolls independently.";

type Dist = Map<number, number>;
const key = (v: number) => Math.round(v * 1e6) / 1e6;
const mean = (rolls: readonly number[]) => rolls.reduce((s, r) => s + r, 0) / rolls.length;

function uniform(rolls: readonly number[]): Dist {
  const d: Dist = new Map();
  for (const r of rolls) d.set(key(r), (d.get(key(r)) ?? 0) + 1 / rolls.length);
  return d;
}

/** a ⊕ b, or null when the result would pass the support limit. */
function convolve(a: Dist, b: Dist, limit: number): Dist | null {
  if (a.size * b.size > limit * 50) return null;
  const out: Dist = new Map();
  for (const [x, px] of a) for (const [y, py] of b) {
    const k = key(x + y);
    out.set(k, (out.get(k) ?? 0) + px * py);
    if (out.size > limit) return null;
  }
  return out;
}

function capped(d: Dist, cap: number | null): Dist {
  if (cap === null) return d;
  const out: Dist = new Map();
  for (const [x, p] of d) { const k = Math.min(x, cap); out.set(k, (out.get(k) ?? 0) + p); }
  return out;
}

function quantile(sortedValues: readonly number[], cumulative: readonly number[], p: number): number {
  const eps = 1e-9;
  const i = cumulative.findIndex((c) => c >= p - eps);
  return sortedValues[i === -1 ? sortedValues.length - 1 : i]!;
}

function statsOfDist(d: Dist): Omit<DamageStats, "min" | "max" | "method"> {
  const values = [...d.keys()].sort((a, b) => a - b);
  let acc = 0;
  const cumulative = values.map((v) => (acc += d.get(v)!));
  return { mean: values.reduce((s, v) => s + v * d.get(v)!, 0), p25: quantile(values, cumulative, 0.25), p50: quantile(values, cumulative, 0.5), p75: quantile(values, cumulative, 0.75) };
}

function statsOfSamples(samples: Float64Array): Omit<DamageStats, "min" | "max" | "method"> {
  const sorted = Float64Array.from(samples).sort();
  const at = (p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
  return { mean: sorted.reduce((s, v) => s + v, 0) / sorted.length, p25: at(0.25), p50: at(0.5), p75: at(0.75) };
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stats of one roll list (one hit on one target): exact. */
export function rollStats(rolls: readonly number[]): DamageStats {
  return damageDistribution([{ enemyId: "_", rolls }]).total;
}

/** Per-enemy and total damage statistics over independent hits, with per-enemy HP caps. */
export function damageDistribution(hits: readonly RollHit[], options: DistributionOptions = {}): { total: DamageStats; perEnemy: Record<string, DamageStats> } {
  const limit = options.exactLimit ?? EXACT_SUPPORT_LIMIT;
  const n = options.samples ?? MONTE_CARLO_SAMPLES;
  const byEnemy = new Map<string, Array<readonly number[]>>();
  for (const h of hits) if (h.rolls.length) byEnemy.set(h.enemyId, [...(byEnemy.get(h.enemyId) ?? []), h.rolls]);
  const capOf = (id: string) => { const c = options.hpCaps?.[id]; return c && c > 0 ? c : null; };
  const zero: DamageStats = { mean: 0, p25: 0, p50: 0, p75: 0, min: 0, max: 0, method: "exact" };
  if (!byEnemy.size) return { total: zero, perEnemy: {} };

  const enemies = [...byEnemy.entries()].map(([id, lists]) => {
    const cap = capOf(id);
    const lo = lists.reduce((s, r) => s + Math.min(...r), 0), hi = lists.reduce((s, r) => s + Math.max(...r), 0);
    let dist: Dist | null = uniform(lists[0]!);
    for (const r of lists.slice(1)) { dist = dist && convolve(dist, uniform(r), limit); if (!dist) break; }
    return {
      id, lists, cap, dist: dist ? capped(dist, cap) : null,
      min: cap === null ? lo : Math.min(lo, cap), max: cap === null ? hi : Math.min(hi, cap),
      /** Exact whenever the cap cannot bind. */
      exactMean: cap === null || hi <= cap ? lists.reduce((s, r) => s + mean(r), 0) : null,
    };
  });

  let totalDist: Dist | null = enemies.every((e) => e.dist) ? enemies[0]!.dist : null;
  for (const e of enemies.slice(1)) { if (!totalDist) break; totalDist = convolve(totalDist, e.dist!, limit); }

  // Monte Carlo only when some distribution was too large; one shared sample set keeps the total consistent with the enemies.
  let samples: Map<string, Float64Array> | null = null;
  if (!totalDist) {
    const rand = mulberry32(options.seed ?? 0x5eed);
    samples = new Map(enemies.map((e) => [e.id, new Float64Array(n)]));
    for (let i = 0; i < n; i++) for (const e of enemies) {
      let sum = 0;
      for (const r of e.lists) sum += r[Math.floor(rand() * r.length)]!;
      samples.get(e.id)![i] = e.cap === null ? sum : Math.min(sum, e.cap);
    }
  }

  const perEnemy: Record<string, DamageStats> = {};
  for (const e of enemies) {
    const s = e.dist ? statsOfDist(e.dist) : statsOfSamples(samples!.get(e.id)!);
    perEnemy[e.id] = { ...s, mean: e.exactMean ?? s.mean, min: e.min, max: e.max, method: e.dist ? "exact" : "monte-carlo" };
  }
  const exactTotalMean = enemies.every((e) => e.exactMean !== null) ? enemies.reduce((s, e) => s + e.exactMean!, 0) : null;
  let total: DamageStats;
  if (totalDist) total = { ...statsOfDist(totalDist), min: 0, max: 0, method: "exact" };
  else {
    const sums = new Float64Array(n);
    for (const arr of samples!.values()) for (let i = 0; i < n; i++) sums[i] = sums[i]! + arr[i]!;
    total = { ...statsOfSamples(sums), min: 0, max: 0, method: "monte-carlo" };
  }
  total.mean = exactTotalMean ?? (totalDist ? total.mean : enemies.reduce((s, e) => s + perEnemy[e.id]!.mean, 0));
  total.min = enemies.reduce((s, e) => s + e.min, 0);
  total.max = enemies.reduce((s, e) => s + e.max, 0);
  return { total, perEnemy };
}

/** The game counts at most this much for one move or sync on one enemy. */
export const HIT_CAP = 9_999_999;
/** The rolls of one recorded hit; those saved without a list get 11 spread over their range. */
export const hitRolls = (hit: { range: readonly [number, number]; rolls?: readonly { damage: number }[] }): number[] =>
  (hit.rolls?.length ? hit.rolls.map((r) => r.damage) : rollsFromRange(hit.range)).map((d) => Math.min(HIT_CAP, d));

/**
 * 11 evenly spaced rolls between a recorded min and max: the fallback for battle references saved without their roll
 * lists (damage is linear in the roll factor, so this matches the engine's rolls up to rounding).
 */
export function rollsFromRange(range: readonly [number, number]): number[] {
  return Array.from({ length: 11 }, (_, i) => range[0] + ((range[1] - range[0]) * i) / 10);
}
