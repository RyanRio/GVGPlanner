// Lazy loader for the BattlePlanner engine and its generated data (public/battle-data, see
// scripts/build-battle-data.mjs), plus the Teams tab damage check. Nothing here loads until a damage check
// or build editor opens, so the engine and its data stay out of the main bundle.
import type { BattleReference, BattleSession, EngineAttackEvaluation, EngineBattleState, EngineGearCatalog, EngineMechanicsLookup, EngineResolvedGear, GaugeGainOf, LuckyCookieSkill, SessionEnemy, SessionSetup } from "@battleplanner/engine";
import { gearChoiceText, gearTypeName, type GearChoice } from "../../shared/gear-sets.mjs";
import { DEFAULT_SETUP, teamIdealDamage, type IdealAttack } from "../../shared/ideal-damage.mjs";
import { pruneSelection } from "../../shared/sync-grid.mjs";
import { teamScore, type TeamScore } from "../../shared/team-forecast.mjs";
import type { ExportUnit, TicketRow } from "../../shared/challenge-export.mjs";
import type { ImportedPair } from "../types";
import { effectivePotential, resolveBuild, type MemberBuild, type ResolvedBuild } from "./battle-builds";
import { addBreaks, atItsEnd, freshBreaks, type BreakOver } from "./move-breaks";
import { faintEnemies, healthAtEnd, startHp, type Carried } from "./enemy-health";
import { DISTRIBUTION_ASSUMPTION, damageDistribution, hitRolls, rollStats, type DamageStats, type RollHit } from "./damage-distribution";
import {
  breakName, buildPairCrosswalk, engineBuild, enemyFromUnit, readBreaks, startingSyncBuffs,
  type BattleContext, type BridgedBuild, type BridgedEnemy, type BridgedField, type EnemySetupState, type EngineGridCell, type MappedEffect, type PairCrosswalk,
  type ProtectionKey,
  aboutMoves,
} from "./battle-engine-bridge";
import { engineEnemyMoves } from "./enemy-moves";

type Engine = typeof import("@battleplanner/engine");

export interface BattleDataManifest {
  dataVersion: string; battlePlannerCommit: string | null; gameDataVersion: string | null; generatedAt: string; pairCount: number;
  /** Absent when the BattlePlanner checkout had no gear catalog. */
  gearCatalog?: { gameVersion: string; file: string } | null;
}
export interface EngineIndexPair {
  id: string; trackerPairId: string; displayName: string; exAvailable: boolean; /** null = the pair has no EX role. */ exRoleId?: number | null; typeId: number; roleId: number;
  /** Base theme skills (teamSkills[].themeId); absent in battle data built before gear sets. */
  themeIds?: number[];
}
export interface EngineMove { id: number; name: string; typeId: number; category: string; basePower: number }
export interface EnginePair extends EngineIndexPair {
  grid: Array<EngineGridCell & { abilityId: string; energyCost: number; learnsMoveId?: number; x: number; y: number; z: number }>;
  moves: EngineMove[];
  syncMove: EngineMove | null;
  maxMoves?: EngineMove[];
  teamSkills: Array<{ theme: string; themeId: number }>;
  /** Lucky skills only this pair can get. */
  luckyCookies?: LuckyCookieSkill[];
}
type MechanicsJson = {
  passives: Array<{ id: number; name: string; description: string; childIds: number[]; mechanics: unknown[] }>;
  gridAbilities: Array<{ abilityId: string; mechanic: { kind: string; stat?: string; value?: number; moveId?: number; passiveSkillId?: number } }>;
  /** Names of the moves grid cells change or teach. */
  moveNames?: Record<string, string>;
};

