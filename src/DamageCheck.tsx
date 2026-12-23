// Builds & Damage › Damage check: BattlePlanner's engine on a saved team, a member's roster and saved builds, and one
// enemy unit of a circuit. How the numbers were worked out shows in developer mode only. Read-only. Loaded lazily (engine + data are fetched on first open).
import { useEffect, useState } from "react";
import { runDamageCheck, type DamageCheckResult } from "./lib/battle-engine";
import { teamDamage, type EarlierDamage } from "./lib/team-planning";
import type { CellSummary } from "./lib/damage-log";
import type { CalculatedEstimate } from "./lib/simulations-data";
import { ProtectionList, TeamSetupControls, useTeamSetup, type TeamSetupProps } from "./TeamSetup";
import { RecordedVsCalculated } from "./RecordedVsCalculated";
import { DamageFigure } from "./DamageFigure";
import { useDeveloperMode } from "./lib/settings";
// Trace steps carry multipliers (e.g. ×10.5) as well as integers: keep their decimals.
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 3 });
const whole = (n: number) => Math.round(n).toLocaleString();

export default function DamageCheck(props: TeamSetupProps & { cells: CellSummary[]; earlier?: EarlierDamage[]; calculated: CalculatedEstimate[] }) {
  const developer = useDeveloperMode();
  const setup = useTeamSetup(props);
  const { team, slots, battle, unit, tickets, ticketTable, enemySetup, circuit, unitPosition, gear } = setup;
  const [result, setResult] = useState<DamageCheckResult | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!slots || !unit || !battle) { setResult(null); return; }
    let stale = false;
    setRunning(true);
    runDamageCheck({ slots, unit, battle, tickets, ticketTable, setup: enemySetup, gear })
      .then((r) => { if (!stale) { setResult(r); setError(""); } })
      .catch((e) => { if (!stale) { setResult(null); setError(e instanceof Error ? e.message : String(e)); } })
      .finally(() => { if (!stale) setRunning(false); });
    return () => { stale = true; };
  }, [slots, unit, battle, tickets, ticketTable, enemySetup, gear]);

  if (!setup.attackTeams.length) return <p className="empty-state">Save a three-pair team first; the damage check runs on saved teams.</p>;
  const recorded = team ? teamDamage(team, props.cells, props.earlier)[tickets] : undefined;
  const calculated = team ? props.calculated.find((c) => c.teamId === team.id && c.leaderSlot === props.slot && c.circuit === circuit && c.tickets === tickets) : undefined;

  return (
    <div className="step-body damage-check">
      <p className="helper">
        Average damage of each move at battle start.{developer && " Open a move for details."}
      </p>
      <TeamSetupControls setup={setup} />

      {!unit && <p className="warning">C{circuit} has no {unitPosition} unit stats for this leader yet.</p>}
      {error && <p className="warning" role="alert">{error}</p>}
      {running && !result && <p className="helper">Loading the damage engine…</p>}
      {result && (
        <>
          {result.gridProblems.length > 0 && <p className="warning">Grid: {result.gridProblems.join(" ")}</p>}
          <ProtectionList protections={result.protections} />
          <div className="catalog-table-wrap">
            <table className="data-table damage-table" aria-busy={running}>
              <thead><tr><th>Pair</th><th>Move</th><th className="num">Damage per target (avg)</th><th className="num">Targets</th>{developer && <th>Result</th>}</tr></thead>
              <tbody>
                {result.rows.map((r, i) => (
                  <tr key={i} className={r.isSync ? "sync-row" : ""}>
                    <td>{r.pair}</td>
                    <td>
                      {!developer ? <>{r.action}{r.hits > 1 ? ` (${r.hits} hits)` : ""}</> : <details>
                        <summary>{r.action}{r.hits > 1 ? ` (${r.hits} hits)` : ""}</summary>
                        <div className="damage-details">
                          <strong>Engine assumptions</strong>
                          <ul>{r.assumptions.map((a, j) => <li key={j}>{a}</li>)}</ul>
                          {r.warnings.length > 0 && <><strong>Warnings</strong><ul>{r.warnings.map((w, j) => <li key={j}>{w}</li>)}</ul></>}
                          <strong>Trace</strong>
                          <ol className="trace">{r.trace.map((t, j) => <li key={j}><span>{t.label}</span> <code>{t.operation}</code> {fmt(t.input)} → {fmt(t.output)}</li>)}</ol>
                        </div>
                      </details>}
                    </td>
                    <td className="num"><DamageFigure stats={r.stats} format={whole} /></td>
                    <td className="num">{r.targetsHit}</td>
                    {developer && <td><span className={`exact-badge ${r.exact ? "exact" : r.engineExact ? "partial" : "inexact"}`}
                      title={r.exact ? "Every mechanic involved is modelled." : r.engineExact ? "The team's mechanics are modelled; the enemy's effects are not." : "Some of the team's mechanics are not modelled; see the assumptions."}>
                      {r.exact ? "exact" : r.engineExact ? "enemy effects not modelled" : "not exact"}</span></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!developer && result.rows.some((r) => !r.exact) && <p className="helper">Some effects aren't counted, so real damage may differ.</p>}
          <div className="damage-compare">
            <RecordedVsCalculated tickets={tickets} recorded={recorded} calculated={calculated}
              note={!developer ? undefined : "A run's damage is the sum of its moves. Plan the rotation in the Simulator tab; its total can be saved as the calculated estimate."} />
            {developer && <div>
              <strong>Assumptions</strong>
              <ul>{result.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
              <small className="muted-text">BattlePlanner data {result.data.dataVersion}{result.data.battlePlannerCommit ? ` (${result.data.battlePlannerCommit})` : ""}, game data {result.data.gameDataVersion ?? "?"}.</small>
            </div>}
          </div>
        </>
      )}
    </div>
  );
}

