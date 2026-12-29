// "Plan battles by tickets" in Players & Tickets (lib/gym-plan.ts). A proposal only: it goes into the draft when asked to, and the draft
// is saved like any other change.
import { useEffect, useMemo, useRef, useState } from "react";
import { percent } from "./lib/attack-chain";
import { goalCircuit, planSchedule, type BattlePlan, type BattleReport } from "./lib/battle-plan";
import { MOST_GEAR } from "./lib/chain-gear";
import { battleKey, CLEARS, type Cheers } from "./lib/clear-table";
import type { CellSummary } from "./lib/damage-log";
import { runGymPlan, stillFits, toFill, withGymPlan, type GymPlanChoice, type GymPlanProgress, type GymPlanResult, type GymPlanSetup } from "./lib/gym-plan-runs";
import type { PlannedBattle } from "./lib/gym-plan";
import type { ChainSources } from "./lib/play-chain";
import { reportedAttacks, reportedDamage } from "./lib/reported-rotations";
import { DevNote } from "./DevNote";
import { count } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, PairCatalog } from "./types";

const GEAR = [0, 15, 30, 36, MOST_GEAR];

interface Made { result: GymPlanResult; choice: GymPlanChoice; of: BattlePlan; reports: BattleReport[]; /** Stopped before this battle. */ upTo: { slot: number; circuit: number } | null }
export interface GymPlanWork { progress: GymPlanProgress | null; error: string; made: Made | null; run: (setup: GymPlanSetup, choice: GymPlanChoice) => Promise<void>; stop: () => void; clear: () => void }
/** The work itself, for the page that has the panel, so that it goes on while another tab is open. */
export function useGymPlanWork(challengeId: string): GymPlanWork {
  const [progress, setProgress] = useState<GymPlanProgress | null>(null), [error, setError] = useState(""), [made, setMade] = useState<Made | null>(null);
  const running = useRef<AbortController | null>(null), soFar = useRef<GymPlanResult | null>(null), stop = () => running.current?.abort();
  useEffect(() => () => { running.current?.abort(); running.current = null; setProgress(null); setMade(null); setError(""); }, [challengeId]);
  async function run(setup: GymPlanSetup, choice: GymPlanChoice) {
    const own = (running.current = new AbortController()), current = () => running.current === own;
    const show = (result: GymPlanResult, upTo: Made["upTo"] = null) => { if (current()) setMade({ result, choice, of: setup.plan, reports: setup.reports, upTo }); };
    let whole = false;
    soFar.current = null; setMade(null); setError(""); setProgress({ text: "Getting ready", round: 0, done: 0, of: 0, soFar: null });
    try {
      show(await runGymPlan(setup, choice, own.signal, (p) => { if (p.soFar) soFar.current = p.soFar; if (current() && !own.signal.aborted) setProgress(p); }, (result) => { whole = true; if (!own.signal.aborted) show(result); }));
    } catch (e) {
      // What was planned until then can be used, unless there is a whole plan already.
      const part = soFar.current as GymPlanResult | null;
      if (!own.signal.aborted) { if (current()) setError(e instanceof Error ? e.message : String(e)); }
      else if (part && !whole && part.plan.battles.length) show(part, part.battles.find((b) => ![...part.plan.battles, ...part.plan.gaps].some((x) => x.slot === b.slot && x.circuit === b.circuit)) ?? null);
    } finally { if (current()) { running.current = null; setProgress(null); } }
  }
  return { progress, error, made, run, stop, clear: () => setMade(null) };
}

