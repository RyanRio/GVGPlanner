// Runs BattlePlanner's engine for the role proposal off the page's own thread (a grid search takes about half a second per lineup).
import { ENGINE_TYPE_IDS } from "./battle-engine-bridge";
import { loadBattleKit } from "./battle-engine";
import type { Forecast, ForecastQuery } from "./role-allocation";
import { forecastTeam } from "../../shared/team-forecast.mjs";

export type ForecastReply = { results: [string, Forecast | null][] } | { error: string };

self.onmessage = async (event: MessageEvent<ForecastQuery[]>) => {
  try {
    const kit = await loadBattleKit();
    const results: [string, Forecast | null][] = [];
    for (const query of event.data) {
      const ids = kit.crosswalk(query.pairIds).byGvgId;
      // A pair without battle data: the caller falls back to move levels.
      if (query.pairIds.some((id) => !ids.has(id))) { results.push([query.key, null]); continue; }
      const pairs = await Promise.all(query.pairIds.map((id) => kit.loadPair(ids.get(id)!)));
      results.push([query.key, forecastTeam(kit, pairs.map((pair, i) => ({ pair, level: query.levels[i]! })), { weaknessTypeId: ENGINE_TYPE_IDS[query.weaknessType]!, blocked: query.blocked })]);
    }
    self.postMessage({ results } satisfies ForecastReply);
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) } satisfies ForecastReply);
  }
};
