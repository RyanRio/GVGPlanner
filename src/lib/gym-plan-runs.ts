// Gets the planner (gym-plan.ts) what it needs from the battle plan, runs it with a few workers, and puts the outcome into the plan.
import { stepsForCell } from "../../shared/opening-lineup.mjs";
import { attackLimit, EVENT_DAYS, EVENT_TICKETS } from "../../shared/ticket-rules.mjs";
import { askQueue, type Job } from "./ask-queue";
import { fieldIn, type ChainField } from "./attack-chain";
import { withRotation } from "./attempt-play";
import { getCell, newAttempt, pendingBattleAttempts, planTicketRules, replaceCell, cellReports, type BattleAttempt, type BattlePlan, type BattleReport } from "./battle-plan";
import { battleKey, clearPlayer, MOST_TICKETS, type ClearPlayer, type ClearPool, type ClearSettings } from "./clear-table";
import { clearPool } from "./clear-table-runs";
import { planDays } from "./gym-plan-days";
import { gymPlan, type GymPlan, type Left, type Oracle, type PlanAttack, type PlanBattle, type PlannedBattle, type PlanPick, type PlanPlayer } from "./gym-plan";
import { lineupOf, planWays, type PlanAnswer, type PlanQuestion } from "./gym-plan-engine";
import type { GymPlanAsk, GymPlanReply } from "./gym-plan-worker";
import { reportedRuns } from "./chain-reality";
import { orderedCellReports } from "./damage-log";
import { same, withReported } from "./plan-merge";
import { readyChain, type ChainSources } from "./play-chain";
import type { ReportedDamage } from "./reported-rotations";

const MOST_WORKERS = 6;
type Answer = Extract<GymPlanReply, { answer: unknown }>["answer"];
export interface GymPlanChoice {
  settings: ClearSettings;
  /** Last circuit to fill. */
  through: number;
  /** Also fill battles that have attempts nobody made yet, unless they were changed by hand. */
  replace: boolean;
}
export interface GymPlanSetup {
  /** By leader. */ sources: ReadonlyMap<number, ChainSources>;
  plan: BattlePlan;
  reports: BattleReport[];
  /** By leader: what members did with teams whose moves nobody saved. */ reported: ReadonlyMap<number, readonly ReportedDamage[]>;
  /** Days each member can play; not listed = every day. */ availableDays?: ReadonlyMap<string, number[]>;
  fromDay: number;
}
export type PlanWorker = (question: PlanQuestion) => Promise<Answer>;
/** How far it is. `done` of `of` battles, starting over when it tries to get further; null while there are no figures yet. */
export interface GymPlanProgress { text: string; round: number; done: number; of: number; /** The battles planned so far, usable when it is stopped here. */ soFar: GymPlanResult | null }

/** Battles to fill in circuit order, those of them that members already attacked, and the tickets and attacks everyone has for them. */
export function toFill({ sources, plan, reports, availableDays, fromDay }: Omit<GymPlanSetup, "reported">, { through, replace }: Pick<GymPlanChoice, "through" | "replace">) {
  const battles: PlanBattle[] = [], emptied = new Set<string>(), started = new Set<string>();
  const attacked = new Set(reports.filter((r) => r.status !== "void").map((r) => r.attemptId));
  for (let circuit = 1; circuit <= Math.min(through, plan.circuitCount); circuit++) for (const [slot, { exported }] of [...sources].sort((a, b) => a[0] - b[0])) {
    const here = cellReports(reports, slot, circuit), waiting = getCell(plan, slot, circuit), open = waiting.attempts.filter((a) => !attacked.has(a.id));
    // One that was started goes on from its reports, unless somebody is attacking it right now.
    if (here.some((r) => r.status === "in_progress" || (r.status === "completed" && (r.cleared || (r.hp.center === 0 && r.hp.left === 0 && r.hp.right === 0)))) || stepsForCell(plan.strategy?.opening ?? [], slot, circuit).length || !fieldIn(exported, slot, circuit)?.center.hp) continue;
    if (open.length && (!replace || waiting.overridden)) continue;
    battles.push({ slot, circuit });
    if (here.some((r) => r.status === "completed")) started.add(`${slot}:${circuit}`);
    emptied.add(`${slot}:${circuit}`);
  }
  const rules = planTicketRules(plan), used = new Map<string, { tickets: number; attacks: number }>();
  const add = (id: string, tickets: number, attacks: number) => { const u = used.get(id) ?? { tickets: 0, attacks: 0 }; used.set(id, { tickets: u.tickets + tickets, attacks: u.attacks + attacks }); };
  for (const r of reports) if (r.status === "completed" || r.status === "in_progress") add(r.memberId, r.tickets, r.day >= fromDay ? 1 : 0);
  for (const { cell, attempt } of pendingBattleAttempts(plan, reports)) if (!emptied.has(`${cell.leaderSlot}:${cell.circuit}`)) add(attempt.memberId, attempt.tickets, 1);
  const left = (id: string): Pick<PlanPlayer, "tickets" | "attacks"> => {
    const days = availableDays?.get(id)?.filter((d) => d >= fromDay).length ?? EVENT_DAYS - fromDay + 1, u = used.get(id) ?? { tickets: 0, attacks: 0 }, limit = attackLimit(rules, id);
    return { tickets: Math.max(0, EVENT_TICKETS - u.tickets), attacks: Math.max(0, (limit === null ? (days ? EVENT_TICKETS : 0) : days * limit) - u.attacks) };
  };
  return { battles, left, started };
}

