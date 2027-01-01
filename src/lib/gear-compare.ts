// Compare two gear sets on a team: every attack's damage with gear A, gear B and no gear, from BattlePlanner's engine
// (docs/GEAR-COMPARE.md). It answers what the gym's "Skill Gear Comparison Tool" sheet answers, but takes the offensive
// stat, themes and conditions from the pairs and the gear instead of asking for them. No React, no Supabase.
import type { EngineAttackEvaluation, EngineBattleState, EnginePlannerAction, EngineResolvedGear } from "@battleplanner/engine";
import type { GearSlots } from "../../shared/gear-sets.mjs";
import { prepareTeam, type BattleKit, type DamageCheckSlot, type PreparedTeam } from "./battle-engine";

export const TARGET_CONDITIONS = ["Burned", "Frozen", "Paralyzed", "Poisoned", "Asleep", "Flinching", "Confused", "Trapped"] as const;
export const WEATHERS = [{ id: "sun", label: "Sun" }, { id: "rain", label: "Rain" }, { id: "sandstorm", label: "Sandstorm" }, { id: "hail", label: "Hail" }] as const;
export type UserCondition = "full" | "half" | "pinch" | "status";

/** The moment of the battle both sets are compared in. "" = only what the team itself sets on entry. */
export interface GearSituation {
  /** The type the opponents are weak to; also "the team's type" for type gear. */
  attackTypeId: number | null;
  /** Every boost at its cap (see MAXED_TEXT), or the battle start after entry effects. */
  maxed: boolean;
  critical: boolean;
  targetCondition: string;
  weather: string;
  /** A terrain or zone field id, e.g. "Electric Terrain", "Dark Zone". */
  ground: string;
  user: UserCondition;
}
export const DEFAULT_SITUATION: GearSituation = { attackTypeId: null, maxed: true, critical: true, targetCondition: "", weather: "", ground: "", user: "full" };
export const MAXED_TEXT = "own stats +6, Next effects +10, full move gauge, opponent Def and Sp. Def −6 and the attack type's rebuff −3";

export type AttackGroup = "move" | "buddy" | "sync";
export const GROUP_LABELS: Record<AttackGroup, string> = { move: "Moves", buddy: "Buddy moves", sync: "Sync moves" };

export interface GearSide { damage: number; stat: number; percent: number; applied: string[]; notApplied: string[] }
export interface GearCompareRow {
  pairIndex: number;
  pair: string;
  action: string;
  group: AttackGroup;
  category: string;
  none: number;
  a: GearSide;
  b: GearSide;
  /** Damage with B relative to A, in % (positive = B hits harder). */
  change: number;
  /** The engine models everything about this attack; the gear difference barely depends on it. */
  exact: boolean;
}
export interface GearComparePair {
  pair: string;
  a: EngineResolvedGear;
  b: EngineResolvedGear;
  /** What +5 of the offensive stat of the strongest attack is worth, in % damage (null = no attacks). */
  perFive: number | null;
}
export interface GearComparison {
  rows: GearCompareRow[];
  pairs: GearComparePair[];
  assumptions: string[];
}

/** Below this the sets are equal: whole-number damage rounds by about this much. */
export const EQUAL_PERCENT = 0.05;
export type Winner = "a" | "b" | "equal";
export const winnerOf = (change: number): Winner => (Math.abs(change) < EQUAL_PERCENT ? "equal" : change > 0 ? "b" : "a");

/** "Gear B hits harder with all 6 attacks" etc. */
export function verdict(rows: readonly GearCompareRow[], nameA = "Gear A", nameB = "Gear B"): string {
  if (!rows.length) return "These pairs have no attacks to compare.";
  const count = { a: 0, b: 0, equal: 0 };
  for (const r of rows) count[winnerOf(r.change)]++;
  if (count.equal === rows.length) return "Both sets give the same damage in this situation.";
  const equal = count.equal ? `, ${count.equal} equal` : "";
  const total = rows.length;
  if (!count.a) return `${nameB} hits harder with ${count.b === total ? `all ${total}` : `${count.b} of ${total}`} attacks${equal}.`;
  if (!count.b) return `${nameA} hits harder with ${count.a === total ? `all ${total}` : `${count.a} of ${total}`} attacks${equal}.`;
  return `It depends on the attack: ${nameA} hits harder with ${count.a} of ${total}, ${nameB} with ${count.b}${equal}.`;
}