export interface BattleKit {
  engine: Engine;
  manifest: BattleDataManifest;
  index: EngineIndexPair[];
  mechanics: EngineMechanicsLookup;
  /** Move gauge the team gives itself back, for the rotation finder. */
  gaugeGain: GaugeGainOf;
  passiveNames: Map<number, string>;
  /** Name and game text of each passive, as shared/ideal-damage.mjs reads them. */
  passiveTexts: Map<number, { id: number; name: string; description: string }>;
  gridMechanics: Map<string, MechanicsJson["gridAbilities"][number]["mechanic"]>;
  /** Move names for grid texts: id -> name (form, max and learned moves included). */
  moveNames: Record<string, string>;
  /** GVGPlanner pair id -> BattlePlanner pair id for the whole catalog. */
  crosswalk(gvgIds: readonly string[]): PairCrosswalk;
  loadPair(engineId: string): Promise<EnginePair>;
  /** BattlePlanner's gear catalog (loaded on first use); null when this battle data has none. */
  gearCatalog(): Promise<EngineGearCatalog | null>;
}

const base = () => `${import.meta.env.BASE_URL}battle-data/`;
let kitPromise: Promise<BattleKit> | null = null;

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${base()}${path}`, init);
  if (!response.ok) throw new Error(`Battle data ${path} is missing (${response.status}). Run npm.cmd run battle:data.`);
  return response.json() as Promise<T>;
}

/** Engine + index + mechanics, loaded once per page. */
export function loadBattleKit(): Promise<BattleKit> {
  kitPromise ??= (async () => {
    const engine = await import("@battleplanner/engine");
    if (!engine.available) throw new Error("This build has no BattlePlanner engine (no checkout was found when it was built).");
    const manifest = await getJson<BattleDataManifest>("manifest.json", { cache: "no-store" });
    const v = `?v=${manifest.dataVersion}`;
    const [index, raw] = await Promise.all([getJson<EngineIndexPair[]>(`index.json${v}`), getJson<MechanicsJson>(`mechanics.json${v}`)]);
    const mechanics: EngineMechanicsLookup = {
      passives: engine.resolvePassiveMechanics(raw.passives),
      gridAbilities: new Map(raw.gridAbilities.map((g) => [g.abilityId, g.mechanic])),
    };
    const pairs = new Map<string, Promise<EnginePair>>();
    let gear: Promise<EngineGearCatalog | null> | null = null;
    return {
      engine, manifest, index, mechanics,
      gaugeGain: engine.gaugeGains(mechanics, raw.passives),
      passiveNames: new Map(raw.passives.map((p) => [p.id, p.name])),
      passiveTexts: new Map(raw.passives.map((p) => [p.id, p])),
      gridMechanics: new Map(raw.gridAbilities.map((g) => [g.abilityId, g.mechanic])),
      moveNames: raw.moveNames ?? {},
      crosswalk: (gvgIds) => buildPairCrosswalk(gvgIds, index),
      loadPair(engineId) {
        if (!pairs.has(engineId)) pairs.set(engineId, getJson<EnginePair>(`pairs/${encodeURIComponent(engineId)}.json${v}`));
        return pairs.get(engineId)!;
      },
      gearCatalog() {
        gear ??= manifest.gearCatalog ? getJson<unknown>(`${manifest.gearCatalog.file}${v}`).then((raw) => engine.loadGearCatalog(raw)) : Promise.resolve(null);
        gear.catch(() => { gear = null; });
        return gear;
      },
    };
  })();
  kitPromise.catch(() => { kitPromise = null; });
  return kitPromise;
}

/** Readable label of a grid cell (same wording as BattlePlanner's grid view). */
export function gridCellLabel(kit: BattleKit, pair: EnginePair, abilityId: string): string {
  const m = kit.gridMechanics.get(abilityId);
  if (!m) return abilityId;
  if (m.kind === "stat-add") return `${String(m.stat).replace("special", "Sp. ")} +${m.value}`;
  if (m.kind === "move-power-add") return `${[...pair.moves, ...(pair.syncMove ? [pair.syncMove] : [])].find((x) => x.id === m.moveId)?.name ?? kit.moveNames[m.moveId!] ?? "Move"} +${m.value}`;
  if (m.kind === "move-accuracy-add") return `Accuracy +${m.value}`;
  if ((m.kind === "passive-reference" || m.kind === "additional-move-effect") && m.passiveSkillId) return kit.passiveNames.get(m.passiveSkillId) ?? `Passive ${m.passiveSkillId}`;
  return m.kind.replaceAll("-", " ");
}

/* ---------------- Team preparation (damage check and simulator) ---------------- */

export interface DamageCheckSlot { pairId: string; label: string; roster: ImportedPair | null; build: MemberBuild | null; /** Whose roster it is, for messages. */ owner?: string }
export interface ProtectionCheck extends MappedEffect { bypassedBy: string[] }
export type GearedBuild = BridgedBuild<EnginePair> & { resolvedGear?: EngineResolvedGear };
export interface PreparedTeam {
  kit: BattleKit;
  builds: GearedBuild[];
  labels: string[];
  assumptions: string[];
  gridProblems: string[];
}

/**
 * The member's gear for the team (shared/gear-sets.mjs gearChoiceFor): a gear set is resolved per pair with
 * BattlePlanner's resolvePairGear (type gear "of the team's type" takes the battle's weakness type); otherwise each
 * build's manual gear numbers are used. Omitted = manual numbers.
 */
export interface TeamGearInput { choice: GearChoice; attackTypeId: number | null }

/** Why part of a build's grid is off: the pair's level, and where that level comes from. */
export function gridCutText(slot: Pick<DamageCheckSlot, "label" | "build" | "owner">, { settings, sources }: Pick<ResolvedBuild, "settings" | "sources">, cells: number): string {
  if (settings.moveLevel >= 5) return `${slot.label}: ${cells} grid cell${cells > 1 ? "s" : ""} of the build can't be used, because they aren't connected to the center or go over the energy limit.`;
  const where = sources.moveLevel === "build" ? `in the build "${slot.build?.name}"` : `on ${slot.owner ? `${slot.owner}'s` : "the selected"} roster`;
  return `${slot.label} is ${settings.moveLevel}/5 ${where}, so ${cells} grid cell${cells > 1 ? "s" : ""} of the build can't be used.`;
}

