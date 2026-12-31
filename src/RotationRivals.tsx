// Under a single attack in the rotation window, also while it is edited and before it is saved: how it does next to the attacks and full
// clears that are saved for the same battle and investment (lib/rotation-rivals.ts).
import { useMemo, useState } from "react";
import type { AttackChain } from "./lib/attack-chains-data";
import { newAttempt, type BattleAttempt } from "./lib/battle-plan";
import { chainOf, useChainResults, type ChainJob } from "./lib/chain-results";
import { formatDamage } from "./lib/damage-log";
import type { ChainSources } from "./lib/play-chain";
import { clearResult, compareClears, placeOf, withAttack, type Attack, type ClearResult } from "./lib/rotation-rivals";
import { DevNote } from "./DevNote";
import { count } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { PairCatalog } from "./types";

export interface RivalAttack { id: string; name: string; attack: Attack; sameTeam: boolean; open: () => void }
const OWN = "own";
/** Stays open for the next rotation too. */
let opened = false;
/** How many attacks are listed; the open one is always among them. */
const SHOWN = 5;
const nth = (n: number) => `${n}${{ one: "st", two: "nd", few: "rd", other: "th", zero: "th", many: "th" }[new Intl.PluralRules("en-US", { type: "ordinal" }).select(n)]}`;
const KIND = { falls: "clears", maybe: "may clear", stands: "doesn't clear", unknown: "not known" } as const;
const says = (r: ClearResult) => `${KIND[r.kind]}${r.kind === "stands" ? `, ${formatDamage(r.left)} left` : ""}`;

export function RotationRivals({ attack, slot, circuit, investment, rivals, clears, sources, catalog, unfolded, go, onUse }: {
  /** The open one as it is now; keeps its identity while nothing changed. */ attack: Attack; slot: number; circuit: number; /** "3/5" */ investment: string;
  rivals: readonly RivalAttack[]; clears: readonly AttackChain[]; sources: ChainSources; catalog: PairCatalog;
  /** On a page of its own. Otherwise only its first line shows until it is opened. */ unfolded: boolean;
  /** Leaves what is open first. */ go: (then: () => void) => void; /** Opens a full clear with the attack in it as a new one; null: not theirs to make. */ onUse: ((clear: AttackChain, attempts: BattleAttempt[]) => void) | null;
}) {
  const [shown, setShown] = useState(opened);
  const swaps = useMemo(() => clears.map((clear) => ({ clear, ways: withAttack(clear.attempts, attack) })).filter((s) => s.ways.length), [clears, attack]);
  const jobs = useMemo((): ChainJob[] => {
    const job = (key: string, attempts: readonly BattleAttempt[]): ChainJob => ({ key, attempts, sources, slot, circuit, players: false, brief: true }), alone = (id: string, a: Attack) => job(id, [{ ...newAttempt(), ...a, id: "a" }]);
    return [alone(OWN, attack), ...rivals.map((r) => alone(r.id, r.attack)), ...swaps.flatMap(({ clear, ways }) => [job(clear.id, clear.attempts), ...ways.map((w, i) => job(`${clear.id} ${i}`, w))])];
  }, [attack, rivals, swaps, sources, slot, circuit]);
  const { answers, busy } = useChainResults(jobs);

  const ranked = [{ id: OWN, attack }, ...rivals].flatMap((r) => { const damage = chainOf(answers.get(r.id))?.played.steps[0]?.damage; return damage == null ? [] : [{ id: r.id, perTicket: damage / r.attack.tickets }]; });
  const { sorted, place } = placeOf(ranked, OWN), of = new Map(rivals.map((r) => [r.id, r])), top = sorted[0]?.perTicket || 1;
  const teams = sorted.find((r) => of.get(r.id)?.sameTeam), own = sorted.find((r) => r.id === OWN);
  const list = sorted.filter((r, i) => i < SHOWN || r.id === OWN || r === teams);
  const found = swaps.flatMap(({ clear, ways }) => {
    const now = chainOf(answers.get(clear.id))?.played;
    if (!now) return [];
    const best = ways.flatMap((attempts, i) => { const played = chainOf(answers.get(`${clear.id} ${i}`))?.played; return played ? [{ attempts, result: clearResult(attempts, played) }] : []; }).sort((a, b) => compareClears(a.result, b.result))[0];
    return best ? [{ clear, was: clearResult(clear.attempts, now), ...best }] : [];
  }).sort((a, b) => compareClears(a.result, a.was) - compareClears(b.result, b.was));
  const better = found.filter((f) => compareClears(f.result, f.was) < 0 && f.result.kind !== "stands").length;
  if (!rivals.length && !swaps.length) return null;

  const change = own && teams && teams.perTicket > 0 ? Math.round((own.perTicket / teams.perTicket - 1) * 100) : null;
  return (
    <details className="rivals" open={unfolded || shown} onToggle={(e) => { if (!unfolded) setShown(opened = e.currentTarget.open); }}>
      <summary><strong>{!own ? "Comparing…" : rivals.length ? `${nth(place)} of ${sorted.length} on C${circuit} at ${investment}` : `The first on C${circuit} at ${investment}`}</strong>
        <small>{[change !== null && (change === 0 ? "as good as this team's best" : `${Math.abs(change)}% ${change > 0 ? "over" : "under"} this team's best`), better > 0 && `improves ${count(better, "full clear")}`, busy.size > 0 && own && "still comparing…"].filter(Boolean).join(" · ")}</small></summary>
      {rivals.length > 0 && <ol>
        {list.map((r) => {
          const rival = of.get(r.id), text = <><span className="rivals-place">{1 + sorted.filter((x) => x.perTicket > r.perTicket).length}</span><TeamPreview team={[...(rival?.attack ?? attack).team]} catalog={catalog} />
            <span className="rivals-name"><strong>{rival ? rival.name : "This one"}</strong><span className="rivals-bar"><span style={{ width: `${(r.perTicket / top) * 100}%` }} /></span></span>
            <span className="rivals-damage"><strong>{formatDamage(r.perTicket)}</strong><small>per ticket · {count((rival?.attack ?? attack).tickets, "ticket")}</small></span></>;
          return <li key={r.id} className={rival ? "" : "on"}>{rival ? <button type="button" onClick={() => go(rival.open)}>{text}</button> : <div aria-current="true">{text}</div>}</li>;
        })}
      </ol>}
      {found.length > 0 && <>
        <h3 className="rot-heading">In full clears</h3>
        <ul>{found.map(({ clear, was, attempts, result }) => {
          const saves = was.tickets - result.tickets, verdict = compareClears(result, was);
          return (
            <li key={clear.id} className="rivals-clear">
              <span><strong>{clear.name}</strong><small>{was.pattern}, {says(was)}</small></span>
              <span className={verdict < 0 ? "better" : verdict > 0 ? "worse" : ""}><strong>{result.pattern}</strong><small>{verdict ? says(result) : "no change"}{saves !== 0 && `, ${count(Math.abs(saves), "ticket")} ${saves > 0 ? "fewer" : "more"}`}</small></span>
              {onUse && <button type="button" className="ghost-button" onClick={() => go(() => onUse(clear, attempts))}>Open with this one</button>}
            </li>
          );
        })}</ul>
      </>}
      <DevNote>Attacks are compared on fresh enemies with full HP, each at the levels it was made for; damage past an enemy's HP doesn't count. In a full clear it takes the place of one attack by the same team, wherever that works best, and attacks that aren't needed any more are left out.</DevNote>
    </details>
  );
}
