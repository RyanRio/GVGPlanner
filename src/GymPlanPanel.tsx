// "Plan battles by tickets" in Players & Tickets (lib/gym-plan.ts). A proposal only: it goes into the draft when asked to, and the draft
// is saved like any other change.
import { useEffect, useMemo, useRef, useState } from "react";
import { percent } from "./lib/attack-chain";
import { goalCircuit, planSchedule, type BattlePlan, type BattleReport } from "./lib/battle-plan";
import { MOST_GEAR } from "./lib/chain-gear";
import { battleKey, CLEARS, type Cheers } from "./lib/clear-table";
import type { CellSummary } from "./lib/damage-log";
import { runGymPlan, stillFits, toFill, withGymPlan, type GymPlanChoice, type GymPlanResult } from "./lib/gym-plan-runs";
import type { PlannedBattle } from "./lib/gym-plan";
import type { ChainSources } from "./lib/play-chain";
import { reportedAttacks, reportedDamage } from "./lib/reported-rotations";
import { DevNote } from "./DevNote";
import { count } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, PairCatalog } from "./types";

const GEAR = [0, 15, 30, 36, MOST_GEAR];

export function GymPlanPanel({ sources, plan, reports, cells, availableDays, fromDay, challenge, catalog, memberName, disabled, onSelect, onApply }: {
  /** By leader; null until everything is loaded. */ sources: ReadonlyMap<number, ChainSources> | null;
  plan: BattlePlan; reports: BattleReport[]; cells: readonly CellSummary[]; availableDays?: Map<string, number[]>; fromDay: number;
  challenge: GymChallenge; catalog: PairCatalog; memberName: (id: string) => string; disabled: boolean;
  onSelect: (slot: number, circuit: number) => void; onApply: (plan: BattlePlan, message: string) => void;
}) {
  const [open, setOpen] = useState(false), [gear, setGear] = useState(30), [cheers, setCheers] = useState<Cheers>("none"), [replaces, setReplace] = useState<boolean | null>(null), [picked, setThrough] = useState<number | null>(null);
  const [progress, setProgress] = useState(""), [error, setError] = useState(""), [made, setMade] = useState<{ result: GymPlanResult; choice: GymPlanChoice; of: BattlePlan; reports: BattleReport[] } | null>(null);
  const running = useRef<AbortController | null>(null), through = Math.min(picked ?? goalCircuit(plan), plan.circuitCount);
  // Once the event runs, what was planned before is out of date.
  const replace = replaces ?? reports.some((r) => r.status === "completed");
  useEffect(() => () => running.current?.abort(), []);
  const waiting = useMemo(() => (open && sources ? toFill({ sources, plan, reports, availableDays, fromDay }, { through, replace }).battles.length : 0), [open, sources, plan, reports, availableDays, fromDay, through, replace]);
  const leader = (slot: number) => challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ?? `Leader ${slot}`;

  async function work() {
    if (!sources) return;
    const run = (running.current = new AbortController()), choice: GymPlanChoice = { settings: { gear, cheers, level: 5 }, through, replace };
    const reported = new Map([...sources].map(([slot, s]) => [slot, reportedDamage(reportedAttacks(cells.filter((c) => c.leaderSlot === slot), plan, () => s.options),
      (at, c) => { const battle = s.exported.battles.find((b) => b.slot === at && b.circuit === c); return battle ? battleKey(battle) : `${c}`; })]));
    setMade(null); setError(""); setProgress("Getting ready…");
    const show = (result: GymPlanResult) => { if (!run.signal.aborted) setMade({ result, choice, of: plan, reports }); };
    try { show(await runGymPlan({ sources, plan, reports, reported, availableDays, fromDay }, choice, run.signal, setProgress, show)); }
    catch (e) { if (!run.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (running.current === run) { running.current = null; setProgress(""); } }
  }

  const outcome = useMemo(() => {
    if (!made || !sources) return null;
    const { result, changed } = stillFits(made.result, { plan: made.of, reports: made.reports }, { plan, reports });
    const next = withGymPlan(plan, result, { sources, settings: made.choice.settings });
    const { days } = planSchedule(next, reports, { leaderSlots: challenge.leaders.map((l) => l.slotNumber), fromDay, availableDays });
    const ids = result.plan.battles.flatMap((b) => next.cells.find((c) => c.leaderSlot === b.slot && c.circuit === b.circuit)!.attempts.filter((a) => !result.attacked.has(a.id)).map((a) => days.get(a.id)));
    return { next, changed, battles: result.plan.battles.length, noDay: ids.filter((d) => !d?.day && d?.reason !== "unplanned").length, behind: ids.filter((d) => d?.reason === "unplanned").length, lastDay: Math.max(0, ...ids.map((d) => d?.day ?? 0)) };
  }, [made, sources, plan, reports, challenge.leaders, fromDay, availableDays]);
  const done = made?.result.plan;

  return (
    <details className="subpanel gym-plan" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Plan battles by tickets</summary>
      <p className="helper">Fills battles with the fewest tickets. With the same tickets, players who can do less later go first.</p>
      <DevNote>
        Circuit by circuit, with the saved rotations of each leader, everyone's own levels and builds (else the gym's, else the rotation's), and the gear they recorded or reported a rotation with, else the moves gear set here. A battle counts as cleared from {percent(CLEARS)} on.
        A player needs the exact pairs of a rotation. Attacks are spread over the circuits by each player's days and daily limit. When tickets run out, it starts over with the tickets of the players who were missing counted as worth more, and keeps the plan that gets further.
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
        {progress ? <button type="button" className="ghost-button" onClick={() => running.current?.abort()}>Stop</button>
          : <button type="button" className="primary-button" disabled={!sources || !waiting} onClick={() => void work()}>Plan {count(waiting, "battle")}</button>}
        <span className="helper" role="status">{progress || (!sources ? "Loading…" : !waiting ? "Nothing to plan up to this circuit." : "")}</span>
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
      {done && outcome && <>
        <p><strong>{done.stops === null ? `${count(done.battles.length, "battle")} with ${count(done.battles.reduce((s, b) => s + b.tickets, 0), "ticket")}` : `Tickets run out at C${done.stops}`}</strong>
          {done.stops !== null && <> · {count(done.battles.length, "battle")} with {count(done.battles.reduce((s, b) => s + b.tickets, 0), "ticket")}</>}
          {outcome.lastDay > 0 && ` · done on day ${outcome.lastDay}`}{outcome.noDay > 0 && <span className="suggestion-over"> · {count(outcome.noDay, "attack")} without a day</span>}</p>
        {outcome.noDay > 0 && <p className="helper">Seven days are too short for all of them. More attacks per player per day (Battle Plan, Event settings) or a lower circuit here helps.</p>}
        {outcome.behind > 0 && <p className="helper">{count(outcome.behind, "attack")} wait{outcome.behind === 1 ? "s" : ""} for an earlier circuit of the same leader that has nothing planned.</p>}
        <Gaps gaps={done.gaps} leader={leader} />
        <div className="button-row">
          <button type="button" className="primary-button" disabled={disabled || !outcome.battles} onClick={() => { running.current?.abort(); onApply(outcome.next, `Planned ${count(outcome.battles, "battle")}. Review, then Save plan.`); setMade(null); }}>Put in the battle plan</button>
          {outcome.changed.length > 0 && <span className="helper">{outcome.changed.map((b) => `${leader(b.slot)} C${b.circuit}`).join(", ")} changed since and {outcome.changed.length === 1 ? "stays as it is" : "stay as they are"}.</span>}
        </div>
        <ol className="clear-lines">{[...new Set(done.battles.map((b) => b.circuit))].map((circuit) => (
          <li key={circuit} className="clear-line">
            <header><h4>C{circuit}</h4><strong>{count(done.battles.filter((b) => b.circuit === circuit).reduce((s, b) => s + b.tickets, 0), "ticket")}</strong></header>
            <ul>{done.battles.filter((b) => b.circuit === circuit).map((b) => <li key={b.slot}><Battle battle={b} result={made.result} catalog={catalog} name={leader(b.slot)} memberName={memberName} onSelect={() => onSelect(b.slot, b.circuit)} /></li>)}</ul>
          </li>))}</ol>
        <h4>Tickets per player</h4>
        <p className="gym-plan-spent">{made.result.players.filter((p) => p.tickets > 0).sort((a, b) => (done.spent.get(b.id) ?? 0) - (done.spent.get(a.id) ?? 0)).map((p) => <span key={p.id} className="badge">{memberName(p.id)} {done.spent.get(p.id) ?? 0} of {p.tickets}</span>)}</p>
      </>}
    </details>
  );
}

function Gaps({ gaps, leader }: { gaps: GymPlanResult["plan"]["gaps"]; leader: (slot: number) => string }) {
  const never = new Map<number, number[]>(), short = gaps.filter((g) => g.why === "tickets");
  for (const g of gaps) if (g.why === "never") never.set(g.slot, [...(never.get(g.slot) ?? []), g.circuit]);
  return <>
    {short.length > 0 && <p className="warning">Not enough tickets left for {short.map((g) => `${leader(g.slot)} C${g.circuit}`).join(", ")}.</p>}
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