/**
 * Resolve three slots to engine builds (crosswalk, saved builds, roster, gear set), with every assumption. Everyone is counted with
 * EX and EX role where the pair has them, whatever the roster or a build says: a member can easily add those.
 */
export async function prepareTeam(slots: readonly DamageCheckSlot[], gear?: TeamGearInput, loadedKit?: BattleKit): Promise<PreparedTeam> {
  const kit = loadedKit ?? await loadBattleKit();
  if (slots.length !== 3) throw new Error("A team needs three pairs.");
  const walk = kit.crosswalk(slots.map((s) => s.pairId));
  const missing = slots.filter((s) => !walk.byGvgId.has(s.pairId));
  if (missing.length) throw new Error(`No battle data for ${missing.map((s) => s.label).join(", ")}.`);
  if (new Set(walk.byGvgId.values()).size !== 3) throw new Error("A team needs three different pairs.");
  const assumptions: string[] = [];
  const gridProblems: string[] = [];
  const builds: GearedBuild[] = [];
  const gearSet = gear?.choice.kind === "set" ? gear.choice.set : null;
  const catalog = gearSet ? await kit.gearCatalog() : null;
  if (gearSet && !catalog) throw new Error("This battle data has no gear catalog; rebuild it (npm.cmd run battle:data) with a BattlePlanner checkout that has one.");
  if (gearSet && catalog) {
    const problems = kit.engine.teamGearSetProblems(catalog, gearSet.slots);
    if (problems.length) throw new Error(`Gear set "${gearSet.name}": ${problems.join(" ")}`);
    assumptions.push(`Gear: ${gearChoiceText(gear!.choice)}, shared by the three pairs; type gear is 3★ Lv ${catalog.typeGear.maxLevel}${gear!.attackTypeId ? `, "team's type" = ${gearTypeName(gear!.attackTypeId)}` : ""}; the build's manual gear numbers are not used.`);
  } else if (gear) {
    assumptions.push(`Gear: ${gearChoiceText(gear.choice)}.`);
  }
  for (const slot of slots) {
    const pair = await kit.loadPair(walk.byGvgId.get(slot.pairId)!);
    const resolved = resolveBuild(slot.label, slot.roster, slot.build, { gearSet: Boolean(gearSet) });
    assumptions.push(...resolved.assumptions);
    const isEx = pair.exAvailable, exRoleUnlocked = isEx && (pair.exRoleId ?? null) !== null;
    if ((isEx && !resolved.settings.isEx) || (exRoleUnlocked && !resolved.settings.exRoleUnlocked)) assumptions.push(`${slot.label}: counted with ${exRoleUnlocked ? "EX and EX role" : "EX"}, which it doesn't have yet.`);
    // A grid made for a higher move level is cut to what this player can turn on; the engine refuses it otherwise.
    const { selection, removed } = pruneSelection(pair as unknown as Parameters<typeof pruneSelection>[0], resolved.settings.gridCellIds, resolved.settings.moveLevel);
    if (removed.length) gridProblems.push(gridCutText(slot, resolved, removed.length));
    // A roster can hold a level above 5 for a pair that has no superawakening; the engine refuses it.
    const beyond = resolved.settings.superawakening > 0 && !("superawakening" in pair && pair.superawakening);
    if (beyond) assumptions.push(`${slot.label}: counted at move level 5, since there is no superawakening data for this pair.`);
    const build: GearedBuild = engineBuild(pair, { ...resolved.settings, isEx, exRoleUnlocked, potential: effectivePotential(resolved.settings.potential, isEx), ...(beyond && { superawakening: 0 }), gridCellIds: selection });
    if (gearSet && catalog) {
      build.resolvedGear = kit.engine.resolvePairGear(catalog, gearSet.slots, pair, { attackTypeId: gear!.attackTypeId });
      assumptions.push(`${slot.label} gear: ${build.resolvedGear.trace.join(" ") || "the set's slots are empty."}${build.resolvedGear.storedOnly.length ? ` Not modelled: ${build.resolvedGear.storedOnly.join(", ")}.` : ""}`);
    }
    builds.push(build);
  }
  return { kit, builds, labels: slots.map((s) => s.label), assumptions, gridProblems };
}

