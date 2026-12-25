// What players reported in Discord as taking too long, for one rotation or for all of them.
import { reportText, type RotationTimeReport } from "./lib/rotation-reports-data";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function RotationReports({ reports, onOpen, onDelete }: {
  reports: readonly RotationTimeReport[];
  /** In the list of all: names the rotation, and opens it if it is there. */ onOpen?: (report: RotationTimeReport) => (() => void) | null;
  /** Admins. */ onDelete: ((report: RotationTimeReport) => void) | null;
}) {
  if (!reports.length) return null;
  return (
    <details className="rotation-reports">
      <summary>Reported as taking too long ({reports.length})</summary>
      <ul>
        {reports.map((r) => {
          const open = onOpen?.(r);
          return (
            <li key={r.id}>
              <div>
                {onOpen && (open ? <button type="button" className="inline-link" onClick={open}>{r.rotationName}</button> : <span>{r.rotationName}</span>)}
                <strong>{reportText(r)}</strong>{r.note && <span>{r.note}</span>}<small>{r.reportedBy}, {day(r.createdAt)}</small>
              </div>
              {onDelete && <button type="button" className="ghost-button danger" aria-label={`Delete the report by ${r.reportedBy}: ${reportText(r)}`} onClick={() => onDelete(r)}>Delete</button>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
