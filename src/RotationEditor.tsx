// Editing a rotation move by move in the rotation window (RotationWindow.tsx): the enemies, the next moves with the damage they would
// do, and the steps so far in rows, each of which can be changed afterwards. Every change plays the whole rotation again.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActionPreview, BattleSession, SessionAction } from "@battleplanner/engine";
import type { damageDealt, BattleKit } from "./lib/battle-engine";
import { breakName } from "./lib/battle-engine-bridge";
import { isMpTrick, MP_TRICK_TEXT, movesOf, usesLeft } from "./lib/battle-screen";
import { faintLuck, isGamble, luckLine, type EnemyHealth, type FaintCall, type healthOf } from "./lib/enemy-health";
import { formatDamage } from "./lib/damage-log";
import { breaksOn } from "./lib/move-breaks";
import { FINDER_ACTIONS, startFinder, usualActions } from "./lib/rotation-finder";
import { luckText, replayRotation, rewindSession, rotationSteps, turnDamage, withGauge, type RotationStep } from "./lib/rotation-replay";
import { nextPlace, rowRanges, rowSteps, toggleRow, usualRows, type Place } from "./lib/rotation-rows";
import type { TicketCount } from "./lib/team-planning";
import { EnemyTurn, type OnEnemyMove } from "./EnemyTurn";
import { DamageFigure } from "./DamageFigure";
import { HealthBar, HealthFigure, HealthList } from "./HealthList";
import { TeamPreview } from "./TeamPreview";
import type { PairCatalog } from "./types";
import { useStepDrag } from "./useStepDrag";

const fmt = (n: number) => Math.round(n).toLocaleString();
const sum = (values: Record<string, number>) => Object.values(values).reduce((s, v) => s + v, 0);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const message = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e));

export const battleRows = (session: BattleSession) => rowSteps(session, rotationSteps(session).map((s, i) => ({ kind: s.kind, turn: session.history[i]! })));
/** The rows our rule gives this battle, and the enemy attacks lost to flinching. */
export const ruleOf = (session: BattleSession) => usualRows(battleRows(session));

const rank = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);

