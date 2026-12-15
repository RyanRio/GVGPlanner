// The Discord Activity: pick a roster player's build (yours by default), edit its sync grid, save it through the
// Worker with the bot's permissions (members: own builds; officers: anyone's).
// Outside Discord, /activity.html?demo=<pair id>[&ml=1-5] shows the editor alone (no sign-in, no saving) for
// local checks; any other visit explains how to open it.
import { useEffect, useMemo, useState } from "react";
import { newBuild, rosterProgress, type SharedBuild } from "../../shared/member-builds.mjs";
import { pomaToolsLinkFor } from "../../shared/sync-grid.mjs";
import SyncGridEditor, { type GridMoveLevel } from "../SyncGridEditor";
import { loadBattleKit, type BattleKit, type EnginePair } from "../lib/battle-engine";
import type { ActivitySession } from "./api";
import { connectDiscord, inDiscord, type DiscordConnection } from "./discord";

const NEW = "__new__";

export default function ActivityApp() {
  if (inDiscord()) return <DiscordActivity />;
  const demo = new URLSearchParams(window.location.search).get("demo");
  if (demo) return <DemoEditor pairId={demo} />;
  return (
    <main className="activity-shell">
      <h1>GVGPlanner sync grid</h1>
      <p className="helper">This page runs inside Discord: start the activity from the gym server (App Launcher, or the bot's “Open grid editor”).</p>
    </main>
  );
}

/** A pair's battle data from a GVGPlanner (SyncPairsTracker) id or a BattlePlanner id. */
async function loadPairFor(pairId: string): Promise<{ kit: BattleKit; pair: EnginePair }> {
  const kit = await loadBattleKit();
  const engineId = kit.index.some((p) => p.id === pairId) ? pairId : kit.crosswalk([pairId]).byGvgId.get(pairId);
  if (!engineId) throw new Error("No battle data for this pair: its grid can't be edited.");
  return { kit, pair: await kit.loadPair(engineId) };
}

function usePair(pairId: string | null) {
  const [state, setState] = useState<{ kit: BattleKit; pair: EnginePair; id: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!pairId) return;
    let stale = false;
    setError("");
    loadPairFor(pairId).then((r) => { if (!stale) setState({ ...r, id: pairId }); })
      .catch((e) => { if (!stale) setError(e instanceof Error ? e.message : String(e)); });
    return () => { stale = true; };
  }, [pairId]);
  return { loaded: state && state.id === pairId ? state : null, error };
}

function DemoEditor({ pairId }: { pairId: string }) {
  const { loaded, error } = usePair(pairId);
  const ml = Math.min(5, Math.max(1, Number(new URLSearchParams(window.location.search).get("ml")) || 5)) as GridMoveLevel;
  const [count, setCount] = useState(0);
  return (
    <main className="activity-shell">
      <header className="activity-header"><h1>{loaded?.pair.displayName ?? "Sync grid"} <small className="muted-text">preview · move level {ml}</small></h1>
        <span className="helper">{count} cells (not saved)</span></header>
      {error && <p className="warning">{error}</p>}
      {!loaded && !error && <p className="helper">Loading the grid…</p>}
      {loaded && <SyncGridEditor kit={loaded.kit} pair={loaded.pair} initialSelection={[]} moveLevel={ml} onChange={(ids) => setCount(ids.length)} />}
    </main>
  );
}

