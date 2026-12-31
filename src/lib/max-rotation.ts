// A rotation with everyone at full investment: 5/5, EX and EX role, superawakening 5, the gym's builds and gear. It is played on a
// chosen circuit (rotation-replay.ts), so a planner sees what is possible before looking at who can do it.
import type { BattleSession } from "@battleplanner/engine";
import type { ExportBattle, TicketRow } from "../../shared/challenge-export.mjs";
import { gearChoiceText, gearTypeId, teamGearChoice, type GearChoice } from "../../shared/gear-sets.mjs";
import type { ImportedPair, PairCatalog } from "../types";
import { defaultBuildFor, hasGear, newBuild } from "./battle-builds";
import { damageDealt, loadBattleKit, prepareTeam, sessionFromReference, startPreparedSimulation, type BattleKit, type DamageCheckSlot, type SimulationBattle, type SimulationDetails } from "./battle-engine";
import type { EnemySetupState } from "./battle-engine-bridge";
import { outcomeOf, type StageOutcome } from "./attack-chain";
import { healthAtEnd, type EnemyHealth } from "./enemy-health";
import type { BuildAccess } from "./member-builds-data";
import { atLevel, rotationBattle, rotationOf } from "./rotation-compare";
import { isPrepared, type EnemyFigure, type RotationRunSource } from "./rotation-list";
import { readRotationStart, recipeOf, replayRotation, summarizeRun, turnDamage, type RotationGear, type RotationRecipe, type RotationRun, type RotationStep } from "./rotation-replay";
import type { SavedSimulation } from "./simulations-data";
import type { TeamTemplate, TicketCount } from "./team-planning";

export interface MaxContext {
  /** For whoever only wants the order of moves and has no gear catalog, such as the bot. */ noGear?: boolean;
  battles: readonly ExportBattle[];
  slot: number;
  circuit: number;
  ticketTable: readonly TicketRow[];
  /** The leader's weakness type; gear is chosen for it. */
  leaderType: string;
  access: BuildAccess;
  catalog: PairCatalog;
  /** Every run has a cheer, also those that were made without one. */
  cheer: boolean;
  /** Left out: the center and both sides. */
  opponentCount?: 1 | 2 | 3;
  /** The enemies as something before the first attack left them; left out: as the battle starts. */
  after?: BattleSession | null;
}
export interface MaxRun extends RotationRun {
  kit: BattleKit;
  /** The battle after the last step. */
  session: BattleSession;
  details: SimulationDetails;
  enemySetup: EnemySetupState;
  figures: EnemyFigure[];
  /** The same steps against enemies nobody attacked before; null for a run made for those, or for one after a first run. */
  fresh: MaxRun | null;
  /** What the enemies have left at the end. */
  health: EnemyHealth[];
  /** Whether the stage falls by the end of it, with the attacks before it. */
  outcome: StageOutcome;
  /** The attack before this one in a chain, which it goes on from. */
  before: MaxRun | null;
  /** The steps as they are in the rotation; `steps` says how each went. */
  played: RotationStep[];
  gear: string;
  gearChoice: GearChoice;
  /** Gear saved with the rotation. */
  ownGear: RotationGear | null;
  /** What it would be without gear of its own. */
  defaultGear: GearChoice;
  /** The type gear is chosen for. */
  attackTypeId: number | null;
  /** Pairs the rotation has no grid at 5/5 for: they have the gym's default build, and change with it. */
  gymBuilds: string[];
  /** Rows of the timeline set by hand. */
  rows: number[] | null;
  /** What keeps the figure from being the pairs' best: a missing grid. */
  notes: string[];
  found: boolean;
}

const isDown = (e: EnemyHealth | undefined) => Boolean(e && (e.down || e.gone >= 0.5));

type OwnBuild = RotationRecipe["builds"][number];

const keepsOwn = (own: OwnBuild | undefined, gym: unknown) => Boolean(own && own.gridCellIds.length > 0 && (own.at !== undefined || own.moveLevel === 5 || !gym));

/**
 * A pair at full investment. The rotation's own grid is kept when it was made for 5/5, since its order can depend on it; otherwise
 * the gym's default build is used, and the rotation's smaller grid only when the gym has none. A rotation that names no grid only sets
 * the lucky skill. One that says its level (`at`) is played at it, always with its own grid.
 */