export interface NewAttack { /** null = the same team. */ teamId: string | null; tickets: TicketCount; cheer: boolean; /** Goes to its builds first. */ builds: boolean }
/** Who attacks next, on what this attack leaves. */
export function NextAttackForm({ number, teams, cheer: before, busy, onStart, onCancel }: {
  number: number; teams: readonly { id: string; name: string }[]; cheer: boolean; busy: boolean; onStart: (attack: NewAttack) => void; onCancel: () => void;
}) {
  const [teamId, setTeamId] = useState("");
  const [tickets, setTickets] = useState<TicketCount>(1);
  const [cheer, setCheer] = useState(before);
  return (
    <div className="next-attack">
      <div className="damage-controls">
        <label className="field"><span>Team</span>
          <select autoFocus value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">Same team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="field"><span>Tickets</span>
          <select value={tickets} onChange={(e) => setTickets(Number(e.target.value) as TicketCount)}>{[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label className="field"><span>Cheer</span>
          <select value={cheer ? "1" : "0"} onChange={(e) => setCheer(e.target.value === "1")}><option value="0">none</option><option value="1">+50% power</option></select></label>
      </div>
      <p className="helper">The enemies keep the damage, stat drops, rebuffs, conditions and Move Breaks from attack {number - 1}. Flinching, fields and the team's boosts are over.</p>
      <div className="button-row">
        <button className="primary-button" type="button" disabled={busy} onClick={() => onStart({ teamId: teamId || null, tickets, cheer, builds: false })}>{busy ? "Loading…" : `Start attack ${number}`}</button>
        <button className="ghost-button" type="button" disabled={busy} onClick={() => onStart({ teamId: teamId || null, tickets, cheer, builds: true })}>Change its builds first</button>
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** The rolls decide whether an enemy is down: the planner says which way the rotation goes on. */
export function FaintChoice({ call, onPick }: { call: FaintCall; onPick: (down: boolean) => void }) {
  const percent = Math.round(call.chance * 100);
  return (
    <fieldset className="faint-choice">
      <legend>{call.label} is down in {percent}% of cases</legend>
      <div className="button-row">
        <button type="button" className={call.picked && call.down ? "primary-button" : "ghost-button"} aria-pressed={call.picked && call.down} onClick={() => onPick(true)}>Go on as if it fainted<small>{percent}% likely</small></button>
        <button type="button" className={call.picked && !call.down ? "primary-button" : "ghost-button"} aria-pressed={call.picked && !call.down} onClick={() => onPick(false)}>Count on it surviving<small>{100 - percent}% likely</small></button>
      </div>
    </fieldset>
  );
}

/** The enemies: what they have left, and which one the next move aims at. */
export function EnemyBars({ health, session, kit, dealt, developer, onTarget, onEvent }: {
  health: readonly EnemyHealth[]; session: BattleSession; kit: BattleKit; dealt: ReturnType<typeof damageDealt> | null; developer: boolean;
  onTarget: (id: string) => void; onEvent: (change: (s: BattleSession) => BattleSession) => void;
}) {
  const { battle, enemies } = session;
  const targetId = (() => { try { return kit.engine.selectedEnemy(session).id; } catch { return null; } })();
  return (
    <div className="rot-enemies">
      {enemies.map((e) => {
        const d = dealt?.perEnemy[e.id];
        const own = health.find((h) => h.id === e.id)!;
        const marks = [e.defenseRank && `Def ${rank(e.defenseRank)}`, e.specialDefenseRank && `Sp. Def ${rank(e.specialDefenseRank)}`,
          ...Object.values(e.typeRebuffRanks).filter(Boolean).map((v) => `Rebuff ${rank(v!)}`)].filter(Boolean);
        return (
          <article key={e.id} className={`rot-enemy ${e.fainted ? "fainted" : ""} ${targetId === e.id && !e.fainted ? "targeted" : ""}`}>
            <button type="button" className="rot-target" aria-pressed={targetId === e.id} disabled={e.fainted} title="Aim the next moves at this enemy" onClick={() => onTarget(e.id)}>
              <strong>{e.label}</strong>
              <HealthFigure enemy={own} />
              <HealthBar enemy={own} />
              {e.maxHp ? <small>left of {formatDamage(e.maxHp)}</small> : null}
            </button>
            <div className="rot-marks">
              {marks.map((m, i) => <small key={i}>{m}</small>)}
              {breaksOn(session, e.id).map((b) => <span key={b} className="badge">{breakName(b)}<button className="chip-x" type="button" aria-label={`${breakName(b)} on ${e.label} has worn off`} title="It has worn off" onClick={() => onEvent((s) => kit.engine.endBreak(s, e.id, b))}>×</button></span>)}
              {e.conditions.map((c) => <span key={c} className="badge">{c}<button className="chip-x" type="button" aria-label={`Clear ${c}`} onClick={() => onEvent((s) => kit.engine.clearEnemyCondition(s, e.id, c))}>×</button></span>)}
              {!e.maxHp && (enemies.length > 1 || e.fainted) && <button className="link-button" type="button" onClick={() => onEvent((s) => kit.engine.toggleFainted(s, e.id))}>{e.fainted ? "Back on field" : "Mark fainted"}</button>}
            </div>
            {developer && d && <DamageFigure stats={d} format={fmt} />}
          </article>
        );
      })}
      <div className="rot-state">
        <span><small>Sync in</small><strong>{battle.syncCountdown || "Ready"}</strong></span>
        <span><small>Sync buffs</small><strong>{battle.syncBuffRanks}</strong></span>
        <span><small>Gauge</small><strong>{battle.moveGauge}/6</strong></span>
        {battle.fields.filter((f) => f.remainingActions === null || f.remainingActions > 0).map((f) => <span key={f.kind + f.id} className="badge muted-badge">{f.id}{f.kind === "weather" && battle.weatherWearsOff ? " (wears off)" : ""}</span>)}
      </div>
    </div>
  );
}

/** Shown while a rotation has no steps: lets the engine look for one. */
export function RotationFinder({ session, tickets, onFound, onError }: { session: BattleSession; tickets: number; onFound: (steps: RotationStep[]) => void; onError: (text: string) => void }) {
  const [actions, setActions] = useState(usualActions(tickets));
  const [cancel, setCancel] = useState<(() => void) | null>(null);
  const running = useRef<(() => void) | null>(null);
  useEffect(() => () => running.current?.(), []);
  // A result for a battle that changed meanwhile (tickets, target) would be out of date.
  useEffect(() => { running.current?.(); running.current = null; setCancel(null); }, [session]);
  const stop = () => { running.current?.(); running.current = null; setCancel(null); };
  function find() {
    const search = startFinder({ session, maxActions: actions });
    running.current = search.cancel;
    setCancel(() => search.cancel);
    search.steps.then(onFound, (e) => onError(message(e))).finally(() => { running.current = null; setCancel(null); });
  }
  return (
    <div className="rot-finder">
      <p className="helper">Pick a move to start, or let the finder look for a strong order with these builds.</p>
      <label className="field"><span>Actions before the team falls</span>
        <input type="number" min={FINDER_ACTIONS.min} max={FINDER_ACTIONS.max} value={actions} disabled={Boolean(cancel)}
          onChange={(e) => setActions(Number(e.target.value))} /></label>
      {cancel
        ? <div className="button-row"><span role="status">Searching, about {actions > 9 ? "a minute" : "half a minute"}…</span><button className="ghost-button" type="button" onClick={stop}>Stop</button></div>
        : <button className="ghost-button" type="button" disabled={!(actions >= FINDER_ACTIONS.min && actions <= FINDER_ACTIONS.max)} onClick={find}>Find a rotation</button>}
      <small className="muted-text">With {count(tickets, "ticket")} a team usually gets about {usualActions(tickets)} actions. Check that you survive that long.</small>
    </div>
  );
}

/** Every move of the three pairs with the damage it would do next. One press adds it. */
export function MovePicker({ session, kit, label, catalog, busy, builds, onAct, onEvent }: {
  session: BattleSession; kit: BattleKit; /** The pair's lucky skill and grid, under its name. */ builds: (pairId: string) => React.ReactNode; label: (pairId: string) => string; catalog: PairCatalog; busy: boolean;
  onAct: (action: SessionAction) => void; onEvent: (change: (s: BattleSession) => BattleSession) => void;
}) {
  const next = useMemo(() => new Map<SessionAction, { damage: number; waited: number; why: string }>(session.actions.map((action) => {
    try {
      const { preview, waited } = withGauge(kit.engine, session, action);
      const damage = (preview.across?.perEnemy ?? []).reduce((s, hit) => s + hit.rolls.reduce((t, r) => t + r.damage, 0) / hit.rolls.length, 0);
      return [action, { damage, waited, why: "" }] as const;
    } catch (e) {
      return [action, { damage: 0, waited: 0, why: message(e) }] as const;
    }
  })), [session, kit]);
  return (
    <div className="rot-pairs">
      {session.builds.map(({ pair }) => {
        const state = session.battle.pairStates[pair.id];
        const forms = [...new Set([pair.baseForm, ...(pair.forms ?? []).map((f) => f.name)].filter((f): f is string => Boolean(f)))];
        const hp = state?.currentHPPercent ?? 100;
        const boosts = state ? [state.attackRank && `Atk ${rank(state.attackRank)}`, state.specialAttackRank && `Sp. Atk ${rank(state.specialAttackRank)}`, state.criticalRateRank && `Crit ${rank(state.criticalRateRank)}`,
          state.physicalMovesUpNext && `Physical next ${rank(state.physicalMovesUpNext)}`, state.specialMovesUpNext && `Special next ${rank(state.specialMovesUpNext)}`,
          state.syncMoveUpNext && `Sync next ${rank(state.syncMoveUpNext)}`, state.superEffectiveUpNext && "Supereffective next", ...state.statusConditions].filter(Boolean) : [];
        return (
          <article key={pair.id} className="rot-pair">
            <header><TeamPreview team={[pair.trackerPairId]} catalog={catalog} /><strong>{label(pair.trackerPairId)}</strong></header>
            {builds(pair.trackerPairId)}
            <div className="rot-marks">{boosts.map((b) => <small key={String(b)}>{b}</small>)}</div>
            <div className="rot-moves">
              {movesOf(session, pair.id, kit.engine.hasMove).map((a) => {
                const n = next.get(a)!;
                const left = usesLeft(session, a)?.[0] ?? null;
                const trick = isMpTrick(session.battle, a);
                const wait = a.kind === "sync" ? session.battle.syncCountdown : 0;
                const facts = [wait ? `countdown ${wait}` : "", a.gaugeCost ? `${a.gaugeCost} gauge` : "", left !== null && !trick ? `${left} left` : ""].filter(Boolean).join(" · ");
                return (
                  <button key={a.id} type="button" className={`rot-move ${a.kind === "sync" ? "sync" : ""}`} disabled={busy || Boolean(n.why)} title={n.why || [trick ? MP_TRICK_TEXT : "", n.waited ? `Waits for ${n.waited} more gauge` : ""].filter(Boolean).join(". ")} onClick={() => onAct(a)}>
                    <span>{a.label}{(facts || trick) && <small>{facts}{trick && <>{facts && " · "}<b className="mp-trick">{left} left (MP trick)</b></>}</small>}</span>
                    {n.damage > 0 && <strong>{formatDamage(n.damage)}</strong>}
                  </button>
                );
              })}
            </div>
            <div className="rot-pair-state">
              <label>HP <input type="number" min={1} max={100} defaultValue={hp} key={`${hp}-${session.history.length}`} aria-label={`${label(pair.trackerPairId)} HP percent`}
                onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v <= 100 && v !== hp) onEvent((s) => kit.engine.recordHp(s, pair.id, v)); }} />%</label>
              {forms.length > 1 && (
                <label>Form <select value={state?.form ?? pair.baseForm ?? forms[0]} onChange={(e) => onEvent((s) => kit.engine.recordForm(s, pair.id, e.target.value))}>
                  {forms.map((f) => <option key={f} value={f}>{f}</option>)}
                </select></label>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

/** The steps in rows, each what fits before an enemy attack. A step moves by its handle, by the arrow keys on it, or by the buttons under it. */
export function StepRows({ health, session, steps, rows, catalog, selected, editable, onSelect, onMove, onRows, onEnemyMove, details }: {
  health: ReturnType<typeof healthOf>; session: BattleSession; steps: RotationStep[]; rows: number[] | null; catalog: PairCatalog; selected: number | null; editable: boolean;
  onSelect: (step: number | null) => void; /** Says where the step ended up. */ onMove: (step: number, to: Place) => number | undefined; onRows: (rows: number[] | null) => void; /** Says what the enemies did in one of their turns; null: not here. */ onEnemyMove: OnEnemyMove | null; details: (step: number) => React.ReactNode;
}) {
  const usual = useMemo(() => ruleOf(session), [session]);
  const starts = rows ?? usual.starts;
  const ranges = rowRanges(starts, steps.length);
  const { drag, handle } = useStepDrag(onMove);
  const list = useRef<HTMLOListElement>(null);
  const focus = useRef<number | null>(null);
  // The step moved by key keeps the focus, also when it is in another row now.
  useLayoutEffect(() => {
    if (focus.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-step="${focus.current}"] .step-handle`)?.focus();
    focus.current = null;
  });
  const go = (step: number, by: -1 | 1) => { const to = nextPlace(starts, steps.length, step, by); return to && (() => onMove(step, to)); };
  const target = drag?.place;
  const dropClass = (row: number, others: number) => (target?.row === row && target.at >= others ? "drop-end" : "");
  return (
    <>
      {steps.length > 1 && editable && <p className="helper">Each row is what fits before an enemy attack. Drag to move.{onEnemyMove && session.battle.enemyClock ? " If the enemies did something else, choose it on their line." : ""}{" "}
        {rows && <button type="button" className="link-button" onClick={() => onRows(null)}>Use the usual rows</button>}</p>}
      <ol className={`step-rows ${drag ? "dragging" : ""}`} ref={list}>
        {ranges.map(([from, to], r) => {
          const own = Array.from({ length: to - from }, (_, k) => from + k), others = own.filter((i) => i !== drag?.step);
          return (
            <li key={r} data-row={r} className={dropClass(r, others.length)}>
              {r > 0 && <div className="tl-attack"><EnemyTurn session={session} step={from} onMove={onEnemyMove} /></div>}
              <ol aria-label={`Row ${r + 1}`}>
                {own.map((i) => {
                  const step = steps[i]!, turn = session.history[i]!;
                  const damage = sum(turnDamage(turn));
                  const pair = session.builds.find((b) => b.pair.id === step.actorId)?.pair;
                  const aim = step.kind === "action" && session.enemies.length > 1 && turn.perEnemy.length === 1 ? session.enemies.find((e) => e.id === step.targetId)?.label : null;
                  const [earlier, later] = [go(i, -1), go(i, 1)];
                  return (
                    <li key={i} data-step={i} className={`${selected === i ? "selected" : ""} ${drag?.step === i ? "dragged" : ""} ${target?.row === r && others[target.at] === i ? "drop-before" : ""}`}>
                      {i > from && (turn.before.enemyClock ? turn.before.enemyClock.since : usual.lost.includes(i)) && <span className="tl-lost">{turn.before.enemyClock ? <EnemyTurn session={session} step={i} onMove={onEnemyMove} /> : "Flinch: attack lost"}</span>}
                      <div className="step-line">
                        {editable && steps.length > 1 && (
                          <button type="button" className="step-handle" aria-label={`Move ${step.label}, step ${i + 1} in row ${r + 1}. Arrow keys move it.`} title="Drag to move" {...handle(i)}
                            onKeyDown={(e) => {
                              const move = e.key === "ArrowUp" ? earlier : e.key === "ArrowDown" ? later : null;
                              if (e.key === "ArrowUp" || e.key === "ArrowDown") e.preventDefault();
                              const at = move?.();
                              if (at !== undefined) focus.current = at;
                            }}><span aria-hidden="true">⠿</span></button>
                        )}
                        <button type="button" className="rot-step" aria-expanded={selected === i} onClick={() => onSelect(selected === i ? null : i)}>
                          <span className="rot-n">{i + 1}</span>
                          {pair ? <TeamPreview team={[pair.trackerPairId]} catalog={catalog} /> : <span />}
                          <span className="rot-step-name">{step.label}{aim && damage > 0 && <small>{aim}</small>}{step.note && <small>{step.note}</small>}
                            {health[i]?.calls.map((c) => <small key={c.enemyId} className={isGamble(c) ? "tl-note" : ""}>{isGamble(c) ? luckLine(faintLuck(c)) : c.down && `${c.label} down`}</small>)}</span>
                          <span className="num">{damage > 0 ? formatDamage(damage) : ""}</span>
                        </button>
                      </div>
                      {selected === i && editable && (
                        <div className="step-more">
                          <div className="button-row">
                            <button className="ghost-button" type="button" disabled={!earlier} onClick={() => earlier?.()}>Earlier</button>
                            <button className="ghost-button" type="button" disabled={!later} onClick={() => later?.()}>Later</button>
                            {i > 0 && <button className="ghost-button" type="button" onClick={() => onRows(toggleRow(starts, i))}>{i === from ? "Join the row above" : "Enemies attack before this"}</button>}
                          </div>
                          {details(i)}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              {health[to - 1] && <HealthList health={health[to - 1]!.health} title="Health left after this row" />}
            </li>
          );
        })}
        {drag && <li data-row={ranges.length} className={`step-new-row ${target?.row === ranges.length ? "active" : ""}`}>New row</li>}
      </ol>
    </>
  );
}

/** One step opened: what happened by chance, its place in the rotation and a note. Any change plays the rotation again. */
export function StepDetails({ session, kit, steps, index, developer, onEdit, calls, onFaint, onShow }: {
  /** Goes to it in the Timeline. */ onShow: () => void;
  session: BattleSession; kit: BattleKit; steps: RotationStep[]; index: number; developer: boolean; calls: readonly FaintCall[]; onFaint: (enemyId: string, down: boolean) => void; onEdit: (steps: RotationStep[], select: number | null) => void;
}) {
  const step = steps[index]!;
  const preview = useMemo((): ActionPreview | null => {
    if (step.kind !== "action") return null;
    let before = replayRotation(kit.engine, rewindSession(session), steps.slice(0, index)).session;
    const action = before.actions.find((a) => a.id === step.actionId && a.actorPairId === step.actorId);
    if (step.targetId && before.enemies.some((e) => e.id === step.targetId && !e.fainted)) before = kit.engine.setTarget(before, step.targetId);
    // A battle file that can't be played again keeps its steps, possible or not.
    try { return action ? withGauge(kit.engine, before, action).preview : null; } catch { return null; }
  }, [session, index]);
  const change = (patch: Partial<RotationStep>) => onEdit(steps.map((s, i) => (i === index ? { ...s, ...patch } as RotationStep : s)), index);
  const chances = preview?.outcomes.filter((o) => o.optional) ?? [];
  const toggle = (id: string, group: string | undefined, on: boolean) => {
    if (step.kind !== "action") return;
    const sameGroup = new Set(group ? chances.filter((o) => o.group === group).map((o) => o.id) : []);
    change({ selected: on ? [...step.selected.filter((x) => !sameGroup.has(x)), id] : step.selected.filter((x) => x !== id) });
  };
  return (
    <div className="rot-details">
      {calls.filter(isGamble).map((c) => <FaintChoice key={c.enemyId} call={c} onPick={(down) => onFaint(c.enemyId, down)} />)}
      {step.kind === "action" && chances.length > 0 && (
        <fieldset>
          <legend>Did these happen?</legend>
          {chances.map((o) => (
            <label key={o.id} className="inline-check">
              <input type="checkbox" checked={step.selected.includes(o.id)} onChange={(e) => toggle(o.id, o.group, e.target.checked)} />{luckText(o.label).replace(/^Passive /, "")}
            </label>
          ))}
        </fieldset>
      )}
      <label className="field"><span>Note</span><input defaultValue={step.note} maxLength={200} onBlur={(e) => { if (e.target.value !== step.note) change({ note: e.target.value }); }} /></label>
      {developer && step.kind === "action" && (
        <>
          <label className="field"><span>Observed damage</span><input type="number" min={0} defaultValue={step.observed ?? ""} onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== step.observed) change({ observed: v }); }} /></label>
          <label className="field"><span>Seconds</span><input type="number" min={0} step={0.1} defaultValue={step.durationSeconds || ""} onBlur={(e) => { const v = Number(e.target.value) || 0; if (v !== step.durationSeconds) change({ durationSeconds: v }); }} /></label>
          {session.history[index]!.outcomes.length > 0 && <small>Applied: {session.history[index]!.outcomes.join("; ")}</small>}
          {preview?.damage && (
            <details>
              <summary>Calculation</summary>
              <div className="damage-details">
                <span className={`exact-badge ${preview.damage.exact ? "exact" : "inexact"}`}>{preview.damage.exact ? "engine: exact" : "engine: not exact"}</span>
                <ul>{preview.damage.assumptions.map((a, i) => <li key={i}>{a}</li>)}{preview.damage.warnings.map((w, i) => <li key={`w${i}`} className="warning">{w.message}</li>)}</ul>
                <ol className="trace">{preview.damage.damage.trace.map((t, i) => <li key={i}><span>{t.label}</span> <code>{t.operation}</code> {t.input.toLocaleString()} → {t.output.toLocaleString()}</li>)}</ol>
              </div>
            </details>
          )}
        </>
      )}
      <div className="button-row">
        <button className="ghost-button" type="button" onClick={onShow}>Show in Timeline</button>
        <button className="ghost-button danger" type="button" onClick={() => onEdit(steps.filter((_, i) => i !== index), null)}>Remove</button>
      </div>
    </div>
  );
}
