// Works out default sync grids (shared/default-grid.mjs) off the page's own thread: about a second for each pair.
import { loadBattleKit } from "./battle-engine";
import { defaultGrid, type DefaultGrid } from "../../shared/default-grid.mjs";

export interface DefaultGridQuery { pairId: string; category: string | null }
/** One reply per pair; `grid` is null for a pair without battle data. */
export type DefaultGridReply = { pairId: string; grid: DefaultGrid | null } | { error: string };

self.onmessage = async (event: MessageEvent<DefaultGridQuery[]>) => {
  try {
    const kit = await loadBattleKit();
    for (const { pairId, category } of event.data) {
      const id = kit.crosswalk([pairId]).byGvgId.get(pairId);
      const pair = id ? await kit.loadPair(id) : null;
      self.postMessage({ pairId, grid: pair?.grid.length ? defaultGrid(kit, pair, { category }) : null } satisfies DefaultGridReply);
    }
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) } satisfies DefaultGridReply);
  }
};
