import type { BattleSession } from "@battleplanner/engine";
import { loadBattleKit } from "./battle-engine";
import type { ClearPlayer, ClearPool, PathDone } from "./clear-table";
import { planEngine, type PlanAnswer, type PlanQuestion } from "./gym-plan-engine";

export type GymPlanAsk = { pools: [number, ClearPool][]; players: ClearPlayer[] } | { id: number; question: PlanQuestion };
export type GymPlanReply = { id: number } & ({ answer: PlanAnswer | PathDone[] | BattleSession | null } | { error: string });
let engine: Promise<ReturnType<typeof planEngine>> | null = null;
self.onmessage = async ({ data }: MessageEvent<GymPlanAsk>) => {
  if ("pools" in data) { engine = loadBattleKit().then((kit) => planEngine(kit, new Map(data.pools), data.players)); engine.catch(() => {}); return; }
  try {
    self.postMessage({ id: data.id, answer: await (await engine!)(data.question) } satisfies GymPlanReply);
  } catch (e) {
    self.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) } satisfies GymPlanReply);
  }
};
