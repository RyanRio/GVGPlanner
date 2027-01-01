// Editing a rotation on a phone, laid out like the game's battle screen: enemies on top, the team below them, and the three pairs' move
// buttons at the bottom. Instead of the characters, every effect is on screen at once as the game's icons. A battle here goes step by
// step: no clock, and the gauge changes with the moves. Everything else of the rotation window opens over it from the menu.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BattleSession, SessionAction } from "@battleplanner/engine";
import { GEAR_TYPE_NAMES } from "../shared/gear-sets.mjs";
import type { BattleKit } from "./lib/battle-engine";
import { damageOfAttack } from "./lib/attack-chain";
import { chancesOf, isMpTrick, MP_TRICK_TEXT, moveSlots, moveState, sessionAt, usesLeft, type MoveSlot, type MoveState } from "./lib/battle-screen";
import { formatDamage } from "./lib/damage-log";
import { effectIcons, TRACKER_ICONS } from "./lib/effect-icons";
import { healthAtEnd, type EnemyHealth } from "./lib/enemy-health";
import { rotationSteps, turnDamage } from "./lib/rotation-replay";
import { effectText, enemyEffects, fieldEffects, minutes, pairEffects, sameEffect, timelineOf, usualRows, type Effect } from "./lib/rotation-rows";
import { battleRows } from "./RotationEditor";
import { HealthFigure } from "./HealthList";
import { PairPortrait } from "./TeamPreview";
import type { PairCatalog } from "./types";

const GAUGE = 6;
const full = (n: number) => Math.round(n).toLocaleString();
const sum = (values: Record<string, number>) => Object.values(values).reduce((s, v) => s + v, 0);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const typeName = (id: number | undefined) => (id ? GEAR_TYPE_NAMES[id - 1]?.toLowerCase() ?? null : null);
const typeIcon = (id: number | undefined) => { const name = typeName(id); return name && `${TRACKER_ICONS}images/type_${name}.png`; };
const categoryIcon = (a: SessionAction) => `${TRACKER_ICONS}images/category_${a.damageCategory ?? "status"}.png`;
/** The center stands in the middle, as in the game. */
const inPlace = <T,>(enemies: readonly T[]) => (enemies.length === 3 ? [enemies[1]!, enemies[0]!, enemies[2]!] : [...enemies]);

