// The build window: one pair's saved builds and their editor (progress, lucky skill, gear numbers, sync grid), opened
// over whatever needs a build (team cards, the team editor, damage check, simulator, Builds tab). Everyone sees every
// build; Discord-linked members edit their own and copy others'; admins edit any build and the gym's.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildProblems, buildSummary, copyBuild, defaultBuildFor, effectivePotential, gearText, hasGear, rosterProgress, startBuild, type BuildRequest, type MemberBuild } from "./lib/battle-builds";
import { loadBattleKit, type BattleKit, type EnginePair } from "./lib/battle-engine";
import type { MoveLevel, Superawakening } from "./lib/battle-engine-bridge";
import { deleteMemberBuild, saveMemberBuild, setDefaultMemberBuild, type BuildAccess } from "./lib/member-builds-data";
import { cellsApart, rotationBuildsFor, sameSetup, withoutFree } from "./lib/rotation-builds";
import type { SavedSimulation } from "./lib/simulations-data";
import SyncGridEditor from "./SyncGridEditor";
import { TeamPreview } from "./TeamPreview";
import type { ImportedMember, PairCatalog } from "./types";

const cloneBuild = (b: MemberBuild): MemberBuild => ({ ...b, gridCellIds: [...b.gridCellIds], gear: { ...b.gear } });

