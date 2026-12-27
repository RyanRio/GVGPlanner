// What a rotation's team is played with, next to its moves in the rotation window: the team's gear, and every pair's lucky skill and
// sync grid. A change is played as soon as it is made and belongs to this rotation only (lib/rotation-builds.ts); the window saves it.
import { useEffect, useMemo, useRef, useState } from "react";
import type { EngineGearCatalog, EngineGearPiece, EngineGearSlot } from "@battleplanner/engine";
import { GEAR_SLOTS, GYM_GEAR_KINDS, emptyGearSlots, gearSetLines, gearSetProblems, gymGearSet, newGearSet, resolvedGearText, type GearChoice, type GearSlotName, type GearPieceData } from "../shared/gear-sets.mjs";
import { gridState, pruneSelection } from "../shared/sync-grid.mjs";
import { defaultBuildFor, gearText, hasGear, NO_GEAR, type OpenBuild } from "./lib/battle-builds";
import type { EnginePair } from "./lib/battle-engine";
import type { BuildsRun } from "./lib/attack-builds";
import type { BuildAccess } from "./lib/member-builds-data";
import { buildFromRotation, cellsApart, isChanged, NO_DRAFT, rotationBuildsFor, sameSetup, withoutFree, type RotationDraft, type Setup } from "./lib/rotation-builds";
import type { RotationGear } from "./lib/rotation-replay";
import type { SavedSimulation } from "./lib/simulations-data";
import { GearSlotEditor } from "./GearSlotEditor";
import { LuckySkillField } from "./LuckySkillField";
import SyncGridEditor, { type GridMoveLevel } from "./SyncGridEditor";
import { TeamPreview } from "./TeamPreview";
import type { ImportedMember, PairCatalog } from "./types";

const NAME_LENGTH = 60;
const CHANGED = " (changed)";
/** A grid is changed cell by cell; it is played once the clicking stops. */
const WAIT_MS = 350;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const nameOfGear = (c: GearChoice) => (c.kind === "set" ? c.set.name : "none");

export interface BuildsContext { access: BuildAccess; members: ImportedMember[]; catalog: PairCatalog; simulations: readonly SavedSimulation[]; isAdmin: boolean; onOpenBuild?: OpenBuild }

