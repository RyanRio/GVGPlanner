import { nameWithGuest } from "../shared/guest-tag.mjs";
import { useMemo, useState } from "react";
import { describeUnfit, type BattleAttempt, type BattleReport, type Schedule } from "./lib/battle-plan";
import {
  activeReport,
  cloneAttempts,
  ownershipWarnings,
} from "./lib/battle-plan";
import type { ImportedMember, PairCatalog } from "./types";
import { PlayPicker, PlayResult, type ChainEditing } from "./AttemptPlay";
import { changedAttempt } from "./lib/attempt-play";
import { TeamPreview } from "./TeamPreview";
import { parseHpInput } from "./lib/damage-log";
import { fieldTeam, reportMatchesTeam, type TeamTemplate } from "./lib/team-planning";
import { latestVersions } from "./lib/rotation-list";
import type { SavedSimulation } from "./lib/simulations-data";

export function AttemptEditor({
  attempts,
  members,
  catalog,
  reports = [],
  readOnly,
  onChange,
  onReport,
  teamOptions = { attack: [], setup: [] },
  schedule,
  chain,
  withDays = true,
}: {
  /** To say how each attempt is played, and what they come to one after the other. */
  chain?: ChainEditing;
  /** Off for attempts that aren't planned for a Gym Battle. */
  withDays?: boolean;
  /** Automatic days for attempts without one. */
  schedule?: Schedule;
  /** Saved teams for this battle: attack = usable on its rule; setup = any team for this leader. */
  teamOptions?: { attack: TeamTemplate[]; setup: TeamTemplate[] };
  attempts: BattleAttempt[];
  members: ImportedMember[];
  catalog: PairCatalog;
  reports?: BattleReport[];
  readOnly: boolean;
  onChange: (attempts: BattleAttempt[]) => void;
  onReport?: (attempt: BattleAttempt) => void;
}) {
  function update(index: number, patch: Partial<BattleAttempt>) {
    put(index, changedAttempt(attempts[index]!, patch, chain?.options));
  }
  function put(index: number, next: BattleAttempt) {
    // One that is open because it's new stays open while it is filled in.
    if (isNew(attempts[index]!)) setOpenIds((ids) => new Set(ids).add(next.id));
    onChange(attempts.map((a, i) => (i === index ? next : a)));
  }
  function move(index: number, target: number) {
    if (readOnly || index === target || target < 0 || target >= attempts.length)
      return;
    const next = [...attempts];
    next.splice(target, 0, next.splice(index, 1)[0]);
    if (
      attempts.some(
        (a, i) => activeReport(reports, a.id) && next[i]?.id !== a.id,
      )
    )
      return;
    onChange(next);
  }
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set());
  const isNew = (a: BattleAttempt) => !a.memberId && a.team.length === 0;
  const toggle = (id: string) =>
    setOpenIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div className={`attempt-list ${withDays ? "" : "no-days"}`}>
      {attempts.map((attempt, index) => {
        const report = activeReport(reports, attempt.id);
        const locked = readOnly || Boolean(report);
        const owner = members.find((m) => m.id === attempt.memberId);
        const warnings = attempt.memberId ? ownershipWarnings(attempt, members) : [];
        // New, unassigned attempts open automatically so they can be filled in.
        const open =
          openIds.has(attempt.id) || (!locked && isNew(attempt));
        const pairOptions = [...catalog.byId.values()].sort(
          (a, b) =>
            Number(owner?.pairs.some((p) => p.pairId === b.pairId)) -
              Number(owner?.pairs.some((p) => p.pairId === a.pairId)) ||
            a.label.localeCompare(b.label),
        );
        const status = report ? report.status.replaceAll("_", " ") : "planned";
        // Player first, then only the teams they own that suit this attempt.
        const ownedTeams = owner || chain
          ? [
              ...(attempt.purpose === "setup" ? teamOptions.setup : teamOptions.attack)
                .filter((t) => !owner || fieldTeam(t, owner).status === "full")
                // Setup attempts list setup/cheer teams before attack teams.
                .sort((a, b) => Number(a.purpose === "attack") - Number(b.purpose === "attack") || a.name.localeCompare(b.name)),
            ]
          : [];
        return (
          <article
            className={`attempt-row ${report ? "reported" : ""} ${locked ? "locked" : ""} ${open ? "open" : ""}`}
            key={attempt.id}
            draggable={!locked}
            onDragStart={(event) => {
              event.dataTransfer.setData("text/gvg-attempt", String(index));
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const source = event.dataTransfer.getData("text/gvg-attempt");
              if (source !== "") move(Number(source), index);
            }}
          >
            <div className="attempt-summary">
              <span className="drag-handle" aria-hidden="true" title={locked ? "Reported attempts are fixed" : "Drag to reorder"}>
                ⋮⋮
              </span>
              <span className="attempt-index">{index + 1}</span>
              <button
                type="button"
                className={`purpose-chip ${attempt.purpose}`}
                aria-label={`Purpose for attempt ${index + 1}: ${attempt.purpose}. Click to switch.`}
                disabled={locked}
                onClick={() =>
                  update(index, {
                    purpose: attempt.purpose === "setup" ? "attack" : "setup",
                  })
                }
              >
                {attempt.purpose === "setup" ? "Setup" : "Attack"}
              </button>
              <select
                aria-label={`Player for attempt ${index + 1}`}
                disabled={locked}
                value={attempt.memberId}
                onChange={(e) => update(index, { memberId: e.target.value })}
              >
                <option value="">{withDays ? "Unassigned" : "Full investment"}</option>
                {!owner && attempt.memberId && (
                  <option value={attempt.memberId}>
                    {attempt.memberId} (inactive)
                  </option>
                )}
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
              <select
                aria-label={`Tickets for attempt ${index + 1}`}
                disabled={locked}
                value={attempt.tickets}
                onChange={(e) =>
                  update(index, { tickets: Number(e.target.value) })
                }
              >
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n} tkt
                  </option>
                ))}
              </select>
              {withDays && <select
                className="attempt-day"
                aria-label={`Day for attempt ${index + 1}`}
                disabled={locked}
                value={attempt.day ?? ""}
                onChange={(e) =>
                  update(index, {
                    day: e.target.value ? Number(e.target.value) : null,
                  })
                }
              >
                <option value="">{autoDayLabel(schedule, attempt.id)}</option>
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n} value={n}>
                    Day {n}
                  </option>
                ))}
              </select>}
              <span className="attempt-team">
                {attempt.team.length > 0 && <TeamPreview team={attempt.team} catalog={catalog} />}
                {!locked && (owner || chain) ? (
                  <select
                    className="team-pick"
                    aria-label={`Team for attempt ${index + 1}`}
                    value={ownedTeams.find((t) => reportMatchesTeam(t, attempt.team))?.id ?? ""}
                    onChange={(e) => {
                      const team = ownedTeams.find((t) => t.id === e.target.value);
                      if (!team) return;
                      update(index, { team: owner ? fieldTeam(team, owner).pairIds : team.slots.map((s) => s.pairId), notes: attempt.notes || team.name });
                    }}
                  >
                    <option value="">
                      {ownedTeams.length
                        ? attempt.team.length ? "Other pairs (expand to edit)" : `Choose a team (${ownedTeams.length})`
                        : `No saved ${attempt.purpose} team${owner ? " owned" : ""}`}
                    </option>
                    {ownedTeams.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                ) : (
                  !attempt.team.length && <span className="attempt-team-empty">{locked ? "No team" : "Pick a player first"}</span>
                )}
                {warnings.length > 0 && (
                  <span className="warning" title="Some pairs are not in this player's imported roster">
                    ⚠
                  </span>
                )}
              </span>
              <span className="attempt-actions">
                {(report || onReport) && <span className={`attempt-status ${report ? "done" : ""}`}>{status}</span>}
                {report && report.status !== "skipped" && report.tickets !== attempt.tickets && (
                  <span className="ticket-diff" title={`Planned ${attempt.tickets}t`}>used {report.tickets}t</span>
                )}
                {onReport && !readOnly && (
                  <button
                    className="ghost-button"
                    type="button"
                    disabled={!attempt.memberId}
                    onClick={() => onReport(attempt)}
                  >
                    {report ? "Correct" : "Report"}
                  </button>
                )}
                <button
                  className="ghost-button icon-button"
                  type="button"
                  aria-expanded={open}
                  aria-label={`${open ? "Collapse" : "Expand"} attempt ${index + 1}`}
                  onClick={() => toggle(attempt.id)}
                >
                  {open ? "▴" : "▾"}
                </button>
              </span>
              {!open && attempt.notes && (
                <span className="attempt-note-preview" title={attempt.notes}>
                  {attempt.notes}
                </span>
              )}
              {chain && <PlayResult attempt={attempt} chain={chain} />}
            </div>
            {open && (
              <div className="attempt-detail">
                {chain && <PlayPicker attempt={attempt} index={index} owner={owner} locked={locked} chain={chain} catalog={catalog} onChange={(next) => put(index, next)} />}
                <div className="team-slots">
                  {[0, 1, 2].map((slot) => (
                    <label className="field" key={slot}>
                      <span>Team slot {slot + 1}</span>
                      <select
                        aria-label={`Team slot ${slot + 1} for attempt ${index + 1}`}
                        disabled={locked}
                        value={attempt.team[slot] ?? ""}
                        onChange={(e) => {
                          const team = [...attempt.team];
                          team[slot] = e.target.value;
                          update(index, { team: team.filter(Boolean) });
                        }}
                      >
                        <option value="">No pair</option>
                        {pairOptions
                          .filter(
                            (p) =>
                              !attempt.team.includes(p.pairId) ||
                              attempt.team[slot] === p.pairId,
                          )
                          .map((pair) => {
                            const owned = owner?.pairs.find(
                              (p) => p.pairId === pair.pairId,
                            );
                            return (
                              <option key={pair.pairId} value={pair.pairId}>
                                {owned
                                  ? `✓ ${owned.syncLevel}/5${owned.isEx ? " EX" : ""} · `
                                  : ""}
                                {pair.label}
                              </option>
                            );
                          })}
                      </select>
                    </label>
                  ))}
                </div>
                {warnings.length > 0 && (
                  <p className="warning">
                    Not in this player’s imported roster:{" "}
                    {warnings
                      .map((id) => catalog.byId.get(id)?.label ?? id)
                      .join(", ")}
                    . Verify ownership or refresh their roster.
                  </p>
                )}
                <label className="field">
                  <span>Instructions</span>
                  <input
                    aria-label={`Instructions for attempt ${index + 1}`}
                    disabled={locked}
                    value={attempt.notes}
                    onChange={(e) => update(index, { notes: e.target.value })}
                    placeholder="Team order, target, handoff…"
                  />
                </label>
                {!readOnly && (
                  <div className="button-row">
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={
                        locked ||
                        index === 0 ||
                        Boolean(activeReport(reports, attempts[index - 1]?.id))
                      }
                      onClick={() => move(index, index - 1)}
                    >
                      ↑ Earlier
                    </button>
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={
                        locked ||
                        index === attempts.length - 1 ||
                        Boolean(activeReport(reports, attempts[index + 1]?.id))
                      }
                      onClick={() => move(index, index + 1)}
                    >
                      ↓ Later
                    </button>
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={attempts.length >= 30}
                      onClick={() =>
                        onChange([...attempts, ...cloneAttempts([attempt])])
                      }
                    >
                      Duplicate
                    </button>
                    <button
                      className="ghost-button danger"
                      type="button"
                      disabled={
                        locked ||
                        attempts
                          .slice(index + 1)
                          .some((a) => activeReport(reports, a.id))
                      }
                      onClick={() =>
                        onChange(attempts.filter((a) => a.id !== attempt.id))
                      }
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
      {!attempts.length && (
        <p className="helper attempt-empty">
          No attempts planned. Add setup and attack attempts, or paste a
          rotation.
        </p>
      )}
    </div>
  );
}

export function ReportEditor({
  report,
  members,
  catalog,
  maxHp,
  teams = [],
  setupDefault = null,
  cheerPairs = new Set<string>(),
  simulations = [],
  busy,
  onChange,
  onSave,
  onClose,
}: {
  report: BattleReport;
  /** Setup before this run according to the battle's reports (null = unknown). */
  setupDefault?: boolean | null;
  /** Pairs that can cheer (Pair Catalog Cheer section + saved cheer teams). */
  cheerPairs?: Set<string>;
  /** Saved simulator battles for this leader, offered as the rotation used. */
  simulations?: SavedSimulation[];
  /** Saved teams for the report's leader, offered so the team is picked instead of typed pair by pair. */
  teams?: TeamTemplate[];
  members: ImportedMember[];
  catalog: PairCatalog;
  /** Full HP per unit for the report's circuit, so HP can be typed as "99%". */
  maxHp?: Record<HpPosition, number | null>;
  busy: boolean;
  onChange: (report: BattleReport) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const player = members.find((m) => m.id === report.memberId);
  const owns = (t: TeamTemplate) => Boolean(player && fieldTeam(t, player).status === "full");
  const teamOptions = [...teams].sort(
    (a, b) =>
      Number(owns(b)) - Number(owns(a)) ||
      // Teams saved for this kind of run (attack vs setup/cheer) first.
      Number((b.purpose === "attack") === (report.purpose === "attack")) - Number((a.purpose === "attack") === (report.purpose === "attack")) ||
      a.name.localeCompare(b.name),
  );
  const matching = teamOptions.filter((t) => reportMatchesTeam(t, report.team));
  const current = matching.find((t) => (t.purpose === "attack") === (report.purpose === "attack")) ?? matching[0];
  return (
    <section className="report-editor" aria-label="Battle report editor">
      <h3>
        {report.revision ? "Correct battle report" : "Record battle attempt"}
      </h3>
      <p className="helper">
        Actual usage replaces the planned commitment. In-progress attempts
        already spend tickets. Skipped and void reports spend zero. Corrections
        are audited.
      </p>
      <div className="attempt-fields">
        <label className="field">
          <span>Actual player</span>
          <select
            aria-label="Report player"
            value={report.memberId}
            disabled={busy}
            onChange={(e) => onChange({ ...report, memberId: e.target.value })}
          >
            <option value="">Select player</option>
            {report.memberId &&
              !members.some((m) => m.id === report.memberId) && (
                <option value={report.memberId}>
                  {report.memberId} (inactive roster)
                </option>
              )}
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Status</span>
          <select
            aria-label="Report status"
            value={report.status}
            disabled={busy}
            onChange={(e) => {
              const status = e.target.value as BattleReport["status"];
              onChange({
                ...report,
                status,
                tickets: ["skipped", "void"].includes(status)
                  ? 0
                  : report.tickets || 1,
                cleared: status === "completed" && report.cleared,
              });
            }}
          >
            {["in_progress", "completed", "skipped", "void"].map((status) => (
              <option key={status} value={status}>
                {status.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Actual tickets</span>
          <select
            aria-label="Report tickets"
            value={report.tickets}
            disabled={busy || ["skipped", "void"].includes(report.status)}
            onChange={(e) =>
              onChange({ ...report, tickets: Number(e.target.value) })
            }
          >
            {[0, 1, 2, 3].map((n) => (
              <option
                key={n}
                value={n}
                disabled={
                  n === 0 && !["skipped", "void"].includes(report.status)
                }
              >
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Actual event day</span>
          <select
            aria-label="Report event day"
            value={report.day}
            disabled={busy}
            onChange={(e) =>
              onChange({ ...report, day: Number(e.target.value) })
            }
          >
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                Day {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span>Purpose</span>
        <select
          aria-label="Report purpose"
          value={report.purpose}
          disabled={busy}
          onChange={(e) =>
            onChange({
              ...report,
              purpose: e.target.value as BattleReport["purpose"],
            })
          }
        >
          <option value="setup">Setup</option>
          <option value="attack">Attack</option>
        </select>
      </label>
      <div className="report-team">
        <label className="field">
          <span>Actual team</span>
          <select
            aria-label="Report saved team"
            value={current?.id ?? ""}
            disabled={busy}
            onChange={(e) => {
              const team = teamOptions.find((t) => t.id === e.target.value);
              if (!team) return;
              // The player's own pairs (alternates included) when they own the team, else its main pairs.
              const pairIds = player && owns(team) ? fieldTeam(team, player).pairIds : team.slots.map((s) => s.pairId);
              onChange({ ...report, team: pairIds });
            }}
          >
            <option value="">
              {report.team.length ? "Not a saved team (pairs below)" : `Choose a saved team (${teamOptions.length})`}
            </option>
            {teamOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.purpose !== "attack" ? ` · ${t.purpose}` : ""}
                {player && !owns(t) ? " · not in roster" : ""}
              </option>
            ))}
          </select>
        </label>
        {report.team.length > 0 && <TeamPreview team={report.team} catalog={catalog} />}
      </div>
      <details className="report-pairs" open={report.team.length > 0 && !current ? true : undefined}>
        <summary>Set pairs individually</summary>
      <div className="team-slots">
        {[0, 1, 2].map((slot) => (
          <label className="field" key={slot}>
            <span>Actual team slot {slot + 1}</span>
            <select
              aria-label={`Report team slot ${slot + 1}`}
              value={report.team[slot] ?? ""}
              disabled={busy}
              onChange={(e) => {
                const team = [...report.team];
                team[slot] = e.target.value;
                onChange({ ...report, team: team.filter(Boolean) });
              }}
            >
              <option value="">No pair</option>
              {[...catalog.byId.values()]
                .filter(
                  (p) =>
                    !report.team.includes(p.pairId) ||
                    report.team[slot] === p.pairId,
                )
                .map((p) => (
                  <option key={p.pairId} value={p.pairId}>
                    {p.label}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </div>
      </details>
      <label>
        <input
          type="checkbox"
          disabled={busy || report.status !== "completed"}
          checked={report.cleared}
          onChange={(e) =>
            onChange({
              ...report,
              cleared: e.target.checked,
              hp: e.target.checked
                ? { center: 0, left: 0, right: 0 }
                : report.hp,
            })
          }
        />{" "}
        Leader cleared in this circuit
      </label>
      <div className="team-slots">
        {(["center", "left", "right"] as const).map((position) => (
          <HpField
            key={`${report.id}-${position}`}
            position={position}
            value={report.hp[position]}
            max={maxHp?.[position] ?? null}
            disabled={busy || report.cleared}
            onChange={(value) =>
              onChange({ ...report, hp: { ...report.hp, [position]: value } })
            }
          />
        ))}
      </div>
      <RunContextFields
        report={report}
        members={members}
        catalog={catalog}
        setupDefault={setupDefault}
        cheerPairs={cheerPairs}
        simulations={simulations}
        busy={busy}
        onChange={onChange}
      />
      <label className="field">
        <span>Result / correction notes</span>
        <textarea
          aria-label="Report notes"
          value={report.notes}
          disabled={busy}
          onChange={(e) => onChange({ ...report, notes: e.target.value })}
        />
      </label>
      <div className="button-row">
        <button
          className="primary-button"
          type="button"
          disabled={busy || !report.memberId}
          onClick={onSave}
        >
          Save report
        </button>
        <button
          className="ghost-button"
          type="button"
          disabled={busy}
          onClick={onClose}
        >
          Close report
        </button>
      </div>
    </section>
  );
}

/**
 * Setup before / cheer / rotation: recorded with the run to compare the engine's calculated damage
 * with the recorded damage later. All optional.
 */
function RunContextFields({
  report,
  members,
  catalog,
  setupDefault,
  cheerPairs,
  simulations,
  busy,
  onChange,
}: {
  report: BattleReport;
  members: ImportedMember[];
  catalog: PairCatalog;
  setupDefault: boolean | null;
  cheerPairs: Set<string>;
  simulations: SavedSimulation[];
  busy: boolean;
  onChange: (report: BattleReport) => void;
}) {
  const setup = report.setupBefore === true ? "yes" : report.setupBefore === false ? "no" : "";
  const cheerer = members.find((m) => m.id === report.cheerMemberId);
  const owned = cheerer?.pairs ?? [];
  const label = (id: string) => catalog.byId.get(id)?.label ?? id;
  const cheerOptions = owned.filter((p) => cheerPairs.has(p.pairId));
  const otherOptions = owned.filter((p) => !cheerPairs.has(p.pairId));
  const knownPair = !report.cheerPairId || owned.some((p) => p.pairId === report.cheerPairId);
  // Older versions of a rotation are only listed where a report names one.
  const offered = useMemo(() => { const latest = new Set(latestVersions(simulations)); return simulations.filter((s) => latest.has(s) || s.id === report.rotationSimulationId); }, [simulations, report.rotationSimulationId]);
  const knownSim = !report.rotationSimulationId || simulations.some((s) => s.id === report.rotationSimulationId);
  const disabled = busy || ["skipped", "void"].includes(report.status);
  return (
    <fieldset className="run-context" disabled={disabled}>
      <legend>Run context (for calculated vs recorded damage)</legend>
      <div className="attempt-fields run-context-fields">
        <label className="field">
          <span>Setup before this run</span>
          <select
            aria-label="Setup before this run"
            value={setup}
            onChange={(e) => onChange({ ...report, setupBefore: e.target.value === "" ? null : e.target.value === "yes" })}
          >
            <option value="">Not recorded</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
          {setupDefault !== null && (
            <small className="helper">
              This battle's reports: {setupDefault ? "a setup ran before" : "no setup before"}.
              {report.setupBefore !== setupDefault && (
                <>
                  {" "}
                  <button className="inline-link" type="button" onClick={() => onChange({ ...report, setupBefore: setupDefault })}>
                    Use {setupDefault ? "yes" : "no"}
                  </button>
                </>
              )}
            </small>
          )}
        </label>
        <label className="field">
          <span>Cheered by</span>
          <select
            aria-label="Cheered by"
            value={report.cheerMemberId ?? ""}
            onChange={(e) => {
              const id = e.target.value || null;
              const pairs = members.find((m) => m.id === id)?.pairs.filter((p) => cheerPairs.has(p.pairId)) ?? [];
              // The player's only cheer pair is taken as the cheer pair.
              onChange({ ...report, cheerMemberId: id, cheerPairId: id && pairs.length === 1 ? pairs[0].pairId : null });
            }}
          >
            <option value="">No cheer / unknown</option>
            {report.cheerMemberId && !cheerer && <option value={report.cheerMemberId}>{report.cheerMemberId} (inactive roster)</option>}
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Cheer pair</span>
          <select
            aria-label="Cheer pair"
            value={report.cheerPairId ?? ""}
            disabled={!report.cheerMemberId}
            onChange={(e) => onChange({ ...report, cheerPairId: e.target.value || null })}
          >
            <option value="">Unknown</option>
            {!knownPair && report.cheerPairId && <option value={report.cheerPairId}>{label(report.cheerPairId)}</option>}
            {cheerOptions.length > 0 && (
              <optgroup label="Cheer pairs">
                {cheerOptions.map((p) => (
                  <option key={p.pairId} value={p.pairId}>
                    {label(p.pairId)}
                  </option>
                ))}
              </optgroup>
            )}
            {otherOptions.length > 0 && (
              <optgroup label="Rest of their roster">
                {otherOptions.map((p) => (
                  <option key={p.pairId} value={p.pairId}>
                    {label(p.pairId)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label className="field">
          <span>Rotation (saved simulation)</span>
          <select
            aria-label="Rotation simulation"
            value={report.rotationSimulationId ?? ""}
            onChange={(e) => onChange({ ...report, rotationSimulationId: e.target.value || null })}
          >
            <option value="">{simulations.length ? "None" : "None saved"}</option>
            {!knownSim && report.rotationSimulationId && <option value={report.rotationSimulationId}>Saved simulation</option>}
            {offered.map((s) => (
              <option key={s.id} value={s.id}>
                {nameWithGuest({ name: s.name || "Simulation", guestName: s.guestName })}{s.challengeId && ` · C${s.circuit}`} · {s.tickets}t · {new Date(s.createdAt).toLocaleDateString()}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span>Rotation notes (optional)</span>
        <input
          aria-label="Rotation notes"
          type="text"
          maxLength={500}
          value={report.rotationText ?? ""}
          placeholder="Moves in order, e.g. sync, then S-move ×2"
          onChange={(e) => onChange({ ...report, rotationText: e.target.value || null })}
        />
      </label>
      <label className="inline-check">
        <input type="checkbox" checked={report.uncertain ?? false} onChange={(e) => onChange({ ...report, uncertain: e.target.checked })} />
        <span>Uncertain: the team or damage may be reported wrong. Its tickets and HP still count, but not its team damage.</span>
      </label>
    </fieldset>
  );
}

function autoDayLabel(schedule: Schedule | undefined, attemptId: string) {
  const s = schedule?.days.get(attemptId);
  if (!s || s.source !== "auto") return "Auto";
  return s.day === null ? s.reason ? `Auto · ${describeUnfit(s)}` : "Auto · no tickets left" : `Auto · day ${s.day}`;
}

type HpPosition = "center" | "left" | "right";

function HpField({
  position,
  value,
  max,
  disabled,
  onChange,
}: {
  position: HpPosition;
  value: number | null;
  max: number | null;
  disabled: boolean;
  onChange: (value: number | null) => void;
}) {
  // Keep what was typed ("99%") while the saved value is the HP it stands for.
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? "" : String(value));
  const parsed = parseHpInput(shown, max);
  const percentOfMax = max && value !== null ? (100 * value) / max : null;
  return (
    <label className="field">
      <span>{position} HP remaining</span>
      <input
        aria-label={`${position} HP remaining`}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={shown}
        placeholder={max ? "HP or %, e.g. 99%" : "Unknown"}
        aria-invalid={parsed === undefined}
        onChange={(e) => {
          setText(e.target.value);
          const next = parseHpInput(e.target.value, max);
          if (next !== undefined) onChange(next);
        }}
        onBlur={() => {
          if (parsed !== undefined) setText(null);
        }}
      />
      <small className="helper">
        {parsed === undefined
          ? max
            ? "Enter HP, or a % like 99%."
            : "Enter HP (no circuit HP known for %)."
          : percentOfMax !== null
            ? `${value!.toLocaleString()} HP · ${percentOfMax.toFixed(1).replace(/\.0$/, "")}% of ${max!.toLocaleString()}`
            : ""}
      </small>
    </label>
  );
}
