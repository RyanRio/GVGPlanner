// Teams tab › Gear: members' gear sets (three pieces shared by a team, BattlePlanner docs/GEAR.md), which set each
// member uses for each team, and a comparison of two sets (GearCompare). Also the Discord Activity's Gear tab. Everyone reads; Discord-linked members edit their own, admins anyone's. The damage check
// and simulator use the member's set for the team (else the builds' manual gear numbers).
import { useEffect, useMemo, useState } from "react";
import type { EngineGearCatalog, EngineGearPiece, EngineGearSlot } from "@battleplanner/engine";
import {
  GEAR_SLOTS, GEAR_TYPE_NAMES, GYM_GEAR_KINDS, GYM_GEAR_KIND_LABELS, copyGearSet, emptyGearSlots, gearSetLines, gearSetProblems, gearStatLabel, gearTypeId,
  gymGearSet, newGearSet, resolvedGearText, teamAttackTypeId, teamGearChoice, teamGymGear, type GearPieceData, type GearSet, type GearSlotName, type GymGearKind,
} from "../shared/gear-sets.mjs";
import { loadBattleKit, type BattleKit, type EnginePair } from "./lib/battle-engine";
import GearCompare from "./GearCompare";
import { GearSlotEditor } from "./GearSlotEditor";
import type { BuildAccess } from "./lib/member-builds-data";
import type { TeamTemplate } from "./lib/team-planning";
import type { ImportedMember } from "./types";

/** Where gear is saved: the website writes through Supabase, the Discord Activity through its Worker. */
export interface GearStore {
  save(set: GearSet): Promise<unknown>;
  setDefault(id: string, isDefault: boolean): Promise<unknown>;
  remove(id: string): Promise<unknown>;
  /** choice: a set id, "manual" (the builds' numbers) or "default" (remove the choice). */
  setTeam(memberSlug: string, teamId: string, choice: string): Promise<unknown>;
  /** The gym's default gear for a team; absent where it can't be changed (the Activity). */
  setTeamDefault?(teamId: string, kind: GymGearKind): Promise<unknown>;
}
export type GearMember = Pick<ImportedMember, "id" | "displayName" | "pairs">;
interface Props {
  members: GearMember[];
  catalog: { byId: { get(id: string): { label: string } | undefined } };
  store: GearStore;
  access: Pick<BuildAccess, "builds" | "mySlug" | "gearSets" | "teamGear" | "gearError">;
  teams: GearTeam[];
  isAdmin: boolean;
  /** The leader's weakness type: the default for "team's type" type gear in the preview. */
  leaderType: string | null;
  onChanged: () => Promise<void>;
  /** The Activity loads one player's roster at a time. */
  onMember?: (slug: string) => void;
  initialMember?: string | null;
}
export type GearTeam = Pick<TeamTemplate, "id" | "name" | "types" | "slots" | "defaultGear">;

function useGearKit() {
  const [kit, setKit] = useState<BattleKit | null>(null);
  const [gc, setGc] = useState<EngineGearCatalog | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stale = false;
    loadBattleKit().then(async (k) => {
      const c = await k.gearCatalog();
      if (!c) throw new Error("This battle data has no gear catalog (rebuild it with npm.cmd run battle:data).");
      if (!stale) { setKit(k); setGc(c); }
    }).catch((e) => { if (!stale) setError(e instanceof Error ? e.message : String(e)); });
    return () => { stale = true; };
  }, []);
  return { kit, gc, error };
}

