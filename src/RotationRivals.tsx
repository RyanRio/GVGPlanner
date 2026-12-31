// Under a single attack in the rotation window, also while it is edited and before it is saved: how it does next to the attacks and full
// clears that are saved for the same battle and investment (lib/rotation-rivals.ts).
import { useMemo } from "react";
import type { AttackChain } from "./lib/attack-chains-data";
import { newAttempt, type BattleAttempt } from "./lib/battle-plan";
import { chainOf, useChainResults, type ChainJob } from "./lib/chain-results";
import { formatDamage } from "./lib/damage-log";
import type { ChainSources } from "./lib/play-chain";
import { bestTrial, clearResult, compareClears, helps, placeOf, trialsOf, type Attack, type ClearResult, type NamedAttack } from "./lib/rotation-rivals";
import { DevNote } from "./DevNote";
import { count } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { PairCatalog } from "./types";

export interface RivalAttack extends NamedAttack { sameTeam: boolean; open: () => void }
const OWN = "own";
/** How many attacks are listed; the open one is always among them. */
const SHOWN = 5;
const nth = (n: number) => `${n}${{ one: "st", two: "nd", few: "rd", other: "th", zero: "th", many: "th" }[new Intl.PluralRules("en-US", { type: "ordinal" }).select(n)]}`;
const KIND = { falls: "clears", maybe: "may clear", stands: "doesn't clear", unknown: "not known" } as const;
const says = (r: ClearResult) => `${KIND[r.kind]}${r.kind === "stands" ? `, ${formatDamage(r.left)} left` : ""}`;

