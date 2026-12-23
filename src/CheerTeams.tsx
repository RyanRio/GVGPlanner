import { useEffect, useMemo, useState } from "react";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { coversType, fieldTeam, forAllTypes, typesLabel, type TeamTemplate } from "./lib/team-planning";
import { deleteTeamTemplate, fetchTeamTemplates, saveTeamTemplate } from "./lib/team-templates-data";
import { newTeam, TeamEditor } from "./TeamEditor";
import { shortLabel } from "./lib/pair-label";
import { TeamPreview } from "./TeamPreview";

/**
 * Setup & cheer teams: the support runs in the team library (types they're for, or all types),
 * with who in the gym can run each one from their imported roster. Attack teams are edited in
 * the Teams tab; this view only lists setup and cheer teams.
 */
export function CheerTeams({ members, catalog, typeCatalog, isAdmin, challenge }: {
  members: ImportedMember[];
  catalog: PairCatalog;
  typeCatalog: TypePairEntry[];
  isAdmin: boolean;
  challenge?: GymChallenge | null;
}) {
  const sorted = useMemo(() => [...members].sort((a, b) => a.displayName.localeCompare(b.displayName)), [members]);
  const [teams, setTeams] = useState<TeamTemplate[]>([]);
  const [memberId, setMemberId] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [editing, setEditing] = useState<TeamTemplate | null>(null);
  const [error, setError] = useState("");

  async function reload() {
    try {
      setTeams((await fetchTeamTemplates()).filter((t) => t.purpose !== "attack"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load setup teams.");
    }
  }
  useEffect(() => { void reload(); }, []);

  const member = members.find((m) => m.id === memberId);
  const leaderTypes = [...new Set(challenge?.leaders.map((l) => l.weaknessType) ?? [])];
  const shown = teams
    .filter((t) => !typeFilter || coversType(t, typeFilter))
    .filter((t) => !member || fieldTeam(t, member).status === "full")
    .sort((a, b) => Number(forAllTypes(a)) - Number(forAllTypes(b)) || typesLabel(a).localeCompare(typesLabel(b)) || a.name.localeCompare(b.name));

  return (
    <section className="panel cheer-teams">
      <div className="panel-header">
        <div>
          <p className="section-kicker">Team library</p>
          <h2>Setup &amp; cheer teams</h2>
        </div>
      </div>
      <p className="helper">
        Support runs that leave rebuff, breaks, stat drops or status for the next attacker. Most are for one weakness type (its Arc Suit rebuff); pick “All types” for ones that work anywhere.
        Who can run a team comes from imported rosters, and setup attempts in Battle Plan offer the teams that player owns.
      </p>
      {error && <p className="warning">{error}</p>}

      <div className="cheer-toolbar">
        <label className="field">
          <span>Type</span>
          <select aria-label="Setup team type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">Every type</option>
            {leaderTypes.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Can be run by</span>
          <select aria-label="Setup team member" value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">Anyone</option>
            {sorted.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select>
        </label>
        {isAdmin && !editing && (
          <button className="primary-button" type="button" onClick={() => setEditing(newTeam(typeFilter ? [typeFilter] : [], "setup"))}>
            Add setup team
          </button>
        )}
      </div>

      {editing && (
        <TeamEditor
          key={editing.id}
          initial={editing}
          challenge={challenge ?? undefined}
          catalog={catalog}
          typeCatalog={typeCatalog}
          onCancel={() => setEditing(null)}
          onSave={async (team) => { await saveTeamTemplate(team); setEditing(null); await reload(); }}
        />
      )}

      {shown.length ? (
        <div className="catalog-table-wrap">
          <table className="data-table cheer-overview">
            <thead><tr><th>Team</th><th>For</th><th className="num">Can run</th><th>Members</th>{isAdmin && <th />}</tr></thead>
            <tbody>
              {shown.map((t) => {
                const runners = members
                  .map((m) => ({ m, fit: fieldTeam(t, m) }))
                  .filter((x) => x.fit.status === "full")
                  .sort((a, b) => a.m.displayName.localeCompare(b.m.displayName));
                return (
                  <tr key={t.id}>
                    <td>
                      <span className="pair-cell"><TeamPreview team={t.slots.map((s) => s.pairId)} catalog={catalog} />{t.name}</span>
                      <small>{t.purpose} · {t.slots.map((s) => shortLabel(catalog.byId.get(s.pairId), s.pairId)).join(" + ")}{t.notes ? ` · ${t.notes}` : ""}</small>
                    </td>
                    <td>{typesLabel(t)}</td>
                    <td className="num strong">{runners.length}</td>
                    <td className="builds">{runners.map(({ m, fit }) => `${m.displayName} ${fit.slots.map((s) => s.build).join("/")}`).join(" · ") || "—"}</td>
                    {isAdmin && (
                      <td>
                        <span className="button-row">
                          <button className="ghost-button" type="button" onClick={() => setEditing(t)}>Edit</button>
                          <button className="ghost-button danger" type="button" onClick={() => {
                            if (window.confirm(`Delete “${t.name}”?`)) void deleteTeamTemplate(t.id).then(reload).catch((e) => setError(e.message));
                          }}>Delete</button>
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty-state">{teams.length ? "No setup or cheer team matches these filters." : "No setup or cheer teams yet."}</p>
      )}
    </section>
  );
}
