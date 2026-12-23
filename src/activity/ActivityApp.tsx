// The Discord Activity: a roster player's sync grids (yours by default) and gear (sets, and comparing two of them),
// saved through the Worker with the bot's permissions (members: their own; officers: anyone's).
// Outside Discord, /activity.html?demo=<pair id>[&ml=1-5] shows the editor alone (no sign-in, no saving) for
// local checks, and ?demo=gear the Gear tab with made-up gear kept in memory; any other visit explains how to open it.
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { newBuild, rosterProgress, type SharedBuild } from "../../shared/member-builds.mjs";
import { pomaToolsLinkFor } from "../../shared/sync-grid.mjs";
import SyncGridEditor, { type GridMoveLevel } from "../SyncGridEditor";
import { loadBattleKit, type BattleKit, type EnginePair } from "../lib/battle-engine";
import type { MemberBuild } from "../lib/battle-builds";
import type { ImportedPair } from "../types";
import type { ActivityApi, ActivityGear, ActivitySession } from "./api";
import { connectDiscord, inDiscord, type DiscordConnection } from "./discord";

const GearManager = lazy(() => import("../GearManager"));

const NEW = "__new__";

export default function ActivityApp() {
  if (inDiscord()) return <DiscordActivity />;
  const demo = new URLSearchParams(window.location.search).get("demo");
  if (demo === "gear") return <DemoGear />;
  if (demo) return <DemoEditor pairId={demo} />;
  return (
    <main className="activity-shell">
      <h1>GVGPlanner grids and gear</h1>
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

/** The Gear tab: the planner's gear manager and comparison, with the Worker as its store. */
function ActivityGearTab({ api, session, onMember }: { api: Pick<ActivityApi, "gear" | "gearStore">; session: ActivitySession; onMember: (slug: string) => void }) {
  const [gear, setGear] = useState<ActivityGear | null>(null);
  const [error, setError] = useState("");
  const reload = async () => { setGear(await api.gear()); };
  useEffect(() => { reload().catch((e) => setError(e instanceof Error ? e.message : String(e))); }, [api]); // eslint-disable-line react-hooks/exhaustive-deps
  const members = useMemo(() => session.members.filter((m) => m.active || m.id === session.member).map((m) => ({
    id: m.id, displayName: m.name,
    pairs: m.id === session.member ? session.roster.map((r) => ({ ...r, roleCategory: "", roleLabel: "", exRoleCategory: "", exRoleLabel: "", type: "", premiumCategory: "general" }) as ImportedPair) : [],
  })), [session]);
  const labels = useMemo(() => new Map([...Object.entries(session.labels), ...session.roster.map((r) => [r.pairId, r.label] as const)]), [session]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  // Team pairs the player doesn't own have no roster label: use the battle data's name.
  useEffect(() => {
    if (!gear) return;
    loadBattleKit().then((kit) => {
      const ids = gear.teams.flatMap((t) => t.slots.flatMap((s) => [s.pairId, ...s.alternates]));
      const byEngineId = new Map(kit.index.map((p) => [p.id, p.displayName]));
      setNames(new Map([...kit.crosswalk(ids).byGvgId].map(([id, engineId]) => [id, byEngineId.get(engineId) ?? id])));
    }).catch(() => { /* GearManager reports missing battle data */ });
  }, [gear]);
  const catalog = useMemo(() => ({ byId: {
    get: (id: string) => { const label = labels.get(id) ?? names.get(id); return label ? { label } : undefined; },
  } }), [labels, names]);
  if (error) return <p className="warning" role="alert">{error}</p>;
  if (!gear) return <p className="helper">Loading gear…</p>;
  return (
    <Suspense fallback={<p className="helper">Loading gear…</p>}>
      <GearManager members={members} catalog={catalog} store={api.gearStore} teams={gear.teams} isAdmin={session.actor.officer} leaderType={null}
        access={{ builds: session.builds as MemberBuild[], mySlug: session.actor.memberId, gearSets: gear.gearSets, teamGear: gear.teamGear, gearError: "" }}
        initialMember={session.member} onMember={onMember} onChanged={reload} />
    </Suspense>
  );
}

/** ?demo=gear: the Gear tab with a made-up player who owns every pair at 5/5; changes stay in this page. */
function DemoGear() {
  const [session, setSession] = useState<ActivitySession | null>(null);
  const [error, setError] = useState("");
  const [api] = useState(() => {
    let gear: ActivityGear = { gearSets: [], teamGear: [], teams: [] };
    const change = (next: Partial<ActivityGear>) => { gear = { ...gear, ...next }; return Promise.resolve(); };
    return {
      gear: async () => {
        if (!gear.teams.length) {
          const kit = await loadBattleKit();
          const pairs = kit.index.filter((p) => p.typeId === 2 && kit.crosswalk([p.trackerPairId]).byGvgId.get(p.trackerPairId) === p.id).slice(0, 3);
          gear.teams = [{ id: "demo-team", name: "Demo fire team", types: ["Fire"], slots: pairs.map((p) => ({ pairId: p.trackerPairId, alternates: [] })) }];
        }
        return gear;
      },
      gearStore: {
        save: (set) => change({ gearSets: [...gear.gearSets.filter((s) => s.id !== set.id), set] }),
        setDefault: (id, isDefault) => change({ gearSets: gear.gearSets.map((s) => ({ ...s, isDefault: s.id === id && isDefault })) }),
        remove: (id) => change({ gearSets: gear.gearSets.filter((s) => s.id !== id) }),
        setTeam: (memberSlug, teamId, choice) => change({ teamGear: [...gear.teamGear.filter((c) => c.teamId !== teamId),
          ...(choice === "default" ? [] : [{ memberSlug, teamId, gearSetId: choice === "manual" ? null : choice }])] }),
      },
    } satisfies Pick<ActivityApi, "gear" | "gearStore">;
  });
  useEffect(() => {
    loadBattleKit().then((kit) => setSession({
      user: { id: "", username: "demo", globalName: null }, actor: { memberId: "demo", officer: false }, members: [{ id: "demo", name: "Demo player", active: true }],
      member: "demo", builds: [], labels: {},
      roster: kit.index.filter((p) => !p.trackerPairId.startsWith("unmapped:")).map((p) => ({ pairId: p.trackerPairId, label: p.displayName, syncLevel: 5, isEx: false, rawValue: "" })),
    })).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  return (
    <main className="activity-shell">
      <header className="activity-header"><h1>Gear <small className="muted-text">preview</small></h1><span className="helper">Changes are not saved</span></header>
      {error && <p className="warning">{error}</p>}
      {session && <ActivityGearTab api={api} session={session} onMember={() => undefined} />}
    </main>
  );
}

function DiscordActivity() {
  const [tab, setTab] = useState<"grid" | "gear">("grid");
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
      try { gridLink = pomaToolsLinkFor(loaded.pair, draft.gridCellIds, { ...linkBuild, moveLevel: effectiveMoveLevel }); } catch { /* keep the old link */ }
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
  // The link carries the player's roster progress where the build leaves it open.
  const linkBuild = draft ? { level: draft.level, potential: draft.potential, superawakening: draft.superawakening ?? progress?.superawakening ?? 0,
    isEx: draft.isEx ?? progress?.isEx ?? false, exRoleUnlocked: draft.exRoleUnlocked ?? progress?.exRoleUnlocked ?? false, luckySkillId: draft.luckySkillId } : undefined;
  const original = session?.builds.find((b) => b.id === draft?.id);
  const dirty = Boolean(draft && (!original || JSON.stringify(original) !== JSON.stringify(draft)));

  if (!session) {
    return <main className="activity-shell"><h1>Sync grid editor</h1>{error ? <p className="warning" role="alert">{error}</p> : <p className="helper">{step}</p>}</main>;
  }
  return (
    <main className="activity-shell">
      <header className="activity-header">
        <h1>{tab === "grid" ? "Sync grid editor" : "Gear"}</h1>
        <div className="activity-tabs">
          <button type="button" className="ghost-button" aria-pressed={tab === "grid"} onClick={() => setTab("grid")}>Sync grid</button>
          <button type="button" className="ghost-button" aria-pressed={tab === "gear"} onClick={() => setTab("gear")}>Gear</button>
        </div>
        <span className="helper">{session.user.globalName ?? session.user.username}{session.actor.officer ? " · officer" : ""}</span>
      </header>
      {!session.actor.memberId && !session.actor.officer && <p className="warning">Your Discord account isn't linked to a roster player; ask an officer to use /gvg link. You can still read builds and gear.</p>}
      {tab === "gear" && conn && <ActivityGearTab api={conn.api} session={session} onMember={(m) => void switchMember(m)} />}
      {tab === "gear" && error && <p className="warning" role="alert">{error}</p>}
      {tab === "grid" && <>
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
          linkBuild={linkBuild}
          onChange={(ids) => { setSaved(""); setDraft((d) => (d ? { ...d, gridCellIds: ids } : d)); }}
          onImportLink={(slot) => setDraft((d) => (d ? { ...d, gridCellIds: slot.cellIds, moveLevel: Math.min(5, Math.max(1, slot.moveLevel)),
            superawakening: slot.superawakeningLevel, potential: slot.potential, level: slot.level,
            ...(slot.rarity >= 6 ? { isEx: true } : {}), ...(slot.exRoleEnabled ? { isEx: true, exRoleUnlocked: true } : {}), ...(slot.luckySkillId ? { luckySkillId: slot.luckySkillId } : {}) } : d))} />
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
      </>}
    </main>
  );
}

const clone = (b: SharedBuild): SharedBuild => ({ ...b, gridCellIds: [...b.gridCellIds], gear: { ...b.gear } });
