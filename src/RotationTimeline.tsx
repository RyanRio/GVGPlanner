// A rotation as a vertical timeline: a card per stretch between two enemy attacks (lib/rotation-rows.ts), with its actions side by
// side, what each one changed and spent, and the state the card ends in. Where the enemies attack is a rule, so the breaks can be moved.
import { useMemo, useState } from "react";
import type { BattleSession } from "@battleplanner/engine";
import { EnemyTurn } from "./EnemyTurn";
import { HealthList } from "./HealthList";
import { TeamPreview } from "./TeamPreview";
import type { AttackView } from "./lib/rotation-work";
import { formatDamage } from "./lib/damage-log";
import { enemyTurnText } from "./lib/enemy-moves";
import { isMpTrick, MP_TRICK_TEXT } from "./lib/battle-screen";
import { effectIcons } from "./lib/effect-icons";
import { turnDamage } from "./lib/rotation-replay";
import { luckLine } from "./lib/enemy-health";
import { effectText, hiddenAt, isMinor, shiftToRow, spentEffects, stateLines, syncCountdownReasons, timelineOf, toggleRow, turnChanges, type Effect, type EffectLine, type TimelineRow, type TimelineStep } from "./lib/rotation-rows";
import type { PairCatalog } from "./types";
import { useStepDrag } from "./useStepDrag";

const SHOWN = { tile: 4, line: 5 };

function Chip({ effect, kind }: { effect: Effect & { ended?: boolean }; kind: string }) {
  const [failed, setFailed] = useState(false);
  const icons = failed ? [] : effectIcons(effect);
  return (
    <span className={`fx fx-${kind.replace(" ", " fx-")} ${effect.ended ? "fx-ended" : ""}`} title={effectText(effect, effect.full)}>
      {icons.map((src) => <img key={src} src={src} width="18" height="18" alt="" onError={() => setFailed(true)} />)}
      {/* A circle's icons say which kinds are up. */}
      <span aria-hidden="true">{effectText(effect, effect.kinds && icons.length ? effect.label.replace(/ \(.*\)$/, "") : effect.label)}</span>
      <span className="visually-hidden">{effectText(effect, effect.full)}{kind.includes("spent") ? " used" : ""}{effect.ended ? " ended" : ""}</span>
    </span>
  );
}

