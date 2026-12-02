import { useEffect, useMemo, useState } from "react";
import type { ImportedMember, PairCatalog } from "./types";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { buildLabel, fieldTeam } from "./lib/team-planning";
import { cheerTeamOverview, copiesFor, copyTargets, type CheerTeam } from "./lib/cheer-teams";
import { deleteCheerTeam, fetchCheerTeams, saveCheerTeams } from "./lib/cheer-teams-data";
import { TeamPreview } from "./TeamPreview";
import { shortLabel } from "./TeamEditor";

const blankSlots = () => [0, 1, 2].map(() => ({ pairId: "", alternates: [] as string[] }));

/**
 * Per-member cheer teams: each player's list of cheer runs they can field (not tied to a leader),
 * with copy-to-others for members who own the same pairs.
 */
export function CheerTeams({ members, catalog, typeCatalog, isAdmin }: {
  members: ImportedMember[];
  catalog: PairCatalog;
  typeCatalog: TypePairEntry[];
  isAdmin: boolean;
}) {
  const sorted = useMemo(() => [...members].sort((a, b) => a.displayName.localeCompare(b.displayName)), [members]);
  const [teams, setTeams] = useState<CheerTeam[]>([]);
  const [memberId, setMemberId] = useState("");
  const [editing, setEditing] = useState<CheerTeam | null>(null);
  const [copying, setCopying] = useState<CheerTeam | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const name = (id: string) => members.find((m) => m.id === id)?.displayName ?? id;

  async function reload() {
    try {
      setTeams(await fetchCheerTeams());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load cheer teams.");
    }
  }
  useEffect(() => { void reload(); }, []);
  useEffect(() => {
    if (!memberId && sorted.length) setMemberId(sorted[0].id);
  }, [sorted, memberId]);

  const member = members.find((m) => m.id === memberId);
  const mine = teams.filter((t) => t.memberId === memberId);
  const overview = useMemo(() => cheerTeamOverview(teams), [teams]);
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    teams.forEach((t) => c.set(t.memberId, (c.get(t.memberId) ?? 0) + 1));
    return c;
  }, [teams]);

  async function run(action: () => Promise<void>, done: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await reload();
      setNotice(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  const pairsOf = (t: CheerTeam) => t.slots.map((s) => s.pairId);

  return (
    <section className="panel cheer-teams">
      <div className="panel-header">
        <div>
          <p className="section-kicker">Per member</p>
          <h2>Cheer teams</h2>
        </div>
      </div>
      <p className="helper">The cheer runs each player can field. Cheer teams work for any leader, so they're kept per person; copy one to everyone else who owns the same pairs.</p>
      {error && <p className="warning">{error}</p>}
      {notice && <p className="helper ok-text">{notice}</p>}

      <div className="cheer-toolbar">
        <label className="field">
          <span>Member</span>
          <select aria-label="Cheer team member" value={memberId} onChange={(e) => { setMemberId(e.target.value); setEditing(null); setCopying(null); }}>
            {sorted.map((m) => (
              <option key={m.id} value={m.id}>{m.displayName}{counts.get(m.id) ? ` (${counts.get(m.id)})` : ""}</option>
            ))}
          </select>
        </label>
        {isAdmin && member && !editing && (
          <button className="primary-button" type="button" onClick={() => { setCopying(null); setEditing({ id: crypto.randomUUID(), memberId, name: "", slots: blankSlots(), notes: "" }); }}>
            Add cheer team
          </button>
        )}
      </div>

      {editing && member && (
        <CheerTeamEditor
          key={editing.id}
          initial={editing}
          member={member}
          catalog={catalog}
          typeCatalog={typeCatalog}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(team) => run(async () => { await saveCheerTeams([team]); setEditing(null); }, `Saved “${team.name}” for ${member.displayName}.`)}
        />
      )}

      {member && (
        mine.length ? (
          <div className="team-grid">
            {mine.map((t) => {
              const fit = fieldTeam(t, member);
              const { canCopy } = copyTargets(t, members, teams);
              return (
                <article className="team-card" key={t.id}>
                  <header><strong>{t.name}</strong></header>
                  <div className="team-slots-row">
                    {fit.slots.map((s, i) => (
                      <span className="slot-chip" key={i}>
                        <TeamPreview team={[s.pairId ?? t.slots[i].pairId]} catalog={catalog} />
                        <small className={s.ok ? "" : "warning"}>{s.ok ? s.build : "not owned"}</small>
                      </span>
                    ))}
                  </div>
                  {t.notes && <p className="team-notes">{t.notes}</p>}
                  {fit.status !== "full" && <p className="warning">Not in {member.displayName}'s current roster: {fit.slots.filter((s) => !s.ok).map((s) => shortLabel(catalog.byId.get(t.slots[s.slot].pairId), t.slots[s.slot].pairId)).join(", ")}</p>}
                  <p className="helper">{canCopy.length ? `${canCopy.length} other member${canCopy.length > 1 ? "s" : ""} own${canCopy.length > 1 ? "" : "s"} this but haven't saved it` : "Everyone who owns it has it saved"}</p>
                  {isAdmin && (
                    <div className="button-row">
                      <button className="ghost-button" type="button" disabled={busy} onClick={() => { setEditing(t); setCopying(null); }}>Edit</button>
                      <button className="ghost-button" type="button" disabled={busy} onClick={() => { setCopying(copying?.id === t.id ? null : t); setEditing(null); }}>Copy to others…</button>
                      <button className="ghost-button danger" type="button" disabled={busy} onClick={() => {
                        if (window.confirm(`Delete “${t.name}” from ${member.displayName}? Copies on other members stay.`)) void run(() => deleteCheerTeam(t.id), `Deleted “${t.name}”.`);
                      }}>Delete</button>
                    </div>
                  )}
                  {copying?.id === t.id && (
                    <CopyPanel team={t} members={members} teams={teams} catalog={catalog} busy={busy} onCancel={() => setCopying(null)}
                      onCopy={(ids) => {
                        const rows = copiesFor(t, ids, teams);
                        return run(async () => { await saveCheerTeams(rows); setCopying(null); }, `Copied “${t.name}” to ${rows.map((r) => name(r.memberId)).join(", ")}.`);
                      }} />
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <p className="empty-state">No cheer teams saved for {member.displayName} yet.</p>
        )
      )}

      {overview.length > 0 && (
        <>
          <h3>Across the gym</h3>
          <div className="catalog-table-wrap">
            <table className="data-table cheer-overview">
              <thead><tr><th>Team</th><th className="num">Saved</th><th>Members</th><th>Also own it</th></tr></thead>
              <tbody>
                {overview.map((g) => {
                  const { canCopy } = copyTargets(g.team, members, teams);
                  return (
                    <tr key={g.key}>
                      <td><span className="pair-cell"><TeamPreview team={pairsOf(g.team)} catalog={catalog} />{g.team.name}</span></td>
                      <td className="num strong">{g.memberIds.length}</td>
                      <td className="builds">{g.memberIds.map(name).sort((a, b) => a.localeCompare(b)).join(" · ")}</td>
                      <td className="builds">{canCopy.map((c) => c.member.displayName).join(" · ") || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function CheerTeamEditor({ initial, member, catalog, typeCatalog, busy, onSave, onCancel }: {
  initial: CheerTeam;
  member: ImportedMember;
  catalog: PairCatalog;
  typeCatalog: TypePairEntry[];
  busy: boolean;
  onSave: (team: CheerTeam) => Promise<void>;
  onCancel: () => void;
}) {
  const [team, setTeam] = useState<CheerTeam>(() => ({ ...initial, slots: [...initial.slots, ...blankSlots()].slice(0, 3) }));
  const chosen = team.slots.filter((s) => s.pairId);
  const autoName = chosen.map((s) => shortLabel(catalog.byId.get(s.pairId), s.pairId)).join(" + ");

  // Only pairs this member owns: Pair Catalog cheer/support/break pairs first, then the rest.
  const groups = useMemo(() => {
    const owned = new Map(member.pairs.map((p) => [p.pairId, p]));
    const seen = new Set<string>();
    const opt = (id: string) => ({ id, label: `${catalog.byId.get(id)?.label ?? owned.get(id)?.label ?? id} · ${buildLabel(owned.get(id)!)}` });
    const take = (ids: string[]) => ids.filter((id) => owned.has(id) && !seen.has(id) && seen.add(id)).map(opt).sort((a, b) => a.label.localeCompare(b.label));
    const section = (name: string) => typeCatalog.filter((e) => e.usefulType === name).map((e) => e.pairId);
    return [
      { label: "Cheer (Pair Catalog)", options: take(section("Cheer")) },
      { label: "Support & debuff", options: take(section("Support & debuff")) },
      { label: "Breaks", options: take([...section("Physical break"), ...section("Special break")]) },
      { label: "Other owned pairs", options: take(member.pairs.map((p) => p.pairId)) },
    ].filter((g) => g.options.length);
  }, [member, catalog, typeCatalog]);
  const listed = new Set(groups.flatMap((g) => g.options.map((o) => o.id)));

  return (
    <section className="team-editor" aria-label="Cheer team editor">
      <p className="section-kicker">{initial.name ? "Edit" : "New"} cheer team · {member.displayName}</p>
      <div className="slot-editor">
        {team.slots.map((s, i) => (
          <label className="field" key={i}>
            <span>Pair {i + 1}</span>
            <select value={s.pairId} onChange={(e) => setTeam((t) => ({ ...t, slots: t.slots.map((x, j) => (j === i ? { pairId: e.target.value, alternates: [] } : x)) }))}>
              <option value="">— none —</option>
              {s.pairId && !listed.has(s.pairId) && <option value={s.pairId}>{catalog.byId.get(s.pairId)?.label ?? s.pairId} (not owned)</option>}
              {groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.options.filter((o) => o.id === s.pairId || !team.slots.some((x) => x.pairId === o.id)).map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="team-editor-grid">
        <label className="field span-2">
          <span>Name (optional)</span>
          <input value={team.name} maxLength={80} placeholder={autoName || "Named after its pairs"} onChange={(e) => setTeam((t) => ({ ...t, name: e.target.value }))} />
        </label>
        <label className="field span-2">
          <span>Notes</span>
          <input value={team.notes} placeholder="What it leaves behind, sync timing…" onChange={(e) => setTeam((t) => ({ ...t, notes: e.target.value }))} />
        </label>
      </div>
      {!member.pairs.length && <p className="warning">{member.displayName} has no imported roster yet.</p>}
      <div className="button-row">
        <button className="primary-button" type="button" disabled={!chosen.length || busy}
          onClick={() => void onSave({ ...team, name: (team.name.trim() || autoName).slice(0, 80), slots: chosen })}>
          {busy ? "Saving…" : "Save cheer team"}
        </button>
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}

function CopyPanel({ team, members, teams, catalog, busy, onCopy, onCancel }: {
  team: CheerTeam;
  members: ImportedMember[];
  teams: CheerTeam[];
  catalog: PairCatalog;
  busy: boolean;
  onCopy: (memberIds: string[]) => Promise<void>;
  onCancel: () => void;
}) {
  const { targets, canCopy } = useMemo(() => copyTargets(team, members, teams), [team, members, teams]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(canCopy.map((t) => t.member.id)));
  const [showAll, setShowAll] = useState(false);
  const missing = (slots: { slot: number; ok: boolean }[]) =>
    slots.filter((s) => !s.ok).map((s) => shortLabel(catalog.byId.get(team.slots[s.slot].pairId), team.slots[s.slot].pairId)).join(", ");
  const visible = targets.filter((t) => showAll || t.alreadyHas || t.fielding.status === "full");
  const selected = [...picked].filter((id) => canCopy.some((t) => t.member.id === id));

  return (
    <div className="copy-panel">
      {canCopy.length ? (
        <div className="button-row">
          <button className="ghost-button" type="button" onClick={() => setPicked(new Set(canCopy.map((t) => t.member.id)))}>All who own it</button>
          <button className="ghost-button" type="button" onClick={() => setPicked(new Set())}>None</button>
        </div>
      ) : (
        <p className="helper">No one else owns all of these pairs without already having this team.</p>
      )}
      <ul className="copy-targets">
        {visible.map(({ member, fielding, alreadyHas }) => {
          const ok = !alreadyHas && fielding.status === "full";
          return (
            <li key={member.id} className={ok ? "" : "muted"}>
              <label className="inline-check">
                <input type="checkbox" disabled={!ok} checked={ok && picked.has(member.id)}
                  onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(member.id); else n.delete(member.id); return n; })} />
                {member.displayName}
                <small>{alreadyHas ? "already saved" : ok ? fielding.slots.map((s) => s.build).join(" / ") : `missing ${missing(fielding.slots)}`}</small>
              </label>
            </li>
          );
        })}
      </ul>
      <label className="inline-check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Show members missing pairs</label>
      <div className="button-row">
        <button className="primary-button" type="button" disabled={busy || !selected.length}
          onClick={() => void onCopy(selected)}>
          Copy to {selected.length} member{selected.length === 1 ? "" : "s"}
        </button>
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
