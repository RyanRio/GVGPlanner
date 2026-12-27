// How one attempt is played (lib/attempt-play.ts), in the rows of BattleAttemptEditor.tsx: with a rotation, with moves changed for this
// battle only, or only described by what it leaves on the enemies. And what it comes to in its chain.
import { useState } from "react";
import { hasMoves, playKind, readPlay, withRotation, type AttemptPlay, type RotationOption } from "./lib/attempt-play";
import type { ChainEnds } from "./lib/chain-ends";
import { endsText } from "./lib/chain-ends";
import type { BattleAttempt } from "./lib/battle-plan";
import { breakName, ENEMY_CONDITIONS, MOVE_BREAKS } from "./lib/battle-engine-bridge";
import type { ChainAnswer } from "./lib/chain-results";
import { chainOf } from "./lib/chain-results";
import { formatDamage } from "./lib/damage-log";
import { shortLabel } from "./lib/pair-label";
import { LOWEST_STAT_RANK, MOST_REBUFF_RANKS, setupEffects } from "./lib/setup-effects";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import type { ImportedMember, PairCatalog } from "./types";

/** What the attempts of one battle need to be worked out together. */
export interface ChainEditing {
  options: readonly RotationOption[];
  leaderType: string;
  typeCatalog: readonly TypePairEntry[];
  answer: ChainAnswer | undefined;
  /** It is being worked out again. */
  busy: boolean;
  /** Opens an attempt's moves and builds; null while that isn't possible. */
  onMoves: ((attempt: BattleAttempt) => void) | null;
  /** In a rotation with several attacks: whether each is also listed on its own. */
  parts?: boolean;
}

const RANKS = Array.from({ length: 1 - LOWEST_STAT_RANK }, (_, i) => -i);
const [INTERFERENCES, STATUSES] = [["Confused", "Trapped", "Restrained"], ENEMY_CONDITIONS.filter((c) => !["Confused", "Trapped", "Restrained"].includes(c))];

/** What a team can leave by its pairs' tags, to start from. */
function suggestedEnds(team: readonly string[], leaderType: string, catalog: PairCatalog, typeCatalog: readonly TypePairEntry[]): ChainEnds {
  const e = setupEffects({ slots: team.map((pairId) => ({ pairId, alternates: [] })) }, leaderType, catalog.byId, typeCatalog);
  return { defenseRank: e.defense.pairIds.length ? LOWEST_STAT_RANK : 0, specialDefenseRank: e.specialDefense.pairIds.length ? LOWEST_STAT_RANK : 0, rebuffRanks: e.rebuff.pairIds.length ? MOST_REBUFF_RANKS : 0 };
}

