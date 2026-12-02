import { useEffect, useMemo, useState } from "react";
import type { BattlePlan, BattleReport } from "./lib/battle-plan";
import { battleRule, battleRuleKey } from "./lib/battle-plan";
import { formatDamage, summarizeChallenge } from "./lib/damage-log";
import {
  applyCascade,
  buildLabel,
  damageProfile,
  fieldTeam,
  fitReason,
  forAllTypes,
  linearEstimates,
  ruleDamageMultiplier,
  runCascade,
  teamDamage,
  teamFitsBattle,
  teamsForLeader,
  typesLabel,
  type TeamTemplate,
} from "./lib/team-planning";
import { deleteTeamTemplate, fetchTeamTemplates, saveTeamTemplate } from "./lib/team-templates-data";
import { fetchTypePairCatalog } from "./lib/type-pair-data";
import { extraRoleLabels, extraRolesOf, isGeneralistSection, type TypePairEntry } from "./lib/type-pair-catalog";
import { damageLabels } from "./lib/important-pairs";
import { newTeam, shortLabel, TeamEditor } from "./TeamEditor";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";
import { OpeningLineupEditor } from "./OpeningLineupEditor";

type Step = "pairs" | "teams" | "fielding" | "cascade";
const steps: [Step, string, string][] = [
  ["pairs", "1", "Relevant pairs"],
  ["teams", "2", "Teams"],
  ["fielding", "3", "Who can field"],
  ["cascade", "4", "Cascade"],
];

