// Rotations › Builds: what the team is played with, in one place: its gear, and every pair's lucky skill and sync grid. Changes are
// played at once to show what they do to the damage, and belong to this rotation only (lib/rotation-builds.ts).
import { useEffect, useMemo, useState } from "react";
import type { EngineGearCatalog, EngineGearPiece, EngineGearSlot } from "@battleplanner/engine";
import { GEAR_SLOTS, GYM_GEAR_KINDS, emptyGearSlots, gearSetLines, gearSetProblems, gymGearSet, newGearSet, resolvedGearText, type GearChoice, type GearSlotName, type GearPieceData } from "../shared/gear-sets.mjs";
import { gridState, pruneSelection } from "../shared/sync-grid.mjs";
import { defaultBuildFor, gearText, hasGear, NO_GEAR, type OpenBuild } from "./lib/battle-builds";
import type { EnginePair } from "./lib/battle-engine";
import { formatDamage } from "./lib/damage-log";
import type { BuildsRun } from "./lib/attack-builds";
import type { BuildAccess } from "./lib/member-builds-data";
import { buildFromRotation, cellsApart, isChanged, NO_DRAFT, rotationBuildsFor, sameSetup, withoutFree, type RotationDraft, type Setup } from "./lib/rotation-builds";
import type { RotationGear } from "./lib/rotation-replay";
import type { SavedSimulation } from "./lib/simulations-data";
import { GearSlotEditor } from "./GearSlotEditor";
import SyncGridEditor, { type GridMoveLevel } from "./SyncGridEditor";
import { TeamPreview } from "./TeamPreview";
import type { ImportedMember, PairCatalog } from "./types";

const NAME_LENGTH = 60;
const CHANGED = " (changed)";
const message = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e));
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const lost = (runs: readonly BuildsRun[]) => runs.reduce((n, r) => n + r.steps.filter((s) => s.status === "skipped" && !s.over).length, 0);
const total = (runs: readonly BuildsRun[]) => runs.reduce((n, r) => n + r.total, 0);
const allFall = (runs: readonly BuildsRun[]) => runs.at(-1)!.health.every((e) => e.down || e.gone >= 0.99);
const nameOfGear = (c: GearChoice) => (c.kind === "set" ? c.set.name : "none");

