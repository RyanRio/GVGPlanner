// Types for the parts of ideal-damage.mjs the website uses.
export interface IdealSetup { syncBuffs: number; next: number; rebuff: number; gear: number; gearStat: number; cheer: number; awakening: number; attack: "sync" | "move" }
export const DAMAGE_CAP: number;
export const DEFAULT_SETUP: Readonly<IdealSetup>;
/** `min` / `max`: lowest and highest roll per target, before the cap. */
export interface IdealResult { min: number; max: number; always: boolean; can: boolean; /** null = not even with 60 sync buffs. */ buffsToCap: number | null }
export interface IdealAttack {
  attack: { name: string; typeId: number; category: "physical" | "special"; kind: "sync" | "move"; power: number; notes: string[] };
  /** Before and after the pair's own first sync move; null when the attack can't be used then. */
  first: IdealResult | null;
  later: IdealResult | null;
  conditions: string[];
  boosts: Array<{ name: string; percent: number }>;
  grid: string[];
  steps: Array<{ label: string; operation: string; output: number }>;
  /** Names of effects that may change the damage but aren't calculated. */
  incomplete: string[];
  targetsHit: number;
}
/** An opponent of a battle: an engine enemy (battle-engine-bridge.ts), its weakness, its own weather and how many are on the field. */
export interface IdealTarget { enemy: object; weaknessTypeId: number; weather?: string; count: 1 | 2 | 3 }
export function strongest(row: Pick<IdealAttack, "first" | "later">): number;
export function teamIdealDamage(kit: object, builds: readonly object[], setup?: Partial<IdealSetup> & { target?: IdealTarget }): Array<{ index: number; attacks: IdealAttack[] }>;
