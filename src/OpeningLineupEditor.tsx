import type { BattlePlan, OpeningStep } from "./lib/battle-plan";
import { emptyStrategy } from "./lib/battle-plan";
import type { TeamTemplate } from "./lib/team-planning";
import type { GymChallenge, ImportedMember } from "./types";
import { fieldTeam, typesLabel } from "./lib/team-planning";
import { stepLabel } from "../shared/opening-lineup.mjs";

const newStep = (): OpeningStep => ({
  id: crypto.randomUUID(), name: "", circuits: [], leaderSlots: [], crew: [], day: 1, ticketsPerClear: null, othersHelp: false, notes: "",
});
const toggle = (list: number[], n: number) => (list.includes(n) ? list.filter((x) => x !== n) : [...list, n].sort((a, b) => a - b));

/**
 * Opening lineup: early circuits played as group efforts by fixed crews. The bot counts a crew
 * member's run on any battle in their step as lineup work. Edits go into the plan draft; Save plan
 * stores them.
 */
export function OpeningLineupEditor({ challenge, plan, members, templates, readOnly, onChange }: {
  challenge: GymChallenge;
  plan: BattlePlan;
  members: ImportedMember[];
  templates: TeamTemplate[];
  readOnly: boolean;
  onChange: (plan: BattlePlan, summary: string) => void;
}) {
  const steps = plan.strategy?.opening ?? [];
  const leaderName = (slot: number) => challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ?? `Leader ${slot}`;
  const memberName = (id: string) => members.find((m) => m.id === id)?.displayName ?? id;
  // Crews run setup and cheer teams as well as attack teams; group them by purpose.
  const teamGroups = ([["attack", "Attack teams"], ["setup", "Setup teams"], ["cheer", "Cheer teams"]] as const).map(([purpose, label]) => ({
    label,
    teams: templates.filter((t) => t.purpose === purpose).sort((a, b) => typesLabel(a).localeCompare(typesLabel(b)) || a.name.localeCompare(b.name)),
  }));
  const circuits = Array.from({ length: Math.min(plan.circuitCount, 15) }, (_, i) => i + 1);

  function save(next: OpeningStep[], summary = "Opening lineup updated. Save plan to keep it.") {
    onChange({ ...plan, strategy: { ...(plan.strategy ?? emptyStrategy()), opening: next } }, summary);
  }
  const update = (id: string, patch: Partial<OpeningStep>) => save(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const move = (index: number, by: number) => {
    const next = [...steps];
    const [item] = next.splice(index, 1);
    next.splice(Math.max(0, Math.min(next.length, index + by)), 0, item);
    save(next);
  };

  return (
    <details className="subpanel opening-lineup" open={steps.length > 0 || undefined}>
      <summary><strong>Opening lineup</strong> <span className="helper">{steps.length ? `${steps.length} step${steps.length > 1 ? "s" : ""}` : "Early circuits as group efforts"}</span></summary>
      <p className="helper">
        Battles in a step are group efforts by its crew, top step first: when a battle is in two steps, the second crew takes over once the first can't continue.
        A crew member's run on any battle in their step counts as lineup work when reported.
      </p>
      {steps.map((st, index) => (
        <article className="opening-step" key={st.id}>
          <header>
            <span className="attempt-index">{index + 1}</span>
            <input aria-label={`Step ${index + 1} name`} value={st.name} disabled={readOnly} placeholder="e.g. C1 · first hour" maxLength={60}
              onChange={(e) => update(st.id, { name: e.target.value })} />
            <small>{stepLabel({ ...st, name: "" }, leaderName)}</small>
            {!readOnly && (
              <span className="button-row">
                <button type="button" className="ghost-button" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Move up">↑</button>
                <button type="button" className="ghost-button" disabled={index === steps.length - 1} onClick={() => move(index, 1)} aria-label="Move down">↓</button>
                <button type="button" className="ghost-button danger" onClick={() => save(steps.filter((s) => s.id !== st.id))}>Remove</button>
              </span>
            )}
          </header>
          <div className="chip-row" role="group" aria-label="Circuits">
            <span className="chip-label">Circuits</span>
            {circuits.map((c) => (
              <button type="button" key={c} disabled={readOnly} className={`chip ${st.circuits.includes(c) ? "on" : ""}`} aria-pressed={st.circuits.includes(c)}
                onClick={() => update(st.id, { circuits: toggle(st.circuits, c) })}>C{c}</button>
            ))}
          </div>
          <div className="chip-row" role="group" aria-label="Leaders">
            <span className="chip-label">Leaders</span>
            <button type="button" disabled={readOnly} className={`chip ${st.leaderSlots.length === 0 ? "on" : ""}`} onClick={() => update(st.id, { leaderSlots: [] })}>All</button>
            {challenge.leaders.map((l) => (
              <button type="button" key={l.slotNumber} disabled={readOnly} className={`chip ${st.leaderSlots.includes(l.slotNumber) ? "on" : ""}`} aria-pressed={st.leaderSlots.includes(l.slotNumber)}
                onClick={() => update(st.id, { leaderSlots: toggle(st.leaderSlots, l.slotNumber) })}>{l.leaderName}</button>
            ))}
          </div>
          <div className="crew-list">
            {st.crew.map((c, ci) => {
              const member = members.find((m) => m.id === c.memberId);
              return (
                <div className="crew-row" key={`${c.memberId}-${ci}`}>
                  <select aria-label="Crew member" value={c.memberId} disabled={readOnly}
                    onChange={(e) => update(st.id, { crew: st.crew.map((x, j) => (j === ci ? { ...x, memberId: e.target.value } : x)) })}>
                    {!member && <option value={c.memberId}>{c.memberId} (inactive)</option>}
                    {members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                  </select>
                  <span className="crew-teams">
                    {c.teamIds.map((id) => {
                      const t = templates.find((x) => x.id === id);
                      const owned = t && member ? fieldTeam(t, member).status === "full" : true;
                      return (
                        <span className={`badge ${owned ? "" : "warn-badge"}`} key={id} title={owned ? "" : "Not all pairs are in this player's imported roster"}>
                          {t?.name ?? "Deleted team"}{!owned && " ⚠"}
                          {!readOnly && <button type="button" className="inline-link" aria-label="Remove team"
                            onClick={() => update(st.id, { crew: st.crew.map((x, j) => (j === ci ? { ...x, teamIds: x.teamIds.filter((y) => y !== id) } : x)) })}>×</button>}
                        </span>
                      );
                    })}
                    {!readOnly && (
                      <select aria-label="Add team" value="" onChange={(e) => e.target.value && update(st.id, { crew: st.crew.map((x, j) => (j === ci ? { ...x, teamIds: [...x.teamIds, e.target.value] } : x)) })}>
                        <option value="">{c.teamIds.length ? "+ team" : "Any owned team · add…"}</option>
                        {teamGroups.map((g) => {
                          const options = g.teams.filter((t) => !c.teamIds.includes(t.id));
                          return options.length > 0 && (
                            <optgroup key={g.label} label={g.label}>
                              {options.map((t) => (
                                <option key={t.id} value={t.id}>{typesLabel(t)} · {t.name}{member && fieldTeam(t, member).status === "full" ? " ✓" : ""}</option>
                              ))}
                            </optgroup>
                          );
                        })}
                      </select>
                    )}
                  </span>
                  {!readOnly && <button type="button" className="ghost-button" onClick={() => update(st.id, { crew: st.crew.filter((_, j) => j !== ci) })}>Remove</button>}
                </div>
              );
            })}
            {!readOnly && (
              <select aria-label="Add crew member" value="" onChange={(e) => e.target.value && update(st.id, { crew: [...st.crew, { memberId: e.target.value, teamIds: [] }] })}>
                <option value="">+ Add crew member</option>
                {members.filter((m) => !st.crew.some((c) => c.memberId === m.id)).map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
              </select>
            )}
          </div>
          <div className="opening-options">
            <label className="field"><span>From day</span>
              <select value={st.day ?? ""} disabled={readOnly} onChange={(e) => update(st.id, { day: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Any day</option>
                {[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>Day {d}</option>)}
              </select>
            </label>
            <label className="field"><span>Tickets per clear</span>
              <select value={st.ticketsPerClear ?? ""} disabled={readOnly} onChange={(e) => update(st.id, { ticketsPerClear: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Use damage data</option>
                {[1, 2, 3].map((t) => <option key={t} value={t}>{t} ticket{t > 1 ? "s" : ""}</option>)}
              </select>
            </label>
            <label className="inline-check"><input type="checkbox" checked={st.othersHelp} disabled={readOnly} onChange={(e) => update(st.id, { othersHelp: e.target.checked })} />Others may help once the crew can't continue</label>
            <label className="field span-2"><span>Notes</span>
              <input value={st.notes} disabled={readOnly} placeholder="Timing, order…" onChange={(e) => update(st.id, { notes: e.target.value })} />
            </label>
          </div>
          {st.crew.length > 0 && <p className="helper crew-summary">{st.crew.map((c) => memberName(c.memberId)).join(", ")}</p>}
        </article>
      ))}
      {!readOnly && <button type="button" className="ghost-button" onClick={() => save([...steps, newStep()])}>Add step</button>}
    </details>
  );
}
