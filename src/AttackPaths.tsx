// Builds & Damage › Rotations › Attack paths: one circuit as a tree of attacks. It shows what each saved attack does next, by tickets and
// HP left, after those picked so far; picking one goes a step deeper (lib/attack-paths.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import { luckNote, percent, ticketPattern } from "./lib/attack-chain";
import { bestOfTeams, knownPath, nextAttack, pathAttempts, pathOptions, sortNext, stepLuck, type NextAttack, type PathOrder } from "./lib/attack-paths";
import type { RotationOption } from "./lib/attempt-play";
import { newAttempt, type BattleAttempt } from "./lib/battle-plan";
import { endsText } from "./lib/chain-ends";
import { chainOf, useChainResults, type ChainAnswer, type ChainJob } from "./lib/chain-results";
import { formatDamage } from "./lib/damage-log";
import type { EnemyHealth } from "./lib/enemy-health";
import type { ChainSources, PlayedAttempts } from "./lib/play-chain";
import { FULL_COLUMN } from "./lib/rotation-variants";
import { DevNote } from "./DevNote";
import { HealthBar } from "./HealthList";
import { count } from "./RotationNotes";
import { fullName, mostOf } from "./RotationVariants";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, PairCatalog } from "./types";

/** Shown at once for each number of tickets, one per team; the others open below them. */
const FIRST = 5;
const START: readonly string[] = [];
/** What was looked at last, which stays when something else is opened in between. */
let last: { challenge: string; slot: number; path: readonly string[] } | null = null;
let lastColumn: number | null = null, lastOrder: PathOrder = "left";

/** "Center 8.2M, sides 3.1M" */
function leftLine([center, ...sides]: readonly EnemyHealth[]): string {
  const of = (e: EnemyHealth) => (e.down ? "down" : e.left ? formatDamage(e.left.mean) : "?"), both = [...new Set(sides.map(of))];
  return [center && `Center ${of(center)}`, both.length && `${sides.length > 1 ? "sides" : "side"} ${both.join(" and ")}`].filter(Boolean).join(", ");
}
const Bars = ({ health }: { health: readonly EnemyHealth[] }) => <span className="path-bars">{health.map((e) => <HealthBar key={e.id} enemy={e.down && e.maxHp ? { ...e, left: { mean: 0, low: 0, high: 0 } } : e} />)}</span>;
function Verdict({ outcome: { kind, chance } }: Pick<NextAttack, "outcome">) {
  return kind === "falls" || kind === "maybe" ? <span className={`clear-badge verdict-${kind === "falls" ? "clears" : "maybe"}`}>{kind === "falls" ? "Clears" : `Clears ${percent(chance)}`}</span> : null;
}

