// A step of a chain that nobody played through: somebody only says what it leaves on the enemies, such as a 1-ticket setup run that
// ends with Def −6 and a −3 rebuff. The next attack starts from that. Pure.
import type { BattleSession, SessionEnemy } from "@battleplanner/engine";
import { addBreaks, atItsEnd, breaksOn, freshBreaks } from "./move-breaks";
import { enemyFromUnit, readBreaks, readConditions, type EnemySetupState } from "./battle-engine-bridge";
import type { ChainField } from "./attack-chain";
import { faintEnemies, healthAtEnd, startHealth, takeDamage, type Carried, type EnemyHealth } from "./enemy-health";
import { leavesText } from "../../shared/attempt-play-text.mjs";

/** On every enemy, on top of what was there before. Damage is the average, to the center and to each side. */
export interface ChainEnds extends Pick<EnemySetupState, "defenseRank" | "specialDefenseRank" | "rebuffRanks" | "conditions" | "breaks"> {
  damage?: { center: number; side: number };
  /** What they have left after it, when that is known instead of the damage. */
  hp?: { center: number; left: number; right: number };
}

const between = (v: unknown, low: number, high: number) => (Number.isInteger(v) && (v as number) >= low && (v as number) <= high ? (v as number) : 0);
const amount = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
export function readEnds(raw: unknown): ChainEnds | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, any>, conditions = readConditions(e.conditions), breaks = readBreaks(e.breaks), damage = { center: amount(e.damage?.center), side: amount(e.damage?.side) };
  const left = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0, hp = e.hp && [e.hp.center, e.hp.left, e.hp.right].every(left) ? { center: Math.round(e.hp.center), left: Math.round(e.hp.left), right: Math.round(e.hp.right) } : null;
  return { defenseRank: between(e.defenseRank, -6, 0), specialDefenseRank: between(e.specialDefenseRank, -6, 0), rebuffRanks: between(e.rebuffRanks, 0, 3),
    ...(conditions.length ? { conditions } : {}), ...(breaks.length ? { breaks } : {}), ...(hp ? { hp } : damage.center || damage.side ? { damage } : {}) };
}

/** "Def −6, Sp. Def −6, Fairy rebuff −3, 2.0M damage to the center" */
export const endsText = (ends: ChainEnds, leaderType: string): string => leavesText(ends, leaderType);

/** Two descriptions in a row as one. */
export function mergeEnds(a: ChainEnds | null | undefined, b: ChainEnds): ChainEnds {
  if (!a) return b;
  const conditions = readConditions([...(a.conditions ?? []), ...(b.conditions ?? [])]), breaks = readBreaks([...(a.breaks ?? []), ...(b.breaks ?? [])]);
  // Known HP replaces what was done before it; damage after it comes off.
  const less = (v: number, d = 0) => Math.max(0, v - d), hp = b.hp ?? (a.hp && { center: less(a.hp.center, b.damage?.center), left: less(a.hp.left, b.damage?.side), right: less(a.hp.right, b.damage?.side) });
  return { defenseRank: Math.min(a.defenseRank ?? 0, b.defenseRank ?? 0), specialDefenseRank: Math.min(a.specialDefenseRank ?? 0, b.specialDefenseRank ?? 0), rebuffRanks: Math.max(a.rebuffRanks ?? 0, b.rebuffRanks ?? 0),
    ...(conditions.length ? { conditions } : {}), ...(breaks.length ? { breaks } : {}), ...(hp ? { hp } : a.damage || b.damage ? { damage: { center: (a.damage?.center ?? 0) + (b.damage?.center ?? 0), side: (a.damage?.side ?? 0) + (b.damage?.side ?? 0) } } : {}) };
}

