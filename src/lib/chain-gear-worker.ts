import { loadBattleKit } from "./battle-engine";
import { chainGear, type ChainGearQuery, type ChainGearReply } from "./chain-gear";

self.onmessage = async ({ data }: MessageEvent<ChainGearQuery>) => {
  try {
    self.postMessage({ gear: chainGear(await loadBattleKit(), data) } satisfies ChainGearReply);
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) } satisfies ChainGearReply);
  }
};
