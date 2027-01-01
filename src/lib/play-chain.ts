// Attempts of the battle plan in a row on the same enemies, to see whether they clear a stage: each one is its rotation (attempt-play.ts),
// or only what somebody said it leaves. It starts from the HP, stat changes, rebuffs, conditions and Move Breaks the one before left, on that circuit's
// HP and rules. What members reported counts instead of what was expected (chain-reality.ts), and an attempt with only a team and tickets
// counts with what that team did before. `readyChain` gathers what is needed, small enough to hand to a worker (play-chain-worker.ts); `playChain` plays it.
import type { BattleSession } from "@battleplanner/engine";
import type { ChallengeExport, TicketRow } from "../../shared/challenge-export.mjs";
import type { CatalogPair, GymChallenge, ImportedMember, PairCatalog } from "../types";
import { damageOfAttack, fieldIn, luckOfAttack, outcomeOf, stageOutcome, type ChainAttack, type ChainField, type StageOutcome } from "./attack-chain";
import { playKind, readPlay, type RotationOption } from "./attempt-play";
import type { BattleKit } from "./battle-engine";
import type { EnemySetupState } from "./battle-engine-bridge";
import type { BattleAttempt } from "./battle-plan";
import { endsOf, leaveOn, mergeEnds, untouched, withHp, type ChainEnds } from "./chain-ends";
import type { ChainReality } from "./chain-reality";
import { canPlay, playedBy } from "./chain-player";
import { allDown, healthAtEnd, startHealth, type EnemyHealth } from "./enemy-health";
import { savedRecipe, type MaxContext } from "./max-rotation";
import type { BuildAccess } from "./member-builds-data";
import { teamHasPairs, type RotationRunSource } from "./rotation-list";
import type { NextAttack, SharedRotation } from "./rotation-replay";
import { openAttacks, withoutSetup } from "./rotation-work";
import type { SavedSimulation } from "./simulations-data";
import type { TeamTemplate, TicketCount } from "./team-planning";

export interface ReadyAttack { kind: "attack"; id: string; recipe: NextAttack; shared: SharedRotation | null; team: TeamTemplate | null; member: ImportedMember | null; /** On the enemies when it starts, on top of what is known. */ before?: ChainEnds; /** Said next to its result, without a period. */ notes: string[] }
export type ReadyStep = ReadyAttack | { kind: "ends"; id: string; ends: ChainEnds; /** It is what the team did before. */ by?: string } | { kind: "open"; id: string; why: string }
  /** Played in game: the HP left is known, and what else it left is as planned. */
  | { kind: "reported"; id: string; hp: (number | null)[]; planned: ReadyAttack | { kind: "ends"; ends: ChainEnds } | null };
export interface ReadyChain {
  steps: ReadyStep[]; field: ChainField; slot: number; circuit: number; ticketTable: readonly TicketRow[]; leaderType: string;
  access: BuildAccess; pairs: [string, CatalogPair][];
  /** Leaves out the battles, for a board of many. */
  brief: boolean;
}
export interface ChainSources { exported: ChallengeExport; challenge: GymChallenge; options: readonly RotationOption[]; templates: readonly TeamTemplate[]; access: BuildAccess; catalog: PairCatalog; members: readonly ImportedMember[] }
export interface ChainHow {
  slot: number; circuit: number;
  /** Everyone who is planned plays with their own levels, builds and gear; otherwise all are at full investment. */
  players: boolean;
  /** With the rotations as they were when they were picked. */
  asPicked?: boolean; brief?: boolean;
  reality?: ChainReality;
}

