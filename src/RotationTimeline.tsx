// A rotation as a vertical timeline: a card per stretch between two enemy attacks (lib/rotation-rows.ts), with its actions side by
// side, what each one changed and spent, and the state the card ends in. Where the enemies attack is a rule, so the breaks can be moved.
import { useMemo, useState } from "react";
import { TRACKER_ICONS, TeamPreview } from "./TeamPreview";
import type { MaxRun } from "./lib/max-rotation";
import { formatDamage } from "./lib/damage-log";
import { effectIcon } from "./lib/effect-icons";
import { turnDamage } from "./lib/rotation-replay";
import { effectText, hiddenAt, isMinor, spentEffects, stateLines, syncCountdownReasons, timelineOf, toggleRow, turnChanges, type Effect, type EffectLine, type TimelineRow, type TimelineStep } from "./lib/rotation-rows";
import type { PairCatalog } from "./types";

const SHOWN = { tile: 4, line: 5 };
const message = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e));

function Chip({ effect, kind }: { effect: Effect & { ended?: boolean }; kind: string }) {
  const [failed, setFailed] = useState(false);
  const icon = effectIcon(effect);
  return (
    <span className={`fx fx-${kind.replace(" ", " fx-")} ${effect.ended ? "fx-ended" : ""}`} title={effectText(effect, effect.full)}>
      {icon && !failed && <img src={TRACKER_ICONS + icon} width="18" height="18" alt="" onError={() => setFailed(true)} />}
      <span aria-hidden="true">{effectText(effect)}</span>
      <span className="visually-hidden">{effectText(effect, effect.full)}{kind.includes("spent") ? " used" : ""}{effect.ended ? " ended" : ""}</span>
    </span>
  );
}