/** Terrains and zones the engine calculates. */
export const groundOptions = (kit: BattleKit, typeNames: readonly string[]) => {
  const terrains = Object.keys(kit.engine.TERRAIN_TYPE_IDS);
  const terrainTypes = new Set(["Electric", "Grass", "Psychic", "Fire", "Water"]);
  return [...terrains, ...typeNames.filter((t) => !terrainTypes.has(t)).map((t) => `${t} Zone`)];
};

const ALL_RANKS = { attackRank: 6, specialAttackRank: 6, defenseRank: 6, specialDefenseRank: 6, speedRank: 6, accuracyRank: 6, evasivenessRank: 6,
  physicalMovesUpNext: 10, specialMovesUpNext: 10, syncMoveUpNext: 10 };
/** An unremarkable opponent; both sets face the same one, so its stats don't change which is better. */
const ENEMY = { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} };

type State = EngineBattleState & {
  pairStates: Record<string, Record<string, unknown>>; fields: Array<{ kind: string; id: string }>;
  opponentConditions?: Record<string, string[]>; opponentStatRanks?: Record<string, Record<string, number>>; opponentRebuffRanks?: Record<string, Record<number, number>>;
};

function situationState(team: PreparedTeam, s: GearSituation): State {
  const { kit, builds } = team;
  const { engine } = kit;
  const weaknessTypeId = s.attackTypeId ?? 0;
  const byPair = engine.mechanicsByTeam(builds, kit.mechanics);
  const start: EngineBattleState = { ...engine.initialBattleState(builds.map((b) => b.pair.id)), opponentsOnField: 3 };
  const state = engine.applyTeamEntryMechanics(start,
    builds.map((b) => ({ pairId: b.pair.id, themes: b.pair.teamSkills.map((t) => t.theme), mechanics: [...(byPair.get(b.pair.id) ?? [])] })),
    [{ targetId: "enemy", weaknessTypeId, typeRebuffRanks: {}, statRanks: engine.enemyStatRanks(ENEMY), conditions: [] }]) as State;
  const pairStates = Object.fromEntries(Object.entries(state.pairStates).map(([id, p]) => [id, {
    ...p, ...(s.maxed ? ALL_RANKS : {}),
    // Critical hits are the user's choice, for syncs too (criticalAction); rank 3 would force them on moves.
    criticalRateRank: s.critical ? 3 : 0,
    ...(s.user === "half" ? { currentHPPercent: 50 } : s.user === "pinch" ? { currentHPPercent: 25 } : {}),
    ...(s.user === "status" ? { statusConditions: ["Burned"] } : {}),
  }]));
  let fields = state.fields;
  const setField = (kinds: string[], field: { kind: string; id: string }) => {
    fields = [...fields.filter((f) => !kinds.includes(f.kind)), { ...field, side: "allies", remainingActions: null } as { kind: string; id: string }];
  };
  if (s.weather) setField(["weather"], { kind: "weather", id: s.weather });
  if (s.ground) setField(["terrain", "zone"], { kind: s.ground.endsWith("Terrain") ? "terrain" : "zone", id: s.ground });
  return {
    ...state, pairStates, fields, moveGauge: 6,
    opponentConditions: { ...state.opponentConditions, enemy: [...new Set([...(state.opponentConditions?.enemy ?? []), ...(s.targetCondition ? [s.targetCondition] : [])])] },
    ...(s.maxed ? {
      opponentStatRanks: { ...state.opponentStatRanks, enemy: { ...state.opponentStatRanks?.enemy, defense: -6, specialDefense: -6 } },
      opponentRebuffRanks: { ...state.opponentRebuffRanks, enemy: { ...state.opponentRebuffRanks?.enemy, ...(s.attackTypeId ? { [s.attackTypeId]: -3 } : {}) } },
    } : {}),
  };
}

