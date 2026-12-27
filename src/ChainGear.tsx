// Under "The stage falls": the gear % the attacks need for it (lib/chain-gear.ts), worked out by itself whenever they change.
import { useEffect, useState } from "react";
import type { ChainAttack, ChainField } from "./lib/attack-chain";
import type { ChainEnds } from "./lib/chain-ends";
import type { BattleKit } from "./lib/battle-engine";
import { gearAttacks, gearInUse, gearLines, splitText, startChainGear, type ChainGear as Result } from "./lib/chain-gear";
import { gearTypeId } from "../shared/gear-sets.mjs";
import type { TeamTemplate } from "./lib/team-planning";
import type { PairCatalog } from "./types";

/** Moves often follow each other quickly while a rotation is made. */
const WAIT = 500;

/** `attacks` must keep its identity while nothing changed. */
export function ChainGear({ kit, attacks, ends = null, field, delaySync, leaderType, teams, catalog }: {
  kit: BattleKit; attacks: readonly ChainAttack[]; /** Described after the last attack. */ ends?: ChainEnds | null; field: ChainField; /** How the attacks were played (ChainGearQuery). */ delaySync: boolean; leaderType: string; teams: readonly TeamTemplate[]; catalog: PairCatalog;
}) {
  const [found, setFound] = useState<{ attacks: readonly ChainAttack[]; result: Result | string | null } | null>(null);
  useEffect(() => {
    let stop = () => {}, stale = false;
    const timer = window.setTimeout(() => void (async () => {
      try {
        const query = await gearAttacks(kit, attacks, gearTypeId(leaderType), (a) => teams.find((t) => t.id === a.teamId) ?? null, (id) => gearTypeId(catalog.byId.get(id)?.type));
        if (stale) return;
        if (!query) { setFound({ attacks, result: null }); return; }
        const { gear, cancel } = startChainGear({ attacks: query, field, delaySync, ends });
        stop = cancel;
        const result = await gear;
        if (!stale) setFound({ attacks, result });
      } catch (e) { if (!stale) setFound({ attacks, result: e instanceof Error ? e.message : String(e) }); }
    })(), WAIT);
    return () => { stale = true; window.clearTimeout(timer); stop(); };
  }, [attacks]);
  const result = found?.attacks === attacks ? found.result : undefined;
  if (result === null) return null;
  const now = gearInUse(attacks);
  return (
    <div className="chain-gear" aria-live="polite">
      <strong>Gear needed</strong>
      {result === undefined ? <p>Working it out…</p> : typeof result === "string" ? <p className="warning">{result}</p> : <>
        {gearLines(result).map((line) => <p key={line}>{line}</p>)}
        <small>{attacks.length > 1 ? "The same gear in every attack. " : ""}{now ? `The result above counts with ${splitText(now)}. ` : ""}Gear % counts like the gym's default sets, so most of it needs the type's weather, terrain or zone.</small>
      </>}
    </div>
  );
}
