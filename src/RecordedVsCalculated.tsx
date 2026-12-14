// Recorded damage (Damage Log: the source of truth) next to the engine's calculated estimate. Never merged.
import { formatDamage, formatFloor } from "./lib/damage-log";
import { damageValueTitle, type DamageValue } from "./lib/team-planning";
import type { CalculatedEstimate } from "./lib/simulations-data";

export function RecordedVsCalculated({ tickets, recorded, calculated, note }: {
  tickets: number; recorded: DamageValue | undefined; calculated: CalculatedEstimate | undefined; note?: string;
}) {
  const diff = (r: number, c: number) => (c > 0 ? `${r >= c ? "+" : "−"}${Math.abs(Math.round(((r - c) / c) * 100))}%` : "");
  return (
    <div className="recorded-vs-calculated">
      <strong>{tickets}-ticket run: recorded vs calculated</strong>
      <table className="data-table compact">
        <thead><tr><th></th><th className="num">Center</th><th className="num">Per side</th><th>Source</th></tr></thead>
        <tbody>
          <tr><th>{recorded && recorded.source !== "measured" ? "Manual estimate" : "Recorded"}</th>
            <td className="num">{recorded ? formatFloor(recorded.center, recorded.atLeast?.center) : "—"}</td><td className="num">{recorded ? formatFloor(recorded.side, recorded.atLeast?.side) : "—"}</td>
            <td title={damageValueTitle(recorded)}>{recorded ? `${recorded.source}${recorded.samples ? `, ${recorded.samples} run${recorded.samples > 1 ? "s" : ""}` : ""}${recorded.from ? `, from ${recorded.from}` : ""}` : "no runs yet"}</td></tr>
          <tr><th>Calculated</th>
            <td className="num">{calculated ? formatDamage(calculated.center) : "—"}</td><td className="num">{calculated ? formatDamage(calculated.side) : "—"}</td>
            <td>{calculated ? `simulated rotation (average roll), ${new Date(calculated.updatedAt).toLocaleDateString()}` : "no saved simulation"}</td></tr>
          {recorded?.source === "measured" && calculated && (
            <tr><th>Recorded vs calculated</th><td className="num">{diff(recorded.center, calculated.center)}</td><td className="num">{diff(recorded.side, calculated.side)}</td><td></td></tr>
          )}
        </tbody>
      </table>
      {note && <small className="muted-text">{note}</small>}
    </div>
  );
}