export function RotationTimeline({ run, catalog, developer, saveHint, onSave }: {
  run: MaxRun; catalog: PairCatalog; developer: boolean;
  /** Why the rows can't be saved right now. */
  saveHint: string | null;
  /** Saves the rotation with these rows as a new one; null when this visitor can't save. */
  onSave: ((rows: number[]) => Promise<void>) | null;
}) {
  const [draft, setDraft] = useState<number[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const timeline = useMemo(() => timelineOf(run.session, run.played.map((s, i) => ({ kind: s.kind, turn: run.steps[i]!.turn, damage: run.steps[i]!.damage })), draft ?? run.rows), [run, draft]);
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
  const editing = draft !== null;
  const best = Math.max(...run.steps.map((s) => s.damage));
  const changed = editing && draft.join() !== (run.rows ?? timeline.usual).join();
  const { countdown, state } = timeline.start;

  async function save() {
    if (!onSave || !draft) return;
    setSaving(true); setError("");
    try { await onSave(draft); setDraft(null); } catch (e) { setError(message(e)); }
    setSaving(false);
  }

  const lines = (list: readonly EffectLine[], limit: number) => (
    <dl className="tl-state">{list.filter((l) => limit === Infinity || l.effects.some((e) => !isMinor(l.side, e))).map((l) => <StateLine key={`${l.side}${l.who}`} line={l} name={nameOf(l)} limit={limit} />)}</dl>
  );
  return (
    <section className="timeline" aria-label="Timeline">
      <div className="tl-bar">
        <p className="helper">{editing ? "Split or join rows where the enemies attack. The order and the damage stay the same."
          : `Each row is what fits before an enemy attack. ${run.rows ? "These rows were set by hand." : "Our rule: a quad queue at most, a sync starts a new row, and flinching costs the enemies an attack."}`}</p>
        <div className="button-row">
          {!editing ? <button type="button" className="ghost-button" onClick={() => { setDraft([...timeline.starts]); setOpen(null); }}>Edit rows</button> : (
            <>
              {onSave && <button type="button" className="primary-button" disabled={!changed || saving || saveHint !== null} onClick={() => void save()}>{saving ? "Saving…" : "Save as copy"}</button>}
              <button type="button" className="ghost-button" onClick={() => setDraft([...timeline.usual])}>Use the rule</button>
              <button type="button" className="ghost-button" onClick={() => { setDraft(null); setError(""); }}>Cancel</button>
            </>
          )}
        </div>
      </div>
      {editing && saveHint && <p className="helper">{saveHint}</p>}
      {error && <p className="warning" role="alert">{error}</p>}
      <div className="tl-start">
        <strong>Start</strong>
        <span className="tl-cd" title="Sync countdown">Sync CD {countdown.to}{countdown.to !== countdown.from && <small> = {countdown.from}{countdown.reasons.map((r) => ` − ${r.less} ${r.name.replace(/^Debut: .*/, "Debut")}`).join("")}</small>}</span>
        {lines(state, SHOWN.line)}
      </div>
      <ol className="tl-rows">
        {timeline.rows.map((row, r) => (
          <li key={row.steps[0]!.index}>
            {r > 0 && <div className="tl-attack"><span>Enemies attack</span>
              {editing && <button type="button" className="ghost-button" onClick={() => setDraft(toggleRow(draft, row.steps[0]!.index))}>Join rows</button>}</div>}
            <article className="tl-row" aria-label={`Row ${r + 1}`}>
              <header>
                <strong>{r + 1}</strong>
                <span className="tl-cd" title="Sync countdown">Sync CD {row.countdown.join(" → ")}</span>
                <span className="tl-buffs">Sync buffs {row.buffs[0] === row.buffs[1] ? row.buffs[1] : row.buffs.join(" → ")}</span>
                <span className="tl-damage">{row.damage > 0 ? formatDamage(row.damage) : ""}</span>
              </header>
              <Tiles row={row} render={(step, k) => (
                <Tile step={step} run={run} catalog={catalog} pairIds={pairs.map((p) => p.id)} baseForms={baseForms} nameOf={nameOf} best={best} open={open === step.index} editing={editing}
                  onToggle={() => setOpen(open === step.index ? null : step.index)} onSplit={editing && k > 0 ? () => setDraft(toggleRow(draft, step.index)) : null} />
              )} />
              {row.steps.map(({ index, turn }) => open === index && turn && (
                <div key={index} id={`tl-step-${index}`} className="tl-open">
                  <p><strong>After {run.played[index]!.label}</strong>
                    {turn.perEnemy.length > 0 && <span>{Object.entries(turnDamage(turn)).map(([id, d]) => `${run.session.enemies.find((e) => e.id === id)?.label ?? id} ${formatDamage(d)}`).join(" · ")}</span>}
                    {turn.action.kind === "sync" && <span>Sync CD back to 9{syncCountdownReasons(turn).map((x) => ` − ${x.less} ${x.name}`).join("")}</span>}</p>
                  {lines(stateLines({ battle: turn.after, enemies: turn.enemiesAfter }, { battle: turn.before, enemies: turn.enemiesBefore }, pairs.map((p) => p.id), baseForms, hiddenAt(index, timeline.flinchEnd)), Infinity)}
                  {developer && <p className="helper">Gauge {turn.before.moveGauge} → {turn.after.moveGauge}. {turn.range ? `Damage ${formatDamage(turn.range[0])} to ${formatDamage(turn.range[1])}. ` : ""}{turn.outcomes.join("; ")}</p>}
                </div>
              ))}
              {row.state.length > 0 && <div className="tl-end"><small>{r < timeline.rows.length - 1 ? "When the enemies attack" : "At the end"}</small>{lines(row.state, SHOWN.line)}</div>}
            </article>
          </li>
        ))}
      </ol>
    </section>
  );
}

const Tiles = ({ row, render }: { row: TimelineRow; render: (step: TimelineStep, k: number) => React.ReactNode }) => (
  <ol className="tl-tiles">
    {row.steps.map((step, k) => (
      <li key={step.index} className={step.lostBefore ? "after-lost" : ""}>
        {step.lostBefore && <span className="tl-lost">Flinch: attack lost</span>}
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

function Tile({ step, run, catalog, pairIds, baseForms, nameOf, best, open, editing, onToggle, onSplit }: {
  step: TimelineStep; run: MaxRun; catalog: PairCatalog; pairIds: string[]; baseForms: Record<string, string | undefined>; nameOf: (line: Pick<EffectLine, "side" | "who">) => string;
  best: number; open: boolean; editing: boolean; onToggle: () => void; onSplit: (() => void) | null;
}) {
  const { index, turn } = step;
  const played = run.played[index]!, result = run.steps[index]!;
  const pair = run.session.builds.find((b) => b.pair.id === played.actorId)?.pair;
  const target = turn?.action.targetPairId ? nameOf({ side: "pairs", who: turn.action.targetPairId }) : "";
  const sync = turn?.action.kind === "sync";
  const spent = turn ? spentEffects(turn) : [];
  let left = SHOWN.tile;
  const changes = turn ? turnChanges(turn, pairIds, baseForms) : [];
  const shown = changes.map((l) => { const effects = l.effects.filter((e) => !isMinor(l.side, e)).slice(0, Math.max(0, left)); left -= effects.length; return { ...l, effects }; }).filter((l) => l.effects.length);
  const hidden = [changes, shown].map((list) => list.reduce((s, l) => s + l.effects.length, 0)).reduce((a, b) => a - b);
  const body = (
    <>
      <span className="tl-tile-head">
        {pair ? <TeamPreview team={[pair.trackerPairId]} catalog={catalog} /> : null}
        <span className="tl-move">{sync && <b>Sync</b>}{played.label.replace(/ → .*$/, "")}{target && <small>on {target}</small>}</span>
        <span className="tl-figures">
          <strong>{result.status === "skipped" ? <span className="rot-bad">Not possible</span> : result.damage > 0 ? formatDamage(result.damage) : ""}</strong>
          {turn && played.kind === "action" && <small title="Sync countdown after this action">CD {turn.after.syncCountdown}</small>}
        </span>
      </span>
      {spent.length > 0 && <span className="tl-fx"><small>Used</small>{spent.map((e) => <Chip key={e.key} effect={e} kind="spent" />)}</span>}
      {shown.map((l) => <span key={`${l.side}${l.who}`} className="tl-fx"><small>{nameOf(l)}</small>{l.effects.map((e) => <Chip key={e.key} effect={e} kind={`${l.side} new`} />)}</span>)}
      {hidden > 0 && <small>+{hidden} more</small>}
      {result.waited > 0 && <small className="tl-note">Waits for {result.waited} gauge</small>}
      {[played.note, ...result.notes].filter(Boolean).map((n) => <small key={n} className="tl-note">{n}</small>)}
    </>
  );
  const className = `tl-tile ${sync ? "sync" : ""} ${best > 0 && result.damage === best ? "best" : ""}`;
  return (
    <>
      {onSplit && <button type="button" className="ghost-button tl-split" onClick={onSplit}>Enemies attack here</button>}
      {turn && !editing ? <button type="button" className={className} aria-expanded={open} aria-controls={`tl-step-${index}`} onClick={onToggle}>{body}</button> : <div className={className}>{body}</div>}
    </>
  );
}
