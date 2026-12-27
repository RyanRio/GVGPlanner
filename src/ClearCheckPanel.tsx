// Clear check on the plan board: is each planned rotation expected to clear its battle? (src/lib/clear-check.ts)
import { DevNote } from "./DevNote";
import { clearLabel, clearStatusLabels, type ClearCheck, type ClearStatus } from "./lib/clear-check";
import { formatDamage, formatFloor, positions } from "./lib/damage-log";
import { damageValueText, damageValueTitle } from "./lib/team-planning";

const icons: Partial<Record<ClearStatus, string>> = { likely: "✓", tight: "≈", short: "✕", unknown: "?" };

export function ClearBadge({ check }: { check: ClearCheck }) {
  const label = clearLabel(check);
  if (!label) return null;
  return (
    <span className={`clear-badge ${check.status}`} title={check.reasons.join("\n") || undefined}>
      <span aria-hidden="true">{icons[check.status]}</span> {label}
    </span>
  );
}

/** Counts over every planned battle, and a jump list of the likely shortfalls. */
export function ClearSummary({ checks, leaderName, onSelect }: {
  checks: ClearCheck[]; leaderName: (slot: number) => string; onSelect: (slot: number, circuit: number) => void;
}) {
  const of = (status: ClearStatus) => checks.filter((c) => c.status === status);
  const open = (["short", "tight", "unknown", "likely"] as const).filter((s) => of(s).length);
  if (!open.length) return null;
  const short = of("short");
  return (
    <div className="clear-summary">
      <p>
        <strong>Clear check</strong>
        {open.map((s) => <span key={s} className={`clear-badge ${s}`}><span aria-hidden="true">{icons[s]}</span> {clearStatusLabels[s]}: {of(s).length}</span>)}
      </p>
      {short.length > 0 && (
        <details>
          <summary>Show the {short.length} likely {short.length === 1 ? "shortfall" : "shortfalls"}</summary>
          <div className="button-row">
            {short.map((c) => (
              <button key={`${c.leaderSlot}:${c.circuit}`} className="ghost-button" type="button" onClick={() => onSelect(c.leaderSlot, c.circuit)}>
                {leaderName(c.leaderSlot)} C{c.circuit}
              </button>
            ))}
          </div>
        </details>
      )}
      <DevNote>Expected damage of the runs still to come against the HP each enemy has left. Recorded damage first, then the team's manual estimate; averages, so a run can do more or less.</DevNote>
    </div>
  );
}

/** The numbers behind the selected battle's answer. */
export function ClearCheckPanel({ check, memberName }: { check: ClearCheck; memberName: (id: string) => string }) {
  if (check.status === "cleared" || check.status === "none") return null;
  return (
    <section className="clear-panel" aria-label="Clear check">
      <p className="clear-panel-head"><strong>Clear check</strong> <ClearBadge check={check} /></p>
      <table className="data-table compact">
        <thead><tr><th>Enemy</th><th className="num">HP left</th><th className="num">Expected</th><th className="num">Short by</th></tr></thead>
        <tbody>
          {positions.map((p) => {
            const u = check.units[p];
            return (
              <tr key={p}>
                <th>{p === "center" ? "Center" : p === "left" ? "Left" : "Right"}</th>
                <td className="num" title={u.stale ? "Last known value; a later run didn't record HP" : undefined}>{u.hp === null ? "?" : `${u.stale ? "≤" : ""}${formatDamage(u.hp)}`}</td>
                <td className="num">{formatFloor(u.expected, u.atLeast)}</td>
                <td className="num">{u.hp === null ? "?" : u.gap > 0 ? `${u.stale || u.atLeast ? "≤" : ""}${formatDamage(u.gap)}` : "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {check.reasons.length > 0 && <ul>{check.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {check.runs.length > 0 && (
        <details>
          <summary>Damage per run ({check.runs.length} still to come)</summary>
          <ol>
            {check.runs.map((r, i) => (
              <li key={r.id || i}>
                {memberName(r.memberId)} · {r.purpose} {r.tickets}t{r.teamName ? ` · ${r.teamName}` : ""}:{" "}
                {r.damage ? <>{damageValueText(r.damage, formatDamage)} <small>{damageValueTitle(r.damage)}</small></> : r.note}
                {r.calculated && <small>Simulated: {formatDamage(r.calculated.center)} center · {formatDamage(r.calculated.side)} sides (not counted)</small>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