const IDS = ["enemy", "enemy-2", "enemy-3"], LABELS = ["Center", "Left side", "Right side"];
/** The enemies of a battle nobody attacked yet, in the shape of an attack that just ended. Only what the next attack reads of one is there. */
export function untouched({ center, side, battle }: ChainField): BattleSession {
  const enemies = [center, ...(side ? [side, side] : [])].map((unit, i) => {
    const { enemy, weaknessTypeId } = enemyFromUnit(unit, {}, battle);
    return { ...enemy, id: IDS[i]!, label: LABELS[i]!, maxHp: unit.hp ?? 0, conditions: [...(enemy.conditions ?? [])], attackRank: 0, specialAttackRank: 0, weaknessTypeId } as unknown as SessionEnemy & { weaknessTypeId: number };
  });
  return { enemies, initialEnemies: structuredClone(enemies), history: [], battle: { opponentsOnField: enemies.length }, target: enemies[0]!.id, context: { opponentCount: enemies.length, weaknessTypeId: enemies[0]!.weaknessTypeId } } as unknown as BattleSession;
}

/** The enemies of an attack that ended, with what was described after it. */
export function leaveOn(after: BattleSession & Carried, ends: ChainEnds | null | undefined): BattleSession {
  if (!ends) return after;
  const type = after.context.weaknessTypeId;
  const enemies = after.enemies.map((e): SessionEnemy => (e.fainted ? e : {
    ...e, defenseRank: Math.min(e.defenseRank, ends.defenseRank || e.defenseRank), specialDefenseRank: Math.min(e.specialDefenseRank, ends.specialDefenseRank || e.specialDefenseRank),
    typeRebuffRanks: ends.rebuffRanks ? { ...e.typeRebuffRanks, [type]: Math.min(e.typeRebuffRanks[type] ?? 0, -ends.rebuffRanks) } : e.typeRebuffRanks,
    conditions: readConditions([...e.conditions, ...(ends.conditions ?? [])]),
  }));
  const before = healthAtEnd(after), { center = 0, side = 0 } = ends.damage ?? {}, carried = takeDamage(before, before.map((_, i) => (i ? side : center)));
  const broken = addBreaks(atItsEnd(after), freshBreaks(enemies.map((e) => e.id), ends.breaks ?? []));
  const left = { ...broken, enemies, initialEnemies: enemies, history: [], carried } as BattleSession & Carried;
  if (ends.hp) return withHp(left, [ends.hp.center, ends.hp.left, ends.hp.right]);
  return { ...faintEnemies(left, startHealth(left).filter((e) => e.down).map((e) => e.id)) };
}

/** The enemies of an attack that ended, with the HP that was really left: center, left and right; null where nobody knows. Whoever was calculated to be down and isn't is back on the field. */
export function withHp(after: BattleSession & Carried, hp: readonly (number | null)[]): BattleSession {
  const carried = healthAtEnd(after).map((e, i): EnemyHealth => {
    const real = hp[i];
    if (real === null || real === undefined) return e;
    const full = startHealth({ initialEnemies: [{ ...after.initialEnemies[i]!, fainted: false }] });
    return e.maxHp ? takeDamage(full, [Math.max(0, e.maxHp - real)])[0]! : { ...full[0]!, down: real === 0 };
  });
  const enemies = after.enemies.map((e) => ({ ...e, fainted: false }));
  const up = { ...after, enemies, initialEnemies: enemies, history: [], carried, target: enemies[0]!.id, battle: { ...after.battle, opponentsOnField: enemies.length }, context: { ...after.context, enemy: enemies[0]! } } as BattleSession & Carried;
  return faintEnemies(up, carried.filter((e) => e.down).map((e) => e.id));
}

/** What the enemies have now, as an attempt that leaves just that: the center's stat drops and conditions count for all. */
export function endsOf(ended: BattleSession & Carried): ChainEnds | null {
  const session = atItsEnd(ended);
  const e = session.enemies.find((x) => !x.fainted) ?? session.enemies[0]!, [center, left, right] = healthAtEnd(session).map((h) => h.left?.mean);
  if (center === undefined) return null;
  return readEnds({ defenseRank: Math.min(0, e.defenseRank), specialDefenseRank: Math.min(0, e.specialDefenseRank), rebuffRanks: Math.min(3, Math.max(0, -(e.typeRebuffRanks[session.context.weaknessTypeId] ?? 0))), conditions: e.conditions, breaks: breaksOn(session, e.id), hp: { center, left: left ?? 0, right: right ?? 0 } });
}
