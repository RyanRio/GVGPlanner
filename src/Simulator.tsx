// Teams tab › Simulator: a turn-by-turn battle on BattlePlanner's pure session module (engine/battle-session.ts),
// started from a saved team, a member's roster/builds and the circuit's enemies. Every member can use it; saving a
// simulation is for gym members, turning one into a team's calculated estimate is admin-only and preview-first.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionPreview, BattleSession, SessionAction } from "@battleplanner/engine";
import { damageDealt, loadBattleKit, sessionFromReference, startSimulation, type BattleKit, type SimulationStart } from "./lib/battle-engine";
import { startingSyncBuffs } from "./lib/battle-engine-bridge";
import { formatDamage, type CellSummary } from "./lib/damage-log";
import { dealtAverage, estimateChange, simulationUnitDamage, type EnemyDealt } from "./lib/simulation-estimates";
import { damageDistribution, rollStats } from "./lib/damage-distribution";
import { DamageFigure } from "./DamageFigure";
import {
  deleteSimulation, fetchSimulationReference, fetchSimulations, saveCalculatedEstimate, saveSimulation,
  type CalculatedEstimate, type SavedSimulation,
} from "./lib/simulations-data";
import { teamDamage, type EarlierDamage } from "./lib/team-planning";
import { RecordedVsCalculated } from "./RecordedVsCalculated";
import { ProtectionList, TeamSetupControls, useTeamSetup, type TeamSetupProps } from "./TeamSetup";

const fmt = (n: number) => Math.round(n).toLocaleString();
const range = (r: readonly [number, number] | null | undefined) => (r ? `${fmt(r[0])}–${fmt(r[1])}` : "—");
/** A turn's average damage over all enemies it hit (sum of each enemy's mean roll; no HP cap). */
const turnAverage = (turn: BattleSession["history"][number]) => turn.perEnemy.reduce((sum, hit) =>
  sum + (hit.rolls?.length ? hit.rolls.reduce((s, r) => s + r.damage, 0) / hit.rolls.length : (hit.range[0] + hit.range[1]) / 2), 0);

type Started = Omit<SimulationStart, "session"> | { imported: true; labels: Record<string, string>; data: SimulationStart["data"] };