/** Which of the team's pairs get past each modelled enemy protection (BattlePlanner targetProtectionBypasses). */
function protectionChecks(team: PreparedTeam, mechanicsByPair: ReadonlyMap<string, readonly unknown[]>, modelled: MappedEffect[]): ProtectionCheck[] {
  const bypasses = team.builds.map((b) => team.kit.engine.targetProtectionBypasses(mechanicsByPair.get(b.pair.id) ?? []));
  return modelled.map((m) => ({ ...m, bypassedBy: m.protection ? team.labels.filter((_, i) => bypasses[i]!.has(m.protection as ProtectionKey)) : [] }));
}

const fieldsWith = <T extends { kind: string }>(fields: readonly T[], added: readonly BridgedField[]) =>
  [...fields.filter((f) => !added.some((a) => a.kind === f.kind)), ...added];

/* ---------------- Damage check ---------------- */

export interface DamageCheckInput {
  slots: DamageCheckSlot[];
  unit: ExportUnit;
  /** The battle the unit is in: its rule and the other enemies' field effects apply to the unit. */
  battle: BattleContext;
  setup: EnemySetupState;
  tickets: 1 | 2 | 3;
  ticketTable: readonly TicketRow[];
  gear?: TeamGearInput;
}
export interface DamageRow {
  pair: string;
  action: string;
  isSync: boolean;
  /** Per target hit, over the 11 equally likely rolls (mean = the figure shown). */
  stats: DamageStats;
  targetsHit: number;
  hits: number;
  engineExact: boolean;
  /** Engine-exact and the enemy has no unmodelled effects. */
  exact: boolean;
  assumptions: string[];
  warnings: string[];
  trace: EngineAttackEvaluation["damage"]["trace"];
}
export interface DamageCheckResult {
  rows: DamageRow[];
  /** Inputs that came from defaults, rosters or the user, not from saved builds. */
  assumptions: string[];
  unmodelled: string[];
  protections: ProtectionCheck[];
  syncBuffRanks: number;
  /** Grid cells left out because the pair can't turn them on (move level, connection or energy). */
  gridProblems: string[];
  data: BattleDataManifest;
}

