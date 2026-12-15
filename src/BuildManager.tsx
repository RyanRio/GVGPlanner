// Teams tab › Builds: saved sync pair builds per pair. Everyone sees every build; Discord-linked members edit
// their own and copy gym-mates' builds onto their roster; admins edit any build and the gym's standard builds.
import { useEffect, useMemo, useState } from "react";
import { buildProblems, buildSummary, copyBuild, newBuild, rosterProgress, type MemberBuild } from "./lib/battle-builds";
import { loadBattleKit, type BattleKit, type EnginePair } from "./lib/battle-engine";
import type { MoveLevel, Superawakening } from "./lib/battle-engine-bridge";
import { deleteMemberBuild, saveMemberBuild, setDefaultMemberBuild, type BuildAccess } from "./lib/member-builds-data";
import SyncGridEditor from "./SyncGridEditor";
import type { ImportedMember, PairCatalog } from "./types";

export default function BuildManager({
  pairIds, members, catalog, access, isAdmin, onChanged,
}: {
  /** Pairs to offer first (the leader's relevant pairs and team slots). */
  pairIds: string[];
  members: ImportedMember[];
  catalog: PairCatalog;
  access: BuildAccess;
  isAdmin: boolean;
  onChanged: () => Promise<void>;
}) {
  const me = access.mySlug;
  const myPairs = useMemo(() => members.find((m) => m.id === me)?.pairs.map((p) => p.pairId) ?? [], [members, me]);
  const options = useMemo(() => {
    const relevant = [...new Set(pairIds)].filter((id) => catalog.byId.has(id));
    const mine = myPairs.filter((id) => !relevant.includes(id));
    const label = (id: string) => catalog.byId.get(id)?.label ?? id;
    return { relevant: relevant.sort((a, b) => label(a).localeCompare(label(b))), mine: mine.sort((a, b) => label(a).localeCompare(label(b))) };
  }, [pairIds, myPairs, catalog]);
  const [pairId, setPairId] = useState(options.relevant[0] ?? options.mine[0] ?? "");
  const [editing, setEditing] = useState<MemberBuild | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copyTarget, setCopyTarget] = useState("");
  const canWrite = (slug: string | null) => isAdmin || (slug !== null && slug === me);
  const memberName = (slug: string | null) => (slug ? members.find((m) => m.id === slug)?.displayName ?? slug : "Standard build");
  const label = (id: string) => catalog.byId.get(id)?.label ?? id;

  const forPair = access.builds.filter((b) => b.pairId === pairId);
  const groups: [string, MemberBuild[]][] = [
    ["Standard builds", forPair.filter((b) => b.memberSlug === null)],
    ["Yours", forPair.filter((b) => me && b.memberSlug === me)],
    ["Gym-mates", forPair.filter((b) => b.memberSlug !== null && b.memberSlug !== me).sort((a, b) => memberName(a.memberSlug).localeCompare(memberName(b.memberSlug)))],
  ];
  const owners = members.filter((m) => m.pairs.some((p) => p.pairId === pairId));

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    try { await work(); await onChanged(); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  if (editing) {
    return <BuildEditor key={editing.id} initial={editing} label={label(editing.pairId)} members={members} isAdmin={isAdmin} me={me}
      onCancel={() => setEditing(null)}
      onSave={(b) => act(async () => { await saveMemberBuild(b, access.memberIds); setEditing(null); })}
      busy={busy} error={error} />;
  }

  return (
    <div className="step-body build-manager">
      <p className="helper">
        Save how you've built a pair (grid, EX role, superawakening, lucky skill, gear); the damage check uses your default build (★).
        Leave move level, EX and superawakening on “roster” to follow your imported roster. Copy a gym-mate's or standard build to start from theirs.
        {!me && !isAdmin && " Sign in with Discord to save your own builds; this login can only read them."}
      </p>
      <div className="build-toolbar">
        <label className="field"><span>Pair</span>
          <select value={pairId} onChange={(e) => setPairId(e.target.value)}>
            {options.relevant.length > 0 && <optgroup label="This leader's pairs and teams">{options.relevant.map((id) => <option key={id} value={id}>{label(id)}</option>)}</optgroup>}
            {options.mine.length > 0 && <optgroup label="Your other pairs">{options.mine.map((id) => <option key={id} value={id}>{label(id)}</option>)}</optgroup>}
          </select></label>
        {(me || isAdmin) && pairId && (
          <div className="button-row">
            {me && <button className="primary-button" type="button" onClick={() => setEditing(newBuild(pairId, me))}>New build for you</button>}
            {isAdmin && <button className="ghost-button" type="button" onClick={() => setEditing(newBuild(pairId, null, "Standard build"))}>New standard build</button>}
          </div>
        )}
      </div>
      {pairId && <p className="helper">Owned by {owners.length ? owners.map((m) => `${m.displayName}${access.builds.some((b) => b.pairId === pairId && b.memberSlug === m.id) ? " ★" : ""}`).join(", ") : "nobody"}{owners.length ? " (★ has a saved build)" : ""}.</p>}
      {error && <p className="warning" role="alert">{error}</p>}
      {groups.map(([title, list]) => list.length > 0 && (
        <section key={title} className="build-group">
          <h3>{title}</h3>
          <div className="build-grid">
            {list.map((b) => (
              <article key={b.id} className="build-card">
                <header>
                  {b.isDefault && <span className="badge" title="Used by the damage check">★ default</span>}
                  <strong>{b.name}</strong>
                  {b.memberSlug && b.memberSlug !== me && <small>{memberName(b.memberSlug)}</small>}
                </header>
                <p>{buildSummary(b)}</p>
                {b.notes && <p className="helper">{b.notes}</p>}
                {b.copiedFromId && <small className="muted-text">Copied from another build</small>}
                <div className="button-row">
                  {canWrite(b.memberSlug) && <button className="ghost-button" type="button" disabled={busy} onClick={() => setEditing({ ...b, gridCellIds: [...b.gridCellIds], gear: { ...b.gear } })}>Edit</button>}
                  {canWrite(b.memberSlug) && !b.isDefault && <button className="ghost-button" type="button" disabled={busy} onClick={() => act(() => setDefaultMemberBuild(b.id))}>Make default</button>}
                  {me && b.memberSlug !== me && <button className="ghost-button" type="button" disabled={busy}
                    onClick={() => setEditing(copyBuild(b, me, memberName(b.memberSlug)))}>Copy to my roster</button>}
                  {canWrite(b.memberSlug) && <button className="ghost-button danger" type="button" disabled={busy}
                    onClick={() => { if (window.confirm(`Delete build "${b.name}"?`)) void act(() => deleteMemberBuild(b.id)); }}>Delete</button>}
                </div>
                {isAdmin && (
                  <div className="button-row copy-to">
                    <select aria-label="Copy to member" value={copyTarget} onChange={(e) => setCopyTarget(e.target.value)}>
                      <option value="">Copy to…</option>
                      {owners.filter((m) => m.id !== b.memberSlug).map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                    </select>
                    <button className="ghost-button" type="button" disabled={!copyTarget || busy} onClick={() => setEditing(copyBuild(b, copyTarget, memberName(b.memberSlug)))}>Copy</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      ))}
      {pairId && forPair.length === 0 && <p className="empty-state">No saved builds for {label(pairId)} yet.</p>}
    </div>
  );
}

function BuildEditor({
  initial, label, members, isAdmin, me, onCancel, onSave, busy, error,
}: {
  initial: MemberBuild; label: string; members: ImportedMember[]; isAdmin: boolean; me: string | null;
  onCancel: () => void; onSave: (b: MemberBuild) => void; busy: boolean; error: string;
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

  const set = <K extends keyof MemberBuild>(key: K, value: MemberBuild[K]) => setB((prev) => ({ ...prev, [key]: value }));
  const owner = members.find((m) => m.id === b.memberSlug);
  const roster = owner?.pairs.find((p) => p.pairId === b.pairId);
  const progress = roster ? rosterProgress(roster) : null;
  const effectiveMoveLevel = (b.moveLevel ?? progress?.moveLevel ?? 5) as MoveLevel;
  const problems = [...buildProblems(b), ...(!roster && b.moveLevel === null ? [`${owner?.displayName ?? "A standard build"} has no roster entry for this pair: set a move level.`] : [])];

  const tri = (value: boolean | null) => (value === null ? "" : value ? "yes" : "no");
  const fromTri = (v: string) => (v === "" ? null : v === "yes");
  const rosterHint = (text: string) => (progress ? `roster: ${text}` : "no roster entry");

  return (
    <form className="step-body build-editor" onSubmit={(e) => { e.preventDefault(); if (!problems.length) onSave(b); }}>
      <h3>{label}</h3>
      <div className="build-form">
        <label className="field"><span>Name</span><input value={b.name} maxLength={60} onChange={(e) => set("name", e.target.value)} /></label>
        {isAdmin && (
          <label className="field"><span>Belongs to</span>
            <select value={b.memberSlug ?? ""} onChange={(e) => set("memberSlug", e.target.value || null)}>
              <option value="">Standard build (gym)</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.id === me ? " (you)" : ""}</option>)}
            </select></label>
        )}
        <label className="field"><span>Move level</span>
          <select value={b.moveLevel ?? ""} onChange={(e) => set("moveLevel", e.target.value ? Number(e.target.value) as MoveLevel : null)}>
            <option value="">From roster ({rosterHint(String(progress?.moveLevel))})</option>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}/5</option>)}
          </select></label>
        <label className="field"><span>EX</span>
          <select value={tri(b.isEx)} onChange={(e) => set("isEx", fromTri(e.target.value))}>
            <option value="">From roster ({rosterHint(progress?.isEx ? "EX" : "no EX")})</option><option value="yes">EX</option><option value="no">No EX</option>
          </select></label>
        <label className="field"><span>EX role</span>
          <select value={tri(b.exRoleUnlocked)} onChange={(e) => set("exRoleUnlocked", fromTri(e.target.value))}>
            <option value="">From roster ({rosterHint(progress?.exRoleUnlocked ? "unlocked" : "locked")})</option><option value="yes">Unlocked</option><option value="no">Locked</option>
          </select></label>
        <label className="field"><span>Superawakening</span>
          <select value={b.superawakening ?? ""} onChange={(e) => set("superawakening", e.target.value === "" ? null : Number(e.target.value) as Superawakening)}>
            <option value="">From roster ({rosterHint(String(progress?.superawakening))})</option>
            {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
          </select></label>
        <label className="field"><span>Potential (0–20)</span><input type="number" min={0} max={20} value={b.potential} onChange={(e) => set("potential", Number(e.target.value))} /></label>
        <label className="field"><span>Level</span><input type="number" min={1} max={200} value={b.level} onChange={(e) => set("level", Number(e.target.value))} /></label>
        <label className="field"><span>Lucky skill</span>
          <select value={b.luckySkillId ?? ""} onChange={(e) => set("luckySkillId", e.target.value ? Number(e.target.value) : null)}>
            <option value="">None</option>
            {(kit?.engine.LUCKY_SKILLS ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            {b.luckySkillId && !kit?.engine.LUCKY_SKILLS.some((s) => s.id === b.luckySkillId) && <option value={b.luckySkillId}>Lucky skill {b.luckySkillId}</option>}
          </select></label>
        <label className="field"><span>Manual gear Atk</span><input type="number" min={0} max={999} value={b.gear.attack} onChange={(e) => set("gear", { ...b.gear, attack: Number(e.target.value) })} /></label>
        <label className="field"><span>Manual gear Sp. Atk</span><input type="number" min={0} max={999} value={b.gear.specialAttack} onChange={(e) => set("gear", { ...b.gear, specialAttack: Number(e.target.value) })} /></label>
        <label className="field"><span>Manual move dmg %</span><input type="number" min={0} max={100} value={b.gear.moveDamagePercent} onChange={(e) => set("gear", { ...b.gear, moveDamagePercent: Number(e.target.value) })} /></label>
        <label className="field"><span>Manual sync dmg %</span><input type="number" min={0} max={100} value={b.gear.syncDamagePercent} onChange={(e) => set("gear", { ...b.gear, syncDamagePercent: Number(e.target.value) })} /></label>
      </div>
      <label className="field"><span>Notes</span><input value={b.notes} maxLength={500} onChange={(e) => set("notes", e.target.value)} /></label>
      <p className="helper">Manual gear numbers are used only where no gear set applies (Gear step: a member's set for the team, else their default set).</p>

      <h4>Sync grid</h4>
      {kitError && <p className="warning">{kitError}</p>}
      {!kit && !kitError && <p className="helper">Loading the grid…</p>}
      {kit && pair && (
        <SyncGridEditor key={`${b.id}:${pair.id}`} kit={kit} pair={pair} initialSelection={b.gridCellIds} moveLevel={effectiveMoveLevel}
          linkBuild={{ level: b.level, potential: b.potential, superawakening: b.superawakening ?? progress?.superawakening ?? 0,
            isEx: b.isEx ?? progress?.isEx ?? false, exRoleUnlocked: b.exRoleUnlocked ?? progress?.exRoleUnlocked ?? false, luckySkillId: b.luckySkillId }}
          onChange={(ids) => set("gridCellIds", ids)}
          onImportLink={(slot, link) => setB((prev) => ({ ...prev, gridLink: link, gridCellIds: slot.cellIds,
            moveLevel: Math.min(5, Math.max(1, slot.moveLevel)) as MoveLevel, superawakening: Math.min(5, slot.superawakeningLevel) as Superawakening,
            potential: slot.potential, level: slot.level, ...(slot.exRoleEnabled ? { isEx: true, exRoleUnlocked: true } : {}),
            ...(slot.luckySkillId ? { luckySkillId: slot.luckySkillId } : {}) }))} />
      )}

      {problems.length > 0 && <p className="warning">{problems.join(" ")}</p>}
      {error && <p className="warning" role="alert">{error}</p>}
      <div className="button-row">
        <button className="primary-button" type="submit" disabled={busy || problems.length > 0}>Save build</button>
        <label className="inline-check"><input type="checkbox" checked={b.isDefault} onChange={(e) => set("isDefault", e.target.checked)} />Default for this pair</label>
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
