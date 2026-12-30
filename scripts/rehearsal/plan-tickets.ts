// npm run rehearsal:plan -- --challenge <challenge-export.json> --rotations <rows.json> [--through 15] [--players 20] [--workers 4] [--slots 1,2] [--out plan.json] [--same-as plan.json]
//   [--what-if hp,bonus,special,plain] [--cap 3:2] [--give "084|0025|2:3"] [--ex] [--details plan.json] (what-if.mjs)
// "Plan battles by tickets" for an invented gym, without a database or a browser (docs/REHEARSAL.md): how long it takes, what it spends the
// time on, and which plan comes out. `--same-as` compares that plan with one saved earlier with `--out`.
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { rotationOptions } from "../../src/lib/attempt-play";
import { emptyBattlePlan } from "../../src/lib/battle-plan";
import { planEngine, type PlanQuestion } from "../../src/lib/gym-plan-engine";
import { makeGymPlan, type GymPlanResult, type GymPlanSetup, type PlanWorker } from "../../src/lib/gym-plan-runs";
import type { ChainSources } from "../../src/lib/play-chain";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { GymChallenge, PairCatalog } from "../../src/types";
import { testKit } from "../lib/engine-test-kit";
import { gearTypeName } from "../../shared/gear-sets.mjs";
import { SYNC_LEVELS } from "../lib/roster-import.mjs";
import { PLAYERS, slugOf } from "./people.mjs";
import { otherLevels, whatIf } from "./what-if.mjs";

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
  const { values: o } = parseArgs({ options: { challenge: { type: "string" }, rotations: { type: "string" }, through: { type: "string", default: "15" }, players: { type: "string", default: "20" }, workers: { type: "string" }, slots: { type: "string" }, out: { type: "string" }, "same-as": { type: "string" }, "what-if": { type: "string", default: "" }, cap: { type: "string" }, give: { type: "string" }, ex: { type: "boolean" }, details: { type: "string" }, cache: { type: "string" }, first: { type: "boolean" } } });
  if (!o.challenge || !o.rotations) throw new Error("Needs --challenge (agent -- challenge-export) and --rotations (rows as in seed-gym.mjs).");
  const setup = inventedGym(whatIf(JSON.parse(readFileSync(o.challenge, "utf8")), o["what-if"]), JSON.parse(readFileSync(o.rotations, "utf8")), Number(o.players), o.slots?.split(",").map(Number), o);
  const kids: ReturnType<typeof fork>[] = [], asked = new Map<string, { n: number; s: number }>(), from = performance.now(), seconds = () => `${((performance.now() - from) / 1000).toFixed(0)} s`;
  // Answers of earlier runs, by what the engine reads: the battle, the attacks and the levels of who plays them.
  let remembered = <T>(_: PlanQuestion, work: () => Promise<T>): Promise<T> => work(), hits = 0;
  const remember = (pools: Map<number, any>, players: any[]) => {
    if (!o.cache) return;
    mkdirSync(o.cache, { recursive: true });
    const known = new Map<string, unknown>(), own = `${o.cache}/${process.pid}.jsonl`, rosters = new Map(players.map((p) => [p.id, new Map(p.pairs.map((x: any) => [x.pairId, x.rawValue]))]));
    for (const f of readdirSync(o.cache)) for (const l of readFileSync(`${o.cache}/${f}`, "utf8").split("\n")) if (l.endsWith("]")) { const [k, v] = JSON.parse(l); known.set(k, v); }
    const who = (slot: number, { attack, player }: { attack: number; player: string }) => { const a = pools.get(slot).attacks[attack]; return [a.key, a.pairIds.map((id: string) => rosters.get(player)!.get(id))]; };
    remembered = async (q: any, work) => {
      if (q.start || q.kind === "start") return work();
      const key = createHash("sha1").update(JSON.stringify([q.kind, q.slot, q.circuit && 0, q.field, q.kind === "power" ? who(q.slot, q) : (q.from ?? q.picks).map((p: any) => who(q.slot, p)), q.paths])).digest("base64");
      if (known.has(key)) { hits++; return known.get(key) as never; }
      const answer = await work();
      known.set(key, answer);
      appendFileSync(own, `${JSON.stringify([key, answer])}\n`);
      return answer;
    };
  };
  const start = (pools: any, players: any): PlanWorker[] => (remember(new Map(pools), players), Array.from({ length: Number(o.workers ?? availableParallelism()) }, () => {
    const kid = fork(fileURLToPath(import.meta.url), ["worker"], { serialization: "advanced" });
    kids.push(kid);
    kid.send({ pools, players } as never);
    return (question) => remembered(question, () => new Promise((done, failed) => {
      kid.once("message", ({ answer, error, ms }: any) => {
        const sum = asked.get(question.kind) ?? { n: 0, s: 0 };
        asked.set(question.kind, { n: sum.n + 1, s: sum.s + (ms ?? 0) / 1000 });
        if (error) failed(new Error(error)); else done(answer);
      });
      kid.send({ question } as never);
    }));
  }));
  const spent = () => [...asked].map(([kind, { n, s }]) => `${kind} ${n} in ${s.toFixed(0)} s`).join(", ");
  let last = "";
  try {
    const result = await makeGymPlan(setup, { settings: { gear: 30, cheers: "none", level: 5 }, through: Number(o.through), replace: false }, start, ({ text: now, round }) => { const text = round ? `Again, ${now}` : now; if (text !== last) { last = text; console.log(`${seconds().padStart(6)}  ${text}  (${spent()})`); } },
      (made) => {
        console.log(`${seconds().padStart(6)}  a plan: ${made.plan.battles.length} battles, ${made.plan.stops === null ? "tickets last" : `tickets run out at C${made.plan.stops}`}`);
        if (!o.first) return;
        if (o.details) writeFileSync(o.details, JSON.stringify(detailsOf(made, setup)));
        console.log(`Only the first plan was asked for. ${hits} answers from earlier runs.`);
        kids.forEach((k) => k.kill());
        process.exit();
      });
    console.log(`Done after ${seconds()}. Engine time: ${spent()}.${o.cache ? ` ${hits} answers from earlier runs.` : ""}`);
    const lines = describe(result, setup);
    if (o.out) writeFileSync(o.out, JSON.stringify(lines, null, 1)); else console.log(lines.join("\n"));
    if (o.details) writeFileSync(o.details, JSON.stringify(detailsOf(result, setup)));
    if (o["same-as"]) {
      const before = JSON.parse(readFileSync(o["same-as"], "utf8")) as string[], other = [...before.filter((l) => !lines.includes(l)).map((l) => `- ${l}`), ...lines.filter((l) => !before.includes(l)).map((l) => `+ ${l}`)];
      console.log(other.length ? `Another plan than before:\n${other.join("\n")}` : "The same plan as before.");
      if (other.length) process.exitCode = 1;
    }
  } finally { kids.forEach((k) => k.kill()); }
}

