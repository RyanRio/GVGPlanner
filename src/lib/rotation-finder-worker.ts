import { loadBattleKit } from "./battle-engine";
import { findSteps, type FinderQuery, type FinderReply } from "./rotation-finder";

self.onmessage = async ({ data }: MessageEvent<FinderQuery>) => {
  try {
    const { engine } = await loadBattleKit();
    self.postMessage({ steps: findSteps(engine, data) } satisfies FinderReply);
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) } satisfies FinderReply);
  }
};