export async function maxSlot(kit: BattleKit, pairId: string, label: string, access: Pick<BuildAccess, "builds">, own?: OwnBuild): Promise<DamageCheckSlot> {
  const engineId = kit.crosswalk([pairId]).byGvgId.get(pairId);
  if (!engineId) throw new Error(`No battle data for ${label}.`);
  const pair = await kit.loadPair(engineId);
  const gym = defaultBuildFor(access.builds, null, pairId);
  const base = own && keepsOwn(own, gym) ? { ...(gym ?? newBuild(pairId, null, "This rotation's build")), gridCellIds: [...own.gridCellIds], gridLink: "", luckySkillId: own.luckySkillId ?? gym?.luckySkillId ?? null }
    : own?.luckySkillId && !own.gridCellIds.length ? { ...(gym ?? newBuild(pairId, null, "This rotation's build")), luckySkillId: own.luckySkillId } : gym;
  return {
    pairId, label, owner: own?.at ? "this variant" : "the full-investment", roster: atLevel(null, pairId, Math.min(own?.at ?? 10, "superawakening" in pair && pair.superawakening ? 10 : 5)) as ImportedPair,
    build: base && { ...base, moveLevel: null, isEx: null, exRoleUnlocked: null, superawakening: null, level: 200, potential: 20 },
  };
}

const battleOf = (ctx: Pick<MaxContext, "battles" | "slot">, circuit: number) => ctx.battles.find((b) => b.circuit === circuit && b.slot === ctx.slot) ?? null;
function battleInput(ctx: MaxContext, circuit: number, tickets: TicketCount, opponentCount: 1 | 2 | 3 = 3): Omit<SimulationBattle, "setup"> {
  const battle = battleOf(ctx, circuit);
  const center = battle?.units.find((u) => u.position === "center");
  if (!battle || !center) throw new Error(`C${circuit} has no enemy stats for this leader yet.`);
  return { center, side: battle.units.find((u) => u.position === "sides") ?? null, battle, opponentCount, tickets, ticketTable: ctx.ticketTable };
}

const loaded = new Map<string, Promise<RotationRecipe>>();
/** A saved rotation's steps. Those saved before steps were stored apart are read from their whole battle, once per page. */
export function savedRecipe(sim: SavedSimulation, ctx: MaxContext): Promise<RotationRecipe> {
  if (sim.recipe) return Promise.resolve(sim.recipe);
  if (!loaded.has(sim.id)) {
    const load = (async () => {
      const full = await (await import("./simulations-data")).fetchSimulation(sim.id, sim.challengeId);
      if (!full) throw new Error("This rotation was deleted.");
      const [kit, session] = await Promise.all([loadBattleKit(), sessionFromReference(full.reference)]);
      const setup = readRotationStart(full.reference)?.enemySetup
        ?? rotationBattle(kit, rotationOf(session, (id) => id), { ...battleInput(ctx, sim.circuit, sim.tickets), opponentCount: session.context.opponentCount }, null).battle.setup;
      return recipeOf(session, setup);
    })();
    loaded.set(sim.id, load);
    load.catch(() => loaded.delete(sim.id));
  }
  return loaded.get(sim.id)!;
}

/** The battle before the first step, for a team at full investment. */
export async function startAtMax(kit: BattleKit, slots: DamageCheckSlot[], team: TeamTemplate | null, setup: EnemySetupState, tickets: TicketCount, ctx: MaxContext, opponentCount?: 1 | 2 | 3, after: BattleSession | null = null, own: RotationGear | null = null) {
  const attackTypeId = gearTypeId(ctx.leaderType);
  const defaultGear: GearChoice = ctx.noGear ? { kind: "manual", via: "none" } : teamGearChoice({
    team: team ?? { id: "", slots: slots.map(({ pairId }) => ({ pairId })) }, sets: ctx.access.gearSets ?? [], choices: ctx.access.teamGear ?? [], memberSlug: null,
    manualNumbers: slots.some((s) => s.build && hasGear(s.build.gear)), leaderTypeId: attackTypeId, pairTypeId: (id) => gearTypeId(ctx.catalog.byId.get(id)?.type),
  });
  const choice: GearChoice = own ? { kind: "set", via: "rotation", set: { id: "", memberSlug: "", name: own.name, isDefault: false, notes: "", slots: own.slots } } : defaultGear;
  const prepared = await prepareTeam(slots, { choice, attackTypeId }, kit);
  return { ...startPreparedSimulation(prepared, { ...battleInput(ctx, ctx.circuit, tickets, opponentCount), setup, after }), gear: gearChoiceText(choice), gearChoice: choice, defaultGear, attackTypeId };
}

