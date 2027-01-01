// What an open attack does in the other mode: a Gym Battle's in the Damage Challenge, and the other way round. Only looked at; a version
// for it is a rotation of its own, which remembers what it was made from (lib/damage-challenge.ts).
import { useEffect, useMemo, useState } from "react";
import type { ChallengeExport } from "../shared/challenge-export.mjs";
import { withBuilds, type AttackGearContext } from "./lib/attack-builds";
import { damageOfAttack, fieldIn, outcomeOf, outcomeText, type ChainAttack } from "./lib/attack-chain";
import type { BattleKit } from "./lib/battle-engine";
import type { EnemySetupState } from "./lib/battle-engine-bridge";
import { dcSetup, DC_CIRCUIT, DC_TICKETS } from "./lib/damage-challenge";
import { formatDamage } from "./lib/damage-log";
import { NO_DRAFT } from "./lib/rotation-builds";
import { stepsLeftOver } from "./lib/rotation-work";
import { DevNote } from "./DevNote";
import { count, message } from "./RotationNotes";

/** Enemies as a setup run can leave them. */
const WEAKENED: EnemySetupState = { defenseRank: -6, specialDefenseRank: -6, rebuffRanks: 3 };

export interface OtherModeTarget {
  /** The mode it leads to. */ dc: boolean;
  exported: ChallengeExport; slot: number;
  /** "Damage Challenge", or the leader. */ title: string;
  /** Where it can be looked at, and where first. */ circuits: readonly number[]; circuit: number;
}
/** Its versions in the other mode. */
export interface Counterpart { id: string; name: string; open: () => void }

export function OtherMode({ kit, attack, target, context, counterparts, onMake }: {
  kit: BattleKit; /** As it is now, saved or not. */ attack: ChainAttack; target: OtherModeTarget; context: AttackGearContext; counterparts: readonly Counterpart[];
  /** Starts a version for the other mode; null: nothing can be saved. */ onMake: ((attack: ChainAttack, circuit: number) => void) | null;
}) {
  const [picked, setCircuit] = useState<number | null>(null);
  const [prepared, setPrepared] = useState(false);
  const circuit = target.dc ? DC_CIRCUIT : picked ?? target.circuit;
  const field = useMemo(() => fieldIn(target.exported, target.slot, circuit), [target.exported, target.slot, circuit]);
  const [played, setPlayed] = useState<{ attack: ChainAttack } | { error: string } | null>(null);
  useEffect(() => {
    if (!field) return;
    let stale = false;
    setPlayed(null);
    const enemySetup = target.dc || !prepared ? dcSetup(attack.enemySetup ?? {}) : { ...dcSetup(attack.enemySetup ?? {}), ...WEAKENED };
    withBuilds(kit, [{ ...attack, after: null, ends: null, tickets: DC_TICKETS, enemySetup }], 0, NO_DRAFT, field, context)
      .then(([a]) => { if (!stale) setPlayed({ attack: a! }); }, (e) => { if (!stale) setPlayed({ error: message(e) }); });
    return () => { stale = true; };
  }, [kit, attack, field, context, prepared]);
  if (!field) return null;
  const now = played && "attack" in played ? played.attack : null;
  const lost = now ? now.plan.length - now.session.history.length - stepsLeftOver(kit, now).length : 0;
  const outcome = now && !target.dc ? outcomeOf(kit, [now], field).outcome : null;
  return (
    <section className="other-mode" aria-label={target.dc ? "In the Damage Challenge" : "In a Gym Battle"}>
      <div className="other-mode-figure">
        <p role="status"><strong>{now ? formatDamage(damageOfAttack(now.session)) : played ? "?" : "…"} {target.dc ? "in the Damage Challenge" : `against ${target.title}`}</strong>
          <small>{target.dc ? "No setup, no sync buffs at the start" : `${DC_TICKETS} tickets, so 2 more sync buffs at the start`}{outcome && outcome.kind !== "unknown" ? `. ${outcomeText(outcome, 1)}` : ""}</small>
          {played && "error" in played && <small className="rot-bad">{played.error}</small>}
          {attack.tickets > DC_TICKETS && <small className="rot-bad">These are the moves of {attack.tickets} tickets, more than fits in the time of {DC_TICKETS}</small>}
          {lost > 0 && <small className="rot-bad">{count(lost, "move")} not possible there</small>}</p>
        {!target.dc && (
          <div className="damage-controls">
            <label className="field"><span>Circuit</span><select value={circuit} onChange={(e) => setCircuit(Number(e.target.value))}>{target.circuits.map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
            <label className="field"><span>Setup run</span><select value={prepared ? "1" : "0"} onChange={(e) => setPrepared(e.target.value === "1")}><option value="0">None</option><option value="1">Def and Sp. Def −6, rebuff −3</option></select></label>
          </div>
        )}
      </div>
      <div className="button-row">
        {counterparts.map((c) => <button key={c.id} type="button" className="ghost-button" onClick={c.open}>Open {c.name}</button>)}
        {onMake && <button type="button" className="ghost-button" disabled={!now} onClick={() => onMake(now!, circuit)}>{target.dc ? "Make a Damage Challenge version" : "Make a Gym Battle version"}</button>}
      </div>
      <DevNote>The same moves, builds and gear, started the way the other mode starts. {!target.dc && "Damage stops at each enemy's HP here, and doesn't in the Damage Challenge."}</DevNote>
    </section>
  );
}
