// npm run rehearsal:plan -- --challenge <challenge-export.json> --rotations <rows.json> [--through 15] [--players 20] [--workers 4] [--slots 1,2] [--per-day 4] [--absent] [--out plan.json] [--same-as plan.json]
// "Plan battles by tickets" for an invented gym, without a database or a browser (docs/REHEARSAL.md): how long it takes, what it spends the
// time on, which plan comes out and on which days. `--absent` = every third player is only there on three of the seven days. `--same-as` compares that plan with one saved earlier with `--out`.
import { fork } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { rotationOptions } from "../../src/lib/attempt-play";
import { emptyBattlePlan, planSchedule } from "../../src/lib/battle-plan";
import { planEngine, type PlanQuestion } from "../../src/lib/gym-plan-engine";
import { makeGymPlan, withGymPlan, type GymPlanResult, type GymPlanSetup, type PlanWorker } from "../../src/lib/gym-plan-runs";
import type { ChainSources } from "../../src/lib/play-chain";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { GymChallenge, PairCatalog } from "../../src/types";
import { testKit } from "../lib/engine-test-kit";
import { gearTypeName } from "../../shared/gear-sets.mjs";
import { SYNC_LEVELS } from "../lib/roster-import.mjs";
import { PLAYERS, slugOf } from "./people.mjs";

if (process.argv[2] === "worker") {
  let engine: Promise<ReturnType<typeof planEngine>> | null = null;
  process.on("message", async (data: any) => {
    if (data.pools) { engine = testKit().then((kit) => planEngine(kit, new Map(data.pools), data.players)); return; }
    const from = performance.now();
    try { process.send!({ answer: await (await engine!)(data.question), ms: performance.now() - from }); }
    catch (e) { process.send!({ error: e instanceof Error ? e.stack : String(e) }); }
  });
} else await main();

async function main() {
  const { values: o } = parseArgs({ options: { challenge: { type: "string" }, rotations: { type: "string" }, through: { type: "string", default: "15" }, players: { type: "string", default: "20" }, workers: { type: "string" }, slots: { type: "string" }, "per-day": { type: "string" }, absent: { type: "boolean" }, out: { type: "string" }, "same-as": { type: "string" } } });
  if (!o.challenge || !o.rotations) throw new Error("Needs --challenge (agent -- challenge-export) and --rotations (rows as in seed-gym.mjs).");
  const setup = inventedGym(JSON.parse(readFileSync(o.challenge, "utf8")), JSON.parse(readFileSync(o.rotations, "utf8")), Number(o.players), o.slots?.split(",").map(Number)), members = [...setup.sources.values()][0]!.members;
  setup.plan.strategy = { ...setup.plan.strategy, ticketRelease: "all", attacksPerDay: Number(o["per-day"] ?? 4) } as typeof setup.plan.strategy;
  if (o.absent) setup.availableDays = new Map(members.flatMap((m, i) => (i % 3 ? [] : [[m.id, [1 + (i % 3), 4, 6 + (i % 2)]] as const])));
  const kids: ReturnType<typeof fork>[] = [], asked = new Map<string, { n: number; s: number }>(), from = performance.now(), seconds = () => `${((performance.now() - from) / 1000).toFixed(0)} s`;
  const start = (pools: unknown, players: unknown): PlanWorker[] => Array.from({ length: Number(o.workers ?? availableParallelism()) }, () => {
    const kid = fork(fileURLToPath(import.meta.url), ["worker"], { serialization: "advanced" });
    kids.push(kid);
    kid.send({ pools, players } as never);
    return (question) => new Promise((done, failed) => {
      kid.once("message", ({ answer, error, ms }: any) => {
        const sum = asked.get(question.kind) ?? { n: 0, s: 0 };
        asked.set(question.kind, { n: sum.n + 1, s: sum.s + (ms ?? 0) / 1000 });
        if (error) failed(new Error(error)); else done(answer);
      });
      kid.send({ question } as never);
    });
  });
  const spent = () => [...asked].map(([kind, { n, s }]) => `${kind} ${n} in ${s.toFixed(0)} s`).join(", ");
  let last = "";
  try {
    const result = await makeGymPlan(setup, { settings: { gear: 30, cheers: "none", level: 5 }, through: Number(o.through), replace: false }, start, ({ text: now, round }) => { const text = round ? `Again, ${now}` : now; if (text !== last) { last = text; console.log(`${seconds().padStart(6)}  ${text}  (${spent()})`); } },
      ({ plan }) => console.log(`${seconds().padStart(6)}  a plan: ${plan.battles.length} battles, ${plan.stops === null ? "tickets last" : `${plan.gaps.some((g) => g.why === "days") ? "days" : "tickets"} run out at C${plan.stops}`}`));
    console.log(`Done after ${seconds()}. Engine time: ${spent()}.`);
    const lines = describe(result, setup);
    console.log(daysOf(result, setup));
    if (o.out) writeFileSync(o.out, JSON.stringify(lines, null, 1)); else console.log(lines.join("\n"));
    if (o["same-as"]) {
      const before = JSON.parse(readFileSync(o["same-as"], "utf8")) as string[], other = [...before.filter((l) => !lines.includes(l)).map((l) => `- ${l}`), ...lines.filter((l) => !before.includes(l)).map((l) => `+ ${l}`)];
      console.log(other.length ? `Another plan than before:\n${other.join("\n")}` : "The same plan as before.");
      if (other.length) process.exitCode = 1;
    }
  } finally { kids.forEach((k) => k.disconnect()); }
}