/** First-action damage for each move of a three-pair team at battle start (after entry effects), against one unit. */
export async function runDamageCheck(input: DamageCheckInput): Promise<DamageCheckResult> {
  const team = await prepareTeam(input.slots, input.gear);
  const { kit, builds } = team;
  const { engine } = kit;
  const { enemy, weaknessTypeId, fields, modelled, assumptions: enemyAssumptions, unmodelled } = enemyFromUnit(input.unit, input.setup, input.battle);
  const syncBuffRanks = startingSyncBuffs(input.ticketTable, input.tickets);
  const assumptions = [...team.assumptions, ...enemyAssumptions,
    `${input.tickets} ticket${input.tickets > 1 ? "s" : ""}: ${syncBuffRanks} starting sync buffs (challenge ticket table).`,
    "First action from the battle-start state after entry effects; three opponents on the field, damage shown per target hit.",
    DISTRIBUTION_ASSUMPTION];

  const byPair = engine.mechanicsByTeam(builds, kit.mechanics);
  let state: EngineBattleState = { ...engine.initialBattleState(builds.map((b) => b.pair.id)), opponentsOnField: 3, syncBuffRanks };
  state = engine.applyTeamEntryMechanics(state,
    builds.map((b) => ({ pairId: b.pair.id, themes: b.pair.teamSkills.map((s) => s.theme), mechanics: [...(byPair.get(b.pair.id) ?? [])] })),
    [{ targetId: "enemy", weaknessTypeId, typeRebuffRanks: enemy.typeRebuffRanks, statRanks: engine.enemyStatRanks(enemy), conditions: enemy.conditions ?? [],
      statDropImmunities: enemy.statDropImmunities, conditionImmunities: enemy.conditionImmunities }]);
  if (fields.length) state = { ...state, fields: fieldsWith((state.fields ?? []) as Array<{ kind: string }>, fields) };
  const context = { builds: builds as [unknown, unknown, unknown], mechanics: kit.mechanics, enemy, weaknessTypeId, opponentCount: 3 as const, targetId: "enemy" };

  const rows: DamageRow[] = [];
  for (const action of engine.actionsForBuilds(builds)) {
    const result = engine.evaluateActionDamage(state, action, context);
    if (!result) continue;
    const perTarget = result.scoreRolls.map((r) => r.damage / Math.max(1, result.targetsHit));
    const index = builds.findIndex((b) => b.pair.id === action.actorPairId);
    const pair = builds[index]?.pair;
    rows.push({
      pair: team.labels[index] ?? pair?.displayName ?? action.actorPairId,
      action: action.label,
      isSync: pair?.syncMove?.id === Number(action.id.split("@")[0]),
      stats: rollStats(perTarget),
      targetsHit: result.targetsHit, hits: result.hits,
      engineExact: result.exact, exact: result.exact && unmodelled.length === 0,
      assumptions: result.assumptions, warnings: result.warnings.map((w) => w.message), trace: result.damage.trace,
    });
  }
  return { rows, assumptions, unmodelled, protections: protectionChecks(team, byPair, modelled), syncBuffRanks, gridProblems: team.gridProblems, data: kit.manifest };
}

/* ---------------- Damage with everything prepared ---------------- */

export interface IdealCheckResult {
  /** The team's pairs, strongest first, with their attacks (sync move first). */
  pairs: Array<{ pairId: string; label: string; attacks: IdealAttack[] }>;
  assumptions: string[];
  unmodelled: string[];
  protections: ProtectionCheck[];
  gridProblems: string[];
  data: BattleDataManifest;
}

export type IdealCheckInput = Pick<DamageCheckInput, "slots" | "unit" | "battle" | "gear"> & { syncBuffs: number };

/** A unit as shared/ideal-damage.mjs takes it. */
function idealTarget({ unit, battle }: Pick<DamageCheckInput, "unit" | "battle">) {
  const mapped = enemyFromUnit(unit, { affected: true }, battle);
  const weather = mapped.fields.find((f) => f.kind === "weather")?.id.toLowerCase();
  return { ...mapped, target: { enemy: mapped.enemy, weaknessTypeId: mapped.weaknessTypeId, weather, count: 3 as const } };
}