export function AttackPaths({ sources, challenge, slot, circuit, onSelect, catalog, onOpen }: {
  /** Of the leader; null until everything is loaded. Keeps its identity while nothing changed. */ sources: ChainSources | null;
  challenge: GymChallenge; slot: number; circuit: number; onSelect: (slot: number, circuit: number) => void; catalog: PairCatalog;
  /** Opens attacks as a rotation. */ onOpen: (attempts: BattleAttempt[], circuit: number) => void;
}) {
  const [trail, setTrail] = useState(() => ({ slot, keys: last?.challenge === challenge.id && last.slot === slot ? last.path : START, at: last?.path.length ?? 0 }));
  const [picked, setPicked] = useState(lastColumn), [order, setOrder] = useState(lastOrder), [all, setAll] = useState<ReadonlySet<string>>(new Set());
  const leaderType = challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "";
  const options = useMemo(() => pathOptions(sources?.options ?? [], mostOf(catalog)), [sources, catalog]);
  const byKey = useMemo(() => new Map<string, RotationOption>(options.map(({ option }) => [option.key, option])), [options]);
  /** `keys` also has the attacks after the open step, so going back shows which one was picked there. */
  const keys = useMemo(() => (trail.slot === slot ? knownPath(trail.keys, byKey) : START), [trail, slot, byKey]), path = useMemo(() => keys.slice(0, trail.slot === slot ? trail.at : 0), [keys, trail, slot]);
  useEffect(() => { if (sources) last = { challenge: challenge.id, slot, path }; }, [sources, challenge.id, slot, path]);
  const top = useRef<HTMLOListElement>(null);
  function go(next: readonly string[], at = next.length) {
    setTrail({ slot, keys: next, at }); setAll(new Set());
    if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: "start" });
  }

  const circuits = useMemo(() => [...new Set((sources?.exported.battles ?? []).filter((b) => b.slot === slot && b.units.some((u) => u.position === "center")).map((b) => b.circuit))].sort((a, b) => a - b), [sources, slot]);
  const columns = useMemo(() => [...new Set(options.map((o) => o.column))].sort((a, b) => b - a), [options]), column = picked === 0 || columns.includes(picked ?? -1) ? picked! : columns[0] ?? 0;
  const pool = useMemo(() => options.filter((o) => !column || o.column === column).map((o) => o.option), [options, column]), full = fullName(options.flatMap(({ option }) => option.pairIds), catalog);

  /** Everything worked out for these rotations, so that going back or to another branch takes no time. */
  const known = useMemo(() => new Map<string, ChainAnswer>(), [sources]);
  const keyOf = (p: readonly string[]) => `${slot} ${circuit} ${p.join(">")}`;
  const jobs = useMemo((): ChainJob[] => {
    if (!sources || !circuits.includes(circuit)) return [];
    const wanted = [...path.map((_, i) => path.slice(0, i + 1)), ...pool.map((o) => [...path, o.key]), ...(path.length ? pool.map((o) => [o.key]) : [])], found = new Map<string, readonly string[]>();
    for (const p of wanted) if (!known.has(keyOf(p))) found.set(keyOf(p), p);
    return [...found].map(([key, p]) => ({ key, attempts: pathAttempts(p, byKey), sources, slot, circuit, players: false, brief: true }));
  }, [sources, circuits, circuit, slot, path, pool, byKey, known]);
  const { answers, busy, current } = useChainResults(jobs);
  // An answer that is being worked out again can still be the old one.
  if (current) for (const [key, answer] of answers) if (!busy.has(key)) known.set(key, answer);
  const playedOf = (p: readonly string[]): PlayedAttempts | null => chainOf(known.get(keyOf(p)))?.played ?? null;

  const before = path.length ? playedOf(path) : null, over = Boolean(before?.health.every((e) => e.down));
  const ready = !path.length || before !== null, next = !ready || over ? [] : pool.flatMap((option): NextAttack[] => { const played = playedOf([...path, option.key]); return played ? [nextAttack(option, played, before, path.length ? playedOf([option.key]) : null)] : []; });
  const failed = [path, ...pool.map((o) => [...path, o.key])].map((p) => known.get(keyOf(p))).find((a): a is { error: string } => Boolean(a && "error" in a));
  const left = over ? 0 : pool.filter((o) => !known.has(keyOf([...path, o.key]))).length, useful = sortNext(next.filter((n) => !n.useless), order), useless = next.length - useful.length;
  const open = (more: BattleAttempt[] = []) => onOpen([...pathAttempts(path, byKey, true), ...more], circuit);
  const tickets = path.map((key) => byKey.get(key)!.tickets), sum = tickets.reduce<number>((a, b) => a + b, 0);

  return (
    <div className="attack-paths">
      <div className="damage-controls">
        <label className="field"><span>Leader</span>
          <select value={slot} onChange={(e) => onSelect(Number(e.target.value), circuit)}>{challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}</select></label>
        <label className="field"><span>Circuit</span>
          <select value={circuit} onChange={(e) => onSelect(slot, Number(e.target.value))}>{[...new Set([...circuits, circuit])].sort((a, b) => a - b).map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
        <label className="field"><span>Investment</span>
          <select value={column} onChange={(e) => setPicked((lastColumn = Number(e.target.value)))}>{columns.map((c) => <option key={c} value={c}>{c === FULL_COLUMN ? full : `${c}/5`}</option>)}<option value={0}>Any</option></select></label>
        <label className="field"><span>Best first by</span>
          <select value={order} onChange={(e) => setOrder((lastOrder = e.target.value as PathOrder))}><option value="left">HP left</option><option value="rebuff">Rebuff it adds</option><option value="gain">What it gains here</option></select></label>
      </div>
      <DevNote>Each attack is played on what the ones before it leave: HP, stat drops, rebuffs, conditions and Breaks, at the level it was made for and with its own or the gym's gear. Everything is an average over the rolls. "More than on fresh enemies" compares its damage to the center with the same attack as the first one; it isn't shown once the center is down. Another investment only changes which attacks are offered next, not those already picked. Whether the team survives isn't checked.</DevNote>
      {!circuits.includes(circuit) ? sources && <p className="helper">C{circuit} has no enemy stats yet.</p> : <>
        <ol className="path-steps" ref={top} aria-label="Attacks so far">
          <li><button type="button" aria-current={path.length ? undefined : "step"} onClick={() => go(keys, 0)}><strong>Start</strong><small>Nobody has attacked</small></button></li>
          {path.map((key, i) => {
            const option = byKey.get(key)!, played = playedOf(path.slice(0, i + 1));
            return (
              <li key={i}><button type="button" aria-current={i === path.length - 1 ? "step" : undefined} title={option.name} onClick={() => go(keys, i + 1)}>
                <span className="path-team"><TeamPreview team={[...option.pairIds]} catalog={catalog} /><strong>{count(option.tickets, "ticket")}</strong></span>
                {played ? <><Bars health={played.health} /><small>{played.health.every((e) => e.down) ? "Everyone is down" : leftLine(played.health)}</small></> : <small>…</small>}
              </button></li>
            );
          })}
        </ol>
        {path.length > 0 && <div className="path-now">
          <p><strong>{tickets.length > 1 && `${ticketPattern(tickets)}, `}{count(sum, "ticket")} so far</strong> {before && <Verdict outcome={before.outcome} />} {before?.leaves && !over && <small>{((t) => t && `On the enemies now: ${t}`)(endsText({ ...before.leaves, hp: undefined }, leaderType))}</small>}</p>
          <div className="button-row">
            <button type="button" className="ghost-button" onClick={() => open()}>{path.length > 1 ? "Open as a rotation" : "Open this rotation"}</button>
            {!over && <button type="button" className="ghost-button" onClick={() => open([{ ...newAttempt(), tickets: 1 }])}>Try a new attack next</button>}
          </div>
        </div>}
        {failed && <p className="warning" role="alert">{failed.error}</p>}
        <p className="helper" role="status">{left > 0 ? `Working it out… ${left} left` : sources && !pool.length ? "No saved rotations for this leader yet." : ""}</p>
        <div className="path-next">
          {[1, 2, 3].map((n) => {
            const of = useful.filter((x) => x.option.tickets === n), id = `${n}`, isOpen = all.has(id), best = bestOfTeams(of, FIRST), shown = isOpen ? of : best;
            return of.length > 0 && (
              <section key={n}>
                <h3 className="rot-heading">{count(n, "ticket")}</h3>
                <ul>{shown.map((x) => <li key={x.key}><Next next={x} first={!path.length} was={keys[path.length] === x.key} leaderType={leaderType} catalog={catalog} onPick={() => go([...path, x.key])} /></li>)}</ul>
                {of.length > best.length && <button type="button" className="ghost-button" aria-expanded={isOpen} onClick={() => setAll((was) => { const now = new Set(was); if (!now.delete(id)) now.add(id); return now; })}>{isOpen ? "Show fewer" : `${of.length - best.length} more`}</button>}
              </section>
            );
          })}
        </div>
        {left === 0 && useless > 0 && <p className="helper">{useless === 1 ? "1 other attack does" : `${useless} other attacks do`} nothing here.</p>}
      </>}
    </div>
  );
}