export default function Simulator(props: TeamSetupProps & {
  cells: CellSummary[]; earlier?: EarlierDamage[]; calculated: CalculatedEstimate[]; isAdmin: boolean; isGuest: boolean; onEstimatesChanged: () => Promise<void>;
}) {
  const setup = useTeamSetup(props);
  const [opponents, setOpponents] = useState<1 | 2 | 3>(3);
  const [session, setSession] = useState<BattleSession | null>(null);
  const [started, setStarted] = useState<Started | null>(null);
  const [kit, setKit] = useState<BattleKit | null>(null);
  const [preview, setPreview] = useState<ActionPreview | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [observed, setObserved] = useState("");
  const [duration, setDuration] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SavedSimulation[]>([]);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [simName, setSimName] = useState("");
  const [estimatePlan, setEstimatePlan] = useState<{ text: string; changed: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { team, slots, battle, center, side, tickets, ticketTable, enemySetup, circuit, gear } = setup;
  // The selected circuit can change elsewhere on the page while a battle runs; the battle keeps the one it started with.
  const [startedCircuit, setStartedCircuit] = useState<number | null>(null);
  const battleCircuit = session && startedCircuit !== null ? startedCircuit : circuit;

  async function reloadSaved() {
    try { setSaved(await fetchSimulations(props.challenge.id, props.slot)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  useEffect(() => { void reloadSaved(); }, [props.challenge.id, props.slot]);

  const run = async (work: () => Promise<void> | void) => {
    setBusy(true);
    try { await work(); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const change = (next: (s: BattleSession) => BattleSession) => run(() => { if (session) { setSession(next(session)); setPreview(null); setSavedId(null); setEstimatePlan(null); } });

  async function start() {
    await run(async () => {
      if (!slots || !center || !battle) throw new Error(`C${circuit} has no enemy stats for this leader yet.`);
      const [result, k] = await Promise.all([
        startSimulation({ slots, center, side, battle, opponentCount: opponents, setup: enemySetup, tickets, ticketTable, gear }),
        loadBattleKit(),
      ]);
      const { session: s, ...rest } = result;
      setKit(k); setSession(s); setStartedCircuit(circuit); setStarted(rest); setPreview(null); setSavedId(null); setEstimatePlan(null);
      setSimName(`${team?.name ?? "Team"} · C${circuit} · ${tickets} tkt`);
    });
  }
  async function importReference(file: File) {
    await run(async () => {
      const [s, k] = await Promise.all([sessionFromReference(JSON.parse(await file.text())), loadBattleKit()]);
      setKit(k); setSession(s);
      setStarted({ imported: true, labels: Object.fromEntries(s.builds.map((b) => [b.pair.id, b.pair.displayName])), data: k.manifest });
      setStartedCircuit(circuit); setPreview(null); setSavedId(null); setEstimatePlan(null); setSimName(file.name.replace(/\.json$/i, "").slice(0, 80));
    });
  }
  async function openSaved(sim: SavedSimulation) {
    await run(async () => {
      const [s, k] = await Promise.all([fetchSimulationReference(sim.id).then(sessionFromReference), loadBattleKit()]);
      setKit(k); setSession(s);
      setStarted({ imported: true, labels: Object.fromEntries(s.builds.map((b) => [b.pair.id, b.pair.displayName])), data: k.manifest });
      setStartedCircuit(sim.circuit); setPreview(null); setSavedId(sim.id); setEstimatePlan(null); setSimName(sim.name);
    });
  }

  const labelOf = (pairId: string) => started?.labels[pairId] ?? session?.builds.find((b) => b.pair.id === pairId)?.pair.displayName ?? pairId;
  // Average of the rolls (quartiles on demand), capped at each enemy's max HP; see damage-distribution.ts.
  const dealt = useMemo(() => (session ? damageDealt(session) : null), [session]);
  const perEnemy: EnemyDealt[] = session ? session.enemies.map((e) => {
    const d = dealt?.perEnemy[e.id];
    return { enemyId: e.id, label: e.label, min: d?.min ?? 0, max: d?.max ?? 0, maxHp: e.maxHp ?? null, mean: d?.mean ?? 0, p25: d?.p25 ?? 0, p50: d?.p50 ?? 0, p75: d?.p75 ?? 0 };
  }) : [];
  const unitDamage = simulationUnitDamage(perEnemy);
  const recorded = team ? teamDamage(team, props.cells, props.earlier)[tickets] : undefined;
  const calculated = team ? props.calculated.find((c) => c.teamId === team.id && c.leaderSlot === props.slot && c.circuit === battleCircuit && c.tickets === tickets) : undefined;
  const imported = started && "imported" in started;
  // The engine targets the selected enemy, or the first one still on the field.
  const targetId = session && kit ? (() => { try { return kit.engine.selectedEnemy(session).id; } catch { return null; } })() : null;
  const actorLabel = (id: string) => session?.enemies.find((e) => e.id === id) ? "" : labelOf(id);

  function choose(action: SessionAction) {
    void run(() => {
      if (!session || !kit) return;
      const p = kit.engine.previewAction(session, action);
      setPreview(p); setPicked(kit.engine.defaultSelection(p)); setObserved(""); setDuration(""); setNote("");
    });
  }
  function toggleOutcome(id: string, group: string | undefined, on: boolean) {
    if (!preview) return;
    const sameGroup = group ? new Set(preview.outcomes.filter((o) => o.group === group).map((o) => o.id)) : new Set<string>();
    setPicked((prev) => on ? [...prev.filter((x) => !sameGroup.has(x)), id] : prev.filter((x) => x !== id));
  }
  function commit() {
    if (!kit || !preview) return;
    change((s) => kit.engine.commitAction(s, preview, {
      selected: picked, observedDamage: observed === "" ? null : Number(observed), durationSeconds: duration === "" ? 0 : Number(duration), note,
    }));
  }
  function exportReference() {
    if (!kit || !session) return;
    const blob = new Blob([JSON.stringify(kit.engine.toReference(session), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(simName || "battle").replace(/[^\w.-]+/g, "_")}.battle-reference.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  async function save() {
    await run(async () => {
      if (!kit || !session || !team) throw new Error("Start a battle from a team first.");
      const id = await saveSimulation({
        challengeId: props.challenge.id, leaderSlot: props.slot, circuit: battleCircuit, teamId: team.id,
        memberId: setup.memberSlug ? props.access.memberIds.get(setup.memberSlug) ?? null : null, pairIds: setup.pairChoice, tickets,
        name: simName.trim().slice(0, 80), perEnemy, totalMax: perEnemy.reduce((sum, e) => sum + e.max, 0),
        battlePlannerCommit: kit.manifest.battlePlannerCommit, dataVersion: kit.manifest.dataVersion, reference: kit.engine.toReference(session),
      });
      setSavedId(id);
      await reloadSaved();
    });
  }
  function planEstimate() {
    if (!team) return;
    setEstimatePlan(estimateChange(`${team.name}, C${battleCircuit}, ${tickets} ticket${tickets > 1 ? "s" : ""}`, calculated ? { center: calculated.center, side: calculated.side } : null, unitDamage));
  }
  async function applyEstimate() {
    await run(async () => {
      if (!team) return;
      await saveCalculatedEstimate({ teamId: team.id, challengeId: props.challenge.id, leaderSlot: props.slot, circuit: battleCircuit, tickets }, unitDamage, savedId);
      setEstimatePlan(null);
      await props.onEstimatesChanged();
    });
  }

  const memberName = (rosterMemberId: string | null) => props.members.find((m) => props.access.memberIds.get(m.id) === rosterMemberId)?.displayName;

  if (!setup.attackTeams.length) return <p className="empty-state">Save a three-pair team first; the simulator starts from a saved team.</p>;

  return (
    <div className="step-body simulator">
      <p className="helper">
        Play a battle turn by turn with BattlePlanner's engine: pick each action, tick the procs that happened, and the next action uses the resulting state.
        Damage is calculated per enemy; recorded runs (Damage Log) stay the source of truth.
      </p>
      {!session && (
        <>
          <TeamSetupControls setup={setup} showUnit={false} extra={
            <label className="field"><span>Enemies</span>
              <select value={opponents} onChange={(e) => setOpponents(Number(e.target.value) as 1 | 2 | 3)}>
                <option value={3}>Center + 2 sides</option><option value={2}>Center + 1 side</option><option value={1}>Center only</option>
              </select></label>} />
          <div className="button-row">
            <button className="primary-button" type="button" disabled={busy || !slots || !center} onClick={() => void start()}>Start battle</button>
            <button className="ghost-button" type="button" onClick={() => fileInput.current?.click()}>Import battle reference…</button>
            <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importReference(f); e.target.value = ""; }} />
          </div>
          {!center && <p className="warning">C{circuit} has no enemy stats for this leader yet.</p>}
          {saved.length > 0 && (
            <section className="saved-simulations">
              <h3>Saved simulations for this leader</h3>
              <ul>
                {saved.map((sim) => (
                  <li key={sim.id}>
                    <button className="link-button inline" type="button" onClick={() => void openSaved(sim)}>{sim.name || "Untitled"}</button>
                    <small> C{sim.circuit} · {sim.tickets} tkt · {sim.perEnemy.map((e) => `${e.label} ${formatDamage(dealtAverage(e))}${e.mean === undefined ? " (max roll)" : " avg"}`).join(" · ")} · {new Date(sim.createdAt).toLocaleDateString()}
                      {memberName(sim.memberId) ? ` · ${memberName(sim.memberId)}'s roster` : ""} · data {sim.dataVersion}</small>
                    {(props.isAdmin) && <button className="link-button" type="button" onClick={() => { if (window.confirm(`Delete "${sim.name}"?`)) void run(async () => { await deleteSimulation(sim.id); await reloadSaved(); }); }}>Delete</button>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {error && <p className="warning" role="alert">{error}</p>}

      {session && kit && (
        <>
          <div className="sim-toolbar">
            <div className="sim-state">
              <strong>Action {session.battle.actionIndex + 1}</strong>
              <span>Countdown {session.battle.syncCountdown}</span>
              <span>{session.battle.syncBuffRanks} sync buffs</span>
              <span>Gauge {session.battle.moveGauge}</span>
              <span>{session.battle.elapsedSeconds}s</span>
              {session.battle.fields.filter((f) => f.remainingActions === null || f.remainingActions > 0).map((f) => <span key={f.kind + f.id} className="badge muted-badge">{f.id}</span>)}
            </div>
            <div className="button-row">
              <label className="field inline-field"><span>Tickets</span>
                <select value={setup.tickets} onChange={(e) => {
                  const t = Number(e.target.value) as 1 | 2 | 3;
                  void run(() => { setSession(kit.engine.changeStartingSyncBuffs(session, startingSyncBuffs(ticketTable, t))); setup.setTickets(t); setPreview(null); setSavedId(null); });
                }}>{[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
              <button className="ghost-button" type="button" disabled={!session.history.length} onClick={() => change((s) => kit.engine.undo(s))}>Undo</button>
              <button className="ghost-button" type="button" onClick={exportReference}>Export reference</button>
              <button className="ghost-button" type="button" onClick={() => { setSession(null); setStarted(null); setPreview(null); }}>New battle</button>
            </div>
          </div>
          {imported && <p className="helper">Imported battle: saved and compared as {team?.name ?? "the selected team"}, C{battleCircuit}, {tickets} tickets (the selection above the battle).</p>}

          <div className="sim-enemies">
            {session.enemies.map((e) => {
              const targeted = !e.fainted && targetId === e.id;
              const d = dealt?.perEnemy[e.id];
              const pct = e.maxHp && d ? Math.min(100, (d.mean / e.maxHp) * 100) : 0;
              return (
                <article key={e.id} className={`sim-card enemy ${e.fainted ? "fainted" : ""} ${targeted ? "targeted" : ""}`}>
                  <header>
                    <label className="inline-check"><input type="radio" name="sim-target" checked={targeted} disabled={e.fainted}
                      onChange={() => change((s) => kit.engine.setTarget(s, e.id))} />{e.label}</label>
                    <button className="link-button" type="button" onClick={() => change((s) => kit.engine.toggleFainted(s, e.id))}>{e.fainted ? "Back on field" : "Fainted"}</button>
                  </header>
                  <div className="sim-dealt">Dealt {d ? <DamageFigure stats={d} format={fmt} /> : "—"}{e.maxHp ? <span> / {fmt(e.maxHp)} HP</span> : null}</div>
                  {e.maxHp ? <div className="hp-bar" title="Average roll" aria-label={`${Math.round(pct)}% of max HP (average roll)`}><span style={{ width: `${pct}%` }} /></div> : null}
                  <small>Def {e.defenseRank} · Sp. Def {e.specialDefenseRank}{Object.entries(e.typeRebuffRanks).filter(([, v]) => v).map(([, v]) => ` · rebuff ${v}`).join("")}</small>
                  {e.conditions.length > 0 && (
                    <div className="chip-row">{e.conditions.map((c) => (
                      <span key={c} className="badge">{c} <button className="chip-x" type="button" aria-label={`Clear ${c}`} onClick={() => change((s) => kit.engine.clearEnemyCondition(s, e.id, c))}>×</button></span>
                    ))}</div>
                  )}
                </article>
              );
            })}
          </div>

          <div className="sim-allies">
            {session.builds.map(({ pair }) => {
              const ps = session.battle.pairStates[pair.id];
              const forms = [...new Set([pair.baseForm, ...(pair.forms ?? []).map((f) => f.name)].filter((f): f is string => Boolean(f)))];
              const actions = session.actions.filter((a) => a.actorPairId === pair.id);
              return (
                <article key={pair.id} className="sim-card ally">
                  <header><strong>{labelOf(pair.id)}</strong></header>
                  <small>
                    Atk {ps?.attackRank ?? 0} · Sp. Atk {ps?.specialAttackRank ?? 0} · Crit {ps?.criticalRateRank ?? 0}
                    {ps?.physicalMovesUpNext ? ` · Phys Next +${ps.physicalMovesUpNext}%` : ""}{ps?.specialMovesUpNext ? ` · Spec Next +${ps.specialMovesUpNext}%` : ""}
                    {ps?.syncMoveUpNext ? ` · Sync Next +${ps.syncMoveUpNext}%` : ""}{ps?.superEffectiveUpNext ? " · SE Next" : ""}
                    {ps?.statusConditions?.length ? ` · ${ps.statusConditions.join(", ")}` : ""}
                  </small>
                  <div className="sim-ally-events">
                    <label className="field inline-field"><span>HP %</span>
                      <input type="number" min={1} max={100} defaultValue={ps?.currentHPPercent ?? 100} key={`${pair.id}-${session.history.length}`}
                        onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v <= 100 && v !== (ps?.currentHPPercent ?? 100)) change((s) => kit.engine.recordHp(s, pair.id, v)); }} /></label>
                    {forms.length > 1 && (
                      <label className="field inline-field"><span>Form</span>
                        <select value={ps?.form ?? pair.baseForm ?? forms[0]} onChange={(e) => change((s) => kit.engine.recordForm(s, pair.id, e.target.value))}>
                          {forms.map((f) => <option key={f} value={f}>{f}</option>)}
                        </select></label>
                    )}
                  </div>
                  <div className="sim-actions">
                    {actions.map((a) => {
                      const left = a.maximumUses ? ps?.remainingUses?.[a.id.split("@")[0]!] ?? a.maximumUses : null;
                      return (
                        <button key={a.id} type="button" className={`ghost-button ${preview?.action.id === a.id && preview.action.actorPairId === a.actorPairId ? "active" : ""}`}
                          disabled={busy} onClick={() => choose(a)}>
                          {a.label}<small>{a.gaugeCost ? ` ${a.gaugeCost}▮` : ""}{left !== null ? ` · ${left}/${a.maximumUses} MP` : ""}</small>
                        </button>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>

          {preview && (
            <section className="sim-preview">
              <h3>{labelOf(preview.action.actorPairId)}: {preview.action.label}</h3>
              {preview.across ? (
                <table className="data-table compact">
                  <thead><tr><th>Enemy</th><th className="num">Damage (avg)</th><th>Result</th></tr></thead>
                  <tbody>
                    {preview.across.perEnemy.map((hit) => {
                      const exact = hit.evaluation.exact && !(started && "unmodelled" in started && started.unmodelled.length);
                      return (
                        <tr key={hit.targetId}>
                          <td>{session.enemies.find((e) => e.id === hit.targetId)?.label ?? hit.targetId}</td>
                          <td className="num"><DamageFigure stats={rollStats(hit.rolls.map((r) => r.damage))} format={fmt} /></td>
                          <td><span className={`exact-badge ${exact ? "exact" : hit.evaluation.exact ? "partial" : "inexact"}`}>{exact ? "exact" : hit.evaluation.exact ? "enemy effects not modelled" : "not exact"}</span></td>
                        </tr>
                      );
                    })}
                    {preview.across.perEnemy.length > 1 && <tr><th>Total</th><td className="num"><DamageFigure format={fmt}
                      stats={damageDistribution(preview.across.perEnemy.map((h) => ({ enemyId: h.targetId, rolls: h.rolls.map((r) => r.damage) }))).total} /></td><td></td></tr>}
                  </tbody>
                </table>
              ) : <p className="helper">No damage: {preview.hitIds.length ? `reaches ${preview.hitIds.map((id) => session.enemies.find((e) => e.id === id)?.label ?? id).join(", ")}` : "affects the team"}.</p>}
              {preview.damage && (
                <details>
                  <summary>Assumptions and trace (selected target)</summary>
                  <div className="damage-details">
                    <ul>{preview.damage.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
                    {preview.damage.warnings.length > 0 && <ul>{preview.damage.warnings.map((w, i) => <li key={i} className="warning">{w.message}</li>)}</ul>}
                    <ol className="trace">{preview.damage.damage.trace.map((t, i) => <li key={i}><span>{t.label}</span> <code>{t.operation}</code> {t.input.toLocaleString()} → {t.output.toLocaleString()}</li>)}</ol>
                  </div>
                </details>
              )}
              {preview.outcomes.length > 0 && (
                <fieldset className="sim-outcomes">
                  <legend>What happened</legend>
                  {preview.outcomes.map((o) => (
                    <label key={o.id} className="inline-check">
                      <input type="checkbox" checked={!o.optional || picked.includes(o.id)} disabled={!o.optional}
                        onChange={(e) => toggleOutcome(o.id, o.group, e.target.checked)} />
                      {o.label}{o.group ? <small className="muted-text"> (one of a random pick)</small> : null}{!o.optional ? <small className="muted-text"> (certain)</small> : null}
                    </label>
                  ))}
                </fieldset>
              )}
              <div className="sim-commit">
                <label className="field"><span>Observed damage (optional)</span><input type="number" min={0} value={observed} onChange={(e) => setObserved(e.target.value)} /></label>
                <label className="field"><span>Duration s (optional)</span><input type="number" min={0} step={0.1} value={duration} onChange={(e) => setDuration(e.target.value)} /></label>
                <label className="field"><span>Note</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
              </div>
              <div className="button-row">
                <button className="primary-button" type="button" disabled={busy} onClick={commit}>Commit action</button>
                <button className="ghost-button" type="button" onClick={() => setPreview(null)}>Cancel</button>
              </div>
            </section>
          )}

          <section className="sim-log">
            <h3>Battle log</h3>
            {session.history.length ? (
              <ol>
                {session.history.map((turn, i) => (
                  <li key={i}>
                    <strong>{actorLabel(turn.action.actorPairId)}</strong> {turn.action.label}
                    {turn.targetId ? ` → ${session.enemies.find((e) => e.id === turn.targetId)?.label ?? turn.targetId}` : ""}
                    {turn.range ? ` · avg ${fmt(turnAverage(turn))} (${range(turn.range)})` : ""}
                    {turn.perEnemy.length > 1 ? ` (${turn.perEnemy.map((p) => `${session.enemies.find((e) => e.id === p.targetId)?.label ?? p.targetId} ${range(p.range)}`).join(", ")})` : ""}
                    {turn.observedDamage !== null ? ` · observed ${fmt(turn.observedDamage)}` : ""}
                    {turn.outcomes.length ? <small> · {turn.outcomes.join("; ")}</small> : null}
                    {turn.note ? <small> · {turn.note}</small> : null}
                  </li>
                ))}
              </ol>
            ) : <p className="helper">No actions yet: pick a move above.</p>}
          </section>

          <div className="damage-compare">
            <div>
              <RecordedVsCalculated tickets={tickets} recorded={recorded} calculated={calculated} />
              <div className="helper sim-so-far">This simulation so far (average of the damage rolls, capped at each enemy's HP): center {formatDamage(unitDamage.center)}{perEnemy.length > 1 ? ` · per side ${formatDamage(unitDamage.side)}` : ""}
                {dealt && dealt.total.max > 0 ? <> · all enemies <DamageFigure stats={dealt.total} format={formatDamage} /></> : null}</div>
              {!props.isGuest && (
                <div className="sim-save">
                  <label className="field"><span>Name</span><input value={simName} maxLength={80} onChange={(e) => setSimName(e.target.value)} /></label>
                  <button className="ghost-button" type="button" disabled={busy || !session.history.length || Boolean(savedId) || !team} onClick={() => void save()}>{savedId ? "Saved" : "Save simulation"}</button>
                </div>
              )}
              {props.isAdmin && team && (
                <div className="sim-estimate">
                  {!estimatePlan ? (
                    <button className="ghost-button" type="button" disabled={!savedId || busy} title={savedId ? "" : "Save the simulation first"} onClick={planEstimate}>Use as calculated estimate…</button>
                  ) : (
                    <>
                      <p className="helper">Preview: {estimatePlan.text} Recorded runs and the manual estimate are not changed.</p>
                      <div className="button-row">
                        <button className="primary-button" type="button" disabled={!estimatePlan.changed || busy} onClick={() => void applyEstimate()}>Apply</button>
                        <button className="ghost-button" type="button" onClick={() => setEstimatePlan(null)}>Cancel</button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
            <div>
              {started && !("imported" in started) && <ProtectionList protections={started.protections} />}
              <strong>Assumptions</strong>
              <ul>
                {started && !("imported" in started) ? started.assumptions.map((a, i) => <li key={i}>{a}</li>)
                  : <li>Imported battle: builds and starting state come from the reference; enemy passives are not re-read from the challenge.</li>}
                {started && !("imported" in started) && started.gridProblems.map((g, i) => <li key={`g${i}`} className="warning">Grid: {g}</li>)}
              </ul>
              <small className="muted-text">BattlePlanner data {started?.data.dataVersion}{started?.data.battlePlannerCommit ? ` (${started.data.battlePlannerCommit})` : ""}, game data {started?.data.gameDataVersion ?? "?"}.</small>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