/** Builds and gear of the open attack, and changes to them. `onPlay` plays the attack with a draft; one that breaks a rule waits. */
export function useLiveBuilds(run: BuildsRun | null, { access, members, catalog, simulations }: BuildsContext, onPlay: (draft: RotationDraft) => Promise<void>) {
  const [draft, setDraft] = useState<RotationDraft>(NO_DRAFT);
  /** Counts up when a grid is replaced from outside its editor, so that it starts over. */
  const [turn, setTurn] = useState(0);
  const [gc, setGc] = useState<EngineGearCatalog | null>(null);
  const kit = run?.kit ?? null;
  useEffect(() => { kit?.gearCatalog().then(setGc, () => { /* the gear is named without its pieces */ }); }, [kit]);

  const pairs = useMemo(() => run?.session.builds.map((b) => {
    // The battle holds the pair as it was loaded; its type only names what a battle needs.
    const pair = b.pair as unknown as EnginePair, pairId = pair.trackerPairId;
    return { pairId, pair, label: catalog.byId.get(pairId)?.label ?? pairId, moveLevel: b.moveLevel as GridMoveLevel, now: { gridCellIds: [...b.selectedGridCellIds], luckySkillId: b.luckySkillId ?? null } as Setup, gear: b.gear, resolvedGear: b.resolvedGear };
  }) ?? [], [run?.session.builds, catalog]);
  const setupOf = (pairId: string): Setup => draft.builds[pairId] ?? pairs.find((p) => p.pairId === pairId)!.now;
  function setPair(pairId: string, next: Setup, restart = false) {
    const p = pairs.find((x) => x.pairId === pairId)!;
    setDraft((d) => {
      const { [pairId]: _, ...builds } = d.builds;
      return { ...d, builds: sameSetup(withoutFree(next, p.pair.grid), withoutFree(p.now, p.pair.grid)) ? builds : { ...builds, [pairId]: next } };
    });
    if (restart) setTurn((n) => n + 1);
  }

  const ownGear = draft.gear === undefined ? run?.ownGear ?? null : draft.gear;
  const defaultGear = run?.defaultGear ?? null;
  const gear: RotationGear | null = ownGear ?? (defaultGear?.kind === "set" ? { name: defaultGear.set.name, slots: defaultGear.set.slots } : null);
  const setGear = (next: RotationGear | null) => setDraft(({ gear: _, ...rest }) => (JSON.stringify(next) === JSON.stringify(run?.ownGear ?? null) ? rest : { ...rest, gear: next }));
  const setPiece = (slot: GearSlotName, piece: GearPieceData | null) => {
    const from = gear?.name ?? "Gear";
    setGear({ name: from.endsWith(CHANGED) ? from : from.slice(0, NAME_LENGTH - CHANGED.length) + CHANGED, slots: { ...(gear?.slots ?? emptyGearSlots()), [slot]: piece } });
  };

  const changed = isChanged(draft);
  const problems = useMemo(() => (!kit ? [] : [
    ...(draft.gear ? [...(GEAR_SLOTS.some((s) => draft.gear!.slots[s]) ? [] : ["The gear needs at least one piece."]), ...gearSetProblems({ ...newGearSet("", draft.gear.name), slots: draft.gear.slots }),
      ...(gc ? kit.engine.teamGearSetProblems(gc, draft.gear.slots as Record<EngineGearSlot, EngineGearPiece | null>) : [])] : []),
    ...pairs.flatMap(({ pairId, pair, label, moveLevel }) => {
      const own = draft.builds[pairId];
      if (!own) return [];
      // Saved without a grid, the pair would have the gym's default again.
      if (!own.gridCellIds.length) return pairs.find((p) => p.pairId === pairId)!.now.gridCellIds.length ? [`${label} needs at least one cell of its sync grid.`] : [];
      return gridState(pair, own.gridCellIds, moveLevel).valid ? [] : [`${label}'s sync grid breaks the rules. Press Fix above it.`];
    }),
  ]), [draft, gc, pairs, kit]);
  /** Plays what is waiting now. False when it can't be played. */
  async function flush(): Promise<boolean> {
    if (!changed) return true;
    if (problems.length) return false;
    await onPlay(draft);
    // What was changed in the meantime is played next.
    setDraft((d) => (d === draft ? NO_DRAFT : d));
    return true;
  }
  useEffect(() => {
    if (!changed || problems.length) return;
    const timer = window.setTimeout(() => void flush(), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [draft, problems]);
  return { run, kit, gc, pairs, turn, changed, problems, setupOf, setPair, gear, ownGear, defaultGear, setGear, setPiece, flush, access, simulations,
    memberName: (slug: string | null) => members.find((m) => m.id === slug)?.displayName ?? slug ?? "The gym",
    /** Forgets what wasn't played, when another attack or an earlier state is shown. */ reset: () => { setDraft(NO_DRAFT); setTurn((n) => n + 1); } };
}
export type LiveBuilds = ReturnType<typeof useLiveBuilds>;

/** The team's gear in one line, with its pieces to open. */
export function TeamGear({ live }: { live: LiveBuilds }) {
  const { kit, gc, gear, ownGear, defaultGear, access, run } = live;
  if (!run || !kit || !defaultGear) return null;
  const gymSets = run.attackTypeId === null ? [] : GYM_GEAR_KINDS.map((k) => gymGearSet(run.attackTypeId, k)!), own = access.gearSets ?? [];
  return (
    <section className="rotation-gear" aria-label="Gear">
      <label className="field"><span>Gear for the team</span>
        <select value={ownGear ? "own" : ""} onChange={(e) => {
          const set = [...gymSets, ...own].find((s) => s.id === e.target.value);
          if (set) live.setGear({ name: set.name, slots: structuredClone(set.slots) }); else if (!e.target.value) live.setGear(null);
        }}>
          {ownGear && <option value="own">{ownGear.name}</option>}
          <option value="">Team's default: {nameOfGear(defaultGear)}</option>
          {gymSets.length > 0 && <optgroup label="The gym's sets">{gymSets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>}
          {own.length > 0 && <optgroup label="Players' sets">{own.map((s) => <option key={s.id} value={s.id}>{live.memberName(s.memberSlug)}: {s.name}</option>)}</optgroup>}
        </select></label>
      {gc && (
        <details><summary>Pieces</summary>
          {gear && <ul className="gear-lines">{gearSetLines({ slots: gear.slots }, gc).map((line) => <li key={line}>{line}</li>)}</ul>}
          <div className="gear-slots">{GEAR_SLOTS.map((slot) => <GearSlotEditor key={slot} slot={slot} piece={gear?.slots[slot] ?? null} kit={kit} gc={gc} onChange={(p) => live.setPiece(slot, p)} />)}</div></details>
      )}
    </section>
  );
}

/** Under a pair's name: its lucky skill, and the button that opens its grid. */
export function PairKit({ live, pairId, open, onOpen }: { live: LiveBuilds; pairId: string; /** Its grid is open. */ open: boolean; onOpen: () => void }) {
  const p = live.pairs.find((x) => x.pairId === pairId);
  if (!p || !live.kit) return null;
  const setup = live.setupOf(pairId), { energy, limit } = gridState(p.pair, setup.gridCellIds, p.moveLevel);
  return (
    <div className="pair-kit">
      <LuckySkillField kit={live.kit} pair={p.pair} value={setup.luckySkillId} onChange={(luckySkillId) => live.setPair(pairId, { ...setup, luckySkillId })} noneAllowed={false} />
      <button type="button" className="ghost-button" aria-expanded={open} aria-controls="pair-grid" onClick={onOpen}>{open ? "Close grid" : setup.gridCellIds.length ? "Sync grid" : "No sync grid yet"}{!open && setup.gridCellIds.length > 0 && <small> {energy}/{limit}</small>}</button>
    </div>
  );
}

/** A pair's sync grid, where it comes from, and other builds to take over. */
export function PairGrid({ live, pairId, name, isAdmin, catalog, onOpenBuild, onClose }: Pick<BuildsContext, "isAdmin" | "catalog" | "onOpenBuild"> & { live: LiveBuilds; pairId: string; /** The rotation's. */ name: string; onClose: () => void }) {
  const p = live.pairs.find((x) => x.pairId === pairId), { kit, access, simulations } = live;
  const others = useMemo(() => (p ? rotationBuildsFor(pairId, simulations, p.pair.grid) : []), [pairId, simulations, p?.pair]);
  // It opens below the moves, so bring it into view.
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "start" }); }, []);
  if (!p || !kit || !live.run) return null;
  const { pair, label, moveLevel } = p, me = access.mySlug, stored = access.builds.filter((s) => s.pairId === pairId);
  const setup = live.setupOf(pairId), plain = withoutFree(setup, pair.grid), twin = (b: Setup) => sameSetup(withoutFree(b, pair.grid), plain);
  const known = stored.find((b) => b.memberSlug === null && twin(b)), gym = defaultBuildFor(access.builds, null, pairId), apart = gym ? cellsApart(withoutFree(gym, pair.grid), plain) : 0;
  const origin = live.run.gymBuilds.includes(pairId) && sameSetup(setup, p.now) ? "The gym's default build, and changes with it"
    : !plain.gridCellIds.length ? "No sync grid yet"
    : known ? `Same as the gym build "${known.name}"` : `This rotation's own build${apart ? `, ${count(apart, "cell")} apart from the gym's default` : ""}`;
  const choices = [
    ...stored.map((b) => ({ id: b.id, group: b.memberSlug === null ? "Gym builds" : "Players' builds", text: b.memberSlug === null ? b.name : `${live.memberName(b.memberSlug)}: ${b.name}`, setup: b as Setup })),
    ...others.map(({ rotations, build }) => ({ id: build.id, group: "Rotations", text: rotations.join(" · "), setup: build as Setup })),
  ].filter((c) => c.setup.gridCellIds.length > 0 && !twin(c.setup));
  const numbers = { ...NO_GEAR, ...p.gear }, worn = p.resolvedGear;
  return (
    <section id="pair-grid" ref={box} className="rotation-build" aria-label={`${label}'s sync grid`}>
      <header>
        <TeamPreview team={[pairId]} catalog={catalog} />
        <div><h4>{label}</h4><p className="helper">{origin}. Changes here belong to this rotation only.</p></div>
        <div className="button-row">
          {onOpenBuild && !known && isAdmin && plain.gridCellIds.length > 0 && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: buildFromRotation(pairId, name, setup) })}>Save as gym build…</button>}
          {onOpenBuild && me && plain.gridCellIds.length > 0 && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: buildFromRotation(pairId, name, setup, me) })}>Copy to my builds…</button>}
          {onOpenBuild && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: "list" })}>All builds</button>}
          <button className="ghost-button" type="button" onClick={onClose}>Close grid</button>
        </div>
      </header>
      <div className="rotation-kit">
        {choices.length > 0 && (
          <label className="field"><span>Take over a build</span>
            <select value="" onChange={(e) => {
              const from = choices.find((c) => c.id === e.target.value)?.setup;
              if (from) live.setPair(pairId, { gridCellIds: pruneSelection(pair, from.gridCellIds, moveLevel).selection, luckySkillId: from.luckySkillId ?? setup.luckySkillId }, true);
            }}>
              <option value="">Grid and lucky skill from…</option>
              {["Gym builds", "Players' builds", "Rotations"].map((g) => choices.some((c) => c.group === g) && <optgroup key={g} label={g}>{choices.filter((c) => c.group === g).map((c) => <option key={c.id} value={c.id}>{c.text}</option>)}</optgroup>)}
            </select></label>
        )}
        <p><small>Gets from the gear</small>{worn ? !worn.damageEffects.length && !worn.attack && !worn.specialAttack ? "Nothing for its damage" : resolvedGearText(worn, kit.engine.gearConditionText) : hasGear(numbers) ? gearText(numbers) : "Nothing"}</p>
      </div>
      <SyncGridEditor key={`${pairId}${live.turn}`} kit={kit} pair={pair} initialSelection={setup.gridCellIds} moveLevel={moveLevel}
        linkBuild={{ level: 200, potential: 20, superawakening: 5, isEx: true, exRoleUnlocked: true, luckySkillId: setup.luckySkillId }} onChange={(gridCellIds) => live.setPair(pairId, { ...setup, gridCellIds })} />
    </section>
  );
}