export function RotationRivals({ attack, slot, circuit, investment, rivals, saved, clears, sources, catalog, onOpen, go, onUse }: {
  /** The open one as it is now; keeps its identity while nothing changed. */ attack: Attack; slot: number; circuit: number; /** "3/5" */ investment: string;
  rivals: readonly RivalAttack[]; /** All single attacks for this leader and investment. */ saved: readonly NamedAttack[]; /** Those of every circuit. */ clears: readonly AttackChain[]; sources: ChainSources; catalog: PairCatalog;
  /** Only one line, which opens the rest; null: all of it. */ onOpen: (() => void) | null;
  /** Leaves what is open first. */ go: (then: () => void) => void; /** Opens a full clear with the attack in it as a new one; null: not theirs to make. */ onUse: ((clear: AttackChain, attempts: BattleAttempt[]) => void) | null;
}) {
  const swaps = useMemo(() => clears.map((clear) => ({ clear, trials: trialsOf(clear.attempts, attack, saved) })).filter((s) => s.trials.length)
    .sort((a, b) => Math.abs(a.clear.circuit - circuit) - Math.abs(b.clear.circuit - circuit)), [clears, attack, saved, circuit]);
  const jobs = useMemo((): ChainJob[] => {
    const job = (key: string, attempts: readonly BattleAttempt[], on = circuit): ChainJob => ({ key, attempts, sources, slot, circuit: on, players: false, brief: true }), alone = (id: string, a: Attack) => job(id, [{ ...newAttempt(), ...a, id: "a" }]);
    const inClears = swaps.flatMap(({ clear, trials }) => [
      { late: false, job: job(clear.id, clear.attempts, clear.circuit) },
      ...trials.flatMap((t, i) => [{ late: Boolean(t.also), job: job(`${clear.id} ${i}`, t.attempts, clear.circuit) }, ...(t.also ? [{ late: true, job: job(`${clear.id} without ${t.also.id}`, t.also.without, clear.circuit) }] : [])]),
    ]);
    const all = [alone(OWN, attack), ...rivals.map((r) => alone(r.id, r.attack)), ...[false, true].flatMap((late) => inClears.filter((x) => x.late === late).map((x) => x.job))];
    return [...new Map(all.map((j) => [j.key, j])).values()];
  }, [attack, rivals, swaps, sources, slot, circuit]);
  const { answers, busy } = useChainResults(jobs), playedOf = (key: string) => chainOf(answers.get(key))?.played;

  const ranked = [{ id: OWN, attack }, ...rivals].flatMap((r) => { const damage = playedOf(r.id)?.steps[0]?.damage; return damage == null ? [] : [{ id: r.id, perTicket: damage / r.attack.tickets }]; });
  const { sorted, place } = placeOf(ranked, OWN), of = new Map(rivals.map((r) => [r.id, r])), top = sorted[0]?.perTicket || 1;
  const teams = sorted.find((r) => of.get(r.id)?.sameTeam), own = sorted.find((r) => r.id === OWN);
  const list = sorted.filter((r, i) => i < SHOWN || r.id === OWN || r === teams);
  const found = swaps.flatMap(({ clear, trials }) => {
    const now = playedOf(clear.id), was = now && clearResult(clear.attempts, now);
    const best = was && bestTrial(trials.flatMap((t, i) => {
      const played = playedOf(`${clear.id} ${i}`), without = t.also && playedOf(`${clear.id} without ${t.also.id}`);
      return !played || (t.also && !without) ? [] : [{ ...t, result: clearResult(t.attempts, played), without: without ? clearResult(t.also!.without, without) : null }];
    }));
    return best ? [{ clear, was, ...best }] : [];
  }).sort((a, b) => a.clear.circuit - b.clear.circuit);
  const good = found.filter((f) => helps(f.result, f.was)), rest = found.filter((f) => !good.includes(f)), circuits = [...new Set(good.map((f) => `C${f.clear.circuit}`))];

  const change = own && teams && teams.perTicket > 0 ? Math.round((own.perTicket / teams.perTicket - 1) * 100) : null;
  const headline = !own ? "Comparing…" : rivals.length ? `${nth(place)} of ${sorted.length} on C${circuit} at ${investment}` : `The first on C${circuit} at ${investment}`;
  const facts = [change !== null && (change === 0 ? "as good as this team's best" : `${Math.abs(change)}% ${change > 0 ? "over" : "under"} this team's best`), good.length > 0 && `improves ${count(good.length, "full clear")} (${circuits.join(", ")})`, busy.size > 0 && own && "still comparing…"].filter(Boolean).join(" · ");
  if (onOpen) return rivals.length || swaps.length ? <button type="button" className="rivals-line" onClick={onOpen}><strong>{headline}</strong><small>{facts}</small></button> : null;

  const row = ({ clear, was, attempts, also, result }: (typeof found)[number]) => {
    const saves = was.tickets - result.tickets, verdict = compareClears(result, was);
    return (
      <li key={clear.id} className="rivals-clear">
        <b>C{clear.circuit}</b>
        <span><strong>{clear.name}</strong><small>{was.pattern}, {says(was)}</small></span>
        <span className={helps(result, was) ? "better" : verdict > 0 ? "worse" : ""}><strong>{result.pattern}</strong><small>{verdict || result.pattern !== was.pattern ? says(result) : "no change"}{!saves && result.pattern !== was.pattern && ", same tickets"}{saves !== 0 && `, ${count(Math.abs(saves), "ticket")} ${saves > 0 ? "fewer" : "more"}`}{also && `, with ${also.name}`}</small></span>
        {onUse && <button type="button" className="ghost-button" onClick={() => go(() => onUse(clear, attempts))}>Open with this one</button>}
      </li>
    );
  };
  return (
    <section className="rivals">
      <strong>{headline}</strong>
      {facts && <p className="helper">{facts}</p>}
      {found.length > 0 && <>
        <h3 className="rot-heading">In full clears</h3>
        {good.length > 0 ? <ul>{good.map(row)}</ul> : !busy.size && <p className="helper">It improves none of this team's full clears.</p>}
        {rest.length > 0 && <details><summary>{good.length ? `${count(rest.length, "other")} it doesn't improve` : `Show ${rest.length === 1 ? "it" : `all ${rest.length}`}`}</summary><ul>{rest.map(row)}</ul></details>}
      </>}
      {rivals.length > 0 && <>
        <h3 className="rot-heading">Damage per ticket on C{circuit}</h3>
        <ol>
        {list.map((r) => {
          const rival = of.get(r.id), text = <><span className="rivals-place">{1 + sorted.filter((x) => x.perTicket > r.perTicket).length}</span><TeamPreview team={[...(rival?.attack ?? attack).team]} catalog={catalog} />
            <span className="rivals-name"><strong>{rival ? rival.name : "This one"}</strong><span className="rivals-bar"><span style={{ width: `${(r.perTicket / top) * 100}%` }} /></span></span>
            <span className="rivals-damage"><strong>{formatDamage(r.perTicket)}</strong><small>{count((rival?.attack ?? attack).tickets, "ticket")}</small></span></>;
          return <li key={r.id} className={rival ? "" : "on"}>{rival ? <button type="button" onClick={() => go(rival.open)}>{text}</button> : <div aria-current="true">{text}</div>}</li>;
        })}
        </ol>
      </>}
      <DevNote>Attacks are compared on fresh enemies with full HP, each at the levels it was made for; damage past an enemy's HP doesn't count. In a full clear, on whichever circuit, it takes the place of one attack by the same team, wherever that works best. Each is also tried with one other attack swapped for a saved one of its team with fewer tickets, which counts only when that swap alone does less. Attacks that aren't needed any more are left out.</DevNote>
    </section>
  );
}