export default function GearManager({ members, catalog, access, teams, isAdmin, leaderType, onChanged, store, onMember, initialMember }: Props) {
  const me = access.mySlug;
  const [memberSlug, setMemberSlug] = useState(initialMember ?? me ?? members[0]?.id ?? "");
  const [editing, setEditing] = useState<GearSet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { kit, gc, error: kitError } = useGearKit();
  const canWrite = isAdmin || (me !== null && memberSlug === me);
  const sets = access.gearSets.filter((s) => s.memberSlug === memberSlug);
  const memberName = (slug: string) => members.find((m) => m.id === slug)?.displayName ?? slug;
  const attackTeams = teams.filter((t) => t.slots.length > 0);
  const pairTypeId = useMemo(() => {
    if (!kit) return () => null;
    const walk = kit.crosswalk(teams.flatMap((t) => t.slots.map((s) => s.pairId))).byGvgId;
    const types = new Map(kit.index.map((p) => [p.id, p.typeId]));
    return (id: string) => types.get(walk.get(id) ?? "") ?? null;
  }, [kit, teams]);
  const typeOptions = { leaderTypeId: gearTypeId(leaderType), pairTypeId };

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    try { await work(); await onChanged(); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  if (editing && kit && gc) {
    return <GearSetEditor key={editing.id} initial={editing} kit={kit} gc={gc} teams={attackTeams} catalog={catalog} leaderType={leaderType}
      title={`${memberName(editing.memberSlug)}'s gear set`} busy={busy} error={error} onCancel={() => { setEditing(null); setError(""); }}
      onSave={(s) => act(async () => { await store.save(s); setEditing(null); })} />;
  }

  return (
    <div className="step-body gear-manager">
      <p className="helper">
        Gear belongs to a team: the three pairs share one Bandana, Bracelet and Pin. Type gear is always 3★ Lv 15 (pick the type; “team's type” follows the battle's weakness).
        Skill gear counts for a pair only when one of its themes is one of the pair's theme skills. The damage check and simulator use the set chosen for the team, else the member's default set if it suits the team's type, else the builds' manual gear numbers, else the gym's default for the team.
        {!me && !isAdmin && " Sign in with Discord to save your own gear; this login can only read it."}
      </p>
      {access.gearError && <p className="warning">{access.gearError}</p>}
      {kitError && <p className="warning">{kitError}</p>}
      <div className="build-toolbar">
        <label className="field"><span>Member</span>
          <select value={memberSlug} onChange={(e) => { setMemberSlug(e.target.value); onMember?.(e.target.value); }}>
            {members.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.id === me ? " (you)" : ""}{access.gearSets.some((s) => s.memberSlug === m.id) ? " ★" : ""}</option>)}
          </select></label>
        {canWrite && memberSlug && (
          <div className="button-row">
            <button className="primary-button" type="button" disabled={!gc} onClick={() => setEditing({ ...newGearSet(memberSlug, sets.length ? "New gear" : "My gear"), isDefault: sets.length === 0 })}>New gear set</button>
          </div>
        )}
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
      {sets.length === 0 && <p className="empty-state">{memberName(memberSlug)} has no gear sets yet{canWrite ? "" : "."}{canWrite ? ": each team uses the gym's default gear until you add one." : ""}</p>}
      <div className="build-grid">
        {sets.map((s) => (
          <article key={s.id} className="build-card gear-card">
            <header>
              {s.isDefault && <span className="badge" title="Used for every team without its own choice">★ default</span>}
              <strong>{s.name}</strong>
            </header>
            <ul className="gear-lines">{gearSetLines(s, gc).map((line) => <li key={line}>{line}</li>)}</ul>
            {s.notes && <p className="helper">{s.notes}</p>}
            <div className="button-row">
              {canWrite && <button className="ghost-button" type="button" disabled={busy || !gc} onClick={() => setEditing(structuredClone(s))}>Edit</button>}
              {canWrite && <button className="ghost-button" type="button" disabled={busy} onClick={() => act(() => store.setDefault(s.id, !s.isDefault))}>{s.isDefault ? "Unset default" : "Make default"}</button>}
              {me && s.memberSlug !== me && <button className="ghost-button" type="button" disabled={busy || !gc} onClick={() => setEditing(copyGearSet(s, me, memberName(s.memberSlug)))}>Copy to me</button>}
              {canWrite && <button className="ghost-button danger" type="button" disabled={busy}
                onClick={() => { if (window.confirm(`Delete gear set "${s.name}"?`)) void act(() => store.remove(s.id)); }}>Delete</button>}
            </div>
          </article>
        ))}
      </div>

      {gc && <GymGearSets gc={gc} leaderType={leaderType} canCopy={canWrite && memberSlug !== "" && !busy}
        onCopy={(s) => setEditing(copyGearSet(s, memberSlug, "the gym"))} />}

      {kit && gc && (
        <GearCompare key={memberSlug} kit={kit} gc={gc} memberSlug={memberSlug} memberName={memberName(memberSlug)} sets={sets} teams={attackTeams.filter((t) => t.slots.length === 3)}
          roster={members.find((m) => m.id === memberSlug)?.pairs ?? []} builds={access.builds} label={(id) => catalog.byId.get(id)?.label ?? id} leaderType={leaderType}
          onSave={canWrite ? async (s) => { await store.save(s); await onChanged(); } : null} />
      )}

      {attackTeams.length > 0 && memberSlug && (
        <section className="build-group">
          <h3>Gear per team ({memberName(memberSlug)})</h3>
          <p className="helper">The gym default is the same for every member and is used only where the member has no gear of their own for the team.</p>
          <div className="catalog-table-wrap">
            <table className="data-table gear-team-table">
              <thead><tr><th>Team</th><th>Gear used</th><th>Gym default</th></tr></thead>
              <tbody>
                {attackTeams.map((t) => {
                  const row = access.teamGear.find((c) => c.memberSlug === memberSlug && c.teamId === t.id);
                  const value = !row ? "default" : row.gearSetId ?? "manual";
                  const gym = teamGymGear(t, typeOptions);
                  const choice = teamGearChoice({ team: t, sets: access.gearSets, choices: access.teamGear.filter((c) => c.teamId !== t.id), memberSlug, ...typeOptions });
                  const auto = choice.kind === "set" ? (choice.via === "gym" ? "gym default" : choice.set.name) : "none: manual numbers";
                  return (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td>
                        <select aria-label={`Gear for ${t.name}`} value={value} disabled={!canWrite || busy}
                          onChange={(e) => act(() => store.setTeam(memberSlug, t.id, e.target.value))}>
                          <option value="default">Automatic ({auto})</option>
                          {sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                          <option value="manual">Manual numbers from the builds</option>
                        </select>
                      </td>
                      <td>
                        {!gym ? <small className="muted-text">No single type</small> : isAdmin && store.setTeamDefault ? (
                          <select aria-label={`Gym default gear for ${t.name}`} value={t.defaultGear ?? "moves"} disabled={busy}
                            onChange={(e) => act(() => store.setTeamDefault!(t.id, e.target.value as GymGearKind))}>
                            {GYM_GEAR_KINDS.map((k) => <option key={k} value={k}>{GYM_GEAR_KIND_LABELS[k]}</option>)}
                          </select>
                        ) : GYM_GEAR_KIND_LABELS[t.defaultGear ?? "moves"]}
                        {gym && <small className="muted-text"> {gym.name.split(":")[0]}</small>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

/** The gym's two default sets for one type, with what each piece rolls. */
function GymGearSets({ gc, leaderType, canCopy, onCopy }: { gc: EngineGearCatalog; leaderType: string | null; canCopy: boolean; onCopy: (set: GearSet) => void }) {
  const [typeId, setTypeId] = useState(gearTypeId(leaderType) ?? 1);
  return (
    <section className="build-group">
      <h3>Gym default sets</h3>
      <p className="helper">Example gear for planning, not anyone's real gear: 30% moves or 30% sync moves while the type's weather, terrain or zone is up, for pairs with that type's theme skill.</p>
      <div className="build-toolbar">
        <label className="field"><span>Type</span>
          <select value={typeId} onChange={(e) => setTypeId(Number(e.target.value))}>{GEAR_TYPE_NAMES.map((t, i) => <option key={t} value={i + 1}>{t}</option>)}</select></label>
      </div>
      <div className="build-grid">
        {GYM_GEAR_KINDS.map((k) => gymGearSet(typeId, k)!).map((s) => (
          <article key={s.id} className="build-card gear-card">
            <header><strong>{s.name}</strong></header>
            <ul className="gear-lines">{gearSetLines(s, gc).map((line) => <li key={line}>{line}</li>)}</ul>
            {canCopy && <div className="button-row"><button className="ghost-button" type="button" onClick={() => onCopy(s)}>Copy as own set</button></div>}
          </article>
        ))}
      </div>
    </section>
  );
}

/* ---------------- Editor ---------------- */

function GearSetEditor({ initial, kit, gc, teams, catalog, leaderType, title, busy, error, onCancel, onSave }: {
  initial: GearSet; kit: BattleKit; gc: EngineGearCatalog; teams: GearTeam[]; catalog: Props["catalog"]; leaderType: string | null;
  title: string; busy: boolean; error: string; onCancel: () => void; onSave: (s: GearSet) => void;
}) {
  const [s, setS] = useState<GearSet>({ ...initial, slots: { ...emptyGearSlots(), ...initial.slots } });
  const setPiece = (slot: GearSlotName, piece: GearPieceData | null) => setS((prev) => ({ ...prev, slots: { ...prev.slots, [slot]: piece } }));
  const problems = [...gearSetProblems(s), ...kit.engine.teamGearSetProblems(gc, s.slots as Record<EngineGearSlot, EngineGearPiece | null>)];
  return (
    <form className="step-body build-editor gear-editor" onSubmit={(e) => { e.preventDefault(); if (!problems.length) onSave(s); }}>
      <h3>{title}</h3>
      <div className="build-form">
        <label className="field"><span>Name</span><input value={s.name} maxLength={60} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
        <label className="field"><span>Notes</span><input value={s.notes} maxLength={500} onChange={(e) => setS({ ...s, notes: e.target.value })} /></label>
      </div>
      <div className="gear-slots">
        {GEAR_SLOTS.map((slot) => <GearSlotEditor key={slot} slot={slot} piece={s.slots[slot]} kit={kit} gc={gc} onChange={(p) => setPiece(slot, p)} />)}
      </div>
      <GearPreview set={s} kit={kit} gc={gc} teams={teams} catalog={catalog} leaderType={leaderType} />
      {problems.length > 0 && <p className="warning">{problems.join(" ")}</p>}
      {error && <p className="warning" role="alert">{error}</p>}
      <div className="button-row">
        <button className="primary-button" type="submit" disabled={busy || problems.length > 0}>Save gear set</button>
        <label className="inline-check"><input type="checkbox" checked={s.isDefault} onChange={(e) => setS({ ...s, isDefault: e.target.checked })} />Default for teams without their own choice</label>
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** What each pair of a chosen team gets from the set (BattlePlanner resolvePairGear). */
function GearPreview({ set, kit, gc, teams, catalog, leaderType }: {
  set: GearSet; kit: BattleKit; gc: EngineGearCatalog; teams: GearTeam[]; catalog: Props["catalog"]; leaderType: string | null;
}) {
  const [teamId, setTeamId] = useState(teams[0]?.id ?? "");
  const team = teams.find((t) => t.id === teamId) ?? null;
  const [typeId, setTypeId] = useState<number | null>(null);
  const attackType = typeId ?? teamAttackTypeId(team) ?? gearTypeId(leaderType);
  const [pairs, setPairs] = useState<Array<{ gvgId: string; pair: EnginePair | null }>>([]);
  useEffect(() => {
    if (!team) { setPairs([]); return; }
    let stale = false;
    const ids = team.slots.map((s) => s.pairId);
    const walk = kit.crosswalk(ids);
    Promise.all(ids.map(async (gvgId) => ({ gvgId, pair: walk.byGvgId.has(gvgId) ? await kit.loadPair(walk.byGvgId.get(gvgId)!) : null })))
      .then((list) => { if (!stale) setPairs(list); }).catch(() => { if (!stale) setPairs([]); });
    return () => { stale = true; };
  }, [team, kit]);
  const valid = kit.engine.teamGearSetProblems(gc, set.slots as Record<EngineGearSlot, EngineGearPiece | null>).length === 0;
  return (
    <section className="gear-preview">
      <h4>Preview for a team</h4>
      <div className="build-toolbar">
        <label className="field"><span>Team</span>
          <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="field"><span>Team's attack type</span>
          <select value={attackType ?? ""} onChange={(e) => setTypeId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Not set</option>{GEAR_TYPE_NAMES.map((t, i) => <option key={t} value={i + 1}>{t}</option>)}
          </select></label>
      </div>
      {!valid && <p className="helper">Fix the set's problems to see the preview.</p>}
      {valid && team && (
        <div className="build-grid">
          {pairs.map(({ gvgId, pair }) => {
            const label = catalog.byId.get(gvgId)?.label ?? gvgId;
            if (!pair) return <article key={gvgId} className="build-card"><strong>{label}</strong><p className="warning">No battle data for this pair.</p></article>;
            const g = kit.engine.resolvePairGear(gc, set.slots as Record<EngineGearSlot, EngineGearPiece | null>, pair, { attackTypeId: attackType });
            return (
              <article key={gvgId} className="build-card">
                <strong>{label}</strong>
                <p>{resolvedGearText(g, kit.engine.gearConditionText)}</p>
                <small className="muted-text">Other stats: {(["hp", "defense", "specialDefense", "speed"] as const).map((k) => `${gearStatLabel(k)} +${g.stats[k]}`).join(", ")} (not used for damage){g.storedOnly.length ? `; not modelled: ${g.storedOnly.join(", ")}` : ""}</small>
                <ul className="gear-lines">{g.trace.map((line) => <li key={line}>{line}</li>)}</ul>
              </article>
            );
          })}
        </div>
      )}
      <p className="helper">Move and sync effects with conditions (category, type, critical hit, target status, weather/terrain/zone, user HP) are checked on every action in the damage check and simulator.</p>
    </section>
  );
}