export function RotationTimeline({ run, catalog, developer, shown = null, onRows, onEdit }: {
  run: AttackView; catalog: PairCatalog; developer: boolean;
  /** The step to start with open. */ shown?: number | null;
  /** Changes the rows, null = back to the rule; left out: they can't be changed here. */
  onRows: ((rows: number[] | null) => void) | null;
  /** Goes to a step in the editor; `turn` = its place in the battle. */ onEdit: ((turn: number) => void) | null;
}) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<number | null>(shown);
  const timeline = useMemo(() => timelineOf(run.session, run.played.map((s, i) => ({ kind: s.kind, turn: run.steps[i]!.turn, damage: run.steps[i]!.damage })), run.rows), [run]);
  const pairs = run.session.builds.map((b) => b.pair);
  const baseForms = Object.fromEntries(pairs.map((p) => [p.id, p.baseForm]));
  const trackerId = (id: string) => pairs.find((p) => p.id === id)?.trackerPairId;
  const nameOf = (line: Pick<EffectLine, "side" | "who">) => {
    if (line.side === "field") return "Field";
    if (line.side === "enemies") return line.who === "all" ? "Enemies" : line.who === "center" ? "Center" : line.who === "sides" ? "Sides" : run.session.enemies.find((e) => e.id === line.who)?.label ?? "";
    if (line.who === "all") return "Team";
    const tracker = trackerId(line.who);
    return (catalog.byId.get(tracker ?? "")?.trainerName ?? pairs.find((p) => p.id === line.who)?.displayName ?? "").replace(/\s*\(.*\)/, "");
  };
  const best = Math.max(...run.steps.map((s) => s.damage));
  const { drag, handle } = useStepDrag((step, to) => shift(step, to.row));
  const rowAt = (step: number) => timeline.rows.findIndex((r) => r.steps.some((s) => s.index === step));
  const last = timeline.rows.length - 1;
  const setRows = (rows: number[]) => onRows?.(rows.join() === timeline.usual.join() ? null : rows);
  const shift = (step: number, row: number) => { if (row >= 0 && (row <= last || rowAt(step) === last)) setRows(shiftToRow(timeline.starts, run.played.length, step, row)); };
  const { countdown, state } = timeline.start;

  const lines = (list: readonly EffectLine[], limit: number) => (
    <dl className="tl-state">{list.filter((l) => limit === Infinity || l.effects.some((e) => !isMinor(l.side, e))).map((l) => <StateLine key={`${l.side}${l.who}`} line={l} name={nameOf(l)} limit={limit} />)}</dl>
  );
  return (
    <section className="timeline" aria-label="Timeline">
      <div className="tl-bar">
        <p className="helper">{editing ? "Drag a move to the row it happens in. The order and the damage stay the same."
          : `Each row is what fits before an enemy attack.${run.rows ? " Set by hand." : developer ? " Our rule: a sync, then one move per pair. Flinching costs the enemies an attack, so the row goes on." : ""}`}</p>
        <div className="button-row">
          {editing && run.rows && <button type="button" className="ghost-button" onClick={() => onRows?.(null)}>Use the rule</button>}
          {onRows && <button type="button" className={editing ? "primary-button" : "ghost-button"} aria-pressed={editing} onClick={() => { setEditing(!editing); setOpen(null); }}>{editing ? "Done" : "Edit rows"}</button>}
        </div>
      </div>
      <div className="tl-start">
        <strong>Start</strong>
        <span className="tl-cd" title="Sync countdown">Sync CD {countdown.to}{countdown.to !== countdown.from && <small> = {countdown.from}{countdown.reasons.map((r) => ` − ${r.less} ${r.name.replace(/^Debut: .*/, "Debut")}`).join("")}</small>}</span>
        <HealthList health={timeline.start.health} title="Enemy health" />
        {lines(state, SHOWN.line)}
      </div>
      <ol className="tl-rows">
        {timeline.rows.map((row, r) => (
          <li key={r} data-row={r} className={drag?.place?.row === r && rowAt(drag.step) !== r ? "tl-drop" : ""}>
            {r > 0 && <div className="tl-attack"><EnemyTurn session={run.session} step={run.steps[row.steps[0]!.index]?.turn ?? -1} onMove={null} />
              {editing && <button type="button" className="ghost-button" onClick={() => setRows(toggleRow(timeline.starts, row.steps[0]!.index))}>Join rows</button>}</div>}
            <article className="tl-row" aria-label={`Row ${r + 1}`}>
              <header>
                <strong>{r + 1}</strong>
                <span className="tl-cd" title="Sync countdown">Sync CD {row.countdown.join(" → ")}</span>
                <span className="tl-buffs">Sync buffs {row.buffs[0] === row.buffs[1] ? row.buffs[1] : row.buffs.join(" → ")}</span>
                <span className="tl-damage">{row.damage > 0 ? formatDamage(row.damage) : ""}</span>
              </header>
              <div className="tl-main"><Tiles session={run.session} row={row} render={(step, k) => (
                <Tile step={step} run={run} catalog={catalog} pairIds={pairs.map((p) => p.id)} baseForms={baseForms} nameOf={nameOf} best={best} open={open === step.index} editing={editing} dragged={drag?.step === step.index}
                  grip={editing && run.played.length > 1 ? { ...handle(step.index), onKeyDown: (e) => {
                    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                    e.preventDefault();
                    shift(step.index, r + (e.key === "ArrowUp" ? -1 : 1));
                    const id = `tl-grip-${step.index}`;
                    window.requestAnimationFrame(() => document.getElementById(id)?.focus());
                  } } : null}
                  onToggle={() => setOpen(open === step.index ? null : step.index)} onSplit={editing && k > 0 ? () => setRows(toggleRow(timeline.starts, step.index)) : null} />
              )} /><HealthList health={row.health} title="Health left after this row" /></div>
              {row.steps.map(({ index, turn, after }) => open === index && turn && (
                <div key={index} id={`tl-step-${index}`} className="tl-open">
                  <p><strong>{run.played[index]!.label}</strong>
                    {turn.perEnemy.length > 0 && <span>{Object.entries(turnDamage(turn)).map(([id, d]) => `${run.session.enemies.find((e) => e.id === id)?.label ?? id} ${formatDamage(d)}`).join(" · ")}</span>}
                    {turn.action.kind === "sync" && <span>Sync CD back to 9{syncCountdownReasons(turn).map((x) => ` − ${x.less} ${x.name}`).join("")}</span>}</p>
                  <h4>{turn.perEnemy.length > 0 ? "Active when it hit" : "Active when it was used"}</h4>
                  {lines(stateLines({ battle: turn.before, enemies: turn.enemiesBefore }, { battle: turn.before, enemies: turn.enemiesBefore }, pairs.map((p) => p.id), baseForms, hiddenAt(index, timeline.flinchEnd)), Infinity)}
                  <h4>Afterwards{" "}<small>New or changed effects are colored.</small></h4>
                  {after && turn.perEnemy.length > 0 && <HealthList health={after.health} />}
                  {lines(stateLines({ battle: turn.after, enemies: turn.enemiesAfter }, { battle: turn.before, enemies: turn.enemiesBefore }, pairs.map((p) => p.id), baseForms, hiddenAt(index, timeline.flinchEnd)), Infinity)}
                  {developer && <p className="helper">Gauge {turn.before.moveGauge} → {turn.after.moveGauge}. {turn.range ? `Damage ${formatDamage(turn.range[0])} to ${formatDamage(turn.range[1])}. ` : ""}{turn.outcomes.join("; ")}</p>}
                  {onEdit && <div className="button-row"><button type="button" className="ghost-button" onClick={() => onEdit(run.steps[index]!.turn!)}>Edit this move</button></div>}
                </div>
              ))}
              {row.state.length > 0 && <div className="tl-end"><small>{r < timeline.rows.length - 1 ? "When the enemies attack" : "At the end"}</small>{lines(row.state, SHOWN.line)}</div>}
            </article>
          </li>
        ))}
        {drag && rowAt(drag.step) === last && <li data-row={last + 1} className={`step-new-row ${drag.place?.row === last + 1 ? "active" : ""}`}>New row</li>}
      </ol>
    </section>
  );
}

