// Teams tab › Gear: members' gear sets (three pieces shared by a team, BattlePlanner docs/GEAR.md) and which set each
// member uses for each team. Everyone reads; Discord-linked members edit their own, admins anyone's. The damage check
// and simulator use the member's set for the team (else the builds' manual gear numbers).
import { useEffect, useMemo, useState } from "react";
import type { EngineGearCatalog, EngineGearPiece, EngineGearSlot } from "@battleplanner/engine";
import {
  GEAR_SLOTS, GEAR_TYPE_NAMES, copyGearSet, emptyGearSlots, gearChoiceFor, gearSetLines, gearSetProblems, gearStatLabel, gearTypeId,
  newGearSet, resolvedGearText, teamAttackTypeId, type GearPieceData, type GearSet, type GearSlotName, type SkillGearPieceData,
} from "../shared/gear-sets.mjs";
import { loadBattleKit, type BattleKit, type EnginePair } from "./lib/battle-engine";
import { deleteGearSet, saveGearSet, setDefaultGearSet, setTeamGear } from "./lib/gear-sets-data";
import type { BuildAccess } from "./lib/member-builds-data";
import type { TeamTemplate } from "./lib/team-planning";
import type { ImportedMember, PairCatalog } from "./types";

interface Props {
  members: ImportedMember[];
  catalog: PairCatalog;
  access: BuildAccess;
  teams: TeamTemplate[];
  isAdmin: boolean;
  /** The leader's weakness type: the default for "team's type" type gear in the preview. */
  leaderType: string | null;
  onChanged: () => Promise<void>;
}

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