/** A line per battle, gap and player. */
function describe({ plan, pools }: GymPlanResult, { sources }: GymPlanSetup): string[] {
  const type = (slot: number) => sources.get(slot)!.challenge.leaders.find((l) => l.slotNumber === slot)!.weaknessType;
  return [...plan.battles.map((b) => `C${b.circuit} ${type(b.slot)}: ${b.picks.map((p) => `${p.player} ${pools.get(b.slot)!.attacks[p.attack]!.tickets}t (${pools.get(b.slot)!.attacks[p.attack]!.key})`).join(" + ")}, ${(b.chance * 100).toFixed(2)}%`),
    ...plan.gaps.map((g) => `C${g.circuit} ${type(g.slot)}: ${g.why}`), `Stops: ${plan.stops ?? "no"}`, ...[...plan.spent].sort().map(([id, n]) => `${id}: ${n} tickets`)];
}

/** The plan with names, pairs and levels, for comparing plans under other assumptions. */
function detailsOf({ plan, pools, players }: GymPlanResult, { sources }: GymPlanSetup) {
  const { members } = [...sources.values()][0]!, level = (id: string, pair: string) => members.find((m) => m.id === id)!.pairs.find((p) => p.pairId === pair)!.syncLevel;
  return { stops: plan.stops, gaps: plan.gaps.map((g) => ({ ...g, type: pools.get(g.slot)!.leaderType })), spent: Object.fromEntries(plan.spent), worth: Object.fromEntries(players.map((p) => [p.id, p.worth])),
    rosters: Object.fromEntries(members.map((m) => [m.id, Object.fromEntries(m.pairs.map((p) => [p.pairId, p.syncLevel]))])),
    battles: plan.battles.map((b) => ({ circuit: b.circuit, type: pools.get(b.slot)!.leaderType, tickets: b.tickets, chance: b.chance, picks: b.picks.map(({ attack, player }) => {
      const a = pools.get(b.slot)!.attacks[attack]!;
      return { player, name: a.name, tickets: a.tickets, pairs: a.pairIds, levels: a.pairIds.map((id) => level(player, id)) };
    }) })) };
}