/** An attempt's moves and builds; a text when there are none. */
export async function attackOf(attempt: BattleAttempt, { options, exported, challenge, access, catalog, templates }: ChainSources, { slot, circuit, asPicked }: ChainHow): Promise<Omit<ReadyAttack, "kind" | "id" | "member"> | string> {
  const play = readPlay(attempt.play), option = options.find((o) => o.key === play?.rotation), notes: string[] = [];
  let recipe = play?.own ?? null;
  if (!recipe) {
    if (!option) return "Its rotation was deleted";
    const { run } = option, sim: SavedSimulation = (asPicked && run.versions.find((v) => v.id === play!.version)) || run.saved;
    const context: MaxContext = { battles: exported.battles, slot, circuit, ticketTable: exported.tickets, leaderType: challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "", access, catalog, cheer: false };
    const whole = await savedRecipe(sim, context), own = run.attack ? whole.next?.[run.attack - 1] : whole;
    if (!own) return "Its rotation was saved without the moves of this attack";
    const pairIds = run.attack ? own.builds.map((b) => b.pairId) : sim.pairIds, none = (pairId: string) => ({ pairId, moveLevel: 5, gridCellIds: [], luckySkillId: null });
    recipe = { steps: own.steps, builds: pairIds.map((id) => own.builds.find((b) => b.pairId === id) ?? none(id)), enemySetup: own.enemySetup, tickets: run.tickets, teamId: run.team?.id ?? null, ...(own.rows ? { rows: own.rows } : {}), ...(own.gear ? { gear: own.gear } : {}) };
  }
  if (!recipe.steps.length) return "It has no moves yet";
  if (recipe.tickets !== attempt.tickets) notes.push(`Its moves are made for ${recipe.tickets} ${recipe.tickets === 1 ? "ticket" : "tickets"}, so check that they fit`);
  const cheer = play?.cheer ?? Boolean(recipe.enemySetup.cheer), { cheer: _, ...lasting } = withoutSetup(recipe.enemySetup);
  // What a setup run would leave isn't assumed: here the attempts before really leave it, or they don't.
  const enemySetup: EnemySetupState = { ...lasting, ...(cheer ? { cheer } : {}) }, pairIds = recipe.builds.map((b) => b.pairId);
  return { recipe: { ...recipe, enemySetup, tickets: attempt.tickets as TicketCount }, shared: play?.own && !option ? null : option?.run.shared ?? null, notes,
    team: templates.find((t) => t.id === recipe.teamId) ?? templates.find((t) => !t.guestId && teamHasPairs(t, pairIds)) ?? null };
}

export async function readyChain(attempts: readonly BattleAttempt[], sources: ChainSources, how: ChainHow): Promise<ReadyChain> {
  const { exported, challenge, access, catalog, members } = sources, { slot, circuit, players, brief = false, reality } = how, field = fieldIn(exported, slot, circuit);
  if (!field) throw new Error(`C${circuit} has no enemy stats for this leader yet.`);
  const stepOf = async (attempt: BattleAttempt): Promise<Exclude<ReadyStep, { kind: "reported" }>> => {
    const { id } = attempt, play = readPlay(attempt.play), kind = playKind(play);
    if (kind === "none") {
      const known = reality?.known[id];
      return known ? { kind: "ends", id, ends: { damage: { center: known.center, side: known.side } }, by: known.by } : { kind: "open", id, why: "It has no rotation and its team has no recorded damage" };
    }
    if (kind === "ends") return { kind: "ends", id, ends: play!.ends!, ...(play!.reported ? { by: "As reported" } : {}) };
    const attack = await attackOf(attempt, sources, how);
    if (typeof attack === "string") return { kind: "open", id, why: attack };
    const member = players ? members.find((m) => m.id === attempt.memberId) ?? null : null;
    return { kind: "attack", id, ...attack, member, ...(play!.before ? { before: play!.before } : {}) };
  };
  const steps: ReadyStep[] = [], reported = reality?.reported ?? [];
  // What was played comes first, whatever its place in the plan: the HP that was reported is what the rest starts from.
  for (const { attemptId: id, memberId, hp, asPlanned, skipped } of reported) {
    const attempt = attempts.find((a) => a.id === id);
    if (skipped) { steps.push({ kind: "open", id, why: "It was skipped" }); continue; }
    const step = attempt && asPlanned ? await stepOf({ ...attempt, memberId }) : null;
    steps.push({ kind: "reported", id, hp: [hp.center, hp.left, hp.right], planned: step?.kind === "attack" || (step?.kind === "ends" && !step.by) ? step : null });
  }
  for (const attempt of attempts) if (!reported.some((r) => r.attemptId === attempt.id)) steps.push(await stepOf(attempt));
  const attacks = steps.flatMap((s): ReadyAttack[] => (s.kind === "attack" ? [s] : s.kind === "reported" && s.planned?.kind === "attack" ? [s.planned] : [])), pairIds = new Set(attacks.flatMap((a) => a.recipe.builds.map((b) => b.pairId))), who = new Set(attacks.flatMap((a) => (a.member ? [a.member.id] : [])));
  const slim = (a: ReadyAttack): ReadyAttack => (a.member ? { ...a, member: { ...a.member, pairs: a.member.pairs.filter((p) => pairIds.has(p.pairId)) } } : a);
  const theirs = (slug: string | null) => slug === null || slug === "" || who.has(slug);
  return {
    steps: steps.map((s) => (s.kind === "attack" ? slim(s) : s.kind === "reported" && s.planned?.kind === "attack" ? { ...s, planned: slim(s.planned) } : s)), field, slot, circuit, brief,
    ticketTable: exported.tickets, leaderType: challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "",
    access: { ...access, builds: access.builds.filter((b) => pairIds.has(b.pairId) && theirs(b.memberSlug)), gearSets: access.gearSets?.filter((g) => theirs(g.memberSlug)), teamGear: access.teamGear?.filter((g) => theirs(g.memberSlug)), memberIds: new Map() },
    pairs: [...pairIds].flatMap((id) => { const pair = catalog.byId.get(id); return pair ? [[id, pair] as [string, CatalogPair]] : []; }),
  };
}