function Img({ src, size, alt = "" }: { src: string; size: number; alt?: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? null : <img src={src} width={size} height={size} alt={alt} onError={() => setFailed(true)} />;
}

/** A form in as few letters as it takes; its whole name is in the pair's details. */
const formName = (label: string) => (/^Mega /.test(label) ? "Mega" : label.replace(/^.*Tera Type: (\w+).*$/, "Tera $1"));

/** An effect as the game shows it: its icon with the rank in the corner. Without a known icon, its name. */
function Fx({ effect, fresh }: { effect: Effect; fresh: boolean }) {
  const [failed, setFailed] = useState(false);
  const icons = failed ? [] : effectIcons(effect), ex = effect.icon === "field" && effect.label.startsWith("EX ");
  return (
    <span className={`bs-fx ${fresh ? "fresh" : ""} ${icons.length ? "" : "text"}`} title={effectText(effect, effect.full)}>
      {icons.map((src) => <img key={src} src={src} width="26" height="26" alt="" onError={() => setFailed(true)} />)}
      {!icons.length && <span aria-hidden="true">{effect.icon === "form" ? formName(effect.label) : effect.label}</span>}
      {effect.value !== null && <b aria-hidden="true">{Math.abs(effect.value)}</b>}
      {effect.seconds && <b className="bs-seconds" aria-hidden="true">{minutes(effect.seconds)}</b>}
      {ex && icons.length > 0 && <i aria-hidden="true">EX</i>}
      <span className="visually-hidden">{effectText(effect, effect.full)}</span>
    </span>
  );
}
const FxRow = ({ effects, before }: { effects: readonly Effect[]; before: readonly Effect[] | null }) => (
  <span className="bs-fx-row">{effects.map((e) => <Fx key={e.key} effect={e} fresh={before !== null && !sameEffect(before.find((b) => b.key === e.key), e)} />)}</span>
);
/** The same effects by name. */
const FxNames = ({ effects, extra }: { effects: readonly Effect[]; extra?: (e: Effect) => ReactNode }) => (effects.length
  ? <ul className="bs-names">{effects.map((e) => <li key={e.key}><Fx effect={{ ...e, value: null }} fresh={false} /><span>{effectText(e, e.full)}</span>{extra?.(e)}</li>)}</ul>
  : <p className="helper">No effects.</p>);

const percentLeft = (e: EnemyHealth) => (e.down ? 0 : e.left && e.maxHp ? (e.left.mean / e.maxHp) * 100 : 100);
const percentText = (n: number) => (n > 0 && n < 1 ? "<1%" : `${n > 99 && n < 100 ? 99 : Math.round(n)}%`);
const Hp = ({ percent, label }: { percent: number; label: string }) => (
  <span className="bs-hp"><span className={percent <= 20 ? "low" : percent <= 50 ? "half" : ""} style={{ width: `${percent}%` }} /><b>{label}</b></span>
);

export interface BattlePanel { id: string; label: string; /** Shown next to it in the menu. */ hint?: string; body: ReactNode }
export interface BattleScreenProps {
  session: BattleSession; kit: BattleKit; catalog: PairCatalog; label: (pairId: string) => string;
  title: string; facts: string; busy: boolean;
  /** Damage of the attacks before this one. */ earlier: number;
  /** The step to start at; null = after the last one. */ start: number | null;
  /** Steps set into rows by hand, or null for the usual ones. */ rows: number[] | null;
  /** Has to be answered before the next move, so it stands where the moves are. */ question: ReactNode;
  notice: ReactNode; error: string;
  /** Moves can't be changed. */ fixed: boolean;
  /** Plays a move after the first `at` steps; `keep` = the steps after it stay. False when it doesn't work. */
  onPlay: (base: BattleSession, at: number, action: SessionAction, keep: boolean) => boolean;
  /** Leaves out the steps from `at` on. */ onCut: (at: number) => void;
  /** Counts what a step does by chance as `selected` says. */ onChance: (step: number, selected: string[]) => void;
  onTarget: (enemyId: string) => void; onEvent: (change: (s: BattleSession) => BattleSession) => void;
  onUndo: (() => void) | null; onClose: () => void; /** Saves; null when there is nothing to save. */ save: { label: string; act: () => void } | null;
  /** What opens over the battle from the menu, and what the menu does right away. */
  panels: BattlePanel[]; actions: { label: string; act: () => void }[];
  /** A pair's lucky skill, and what opens its grid. */ pairKit: (trackerPairId: string, openPanel: (id: string) => void) => ReactNode;
}

type Sheet = { kind: "menu" } | { kind: "panel"; id: string } | { kind: "pair" | "enemy"; id: string } | { kind: "ally"; slot: MoveSlot } | { kind: "instead"; action: SessionAction };

export function BattleScreen(props: BattleScreenProps) {
  const { session, kit, catalog, label, busy, fixed, panels } = props, { engine } = kit;
  const steps = session.history.length;
  /** Steps played in what is shown; null = all of them. */
  const [seen, setSeen] = useState<number | null>(props.start);
  const at = Math.min(seen ?? steps, steps), last = at === steps, question = last ? props.question : null;
  const [aim, setAim] = useState<string | null>(null);
  const base = useMemo(() => {
    const past = sessionAt(engine, session, at);
    return !last && aim && past.enemies.some((e) => e.id === aim && !e.fainted) ? engine.setTarget(past, aim) : past;
  }, [engine, session, at, last, aim]);
  const pairs = session.builds.map((b) => b.pair);
  const [open, setOpen] = useState(() => session.history[at]?.action.actorPairId ?? pairs[0]!.id);
  const active = pairs.some((p) => p.id === open) ? open : pairs[0]!.id;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [toast, setToast] = useState("");
  useEffect(() => setToast(""), [session, at]);
  /** Where each version of the battle was looked at when it was changed, so that Undo goes back there. Otherwise it stays at its step. */
  const places = useRef(new WeakMap<BattleSession, number>()), undoing = useRef(false);
  const mark = () => { places.current.set(session, at); };
  useEffect(() => {
    const place = undoing.current ? places.current.get(session) : undefined;
    undoing.current = false;
    if (place !== undefined) go(place);
  }, [session]);
  const go = (to: number) => {
    setSeen(to >= steps ? null : Math.max(0, to)); setAim(null);
    const next = session.history[to]?.action.actorPairId;
    if (next && pairs.some((p) => p.id === next)) setOpen(next);
  };

  const { battle, enemies } = base, turn = base.history.at(-1) ?? null, following = session.history[at] ?? null;
  const health = useMemo(() => healthAtEnd(base), [base]);
  const total = props.earlier + damageOfAttack(base), hits = turn ? turnDamage(turn) : {}, added = sum(hits);
  const targetId = useMemo(() => { try { return engine.selectedEnemy(base).id; } catch { return null; } }, [engine, base]);
  const slots = useMemo(() => new Map(pairs.map((p) => [p.id, moveSlots(base, p.id, engine.hasMove)])), [base, engine]);
  const chances = useMemo(() => (fixed ? [] : chancesOf(engine, session, at - 1)), [engine, session, at, fixed]);
  const states = useMemo(() => new Map(base.actions.filter((a) => engine.hasMove(battle, a)).map((a) => [a, moveState(engine, base, a)])), [base, engine]);

  // The engine has no enemy turns, so where they attack is the rule of the rows (lib/rotation-rows.ts).
  const timeline = useMemo(() => timelineOf(session, rotationSteps(session).map(({ kind }, turn) => ({ kind, turn, damage: 0 })), props.rows), [session, props.rows]);
  const attacked = timeline.starts.filter((s) => s < at).length;
  const waits = useMemo(() => {
    const rows = battleRows(base);
    return new Set(props.rows ? [] : pairs.filter((p) => usualRows([...rows, { action: true, sync: false, actor: p.id, flinch: null }]).starts.includes(rows.length)).map((p) => p.id));
  }, [base, props.rows]);
  const ofEnemy = (b: typeof battle, e: (typeof enemies)[number], step: number) => enemyEffects(b, e).filter((x) => x.key !== "fainted" && !(step >= timeline.flinchEnd && x.key === "status:Flinching"));
  const ground = fieldEffects(battle), groundBefore = turn && fieldEffects(turn.before);
  const onTeam = (e: Effect) => e.icon !== "field" && !e.label.startsWith("Enemy ");

  const played = (action: SessionAction) => following !== null && following.action.id === action.id && following.action.actorPairId === action.actorPairId && (following.action.targetPairId ?? null) === (action.targetPairId ?? null);
  function play(action: SessionAction) {
    setSheet(null);
    if (busy || fixed || question) return;
    const state = states.get(action);
    if (!state?.ready) { setToast(!state ? "" : action.kind === "sync" && battle.syncCountdown > 0 ? `The sync countdown is still at ${battle.syncCountdown}.` : state.why); return; }
    // Looking at an earlier moment, the move that came next only goes on.
    if (played(action) && !aim) { go(at + 1); return; }
    if (!last) { setSheet({ kind: "instead", action }); return; }
    mark();
    if (props.onPlay(base, at, action, false)) setSeen(null);
  }
  const press = (slot: MoveSlot) => (slot.actions.length > 1 && slot.actions.some((a) => states.get(a)?.ready) ? setSheet({ kind: "ally", slot }) : play(slot.actions[0]!));
  const target = (id: string) => { if (last) props.onTarget(id); else setAim(id); };

  const enemyOf = (id: string) => enemies.find((e) => e.id === id), panel = sheet?.kind === "panel" ? panels.find((p) => p.id === sheet.id) : null;
  const pairIn = (id: string) => pairs.find((p) => p.id === id)!;
  const portrait = (id: string) => { const pair = catalog.byId.get(pairIn(id).trackerPairId); return pair ? <PairPortrait pair={pair} /> : null; };
  const short = (id: string) => (catalog.byId.get(pairIn(id).trackerPairId)?.trainerName ?? pairIn(id).displayName).replace(/\s*\(.*\)/, "");
  const message = toast || props.error, [read, setRead] = useState<ReactNode>(null);
  const say = (message ? <p className="warning" role="alert">{message}</p> : props.notice && props.notice !== read && (last || typeof props.notice === "string") ? <div role="status">{props.notice}</div> : null);

  return (
    <div className="battle-screen">
      <header className="bs-top">
        <button type="button" className="bs-menu" aria-label="Menu" onClick={() => setSheet({ kind: "menu" })}><span aria-hidden="true">☰</span></button>
        <span className="bs-title"><strong>{props.title}</strong><small>{props.facts}</small></span>
        <button type="button" className="bs-button" disabled={busy || !props.onUndo} onClick={() => { undoing.current = true; props.onUndo?.(); }}>Undo</button>
        {props.save && <button type="button" className="bs-button strong" disabled={busy} onClick={props.save.act}>{props.save.label}</button>}
        <button type="button" className="bs-button" aria-label="Close" onClick={props.onClose}>✕</button>
      </header>

      <div className="bs-arena">
        <div className="bs-field" aria-label="Field"><FxRow effects={ground.filter((e) => !onTeam(e))} before={groundBefore} />{attacked > 0 && <small>Enemies attacked {attacked}×</small>}</div>
        <div className={`bs-enemies n${enemies.length}`}>
          {inPlace(enemies).map((e) => {
            const own = health.find((h) => h.id === e.id)!, left = percentLeft(own), before = turn?.enemiesBefore.find((x) => x.id === e.id), weak = typeIcon(base.context.weaknessTypeId);
            return (
              <article key={e.id} className={`${e.fainted ? "down" : ""} ${targetId === e.id && !e.fainted ? "aimed" : ""} ${e.id === enemies[0]!.id ? "center" : ""}`} aria-label={e.label}>
                <button type="button" className="bs-aim" aria-pressed={targetId === e.id} disabled={e.fainted} onClick={() => target(e.id)}>
                  <span className="bs-weak">{e.fainted ? "Down" : "Weakness"}{weak && !e.fainted && <Img src={weak} size={20} alt={typeName(base.context.weaknessTypeId) ?? ""} />}</span>
                  <Hp percent={left} label={own.maxHp ? percentText(left) : "?"} />
                  <small>{own.maxHp ? e.fainted ? " " : `${formatDamage(own.left?.mean ?? 0)} left` : `${formatDamage(own.dealt)} dealt`}</small>
                </button>
                <button type="button" className="bs-effects" aria-label={`Effects on ${e.label}`} onClick={() => setSheet({ kind: "enemy", id: e.id })}><FxRow effects={e.fainted ? [] : ofEnemy(battle, e, at)} before={turn && before ? ofEnemy(turn.before, before, at - 1) : null} /></button>
                <span className="bs-hit" key={at}>{hits[e.id] ? `−${full(hits[e.id]!)}` : ""}</span>
              </article>
            );
          })}
        </div>
        <div className="bs-team">
          {pairs.map((p) => {
            const state = battle.pairStates[p.id], hp = state?.currentHPPercent ?? 100;
            return (
              <button key={p.id} type="button" className={active === p.id ? "active" : ""} aria-label={`${label(p.trackerPairId)}: effects, HP and build`} onClick={() => setSheet({ kind: "pair", id: p.id })}>
                <FxRow effects={pairEffects(state, p.baseForm)} before={turn && pairEffects(turn.before.pairStates[p.id], p.baseForm)} />
                <Hp percent={hp} label={`${Math.round(hp)}%`} />
              </button>
            );
          })}
        </div>
        <div className="bs-field"><FxRow effects={ground.filter(onTeam)} before={groundBefore} />{turn && <p className="bs-last">{turn.action.kind === "sync" ? "Sync: " : ""}{turn.action.label.replace(/ → .*$/, "")}</p>}{battle.syncBuffRanks > 0 && <small>Sync buffs {battle.syncBuffRanks}</small>}</div>
      </div>

      <div className="bs-score" role="status"><span>Damage</span><strong>{full(total)}</strong><small>{added > 0 ? `+${formatDamage(added)}` : ""}</small></div>

      {chances.length > 0 && (
        <div className="bs-chances" role="group" aria-label={`Did these happen with ${turn!.action.label}?`}>
          <small>Happened?</small>
          {chances.map((c) => <button key={c.id} type="button" aria-pressed={c.on} disabled={busy} onClick={() => { mark(); props.onChance(at - 1, c.next); }}>{c.on ? "✓ " : ""}{c.text}</button>)}
        </div>
      )}
      {say && <div className="bs-say">{say}{!message && typeof props.notice === "string" && <button type="button" className="ghost-button" aria-label="Hide this" onClick={() => setRead(props.notice)}>✕</button>}</div>}

      <div className="bs-steps">
        <button type="button" className="bs-button" aria-label="One step back" disabled={at === 0} onClick={() => go(at - 1)}>◀</button>
        <input type="range" min={0} max={steps} value={at} disabled={!steps} aria-label="Step shown" aria-valuetext={`After ${at} of ${count(steps, "step")}`} onChange={(e) => go(Number(e.target.value))} />
        <button type="button" className="bs-button" aria-label="One step on" disabled={last} onClick={() => go(at + 1)}>▶</button>
        <small>{at}/{steps}</small>
      </div>

      {question ? <div className="bs-question">{question}</div> : <div className="bs-pairs">
        {pairs.map((p) => {
          const { moves, max, sync } = slots.get(p.id)!, on = p.id === active, free = Boolean(battle.pairStates[p.id]?.freeMoveNext);
          const own = (slot: MoveSlot) => slot.actions.map((a) => states.get(a)!).sort((a, b) => Number(b.ready) - Number(a.ready))[0]!;
          const button = (slot: MoveSlot | null, i: number) => (slot
            ? <MoveButton key={i} slot={slot} state={own(slot)} left={usesLeft(base, slot.actions[0]!)} trick={isMpTrick(base.battle, slot.actions[0]!)} free={free} small={!on} next={slot.actions.some(played)} onPress={() => press(slot)} /> : <span key={i} />);
          // One place under the sync move: a fifth move, or the pair's max moves. No pair has both.
          const extra = moves[4] ?? (max.length ? { name: max.length > 1 ? "Max move" : max[0]!.name, actions: max.flatMap((m) => m.actions) } : null);
          const body = <>{moves.slice(0, 4).map(button)}{sync && <SyncButton slot={sync} state={own(sync)} countdown={battle.syncCountdown} small={!on} next={sync.actions.some(played)} onPress={() => press(sync)} />}{extra && <span className="bs-extra">{button(extra, 4)}</span>}</>;
          return on
            ? <section key={p.id} className="bs-pair open" aria-label={label(p.trackerPairId)}><div className="bs-buttons">{body}{!extra && <span className="bs-face">{portrait(p.id)}</span>}</div>{waits.has(p.id) && <small className="bs-waits">Enemies attack first</small>}</section>
            : <button key={p.id} type="button" className="bs-pair" aria-label={`Moves of ${label(p.trackerPairId)}`} onClick={() => setOpen(p.id)}>
                <span className="bs-buttons bs-minis">{body}</span><span className="bs-face">{portrait(p.id)}</span><small>{short(p.id)}</small></button>;
        })}
      </div>}
      <div className="bs-gauge" role="img" aria-label={`Move gauge ${battle.moveGauge} of ${GAUGE}`}>{Array.from({ length: GAUGE }, (_, i) => <span key={i}><span style={{ width: `${Math.max(0, Math.min(1, battle.moveGauge - i)) * 100}%` }} /></span>)}</div>

      {sheet && (
        <div className="bs-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setSheet(null); }}>
          <section className="bs-sheet" role="region" aria-label="Details">
            <header><h3>{sheet.kind === "menu" ? props.title : panel ? panel.label : sheet.kind === "pair" ? label(pairIn(sheet.id).trackerPairId) : sheet.kind === "enemy" ? enemyOf(sheet.id)?.label : sheet.kind === "ally" ? (isMax(sheet.slot) ? "Max move, one per battle" : `${sheet.slot.name} on`) : sheet.kind === "instead" ? sheet.action.label : ""}</h3>
              <button type="button" className="ghost-button" onClick={() => setSheet(null)}>Close</button></header>
            {sheet.kind === "menu" && (
              <div className="bs-list">
                {panels.map((p) => <button key={p.id} type="button" onClick={() => setSheet({ kind: "panel", id: p.id })}><span>{p.label}</span>{p.hint && <small>{p.hint}</small>}</button>)}
                {!last && !fixed && <button type="button" onClick={() => { setSheet(null); mark(); props.onCut(at); setSeen(null); }}><span>Remove the {count(steps - at, "step")} after this one</span></button>}
                {props.actions.map((a) => <button key={a.label} type="button" onClick={() => { setSheet(null); a.act(); }}><span>{a.label}</span></button>)}
              </div>
            )}
            {panel?.body}
            {sheet.kind === "ally" && isMax(sheet.slot) && <div className="bs-list">{sheet.slot.actions.map((a) => { const state = states.get(a); return <button key={a.id} type="button" disabled={!state?.ready} onClick={() => play(a)}><span>{a.label}</span>{state?.ready && state.damage > 0 && <small>{formatDamage(state.damage)}</small>}</button>; })}</div>}
            {sheet.kind === "ally" && !isMax(sheet.slot) && <div className="bs-allies">{sheet.slot.actions.map((a) => <button key={a.targetPairId ?? a.id} type="button" className={played(a) ? "next" : ""} disabled={!states.get(a)?.ready} onClick={() => play(a)}>{portrait(a.targetPairId ?? a.actorPairId)}<span>{short(a.targetPairId ?? a.actorPairId)}</span></button>)}</div>}
            {sheet.kind === "instead" && (
              <div className="bs-list">
                <button type="button" onClick={() => { const { action } = sheet; setSheet(null); mark(); if (props.onPlay(base, at, action, false)) setSeen(null); }}><span>Play it and go on from here</span><small>The {count(steps - at, "step")} after it {steps - at === 1 ? "is" : "are"} removed.</small></button>
                <button type="button" onClick={() => { const { action } = sheet; setSheet(null); mark(); if (props.onPlay(base, at, action, true)) setSeen(at + 1); }}><span>Put it in before {following?.action.label.replace(/ → .*$/, "")}</span><small>The steps after it stay.</small></button>
              </div>
            )}
            {sheet.kind === "enemy" && (() => {
              const e = enemyOf(sheet.id), own = health.find((h) => h.id === sheet.id);
              if (!e || !own) return null;
              return (
                <>
                  <p><HealthFigure enemy={own} />{own.maxHp ? <small> of {formatDamage(own.maxHp)}</small> : null}</p>
                  <FxNames effects={ofEnemy(battle, e, at)} extra={(x) => last && !fixed && (x.key === "break-special" || x.key === "break-physical") ? <button type="button" className="ghost-button" onClick={() => props.onEvent((s) => engine.endBreak(s, e.id, x.key === "break-special" ? "special" : "physical"))}>Worn off</button> : last && !fixed && x.key.startsWith("status:") && <button type="button" className="ghost-button" onClick={() => props.onEvent((s) => engine.clearEnemyCondition(s, e.id, x.key.slice(7)))}>Clear</button>} />
                  {last && !fixed && !e.maxHp && (enemies.length > 1 || e.fainted) && <button type="button" className="ghost-button" onClick={() => props.onEvent((s) => engine.toggleFainted(s, e.id))}>{e.fainted ? "Back on field" : "Mark fainted"}</button>}
                </>
              );
            })()}
            {sheet.kind === "pair" && (() => {
              const p = pairIn(sheet.id), state = battle.pairStates[p.id], hp = state?.currentHPPercent ?? 100;
              const forms = [...new Set([p.baseForm, ...(p.forms ?? []).map((f) => f.name)].filter((f): f is string => Boolean(f)))];
              return (
                <>
                  <FxNames effects={pairEffects(state, p.baseForm)} />
                  {last && !fixed ? (
                    <div className="bs-fields">
                      <label className="field"><span>HP %</span><input type="number" inputMode="numeric" min={1} max={100} defaultValue={hp} key={`${hp}-${steps}`} onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v <= 100 && v !== hp) props.onEvent((s) => engine.recordHp(s, p.id, v)); }} /></label>
                      {forms.length > 1 && <label className="field"><span>Form</span><select value={state?.form ?? p.baseForm ?? forms[0]} onChange={(e) => props.onEvent((s) => engine.recordForm(s, p.id, e.target.value))}>{forms.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>}
                    </div>
                  ) : <p className="helper">HP and form can be changed after the last step.</p>}
                  {props.pairKit(p.trackerPairId, (id) => setSheet({ kind: "panel", id }))}
                </>
              );
            })()}
          </section>
        </div>
      )}
    </div>
  );
}

