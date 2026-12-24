import { loadBattleKit } from "./battle-engine";
import { findSteps, findWithGrids, type FinderQuery, type FinderReply } from "./rotation-finder";

self.onmessage = async ({ data }: MessageEvent<FinderQuery>) => {
  try {
    const { engine, mechanics } = await loadBattleKit();
    const found = "setup" in data ? findWithGrids(engine, { ...data.setup, lookup: mechanics }, data.maxActions, data.seed)
      : { steps: findSteps(engine, data), grids: null, total: 0 };
    self.postMessage({ found } satisfies FinderReply);
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) } satisfies FinderReply);
  }
};