/** One figure for the same prepared state, to rank players and teams with. */
export async function runTeamScore(input: IdealCheckInput, loadedKit?: BattleKit): Promise<TeamScore> {
  const { kit, builds } = await prepareTeam(input.slots, input.gear, loadedKit);
  return teamScore(kit, builds, { syncBuffs: input.syncBuffs, target: idealTarget(input).target });
}

/**
 * Every attack of the team with everything prepared, as on the bot's /compare card (shared/ideal-damage.mjs), but with this member's builds and gear
 * and against a unit of the circuit with its passives and the battle's rule. Three opponents on the field, damage per target.
 */
export async function runIdealCheck(input: IdealCheckInput, loadedKit?: BattleKit): Promise<IdealCheckResult> {
  const team = await prepareTeam(input.slots, input.gear, loadedKit);
  const { kit, builds } = team;
  const { target, modelled, assumptions: enemyAssumptions, unmodelled } = idealTarget(input);
  const pairs = teamIdealDamage(kit, builds, { syncBuffs: input.syncBuffs, target });
  return {
    pairs: pairs.map(({ index, attacks }) => ({ pairId: input.slots[index]!.pairId, label: team.labels[index]!, attacks })),
    // The enemy's own line states the ranks entered for the battle start; here they are the prepared ones.
    assumptions: [...team.assumptions, ...enemyAssumptions.slice(1),
      `Prepared: ${input.syncBuffs} sync buffs, ↑ Next ${DEFAULT_SETUP.next}, own stats +6, Def and Sp. Def −6 where they can be lowered, weakness rebuff −${DEFAULT_SETUP.rebuff} before the team's own, critical hit, full HP. Fields, circles, statuses and Supereffective ↑ Next only when the team sets them.`],
    unmodelled, protections: protectionChecks(team, kit.engine.mechanicsByTeam(builds, kit.mechanics), modelled), gridProblems: team.gridProblems, data: kit.manifest,
  };
}

/* ---------------- Simulator ---------------- */

export interface SimulationStart {
  session: BattleSession;
  /** What the session was started from, to start it again with other grids (startFrom). */
  setup: SessionSetup;
  assumptions: string[];
  unmodelled: string[];
  protections: ProtectionCheck[];
  gridProblems: string[];
  data: BattleDataManifest;
  /** BattlePlanner pair id -> the label GVGPlanner shows. */
  labels: Record<string, string>;
}

/** What the start says about itself, without the battle. */
export type SimulationDetails = Omit<SimulationStart, "session" | "setup">;

const ENEMY_LABELS = ["Center", "Left side", "Right side"];

/** The battle before the first action, with this site's names for the enemies. */
export function startFrom(engine: Pick<BattleKit["engine"], "startSession">, setup: SessionSetup): BattleSession {
  const session = engine.startSession(setup);
  const relabel = <E extends { label: string }>(list: E[]) => list.map((e, i) => ({ ...e, label: setup.opponentCount === 1 ? "Center" : ENEMY_LABELS[i] ?? e.label }));
  return { ...session, enemies: relabel(session.enemies), initialEnemies: relabel(session.initialEnemies) };
}

/** The engine's ids of the enemies: center, left, right. */
const ENEMY_IDS = ["enemy", "enemy-2", "enemy-3"];
/** The battle a simulation runs in, apart from the team. */
/** What of a setup counts for every attack of a chain; the rest is what an earlier attack left. */
export const onlyLasting = ({ affected, cheer, parameter, ...moves }: EnemySetupState): EnemySetupState => ({ ...(affected ? { affected } : {}), ...(cheer ? { cheer } : {}), ...(parameter ? { parameter } : {}), ...aboutMoves(moves) });
const LEFT_ASSUMPTION = "The enemies start with the HP, stat changes, rebuffs, conditions and Move Breaks the attack before left. A Move Break ends after two moves of its enemy, counted on from the attack before. Flinching is over, and fields and the team's own boosts are gone.";
/** What stays on an enemy when the attack ends. */
const leftOn = (e: SessionEnemy) => ({
  ...Object.fromEntries((["attackRank", "defenseRank", "specialAttackRank", "specialDefenseRank", "speedRank", "accuracyRank", "evasivenessRank", "criticalRateRank"] as const).map((k) => [k, e[k] ?? 0])),
  typeRebuffRanks: { ...e.typeRebuffRanks }, conditions: e.conditions.filter((c) => !/^flinch/i.test(c)),
});
/** A battle that has just started, with the health and Move Breaks the attack before left; enemies that fell in it aren't there. */
function goOn(start: BattleSession, after: BattleSession): BattleSession & Carried {
  const carried = healthAtEnd(after);
  const left = Object.fromEntries(start.enemies.flatMap((e, i) => { const breaks = after.enemies[i] && atItsEnd(after).battle.opponentBreaks?.[after.enemies[i]!.id]; return breaks ? [[e.id, breaks]] : []; }));
  const s = faintEnemies(addBreaks(start, left), start.enemies.filter((_, i) => after.enemies[i]?.fainted || carried[i]?.down).map((e) => e.id));
  return { ...s, carried, initialBattle: structuredClone(s.battle), initialEnemies: structuredClone(s.enemies) };
}