function inventedGym(exported: ChallengeExport, rows: any[], players: number, slots?: number[], levels: { cap?: string; give?: string; ex?: boolean } = {}): GymPlanSetup {
  const index = new Map((JSON.parse(readFileSync("public/battle-data/index.json", "utf8")) as { trackerPairId: string; displayName: string; typeId: number }[]).map((p) => [p.trackerPairId, p]));
  const ids = [...new Set(rows.flatMap((r) => r.p as string[]))], pair = (id: string) => ({ pairId: id, label: index.get(id)?.displayName ?? id, type: gearTypeName(index.get(id)?.typeId ?? 0) });
  const catalog = { byId: new Map(ids.map((id) => [id, pair(id)])), totalPairs: ids.length } as unknown as PairCatalog;
  let state = 7;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  // The same kind of rosters as in seed-gym.mjs: the first players have nearly everything at high levels, the last ones little.
  const rolled = Array.from({ length: players }, (_, i) => {
    const strength = 1 - i / players, name = PLAYERS[i] ?? `Player ${i + 1}`;
    return { id: slugOf(name), displayName: name, unmatchedKeys: [], pairs: ids.flatMap((id) => {
      if (random() > 0.95 - 0.6 * (1 - strength)) return [];
      const level = Math.min(4, Math.floor(random() * 3) + Math.round(3 * strength)), ex = random() < 0.7 ? 1 : 0;
      return [{ ...pair(id), level: level + 1, syncLevel: SYNC_LEVELS[level]!, isEx: ex === 1, rawValue: `${level}|${ex}|0|000|${ex && random() < 0.8 ? 1 : 0}|${Math.min(5, level + 1)}` }];
    }) };
  });
  // Whoever plans for a gym can expect EX and the EX role: a roster without them is mostly one that wasn't kept up to date.
  if (levels.ex) for (const p of rolled.flatMap((m) => m.pairs)) { const raw = p.rawValue.split("|"); raw[1] = raw[4] = "1"; Object.assign(p, { isEx: true, rawValue: raw.join("|") }); }
  const members = otherLevels(rolled, levels, (id: string, level: number, had: { rawValue: string } | null) => {
    const raw = (had?.rawValue ?? "0|1|0|000|1|1").split("|");
    raw[0] = String(level - 1); raw[5] = String(level);
    return { ...pair(id), level, syncLevel: SYNC_LEVELS[level - 1]!, isEx: raw[1] === "1", rawValue: raw.join("|") };
  }) as unknown as ChainSources["members"];
  const seen = new Set<string>(), simulations = rows.filter((r) => !seen.has(r.line) && seen.add(r.line)).map((r, i): SavedSimulation => ({
    id: `rotation-${i}`, challengeId: null, leaderSlot: null, circuit: 1, teamId: null, memberId: null, pairIds: r.p, tickets: r.t, name: r.name, perEnemy: [], totalMax: 0, battlePlannerCommit: null, dataVersion: "", guestId: null, guestName: null, createdBy: "", createdAt: "2026-12-01T00:00:00Z",
    recipe: readRecipe({ enemySetup: r.es ?? {}, steps: r.steps, builds: r.b, line: r.line, shared: { chain: r.name || r.line, run: Object.keys(r.es ?? {}).length ? "next" : "only", leaderType: r.lt, attackType: r.lt === "any" ? "Electric" : r.lt, note: "" } }) }));
  const challenge = { id: "rehearsal", name: exported.challenge?.name ?? "Rehearsal", leaders: exported.leaders.map((l) => ({ slotNumber: l.slot, leaderName: l.name, weaknessType: l.weaknessType })) } as unknown as GymChallenge;
  const access = { builds: [], gearSets: [], teamGear: [], memberIds: new Map(), mySlug: null } as unknown as ChainSources["access"];
  const sources = new Map(exported.leaders.filter((l) => !slots || slots.includes(l.slot)).map((l): [number, ChainSources] => [l.slot, { exported, challenge, options: rotationOptions(rotationsForLeader(challenge, l.slot, [], simulations)), templates: [], access, catalog, members }]));
  return { sources, plan: { ...emptyBattlePlan(), circuitCount: Math.max(...exported.battles.map((b) => b.circuit)) }, reports: [], reported: new Map(), fromDay: 1 };
}