export interface GymPlanResult { plan: GymPlan; battles: PlanBattle[]; /** "slot:circuit" of those that go on from reports. */ started: ReadonlySet<string>; /** Attempts with a report: they stay. */ attacked: ReadonlySet<string>; pools: ReadonlyMap<number, ClearPool>; players: PlanPlayer[] }
/** `start` = gets the workers going, once it is known what they need. */
export async function makeGymPlan(setup: GymPlanSetup, choice: GymPlanChoice, start: (pools: [number, ClearPool][], players: ClearPlayer[]) => PlanWorker[], onProgress: (progress: GymPlanProgress) => void = () => {}, onPlan: (result: GymPlanResult) => void = () => {}): Promise<GymPlanResult> {
  const { battles, left, started } = toFill(setup, choice), slots = [...new Set(battles.map((b) => b.slot))].sort((a, b) => a - b), { sources } = setup;
  const pools = new Map(await Promise.all(slots.map(async (slot) => [slot, await clearPool(sources.get(slot)!, slot, choice.settings, setup.reported.get(slot) ?? [])] as const)));
  const ids = new Set([...pools.values()].flatMap((p) => p.pairs.map(([id]) => id))), { members, access } = [...sources.values()][0]!;
  const roster = members.map((m) => clearPlayer(m, ids, access));
  const byId = new Map(roster.map((p) => [p.id, p])), queue = askQueue(start([...pools], roster), (q: PlanQuestion) => (q.kind === "start" ? null : q.slot));
  const ask = <Q extends PlanQuestion>(question: Q, how?: { key?: string; job?: Job }) => queue.ask(question, how) as Promise<PlanAnswer<Q>>;
  const fields = new Map(battles.map((b) => [`${b.slot}:${b.circuit}`, fieldIn(sources.get(b.slot)!.exported, b.slot, b.circuit)!])), fieldOf = (b: PlanBattle): ChainField => fields.get(`${b.slot}:${b.circuit}`)!;
  const lineups = new Map<string, string | null>(), lineup = (slot: number, attack: number, id: string) => {
    const key = `${slot}|${attack}|${id}`;
    if (!lineups.has(key)) lineups.set(key, lineupOf(pools.get(slot)!.attacks[attack]!, byId.get(id)!));
    return lineups.get(key)!;
  };

  // What members reported stays, with the stat drops their rotations leave as far as those are known; the rest is planned from there.
  const starts = new Map((await Promise.all([...started].map(async (key) => {
    const [slot, circuit] = key.split(":").map(Number) as [number, number], reported = reportedRuns(getCell(setup.plan, slot, circuit).attempts, orderedCellReports(setup.plan, setup.reports, slot, circuit));
    const kept = getCell(setup.plan, slot, circuit).attempts.filter((a) => reported.some((r) => r.attemptId === a.id));
    return [key, await ask({ kind: "start", ready: await readyChain(kept, sources.get(slot)!, { slot, circuit, players: true, reality: { known: {}, reported } }) })] as const;
  }))).filter(([, start]) => start)), startOf = (b: PlanBattle) => starts.get(`${b.slot}:${b.circuit}`) ?? null;

  const comparing = (done: number, of: number) => onProgress({ text: "Comparing players", round: 0, done, of, soFar: null });
  let compared = 0, compares = 0;
  comparing(0, 0);
  const attacks = new Map<number, PlanAttack[]>(), worth = new Map<string, number>();
  await Promise.all(slots.map(async (slot) => {
    const field = hardest(sources.get(slot)!.exported, slot, setup.plan.circuitCount) ?? fieldOf(battles.find((b) => b.slot === slot)!);
    attacks.set(slot, await Promise.all(pools.get(slot)!.attacks.map(async ({ tickets, reported }, attack): Promise<PlanAttack> => {
      const known = new Map<string, Promise<number>>();
      const found = await Promise.all(roster.map(async ({ id }) => {
        const key = lineup(slot, attack, id);
        if (key === null) return [];
        if (reported) return [{ id, power: 1 }];
        if (!known.has(key)) { compares++; known.set(key, ask({ kind: "power", slot, field, attack, player: id }).finally(() => comparing(++compared, compares))); }
        const power = await known.get(key)!;
        worth.set(id, Math.max(worth.get(id) ?? 0, power / tickets));
        return [{ id, power }];
      }));
      return { tickets, players: found.flat() };
    })));
  }));
  const players = roster.map(({ id }): PlanPlayer => ({ id, ...left(id), worth: worth.get(id) ?? 0 }));

  // The same enemies, rule and builds always give the same, also when the planner starts over.
  const keys = new Map(battles.map((b) => [b, battleKey(fieldOf(b).battle)])), keyOf = (b: PlanBattle) => [keys.get(b) ?? battleKey(fieldOf(b).battle), startOf(b) && b.circuit];
  const chance = (b: PlanBattle, picks: readonly PlanPick[], job?: Job) => ask({ kind: "chance", slot: b.slot, field: fieldOf(b), start: startOf(b), picks: [...picks] }, { job, key: JSON.stringify(["chance", b.slot, keyOf(b), picks.map((p) => [p.attack, lineup(b.slot, p.attack, p.player)])]) });
  interface Search { job: Job; over: boolean; ways: Promise<number[][]> }
  const searches = new Map<string, Search>();
  const waysOf = (b: PlanBattle, from: readonly PlanPick[], given: Left | undefined, wanted: boolean, rank = 0) => {
    // More than a battle takes is the same as plenty.
    const left = given && new Map([...new Set(from.map((p) => p.player))].map((id) => [id, { tickets: Math.min(MOST_TICKETS, given.get(id)!.tickets), attacks: Math.min(MOST_TICKETS, given.get(id)!.attacks) }]));
    const key = JSON.stringify(["ways", b.slot, keyOf(b), from.map((p) => [p.attack, lineup(b.slot, p.attack, p.player), left && p.player]), left && [...left]]);
    let is = searches.get(key);
    if (!is) {
      const job: Job = { wanted, rank, dropped: false }, ways = planWays((q) => ask(q, { job }), { slot: b.slot, circuit: b.circuit, field: fieldOf(b), start: startOf(b), battle: keys.get(b) ?? battleKey(fieldOf(b).battle), attacks: pools.get(b.slot)!.attacks, from: [...from], left, chance: (picks) => chance(b, picks, job) }), own: Search = { job, over: false, ways };
      searches.set(key, (is = own));
      ways.then(() => { own.over = true; }, () => {});
    }
    if (wanted) is.job.wanted = true; else is.job.rank = rank;
    return { key, ways: is.ways };
  };
  const oracle: Oracle = {
    ways: async (b, from, left) => (await waysOf(b, from, left, true).ways).map((way) => way.map((i) => from[i]!)),
    chance,
    expect: (list) => {
      const still = new Set(list.map(({ battle, from }, rank) => waysOf(battle, from, undefined, false, rank).key));
      // Guesses that came out wrong. What was wanted is kept, for when it starts over.
      for (const [key, { job, over }] of searches) if (!job.wanted && !over && !still.has(key)) { job.dropped = true; searches.delete(key); }
    },
  };
  const days = planDays({ plan: setup.plan, reports: setup.reports, availableDays: setup.availableDays, fromDay: setup.fromDay, slots: [...sources.keys()].sort((a, b) => a - b), filling: battles, tickets: (slot, attack) => pools.get(slot)!.attacks[attack]!.tickets, players: roster.map((p) => p.id) });
  // As many attacks as the best one of the leader's would take, by HP.
  const hp = ({ center, side }: ChainField) => (center.hp ?? 0) + 2 * (side?.hp ?? 0), ofLast = new Map(slots.map((slot) => [slot, hp(hardest(sources.get(slot)!.exported, slot, setup.plan.circuitCount)!) * Math.max(0.05, ...attacks.get(slot)!.flatMap((a) => a.players.map((p) => p.power)))]));
  const work = (b: PlanBattle) => Math.max(1, hp(fieldOf(b)) / ofLast.get(b.slot)!);
  const about = { battles, started, attacked: new Set(setup.reports.filter((r) => r.status !== "void").map((r) => r.attemptId)), pools, players };
  const plan = await gymPlan({ battles, attacks, players, days, work }, oracle, { onPlan: (plan) => onPlan({ ...about, plan }),
    onProgress: ({ round, battle, soFar }) => onProgress({ text: `C${battles[battle]!.circuit} of C${battles.at(-1)!.circuit}`, round, done: battle, of: battles.length, soFar: { ...about, plan: soFar } }) });
  return { ...about, plan };
}

