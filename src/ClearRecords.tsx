// Records: the cheapest known clear of every battle in a Gym Battle, from other gyms' videos and our own reports.
import { useEffect, useMemo, useRef, useState } from "react";
import { battleRule } from "./lib/battle-plan";
import { fetchBattleWorkspace } from "./lib/battle-plan-data";
import {
  battleKey, bestClears, circuitTotals, gearText, MAX_RUNS, newRun, ownClear, recordIssues, recordTickets, runDamage, UNKNOWN_PAIR,
  type BattleBest, type ClearRecord, type RecordInput, type RecordRun,
} from "./lib/clear-records";
import { deleteClearRecord, fetchClearRecords, saveClearRecord } from "./lib/clear-records-data";
import { formatDamage, positions, summarizeChallenge, type CellSummary } from "./lib/damage-log";
import { fetchChallengeList } from "./lib/gvg-data";
import { shortLabel } from "./lib/pair-label";
import { filterPairs, NO_FILTER } from "./lib/roster-edit";
import { PairTile } from "./PairTile";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, PairCatalog } from "./types";

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Battle = { slot: number; circuit: number };

export default function ClearRecords({ catalog, startWith, profileId, isAdmin }: {
  catalog: PairCatalog;
  /** The Gym Battle being planned: shown when no battle has records yet. */
  startWith: string | null;
  profileId: string;
  isAdmin: boolean;
}) {
  const [challenges, setChallenges] = useState<GymChallenge[] | null>(null);
  /** undefined while loading; null where the database has no records table. */
  const [records, setRecords] = useState<ClearRecord[] | null | undefined>(undefined);
  const [challengeId, setChallengeId] = useState("");
  const [cells, setCells] = useState<{ challengeId: string; list: CellSummary[] } | null>(null);
  const [selected, setSelected] = useState<Battle | null>(null);
  const [editing, setEditing] = useState<{ record: RecordInput; id: string | null } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    Promise.all([fetchChallengeList(), fetchClearRecords()]).then(([list, found]) => {
      if (!live) return;
      const newest = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setChallenges(newest);
      setRecords(found);
      setChallengeId((newest.find((c) => found?.some((r) => r.challengeId === c.id)) ?? newest.find((c) => c.id === startWith) ?? newest[0])?.id ?? "");
    }).catch((e) => { if (live) { setError(messageOf(e)); setRecords([]); setChallenges([]); } });
    return () => { live = false; };
  }, []);

  const challenge = challenges?.find((c) => c.id === challengeId);
  useEffect(() => {
    if (!challenge) return;
    let live = true;
    fetchBattleWorkspace(challenge)
      .then(({ plan, reports }) => { if (live) setCells({ challengeId: challenge.id, list: summarizeChallenge(challenge, plan, reports) }); })
      .catch((e) => { if (live) setError(`Our own clears: ${messageOf(e)}`); });
    return () => { live = false; };
  }, [challenge]);

  const own = cells?.challengeId === challengeId ? cells.list : [];
  const battles = useMemo(() => bestClears((records ?? []).filter((r) => r.challengeId === challengeId), own), [records, challengeId, own]);
  if (records === undefined || !challenges) return <section className="panel"><p className="empty-state">Loading records…</p></section>;
  if (records === null) return <section className="panel"><h2>Records</h2><p className="empty-state">This database doesn't store other gyms' records yet.</p></section>;

  const slots = challenge?.leaders.map((l) => l.slotNumber).sort((a, b) => a - b) ?? [];
  const lastCircuit = Math.max(0, ...[...battles.keys()].map((k) => Number(k.split(":")[1])));
  const leaderOf = (slot: number) => challenge?.leaders.find((l) => l.slotNumber === slot);
  const current = selected && battles.get(battleKey(selected.slot, selected.circuit));

  async function reload() { setRecords(await fetchClearRecords()); }
  function start(battle: Battle | null) {
    setEditing({ id: null, record: {
      challengeId, leaderSlot: battle?.slot ?? slots[0] ?? 1, circuit: battle?.circuit ?? 1, gym: "", cleared: true,
      runs: [newRun()], gear: { move: null, sync: null, seen: false }, video: "", note: "",
    } });
  }
  async function remove(record: ClearRecord) {
    if (!window.confirm(`Delete ${record.gym}'s record of this battle?`)) return;
    setError("");
    try { await deleteClearRecord(record.id); await reload(); } catch (e) { setError(messageOf(e)); }
  }

  return (
    <>
      <section className="panel">
        <div className="panel-header">
          <div>
            <p className="section-kicker">Ours and other gyms'</p>
            <h2>Records</h2>
            <p className="helper">The fewest tickets anyone on record needed to clear each battle. Choose a battle to see the teams.</p>
          </div>
          <button type="button" className="primary-button" disabled={!challenge} onClick={() => start(selected)}>Add a record</button>
        </div>
        <label className="field record-challenge"><span>Gym Battle</span>
          <select value={challengeId} onChange={(e) => { setChallengeId(e.target.value); setSelected(null); setError(""); }}>
            {challenges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        {error && <p className="warning">{error}</p>}
        {lastCircuit > 0 ? (
          <div className="catalog-table-wrap">
            <table className="catalog-table data-table record-table">
              <thead><tr><th>Circuit</th>{slots.map((s) => <th key={s}>{leaderOf(s)?.leaderName}<small>{leaderOf(s)?.weaknessType}</small></th>)}<th className="num">All leaders</th></tr></thead>
              <tbody>
                {Array.from({ length: lastCircuit }, (_, i) => i + 1).map((circuit) => {
                  const total = circuitTotals(battles, slots, circuit);
                  return (
                    <tr key={circuit}>
                      <th scope="row">C{circuit}</th>
                      {slots.map((slot) => {
                        const battle = battles.get(battleKey(slot, circuit)), on = selected?.slot === slot && selected.circuit === circuit;
                        return <td key={slot}>{battle ? <BestCell battle={battle} on={on} label={`${leaderOf(slot)?.leaderName} circuit ${circuit}`} onClick={() => setSelected(on ? null : { slot, circuit })} /> : <span className="muted-text">—</span>}</td>;
                      })}
                      <td className="num"><strong>{total.best ?? "—"}</strong>{total.ours !== null && <small>ours {total.ours}</small>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="empty-state">Nobody has a clear on record for this Gym Battle yet.</p>}
      </section>

      {challenge && selected && current && (
        <section className="panel" aria-label="Chosen battle">
          <div className="panel-header">
            <div>
              <p className="section-kicker">{battleRule(challenge, selected.circuit, selected.slot)}</p>
              <h2>{leaderOf(selected.slot)?.leaderName} · C{selected.circuit}</h2>
            </div>
            <button type="button" className="ghost-button" onClick={() => setSelected(null)}>Close</button>
          </div>
          <div className="record-list">
            {current.records.map((r) => (
              <article key={r.id} className="record-card">
                <header>
                  <h3>{r.gym}</h3>
                  <strong>{clearText(r)}</strong>
                  <span className="muted-text">{gearText(r.gear)}</span>
                  {r.video && <a href={r.video} target="_blank" rel="noreferrer">Video</a>}
                </header>
                <RunList runs={r.runs} catalog={catalog} />
                {r.note && <p className="helper">{r.note}</p>}
                <div className="button-row">
                  <button type="button" className="ghost-button" onClick={() => setEditing({ record: r, id: r.id })}>Edit</button>
                  {(isAdmin || r.createdBy === profileId) && <button type="button" className="ghost-button" onClick={() => void remove(r)}>Delete</button>}
                </div>
              </article>
            ))}
            <OurCard cell={own.find((c) => c.leaderSlot === selected.slot && c.circuit === selected.circuit)} catalog={catalog} />
          </div>
        </section>
      )}
      {editing && challenge && (
        <RecordDialog key={editing.id ?? "new"} {...editing} challenge={challenge} catalog={catalog} onClose={() => setEditing(null)}
          onSaved={async (r) => { setEditing(null); setSelected({ slot: r.leaderSlot, circuit: r.circuit }); await reload().catch((e) => setError(messageOf(e))); }} />
      )}
    </>
  );
}

function clearText(r: ClearRecord) {
  const tickets = recordTickets(r);
  const known = tickets === null ? "tickets unknown" : count(tickets, "ticket");
  return r.cleared === true ? `Cleared, ${known}` : r.cleared === false ? `Not cleared, ${known}` : `Partly seen, ${known}`;
}

function BestCell({ battle: { best, ours, records }, on, label, onClick }: { battle: BattleBest; on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className={`record-cell ${on ? "on" : ""}`} aria-pressed={on} onClick={onClick}
      aria-label={`${label}: ${best ? `${count(best.tickets, "ticket")}, ${best.gym ?? "ours"}` : "no full clear on record"}`}>
      {best ? <><strong>{best.tickets}</strong><small>{best.gym ?? "ours"}</small></> : <><strong>?</strong><small>{count(records.length, "part")}</small></>}
      {ours && best?.gym && <small>ours {ours.tickets}</small>}
    </button>
  );
}

/** atLeast: an enemy fell in the run, so what it did past that is lost. */
function RunList({ runs, catalog }: { runs: readonly (RecordRun & { atLeast?: boolean })[]; catalog: PairCatalog }) {
  return (
    <ol className="record-runs">
      {runs.map((run, i) => {
        const damage = runDamage(run);
        return (
          <li key={i}>
            <TeamPreview team={run.team} catalog={catalog} />
            <div>
              <strong>{run.tickets === null ? "Tickets unknown" : count(run.tickets, "ticket")}{run.purpose === "setup" ? " · setup" : ""}</strong>
              <span>{run.team.map((id) => (id === UNKNOWN_PAIR ? "unknown pair" : shortLabel(catalog.byId.get(id), id))).join(" + ") || "Team unknown"}</span>
              {damage && <small>{damage.complete && !run.atLeast ? "" : "at least "}{formatDamage(damage.total)} damage ({positions.map((p) => `${p} ${formatDamage(run.damage?.[p] ?? null)}`).join(", ")})</small>}
              {run.score !== null && <small>Score {run.score.toLocaleString()}</small>}
              {run.rotation && <small className="record-rotation">{run.rotation}</small>}
              {run.note && <small>{run.note}</small>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function OurCard({ cell, catalog }: { cell: CellSummary | undefined; catalog: PairCatalog }) {
  if (!cell) return null;
  const clear = ownClear(cell);
  return (
    <article className="record-card ours">
      <header><h3>Our gym</h3><strong>{clear ? "Cleared" : "Not cleared"}, {count(cell.ticketsSpent, "ticket")}</strong><span className="muted-text">from our reports</span></header>
      <RunList catalog={catalog} runs={cell.entries.map((e) => ({
        ...newRun(), tickets: e.report.tickets, purpose: e.report.purpose, team: e.report.team, damage: e.damage, atLeast: e.lowerBound, note: e.tentative ? `Tentative: ${e.tentative.text}` : "",
      }))} />
    </article>
  );
}

const asNumber = (text: string) => (text.trim() === "" ? null : Number(text.replace(/,/g, "")));

function RecordDialog({ record: initial, id, challenge, catalog, onClose, onSaved }: {
  record: RecordInput; id: string | null; challenge: GymChallenge; catalog: PairCatalog; onClose: () => void; onSaved: (r: RecordInput) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [record, setRecord] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);
  useEffect(() => { ref.current?.showModal(); }, []);
  const set = (patch: Partial<RecordInput>) => setRecord((r) => ({ ...r, ...patch }));
  const setGear = (patch: Partial<RecordInput["gear"]>) => set({ gear: { ...record.gear, ...patch } });
  const setRun = (i: number, patch: Partial<RecordRun>) => set({ runs: record.runs.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  async function save() {
    const found = recordIssues(record, (p) => catalog.byId.has(p));
    setIssues(found);
    if (found.length) return;
    setBusy(true);
    try { await saveClearRecord(record, id); await onSaved(record); } catch (e) { setIssues([messageOf(e)]); setBusy(false); }
  }

  return (
    <dialog ref={ref} className="gauntlet-dialog record-dialog" aria-label={id ? "Edit record" : "Add a record"} onClose={onClose}>
      <h2>{id ? "Edit record" : "Add a record"}</h2>
      <p className="helper">{challenge.name}. Add every run the gym used on this battle, in order.</p>
      <div className="record-form">
        <label className="field"><span>Gym</span><input value={record.gym} maxLength={60} onChange={(e) => set({ gym: e.target.value })} /></label>
        <label className="field"><span>Leader</span>
          <select value={record.leaderSlot} onChange={(e) => set({ leaderSlot: Number(e.target.value) })}>
            {challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} ({l.weaknessType})</option>)}
          </select>
        </label>
        <label className="field"><span>Circuit</span><input type="number" min={1} max={60} value={record.circuit || ""} onChange={(e) => set({ circuit: Number(e.target.value) })} /></label>
        <label className="field"><span>Result</span>
          <select value={String(record.cleared)} onChange={(e) => set({ cleared: e.target.value === "null" ? null : e.target.value === "true" })}>
            <option value="true">Cleared, every run listed</option><option value="false">Not cleared</option><option value="null">Only some runs seen</option>
          </select>
        </label>
        <label className="field"><span>Move damage from gear (%)</span><input type="number" min={0} max={100} value={record.gear.move ?? ""} onChange={(e) => setGear({ move: asNumber(e.target.value) })} /></label>
        <label className="field"><span>Sync damage from gear (%)</span><input type="number" min={0} max={100} value={record.gear.sync ?? ""} onChange={(e) => setGear({ sync: asNumber(e.target.value) })} /></label>
        <label className="record-check"><input type="checkbox" checked={record.gear.seen} onChange={(e) => setGear({ seen: e.target.checked })} /> Gear is shown in the source, not an estimate</label>
        <label className="field span"><span>Video link</span><input type="url" value={record.video} maxLength={300} placeholder="https://" onChange={(e) => set({ video: e.target.value.trim() })} /></label>
        <label className="field span"><span>Note</span><input value={record.note} maxLength={1000} onChange={(e) => set({ note: e.target.value })} /></label>
      </div>
      {record.runs.map((run, i) => (
        <fieldset key={i} className="record-run-form">
          <legend>Run {i + 1}</legend>
          <div className="record-form">
            <label className="field"><span>Tickets</span>
              <select value={run.tickets ?? ""} onChange={(e) => setRun(i, { tickets: asNumber(e.target.value) })}>
                <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option><option value="">Unknown</option>
              </select>
            </label>
            <label className="field"><span>Purpose</span>
              <select value={run.purpose} onChange={(e) => setRun(i, { purpose: e.target.value as RecordRun["purpose"] })}><option value="attack">Attack</option><option value="setup">Setup</option></select>
            </label>
          </div>
          <TeamPick team={run.team} catalog={catalog} onChange={(team) => setRun(i, { team })} />
          <div className="record-form three">
            {positions.map((p) => (
              <label key={p} className="field"><span>Damage {p}</span>
                <input inputMode="numeric" value={run.damage?.[p] ?? ""} onChange={(e) => {
                  const damage = { center: null, left: null, right: null, ...run.damage, [p]: asNumber(e.target.value.replace(/\D/g, "")) };
                  setRun(i, { damage: positions.every((x) => damage[x] === null) ? null : damage });
                }} />
              </label>
            ))}
          </div>
          <label className="field"><span>Move order</span><textarea rows={2} value={run.rotation} onChange={(e) => setRun(i, { rotation: e.target.value })} /></label>
          {record.runs.length > 1 && <button type="button" className="ghost-button" onClick={() => set({ runs: record.runs.filter((_, j) => j !== i) })}>Remove run {i + 1}</button>}
        </fieldset>
      ))}
      {record.runs.length < MAX_RUNS && <button type="button" className="ghost-button" onClick={() => set({ runs: [...record.runs, newRun()] })}>Add a run</button>}
      {issues.map((text) => <p key={text} className="warning">{text}</p>)}
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save record"}</button>
        <button type="button" className="ghost-button" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </dialog>
  );
}

function TeamPick({ team, catalog, onChange }: { team: string[]; catalog: PairCatalog; onChange: (team: string[]) => void }) {
  const [query, setQuery] = useState("");
  const hits = useMemo(() => (query.trim() ? filterPairs(catalog.byId.values(), { ...NO_FILTER, query }, new Map(), new Map()).filter((p) => !team.includes(p.pairId)).slice(0, 6) : []), [query, catalog, team]);
  const add = (id: string) => { onChange([...team, id]); setQuery(""); };
  return (
    <div className="record-team">
      <div className="chip-row">
        {team.map((id, i) => {
          const name = id === UNKNOWN_PAIR ? "Unknown pair" : catalog.byId.get(id)?.label ?? id;
          return <button key={i} type="button" className="chip on" aria-label={`Remove ${name}`} onClick={() => onChange(team.filter((_, j) => j !== i))}>{name} ×</button>;
        })}
        {team.length < 3 && <button type="button" className="chip" onClick={() => add(UNKNOWN_PAIR)}>+ Unknown pair</button>}
      </div>
      {team.length < 3 && <label className="field"><span>Add pair {team.length + 1}</span><input type="search" value={query} placeholder="Trainer, Pokémon, outfit…" onChange={(e) => setQuery(e.target.value)} /></label>}
      {hits.length > 0 && <ul className="pair-tiles">{hits.map((p) => <li key={p.pairId}><PairTile pair={p} detail={p.type} onClick={() => add(p.pairId)} /></li>)}</ul>}
      {query.trim() && !hits.length && <p className="helper">No pairs match.</p>}
    </div>
  );
}