export function GymPlanPanel({ work: { progress, error, made, run, stop, clear }, sources, plan, reports, cells, availableDays, fromDay, challenge, catalog, memberName, disabled, onSelect, onApply }: {
  work: GymPlanWork;
  /** By leader; null until everything is loaded. */ sources: ReadonlyMap<number, ChainSources> | null;
  plan: BattlePlan; reports: BattleReport[]; cells: readonly CellSummary[]; availableDays?: Map<string, number[]>; fromDay: number;
  challenge: GymChallenge; catalog: PairCatalog; memberName: (id: string) => string; disabled: boolean;
  onSelect: (slot: number, circuit: number) => void; onApply: (plan: BattlePlan, message: string) => void;
}) {
  const [open, setOpen] = useState(Boolean(progress || made)), [gear, setGear] = useState(30), [cheers, setCheers] = useState<Cheers>("none"), [replaces, setReplace] = useState<boolean | null>(null), [picked, setThrough] = useState<number | null>(null);
  const through = Math.min(picked ?? goalCircuit(plan), plan.circuitCount);
  // Once the event runs, what was planned before is out of date.
  const replace = replaces ?? reports.some((r) => r.status === "completed");
  const waiting = useMemo(() => (open && sources ? toFill({ sources, plan, reports, availableDays, fromDay }, { through, replace }).battles.length : 0), [open, sources, plan, reports, availableDays, fromDay, through, replace]);
  const leader = (slot: number) => challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ?? `Leader ${slot}`;

  function start() {
    if (!sources) return;
    const reported = new Map([...sources].map(([slot, s]) => [slot, reportedDamage(reportedAttacks(cells.filter((c) => c.leaderSlot === slot), plan, () => s.options),
      (at, c) => { const battle = s.exported.battles.find((b) => b.slot === at && b.circuit === c); return battle ? battleKey(battle) : `${c}`; })]));
    void run({ sources, plan, reports, reported, availableDays, fromDay }, { settings: { gear, cheers, level: 5 }, through, replace });
  }

  const outcome = useMemo(() => {
    if (!made || !sources) return null;
    const { result, changed } = stillFits(made.result, { plan: made.of, reports: made.reports }, { plan, reports });
    const next = withGymPlan(plan, result, { sources, settings: made.choice.settings });
    const { days } = planSchedule(next, reports, { leaderSlots: challenge.leaders.map((l) => l.slotNumber), fromDay, availableDays });
    const ids = result.plan.battles.flatMap((b) => next.cells.find((c) => c.leaderSlot === b.slot && c.circuit === b.circuit)!.attempts.filter((a) => !result.attacked.has(a.id)).map((a) => days.get(a.id)));
    const daysOf = new Map(result.plan.battles.map((b) => b.circuit).map((c) => [c, next.cells.filter((x) => x.circuit === c).flatMap((x) => x.attempts.filter((a) => !result.attacked.has(a.id)).flatMap((a) => days.get(a.id)?.day ?? []))]));
    return { next, changed, daysOf, battles: result.plan.battles.length, noDay: ids.filter((d) => !d?.day && d?.reason !== "unplanned").length, behind: ids.filter((d) => d?.reason === "unplanned").length, lastDay: Math.max(0, ...ids.map((d) => d?.day ?? 0)) };
  }, [made, sources, plan, reports, challenge.leaders, fromDay, availableDays]);
  const done = made?.result.plan, late = done?.gaps.some((g) => g.why === "days");
  const unused = made ? made.result.players.map((p) => ({ ...p, unused: p.tickets - (made.result.plan.spent.get(p.id) ?? 0) })).filter((p) => p.unused > 0) : [];
  // Three tickets an attack is the most.
  const away = made ? made.result.players.filter((p) => p.attacks * 3 < p.tickets) : [];

  return (
    <details className="subpanel gym-plan" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Plan battles by tickets</summary>
      <p className="helper">Fills battles with the fewest tickets. With the same tickets, players who can do less later go first.</p>
      <DevNote>
        Circuit by circuit, with the saved rotations of each leader, everyone's own levels and builds (else the gym's, else the rotation's), and the gear they recorded or reported a rotation with, else the moves gear set here. A battle counts as cleared from {percent(CLEARS)} on.
        A player needs the exact pairs of a rotation. Every attack gets a day within the player's days and daily limit. The days left are shared out over the circuits by the attacks they take, and a circuit goes on longer only where it can't be cleared by then, so a battle can cost a ticket more than it would with unlimited time. When tickets or days run out, it starts over with the tickets of the players who were missing counted as worth more, and keeps the plan that gets further.
        It can miss a cheaper way. Survival isn't checked. Attacks that were reported stay, and a battle that isn't cleared goes on from the HP left. One that somebody is attacking now and those of the opening lineup are left alone.
      </DevNote>
      <div className="damage-controls">
        <label className="field"><span>Through circuit</span>
          <select value={through} onChange={(e) => setThrough(Number(e.target.value))}>{Array.from({ length: plan.circuitCount }, (_, i) => i + 1).map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
        <label className="field"><span>Moves gear, if not recorded</span>
          <select value={gear} onChange={(e) => setGear(Number(e.target.value))}>{GEAR.map((g) => <option key={g} value={g}>{g}%</option>)}</select></label>
        <label className="field"><span>Cheer</span>
          <select value={cheers} onChange={(e) => setCheers(e.target.value as Cheers)}><option value="none">None</option><option value="last">On the last attack</option><option value="all">On every attack</option></select></label>
      </div>
      <label className="inline-check"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Also replace planned attacks nobody made yet, except battles edited by hand</label>
      <div className="button-row">
        {progress ? <button type="button" className="ghost-button" onClick={stop}>Stop</button>
          : <button type="button" className="primary-button" disabled={!sources || !waiting} onClick={start}>Plan {count(waiting, "battle")}</button>}
        {progress ? <label className="gym-plan-progress"><progress aria-label="Battles planned" max={progress.of || 1} value={progress.of ? progress.done : undefined} />
          <span className="helper" role="status">{progress.round > 0 && "Trying to get further, "}{progress.text}{progress.of > 0 && progress.soFar && `, ${progress.done} of ${count(progress.of, "battle")}`}</span></label>
          : <span className="helper" role="status">{!sources ? "Loading…" : !waiting ? "Nothing to plan up to this circuit." : ""}</span>}
      </div>
      {progress && <p className="helper">You can go on using the site. Stop keeps what is planned so far.</p>}
      {error && <p className="warning" role="alert">{error}</p>}
      {done && outcome && <>
        <p><strong>{done.stops === null ? `${count(done.battles.length, "battle")} with ${count(done.battles.reduce((s, b) => s + b.tickets, 0), "ticket")}` : `${late ? "Days" : "Tickets"} run out at C${done.stops}`}</strong>
          {done.stops !== null && <> · {count(done.battles.length, "battle")} with {count(done.battles.reduce((s, b) => s + b.tickets, 0), "ticket")}</>}
          {outcome.lastDay > 0 && ` · done on day ${outcome.lastDay}`}{outcome.noDay > 0 && <span className="suggestion-over"> · {count(outcome.noDay, "attack")} without a day</span>}</p>
        {made?.upTo && <p className="helper">Stopped before {leader(made.upTo.slot)} C{made.upTo.circuit}. Nothing after that is planned.</p>}
        {late && <p className="warning">{count(unused.reduce((s, p) => s + p.unused, 0), "ticket")} of {count(unused.length, "player")} can't be used in time. More attacks per player per day helps (Battle Plan, Event settings).</p>}
        {outcome.noDay > 0 && <p className="helper">Attacks planned earlier, in battles this found nothing for, take up those tickets or days.</p>}
        {away.length > 0 && <p className="warning">Too few days for all their tickets: {away.map((p) => `${memberName(p.id)} (${p.attacks * 3} of ${p.tickets} at most)`).join(", ")}.</p>}
        {outcome.behind > 0 && <p className="helper">{count(outcome.behind, "attack")} wait{outcome.behind === 1 ? "s" : ""} for an earlier circuit of the same leader that has nothing planned.</p>}
        <Gaps gaps={done.gaps} leader={leader} />
        <div className="button-row">
          <button type="button" className="primary-button" disabled={disabled || !outcome.battles} onClick={() => { stop(); onApply(outcome.next, `Planned ${count(outcome.battles, "battle")}. Review, then Save plan.`); clear(); }}>Put in the battle plan</button>
          {outcome.changed.length > 0 && <span className="helper">{outcome.changed.map((b) => `${leader(b.slot)} C${b.circuit}`).join(", ")} changed since and {outcome.changed.length === 1 ? "stays as it is" : "stay as they are"}.</span>}
        </div>
        <ol className="clear-lines">{[...new Set(done.battles.map((b) => b.circuit))].map((circuit) => (
          <li key={circuit} className="clear-line">
            <header><h4>C{circuit}</h4>{outcome.daysOf.get(circuit)?.length ? <span className="helper">{dayRange(outcome.daysOf.get(circuit)!)}</span> : null}<strong>{count(done.battles.filter((b) => b.circuit === circuit).reduce((s, b) => s + b.tickets, 0), "ticket")}</strong></header>
            <ul>{done.battles.filter((b) => b.circuit === circuit).map((b) => <li key={b.slot}><Battle battle={b} result={made.result} catalog={catalog} name={leader(b.slot)} memberName={memberName} onSelect={() => onSelect(b.slot, b.circuit)} /></li>)}</ul>
          </li>))}</ol>
        <h4>Tickets per player</h4>
        <p className="gym-plan-spent">{made.result.players.filter((p) => p.tickets > 0).sort((a, b) => (done.spent.get(b.id) ?? 0) - (done.spent.get(a.id) ?? 0)).map((p) => <span key={p.id} className="badge">{memberName(p.id)} {done.spent.get(p.id) ?? 0} of {p.tickets}</span>)}</p>
      </>}
    </details>
  );
}

const dayRange = (days: number[]) => { const [first, last] = [Math.min(...days), Math.max(...days)]; return first === last ? `Day ${first}` : `Days ${first} to ${last}`; };

function Gaps({ gaps, leader }: { gaps: GymPlanResult["plan"]["gaps"]; leader: (slot: number) => string }) {
  const never = new Map<number, number[]>(), short = gaps.filter((g) => g.why === "tickets"), late = gaps.filter((g) => g.why === "days");
  for (const g of gaps) if (g.why === "never") never.set(g.slot, [...(never.get(g.slot) ?? []), g.circuit]);
  return <>
    {short.length > 0 && <p className="warning">Not enough tickets left for {short.map((g) => `${leader(g.slot)} C${g.circuit}`).join(", ")}.</p>}
    {late.length > 0 && <p className="warning">Not enough days left for {late.map((g) => `${leader(g.slot)} C${g.circuit}`).join(", ")}.</p>}
    {never.size > 0 && <p className="warning">No saved rotation that a member can play clears {[...never].map(([slot, circuits]) => `${leader(slot)} C${circuits.join(", C")}`).join("; ")}. These stay empty.</p>}
  </>;
}

function Battle({ battle: { slot, circuit, picks, chance }, result, catalog, name, memberName, onSelect }: { battle: PlannedBattle; result: GymPlanResult; catalog: PairCatalog; name: string; memberName: (id: string) => string; onSelect: () => void }) {
  const attacks = picks.map((p) => ({ ...p, of: result.pools.get(slot)!.attacks[p.attack]! }));
  return (
    <button type="button" className="clear-way gym-plan-battle" title={attacks.map((a) => a.of.name).join(" → ")} onClick={onSelect} aria-label={`${name} C${circuit}`}>
      <span><strong>{name}</strong>{result.started.has(`${slot}:${circuit}`) && <small> after what was played</small>} <span className="badge">{attacks.map((a) => a.of.tickets).join("-")}</span></span>
      <span className="clear-teams">{attacks.map((a, i) => <span key={i} className="gym-plan-attack"><TeamPreview team={a.of.pairIds} catalog={catalog} /><small>{memberName(a.player)}</small></span>)}</span>
      <span className="clear-needs"><span className="clear-badge verdict-clears">{chance > 0.995 ? "Clears" : `Clears ${percent(chance)}`}</span></span>
    </button>
  );
}