export interface PlayedStep {
  id: string;
  /** Average damage, none counted past the enemies' HP; null when nothing was played. */
  damage: number | null;
  /** After it. */
  health: EnemyHealth[];
  /** Moves that were played, and what they count on by chance; only for an attack. */
  actions?: number; luck?: string[];
  /** Moves the player's levels and builds don't allow. */
  skipped?: number;
  notes: string[];
  /** Nobody knows what it does, so it counts as nothing. */
  open: boolean;
  /** Every enemy was down before it. */
  over: boolean;
  /** It was played in game: the HP is what was reported. */
  reported?: boolean;
  /** Nobody knows which stat drops and rebuffs it left. */
  blind?: boolean;
  /** Its damage is what the team did before. */
  by?: string;
}
export interface PlayedAttempts {
  steps: PlayedStep[]; health: EnemyHealth[]; outcome: StageOutcome; luck: string[];
  /** The attacks that were played, for the gear they need; empty when brief. */
  attacks: ChainAttack[];
  /** Described after the last attack. */
  ends: ChainEnds | null;
  /** All that is on the enemies at the end; null while nothing is. */
  leaves: ChainEnds | null;
  /** The enemies each attempt meets, by its id; null: as the battle starts. Empty when brief. */
  before: Record<string, BattleSession | null>;
  /** After the last attempt that was reported; null without one, and when brief. */
  real: BattleSession | null;
}

const EMPTY: Pick<SavedSimulation, "id" | "challengeId" | "leaderSlot" | "memberId" | "name" | "perEnemy" | "totalMax" | "battlePlannerCommit" | "dataVersion" | "guestId" | "guestName" | "createdBy" | "createdAt"> =
  { id: "attempt", challengeId: null, leaderSlot: null, memberId: null, name: "", perEnemy: [], totalMax: 0, battlePlannerCommit: null, dataVersion: "", guestId: null, guestName: null, createdBy: "", createdAt: "" };
/** One attack as if it were a saved rotation, to be opened by openAttacks (rotation-work.ts). */
export function attackRun({ recipe: { tickets, teamId, ...recipe }, shared, team }: Pick<ReadyAttack, "recipe" | "shared" | "team">, circuit: number): RotationRunSource {
  const pairIds = recipe.builds.map((b) => b.pairId), saved: SavedSimulation = { ...EMPTY, circuit, teamId, pairIds, tickets, recipe: { ...recipe, found: false, line: null } };
  return { key: "attempt", label: "", pairIds, tickets, team, shared, guestName: null, guestId: null, saved, versions: [saved], attack: 0, before: null };
}

