// Fills the clear table (clear-table.ts) with a few workers, the first circuits first. What was worked out stays until the page is reloaded.
import { useEffect, useState } from "react";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { fieldIn } from "./attack-chain";
import { withRotation } from "./attempt-play";
import { newAttempt } from "./battle-plan";
import { sameBattles, type ClearPool, type ClearRow, type ClearSettings } from "./clear-table";
import type { ClearTableAsk, ClearTableReply } from "./clear-table-worker";
import { attackOf, type ChainSources } from "./play-chain";

const MOST_WORKERS = 6;
/** Variety pairs usually stop here, so the table also says how many tickets it takes at this level. */
export const LOW_LEVEL = 3;

/** Every saved attack against a leader that has moves; the same moves and builds only once. */
export async function clearPool(sources: ChainSources, slot: number, settings: ClearSettings): Promise<ClearPool> {
  const leaderType = sources.challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "", seen = new Set<string>(), attacks: ClearPool["attacks"] = [];
  for (const option of sources.options) {
    const found = await attackOf(withRotation(newAttempt(), option), sources, { slot, circuit: option.run.saved.circuit, players: false }).catch(() => "");
    if (typeof found === "string") continue;
    const { recipe, shared, team } = found, key = JSON.stringify([option.tickets, recipe.steps.map((s) => (s.kind === "action" ? [s.actorId, s.actionId, s.targetId, s.selected] : s)), recipe.builds]);
    if (seen.has(key)) continue;
    seen.add(key);
    attacks.push({ key: option.key, name: option.name, tickets: option.tickets, pairIds: [...option.pairIds], recipe, team, attackType: shared?.attackType || leaderType });
  }
  const ids = new Set(attacks.flatMap((a) => a.pairIds));
  return { attacks, settings, leaderType, ticketTable: sources.exported.tickets,
    // Everyone is at the same investment, so only the gym's builds count.
    access: { builds: sources.access.builds.filter((b) => !b.memberSlug && ids.has(b.pairId)) },
    pairs: [...ids].flatMap((id) => { const pair = sources.catalog.byId.get(id); return pair ? [[id, pair] as [string, typeof pair]] : []; }) };
}

export interface ClearLine { circuits: number[]; row: ClearRow | { error: string } | null; /** Fewest tickets at LOW_LEVEL; undefined until known, null when nothing found clears it. */ low: number | null | undefined }
const known = new Map<string, ClearRow>();

/** `sources` and `settings` must keep their identity while nothing changed; null = nothing to work out. */
export function useClearTable(sources: ChainSources | null, slot: number, settings: ClearSettings): { pool: ClearPool | null; lines: ClearLine[]; /** Battles still to be worked out. */ left: number; error: string } {
  const [state, setState] = useState<{ pool: ClearPool | null; lines: ClearLine[]; left: number; error: string }>({ pool: null, lines: [], left: 0, error: "" });
  useEffect(() => {
    if (!sources) { setState({ pool: null, lines: [], left: 0, error: "" }); return; }
    const { exported } = sources, workers: Worker[] = [];
    let stale = false, failed = "";
    const lines: ClearLine[] = sameBattles(exported.battles, slot).map((circuits) => ({ circuits, row: null, low: settings.level === LOW_LEVEL ? null : undefined }));
    const show = (pool: ClearPool | null, left: number) => { if (!stale) setState({ pool, lines: lines.map((l) => ({ ...l })), left: failed ? 0 : left, error: failed }); };
    show(null, lines.length);
    void (async () => {
      try {
        const pool = await clearPool(sources, slot, settings);
        if (stale) return;
        if (!pool.attacks.length) { lines.length = 0; show(pool, 0); return; }
        const base = JSON.stringify(pool), levels = settings.level === LOW_LEVEL ? [settings.level] : [settings.level, LOW_LEVEL as ClearSettings["level"]];
        const jobs = levels.flatMap((level, n) => lines.map((line) => ({ line, level, brief: n > 0, field: fieldIn(exported as ChallengeExport, slot, line.circuits[0]!)! })));
        const put = ({ line, brief }: (typeof jobs)[number], row: ClearLine["row"]) => { if (brief) line.low = row && "tickets" in row ? row.tickets : null; else line.row = row; };
        const keyOf = ({ field, level, brief }: (typeof jobs)[number]) => JSON.stringify([base, level, brief, field.battle.rule, field.battle.units, exported.tickets]);
        const waiting = jobs.filter((job) => { const row = known.get(keyOf(job)); if (row) put(job, row); return !row; });
        let left = waiting.length;
        show(pool, left);
        for (let w = 0; w < Math.min(MOST_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 2) - 1), left); w++) {
          const worker = new Worker(new URL("./clear-table-worker.ts", import.meta.url), { type: "module" });
          workers.push(worker);
          worker.postMessage({ pool } satisfies ClearTableAsk);
          let at: (typeof jobs)[number] | undefined;
          const next = () => { at = waiting.shift(); if (at) worker.postMessage({ id: w, field: at.field, brief: at.brief, level: at.level } satisfies ClearTableAsk); else worker.terminate(); };
          worker.onerror = (e) => { worker.terminate(); failed = e.message || "The damage engine could not be started."; show(pool, 0); };
          worker.onmessage = ({ data }: MessageEvent<ClearTableReply>) => {
            if (!at) return;
            if ("row" in data) known.set(keyOf(at), data.row);
            put(at, "row" in data ? data.row : { error: data.error });
            show(pool, --left);
            next();
          };
          next();
        }
      } catch (e) { failed = e instanceof Error ? e.message : String(e); show(null, 0); }
    })();
    return () => { stale = true; workers.forEach((w) => w.terminate()); };
  }, [sources, slot, settings]);
  return state;
}