export function PlayPicker({ attempt, index, owner, locked, chain, catalog, onChange }: {
  attempt: BattleAttempt; index: number; owner: ImportedMember | undefined; locked: boolean; chain: ChainEditing; catalog: PairCatalog; onChange: (next: BattleAttempt) => void;
}) {
  const play = readPlay(attempt.play), kind = playKind(play), { options, leaderType } = chain, option = options.find((o) => o.key === play?.rotation);
  const put = (next: AttemptPlay | undefined) => { const { play: _, ...rest } = attempt; onChange(next ? { ...rest, play: next } : rest); };
  const missing = (o: RotationOption) => (owner ? o.pairIds.filter((id) => !owner.pairs.some((p) => p.pairId === id)) : []);
  const value = kind === "rotation" ? play!.rotation! : kind;
  function pick(next: string) {
    const chosen = options.find((o) => o.key === next);
    if (chosen) onChange(withRotation(attempt, chosen));
    else if (next === "ends") put({ ends: play?.ends ?? suggestedEnds(attempt.team, leaderType, catalog, chain.typeCatalog) });
    else if (next === "new") chain.onMoves?.({ ...attempt, play: undefined });
    else put(undefined);
  }
  const own = play?.own, cheered = play?.cheer ?? Boolean((own ?? (option?.run.attack ? option.run.saved.recipe?.next?.[option.run.attack - 1] : option?.run.saved.recipe))?.enemySetup?.cheer);
  return (
    <div className="attempt-play">
      <div className="attempt-play-row">
        <label className="field"><span>How it is played</span>
          <select aria-label={`How attempt ${index + 1} is played`} disabled={locked} value={value} onChange={(e) => pick(e.target.value)}>
            <option value="none">Only the team and tickets</option>
            <option value="ends">No moves, only what it leaves</option>
            {kind === "own" && <option value="own">Moves made for this battle</option>}
            {!locked && chain.onMoves && attempt.team.length === 3 && <option value="new">New moves with this team…</option>}
            {kind === "rotation" && !option && <option value={value}>A rotation that was deleted</option>}
            {([1, 2, 3] as const).map((t) => {
              const some = options.filter((o) => o.tickets === t);
              return some.length > 0 && <optgroup key={t} label={`Rotations with ${t} ${t === 1 ? "ticket" : "tickets"}`}>
                {some.map((o) => { const lacks = missing(o); return <option key={o.key} value={o.key}>{o.name}{lacks.length ? ` (${owner!.displayName} lacks ${lacks.map((id) => shortLabel(catalog.byId.get(id), id)).join(", ")})` : ""}</option>; })}
              </optgroup>;
            })}
          </select></label>
        {hasMoves({ play }) && <>
          {chain.onMoves && (option || own) && <button type="button" className="ghost-button" onClick={() => chain.onMoves!(attempt)}>{locked ? "Look at the moves" : "Look at or change the moves"}</button>}
          <label className="inline-check"><input type="checkbox" checked={cheered} disabled={locked} onChange={(e) => put({ ...play, cheer: e.target.checked })} />Cheered</label>
          {chain.parts && kind === "rotation" && option && !option.run.shared && !option.run.saved.recipe?.next?.length && <label className="inline-check" title="Off: it is only shown under the rotations it is an attack of. It can still be picked anywhere.">
            <input type="checkbox" checked={!play!.part} disabled={locked} onChange={(e) => { const { part: _, ...rest } = play!; put(e.target.checked ? rest : { ...rest, part: true }); }} />Also listed on its own</label>}
        </>}
      </div>
      {kind === "rotation" && own && <p className="helper">The moves or builds were changed for this battle only.{" "}
        {!locked && option && <button type="button" className="link-button" onClick={() => { const { own: _, ...rest } = play!; put({ ...rest, version: option.run.saved.id }); }}>Use the rotation as it is saved</button>}</p>}
      {hasMoves({ play }) && (play!.before || chainOf(chain.answer)?.played.steps.some((s) => s.blind)) && (play!.before
        ? <><EndsEditor title="Before it, every enemy already has" ends={play!.before} leaderType={leaderType} disabled={locked} onChange={(before) => put({ ...play, before })} />
          {!locked && <button type="button" className="link-button" onClick={() => { const { before: _, ...rest } = play!; put(rest); }}>Leave that out</button>}</>
        : !locked && <p className="helper">Reports only say the HP. What the planned attempts left still counts. <button type="button" className="link-button" onClick={() => put({ ...play, before: {} })}>Add what an unplanned attack left</button></p>)}
      {kind === "ends" && <EndsEditor ends={play!.ends!} leaderType={leaderType} disabled={locked} onChange={(ends) => put({ ends })} />}
    </div>
  );
}