const since = (step: TimelineStep) => step.turn?.before.enemyClock?.since;
const Tiles = ({ session, row, render }: { session: BattleSession; row: TimelineRow; render: (step: TimelineStep, k: number) => React.ReactNode }) => (
  <ol className="tl-tiles">
    {row.steps.map((step, k) => (
      <li key={step.index} className={step.lostBefore ? "after-lost" : ""}>
        {step.lostBefore && <span className="tl-lost">{since(step)?.seen ? `Flinch: attack lost. ${enemyTurnText(session, since(step)!)}` : "Flinch: attack lost"}</span>}
        {render(step, k)}
      </li>
    ))}
  </ol>
);

function StateLine({ line, name, limit }: { line: EffectLine; name: string; limit: number }) {
  const [all, setAll] = useState(false);
  const main = limit === Infinity || all ? line.effects : line.effects.filter((e) => !isMinor(line.side, e)).slice(0, limit);
  const hidden = line.effects.length - main.length;
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        {main.map((e) => <Chip key={e.key} effect={e} kind={`${line.side} ${e.change}`} />)}
        {hidden > 0 && <button type="button" className="fx-more" aria-label={`${hidden} more for ${name}`} onClick={() => setAll(true)}>+{hidden}</button>}
      </dd>
    </div>
  );
}