export interface SimulationBattle {
  center: ExportUnit; side: ExportUnit | null; battle: BattleContext; opponentCount: 1 | 2 | 3;
  setup: EnemySetupState; tickets: 1 | 2 | 3; ticketTable: readonly TicketRow[];
  /** The attack before, as it ended: this one meets the enemies as that left them, and `setup` only adds a cheer. */
  after?: BattleSession | null;
}

/**
 * A battle session for a GVG battle: center plus up to two sides, sharing the center's Def / Sp. Def / weakness
 * (the engine's model; a differing side is called out), each with its own max HP from the circuit.
 */
export function startPreparedSimulation(team: PreparedTeam, input: SimulationBattle): SimulationStart {
  const { kit, builds } = team;
  const after = input.after ?? null;
  const enemySetup = after ? onlyLasting(input.setup) : input.setup;
  const { enemy, weaknessTypeId, fields, modelled, assumptions: enemyAssumptions, unmodelled } = enemyFromUnit(input.center, enemySetup, input.battle);
  const syncBuffRanks = startingSyncBuffs(input.ticketTable, input.tickets);
  const assumptions = [...team.assumptions, ...enemyAssumptions, ...(after ? [LEFT_ASSUMPTION] : []),
    `${input.tickets} ticket${input.tickets > 1 ? "s" : ""}: ${syncBuffRanks} starting sync buffs (challenge ticket table); countdown 9, gauge 6.`,
    DISTRIBUTION_ASSUMPTION, "Enemy HP bars and totals count no damage past an enemy's max HP.",
    `The enemies move ${kit.engine.ENEMY_PACE === 1 ? "one at a time" : `${kit.engine.ENEMY_PACE} at a time`} (center, right, center, left), each time every pair has had a move. A Move Break ends after two moves of its enemy${enemySetup.breakByHand?.length ? ", or by hand where the rotation says so" : ""}. A flinched enemy loses its move, and two moves of the others come before its next one.`];
  const side = input.side;
  let sideEnemy: BridgedEnemy | null = null;
  if (input.opponentCount > 1 && side) {
    if (side.defense !== input.center.defense || side.specialDefense !== input.center.specialDefense || side.weakness !== input.center.weakness)
      assumptions.push(`Sides use the center's Def ${input.center.defense} / Sp. Def ${input.center.specialDefense} / ${input.center.weakness} (the simulator shares them); the sides' own are Def ${side.defense} / Sp. Def ${side.specialDefense} / ${side.weakness}.`);
    const sideMapped = enemyFromUnit(side, enemySetup, input.battle);
    sideEnemy = sideMapped.enemy;
    for (const u of sideMapped.unmodelled) if (!unmodelled.includes(u)) unmodelled.push(u);
    for (const m of sideMapped.modelled) if (!modelled.some((x) => x.text === m.text)) { modelled.push(m); assumptions.push(`Side passive ${m.text} (sides only) = ${m.modelled}.`); }
  }
  const hp = [input.center.hp ?? 0, side?.hp ?? 0, side?.hp ?? 0].slice(0, input.opponentCount);
  if (hp.some((h) => !h)) assumptions.push("Some enemy max HP is unknown in the challenge; HP dealt is shown without a max.");
  // The sides' own passives; Def / Sp. Def stay the center's (see above).
  const sideOverrides = sideEnemy ? {
    defenseRank: sideEnemy.defenseRank, specialDefenseRank: sideEnemy.specialDefenseRank, damageReductions: sideEnemy.damageReductions,
    statReductionMitigations: sideEnemy.statReductionMitigations,
    statDropImmunities: sideEnemy.statDropImmunities, conditionImmunities: sideEnemy.conditionImmunities, conditions: sideEnemy.conditions ?? [],
    criticalProtection: sideEnemy.criticalProtection, enduring: sideEnemy.enduring, canMakeMovesMiss: sideEnemy.canMakeMovesMiss,
  } : undefined;
  const setup: SessionSetup = {
    builds: builds as [unknown, unknown, unknown], lookup: kit.mechanics, enemy: enemy as BridgedEnemy, enemyHp: hp,
    enemyOverrides: [undefined, sideOverrides, sideOverrides].map((own, i) => (after?.enemies[i] ? { ...own, ...leftOn(after.enemies[i]) } : own)),
    opponentCount: input.opponentCount, weaknessTypeId, syncCountdown: 9, syncBuffRanks, enforceGauge: true, moveGauge: 6, enemyPace: kit.engine.ENEMY_PACE, breaksByHand: (enemySetup.breakByHand ?? []).map((i) => ENEMY_IDS[i]!), enemyMoves: engineEnemyMoves(enemySetup.enemyMoves, ENEMY_IDS),
    initialFields: fields, ...(enemySetup.weatherOff ? { weatherWearsOff: true } : {}),
  };
  const fresh = startFrom(kit.engine, setup), breaks = readBreaks(enemySetup.breaks), broken = breaks.length ? addBreaks(fresh, freshBreaks(fresh.enemies.map((e) => e.id), breaks)) : fresh;
  if (breaks.length) assumptions.push(`${breaks.map(breakName).join(" and ")} on every enemy from the start, as entered.`);
  if (enemySetup.weatherOff) assumptions.push("No damage counts the weather: it is meant to wear off before the hits, as entered.");
  const started = after ? goOn(fresh, after) : broken === fresh ? fresh : { ...broken, initialBattle: structuredClone(broken.battle) };
  const session: BattleSession & BreakOver = enemySetup.breakOver ? { ...started, breakOver: true } : started;
  const byPair = kit.engine.mechanicsByTeam(builds, kit.mechanics);
  return { session, setup, assumptions, unmodelled, protections: protectionChecks(team, byPair, modelled), gridProblems: team.gridProblems, data: kit.manifest,
    labels: Object.fromEntries(builds.map((b, i) => [b.pair.id, team.labels[i]!])) };
}

