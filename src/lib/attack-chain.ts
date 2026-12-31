// Attacks in a row on the same enemies, to see whether they clear a stage: "Next attack" in the rotation window, and saved chains in
// the Rotations tab. Each attack is a battle of its own with its own team, tickets and moves. It starts from the HP, stat changes, rebuffs,
// conditions and Move Breaks the one before left (SimulationBattle.after), so changing one plays the later ones again.
import type { BattleSession } from "@battleplanner/engine";
import { leaveOn, type ChainEnds } from "./chain-ends";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { startPreparedSimulation, type BattleKit, type GearedBuild, type SimulationBattle, type SimulationDetails } from "./battle-engine";
import type { EnemySetupState } from "./battle-engine-bridge";
import { formatDamage } from "./damage-log";
import { faintPick, healthAtEnd, healthOf, isFaintPick, isGamble, startHealth, type Carried, type EnemyHealth } from "./enemy-health";
import { luckOdds, luckText, recipeOf, replayRotation, rewindSession, type NextAttack, type RotationGear, type RotationRecipe, type RotationStep } from "./rotation-replay";
import type { TicketCount } from "./team-planning";

export interface ChainAttack {
  /** As played on what the attack before left. */
  session: BattleSession;
  /** The moves it is meant to have; the session lacks those that don't work any more after a change further up. */
  plan: RotationStep[];
  tickets: TicketCount;
  teamId: string | null;
  /** For a later attack only what counts throughout, such as a cheer. */
  enemySetup: EnemySetupState | null;
  details: SimulationDetails | null;
  /** Rows of the timeline set by hand. */
  rows: number[] | null;
  /** Gear saved with the rotation; without it the team's default. */
  gear?: RotationGear | null;
  /** Pairs that have the gym's default build and change with it, by id, with what the rotation itself says of them. */
  followsGym?: Record<string, RotationRecipe["builds"][number]>;
  /** Of a variant: the level each pair is played at, by id (`at` of a rotation's builds). */
  levels?: Record<string, number>;
  /** For the first attack: the enemies as something before it left them (play-chain.ts); left out: as the battle starts. */
  after?: BattleSession | null;
  /** What was only described between the attack before and this one. The first attack's is in `after`. */
  ends?: ChainEnds | null;
}
export type ChainField = Pick<SimulationBattle, "center" | "side" | "battle" | "ticketTable">;
/** The stage as the engine takes it; null without enemy stats. */
export function fieldIn(exported: ChallengeExport, slot: number, circuit: number): ChainField | null {
  const battle = exported.battles.find((b) => b.circuit === circuit && b.slot === slot), center = battle?.units.find((u) => u.position === "center");
  return battle && center ? { center, side: battle.units.find((u) => u.position === "sides") ?? null, battle, ticketTable: exported.tickets } : null;
}

/** The start of an attack with these builds on the enemies as `after` left them. */
export function startAfter(kit: BattleKit, builds: BattleSession["builds"], labels: string[], field: ChainField, attack: { tickets: TicketCount; setup: EnemySetupState }, after: BattleSession): { session: BattleSession; details: SimulationDetails } {
  const { session, setup: _setup, ...details } = startPreparedSimulation({ kit, builds: builds as unknown as GearedBuild[], labels, assumptions: [], gridProblems: [] },
    { ...field, ...attack, opponentCount: after.context.opponentCount, after });
  return { session, details };
}

/** Every attack after `from` played again on what the ones before it leave now. `lost` = moves that don't work any more, in all of them. */
export function relink(kit: BattleKit, attacks: readonly ChainAttack[], from: number, field: ChainField): { attacks: ChainAttack[]; lost: number } {
  const out = attacks.slice(0, from + 1);
  let lost = 0;
  for (const attack of attacks.slice(from + 1)) {
    const labels = attack.session.builds.map((b) => b.pair.displayName);
    const { session } = startAfter(kit, attack.session.builds, labels, field, { tickets: attack.tickets, setup: attack.enemySetup ?? {} }, leaveOn(out.at(-1)!.session, attack.ends));
    const replay = replayRotation(kit.engine, session, attack.plan, { delaySync: true });
    lost += replay.steps.filter((s) => s.status === "skipped" && !s.over).length;
    out.push({ ...attack, session: replay.session });
  }
  return { attacks: out, lost };
}

/** A variant's builds say the level they are for. */
export const withLevels = (builds: RotationRecipe["builds"], levels: ChainAttack["levels"]): RotationRecipe["builds"] => (levels ? builds.map((b) => (levels[b.pairId] === undefined ? b : { ...b, at: levels[b.pairId]! })) : builds);

export const nextAttackOf = ({ session, tickets, teamId, enemySetup, rows, gear, levels }: ChainAttack): NextAttack => {
  const { steps, builds } = recipeOf(session, {});
  return { steps, builds: withLevels(builds, levels), tickets, teamId, enemySetup: enemySetup ?? {}, ...(rows ? { rows } : {}), ...(gear ? { gear } : {}) };
};

/** Average damage an attack takes off the enemies, none counted past their HP. */
export function damageOfAttack(session: BattleSession & Carried): number {
  const before = startHealth(session);
  return healthAtEnd(session).reduce((sum, e, i) => sum + (e.left && before[i]!.left ? before[i]!.left!.mean - e.left.mean : e.dealt - before[i]!.dealt), 0);
}

