// Attacks in a row on the same enemies, to see whether they clear a stage: "Next attack" in the rotation window, and saved chains in
// the Rotations tab. Each attack is a battle of its own with its own team, tickets and moves. It starts from the HP, stat changes, rebuffs,
// conditions and Move Breaks the one before left (SimulationBattle.after), so changing one plays the later ones again.
import type { BattleSession } from "@battleplanner/engine";
import { leaveOn, type ChainEnds } from "./chain-ends";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { startPreparedSimulation, type BattleKit, type GearedBuild, type SimulationBattle, type SimulationDetails } from "./battle-engine";
import type { EnemySetupState } from "./battle-engine-bridge";
import { formatDamage } from "./damage-log";
import { faintLuck, healthAtEnd, healthOf, isGamble, startHealth, type Carried, type EnemyHealth } from "./enemy-health";
import { luckOdds, luckText, recipeOf, replayRotation, type NextAttack, type RotationGear, type RotationRecipe, type RotationStep } from "./rotation-replay";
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

export const nextAttackOf = ({ session, tickets, teamId, enemySetup, rows, gear }: ChainAttack): NextAttack => {
  const { steps, builds } = recipeOf(session, {});
  return { steps, builds, tickets, teamId, enemySetup: enemySetup ?? {}, ...(rows ? { rows } : {}), ...(gear ? { gear } : {}) };
};

/** Average damage an attack takes off the enemies, none counted past their HP. */
export function damageOfAttack(session: BattleSession & Carried): number {
  const before = startHealth(session);
  return healthAtEnd(session).reduce((sum, e, i) => sum + (e.left && before[i]!.left ? before[i]!.left!.mean - e.left.mean : e.dealt - before[i]!.dealt), 0);
}

/** What an attack counts on by chance, in words: its lucky effects, and enemies said to faint or survive where the rolls decide. */
export const luckOfAttack = (session: BattleSession & Carried): string[] => [
  ...session.history.flatMap((turn) => turn.outcomes.filter((o) => /Proc \(|^Passive /.test(o)).map((o) => luckText(o.replace(/^(?!Passive )(.+?: )(Proc \(.+?%\): )/, "$2$1")))),
  ...healthOf(session).flatMap((t) => t.calls.filter(isGamble).map(faintLuck)),
];

/** Closer to certain than this, there is no chance worth naming. */
const SURE = 0.99;
export interface StageOutcome {
  kind: "falls" | "maybe" | "stands" | "unknown";
  /** How likely every enemy is down, given that what the attacks count on happens. */
  chance: number;
  /** How likely all of that happens; null when an effect doesn't say its chance. */
  odds: number | null;
  luck: number;
}
/** Whether the stage falls: the center and both sides, each on its own rolls. `luck` = what every attack counts on. */
export function stageOutcome(health: readonly EnemyHealth[], luck: readonly string[]): StageOutcome {
  const chance = health.reduce((p, e) => p * (e.down ? 1 : e.gone), 1);
  const kind = chance >= SURE ? "falls" : chance > 0 ? "maybe" : health.some((e) => !e.down && !e.maxHp) ? "unknown" : "stands";
  return { kind, chance, odds: luck.length ? luckOdds([{ luck }]) : 1, luck: luck.length };
}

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