function Tile({ step, run, catalog, pairIds, baseForms, nameOf, best, open, editing, dragged, grip, onToggle, onSplit }: {
  step: TimelineStep; run: AttackView; catalog: PairCatalog; pairIds: string[]; baseForms: Record<string, string | undefined>; nameOf: (line: Pick<EffectLine, "side" | "who">) => string;
  best: number; open: boolean; editing: boolean; dragged: boolean; /** Moves it to another row; null while the rows aren't edited. */ grip: React.HTMLAttributes<HTMLButtonElement> | null;
  onToggle: () => void; onSplit: (() => void) | null;
}) {
  const { index, turn } = step;
  const played = run.played[index]!, result = run.steps[index]!;
  const pair = run.session.builds.find((b) => b.pair.id === played.actorId)?.pair;
  const target = turn?.action.targetPairId ? nameOf({ side: "pairs", who: turn.action.targetPairId }) : "";
  const sync = turn?.action.kind === "sync";
  const spent = turn ? spentEffects(turn) : [];
  let left = SHOWN.tile;
  // What sets a field's time is never among the hidden ones.
  const changes = turn ? turnChanges(turn, pairIds, baseForms) : [];
  const shown = changes.map((l) => { const main = l.effects.filter((e) => !isMinor(l.side, e)), effects = main.filter((e, i) => i < left || e.seconds); left -= effects.length; return { ...l, effects }; }).filter((l) => l.effects.length);
  const hidden = [changes, shown].map((list) => list.reduce((s, l) => s + l.effects.length, 0)).reduce((a, b) => a - b);
  const body = (
    <>
      <span className="tl-tile-head">
        {pair ? <TeamPreview team={[pair.trackerPairId]} catalog={catalog} /> : null}
        <span className="tl-move">{sync && <b>Sync</b>}{played.label.replace(/ → .*$/, "")}{target && <small>on {target}</small>}</span>
        <span className="tl-figures">
          <strong>{result.over ? <span className="muted-text">Not needed</span> : result.status === "skipped" ? <span className="rot-bad">Not possible</span> : result.damage > 0 ? formatDamage(result.damage) : ""}</strong>
          {turn && played.kind === "action" && <small title="Sync countdown after this action">CD {turn.after.syncCountdown}</small>}
        </span>
      </span>
      {spent.length > 0 && <span className="tl-fx"><small>Used</small>{spent.map((e) => <Chip key={e.key} effect={e} kind="spent" />)}</span>}
      {(shown.length > 0 || step.downed.length > 0) && <span className="tl-then">Then{spent.length > 0 || (turn?.perEnemy.length ?? 0) > 0 ? ", after the hit" : ""}</span>}
      {step.downed.length > 0 && <span className="tl-fx"><strong>{step.downed.join(", ")} down</strong></span>}
      {shown.map((l) => <span key={`${l.side}${l.who}`} className="tl-fx"><small>{nameOf(l)}</small>{l.effects.map((e) => <Chip key={e.key} effect={e} kind={`${l.side} new`} />)}</span>)}
      {hidden > 0 && <small>+{hidden} more</small>}
      {result.luck.map((l) => <small key={l} className="tl-note">{luckLine(l)}</small>)}
      {turn && isMpTrick(turn.before, turn.action) && <small className="tl-note mp-trick" title={MP_TRICK_TEXT}>MP trick</small>}
      {result.waited > 0 && <small className="tl-note">Waits for {result.waited} gauge</small>}
      {[played.note, ...result.notes].filter(Boolean).map((n) => <small key={n} className="tl-note">{n}</small>)}
    </>
  );
  const className = `tl-tile ${dragged ? "dragged" : ""} ${sync ? "sync" : ""} ${best > 0 && result.damage === best ? "best" : ""}`;
  return (
    <>
      {(grip || onSplit) && (
        <div className="tl-tools">
          {grip && <button type="button" id={`tl-grip-${index}`} className="step-handle" aria-label={`Move ${played.label} to another row. Up and down arrow keys move it.`} title="Drag to another row" {...grip}><span aria-hidden="true">⠿</span></button>}
          {onSplit && <button type="button" className="ghost-button tl-split" onClick={onSplit}>Enemies attack here</button>}
        </div>
      )}
      {turn && !editing ? <button type="button" className={className} aria-expanded={open} aria-controls={`tl-step-${index}`} onClick={onToggle}>{body}</button> : <div className={className}>{body}</div>}
    </>
  );
}
