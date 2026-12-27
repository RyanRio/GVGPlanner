import type { ChainField } from "./attack-chain";
import { loadBattleKit } from "./battle-engine";
import { clearRow, openPool, type ClearPool, type ClearRow, type OpenPool } from "./clear-table";

export type ClearTableAsk = { pool: ClearPool } | { id: number; field: ChainField; brief: boolean; level: ClearPool["settings"]["level"] };
export type ClearTableReply = { id: number } & ({ row: ClearRow } | { error: string });
let pool: ClearPool | null = null;
const opened = new Map<number, OpenPool>();
self.onmessage = async ({ data }: MessageEvent<ClearTableAsk>) => {
  if ("pool" in data) { pool = data.pool; opened.clear(); return; }
  const { id, field, brief, level } = data;
  try {
    const kit = await loadBattleKit(), open = opened.get(level) ?? openPool(kit, { ...pool!, settings: { ...pool!.settings, level } });
    opened.set(level, open);
    self.postMessage({ id, row: await clearRow(kit, open, field, { brief }) } satisfies ClearTableReply);
  } catch (e) {
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) } satisfies ClearTableReply);
  }
};
