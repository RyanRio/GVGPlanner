// Fills the clear table (clear-table.ts) with a few workers, the first circuits first. What was worked out stays until the page is reloaded.
import { useEffect, useState } from "react";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { fieldIn, type ChainField } from "./attack-chain";
import { emptyAttack, withRotation } from "./attempt-play";
import { newAttempt } from "./battle-plan";
import type { ReportedDamage } from "./reported-rotations";
import { battleKey, playerHas, sameBattles, type ClearPlayer, type ClearPool, type ClearRow, type ClearSettings } from "./clear-table";
import type { ClearTableAsk, ClearTableReply } from "./clear-table-worker";
import type { TicketCount } from "./team-planning";
import { attackOf, type ChainSources } from "./play-chain";

const MOST_WORKERS = 6;
/** Variety pairs usually stop here, so the table also says how many tickets it takes at this level. */
export const LOW_LEVEL = 3;

/** Every saved attack against a leader that has moves; the same moves and builds only once. */
export async function clearPool(sources: ChainSources, slot: number, settings: ClearSettings, reported: readonly ReportedDamage[] = []): Promise<ClearPool> {
  const leaderType = sources.challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "", seen = new Set<string>(), attacks: ClearPool["attacks"] = [];
  for (const option of sources.options) {
    const found = await attackOf(withRotation(newAttempt(), option), sources, { slot, circuit: option.run.saved.circuit, players: false }).catch(() => "");
    if (typeof found === "string") continue;
    const { recipe, shared, team } = found, key = JSON.stringify([option.tickets, recipe.steps.map((s) => (s.kind === "action" ? [s.actorId, s.actionId, s.targetId, s.selected] : s)), recipe.builds]);
    if (seen.has(key)) continue;
    seen.add(key);
    attacks.push({ key: option.key, name: option.name, tickets: option.tickets, pairIds: [...option.pairIds], recipe, team, attackType: shared?.attackType || leaderType });
  }
  for (const { memberId, pairIds, tickets, circuit, first, damage } of reported) {
    const battle = sources.exported.battles.find((b) => b.slot === slot && b.circuit === circuit);
    if (battle) attacks.push({ key: `reported:${attacks.length}`, name: "Reported damage", tickets: tickets as TicketCount, pairIds: [...pairIds], recipe: emptyAttack(pairIds, tickets, null), team: null, attackType: leaderType, reported: { memberId, battle: battleKey(battle), first, damage } });
  }
  const ids = new Set(attacks.flatMap((a) => a.pairIds));
  return { attacks, settings, leaderType, ticketTable: sources.exported.tickets,
    // Everyone is at the same investment, so only the gym's builds count.
    access: { builds: sources.access.builds.filter((b) => !b.memberSlug && ids.has(b.pairId)) },
    pairs: [...ids].flatMap((id) => { const pair = sources.catalog.byId.get(id); return pair ? [[id, pair] as [string, typeof pair]] : []; }) };
}

/** The members who have every pair of at least one attack or reported one, with what counts of them. */
export function clearPlayers({ members, access }: Pick<ChainSources, "members" | "access">, pool: ClearPool): ClearPlayer[] {
  const ids = new Set(pool.pairs.map(([id]) => id));
  return members.filter((m) => pool.attacks.some((a) => (a.reported ? a.reported.memberId === m.id : playerHas(m, a.pairIds))))
    .map(({ id, pairs }) => ({ id, pairs: pairs.filter((p) => ids.has(p.pairId)), builds: access.builds.filter((b) => b.memberSlug === id && ids.has(b.pairId)) }));
}

/** Whose levels count: everyone at the move level of the settings, that and each member next to it, or one member. */
export type ClearWho = "all" | "each" | { member: string };
/** What a member needs alone; `row` null = not worked out yet. */
export interface ClearMember { id: string; row: ClearRow | { error: string } | null }
export interface ClearLine { circuits: number[]; row: ClearRow | { error: string } | null; /** Fewest tickets at LOW_LEVEL; undefined until known, null when nothing found clears it. */ low: number | null | undefined; /** With "each": the members who have a team. */ members: ClearMember[] }
const NOBODY: ClearRow = { tickets: null, tried: 0, ways: [] };
const known = new Map<string, ClearRow>();