function Next({ next: { option, step, health, outcome, adds, gain }, first, was, leaderType, catalog, onPick }: { next: NextAttack; first: boolean; /** It was picked here before going back. */ was: boolean; leaderType: string; catalog: PairCatalog; onPick: () => void }) {
  const change = gain === null ? 0 : Math.round(gain * 100), added = endsText(adds, leaderType), luck = luckNote(stepLuck(step)), down = health.every((e) => e.down);
  return (
    <button type="button" className={`path-attack ${was ? "on" : ""}`} onClick={onPick}>
      <span className="path-team"><TeamPreview team={[...option.pairIds]} catalog={catalog} /><Verdict outcome={outcome} /></span>
      <Bars health={health} />
      {!down && <strong>{leftLine(health)}</strong>}
      <small>{formatDamage(step.damage ?? 0)} damage{Math.abs(change) >= 3 && <>, <span className={change > 0 ? "rot-good" : "rot-bad"}>{Math.abs(change)}% {change > 0 ? "more" : "less"} than on fresh enemies</span></>}</small>
      {added && !down && <small>{first ? "Leaves" : "Adds"} {added}</small>}
      {luck && <small>{luck}</small>}
      {step.notes.map((t) => <small key={t} className="rot-bad">{t}</small>)}
      <small className="path-name">{option.name}</small>
    </button>
  );
}