export default function GearManager({ members, catalog, access, teams, isAdmin, leaderType, onChanged }: Props) {
  const me = access.mySlug;
  const [memberSlug, setMemberSlug] = useState(me ?? members[0]?.id ?? "");
  const [editing, setEditing] = useState<GearSet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { kit, gc, error: kitError } = useGearKit();
  const canWrite = isAdmin || (me !== null && memberSlug === me);
  const sets = access.gearSets.filter((s) => s.memberSlug === memberSlug);
  const memberName = (slug: string) => members.find((m) => m.id === slug)?.displayName ?? slug;
  const attackTeams = teams.filter((t) => t.slots.length > 0);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    try { await work(); await onChanged(); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  if (editing && kit && gc) {
    return <GearSetEditor key={editing.id} initial={editing} kit={kit} gc={gc} teams={attackTeams} catalog={catalog} leaderType={leaderType}
      title={`${memberName(editing.memberSlug)}'s gear set`} busy={busy} error={error} onCancel={() => { setEditing(null); setError(""); }}
      onSave={(s) => act(async () => { await saveGearSet(s, access.memberIds); setEditing(null); })} />;
  }

  return (
    <div className="step-body gear-manager">
      <p className="helper">
        Gear belongs to a team: the three pairs share one Bandana, Bracelet and Pin. Type gear is always 3★ Lv 15 (pick the type; “team's type” follows the battle's weakness).
        Skill gear counts for a pair only when one of its themes is one of the pair's theme skills. The damage check and simulator use the set chosen for the team, else the member's default set, else the builds' manual gear numbers.
        {!me && !isAdmin && " Sign in with Discord to save your own gear; this login can only read it."}
      </p>
      {access.gearError && <p className="warning">{access.gearError}</p>}
      {kitError && <p className="warning">{kitError}</p>}
      <div className="build-toolbar">
        <label className="field"><span>Member</span>
          <select value={memberSlug} onChange={(e) => setMemberSlug(e.target.value)}>
            {members.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.id === me ? " (you)" : ""}{access.gearSets.some((s) => s.memberSlug === m.id) ? " ★" : ""}</option>)}
          </select></label>
        {canWrite && memberSlug && (
          <div className="button-row">
            <button className="primary-button" type="button" disabled={!gc} onClick={() => setEditing({ ...newGearSet(memberSlug, sets.length ? "New gear" : "My gear"), isDefault: sets.length === 0 })}>New gear set</button>
          </div>
        )}
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
      {sets.length === 0 && <p className="empty-state">{memberName(memberSlug)} has no gear sets yet{canWrite ? "" : "."}{canWrite ? ": the damage check uses the builds' manual gear numbers until you add one." : ""}</p>}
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
              {canWrite && <button className="ghost-button" type="button" disabled={busy} onClick={() => act(() => setDefaultGearSet(s.id, !s.isDefault))}>{s.isDefault ? "Unset default" : "Make default"}</button>}
              {me && s.memberSlug !== me && <button className="ghost-button" type="button" disabled={busy || !gc} onClick={() => setEditing(copyGearSet(s, me, memberName(s.memberSlug)))}>Copy to me</button>}
              {canWrite && <button className="ghost-button danger" type="button" disabled={busy}
                onClick={() => { if (window.confirm(`Delete gear set "${s.name}"?`)) void act(() => deleteGearSet(s.id)); }}>Delete</button>}
            </div>
          </article>
        ))}
      </div>

      {attackTeams.length > 0 && memberSlug && (
        <section className="build-group">
          <h3>Gear per team ({memberName(memberSlug)})</h3>
          <div className="catalog-table-wrap">
            <table className="data-table gear-team-table">
              <thead><tr><th>Team</th><th>Gear used</th></tr></thead>
              <tbody>
                {attackTeams.map((t) => {
                  const row = access.teamGear.find((c) => c.memberSlug === memberSlug && c.teamId === t.id);
                  const value = !row ? "default" : row.gearSetId ?? "manual";
                  const fallback = sets.find((s) => s.isDefault);
                  const effective = gearChoiceFor({ sets: access.gearSets, choices: access.teamGear, memberSlug, teamId: t.id });
                  return (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td>
                        <select aria-label={`Gear for ${t.name}`} value={value} disabled={!canWrite || busy}
                          onChange={(e) => act(() => setTeamGear(memberSlug, t.id, e.target.value, access.memberIds))}>
                          <option value="default">Default set{fallback ? ` (${fallback.name})` : " (none: manual numbers)"}</option>
                          {sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                          <option value="manual">Manual numbers from the builds</option>
                        </select>
                        {effective.kind === "manual" && <small className="muted-text"> builds' manual numbers</small>}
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

/* ---------------- Editor ---------------- */

function GearSetEditor({ initial, kit, gc, teams, catalog, leaderType, title, busy, error, onCancel, onSave }: {
  initial: GearSet; kit: BattleKit; gc: EngineGearCatalog; teams: TeamTemplate[]; catalog: PairCatalog; leaderType: string | null;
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
        {GEAR_SLOTS.map((slot) => <SlotEditor key={slot} slot={slot} piece={s.slots[slot]} kit={kit} gc={gc} onChange={(p) => setPiece(slot, p)} />)}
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

const familyLabel: Record<string, string> = { moveDamage: "Moves", syncMoveDamage: "Sync moves", damageReduction: "Damage reduction (not modelled)" };

function SlotEditor({ slot, piece, kit, gc, onChange }: {
  slot: GearSlotName; piece: GearPieceData | null; kit: BattleKit; gc: EngineGearCatalog; onChange: (p: GearPieceData | null) => void;
}) {
  const [themeQuery, setThemeQuery] = useState("");
  const [effectQuery, setEffectQuery] = useState("");
  const [family, setFamily] = useState("");
  const kind = piece?.kind ?? "";
  const skill = piece?.kind === "skill" ? piece : null;
  const pool = useMemo(() => kit.engine.skillStatPool(gc, slot, skill?.featherId), [kit, gc, slot, skill?.featherId]);
  const themes = useMemo(() => kit.engine.allowedThemeIds(gc, skill?.featherId), [kit, gc, skill?.featherId]);
  const effects = useMemo(() => kit.engine.allowedEffectIds(gc, skill?.featherId), [kit, gc, skill?.featherId]);
  const problems = kit.engine.gearPieceProblems(gc, slot, piece as EngineGearPiece | null);
  const update = (patch: Partial<SkillGearPieceData>) => skill && onChange({ ...skill, ...patch });

  function pickFeather(id: string) {
    if (!skill) return;
    const feather = gc.skillGear.feathers.find((f) => f.itemId === id);
    if (feather?.kind === "special") {
      // Special feathers roll fixed themes and effects, and fixed stats.
      const statPool = kit.engine.skillStatPool(gc, slot, id);
      onChange({ kind: "skill", featherId: id, themeIds: kit.engine.allowedThemeIds(gc, id), effectIds: kit.engine.allowedEffectIds(gc, id),
        stats: statPool.map((p) => ({ stat: p.stat, value: p.max })) });
    } else update({ featherId: id || null });
  }

  const themeMatches = themes.map((id) => gc.skillGear.themes[id]!).filter((t) => t && !skill?.themeIds.includes(t.themeId)
    && t.name.toLowerCase().includes(themeQuery.trim().toLowerCase()));
  const tokens = effectQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const effectMatches = effects.map((id) => gc.skillGear.effects[id]!).filter((e) => e && !skill?.effectIds.includes(e.passiveSkillId)
    && (!family || e.family === family) && tokens.every((q) => `${e.name} ${e.description}`.toLowerCase().includes(q)));

  return (
    <fieldset className="gear-slot">
      <legend>{slot}</legend>
      <label className="field"><span>Gear</span>
        <select value={kind} onChange={(e) => onChange(e.target.value === "type" ? { kind: "type", typeId: null }
          : e.target.value === "skill" ? { kind: "skill", featherId: null, themeIds: [], stats: [], effectIds: [] } : null)}>
          <option value="">Empty</option><option value="type">Type gear (3★ Lv 15)</option><option value="skill">Skill gear</option>
        </select></label>
      {piece?.kind === "type" && (
        <label className="field"><span>Type</span>
          <select value={piece.typeId ?? ""} onChange={(e) => onChange({ kind: "type", typeId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">The team's attack type</option>
            {GEAR_TYPE_NAMES.map((t, i) => <option key={t} value={i + 1}>{t}</option>)}
          </select></label>
      )}
      {skill && (
        <>
          <label className="field"><span>Feather (optional)</span>
            <select value={skill.featherId ?? ""} onChange={(e) => pickFeather(e.target.value)}>
              <option value="">Not stated (any feather)</option>
              <optgroup label="Standard">{gc.skillGear.feathers.filter((f) => f.kind === "standard").map((f) => <option key={f.itemId} value={f.itemId}>{f.name}</option>)}</optgroup>
              <optgroup label="Special (fixed themes and effects)">{gc.skillGear.feathers.filter((f) => f.kind === "special").map((f) => <option key={f.itemId} value={f.itemId}>{f.name}</option>)}</optgroup>
            </select></label>
          <div className="gear-picker">
            <span className="gear-picker-label">Themes ({skill.themeIds.length}/3)</span>
            <div className="chip-row">{skill.themeIds.map((id) => (
              <button key={id} type="button" className="chip" onClick={() => update({ themeIds: skill.themeIds.filter((x) => x !== id) })}>{gc.skillGear.themes[id]?.name ?? id} ×</button>
            ))}</div>
            {skill.themeIds.length < 3 && (
              <>
                <input aria-label={`${slot} theme search`} placeholder="Search themes (type, region, group)" value={themeQuery} onChange={(e) => setThemeQuery(e.target.value)} />
                <div className="chip-row options">{themeMatches.slice(0, 40).map((t) => (
                  <button key={t.themeId} type="button" className="chip option" onClick={() => { update({ themeIds: [...skill.themeIds, t.themeId] }); setThemeQuery(""); }}>{t.name}</button>
                ))}</div>
              </>
            )}
          </div>
          <div className="gear-picker">
            <span className="gear-picker-label">Stats ({skill.stats.length}/3)</span>
            {skill.stats.map((st, i) => {
              const entry = pool.find((p) => p.stat === st.stat);
              const values = entry ? Array.from({ length: (entry.max - entry.min) / entry.coefficient + 1 }, (_, k) => entry.min + k * entry.coefficient) : [st.value];
              return (
                <div key={i} className="gear-stat-row">
                  <select aria-label={`${slot} stat ${i + 1}`} value={st.stat} onChange={(e) => {
                    const next = pool.find((p) => p.stat === e.target.value)!;
                    update({ stats: skill.stats.map((x, j) => (j === i ? { stat: next.stat, value: next.min } : x)) });
                  }}>
                    {pool.filter((p) => p.stat === st.stat || !skill.stats.some((x) => x.stat === p.stat)).map((p) => <option key={p.stat} value={p.stat}>{gearStatLabel(p.stat)}{p.engineUses ? "" : " (not used for damage)"}</option>)}
                    {!entry && <option value={st.stat}>{gearStatLabel(st.stat)}</option>}
                  </select>
                  <select aria-label={`${slot} stat ${i + 1} value`} value={st.value} onChange={(e) => update({ stats: skill.stats.map((x, j) => (j === i ? { ...x, value: Number(e.target.value) } : x)) })}>
                    {values.map((v) => <option key={v} value={v}>+{v}</option>)}
                  </select>
                  <button type="button" className="link-button" onClick={() => update({ stats: skill.stats.filter((_, j) => j !== i) })}>Remove</button>
                </div>
              );
            })}
            {skill.stats.length < 3 && pool.some((p) => !skill.stats.some((x) => x.stat === p.stat)) && (
              <button type="button" className="ghost-button" onClick={() => {
                // Damage stats (Atk / Sp. Atk) first.
                const free = pool.filter((p) => !skill.stats.some((x) => x.stat === p.stat));
                const next = free.find((p) => p.engineUses) ?? free[0]!;
                update({ stats: [...skill.stats, { stat: next.stat, value: next.max }] });
              }}>Add stat</button>
            )}
          </div>
          <div className="gear-picker">
            <span className="gear-picker-label">Effects ({skill.effectIds.length}/3)</span>
            <div className="chip-row">{skill.effectIds.map((id) => (
              <button key={id} type="button" className="chip" title={gc.skillGear.effects[id]?.description}
                onClick={() => update({ effectIds: skill.effectIds.filter((x) => x !== id) })}>{gc.skillGear.effects[id]?.name ?? id} ×</button>
            ))}</div>
            {skill.effectIds.length < 3 && (
              <>
                <div className="gear-stat-row">
                  <input aria-label={`${slot} effect search`} placeholder="Search effects, e.g. physical 3, burn, rain" value={effectQuery} onChange={(e) => setEffectQuery(e.target.value)} />
                  <select aria-label={`${slot} effect kind`} value={family} onChange={(e) => setFamily(e.target.value)}>
                    <option value="">All kinds</option>{Object.entries(familyLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                <div className="chip-row options">
                  {effectMatches.slice(0, 30).map((e) => (
                    <button key={e.passiveSkillId} type="button" className="chip option" title={e.description}
                      onClick={() => { update({ effectIds: [...skill.effectIds, e.passiveSkillId] }); setEffectQuery(""); }}>{e.name}</button>
                  ))}
                  {effectMatches.length > 30 && <small className="muted-text">{effectMatches.length - 30} more: narrow the search</small>}
                </div>
              </>
            )}
          </div>
        </>
      )}
      {problems.length > 0 && <small className="warning">{problems.join(" ")}</small>}
    </fieldset>
  );
}

/** What each pair of a chosen team gets from the set (BattlePlanner resolvePairGear). */
function GearPreview({ set, kit, gc, teams, catalog, leaderType }: {
  set: GearSet; kit: BattleKit; gc: EngineGearCatalog; teams: TeamTemplate[]; catalog: PairCatalog; leaderType: string | null;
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