/** `sources`, `settings`, `who` and `reported` must keep their identity while nothing changed; null = nothing to work out. */
export function useClearTable(sources: ChainSources | null, slot: number, settings: ClearSettings, who: ClearWho, reported: readonly ReportedDamage[]): { pool: ClearPool | null; lines: ClearLine[]; /** Battles still to be worked out. */ left: number; error: string } {
  const [state, setState] = useState<{ pool: ClearPool | null; lines: ClearLine[]; left: number; error: string }>({ pool: null, lines: [], left: 0, error: "" });
  useEffect(() => {
    if (!sources) { setState({ pool: null, lines: [], left: 0, error: "" }); return; }
    const { exported } = sources, workers: Worker[] = [];
    let stale = false, failed = "";
    const lines: ClearLine[] = sameBattles(exported.battles, slot).map((circuits) => ({ circuits, row: null, low: undefined, members: [] }));
    const show = (pool: ClearPool | null, left: number) => { if (!stale) setState({ pool, lines: lines.map((l) => ({ ...l })), left: failed ? 0 : left, error: failed }); };
    show(null, lines.length);
    void (async () => {
      try {
        const pool = await clearPool(sources, slot, settings, who === "all" ? [] : reported.filter((r) => who === "each" || r.memberId === who.member));
        if (stale) return;
        const everyone = who === "all" ? [] : clearPlayers(sources, pool), players = typeof who === "object" ? everyone.filter((p) => p.id === who.member) : everyone;
        if (!pool.attacks.length || (typeof who === "object" && !players.length)) { lines.length = 0; show(pool, 0); return; }
        const base = JSON.stringify(pool), inFull = new Map(players.map((p) => [p.id, JSON.stringify(p)]));
        interface Job { line: ClearLine; level: ClearSettings["level"]; brief: boolean; player?: string; field: ChainField }
        const job = (line: ClearLine, rest: Omit<Job, "line" | "field">): Job => ({ line, ...rest, field: fieldIn(exported as ChallengeExport, slot, line.circuits[0]!)! });
        const one = typeof who === "object" ? who.member : undefined;
        if (who === "each") for (const line of lines) line.members = players.map(({ id }) => ({ id, row: null }));
        const jobs = [...lines.map((line) => job(line, { level: settings.level, brief: false, player: one })),
          ...(who === "all" && settings.level !== LOW_LEVEL ? lines.map((line) => job(line, { level: LOW_LEVEL, brief: true })) : []),
          ...lines.flatMap((line) => line.members.map(({ id }) => job(line, { level: settings.level, brief: true, player: id })))];
        const put = ({ line, brief, player }: Job, row: ClearRow | { error: string }) => {
          if (!brief) line.row = row;
          else if (player) line.members = line.members.map((m) => (m.id === player ? { ...m, row } : m));
          else line.low = "tickets" in row ? row.tickets : null;
        };
        const keyOf = ({ field, level, brief, player }: Job) => JSON.stringify([base, player ? inFull.get(player) : level, brief, field.battle.rule, field.battle.units, exported.tickets]);
        const waiting = jobs.filter((j) => { const row = known.get(keyOf(j)); if (row) put(j, row); return !row; });
        let left = waiting.length;
        show(pool, left);
        for (let w = 0; w < Math.min(MOST_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 2) - 1), left); w++) {
          const worker = new Worker(new URL("./clear-table-worker.ts", import.meta.url), { type: "module" });
          workers.push(worker);
          worker.postMessage({ pool, players } satisfies ClearTableAsk);
          let at: Job | undefined;
          const next = () => {
            at = waiting.shift();
            // What full investment can't clear, no member does with the same rotations.
            while (at?.brief && at.player && !pool.attacks.some((a) => a.reported?.memberId === at!.player) && at.line.row && "tickets" in at.line.row && at.line.row.tickets === null) { put(at, NOBODY); left--; at = waiting.shift(); }
            show(pool, left);
            if (at) worker.postMessage({ id: w, field: at.field, brief: at.brief, level: at.level, player: at.player } satisfies ClearTableAsk); else worker.terminate();
          };
          worker.onerror = (e) => { worker.terminate(); failed = e.message || "The damage engine could not be started."; show(pool, 0); };
          worker.onmessage = ({ data }: MessageEvent<ClearTableReply>) => {
            if (!at) return;
            if ("row" in data) known.set(keyOf(at), data.row);
            put(at, "row" in data ? data.row : { error: data.error });
            left--;
            next();
          };
          next();
        }
      } catch (e) { failed = e instanceof Error ? e.message : String(e); show(null, 0); }
    })();
    return () => { stale = true; workers.forEach((w) => w.terminate()); };
  }, [sources, slot, settings, who, reported]);
  return state;
}