export async function playChain(kit: BattleKit, { steps, field, slot, circuit, ticketTable, leaderType, access, pairs, brief }: ReadyChain): Promise<PlayedAttempts> {
  const catalog: PairCatalog = { byId: new Map(pairs), totalPairs: pairs.length } as PairCatalog;
  const context: MaxContext = { battles: [{ ...field.battle, circuit, slot, units: [field.center, ...(field.side ? [field.side] : [])] } as MaxContext["battles"][number]], slot, circuit, ticketTable, leaderType, access, catalog, cheer: false, opponentCount: field.side ? 3 : 1 };
  let now: BattleSession | null = null, ends: ChainEnds | null = null;
  let real: BattleSession | null = null;
  const out: PlayedStep[] = [], attacks: ChainAttack[] = [], before: PlayedAttempts["before"] = {};
  const healthNow = () => { const s = now ?? untouched(field); return s.history.length ? healthAtEnd(s) : startHealth(s); };
  /** The attack on what is there now, with the planned player's own builds if there is one. */
  async function attackNow(step: ReadyAttack): Promise<{ attack: ChainAttack; notes: string[]; skipped: number }> {
    let skipped = 0;
    const { member } = step, name = (id: string) => catalog.byId.get(id)?.label ?? id, notes = [...step.notes];
    let [attack] = (await openAttacks([attackRun(step, circuit)], { ...context, after: now }, kit)).attacks as [ChainAttack];
    attack = { ...attack, after: now, ends: attacks.length ? ends : null };
    if (member && canPlay([attack], member)) {
      const own = await playedBy(member, [attack], { kit, field, leaderType: step.shared?.attackType ?? leaderType, teams: step.team ? [step.team] : [], access, catalog });
      attack = own.attacks[0]!;
      skipped = own.skipped;
      notes.push(...own.notes);
    } else {
      if (member) notes.push(`${member.displayName} doesn't have ${step.recipe.builds.filter((b) => !member.pairs.some((p) => p.pairId === b.pairId)).map((b) => name(b.pairId)).join(" and ")}, so this counts everyone at full investment`);
      const lost = allDown(attack.session) ? 0 : attack.plan.length - attack.session.history.length;
      if (lost > 0) notes.push(`${lost} ${lost === 1 ? "move isn't" : "moves aren't"} possible`);
      notes.push(...(attack.details?.gridProblems ?? []).map((p) => p.replace(/\.$/, "")));
    }
    return { attack, notes, skipped };
  }
  for (const [i, step] of steps.entries()) {
    const start = healthNow(), over = start.every((e) => e.down), done = (rest: Partial<PlayedStep>) => out.push({ id: step.id, damage: null, notes: [], open: false, over, ...rest, health: healthNow() });
    const lost = () => healthNow().reduce((sum, e, j) => sum + Math.max(0, (start[j]!.left?.mean ?? 0) - (e.left?.mean ?? 0)), 0);
    const had = step.kind === "attack" ? step.before : step.kind === "reported" && step.planned?.kind === "attack" ? step.planned.before : undefined;
    if (had) { now = leaveOn(now ?? untouched(field), had); ends = mergeEnds(ends, had); }
    if (!brief) before[step.id] = now;
    if (step.kind === "reported" && !over) {
      const { planned, hp } = step;
      now = withHp(planned?.kind === "attack" ? (await attackNow(planned)).attack.session : planned ? leaveOn(now ?? untouched(field), planned.ends) : now ?? untouched(field), hp);
      // It is done: the gear and luck that count are those of the attacks after it.
      attacks.length = 0; ends = null;
      if (!brief) real = now;
      const more = steps.slice(i + 1).some((s) => s.kind === "attack" && !s.before), unsure = hp.slice(0, field.side ? 3 : 1).some((v) => v === null);
      done({ reported: true, blind: !planned, damage: lost(), notes: [...(unsure ? [planned ? "Not every enemy's HP was reported, so the rest is as calculated" : "Not every enemy's HP was reported, so the rest counts as unchanged"] : []),
        ...(more && !planned ? ["Stat drops and rebuffs from the attempts before it still count. New ones it added aren't known"] : [])] });
      continue;
    }
    if (over) { done({}); continue; }
    if (step.kind === "open") { done({ open: true, notes: [step.why] }); continue; }
    if (step.kind === "ends") { now = leaveOn(now ?? untouched(field), step.ends); ends = mergeEnds(ends, step.ends); done(step.by ? { by: step.by, damage: lost() } : {}); continue; }
    if (step.kind === "reported") continue;
    const { attack, notes, skipped } = await attackNow(step);
    now = attack.session; ends = null;
    attacks.push(attack);
    done({ damage: damageOfAttack(now), notes, actions: now.history.length, luck: luckOfAttack(now), ...(skipped ? { skipped } : {}) });
  }
  const health = healthNow(), { outcome, luck } = attacks.length ? outcomeOf(kit, attacks, field, ends) : { outcome: stageOutcome(health, []), luck: [] };
  // The spreads are only needed to go on from here.
  const light = (list: EnemyHealth[]) => (brief ? list.map((e) => ({ ...e, spread: null })) : list);
  return { steps: out.map((s) => ({ ...s, health: light(s.health) })), health: light(health), outcome, luck, attacks: brief ? [] : attacks, ends, leaves: now && endsOf(now), before, real };
}