/** Runs it in workers until `signal` stops it. `onPlan` = each plan that is better than the last, since the first one can already be used. */
export async function runGymPlan(setup: GymPlanSetup, choice: GymPlanChoice, signal: AbortSignal, onProgress: (progress: GymPlanProgress) => void, onPlan: (result: GymPlanResult) => void): Promise<GymPlanResult> {
  const workers: Worker[] = [];
  const stop = () => workers.forEach((w) => w.terminate());
  try {
    return await new Promise<GymPlanResult>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")));
      const start = (pools: [number, ClearPool][], players: ClearPlayer[]): PlanWorker[] => Array.from({ length: Math.min(MOST_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) }, (_, id) => {
        const worker = new Worker(new URL("./gym-plan-worker.ts", import.meta.url), { type: "module" });
        workers.push(worker);
        worker.postMessage({ pools, players } satisfies GymPlanAsk);
        worker.onerror = (e) => reject(new Error(e.message || "The damage engine could not be started."));
        return (question) => new Promise((done, failed) => {
          worker.onmessage = ({ data }: MessageEvent<GymPlanReply>) => ("error" in data ? failed(new Error(data.error)) : done(data.answer));
          worker.postMessage({ id, question } satisfies GymPlanAsk);
        });
      });
      makeGymPlan(setup, choice, start, onProgress, onPlan).then(resolve, reject);
    });
  } finally { stop(); }
}