export function TeamsWorkbench({
  challenge, plan, reports, members, catalog, isAdmin, currentDay, onApply, onSelectBattle,
}: {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  catalog: PairCatalog;
  isAdmin: boolean;
  currentDay: number;
  onApply: (plan: BattlePlan, summary: string) => void;
  onSelectBattle: (slot: number, circuit: number) => void;
}) {
  const [step, setStep] = useState<Step>("teams");
  const [slot, setSlot] = useState(challenge.leaders[0]?.slotNumber ?? 1);
  const [templates, setTemplates] = useState<TeamTemplate[]>([]);
  const [typeCatalog, setTypeCatalog] = useState<TypePairEntry[]>([]);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<TeamTemplate | null>(null);
  const leader = challenge.leaders.find((l) => l.slotNumber === slot) ?? challenge.leaders[0];
  const pairRows = useMemo(() => {
    const rank = (c: string) => ({ physical: 0, special: 0, both: 0, sub_dps: 1, rebuff: 2, unclassified: 3 })[c] ?? 4;
    const own = typeCatalog.filter((e) => e.usefulType === leader?.weaknessType).sort((a, b) => rank(a.damageCategory) - rank(b.damageCategory));
    return [...own, ...typeCatalog.filter((e) => isGeneralistSection(e.usefulType))];
  }, [typeCatalog, leader?.weaknessType]);
  const name = (id: string) => members.find((m) => m.id === id)?.displayName ?? id;
  const leaderName = (s: number) => challenge.leaders.find((l) => l.slotNumber === s)?.leaderName ?? `Leader ${s}`;

  async function reload() {
    try {
      const [t, c] = await Promise.all([fetchTeamTemplates(), fetchTypePairCatalog()]);
      setTemplates(t);
      setTypeCatalog(c);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load teams.");
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  async function save(team: TeamTemplate) {
    await saveTeamTemplate(team);
    await reload();
  }

  const cells = useMemo(() => summarizeChallenge(challenge, plan, reports), [challenge, plan, reports]);
  const leaderTeams = useMemo(
    () => {
      // Attack teams first (typed, then off-type), then setup and cheer teams.
      const rank = (t: TeamTemplate) => (t.purpose === "attack" ? Number(forAllTypes(t)) : t.purpose === "setup" ? 2 : 3);
      return teamsForLeader(templates, challenge, slot).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    },
    [templates, challenge, slot],
  );
  const leaderRules = useMemo(() => {
    const seen = new Map<string, number[]>();
    for (let c = 1; c <= plan.circuitCount; c++) {
      const rule = battleRuleKey(challenge, c, slot) || "No rules";
      seen.set(rule, [...(seen.get(rule) ?? []), c]);
    }
    return [...seen.entries()];
  }, [challenge, slot, plan.circuitCount]);

  return (
    <section className="panel teams-workbench">
      <div className="panel-header">
        <div>
          <p className="section-kicker">Teams & cascade</p>
          <h2>From pairs to a ticket plan</h2>
          <p className="helper">
            Save the teams your gym can run (just their three pairs), see who owns them, then let the cascade spread tickets across the event and write it into Battle Plan.
          </p>
        </div>
        <label className="field">
          <span>Leader</span>
          <select value={slot} onChange={(e) => { setSlot(Number(e.target.value)); setEditing(null); }}>
            {challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}
          </select>
        </label>
      </div>
      <nav className="stepper" aria-label="Planning steps">
        {steps.map(([key, n, label]) => (
          <button key={key} type="button" className={`step ${step === key ? "active" : ""}`} onClick={() => setStep(key)}>
            <span className="step-n">{n}</span>{label}
          </button>
        ))}
      </nav>
      {loadError && <p className="warning">{loadError}</p>}

      {step === "pairs" && (
        <div className="step-body">
          <div className="rule-strip">
            {leaderRules.map(([rule, circuits]) => (
              <span key={rule} className="badge muted-badge">{rule} · C{circuits.join(", C")}</span>
            ))}
          </div>
          {pairRows.length ? (
            <div className="catalog-table-wrap">
              <table className="catalog-table data-table">
                <thead><tr><th>Pair</th><th>Use</th><th className="num">Owners</th><th>Builds</th></tr></thead>
                <tbody>
                  {pairRows.map((p) => {
                    const owners = members.map((m) => ({ m, owned: m.pairs.find((x) => x.pairId === p.pairId) })).filter((x) => x.owned)
                      .sort((a, b) => buildLabel(b.owned!).localeCompare(buildLabel(a.owned!), undefined, { numeric: true }));
                    return (
                      <tr key={`${p.usefulType}-${p.pairId}`}>
                        <td><span className="pair-cell"><TeamPreview team={[p.pairId]} catalog={catalog} />{catalog.byId.get(p.pairId)?.label ?? p.pairId}</span></td>
                        <td>{p.usefulType === leader.weaknessType ? damageLabels[p.damageCategory] + extraRolesOf(p).map((r) => ` + ${extraRoleLabels[r]}`).join("") : p.usefulType}<small>{catalog.byId.get(p.pairId)?.roleLabel}</small></td>
                        <td className="num">{owners.length}</td>
                        <td className="builds">{owners.slice(0, 6).map(({ m, owned }) => `${m.displayName} ${buildLabel(owned!)}`).join(" · ") || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty-state">No pairs yet for {leader.leaderName}. Add {leader.weaknessType} and generalist pairs in the Pair Catalog.</p>
          )}
        </div>
      )}

      {step === "teams" && (
        <div className="step-body">
          {editing ? (
            <TeamEditor
              key={editing.id + editing.name}
              initial={editing}
              challenge={challenge}
              catalog={catalog}
              typeCatalog={typeCatalog}
              onCancel={() => setEditing(null)}
              onSave={async (team) => { await save(team); setEditing(null); }}
            />
          ) : (
            <>
              {isAdmin && (
                <div className="button-row">
                  <button className="primary-button" type="button" onClick={() => setEditing(newTeam([leader.weaknessType]))}>New {leader.weaknessType} team</button>
                  <button className="ghost-button" type="button" onClick={() => setEditing(newTeam([]))}>New off-type team</button>
                  <button className="ghost-button" type="button" onClick={() => setEditing(newTeam([leader.weaknessType], "setup"))}>New {leader.weaknessType} setup team</button>
                </div>
              )}
              {leaderTeams.length ? (
                <div className="team-grid">
                  {leaderTeams.map((team) => (
                    <TeamCard
                      key={team.id}
                      team={team}
                      challenge={challenge}
                      slot={slot}
                      leaderRules={leaderRules}
                      catalog={catalog}
                      typeCatalog={typeCatalog}
                      members={members}
                      values={teamDamage(team, cells, (s, c) => ruleDamageMultiplier(team, battleRuleKey(challenge, c, s), leader.weaknessType))}
                      isAdmin={isAdmin}
                      onEdit={() => setEditing(team)}
                      onDuplicate={() => setEditing({ ...team, id: crypto.randomUUID(), name: `${team.name} (copy)`.slice(0, 80), slots: team.slots.map((s) => ({ ...s })) })}
                      onDelete={() => { if (window.confirm(`Delete team "${team.name}"?`)) void deleteTeamTemplate(team.id).then(reload).catch((e) => setLoadError(e.message)); }}
                      onSaveEstimates={(estimates) => save({ ...team, estimates })}
                    />
                  ))}
                </div>
              ) : (
                <p className="empty-state">No teams for {leader.leaderName} yet. Teams for {leader.weaknessType} or all types are reused across GVGs.</p>
              )}
            </>
          )}
        </div>
      )}

      {step === "fielding" && <FieldingMatrix teams={leaderTeams} members={members} catalog={catalog} />}

      {step === "cascade" && (
        <CascadePanel
          challenge={challenge} plan={plan} reports={reports} members={members} templates={templates}
          typeCatalog={typeCatalog} catalog={catalog} isAdmin={isAdmin} currentDay={currentDay}
          name={name} leaderName={leaderName} onApply={onApply} onSelectBattle={onSelectBattle}
        />
      )}
    </section>
  );
}

function TeamCard({
  team, challenge, slot, leaderRules, catalog, typeCatalog, members, values, isAdmin, onEdit, onDuplicate, onDelete, onSaveEstimates,
}: {
  team: TeamTemplate;
  challenge: GymChallenge;
  slot: number;
  leaderRules: [string, number[]][];
  catalog: PairCatalog;
  typeCatalog: TypePairEntry[];
  members: ImportedMember[];
  values: ReturnType<typeof teamDamage>;
  isAdmin: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onSaveEstimates: (estimates: TeamTemplate["estimates"]) => Promise<void>;
}) {
  const [editingDamage, setEditingDamage] = useState(false);
  const three = team.estimates[3];
  const [center, setCenter] = useState(three ? +(three.center / 1e6).toFixed(1) : "");
  const [side, setSide] = useState(three ? +(three.side / 1e6).toFixed(1) : "");
  const weakness = challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "";
  const profile = damageProfile(team, typeCatalog, catalog.byId);
  const fielders = members.filter((m) => fieldTeam(team, m).status === "full").length;
  const blocked = leaderRules.map(([rule, circuits]) => ({ rule, circuits, reason: fitReason(team, profile, rule, weakness) })).filter((x) => x.reason);
  const usable = leaderRules.filter(([rule]) => teamFitsBattle(team, profile, rule, weakness)).flatMap(([, c]) => c);
  const v3 = values[3];
  return (
    <article className="team-card">
      <header>
        {forAllTypes(team) ? <span className="badge muted-badge">{team.purpose === "attack" ? "Off-type" : "All types"}</span>
          : team.types.length > 1 && <span className="badge muted-badge">{typesLabel(team)}</span>}
        {team.purpose !== "attack" && <span className="purpose-chip setup">{team.purpose}</span>}
        <strong>{team.name}</strong>
      </header>
      <div className="team-slots-row">
        {team.slots.map((s, i) => (
          <span key={i} className="slot-chip" title={[catalog.byId.get(s.pairId)?.label, ...s.alternates.map((a) => `or ${catalog.byId.get(a)?.label ?? a}`)].join("\n")}>
            <TeamPreview team={[s.pairId]} catalog={catalog} />
            <small>{shortLabel(catalog.byId.get(s.pairId), s.pairId)}{s.alternates.length ? ` +${s.alternates.length}` : ""}</small>
          </span>
        ))}
      </div>
      <dl className="team-stats">
        <div><dt>3-ticket run</dt><dd className={v3?.source ?? ""} title={v3 ? `${v3.source}${v3.samples ? ` (${v3.samples} runs)` : ""}` : "no estimate"}>
          {v3 ? `${formatDamage(v3.center)} center · ${formatDamage(v3.side)} sides` : "no estimate"}</dd></div>
        <div><dt>Owned by</dt><dd>{fielders}</dd></div>
        {team.purpose === "attack" && <div><dt>Usable on</dt><dd>{usable.length}/{leaderRules.flatMap(([, c]) => c).length} circuits</dd></div>}
      </dl>
      {profile.unknown && team.purpose === "attack" && <p className="warning team-notes">Damage kind unknown: mark its attacker physical or special in the Pair Catalog so physical-/special-only circuits are checked.</p>}
      {blocked.length > 0 && <p className="helper team-notes">Not on {blocked.map((b) => `C${b.circuits.join(",")} (${b.reason})`).join("; ")}</p>}
      {team.notes && <p className="helper team-notes">{team.notes}</p>}
      {editingDamage && (
        <div className="damage-inputs">
          <label className="field"><span>Center, 3 tickets (M)</span><input type="number" min={0} step={0.1} value={center} onChange={(e) => setCenter(e.target.value === "" ? "" : Number(e.target.value))} /></label>
          <label className="field"><span>Each side, 3 tickets (M)</span><input type="number" min={0} step={0.1} value={side} onChange={(e) => setSide(e.target.value === "" ? "" : Number(e.target.value))} /></label>
          <button className="primary-button" type="button" onClick={() => {
            const c = Number(center) * 1e6, s = Number(side) * 1e6;
            void onSaveEstimates(c > 0 || s > 0 ? linearEstimates({ center: c / 3, side: s / 3 }) : {}).then(() => setEditingDamage(false));
          }}>Save</button>
          <small>Baseline without the C7+ super-effective boost. 1- and 2-ticket runs scale from this. Damage Log results replace it.</small>
        </div>
      )}
      {isAdmin && (
        <div className="button-row">
          <button className="ghost-button" type="button" onClick={onEdit}>Edit</button>
          <button className="ghost-button" type="button" onClick={onDuplicate}>Duplicate</button>
          <button className="ghost-button" type="button" onClick={() => setEditingDamage(!editingDamage)}>Damage</button>
          <button className="ghost-button danger" type="button" onClick={onDelete}>Delete</button>
        </div>
      )}
    </article>
  );
}

function FieldingMatrix({ teams, members, catalog }: { teams: TeamTemplate[]; members: ImportedMember[]; catalog: PairCatalog }) {
  const [showAll, setShowAll] = useState(false);
  if (!teams.length) return <p className="empty-state">Create teams first; this grid shows who owns each one.</p>;
  const grid = members.map((m) => ({ m, fits: teams.map((t) => fieldTeam(t, m)) }));
  const rows = showAll ? grid : grid.filter((r) => r.fits.some((f) => f.status !== "none"));
  return (
    <div className="step-body">
      <label className="inline-check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Show members who own none of these teams</label>
      <div className="catalog-table-wrap">
        <table className="catalog-table data-table fielding-table">
          <thead>
            <tr>
              <th>Member</th>
              {teams.map((t, i) => {
                const count = grid.filter((r) => r.fits[i].status === "full").length;
                return <th key={t.id} className={count <= 2 ? "scarce" : ""}>{t.name}<small>{count} own it</small></th>;
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ m, fits }) => (
              <tr key={m.id}>
                <td>{m.displayName}</td>
                {fits.map((f, i) => (
                  <td key={teams[i].id} className={`fit ${f.status}`}
                    title={f.slots.map((s) => `${s.pairId ? catalog.byId.get(s.pairId)?.label ?? s.pairId : `Pair ${s.slot + 1}`}: ${s.ok ? s.build : "missing"}`).join("\n")}>
                    {f.status === "full" ? "✓" : f.status === "partial" ? "½" : ""}
                    {f.status !== "none" && <small>{f.slots.map((s) => (s.ok ? s.build : "✗")).join(" · ")}</small>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="helper">✓ owns all three pairs (builds shown, e.g. 5EXR) · ½ missing one pair · highlighted teams have two or fewer owners.</p>
    </div>
  );
}

function CascadePanel({
  challenge, plan, reports, members, templates, typeCatalog, catalog, isAdmin, currentDay, name, leaderName, onApply, onSelectBattle,
}: {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  templates: TeamTemplate[];
  typeCatalog: TypePairEntry[];
  catalog: PairCatalog;
  isAdmin: boolean;
  currentDay: number;
  name: (id: string) => string;
  leaderName: (slot: number) => string;
  onApply: (plan: BattlePlan, summary: string) => void;
  onSelectBattle: (slot: number, circuit: number) => void;
}) {
  const [startDay, setStartDay] = useState(Math.max(1, currentDay));
  const [maxCircuit, setMaxCircuit] = useState(plan.circuitCount);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [includeOverridden, setIncludeOverridden] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const result = useMemo(
    () => runCascade({ challenge, plan, reports, members, templates, typeCatalog, catalog: catalog.byId, options: { startDay, maxCircuit, excludedMemberIds: excluded } }),
    [challenge, plan, reports, members, templates, typeCatalog, catalog, startDay, maxCircuit, excluded],
  );
  const days = [1, 2, 3, 4, 5, 6, 7];
  const planned = result.attempts.reduce((s, a) => s + a.tickets, 0);
  return (
    <div className="step-body">
      <OpeningLineupEditor challenge={challenge} plan={plan} members={members} templates={templates} readOnly={!isAdmin} onChange={onApply} />
      <div className="battle-controls">
        <label className="field"><span>Schedule from day</span>
          <select value={startDay} onChange={(e) => setStartDay(Number(e.target.value))}>{days.map((d) => <option key={d} value={d}>Day {d}</option>)}</select>
        </label>
        <label className="field"><span>Up to circuit</span>
          <select value={maxCircuit} onChange={(e) => setMaxCircuit(Number(e.target.value))}>{Array.from({ length: plan.circuitCount }, (_, i) => i + 1).map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </label>
        <details className="exclude-picker">
          <summary>{excluded.length ? `${excluded.length} member${excluded.length > 1 ? "s" : ""} unavailable` : "Everyone available"}</summary>
          {members.map((m) => (
            <label key={m.id} className="inline-check">
              <input type="checkbox" checked={excluded.includes(m.id)} onChange={(e) => setExcluded(e.target.checked ? [...excluded, m.id] : excluded.filter((x) => x !== m.id))} />
              {m.displayName}
            </label>
          ))}
        </details>
      </div>
      <div className="budget-summary">
        <span><strong>{(result.points / 1000).toLocaleString()}k</strong>projected points</span>
        <span><strong>{result.clears.length}</strong>circuit clears</span>
        <span><strong>{planned}</strong>tickets planned</span>
        <span><strong>{result.players.reduce((s, p) => s + Math.max(0, p.left), 0)}</strong>tickets left over</span>
      </div>
      <p className="helper">
        Opening-lineup battles go to their crews first. After that, each step picks the attempt worth the most points per ticket from members who own a team that can be used on that circuit. Center and sides take their own damage; a circuit clears when all three are down. It starts from reported progress and remaining HP, and uses Damage Log results over estimates. Nothing changes until you apply it.
      </p>
      {result.issues.length > 0 && <ul className="issue-list">{result.issues.map((i) => <li key={i}>{i}</li>)}</ul>}
      <div className="catalog-table-wrap">
        <table className="catalog-table data-table cascade-table">
          <thead><tr><th>Leader</th>{days.map((d) => <th key={d} className={d < startDay ? "past" : ""}>Day {d}</th>)}<th>Ends at</th></tr></thead>
          <tbody>
            {result.leaders.map((l) => (
              <tr key={l.leaderSlot}>
                <td>
                  <button type="button" className="link-button inline" onClick={() => setOpen(open === l.leaderSlot ? null : l.leaderSlot)}>{leaderName(l.leaderSlot)}</button>
                  <small>from C{l.startCircuit ?? "—"}</small>
                </td>
                {days.map((d) => {
                  const cl = result.clears.filter((c) => c.leaderSlot === l.leaderSlot && c.day === d);
                  const tickets = result.attempts.filter((a) => a.leaderSlot === l.leaderSlot && a.day === d).reduce((s, a) => s + a.tickets, 0);
                  return (
                    <td key={d} className={cl.length ? "has-clears" : ""}>
                      {cl.length ? <b>C{cl[0].circuit}{cl.length > 1 ? `–${cl[cl.length - 1].circuit}` : ""}</b> : tickets ? "…" : ""}
                      {tickets > 0 && <small>{tickets}t</small>}
                    </td>
                  );
                })}
                <td>
                  {l.circuit === null ? <b>Done</b> : <>C{l.circuit} · {formatDamage(l.remainingUnits.center)} center, {formatDamage(Math.max(l.remainingUnits.left, l.remainingUnits.right))} sides</>}
                  {l.stall && <small className={l.stall === "Out of tickets" ? "" : "warning"}>{l.stall}</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open !== null && (
        <div className="subpanel cascade-detail">
          <h3>{leaderName(open)}: simulated attempts</h3>
          <ol className="cascade-attempts">
            {result.attempts.filter((a) => a.leaderSlot === open).map((a, i) => (
              <li key={i}>
                <button type="button" className="link-button inline" onClick={() => onSelectBattle(a.leaderSlot, a.circuit)}>C{a.circuit}</button>
                <span>Day {a.day} · {name(a.memberId)} · {a.tickets}t · {a.teamName}{a.lineup ? ` · lineup: ${a.lineup}` : ""}</span>
                <small>{formatDamage(a.expected.center)} center / {formatDamage(a.expected.side)} sides ({a.damageSource}) · {battleRule(challenge, a.circuit, a.leaderSlot)}</small>
              </li>
            ))}
          </ol>
        </div>
      )}
      <h3>Ticket use by member</h3>
      <div className="catalog-table-wrap">
        <table className="catalog-table data-table">
          <thead><tr><th>Member</th><th className="num">Already spent</th><th className="num">Planned</th><th className="num">Left of 30</th><th>Assignments</th></tr></thead>
          <tbody>
            {result.players.filter((p) => p.planned || p.spentBefore).map((p) => {
              const mine = result.attempts.filter((a) => a.memberId === p.memberId);
              const byLeader = [...new Set(mine.map((a) => a.leaderSlot))].map((s) => `${leaderName(s)} ×${mine.filter((a) => a.leaderSlot === s).length}`);
              return (
                <tr key={p.memberId}>
                  <td>{name(p.memberId)}</td><td className="num">{p.spentBefore}</td><td className="num strong">{p.planned}</td><td className="num">{p.left}</td><td>{byLeader.join(" · ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {isAdmin && result.attempts.length > 0 && (
        <div className="apply-bar">
          <label className="inline-check"><input type="checkbox" checked={includeOverridden} onChange={(e) => setIncludeOverridden(e.target.checked)} />Also replace hand-edited battles</label>
          <button className="primary-button" type="button" onClick={() => {
            const applied = applyCascade(plan, reports, result, { includeOverridden, formatDamage: (n) => formatDamage(n) });
            onApply(applied.plan, `Cascade wrote ${applied.changed.length} battles${applied.skippedOverridden.length ? `, skipped ${applied.skippedOverridden.length} hand-edited` : ""}. Review on Battle Plan, then Save plan.`);
          }}>Apply to plan draft</button>
          <small>Reported attempts stay as they are; unreported ones in these battles are replaced. Nothing is saved until you press Save plan.</small>
        </div>
      )}
    </div>
  );
}
