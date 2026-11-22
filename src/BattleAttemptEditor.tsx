import type { BattleAttempt, BattleReport } from "./lib/battle-plan";
import {
  activeReport,
  cloneAttempts,
  ownershipWarnings,
} from "./lib/battle-plan";
import type { ImportedMember, PairCatalog } from "./types";
import { TeamPreview } from "./TeamPreview";

export function AttemptEditor({
  attempts,
  members,
  catalog,
  reports = [],
  readOnly,
  onChange,
  onReport,
}: {
  attempts: BattleAttempt[];
  members: ImportedMember[];
  catalog: PairCatalog;
  reports?: BattleReport[];
  readOnly: boolean;
  onChange: (attempts: BattleAttempt[]) => void;
  onReport?: (attempt: BattleAttempt) => void;
}) {
  function update(index: number, patch: Partial<BattleAttempt>) {
    onChange(attempts.map((a, i) => (i === index ? { ...a, ...patch } : a)));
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
  return (
    <div className="attempt-list">
      {attempts.map((attempt, index) => {
        const report = activeReport(reports, attempt.id);
        const locked = readOnly || Boolean(report);
        const owner = members.find((m) => m.id === attempt.memberId);
        const warnings = ownershipWarnings(attempt, members);
        const pairOptions = [...catalog.byId.values()].sort(
          (a, b) =>
            Number(owner?.pairs.some((p) => p.pairId === b.pairId)) -
              Number(owner?.pairs.some((p) => p.pairId === a.pairId)) ||
            a.label.localeCompare(b.label),
        );
        return (
          <article
            className={`attempt-card ${report ? "reported" : ""}`}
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
            <TeamPreview team={attempt.team} catalog={catalog} />
            <div className="attempt-heading">
              <strong>
                {index + 1}. {attempt.purpose === "setup" ? "Setup" : "Attack"}
              </strong>
              <span>
                {report ? report.status.replaceAll("_", " ") : "Planned"}
              </span>
            </div>
            <div className="attempt-fields">
              <label className="field">
                <span>Player</span>
                <select
                  aria-label={`Player for attempt ${index + 1}`}
                  disabled={locked}
                  value={attempt.memberId}
                  onChange={(e) => update(index, { memberId: e.target.value })}
                >
                  <option value="">Unassigned</option>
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
              </label>
              <label className="field">
                <span>Purpose</span>
                <select
                  aria-label={`Purpose for attempt ${index + 1}`}
                  disabled={locked}
                  value={attempt.purpose}
                  onChange={(e) =>
                    update(index, {
                      purpose: e.target.value as BattleAttempt["purpose"],
                    })
                  }
                >
                  <option value="setup">Setup</option>
                  <option value="attack">Attack</option>
                </select>
              </label>
              <label className="field">
                <span>Tickets</span>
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
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Event day</span>
                <select
                  aria-label={`Day for attempt ${index + 1}`}
                  disabled={locked}
                  value={attempt.day ?? ""}
                  onChange={(e) =>
                    update(index, {
                      day: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                >
                  <option value="">Unscheduled</option>
                  {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <option key={n} value={n}>
                      Day {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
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
            <div className="button-row">
              {!readOnly && (
                <>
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
                    className="ghost-button"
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
                  {onReport && (
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={!attempt.memberId}
                      onClick={() => onReport(attempt)}
                    >
                      {report ? "View / correct report" : "Report attempt"}
                    </button>
                  )}
                </>
              )}
            </div>
          </article>
        );
      })}
      {!attempts.length && (
        <p className="helper">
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
  busy,
  onChange,
  onSave,
  onClose,
}: {
  report: BattleReport;
  members: ImportedMember[];
  catalog: PairCatalog;
  busy: boolean;
  onChange: (report: BattleReport) => void;
  onSave: () => void;
  onClose: () => void;
}) {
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
          <label className="field" key={position}>
            <span>{position} HP remaining</span>
            <input
              aria-label={`${position} HP remaining`}
              type="number"
              min="0"
              step="1"
              disabled={busy || report.cleared}
              value={report.hp[position] ?? ""}
              placeholder="Unknown"
              onChange={(e) =>
                onChange({
                  ...report,
                  hp: {
                    ...report.hp,
                    [position]:
                      e.target.value === "" ? null : Number(e.target.value),
                  },
                })
              }
            />
          </label>
        ))}
      </div>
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