function EndsEditor({ title, ends, leaderType, disabled, onChange }: { /** Instead of after it; without damage. */ title?: string; ends: ChainEnds; leaderType: string; disabled: boolean; onChange: (ends: ChainEnds) => void }) {
  const conditions = ends.conditions ?? [], breaks = ends.breaks ?? [], status = conditions.find((c) => STATUSES.includes(c)) ?? "";
  const rank = (text: string, value: number | undefined, key: "defenseRank" | "specialDefenseRank") => (
    <label className="field"><span>{text}</span><select disabled={disabled} value={value ?? 0} onChange={(e) => onChange({ ...ends, [key]: Number(e.target.value) })}>{RANKS.map((r) => <option key={r} value={r}>{r ? `−${-r}` : "as it was"}</option>)}</select></label>);
  const damage = (text: string, key: "center" | "side") => (
    <label className="field"><span>{text}</span><Millions disabled={disabled} value={ends.damage?.[key] ?? 0} onChange={(n) => { const next = { center: 0, side: 0, ...ends.damage, [key]: n }; onChange({ ...ends, damage: next.center || next.side ? next : undefined }); }} /></label>);
  return (
    <fieldset className="attempt-ends">
      <legend>{title ?? "After it, every enemy has"}</legend>
      {rank("Def", ends.defenseRank, "defenseRank")}
      {rank("Sp. Def", ends.specialDefenseRank, "specialDefenseRank")}
      <label className="field"><span>{leaderType} rebuff</span><select disabled={disabled} value={ends.rebuffRanks ?? 0} onChange={(e) => onChange({ ...ends, rebuffRanks: Number(e.target.value) })}>{[0, 1, 2, 3].map((r) => <option key={r} value={r}>{r ? `−${r}` : "as it was"}</option>)}</select></label>
      <label className="field"><span>Status</span><select disabled={disabled} value={status} onChange={(e) => onChange({ ...ends, conditions: [...(e.target.value ? [e.target.value] : []), ...conditions.filter((c) => c !== status)] })}><option value="">as it was</option>{STATUSES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
      {!title && (ends.hp ? (["center", "left", "right"] as const).map((key) => <label className="field" key={key}><span>{key === "center" ? "Center" : key === "left" ? "Left side" : "Right side"} HP left (M)</span>
        <Millions disabled={disabled} value={ends.hp![key]} onChange={(n) => onChange({ ...ends, hp: { ...ends.hp!, [key]: n } })} /></label>) : <>
        {damage("Center damage (M)", "center")}
        {damage("Each side (M)", "side")}
      </>)}
      <div className="attempt-ends-more">{INTERFERENCES.map((c) => <label key={c} className="inline-check"><input type="checkbox" disabled={disabled} checked={conditions.includes(c)} onChange={(e) => onChange({ ...ends, conditions: e.target.checked ? [...conditions, c] : conditions.filter((x) => x !== c) })} />{c}</label>)}
        {MOVE_BREAKS.map((b) => <label key={b} className="inline-check"><input type="checkbox" disabled={disabled} checked={breaks.includes(b)} onChange={(e) => onChange({ ...ends, breaks: MOVE_BREAKS.filter((x) => (x === b ? e.target.checked : breaks.includes(x))) })} />{breakName(b)}</label>)}</div>
    </fieldset>
  );
}

/** Damage typed in millions. */
function Millions({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (damage: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return <input inputMode="decimal" disabled={disabled} placeholder="0" value={typed ?? (value ? String(+(value / 1e6).toFixed(3)) : "")} onBlur={() => setTyped(null)}
    onChange={(e) => { setTyped(e.target.value); const n = Number(e.target.value.replace(",", ".") || 0); if (Number.isFinite(n) && n >= 0) onChange(Math.round(n * 1e6)); }} />;
}

/** What it does, and what the enemies have left after it. */
export function PlayResult({ attempt, chain }: { attempt: BattleAttempt; chain: ChainEditing }) {
  const play = readPlay(attempt.play), kind = playKind(play), step = chainOf(chain.answer)?.played.steps.find((s) => s.id === attempt.id);
  if (kind === "none" && !step) return null;
  const option = chain.options.find((o) => o.key === play?.rotation), name = kind === "none" ? step!.by ?? "" : kind === "ends" ? `Leaves ${endsText(play!.ends!, chain.leaderType) || "nothing"}` : kind === "own" ? "Moves made for this battle" : option?.name ?? "Deleted rotation";
  return (
    <span className={`attempt-result ${chain.busy ? "busy" : ""}`}>
      <span className="attempt-result-name">{name}{kind === "rotation" && play!.own ? " (changed here)" : ""}</span>
      {!step ? chain.busy && <span>Working it out…</span> : step.over ? <strong>Not needed, every enemy is down</strong> : !step.open && <>
        {step.damage !== null && <strong>{step.reported ? `Reported: ${formatDamage(step.damage)}` : formatDamage(step.damage)}</strong>}
        <span>{step.health.every((e) => e.down) ? "All down" : `Left: ${step.health.map((e) => (e.down ? "down" : e.left ? formatDamage(e.left.mean) : "?")).join(" · ")}`}</span>
      </>}
      {step?.notes.map((n) => <small key={n} className="warning">{n}.</small>)}
    </span>
  );
}