function DiscordActivity() {
  const [conn, setConn] = useState<DiscordConnection | null>(null);
  const [step, setStep] = useState("Loading…");
  const [session, setSession] = useState<ActivitySession | null>(null);
  const [error, setError] = useState("");
  const [buildId, setBuildId] = useState("");
  const [draft, setDraft] = useState<SharedBuild | null>(null);
  const [newPair, setNewPair] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");

  useEffect(() => {
    connectDiscord(setStep).then(async (c) => {
      setConn(c);
      setStep("Loading your builds…");
      const s = await c.api.session();
      setSession(s);
      const wanted = c.customId?.startsWith("build:") ? c.customId.slice(6) : "";
      const first = s.builds.find((b) => b.id === wanted) ?? s.builds.find((b) => b.isDefault) ?? s.builds[0];
      if (first) { setBuildId(first.id); setDraft(clone(first)); }
    }).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const { loaded, error: pairError } = usePair(draft?.pairId ?? null);
  const roster = useMemo(() => new Map((session?.roster ?? []).map((r) => [r.pairId, r])), [session]);
  const label = (pairId: string) => session?.labels[pairId] ?? roster.get(pairId)?.label ?? pairId;
  const mine = Boolean(session && session.member && session.member === session.actor.memberId);
  const canEdit = Boolean(session && session.member && (session.actor.officer || mine));

  async function switchMember(member: string) {
    if (!conn) return;
    setError(""); setSaved("");
    try {
      const s = await conn.api.session(member);
      setSession(s);
      const first = s.builds.find((b) => b.isDefault) ?? s.builds[0];
      setBuildId(first?.id ?? ""); setDraft(first ? clone(first) : null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  function pickBuild(id: string) {
    setSaved("");
    if (id === NEW) { setBuildId(NEW); setDraft(null); return; }
    const b = session?.builds.find((x) => x.id === id);
    setBuildId(id); setDraft(b ? clone(b) : null);
  }
  function startNew(pairId: string) {
    setNewPair(pairId);
    if (!pairId || !session?.member) return;
    setDraft(newBuild(pairId, session.member, "Grid build"));
  }
  async function save() {
    if (!conn || !draft || !loaded) return;
    setSaving(true); setError("");
    try {
      let gridLink = draft.gridLink;
      try { gridLink = pomaToolsLinkFor(loaded.pair, draft.gridCellIds, { ...draft, moveLevel: effectiveMoveLevel }); } catch { /* keep the old link */ }
      const result = await conn.api.saveBuild({ ...draft, gridLink });
      const s = await conn.api.session(session?.member);
      setSession(s);
      setBuildId(result.id); setDraft(clone(result));
      setSaved(`Saved “${result.name}”.`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  }

  const rosterEntry = draft ? roster.get(draft.pairId) : undefined;
  const progress = rosterEntry ? rosterProgress(rosterEntry) : null;
  const effectiveMoveLevel = (draft?.moveLevel ?? progress?.moveLevel ?? 5) as GridMoveLevel;
  const original = session?.builds.find((b) => b.id === draft?.id);
  const dirty = Boolean(draft && (!original || JSON.stringify(original) !== JSON.stringify(draft)));

  if (!session) {
    return <main className="activity-shell"><h1>Sync grid editor</h1>{error ? <p className="warning" role="alert">{error}</p> : <p className="helper">{step}</p>}</main>;
  }
  return (
    <main className="activity-shell">
      <header className="activity-header">
        <h1>Sync grid editor</h1>
        <span className="helper">{session.user.globalName ?? session.user.username}{session.actor.officer ? " · officer" : ""}</span>
      </header>
      {!session.actor.memberId && !session.actor.officer && <p className="warning">Your Discord account isn't linked to a roster player; ask an officer to use /gvg link. You can still read builds.</p>}
      <div className="activity-controls">
        <label className="field"><span>Player</span>
          <select value={session.member ?? ""} onChange={(e) => void switchMember(e.target.value)}>
            {!session.member && <option value="">Choose a player</option>}
            {session.members.filter((m) => m.active || m.id === session.member).map((m) => <option key={m.id} value={m.id}>{m.name}{m.id === session.actor.memberId ? " (you)" : ""}</option>)}
          </select></label>
        <label className="field"><span>Build</span>
          <select value={buildId} onChange={(e) => pickBuild(e.target.value)}>
            {!buildId && <option value="">Choose a build</option>}
            {session.builds.map((b) => <option key={b.id} value={b.id}>{label(b.pairId)} — {b.name}{b.isDefault ? " ★" : ""}</option>)}
            {canEdit && <option value={NEW}>+ New build…</option>}
          </select></label>
        {buildId === NEW && (
          <label className="field"><span>Pair</span>
            <select value={newPair} onChange={(e) => startNew(e.target.value)}>
              <option value="">Choose a pair from the roster</option>
              {session.roster.map((r) => <option key={r.pairId} value={r.pairId}>{r.label}</option>)}
            </select></label>
        )}
        {draft && (
          <label className="field"><span>Move level</span>
            <select value={draft.moveLevel ?? ""} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, moveLevel: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Roster ({progress ? progress.moveLevel : "not owned: 5"})</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}/5</option>)}
            </select></label>
        )}
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
      {pairError && <p className="warning">{pairError}</p>}
      {draft && !loaded && !pairError && <p className="helper">Loading the grid…</p>}
      {draft && loaded && (
        <SyncGridEditor key={`${draft.id}:${loaded.pair.id}`} kit={loaded.kit} pair={loaded.pair} initialSelection={draft.gridCellIds}
          moveLevel={effectiveMoveLevel} readOnly={!canEdit}
          linkBuild={{ level: draft.level, potential: draft.potential, superawakening: draft.superawakening ?? progress?.superawakening ?? 0,
            isEx: draft.isEx ?? progress?.isEx ?? false, exRoleUnlocked: draft.exRoleUnlocked ?? progress?.exRoleUnlocked ?? false, luckySkillId: draft.luckySkillId }}
          onChange={(ids) => { setSaved(""); setDraft((d) => (d ? { ...d, gridCellIds: ids } : d)); }}
          onImportLink={(slot) => setDraft((d) => (d ? { ...d, gridCellIds: slot.cellIds, moveLevel: Math.min(5, Math.max(1, slot.moveLevel)),
            superawakening: slot.superawakeningLevel, potential: slot.potential, level: slot.level,
            ...(slot.exRoleEnabled ? { isEx: true, exRoleUnlocked: true } : {}), ...(slot.luckySkillId ? { luckySkillId: slot.luckySkillId } : {}) } : d))} />
      )}
      {!draft && buildId !== NEW && <p className="empty-state">{session.builds.length ? "Choose a build." : canEdit ? "No builds yet: choose “+ New build…”." : "This player has no builds."}</p>}
      {draft && canEdit && (
        <div className="activity-save">
          <label className="field"><span>Name</span><input value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="inline-check"><input type="checkbox" checked={draft.isDefault} onChange={(e) => setDraft({ ...draft, isDefault: e.target.checked })} />Default</label>
          <button type="button" className="primary-button" disabled={saving || !dirty || !draft.name.trim()} onClick={() => void save()}>{saving ? "Saving…" : "Save build"}</button>
          {saved && <span className="helper">{saved}</span>}
        </div>
      )}
      {draft && !canEdit && <p className="helper">Read only: members change their own builds; officers change anyone's.</p>}
    </main>
  );
}

const clone = (b: SharedBuild): SharedBuild => ({ ...b, gridCellIds: [...b.gridCellIds], gear: { ...b.gear } });