/** Load a battle reference (BattlePlanner JSON, schema 1 or 2) against the current pair data and mechanics. */
export async function sessionFromReference(raw: unknown): Promise<BattleSession> {
  const kit = await loadBattleKit();
  const ref = raw as BattleReference;
  if (!ref || typeof ref !== "object" || (ref.schemaVersion !== 1 && ref.schemaVersion !== 2) || !Array.isArray(ref.builds))
    throw new Error("Not a BattlePlanner battle reference (schemaVersion 1 or 2).");
  const pairs = await Promise.all(ref.builds.map((b) => kit.loadPair(String(b.pairId))));
  return kit.engine.fromReference(ref, pairs, kit.mechanics);
}

/**
 * Per-enemy and total damage dealt over a session: each turn's per-enemy rolls are independent hits, capped at each
 * enemy's max HP (see damage-distribution.ts). Turns saved without roll lists use 11 rolls spread over their range.
 */
export function damageDealt(session: BattleSession & Carried): { perEnemy: Record<string, DamageStats>; total: DamageStats } {
  const hits: RollHit[] = session.history.flatMap((turn) => turn.perEnemy.map((hit) => ({
    enemyId: hit.targetId, rolls: hitRolls(hit),
  })));
  const hp = startHp(session), hpCaps = Object.fromEntries(session.enemies.map((e, i) => [e.id, hp[i]]));
  return damageDistribution(hits, { hpCaps });
}