/** The attempts of a planned battle, as they go into the plan. */
export function plannedAttempts({ slot, picks }: PlannedBattle, { pools, sources, settings }: { pools: GymPlanResult["pools"]; sources: GymPlanSetup["sources"]; settings: ClearSettings }): BattleAttempt[] {
  return picks.flatMap(({ attack, player }, n): BattleAttempt[] => {
    const of = pools.get(slot)!.attacks[attack]!, cheer = settings.cheers === "all" || (settings.cheers === "last" && n === picks.length - 1), fresh = { ...newAttempt(), memberId: player };
    if (of.reported) return [{ ...fresh, tickets: of.tickets, team: [...of.pairIds], play: { ends: { defenseRank: 0, specialDefenseRank: 0, rebuffRanks: 0, damage: of.reported.damage }, reported: true } }];
    const option = sources.get(slot)!.options.find((o) => o.key === of.key);
    if (!option) return [];
    const attempt = withRotation(fresh, option);
    return [{ ...attempt, play: { ...attempt.play, cheer } }];
  });
}
/** A plan by tickets for the battle plan as it is now. It takes minutes to work out and members go on reporting, so battles that changed since `of` are left out. */
export function stillFits(result: GymPlanResult, of: { plan: BattlePlan; reports: BattleReport[] }, now: { plan: BattlePlan; reports: BattleReport[] }): { result: GymPlanResult; changed: PlanBattle[] } {
  const at = ({ plan, reports }: typeof of, b: PlanBattle) => [getCell(plan, b.slot, b.circuit), cellReports(reports, b.slot, b.circuit)];
  const changed = of.plan === now.plan && of.reports === now.reports ? [] : result.plan.battles.filter((b) => b.circuit > now.plan.circuitCount || !same(at(of, b), at(now, b)));
  const battles = result.plan.battles.filter((b) => !changed.includes(b));
  return { changed, result: { ...result, plan: { ...result.plan, battles }, attacked: new Set(now.reports.filter((r) => r.status !== "void").map((r) => r.attemptId)) } };
}
/** A leader's last battle in the plan with known HP. Players are compared on it whatever is planned now: on the first circuits everybody does the same, all of it. */
export function hardest(exported: ChainSources["exported"], slot: number, circuitCount: number): ChainField | null {
  for (let circuit = circuitCount; circuit > 0; circuit--) { const field = fieldIn(exported, slot, circuit); if (field?.center.hp) return field; }
  return null;
}
/** Puts the planned battles into the plan, after what was already played there; those it could fill but found nothing for stay as they are. */
export function withGymPlan(plan: BattlePlan, result: GymPlanResult, how: Pick<GymPlanSetup, "sources"> & { settings: ClearSettings }): BattlePlan {
  return result.plan.battles.reduce((next, b) => replaceCell(next, { ...getCell(next, b.slot, b.circuit), overridden: false, attempts: withReported(plannedAttempts(b, { ...how, pools: result.pools }), getCell(next, b.slot, b.circuit).attempts, result.attacked) }), plan);
}
