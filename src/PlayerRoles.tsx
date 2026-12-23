// "Player roles" on the Battle Plan: who clears which leader late, who sets up, and who opens the event on the early circuits.
// "Suggest roles" proposes them from rosters and damage (src/lib/role-allocation.ts); nothing changes until "Use these roles".
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";
import type { ChallengeStrategy, PlayerAllocation } from "./lib/battle-plan";
import { formatDamage } from "./lib/damage-log";
import { runForecasts } from "./lib/forecasts";
import { applyRoles, defaultEarlyPlayers, earlyCircuits, forecastQueries, proposeRoles, type Forecasts, type RoleInput, type RoleProposal } from "./lib/role-allocation";
import { TeamPreview } from "./TeamPreview";

const ROLES: { role: PlayerAllocation["role"]; label: string }[] = [
  { role: "attack", label: "Clearer" }, { role: "finisher", label: "Finisher" }, { role: "setup", label: "Setup" }, { role: "helper", label: "Helper" },
];
const roleLabel = (role: PlayerAllocation["role"]) => ROLES.find((r) => r.role === role)!.label;
const roleOrder = (role: PlayerAllocation["role"]) => ROLES.findIndex((r) => r.role === role);
const MOST_ROLES = 160;
const tickets = (n: number) => `${n} ticket${n === 1 ? "" : "s"}`;