/** Plays the steps from a start and says what every enemy took. */
export function playFrom(kit: BattleKit, start: BattleSession, steps: readonly RotationStep[]) {
  const replay = replayRotation(kit.engine, start, steps, { delaySync: true });
  const dealt = damageDealt(replay.session);
  const run = summarizeRun(replay, steps, dealt);
  const full: Record<string, number> = {};
  for (const turn of replay.session.history) for (const [id, damage] of Object.entries(turnDamage(turn))) full[id] = (full[id] ?? 0) + damage;
  const health = healthAtEnd(replay.session);
  const figures = run.enemies.map((e): EnemyFigure => ({ label: e.label, mean: e.mean, maxHp: e.maxHp,
    // One that is counted as down, or is in most cases, gets no more damage, although its average may be just short of its HP.
    full: Math.max(full[e.id] ?? 0, isDown(health.find((h) => h.id === e.id)) ? e.maxHp ?? 0 : 0), min: dealt.perEnemy[e.id]?.min ?? 0, p25: dealt.perEnemy[e.id]?.p25 ?? 0 }));
  return { replay, run, figures, health };
}

export async function playAtMax(source: RotationRunSource, ctx: MaxContext, loadedKit?: BattleKit): Promise<MaxRun> {
  const kit = loadedKit ?? await loadBattleKit();
  const first = await savedRecipe(source.saved, ctx);
  const before = source.before ? await playAtMax(source.before, ctx, kit) : null;
  const recipe: Pick<RotationRecipe, "enemySetup" | "steps" | "builds" | "gear" | "rows"> | undefined = source.before ? first.next?.[source.attack - 1] : first;
  if (!recipe) throw new Error("This attack was saved without its moves.");
  const setup = ctx.cheer ? { ...recipe.enemySetup, cheer: true } : recipe.enemySetup;
  const slots = await Promise.all(source.pairIds.map((id) => maxSlot(kit, id, ctx.catalog.byId.get(id)?.label ?? id, ctx.access, recipe.builds.find((b) => b.pairId === id))));
  const { steps } = recipe;
  const start = (enemies: EnemySetupState) => startAtMax(kit, slots, source.team, enemies, source.tickets, { ...ctx, leaderType: source.shared?.attackType ?? ctx.leaderType }, ctx.opponentCount, before?.session ?? ctx.after, recipe.gear);
  const gymBuilds = source.pairIds.filter((id) => { const gym = defaultBuildFor(ctx.access.builds, null, id); return gym && !keepsOwn(recipe.builds.find((b) => b.pairId === id), gym); });
  const play = async (enemies: EnemySetupState, fresh: MaxRun | null): Promise<MaxRun> => {
    const { session, setup: _, gear, gearChoice, defaultGear, attackTypeId, ...details } = await start(enemies);
    const { replay, run, figures, health } = playFrom(kit, session, steps), all = [{ session: replay.session, plan: steps, tickets: source.tickets, enemySetup: enemies }];
    for (let b = before, s = source.before; b && s; b = b.before, s = s.before) all.unshift({ session: b.session, plan: b.played, tickets: s.tickets, enemySetup: b.enemySetup });
    return {
      ...run, kit, health, before, outcome: outcomeOf(kit, all, battleInput(ctx, ctx.circuit, source.tickets)).outcome, session: replay.session, details, enemySetup: enemies, played: steps, gear, gearChoice, ownGear: recipe.gear ?? null, defaultGear, attackTypeId, gymBuilds, found: first.found, rows: recipe.rows ?? null, figures, fresh,
      notes: [...slots.filter((s) => !s.build?.gridCellIds.length).map((s) => `${s.label} has no gym build with a sync grid, so it counts without one.`), ...details.gridProblems],
    };
  };
  return play(setup, !source.before && isPrepared(setup) && source.shared?.run !== "next" ? await play({ ...(setup.cheer ? { cheer: true } : {}), ...(setup.parameter ? { parameter: setup.parameter } : {}), ...(setup.weatherOff ? { weatherOff: true } : {}) }, null) : null);
}