/** What each day would look like: the attacks made and the circuits they are for. */
function daysOf(result: GymPlanResult, { sources, plan, availableDays, fromDay }: GymPlanSetup): string {
  const next = withGymPlan(plan, result, { sources, settings: { gear: 30, cheers: "none", level: 5 } }), { days } = planSchedule(next, [], { leaderSlots: [...sources.keys()], fromDay, availableDays: availableDays && new Map(availableDays) });
  const all = next.cells.flatMap((c) => c.attempts.map((a) => ({ circuit: c.circuit, day: days.get(a.id)?.day ?? 0 })));
  return [1, 2, 3, 4, 5, 6, 7, 0].map((day) => { const on = all.filter((a) => a.day === day); return `${day ? `Day ${day}` : "No day"}: ${on.length} attacks${on.length ? `, C${Math.min(...on.map((a) => a.circuit))} to C${Math.max(...on.map((a) => a.circuit))}` : ""}`; }).join("\n");
}

/** A line per battle, gap and player. */
function describe({ plan, pools }: GymPlanResult, { sources }: GymPlanSetup): string[] {
  const type = (slot: number) => sources.get(slot)!.challenge.leaders.find((l) => l.slotNumber === slot)!.weaknessType;
  return [...plan.battles.map((b) => `C${b.circuit} ${type(b.slot)}: ${b.picks.map((p) => `${p.player} ${pools.get(b.slot)!.attacks[p.attack]!.tickets}t (${pools.get(b.slot)!.attacks[p.attack]!.key})`).join(" + ")}, ${(b.chance * 100).toFixed(2)}%`),
    ...plan.gaps.map((g) => `C${g.circuit} ${type(g.slot)}: ${g.why}`), `Stops: ${plan.stops ?? "no"}`, ...[...plan.spent].sort().map(([id, n]) => `${id}: ${n} tickets`)];
}

function inventedGym(exported: ChallengeExport, rows: any[], players: number, slots?: number[]): GymPlanSetup {
  const index = new Map((JSON.parse(readFileSync("public/battle-data/index.json", "utf8")) as { trackerPairId: string; displayName: string; typeId: number }[]).map((p) => [p.trackerPairId, p]));
  const ids = [...new Set(rows.flatMap((r) => r.p as string[]))], pair = (id: string) => ({ pairId: id, label: index.get(id)?.displayName ?? id, type: gearTypeName(index.get(id)?.typeId ?? 0) });
  const catalog = { byId: new Map(ids.map((id) => [id, pair(id)])), totalPairs: ids.length } as unknown as PairCatalog;
  let state = 7;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  // The same kind of rosters as in seed-gym.mjs: the first players have nearly everything at high levels, the last ones little.
  const members = Array.from({ length: players }, (_, i) => {
    const strength = 1 - i / players, name = PLAYERS[i] ?? `Player ${i + 1}`;
    return { id: slugOf(name), displayName: name, unmatchedKeys: [], pairs: ids.flatMap((id) => {
      if (random() > 0.95 - 0.6 * (1 - strength)) return [];
      const level = Math.min(4, Math.floor(random() * 3) + Math.round(3 * strength)), ex = random() < 0.7 ? 1 : 0;
      return [{ ...pair(id), syncLevel: SYNC_LEVELS[level]!, isEx: ex === 1, rawValue: `${level}|${ex}|0|000|${ex && random() < 0.8 ? 1 : 0}|${Math.min(5, level + 1)}` }];
    }) };
  }) as unknown as ChainSources["members"];
  const seen = new Set<string>(), simulations = rows.filter((r) => !seen.has(r.line) && seen.add(r.line)).map((r, i): SavedSimulation => ({
    id: `rotation-${i}`, challengeId: null, leaderSlot: null, circuit: 1, teamId: null, memberId: null, pairIds: r.p, tickets: r.t, name: r.name, perEnemy: [], totalMax: 0, battlePlannerCommit: null, dataVersion: "", guestId: null, guestName: null, createdBy: "", createdAt: "2026-12-01T00:00:00Z",
    recipe: readRecipe({ enemySetup: r.es ?? {}, steps: r.steps, builds: r.b, line: r.line, shared: { chain: r.name || r.line, run: Object.keys(r.es ?? {}).length ? "next" : "only", leaderType: r.lt, attackType: r.lt === "any" ? "Electric" : r.lt, note: "" } }) }));
  const challenge = { id: "rehearsal", name: exported.challenge?.name ?? "Rehearsal", leaders: exported.leaders.map((l) => ({ slotNumber: l.slot, leaderName: l.name, weaknessType: l.weaknessType })) } as unknown as GymChallenge;
  const access = { builds: [], gearSets: [], teamGear: [], memberIds: new Map(), mySlug: null } as unknown as ChainSources["access"];
  const sources = new Map(exported.leaders.filter((l) => !slots || slots.includes(l.slot)).map((l): [number, ChainSources] => [l.slot, { exported, challenge, options: rotationOptions(rotationsForLeader(challenge, l.slot, [], simulations)), templates: [], access, catalog, members }]));
  return { sources, plan: { ...emptyBattlePlan(), circuitCount: Math.max(...exported.battles.map((b) => b.circuit)) }, reports: [], reported: new Map(), fromDay: 1 };
}
