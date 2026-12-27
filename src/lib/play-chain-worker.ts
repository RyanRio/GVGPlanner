import { loadBattleKit } from "./battle-engine";
import { playChain, type PlayedAttempts, type ReadyChain } from "./play-chain";

export type PlayChainReply = { id: number } & ({ played: PlayedAttempts } | { error: string });
self.onmessage = async ({ data: { id, ready } }: MessageEvent<{ id: number; ready: ReadyChain }>) => {
  try {
    self.postMessage({ id, played: await playChain(await loadBattleKit(), ready) } satisfies PlayChainReply);
  } catch (e) {
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) } satisfies PlayChainReply);
  }
};