export function PlayerRoles({ strategy, challenge, circuitCount, members, catalog, input, readOnly, onChange }: {
  strategy: ChallengeStrategy;
  challenge: GymChallenge;
  circuitCount: number;
  members: ImportedMember[];
  catalog: PairCatalog;
  /** What the suggestion needs; null while it loads, or for people who can't edit the plan. */
  input: Omit<RoleInput, "catalog"> | null;
  readOnly: boolean;
  onChange: (strategy: ChallengeStrategy, message?: string) => void;
}) {
  const early = earlyCircuits(challenge, circuitCount);
  const earlyName = early > 1 ? `C1–C${early}` : "C1";
  const name = (id: string) => members.find((m) => m.id === id)?.displayName ?? `${id} (inactive)`;
  const withRole = new Set([...strategy.allocations.map((a) => a.memberId), ...strategy.dayOneMemberIds]);
  const without = members.filter((m) => !withRole.has(m.id));
  const update = (id: string, patch: Partial<PlayerAllocation>) =>
    onChange({ ...strategy, allocations: strategy.allocations.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
  const add = (leaderSlot: number, memberId: string) => onChange({
    ...strategy,
    allocations: [...strategy.allocations, { id: crypto.randomUUID(), leaderSlot, memberId, role: "attack", ticketBudget: null, conditional: false, pairIds: [], notes: "" }],
  });

  return (
    <section className="panel player-roles">
      <details open={withRole.size > 0 || undefined}>
        <summary><strong>Player roles</strong></summary>
        <p className="helper">
          Clearers save their tickets for the late circuits of one leader. Early clearers open the event on {earlyName}, and setup players prepare the late
          battles. Attack suggestions put players first where their role fits. Ticket numbers are targets, not reservations.
        </p>
        {!readOnly && <RoleSuggestion strategy={strategy} challenge={challenge} catalog={catalog} input={input} name={name} earlyName={earlyName} onUse={onChange} />}
        <div className={`role-cards ${withRole.size ? "" : "empty"}`}>
          <RoleCard title="Early clearers" note={earlyName}>
            {strategy.dayOneMemberIds.map((id) => (
              <div className="role-row" key={id}>
                <span className="role-main"><strong>{name(id)}</strong></span>
                {!readOnly && <button className="link-button" type="button" aria-label={`Remove ${name(id)} from the early clearers`}
                  onClick={() => onChange({ ...strategy, dayOneMemberIds: strategy.dayOneMemberIds.filter((m) => m !== id) })}>Remove</button>}
              </div>
            ))}
            {!strategy.dayOneMemberIds.length && <p className="helper">Nobody yet.</p>}
            {!readOnly && <AddPlayer label="Add an early clearer" members={members.filter((m) => !strategy.dayOneMemberIds.includes(m.id))}
              onAdd={(id) => onChange({ ...strategy, dayOneMemberIds: [...strategy.dayOneMemberIds, id] })} />}
          </RoleCard>
          {challenge.leaders.map((l) => {
            const rows = strategy.allocations.filter((a) => a.leaderSlot === l.slotNumber).sort((a, b) => roleOrder(a.role) - roleOrder(b.role));
            return (
              <RoleCard key={l.slotNumber} title={l.leaderName} note={l.weaknessType}>
                {rows.map((a) => <SavedRole key={a.id} role={a} name={name(a.memberId)} catalog={catalog} readOnly={readOnly} onChange={(patch) => update(a.id, patch)}
                  onRemove={() => onChange({ ...strategy, allocations: strategy.allocations.filter((x) => x.id !== a.id) })} />)}
                {!rows.length && <p className="helper">Nobody yet.</p>}
                {!readOnly && strategy.allocations.length < MOST_ROLES && <AddPlayer label={`Add a player for ${l.leaderName}`} members={members} onAdd={(id) => add(l.slotNumber, id)} />}
              </RoleCard>
            );
          })}
        </div>
        {withRole.size > 0 && without.length > 0 && <p className="helper">No role yet: {without.map((m) => m.displayName).join(", ")}.</p>}
        <label className="field">
          <span>Strategy notes</span>
          <textarea value={strategy.notes} disabled={readOnly} onChange={(e) => onChange({ ...strategy, notes: e.target.value })} />
        </label>
        {!readOnly && <p className="helper">Save plan to keep changes to the roles.</p>}
      </details>
    </section>
  );
}

function RoleCard({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <div className="role-card"><h4>{title} <small>{note}</small></h4>{children}</div>;
}

function AddPlayer({ label, members, onAdd }: { label: string; members: ImportedMember[]; onAdd: (id: string) => void }) {
  return (
    <select className="role-add" aria-label={label} value="" onChange={(e) => e.target.value && onAdd(e.target.value)}>
      <option value="">Add player…</option>
      {members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
    </select>
  );
}

function SavedRole({ role: a, name, catalog, readOnly, onChange, onRemove }: {
  role: PlayerAllocation; name: string; catalog: PairCatalog; readOnly: boolean; onChange: (patch: Partial<PlayerAllocation>) => void; onRemove: () => void;
}) {
  return (
    <div className="role-row">
      <span className="role-main">
        <span className={`role-tag ${a.role}`}>{roleLabel(a.role)}</span> <strong>{name}</strong>
        <small>{[a.ticketBudget === null ? "" : tickets(a.ticketBudget), a.conditional ? "only if needed" : "", a.notes].filter(Boolean).join(" · ")}</small>
      </span>
      <TeamPreview team={a.pairIds} catalog={catalog} />
      {!readOnly && (
        <details className="role-edit">
          <summary aria-label={`Edit ${name}'s role`}>Edit</summary>
          <label className="field"><span>Role</span>
            <select value={a.role} onChange={(e) => onChange({ role: e.target.value as PlayerAllocation["role"] })}>
              {ROLES.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
            </select></label>
          <label className="field"><span>Ticket target</span>
            <input type="number" min="0" max="30" step="1" value={a.ticketBudget ?? ""} placeholder="None" onChange={(e) => {
              const value = e.target.value === "" ? null : Number(e.target.value);
              if (value === null || (Number.isInteger(value) && value >= 0 && value <= 30)) onChange({ ticketBudget: value });
            }} /></label>
          <label className="role-check"><input type="checkbox" checked={a.conditional} onChange={(e) => onChange({ conditional: e.target.checked })} /> Only if needed</label>
          <label className="field"><span>Team or instructions</span><textarea value={a.notes} onChange={(e) => onChange({ notes: e.target.value })} /></label>
          <button className="ghost-button" type="button" onClick={onRemove}>Remove</button>
        </details>
      )}
    </div>
  );
}

function RoleSuggestion({ strategy, challenge, catalog, input, name, earlyName, onUse }: {
  strategy: ChallengeStrategy; challenge: GymChallenge; catalog: PairCatalog; input: Omit<RoleInput, "catalog"> | null; name: (id: string) => string; earlyName: string;
  onUse: (strategy: ChallengeStrategy, message: string) => void;
}) {
  const [forecasts, setForecasts] = useState<Forecasts | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [engineError, setEngineError] = useState("");
  const [keep, setKeep] = useState(false);
  const [earlyPlayers, setEarlyPlayers] = useState<number | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const full = useMemo((): RoleInput | null => (input ? { ...input, catalog: catalog.byId } : null), [input, catalog]);
  const usual = full ? defaultEarlyPlayers(challenge, full.plan, full.members.length) : 0;
  const count = earlyPlayers ?? usual;
  const proposal = useMemo(() => (full && forecasts ? proposeRoles(full, forecasts, { earlyPlayers: count, keepExisting: keep }) : null), [full, forecasts, count, keep]);
  const hasRoles = strategy.allocations.length > 0 || strategy.dayOneMemberIds.length > 0;

  async function suggest() {
    if (!full) return;
    const control = new AbortController();
    running.current = control;
    setEngineError("");
    setProgress({ done: 0, total: 0 });
    try {
      setForecasts(new Map(await runForecasts(forecastQueries(full), (done, total) => setProgress({ done, total }), control.signal)));
    } catch (e) {
      if (control.signal.aborted) return;
      // Move levels alone still give an order.
      setEngineError(e instanceof Error ? e.message : String(e));
      setForecasts(new Map());
    } finally {
      if (!control.signal.aborted) setProgress(null);
    }
  }
  function cancel() { running.current?.abort(); setProgress(null); }

  if (!proposal) return (
    <div className="button-row role-suggest">
      <button className="primary-button" type="button" disabled={!full || Boolean(progress)} onClick={() => void suggest()}>Suggest roles</button>
      {progress ? (
        <>
          <span role="status">{progress.total ? `Comparing teams: ${progress.done} of ${progress.total}` : "Loading the damage engine…"}</span>
          <button className="link-button" type="button" onClick={cancel}>Stop</button>
        </>
      ) : <small>From each member's teams, move levels and predicted damage. You see the result before anything changes.</small>}
    </div>
  );
  return (
    <div className="subpanel role-proposal">
      <h3>Suggested roles</h3>
      <p className="helper">
        Clearers are compared on teams of the leader's weakness type only, and spread so that no leader falls behind. Damage is the predicted center damage of a
        3-ticket run at the member's own move levels, good for comparing players but not a promise.
      </p>
      {engineError && <p className="warning" role="alert">The damage engine didn't load, so this uses move levels and recorded damage only. {engineError}</p>}
      {!engineError && proposal.withoutEngine > 0 && <p className="helper">Some teams have no engine result; for those, move levels and recorded damage are used.</p>}
      <div className="button-row role-options">
        <label className="inline-field"><span>Early and setup players</span>
          <input type="number" min="0" max={full!.members.length} value={count} onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 0 && value <= full!.members.length) setEarlyPlayers(value);
          }} /></label>
        {hasRoles && <label className="role-check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep the roles already set</label>}
      </div>
      <ProposalCards proposal={proposal} challenge={challenge} catalog={catalog} name={name} earlyName={earlyName} />
      <Comparison proposal={proposal} challenge={challenge} catalog={catalog} name={name} />
      <div className="button-row">
        <button className="primary-button" type="button" onClick={() => { onUse(applyRoles(strategy, proposal), "Roles filled in. Review, then Save plan."); setForecasts(null); }}>Use these roles</button>
        <button className="ghost-button" type="button" onClick={() => setForecasts(null)}>Discard</button>
        {hasRoles && !keep && <small>Replaces the roles below. Undo brings them back.</small>}
      </div>
    </div>
  );
}

function ProposalCards({ proposal, challenge, catalog, name, earlyName }: { proposal: RoleProposal; challenge: GymChallenge; catalog: PairCatalog; name: (id: string) => string; earlyName: string }) {
  const rank = (memberId: string, slot: number) => {
    const all = [...proposal.figures.values()].flatMap((m) => m.get(slot)?.damage ?? []);
    const own = proposal.figures.get(memberId)!.get(slot)!.damage;
    return `${all.filter((d) => d > own).length + 1} of ${all.length}`;
  };
  const row = (key: string, tag: string, label: string, memberId: string, detail: string, pairIds: string[], title: string) => (
    <div className="role-row" key={key} title={title}>
      <span className="role-main"><span className={`role-tag ${tag}`}>{label}</span> <strong>{name(memberId)}</strong><small>{detail}</small></span>
      <TeamPreview team={pairIds} catalog={catalog} />
    </div>
  );
  return (
    <>
      <div className="role-cards">
        <RoleCard title="Early clearers" note={earlyName}>
          {proposal.early.map((e) => row(e.memberId, "early", "Early", e.memberId, `${tickets(e.tickets)}${e.team ? ` · ${e.builds.join(" / ")}` : " · no saved attack team"}`, e.pairIds, e.team?.name ?? ""))}
          {!proposal.early.length && <p className="helper">Nobody new.</p>}
        </RoleCard>
        {challenge.leaders.map((l) => (
          <RoleCard key={l.slotNumber} title={l.leaderName} note={l.weaknessType}>
            {proposal.clearers.filter((c) => c.leaderSlot === l.slotNumber).map((c) => row(`c${c.memberId}`, "attack", "Clearer", c.memberId,
              `${formatDamage(c.figure.damage)} a run · ${rank(c.memberId, l.slotNumber)} · ${c.figure.builds.join(" / ")}`, c.figure.pairIds,
              `${c.figure.team.name}${c.figure.runs ? ` · ${c.figure.runs} recorded runs` : " · no recorded runs of this team"}`))}
            {proposal.setups.filter((s) => s.leaderSlot === l.slotNumber).map((s) => row(`s${s.memberId}`, "setup", "Setup", s.memberId, `${tickets(s.tickets)} · ${s.builds.join(" / ")}`, s.pairIds, s.team.name))}
            {proposal.gaps.filter((g) => g.leaderSlot === l.slotNumber).map((g) => (
              <p className="role-gap" key={g.role}>No {g.role === "clearer" ? "clearer" : "setup player"} left.{g.able.length > 0 && ` Among the clearers, ${g.able.slice(0, 3).map(name).join(", ")}${g.able.length > 3 ? ` and ${g.able.length - 3} more` : ""} could.`}</p>
            ))}
          </RoleCard>
        ))}
      </div>
      {proposal.kept.length > 0 && <p className="helper">Kept as they are: {proposal.kept.map(name).join(", ")}.</p>}
      {proposal.away.length > 0 && <p className="helper">No day they can play: {proposal.away.map(name).join(", ")}.</p>}
    </>
  );
}

/** Every member against every leader: the numbers behind the choice. */
function Comparison({ proposal, challenge, catalog, name }: { proposal: RoleProposal; challenge: GymChallenge; catalog: PairCatalog; name: (id: string) => string }) {
  const rows = [...proposal.figures].map(([id, own]) => ({ id, own, total: [...own.values()].reduce((s, f) => s + f.share, 0) })).sort((a, b) => b.total - a.total);
  return (
    <details className="role-comparison">
      <summary>Compare every member</summary>
      <p className="helper">Predicted center damage of a 3-ticket run with the member's best team of each type. Darker is closer to the gym's best for that leader; an outline marks the suggested clearer.</p>
      <div className="battle-table-scroll">
        <table>
          <thead><tr><th>Player</th>{challenge.leaders.map((l) => <th key={l.slotNumber}>{l.weaknessType}</th>)}</tr></thead>
          <tbody>
            {rows.map(({ id, own }) => (
              <tr key={id}>
                <th>{name(id)}</th>
                {challenge.leaders.map((l) => {
                  const f = own.get(l.slotNumber);
                  if (!f) return <td key={l.slotNumber} className="empty">–</td>;
                  const chosen = proposal.clearers.some((c) => c.memberId === id && c.leaderSlot === l.slotNumber);
                  return (
                    <td key={l.slotNumber} className={chosen ? "chosen" : undefined} style={{ background: `color-mix(in srgb, var(--info) ${Math.round(f.share ** 2 * 38)}%, transparent)` }}
                      title={`${f.pairIds.map((p, i) => `${catalog.byId.get(p)?.label ?? p} ${f.builds[i]}`).join(" + ")} · ${Math.round(f.share * 100)}% of the best`}>{formatDamage(f.damage)}</td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