export default function PairBuildDialog({ request, members, catalog, access, simulations, isAdmin, onChanged, onClose }: {
  request: BuildRequest;
  members: ImportedMember[];
  catalog: PairCatalog;
  access: BuildAccess;
  /** Saved rotations, whose builds are listed too. */
  simulations: readonly SavedSimulation[];
  isAdmin: boolean;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const { pairId, start } = request;
  const me = access.mySlug;
  const forPair = access.builds.filter((b) => b.pairId === pairId);
  /** The pair's grid, to tell builds apart that only list free cells differently; null until loaded. */
  const [battle, setBattle] = useState<{ kit: BattleKit; pair: EnginePair } | null>(null);
  const plain = <S extends Pick<MemberBuild, "gridCellIds" | "luckySkillId">>(b: S) => withoutFree(b, battle?.pair.grid ?? []);
  const inRotations = useMemo(() => rotationBuildsFor(pairId, simulations, battle?.pair.grid), [pairId, simulations, battle]);
  const usedIn = (b: MemberBuild) => inRotations.find(({ build }) => sameSetup(plain(b), plain(build)))?.rotations ?? [];
  // One the gym has saved is listed as a gym build only, with its rotations.
  const fromRotations = inRotations.filter(({ build }) => !forPair.some((b) => b.memberSlug === null && sameSetup(plain(b), plain(build))));
  const gymDefault = defaultBuildFor(access.builds, null, pairId);
  /** The build whose grid is shown in the list. */
  const [shownGrid, setShownGrid] = useState<string | null>(null);
  const owners = members.filter((m) => m.pairs.some((p) => p.pairId === pairId));
  const canWrite = (slug: string | null) => isAdmin || (slug !== null && slug === me);
  const memberName = (slug: string | null) => (slug ? members.find((m) => m.id === slug)?.displayName ?? slug : "the gym");
  const [editing, setEditing] = useState<MemberBuild | null>(() => {
    if (typeof start === "object") return cloneBuild(start);
    if (start === "gym" && isAdmin) return startBuild(access.builds, pairId, null);
    if (start === "mine" && me) return startBuild(access.builds, pairId, me);
    // Nothing to list yet: go straight to a new build.
    return forPair.length || fromRotations.length ? null : isAdmin ? startBuild(access.builds, pairId, null) : me ? startBuild(access.builds, pairId, me) : null;
  });
  const [openedInEditor] = useState(editing !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const dirty = useRef(false);
  const onDirty = useCallback((value: boolean) => { dirty.current = value; }, []);

  useEffect(() => {
    let stale = false;
    loadBattleKit().then(async (kit) => {
      const engineId = kit.crosswalk([pairId]).byGvgId.get(pairId);
      if (engineId) { const loaded = await kit.loadPair(engineId); if (!stale) setBattle({ kit, pair: loaded }); }
    }).catch(() => { /* listed without the lucky skill's name and the grid */ });
    return () => { stale = true; };
  }, [pairId]);
  const luckyName = (id: number) => battle?.kit.engine.LUCKY_SKILLS.find((s) => s.id === id)?.name ?? "lucky skill";
  const gridButton = (b: MemberBuild) => battle && b.gridCellIds.length > 0 && <button className="ghost-button" type="button" aria-expanded={shownGrid === b.id} onClick={() => setShownGrid(shownGrid === b.id ? null : b.id)}>{shownGrid === b.id ? "Hide grid" : "Show grid"}</button>;
  const gridOf = (b: MemberBuild) => battle && shownGrid === b.id && <SyncGridEditor kit={battle.kit} pair={battle.pair} initialSelection={b.gridCellIds} moveLevel={b.moveLevel ?? 5} readOnly onChange={() => {}} />;

  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);

  const mayDiscard = () => !busy && (!dirty.current || window.confirm("Discard the changes to this build?"));
  const close = () => { if (mayDiscard()) onClose(); };
  function edit(b: MemberBuild | null) { dirty.current = false; setError(""); setEditing(b); }

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    try { await work(); await onChanged(); setError(""); return true; } catch (e) { setError(e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e)); return false; } finally { setBusy(false); }
  }
  async function save(b: MemberBuild) {
    if (!await act(() => saveMemberBuild(b, access.memberIds))) return;
    request.onSaved?.(b);
    if (openedInEditor) onClose(); else edit(null);
  }

  const pair = catalog.byId.get(pairId);
  const label = pair?.label ?? pairId;
  const groups: [string, MemberBuild[]][] = [
    ["Gym builds", forPair.filter((b) => b.memberSlug === null)],
    ["Yours", forPair.filter((b) => me && b.memberSlug === me)],
    ["Gym-mates", forPair.filter((b) => b.memberSlug !== null && b.memberSlug !== me).sort((a, b) => memberName(a.memberSlug).localeCompare(memberName(b.memberSlug)))],
  ];

  return (
    <dialog ref={ref} className="build-dialog" aria-labelledby="build-dialog-title"
      onCancel={(e) => { e.preventDefault(); close(); }} onClose={onClose} onMouseDown={(e) => { if (e.target === ref.current) close(); }}>
      <div className="build-dialog-body">
        <header className="build-dialog-head">
          <TeamPreview team={[pairId]} catalog={catalog} />
          <div>
            <h2 id="build-dialog-title">{label}</h2>
            <p className="helper">{editing ? `${editing.memberSlug === null ? "Gym build, for everyone" : `${memberName(editing.memberSlug)}'s build`}` : [pair?.type, pair?.roleLabel].filter(Boolean).join(" · ")}</p>
          </div>
          <button className="ghost-button" type="button" disabled={busy} onClick={close}>Close</button>
        </header>
        {editing ? (
          <BuildEditor key={editing.id} initial={editing} label={label} hasExRole={Boolean(pair?.exRoleLabel)} members={members} isAdmin={isAdmin} me={me} busy={busy} error={error} onDirty={onDirty}
            onCancel={() => { if (openedInEditor) close(); else if (mayDiscard()) edit(null); }} onSave={(b) => void save(b)} />
        ) : (
          <div className="step-body">
            {(me || isAdmin) && (
              <div className="button-row">
                {isAdmin && <button className="primary-button" type="button" disabled={busy} onClick={() => edit(startBuild(access.builds, pairId, null))}>New gym build</button>}
                {me && <button className={isAdmin ? "ghost-button" : "primary-button"} type="button" disabled={busy} onClick={() => edit(startBuild(access.builds, pairId, me))}>New build for you</button>}
              </div>
            )}
            {error && <p className="warning" role="alert">{error}</p>}
            {!forPair.length && <p className="empty-state">No saved builds yet.{!me && !isAdmin && " Sign in with Discord to save your own."}</p>}
            {groups.map(([title, list]) => list.length > 0 && (
              <section key={title} className="build-group">
                <h3>{title}</h3>
                <div className="build-grid">
                  {list.map((b) => (
                    <article key={b.id} className={`build-card ${shownGrid === b.id ? "wide" : ""}`}>
                      <header>
                        {b.isDefault && <span className="badge" title="Used by the damage check">★ default</span>}
                        <strong>{b.name}</strong>
                        {b.memberSlug && b.memberSlug !== me && <small>{memberName(b.memberSlug)}</small>}
                      </header>
                      <p>{buildSummary(b)}</p>
                      {b.luckySkillId && <p>{luckyName(b.luckySkillId)}</p>}
                      {usedIn(b).length > 0 && <p className="helper">Same grid and lucky skill in: {usedIn(b).join(" · ")}</p>}
                      {b.notes && <p className="helper">{b.notes}</p>}
                      {b.copiedFromId && <small className="muted-text">Copied from another build</small>}
                      <div className="button-row">
                        {gridButton(b)}
                        {canWrite(b.memberSlug) && <button className="ghost-button" type="button" disabled={busy} onClick={() => edit(cloneBuild(b))}>Edit</button>}
                        {canWrite(b.memberSlug) && !b.isDefault && <button className="ghost-button" type="button" disabled={busy} onClick={() => void act(() => setDefaultMemberBuild(b.id))}>Make default</button>}
                        {me && b.memberSlug !== me && <button className="ghost-button" type="button" disabled={busy} onClick={() => edit(copyBuild(b, me, memberName(b.memberSlug)))}>Copy to my roster</button>}
                        {canWrite(b.memberSlug) && <button className="ghost-button danger" type="button" disabled={busy}
                          onClick={() => { if (window.confirm(`Delete build "${b.name}"?`)) void act(() => deleteMemberBuild(b.id)); }}>Delete</button>}
                      </div>
                      {gridOf(b)}
                      {isAdmin && (
                        <div className="copy-to">
                          <select aria-label={`Copy ${b.name} to`} value="" disabled={busy}
                            onChange={(e) => { if (e.target.value) edit(copyBuild(b, e.target.value === "gym" ? null : e.target.value, memberName(b.memberSlug))); }}>
                            <option value="">Copy to…</option>
                            {b.memberSlug !== null && <option value="gym">The whole gym</option>}
                            {owners.filter((m) => m.id !== b.memberSlug).map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                          </select>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            ))}
            {fromRotations.length > 0 && (
              <section className="build-group">
                <h3>In rotations</h3>
                <p className="helper">Copies that belong to the rotations, so that editing a build never changes a rotation's damage. Change one in its rotation, under Builds.</p>
                <div className="build-grid">
                  {fromRotations.map(({ rotations, build }) => (
                    <article key={build.id} className={`build-card ${shownGrid === build.id ? "wide" : ""}`}>
                      <header><strong>{rotations.join(" · ")}</strong></header>
                      <p>{plain(build).gridCellIds.length} grid cells{build.luckySkillId ? ` · ${luckyName(build.luckySkillId)}` : ""}</p>
                      {gymDefault && battle && <p className="helper">{cellsApart(plain(gymDefault), plain(build)) || "No"} cells apart from the gym's default</p>}
                      <div className="button-row">
                        {gridButton(build)}
                        {isAdmin && <button className="ghost-button" type="button" disabled={busy} onClick={() => edit(cloneBuild(build))}>Save as gym build…</button>}
                        {me && <button className="ghost-button" type="button" disabled={busy} onClick={() => edit({ ...cloneBuild(build), memberSlug: me })}>Copy to my builds…</button>}
                      </div>
                      {gridOf(build)}
                    </article>
                  ))}
                </div>
              </section>
            )}
            <p className="helper">Owned by {owners.length ? owners.map((m) => `${m.displayName}${forPair.some((b) => b.memberSlug === m.id) ? " ★" : ""}`).join(", ") : "nobody"}{owners.length ? " (★ has a saved build)" : ""}.</p>
          </div>
        )}
      </div>
    </dialog>
  );
}

function BuildEditor({
  initial, label, hasExRole, members, isAdmin, me, onCancel, onSave, onDirty, busy, error,
}: {
  initial: MemberBuild; label: string; hasExRole: boolean; members: ImportedMember[]; isAdmin: boolean; me: string | null;
  onCancel: () => void; onSave: (b: MemberBuild) => void; onDirty: (dirty: boolean) => void; busy: boolean; error: string;
}) {
  const [b, setB] = useState(initial);
  const [kit, setKit] = useState<BattleKit | null>(null);
  const [pair, setPair] = useState<EnginePair | null>(null);
  const [kitError, setKitError] = useState("");
  useEffect(() => {
    let stale = false;
    loadBattleKit().then(async (k) => {
      const engineId = k.crosswalk([initial.pairId]).byGvgId.get(initial.pairId);
      if (!engineId) throw new Error(`No battle data for ${label}: the grid can't be edited.`);
      const p = await k.loadPair(engineId);
      if (!stale) { setKit(k); setPair(p); }
    }).catch((e) => { if (!stale) setKitError(e instanceof Error ? e.message : String(e)); });
    return () => { stale = true; };
  }, [initial.pairId, label]);

  useEffect(() => onDirty(JSON.stringify(b) !== JSON.stringify(initial)), [b, initial, onDirty]);

  const set = <K extends keyof MemberBuild>(key: K, value: MemberBuild[K]) => setB((prev) => ({ ...prev, [key]: value }));
  const owner = members.find((m) => m.id === b.memberSlug);
  const roster = owner?.pairs.find((p) => p.pairId === b.pairId);
  const progress = roster ? rosterProgress(roster) : null;
  const effectiveMoveLevel = (b.moveLevel ?? progress?.moveLevel ?? 5) as MoveLevel;
  const isEx = b.isEx ?? progress?.isEx ?? false;
  const problems = [...buildProblems(b), ...(owner && !roster && b.moveLevel === null ? [`${owner.displayName} has no roster entry for this pair: set a move level.`] : [])];

  const tri = (value: boolean | null) => (value === null ? "" : value ? "yes" : "no");
  const fromTri = (v: string) => (v === "" ? null : v === "yes");
  const fromRoster = (text: string) => (b.memberSlug === null ? "Each member's own" : `From roster (${progress ? `roster: ${text}` : "no roster entry"})`);

  return (
    <form className="step-body build-editor" onSubmit={(e) => { e.preventDefault(); if (!problems.length) onSave({ ...b, potential: effectivePotential(b.potential, b.isEx) }); }}>
      <div className="build-form">
        <label className="field"><span>Name</span><input value={b.name} maxLength={60} onChange={(e) => set("name", e.target.value)} /></label>
        {isAdmin && (
          <label className="field"><span>Belongs to</span>
            <select value={b.memberSlug ?? ""} onChange={(e) => set("memberSlug", e.target.value || null)}>
              <option value="">The whole gym</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.id === me ? " (you)" : ""}</option>)}
            </select></label>
        )}
        <label className="field"><span>Move level</span>
          <select value={b.moveLevel ?? ""} onChange={(e) => set("moveLevel", e.target.value ? Number(e.target.value) as MoveLevel : null)}>
            <option value="">{fromRoster(String(progress?.moveLevel))}</option>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}/5</option>)}
          </select></label>
        <label className="field"><span>EX</span>
          <select value={tri(b.isEx)} onChange={(e) => set("isEx", fromTri(e.target.value))}>
            <option value="">{fromRoster(progress?.isEx ? "EX" : "no EX")}</option><option value="yes">EX</option><option value="no">No EX</option>
          </select></label>
        <label className="field"><span>EX role</span>
          <select value={tri(b.exRoleUnlocked)} onChange={(e) => set("exRoleUnlocked", fromTri(e.target.value))}>
            <option value="">{fromRoster(progress?.exRoleUnlocked ? "unlocked" : "locked")}</option><option value="yes">Unlocked</option><option value="no">Locked</option>
          </select></label>
        <label className="field"><span>Superawakening</span>
          <select value={b.superawakening ?? ""} onChange={(e) => set("superawakening", e.target.value === "" ? null : Number(e.target.value) as Superawakening)}>
            <option value="">{fromRoster(String(progress?.superawakening))}</option>
            {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
          </select></label>
        {isEx
          ? <label className="field"><span>Potential</span><input value="20/20 with EX" disabled /></label>
          : <label className="field"><span>{b.isEx === null && !progress ? "Potential without EX" : "Potential"} (0–20)</span><input type="number" min={0} max={20} value={b.potential} onChange={(e) => set("potential", Number(e.target.value))} /></label>}
        <label className="field"><span>Level</span><input type="number" min={1} max={200} value={b.level} onChange={(e) => set("level", Number(e.target.value))} /></label>
        <label className="field"><span>Lucky skill</span>
          <select value={b.luckySkillId ?? ""} onChange={(e) => set("luckySkillId", e.target.value ? Number(e.target.value) : null)}>
            <option value="">None</option>
            {(kit?.engine.LUCKY_SKILLS ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            {b.luckySkillId && !kit?.engine.LUCKY_SKILLS.some((s) => s.id === b.luckySkillId) && <option value={b.luckySkillId}>Lucky skill {b.luckySkillId}</option>}
          </select></label>
      </div>
      {b.memberSlug === null && <p className="helper">“Each member's own” follows whoever runs the pair.
        {" "}<button className="ghost-button" type="button" disabled={!pair} onClick={() => setB((prev) => ({ ...prev, moveLevel: 5, superawakening: 0, isEx: pair!.exAvailable, exRoleUnlocked: pair!.exAvailable && hasExRole }))}>Set to 5/5{pair?.exAvailable === false ? "" : hasExRole ? ", EX and EX role" : " and EX"}</button></p>}
      <label className="field"><span>Notes</span><input value={b.notes} maxLength={500} onChange={(e) => set("notes", e.target.value)} /></label>
      <details className="build-gear" open={hasGear(initial.gear)}>
        <summary>Manual gear numbers{hasGear(b.gear) ? ` (${gearText(b.gear)})` : ""}</summary>
        <p className="helper">Used only where no gear set applies (Gear tab: a member's set for the team, else their default set).</p>
        <div className="build-form">
          <label className="field"><span>Atk</span><input type="number" min={0} max={999} value={b.gear.attack} onChange={(e) => set("gear", { ...b.gear, attack: Number(e.target.value) })} /></label>
          <label className="field"><span>Sp. Atk</span><input type="number" min={0} max={999} value={b.gear.specialAttack} onChange={(e) => set("gear", { ...b.gear, specialAttack: Number(e.target.value) })} /></label>
          <label className="field"><span>Move dmg %</span><input type="number" min={0} max={100} value={b.gear.moveDamagePercent} onChange={(e) => set("gear", { ...b.gear, moveDamagePercent: Number(e.target.value) })} /></label>
          <label className="field"><span>Sync dmg %</span><input type="number" min={0} max={100} value={b.gear.syncDamagePercent} onChange={(e) => set("gear", { ...b.gear, syncDamagePercent: Number(e.target.value) })} /></label>
        </div>
      </details>

      <h3>Sync grid</h3>
      {kitError && <p className="warning">{kitError}</p>}
      {!kit && !kitError && <p className="helper">Loading the grid…</p>}
      {kit && pair && (
        <SyncGridEditor key={`${b.id}:${pair.id}`} kit={kit} pair={pair} initialSelection={b.gridCellIds} moveLevel={effectiveMoveLevel}
          linkBuild={{ level: b.level, potential: b.potential, superawakening: b.superawakening ?? progress?.superawakening ?? 0,
            isEx, exRoleUnlocked: b.exRoleUnlocked ?? progress?.exRoleUnlocked ?? false, luckySkillId: b.luckySkillId }}
          onChange={(ids) => set("gridCellIds", ids)}
          onImportLink={(slot, link) => setB((prev) => ({ ...prev, gridLink: link, gridCellIds: slot.cellIds,
            moveLevel: Math.min(5, Math.max(1, slot.moveLevel)) as MoveLevel, superawakening: Math.min(5, slot.superawakeningLevel) as Superawakening,
            potential: slot.potential, level: slot.level, ...(slot.rarity >= 6 ? { isEx: true } : {}), ...(slot.exRoleEnabled ? { isEx: true, exRoleUnlocked: true } : {}),
            ...(slot.luckySkillId ? { luckySkillId: slot.luckySkillId } : {}) }))} />
      )}

      <div className="build-savebar">
      {problems.length > 0 && <p className="warning">{problems.join(" ")}</p>}
      {error && <p className="warning" role="alert">{error}</p>}
      <div className="button-row">
        <button className="primary-button" type="submit" disabled={busy || problems.length > 0}>Save build</button>
        <label className="inline-check"><input type="checkbox" checked={b.isDefault} disabled={initial.isDefault} onChange={(e) => set("isDefault", e.target.checked)} />Default for this pair</label>
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
      </div>
    </form>
  );
}
