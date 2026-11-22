import type { GymChallenge, ImportedMember, PairCatalog } from "./types";
import type { ChallengeStrategy, PlayerAllocation } from "./lib/battle-plan";

export function ChallengeStrategyEditor({
  strategy,
  challenge,
  members,
  catalog,
  readOnly,
  onChange,
}: {
  strategy: ChallengeStrategy;
  challenge: GymChallenge;
  members: ImportedMember[];
  catalog: PairCatalog;
  readOnly: boolean;
  onChange: (strategy: ChallengeStrategy) => void;
}) {
  function update(id: string, patch: Partial<PlayerAllocation>) {
    onChange({
      ...strategy,
      allocations: strategy.allocations.map((a) =>
        a.id === id ? { ...a, ...patch } : a,
      ),
    });
  }
  return (
    <section className="panel strategy-panel">
      <details open={strategy.allocations.length > 0 || undefined}>
        <summary>
          <strong>Player allocations & day-one pool</strong>
        </summary>
        <p className="helper">
          Set overall ticket targets and setup/finisher responsibilities here,
          then schedule exact attempts below. Targets are not recorded spending
          or additional ticket reservations. Conditional helpers remain
          optional.
        </p>
        <div className="battle-table-scroll">
          <table className="allocation-table">
            <thead>
              <tr>
                <th>Battle / type</th>
                <th>Player</th>
                <th>Role</th>
                <th>Event ticket target</th>
                <th>Conditional</th>
                <th>Key pairs / instructions</th>
                {!readOnly && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {strategy.allocations.map((a, index) => (
                <tr key={a.id}>
                  <td>
                    <select
                      aria-label={`Allocation ${index + 1} battle`}
                      value={a.leaderSlot}
                      disabled={readOnly}
                      onChange={(e) =>
                        update(a.id, { leaderSlot: Number(e.target.value) })
                      }
                    >
                      {challenge.leaders.map((l) => (
                        <option key={l.slotNumber} value={l.slotNumber}>
                          {l.leaderName} · {l.weaknessType}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={`Allocation ${index + 1} player`}
                      value={a.memberId}
                      disabled={readOnly}
                      onChange={(e) =>
                        update(a.id, { memberId: e.target.value })
                      }
                    >
                      {!members.some((m) => m.id === a.memberId) && (
                        <option value={a.memberId}>
                          {a.memberId} (inactive)
                        </option>
                      )}
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={`Allocation ${index + 1} role`}
                      value={a.role}
                      disabled={readOnly}
                      onChange={(e) =>
                        update(a.id, {
                          role: e.target.value as PlayerAllocation["role"],
                        })
                      }
                    >
                      {["attack", "setup", "finisher", "helper"].map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      aria-label={`Allocation ${index + 1} ticket target`}
                      type="number"
                      min="0"
                      max="30"
                      step="1"
                      value={a.ticketBudget ?? ""}
                      placeholder="Unspecified"
                      disabled={readOnly}
                      onChange={(e) =>
                        update(a.id, {
                          ticketBudget:
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                        })
                      }
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Allocation ${index + 1} conditional`}
                      type="checkbox"
                      checked={a.conditional}
                      disabled={readOnly}
                      onChange={(e) =>
                        update(a.id, { conditional: e.target.checked })
                      }
                    />
                  </td>
                  <td>
                    {a.pairIds.length > 0 && (
                      <small>
                        {a.pairIds
                          .map((id) => catalog.byId.get(id)?.label ?? id)
                          .join(", ")}
                      </small>
                    )}
                    <textarea
                      aria-label={`Allocation ${index + 1} notes`}
                      value={a.notes}
                      disabled={readOnly}
                      onChange={(e) => update(a.id, { notes: e.target.value })}
                    />
                  </td>
                  {!readOnly && (
                    <td>
                      <button
                        className="ghost-button"
                        type="button"
                        onClick={() =>
                          onChange({
                            ...strategy,
                            allocations: strategy.allocations.filter(
                              (p) => p.id !== a.id,
                            ),
                          })
                        }
                      >
                        Remove allocation
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!strategy.allocations.length && (
          <p className="helper">No high-level allocations saved yet.</p>
        )}
        {!readOnly && (
          <button
            className="ghost-button"
            type="button"
            disabled={!members.length || strategy.allocations.length >= 160}
            onClick={() =>
              onChange({
                ...strategy,
                allocations: [
                  ...strategy.allocations,
                  {
                    id: crypto.randomUUID(),
                    leaderSlot: challenge.leaders[0].slotNumber,
                    memberId: members[0].id,
                    role: "attack",
                    ticketBudget: null,
                    conditional: false,
                    pairIds: [],
                    notes: "",
                  },
                ],
              })
            }
          >
            Add player allocation
          </button>
        )}
        <h3>Day-one circuit pool</h3>
        <div className="badge-row">
          {members.map((m) => (
            <label key={m.id}>
              <input
                type="checkbox"
                disabled={readOnly}
                checked={strategy.dayOneMemberIds.includes(m.id)}
                onChange={(e) =>
                  onChange({
                    ...strategy,
                    dayOneMemberIds: e.target.checked
                      ? [...strategy.dayOneMemberIds, m.id]
                      : strategy.dayOneMemberIds.filter((id) => id !== m.id),
                  })
                }
              />{" "}
              {m.displayName}
            </label>
          ))}
        </div>
        <label className="field">
          <span>Strategy / availability notes</span>
          <textarea
            aria-label="Strategy notes"
            value={strategy.notes}
            disabled={readOnly}
            onChange={(e) => onChange({ ...strategy, notes: e.target.value })}
          />
        </label>
        <p className="helper">
          Save plan to persist allocations and the day-one pool.
        </p>
      </details>
    </section>
  );
}
