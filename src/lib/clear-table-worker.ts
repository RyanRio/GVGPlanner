import type { ChainField } from "./attack-chain";
import { loadBattleKit } from "./battle-engine";
import { clearRow, openPool, type ClearPlayer, type ClearPool, type ClearRow, type OpenPool } from "./clear-table";

export type ClearTableAsk = { pool: ClearPool; players: ClearPlayer[] } | { id: number; field: ChainField; brief: boolean; level: ClearPool["settings"]["level"]; /** A member's id. */ player?: string };
export type ClearTableReply = { id: number } & ({ row: ClearRow } | { error: string });
let pool: ClearPool | null = null, players: ClearPlayer[] = [];
const opened = new Map<number | string, OpenPool>();
self.onmessage = async ({ data }: MessageEvent<ClearTableAsk>) => {
  if ("pool" in data) { ({ pool, players } = data); opened.clear(); return; }
  const { id, field, brief, level, player } = data, key = player ?? level;
  try {
    const kit = await loadBattleKit(), open = opened.get(key) ?? openPool(kit, { ...pool!, settings: { ...pool!.settings, level } }, players.find((p) => p.id === player) ?? null);
    opened.set(key, open);
    self.postMessage({ id, row: await clearRow(kit, open, field, { brief }) } satisfies ClearTableReply);
  } catch (e) {
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) } satisfies ClearTableReply);
  }
};