const isMax = (slot: MoveSlot) => slot.actions[0]!.kind === "max";
const describe = (slot: MoveSlot, state: MoveState) => (state.ready ? `${slot.name}${state.damage > 0 ? `, ${formatDamage(state.damage)}` : ""}` : `${slot.name}, not possible: ${state.why}`);

/** A small one belongs to a pair whose moves aren't open, and is only looked at. */
function MoveButton({ slot, state, left, trick, free, small, next, onPress }: { slot: MoveSlot; state: MoveState; left: [number, number] | null; trick: boolean; free: boolean; small: boolean; next: boolean; onPress: () => void }) {
  const action = slot.actions[0]!, type = action.damageCategory ? typeName(action.typeId) : null, icon = typeIcon(action.typeId);
  const cost = free && action.kind === "move" ? 0 : action.variableGauge?.maximum ?? action.gaugeCost ?? 0;
  const mp = left && <b className={trick ? "mp-trick" : undefined}>{left[0]}/{left[1]}</b>;
  const className = `bs-move ${action.kind === "trainer-move" ? "trainer" : type ? `t-${type}` : "status"} ${action.buddyMove ? "buddy" : ""} ${state.ready ? "" : state.spent ? "spent" : "locked"} ${next ? "next" : ""}`;
  if (small) return <span className={className} aria-hidden="true"><span className="bs-disc">{mp ?? (type && icon ? <Img src={icon} size={16} /> : null)}</span></span>;
  return (
    <button type="button" className={className} aria-disabled={!state.ready} aria-label={`${describe(slot, state)}${trick ? `. ${MP_TRICK_TEXT}` : ""}`} title={trick ? MP_TRICK_TEXT : undefined} onClick={onPress}>
      <span className="bs-disc">
        <Img src={categoryIcon(action)} size={22} />
        {cost > 0 ? <span className={`bs-cost ${state.ready && state.waited > 0 ? "short" : ""}`}>{Array.from({ length: cost }, (_, i) => <i key={i} />)}</span> : free && action.kind === "move" && (action.gaugeCost ?? 0) > 0 && <span className="bs-free">Free</span>}
        <strong>{slot.name}</strong>
        {mp}
      </span>
      <small>{state.ready && state.damage > 0 ? formatDamage(state.damage) : ""}</small>
    </button>
  );
}

function SyncButton({ slot, state, countdown, small, next, onPress }: { slot: MoveSlot; state: MoveState; countdown: number; small: boolean; next: boolean; onPress: () => void }) {
  const action = slot.actions[0]!, icon = typeIcon(action.typeId), className = `bs-sync ${state.ready ? "ready" : ""} ${next ? "next" : ""}`;
  if (small) return <span className={className} aria-hidden="true"><span className="bs-hex">{icon && <Img src={icon} size={18} />}</span></span>;
  return (
    <button type="button" className={className} aria-disabled={!state.ready} aria-label={describe(slot, state)} onClick={onPress}>
      <span className="bs-hex"><Img src={categoryIcon(action)} size={20} />{icon && <Img src={icon} size={26} />}<b>{countdown > 0 ? countdown : "Sync"}</b></span>
      <small>{state.ready && state.damage > 0 ? formatDamage(state.damage) : ""}</small>
    </button>
  );
}