/** Damaging attacks once each: an "an ally" attack is listed per ally by the engine, with the same damage. */
function attacks(team: PreparedTeam): EnginePlannerAction[] {
  const seen = new Set<string>();
  return team.kit.engine.actionsForBuilds(team.builds).filter((action) => {
    const key = `${action.actorPairId}:${action.id.split("@")[0]}`;
    // No gear passive works on max moves.
    if (!action.damageCategory || action.kind === "max" || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const groupOf = (action: EnginePlannerAction): AttackGroup => (action.kind === "sync" ? "sync" : action.buddyMove ? "buddy" : "move");
const perTarget = (e: EngineAttackEvaluation) => e.scoreRolls.reduce((sum, r) => sum + r.damage, 0) / e.scoreRolls.length / Math.max(1, e.targetsHit);
/** The offensive stat before stat ranks: level, gear, grid and Team Skills. */
const offensiveStat = (e: EngineAttackEvaluation) => e.damage.trace.find((t) => t.label === "Attack additions")?.output ?? 0;
const side = (e: EngineAttackEvaluation): GearSide => ({
  damage: perTarget(e), stat: offensiveStat(e), percent: e.gear?.damagePercent ?? 0, applied: e.gear?.applied ?? [], notApplied: e.gear?.notApplied ?? [],
});

/** A pair the member doesn't own (and has no build that states its progress) is compared at 5/5. */
export function comparableSlot(slot: DamageCheckSlot): { slot: DamageCheckSlot; assumed: boolean } {
  const b = slot.build;
  if (slot.roster || (b && b.moveLevel !== null && b.isEx !== null && b.superawakening !== null && (!b.isEx || b.exRoleUnlocked !== null))) return { slot, assumed: false };
  return { slot: { ...slot, roster: { pairId: slot.pairId, label: slot.label, syncLevel: 5, isEx: false, rawValue: "" } as DamageCheckSlot["roster"] }, assumed: true };
}

const EMPTY: GearSlots = { Bandana: null, Bracelet: null, Pin: null };

export async function compareGear(input: { slots: readonly DamageCheckSlot[]; a: GearSlots; b: GearSlots; situation: GearSituation; kit?: BattleKit }): Promise<GearComparison> {
  const { situation } = input;
  const usable = input.slots.map(comparableSlot);
  const prepare = (slots: GearSlots) => prepareTeam(usable.map((u) => u.slot), {
    choice: { kind: "set", via: "team", set: { id: "", memberSlug: "", name: "compared", isDefault: false, notes: "", slots } }, attackTypeId: situation.attackTypeId,
  }, input.kit);
  const [none, a, b] = await Promise.all([prepare(EMPTY), prepare(input.a), prepare(input.b)]);
  if (none.gridProblems.length) throw new Error(`Grid: ${none.gridProblems.join(" ")}`);
  const run = (team: PreparedTeam, action: EnginePlannerAction) => team.kit.engine.evaluateActionDamage(situationState(team, situation),
    situation.critical ? { ...action, guaranteedCritical: true } : action,
    { builds: team.builds as unknown as [unknown, unknown, unknown], mechanics: team.kit.mechanics, enemy: ENEMY, weaknessTypeId: situation.attackTypeId ?? 0, opponentCount: 3, targetId: "enemy" });

  const rows: GearCompareRow[] = [];
  for (const action of attacks(none)) {
    const [n, x, y] = [run(none, action), run(a, action), run(b, action)];
    if (!n || !x || !y) continue;
    const pairIndex = none.builds.findIndex((p) => p.pair.id === action.actorPairId);
    const [sideA, sideB] = [side(x), side(y)];
    rows.push({
      pairIndex, pair: none.labels[pairIndex]!, action: action.moveName ?? action.label, group: groupOf(action), category: action.damageCategory!,
      none: perTarget(n), a: sideA, b: sideB, change: sideA.damage > 0 ? (sideB.damage / sideA.damage - 1) * 100 : 0, exact: x.exact && y.exact,
    });
  }
  const strength = (r: GearCompareRow) => Math.max(r.a.damage, r.b.damage);
  const strongest = (list: GearCompareRow[]) => list.reduce<GearCompareRow | null>((top, r) => (!top || strength(r) > strength(top) ? r : top), null);
  const pairs = none.builds.map((_, i): GearComparePair => {
    const own = rows.filter((r) => r.pairIndex === i);
    const top = strongest(own);
    return {
      pair: none.labels[i]!, a: a.builds[i]!.resolvedGear!, b: b.builds[i]!.resolvedGear!,
      perFive: top && top.a.stat > 0 ? 500 / top.a.stat : null,
    };
  });
  const assumptions = [
    situation.maxed ? `Everything maxed: ${MAXED_TEXT}.` : "Battle start, after the team's entry effects.",
    situation.critical ? "Every attack is a critical hit, sync moves included." : "No critical hits, except attacks that always land one.",
    "Damage is per target, with three opponents on the field and no sync buffs. Both sets face the same opponent, so its stats don't change which set is better.",
    ...usable.filter((u) => u.assumed).map((u) => `${u.slot.label}: not on the roster, so it is compared at move level 5.`),
    ...none.assumptions.filter((t) => !t.startsWith("Gear:") && !/ gear: /.test(t) && !(usable.some((u) => u.assumed && t.startsWith(`${u.slot.label}: move level`)))),
  ];
  return { rows, pairs, assumptions };
}