/** The lucky effects of moves and passives an attack counts on, in words. Which enemy falls when is in the chance of the stage instead. */
export const luckOfAttack = (session: BattleSession & Carried): string[] =>
  session.history.flatMap((turn) => turn.outcomes.filter((o) => /Proc \(|^Passive /.test(o)).map((o) => luckText(o.replace(/^(?!Passive )(.+?: )(Proc \(.+?%\): )/, "$2$1"))));

/** The steps with every enemy that may be down counted as still up, until it surely is down. */
export const countedUp = (plan: readonly RotationStep[], enemies: readonly { id: string }[]): RotationStep[] => plan.map((step) =>
  step.kind === "action" ? { ...step, selected: [...step.selected.filter((id) => !isFaintPick(id)), ...enemies.map((e) => faintPick(e.id, false))] } : step);
/** How likely it is that all those the rolls decide about fell where the battle goes on as if they had. */
export const fallsCounted = (session: BattleSession & Carried) => healthOf(session).flatMap((t) => t.calls).reduce((p, c) => p * (isGamble(c) && c.down ? c.chance : 1), 1);

/** Closer to certain than this, there is no chance worth naming. */
const SURE = 0.99;
export interface StageOutcome {
  kind: "falls" | "maybe" | "stands" | "unknown";
  /** How likely every enemy is down, if every lucky effect happens. */
  chance: number;
  /** How likely all of that happens; null when an effect doesn't say its chance. */
  odds: number | null;
  luck: number;
}
/** Whether the stage falls: the center and both sides, each on its own rolls. `luck` = the lucky effects of every attack, `counted` = fallsCounted of all of them. */
export function stageOutcome(health: readonly EnemyHealth[], luck: readonly string[], counted = 1): StageOutcome {
  const chance = health.reduce((p, e) => p * (e.down ? 1 : e.gone), counted);
  const kind = chance >= SURE ? "falls" : chance > 0 ? "maybe" : health.some((e) => !e.down && !e.maxHp) ? "unknown" : "stands";
  return { kind, chance, odds: luck.length ? luckOdds([{ luck }]) : 1, luck: luck.length };
}

/**
 * Whether the attacks clear the stage. A battle that goes on as if an enemy fell says nothing about when it didn't, although later moves
 * may well finish it. So then the attacks are also played with everyone counted as up until they surely fell, and the better of the two
 * counts, as in "Gear needed" (stageWith in chain-gear.ts) and the clear table. `field` = null: they can't be played again. `ends` = described after the last one.
 */
export function outcomeOf(kit: BattleKit, attacks: readonly OutcomeAttack[], field: ChainField | null, ends: ChainEnds | null = null): { outcome: StageOutcome; luck: string[] } {
  const read = (list: readonly OutcomeAttack[]) => {
    const luck = list.flatMap((a) => luckOfAttack(a.session)), counted = list.reduce((p, a) => p * fallsCounted(a.session), 1);
    return { counted, luck, outcome: stageOutcome(list.length ? healthAtEnd(leaveOn(list.at(-1)!.session, ends)) : [], luck, counted) };
  };
  const { counted, ...usual } = read(attacks);
  if (counted === 1 || !field || attacks.some((a) => a.plan.some((s) => s.kind === "unsupported"))) return usual;
  const [first, ...later] = attacks.map((a) => ({ ...a, plan: countedUp(a.plan, a.session.enemies) }) as ChainAttack);
  const session = replayRotation(kit.engine, rewindSession(first!.session), first!.plan, { delaySync: true }).session;
  const { counted: _, ...up } = read(relink(kit, [{ ...first!, session }, ...later], 0, field).attacks);
  // The longer way can count on a lucky effect that the other doesn't get to.
  const worth = ({ outcome: { chance, odds } }: typeof usual) => chance * (odds ?? 1);
  return worth(up) > worth(usual) ? up : usual;
}
export type OutcomeAttack = Pick<ChainAttack, "session" | "plan" | "tickets" | "enemySetup" | "ends">;

export const percent = (p: number) => (p < 0.01 ? "under 1%" : `${Math.min(99, Math.round(p * 100))}%`);
/** In a sentence without a period; `attacks` = how many attacks it took. */
export function outcomeText({ kind, chance }: StageOutcome, attacks: number): string {
  const after = attacks > 1 ? `after ${attacks} attacks` : "in one attack";
  return kind === "falls" ? `The stage falls ${after}` : kind === "maybe" ? `The stage falls ${after} in ${percent(chance)} of cases`
    : kind === "unknown" ? "Enemy HP isn't known yet, so nobody can say whether the stage falls" : `The stage still stands ${after}`;
}
export const luckNote = ({ kind, luck, odds }: StageOutcome): string => (!luck || kind === "stands" || kind === "unknown" ? ""
  : `Counts on ${luck} lucky effect${luck === 1 ? "" : "s"}${odds === null ? "" : `, ${percent(odds)} likely${luck === 1 ? "" : " together"}`}`);

/** What is left of whoever still stands, without a period. */
export const leftText = (health: readonly EnemyHealth[]) => `Left on average: ${health.filter((e) => !e.down && e.left).map((e) => `${e.label} ${formatDamage(e.left!.mean)}`).join(", ")}`;

/** "1-2" for a 1-ticket attack followed by a 2-ticket one. */
export const ticketPattern = (tickets: readonly number[]) => tickets.join("-");
/** The chain's name after its attacks changed: the pattern at its end follows. */
export const chainName = (name: string, tickets: readonly number[]) => {
  const own = name.replace(/ · \d(?:-\d)+$/, "");
  const end = tickets.length > 1 ? ` · ${ticketPattern(tickets)}` : "";
  return own.slice(0, 80 - end.length) + end;
};