export function RotationBuilds({ run, all, attack, name, draft, onDraft, onPlay, onSave, copyOnly, inSimulator = false, access, members, catalog, simulations, isAdmin, onOpenBuild }: {
  run: BuildsRun; /** The runs its damage is told by: itself, or every attack of its chain. */ all: readonly BuildsRun[]; /** Its place among them. */ attack: number;
  name: string; draft: RotationDraft; onDraft: (draft: RotationDraft) => void;
  /** Plays `all` with the draft. */ onPlay: (draft: RotationDraft) => Promise<BuildsRun[]>;
  /** null: only for looking at. */ onSave: ((draft: RotationDraft, copy: boolean) => Promise<void>) | null; /** The rotation isn't theirs to change. */ copyOnly: boolean;
  /** Changes one attack of the rotation that is open there, which is saved as a whole later. */ inSimulator?: boolean;
  access: BuildAccess; members: ImportedMember[]; catalog: PairCatalog; simulations: readonly SavedSimulation[]; isAdmin: boolean; onOpenBuild?: OpenBuild;
}) {
  const me = access.mySlug, { kit } = run, { engine } = kit;
  const [gc, setGc] = useState<EngineGearCatalog | null>(null);
  const [preview, setPreview] = useState<{ draft: RotationDraft; runs: BuildsRun[] } | { draft: RotationDraft; error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Counts up when a grid is replaced, so that its editor starts over. */
  const [turn, setTurn] = useState(0);
  useEffect(() => { kit.gearCatalog().then(setGc, () => { /* the gear is named without its pieces */ }); }, [kit]);

  const pairs = useMemo(() => run.session.builds.map((b) => {
    // The battle holds the pair as it was loaded; its type only names what a battle needs.
    const pair = b.pair as unknown as EnginePair, pairId = pair.trackerPairId;
    return { pairId, pair, moveLevel: b.moveLevel as GridMoveLevel, saved: { gridCellIds: [...b.selectedGridCellIds], luckySkillId: b.luckySkillId ?? null } as Setup,
      stored: access.builds.filter((s) => s.pairId === pairId), others: rotationBuildsFor(pairId, simulations, pair.grid) };
  }), [run, access.builds, simulations]);

  /* ---------- gear ---------- */
  const ownGear = draft.gear === undefined ? run.ownGear : draft.gear;
  const gear: RotationGear | null = ownGear ?? (run.defaultGear.kind === "set" ? { name: run.defaultGear.set.name, slots: run.defaultGear.set.slots } : null);
  const setGear = (next: RotationGear | null) => {
    const { gear: _, ...rest } = draft;
    onDraft(JSON.stringify(next) === JSON.stringify(run.ownGear) ? rest : { ...rest, gear: next });
  };
  const setPiece = (slot: GearSlotName, piece: GearPieceData | null) => {
    const from = gear?.name ?? "Gear";
    setGear({ name: from.endsWith(CHANGED) ? from : from.slice(0, NAME_LENGTH - CHANGED.length) + CHANGED, slots: { ...(gear?.slots ?? emptyGearSlots()), [slot]: piece } });
  };
  const gymSets = run.attackTypeId === null ? [] : GYM_GEAR_KINDS.map((k) => gymGearSet(run.attackTypeId, k)!);
  const memberName = (slug: string | null) => members.find((m) => m.id === slug)?.displayName ?? slug ?? "The gym";
  const sets = [...gymSets, ...(access.gearSets ?? [])];

  /* ---------- pairs ---------- */
  function setPair(p: (typeof pairs)[number], next: Setup, restart = false) {
    const { [p.pairId]: _, ...builds } = draft.builds;
    const same = sameSetup(withoutFree(next, p.pair.grid), withoutFree(p.saved, p.pair.grid));
    onDraft({ ...draft, builds: same ? builds : { ...builds, [p.pairId]: next } });
    if (restart) setTurn((n) => n + 1);
  }
  const lucky = (id: number | null) => (id === null ? "No lucky skill" : engine.LUCKY_SKILLS.find((s) => s.id === id)?.name ?? `Lucky skill ${id}`);
  const labelOf = (pairId: string) => catalog.byId.get(pairId)?.label ?? pairId;

  /* ---------- the draft ---------- */
  const changed = isChanged(draft);
  const problems = useMemo(() => [
    ...(draft.gear ? [...(GEAR_SLOTS.some((s) => draft.gear!.slots[s]) ? [] : ["The gear needs at least one piece."]), ...gearSetProblems({ ...newGearSet("", draft.gear.name), slots: draft.gear.slots }),
      ...(gc ? engine.teamGearSetProblems(gc, draft.gear.slots as Record<EngineGearSlot, EngineGearPiece | null>) : [])] : []),
    ...pairs.flatMap(({ pairId, pair, moveLevel }) => {
      const own = draft.builds[pairId];
      if (!own) return [];
      return !own.gridCellIds.length ? [`${labelOf(pairId)} needs at least one cell of its sync grid.`] : gridState(pair, own.gridCellIds, moveLevel).valid ? [] : [`${labelOf(pairId)}'s sync grid breaks the rules. Press Fix above it.`];
    }),
  ], [draft, gc, pairs]);
  const wrong = problems.length > 0;
  useEffect(() => {
    if (!changed || wrong) { setPreview(null); return; }
    let stale = false;
    const timer = window.setTimeout(() => {
      onPlay(draft).then((runs) => { if (!stale) setPreview({ draft, runs }); }, (e) => { if (!stale) setPreview({ draft, error: message(e) }); });
    }, 300);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [draft, run, changed, wrong]);
  const played = preview && "runs" in preview ? preview.runs : null, fresh = preview?.draft === draft;
  /** The battle with the changes, once it was played. */
  const now = (fresh && played?.[attack]) || run;
  async function save(copy: boolean) {
    setBusy(true);
    try { await onSave!(draft, copy); setError(""); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const before = total(all), after = played && total(played), gone = played ? lost(played) - lost(all) : 0;

  return (
    <div className="rotation-builds">
      <p className="helper">{inSimulator ? "What you change here belongs to this attack. The other attacks and the gym's builds stay as they are." : onSave ? "What you change here belongs to this rotation. The gym's builds and other rotations stay as they are." : "This rotation's own copies: they don't change when somebody edits a build."}</p>
      <section className="rotation-gear" aria-label="Gear">
        <header>
          <div><h4>Gear</h4><p className="helper">One Bandana, Bracelet and Pin, shared by the three pairs.</p></div>
          {onSave ? (
            <label className="field"><span>Gear set</span>
              <select value={ownGear ? "own" : ""} onChange={(e) => {
                const set = sets.find((s) => s.id === e.target.value);
                if (set) setGear({ name: set.name, slots: structuredClone(set.slots) }); else if (!e.target.value) setGear(null);
              }}>
                {ownGear && <option value="own">{ownGear.name}</option>}
                <option value="">Team's default: {nameOfGear(run.defaultGear)}</option>
                {gymSets.length > 0 && <optgroup label="The gym's sets">{gymSets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>}
                {(access.gearSets ?? []).length > 0 && <optgroup label="Players' sets">{access.gearSets.map((s) => <option key={s.id} value={s.id}>{memberName(s.memberSlug)}: {s.name}</option>)}</optgroup>}
              </select></label>
          ) : <strong>{gear?.name ?? "No gear set"}</strong>}
        </header>
        {gear && <ul className="gear-lines">{gearSetLines({ slots: gear.slots }, gc).map((line) => <li key={line}>{line}</li>)}</ul>}
        {onSave && gc && (
          <details><summary>Change the pieces</summary>
            <div className="gear-slots">{GEAR_SLOTS.map((slot) => <GearSlotEditor key={slot} slot={slot} piece={gear?.slots[slot] ?? null} kit={kit} gc={gc} onChange={(p) => setPiece(slot, p)} />)}</div></details>
        )}
      </section>

      {pairs.map((p) => {
        const { pairId, pair, moveLevel, saved, stored, others } = p;
        const label = labelOf(pairId), setup = draft.builds[pairId] ?? saved, plain = withoutFree(setup, pair.grid);
        const twin = (b: Setup) => sameSetup(withoutFree(b, pair.grid), plain);
        const known = stored.find((b) => b.memberSlug === null && twin(b)), gym = defaultBuildFor(access.builds, null, pairId);
        const apart = gym ? cellsApart(withoutFree(gym, pair.grid), plain) : 0;
        const origin = draft.builds[pairId] ? `Changed, not ${inSimulator ? "used" : "saved"} yet` : run.gymBuilds.includes(pairId) ? "The gym's default build, and changes with it"
          : !plain.gridCellIds.length ? "No sync grid yet"
          : known ? `Same as the gym build "${known.name}"` : `This rotation's own build${apart ? `, ${count(apart, "cell")} apart from the gym's default` : ""}`;
        const worn = now.session.builds.find((b) => b.pair.trackerPairId === pairId), numbers = { ...NO_GEAR, ...worn?.gear };
        const choices = [
          ...stored.map((b) => ({ id: b.id, group: b.memberSlug === null ? "Gym builds" : "Players' builds", text: b.memberSlug === null ? b.name : `${memberName(b.memberSlug)}: ${b.name}`, setup: b as Setup })),
          ...others.map(({ rotations, build }) => ({ id: build.id, group: "Rotations", text: rotations.join(" · "), setup: build as Setup })),
        ].filter((c) => c.setup.gridCellIds.length > 0 && !twin(c.setup));
        return (
          <section key={pairId} className="rotation-build" aria-label={`${label}'s build`}>
            <header>
              <TeamPreview team={[pairId]} catalog={catalog} />
              <div><h4>{label}</h4><p className="helper">{origin}</p></div>
              {onOpenBuild && (
                <div className="button-row">
                  {!known && isAdmin && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: buildFromRotation(pairId, name, setup) })}>Save as gym build…</button>}
                  {me && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: buildFromRotation(pairId, name, setup, me) })}>Copy to my builds…</button>}
                  <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: "list" })}>All builds</button>
                </div>
              )}
            </header>
            <div className="rotation-kit">
              {onSave ? (
                <>
                  <label className="field"><span>Lucky skill</span>
                    <select value={setup.luckySkillId ?? ""} onChange={(e) => setPair(p, { ...setup, luckySkillId: Number(e.target.value) })}>
                      {setup.luckySkillId === null && <option value="">None</option>}
                      {engine.LUCKY_SKILLS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      {setup.luckySkillId !== null && !engine.LUCKY_SKILLS.some((s) => s.id === setup.luckySkillId) && <option value={setup.luckySkillId}>{lucky(setup.luckySkillId)}</option>}
                    </select></label>
                  {choices.length > 0 && (
                    <label className="field"><span>Take over a build</span>
                      <select value="" onChange={(e) => {
                        const from = choices.find((c) => c.id === e.target.value)?.setup;
                        if (from) setPair(p, { gridCellIds: pruneSelection(pair, from.gridCellIds, moveLevel).selection, luckySkillId: from.luckySkillId ?? setup.luckySkillId }, true);
                      }}>
                        <option value="">Grid and lucky skill from…</option>
                        {["Gym builds", "Players' builds", "Rotations"].map((g) => choices.some((c) => c.group === g) && <optgroup key={g} label={g}>{choices.filter((c) => c.group === g).map((c) => <option key={c.id} value={c.id}>{c.text}</option>)}</optgroup>)}
                      </select></label>
                  )}
                </>
              ) : <p><small>Lucky skill</small>{lucky(setup.luckySkillId)}</p>}
              <p><small>Gets from the gear</small>{worn?.resolvedGear ? !worn.resolvedGear.damageEffects.length && !worn.resolvedGear.attack && !worn.resolvedGear.specialAttack ? "Nothing for its damage" : resolvedGearText(worn.resolvedGear, engine.gearConditionText) : hasGear(numbers) ? gearText(numbers) : "Nothing"}</p>
            </div>
            <details open><summary>Sync grid</summary>
              <SyncGridEditor key={`${turn}${onSave ? "" : setup.gridCellIds.join()}`} kit={kit} pair={pair} initialSelection={setup.gridCellIds} moveLevel={moveLevel} readOnly={!onSave}
                linkBuild={{ level: 200, potential: 20, superawakening: 5, isEx: true, exRoleUnlocked: true, luckySkillId: setup.luckySkillId }} onChange={(gridCellIds) => setPair(p, { ...setup, gridCellIds })} />
            </details>
          </section>
        );
      })}

      {onSave && changed && (
        <div className="build-savebar rotation-savebar">
          {wrong ? <p className="warning">{problems.join(" ")}</p>
            : preview && "error" in preview && fresh ? <p className="warning">{preview.error}</p>
            : <p role="status">{!played || !fresh ? "Working out the damage…" : inSimulator && !run.session.history.length ? "No moves yet, so there is no damage to compare." : <>
                <strong>{formatDamage(after!)}</strong> with these changes, {formatDamage(before)} without{before > 0 && Math.abs(after! / before - 1) >= 0.0005 && ` (${after! > before ? "+" : "−"}${Math.abs((after! / before - 1) * 100).toFixed(1)}%)`}.
                {allFall(all) && allFall(played) && " Every enemy falls either way, so pick a higher circuit to see the difference."}</>}</p>}
          {fresh && gone > 0 && <p className="warning">{count(gone, "step")} of the rotation {gone === 1 ? "isn't" : "aren't"} possible any more{inSimulator ? `, so ${gone === 1 ? "it is" : "they are"} left out.` : ". The Timeline shows which after saving."}</p>}
          {error && <p className="warning" role="alert">{error}</p>}
          <div className="button-row">
            {!copyOnly && <button className="primary-button" type="button" disabled={busy || !fresh || !played} onClick={() => void save(false)}>{inSimulator ? "Use these builds" : "Save"}</button>}
            {!inSimulator && <button className={copyOnly ? "primary-button" : "ghost-button"} type="button" disabled={busy || !fresh || !played} onClick={() => void save(true)}>Save as copy</button>}
            <button className="ghost-button" type="button" disabled={busy} onClick={() => { onDraft(NO_DRAFT); setTurn((n) => n + 1); }}>Discard</button>
          </div>
        </div>
      )}
    </div>
  );
}
