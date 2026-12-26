import { loadBattleKit } from "./battle-engine";
import { findSteps, findWithGrids, type FinderQuery, type FinderReply } from "./rotation-finder";

self.onmessage = async ({ data }: MessageEvent<FinderQuery>) => {
  try {
    const kit = await loadBattleKit();
    const found = "setup" in data ? findWithGrids(kit, { ...data.setup, lookup: kit.mechanics }, data.maxActions, data.seed)
      : { steps: findSteps(kit, data), grids: null, luckySkills: null, total: 0 };
    self.postMessage({ found } satisfies FinderReply);
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) } satisfies FinderReply);
  }
};
