// Builds & Damage › Damage check: BattlePlanner's engine on a saved team, a member's roster and saved builds, and one
// enemy unit of a circuit: everything prepared, as on the bot's /compare card (docs/IDEAL-DAMAGE.md), or the first action of the
// battle. How the numbers were worked out shows in developer mode only. Read-only. Loaded lazily (engine + data are fetched on first open).
import { useEffect, useMemo, useState } from "react";
import { DAMAGE_CAP, DEFAULT_SETUP, type IdealAttack, type IdealResult } from "../shared/ideal-damage.mjs";
import { runDamageCheck, runIdealCheck, type DamageCheckResult, type IdealCheckResult } from "./lib/battle-engine";
import { needsAffectedTarget } from "./lib/battle-engine-bridge";
import { teamDamage, type EarlierDamage } from "./lib/team-planning";
import type { CellSummary } from "./lib/damage-log";
import type { CalculatedEstimate } from "./lib/simulations-data";
import { PinnedPlayers, PlayerRanking, useRankedPlayers } from "./PlayerRanking";
import { PlayerSetup, ProtectionList, TeamSetupControls, useTeamSetup, type TeamSetupProps } from "./TeamSetup";
import { RecordedVsCalculated } from "./RecordedVsCalculated";
import { DamageFigure } from "./DamageFigure";
import { useDeveloperMode } from "./lib/settings";
import { PairPortrait } from "./TeamPreview";
import type { PairCatalog } from "./types";
// Trace steps carry multipliers (e.g. ×10.5) as well as integers: keep their decimals.
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 3 });
const whole = (n: number) => Math.round(n).toLocaleString();

export default function DamageCheck(props: TeamSetupProps & { cells: CellSummary[]; earlier?: EarlierDamage[]; calculated: CalculatedEstimate[] }) {
  const developer = useDeveloperMode();
  const setup = useTeamSetup(props);
  const { team, slots, battle, unit, tickets, ticketTable, enemySetup, circuit, unitPosition, gear } = setup;
  const [prepared, setPrepared] = useState(true);
  const [syncBuffs, setSyncBuffs] = useState(DEFAULT_SETUP.syncBuffs);
  const [result, setResult] = useState<DamageCheckResult | null>(null);
  const [ideal, setIdeal] = useState<IdealCheckResult | null>(null);
  const [pins, setPins] = useState<string[]>([]);
  const own = useMemo(() => (slots && gear ? { slots, gear } : null), [slots, gear]);
  const players = useRankedPlayers({ team, members: props.members, access: props.access, catalog: props.catalog, leaderType: setup.weaknessType || null, chosen: { id: setup.memberSlug, input: own } });
  const prepareFor = useMemo(() => (unit && battle ? { unit, battle, syncBuffs } : null), [unit, battle, syncBuffs]);
  // In the order they were pinned: the first is what the others are compared with.
  const pinned = useMemo(() => pins.flatMap((id) => players.find((p) => p.member.id === id) ?? []), [pins, players]);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!slots || !unit || !battle) { setResult(null); setIdeal(null); return; }
    let stale = false;
    setRunning(true);
    const run = prepared
      ? runIdealCheck({ slots, unit, battle, gear, syncBuffs }).then((r) => () => { setIdeal(r); setResult(null); })
      : runDamageCheck({ slots, unit, battle, tickets, ticketTable, setup: enemySetup, gear }).then((r) => () => { setResult(r); setIdeal(null); });
    run.then((show) => { if (!stale) { show(); setError(""); } })
      .catch((e) => { if (!stale) { setResult(null); setIdeal(null); setError(e instanceof Error ? e.message : String(e)); } })
      .finally(() => { if (!stale) setRunning(false); });
    return () => { stale = true; };
  }, [slots, unit, battle, tickets, ticketTable, enemySetup, gear, prepared, syncBuffs]);

  if (!setup.attackTeams.length) return <p className="empty-state">Save a three-pair team first; the damage check runs on saved teams.</p>;
  const recorded = team ? teamDamage(team, props.cells, props.earlier)[tickets] : undefined;
  const calculated = team ? props.calculated.find((c) => c.teamId === team.id && c.leaderSlot === props.slot && c.circuit === circuit && c.tickets === tickets) : undefined;

  const status = (
    <>
      {error && <p className="warning" role="alert">{error}</p>}
      {running && !result && !ideal && <p className="helper">Loading the damage engine…</p>}
    </>
  );
  return (
    <div className="step-body damage-check">
      <p className="helper">
        {prepared ? "Damage of each attack once the team has everything set up." : "Average damage of each move at battle start."}{developer && " Open a move for details."}
      </p>
      <TeamSetupControls setup={setup} prepared={prepared} extra={
        <>
          <label className="field"><span>Conditions</span>
            <select value={prepared ? "prepared" : "start"} onChange={(e) => setPrepared(e.target.value === "prepared")}>
              <option value="prepared">Prepared</option><option value="start">Battle start</option>
            </select></label>
          {prepared && (
            <label className="field"><span>Sync buffs</span>
              <select value={syncBuffs} onChange={(e) => setSyncBuffs(Number(e.target.value))}>
                {Array.from({ length: 21 }, (_, n) => <option key={n} value={n}>{n}</option>)}
              </select></label>
          )}
        </>
      } />

      {!unit && <p className="warning">C{circuit} has no {unitPosition} unit stats for this leader yet.</p>}
      {!prepared && status}
      {prepared && prepareFor && (
        <div className="ideal-layout">
          <PlayerRanking players={players} members={props.members} battle={prepareFor} chosen={setup.memberSlug} onChoose={setup.setMemberSlug} pins={pins} onPins={setPins}
            catalog={props.catalog} mySlug={props.access.mySlug} />
          <div className="ideal-main">
            <PinnedPlayers players={pinned} battle={prepareFor} catalog={props.catalog} onClear={() => setPins([])} />
            <h3 className="ideal-player">{setup.member?.displayName}</h3>
            <PlayerSetup setup={setup} />
            {status}
            {ideal && (
              <>
                {ideal.gridProblems.length > 0 && <div className="warning">{ideal.gridProblems.map((g) => <div key={g}>{g}</div>)}</div>}
                <ProtectionList protections={ideal.protections} />
                <IdealDamage result={ideal} catalog={props.catalog} busy={running} affected={needsAffectedTarget(battle?.rule)} />
                <div className="damage-compare">
                  <RecordedVsCalculated tickets={tickets} recorded={recorded} calculated={calculated} />
                  {developer && <EngineNotes result={ideal} />}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {result && (
        <>
          {result.gridProblems.length > 0 && <div className="warning">{result.gridProblems.map((g) => <div key={g}>{g}</div>)}</div>}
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
            {developer && <EngineNotes result={result} />}
          </div>
        </>
      )}
    </div>
  );
}


function EngineNotes({ result }: { result: Pick<DamageCheckResult, "assumptions" | "data"> }) {
  return (
    <div>
      <strong>Assumptions</strong>
      <ul>{result.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
      <small className="muted-text">BattlePlanner data {result.data.dataVersion}{result.data.battlePlannerCommit ? ` (${result.data.battlePlannerCommit})` : ""}, game data {result.data.gameDataVersion ?? "?"}.</small>
    </div>
  );
}

/* ---------------- Everything prepared ---------------- */

/** More sync buffs than a run reaches: not worth naming. */
const REACHABLE_BUFFS = 20;

/** An attack's bars, as on the bot's card: one is enough when the pair's own first sync changes nothing. */
function barsOf({ attack, first, later }: IdealAttack): Array<[string, IdealResult]> {
  if (first && later && first.min === later.min && first.max === later.max) return [[attack.kind === "sync" ? "Every sync" : "Any time", first]];
  const names = attack.kind === "sync" ? ["First sync", "Later syncs"] : ["Before own sync", "After own sync"];
  return [[names[0]!, first] as const, [names[1]!, later] as const].flatMap(([label, r]) => (r ? [[label, r] as [string, IdealResult]] : []));
}

function resultText(r: IdealResult): { value: string; note: string } {
  if (!r.max) return { value: "No damage", note: "" };
  if (r.always) return { value: whole(DAMAGE_CAP), note: "always caps" };
  const share = r.can ? "can cap" : `${Math.max(1, Math.round((r.max / DAMAGE_CAP) * 100))}% of the cap`;
  return { value: `${whole(r.min)}–${whole(Math.min(r.max, DAMAGE_CAP))}`, note: `${share}${r.buffsToCap === null || r.buffsToCap > REACHABLE_BUFFS ? "" : `, always caps from ${r.buffsToCap} sync buffs`}` };
}

function IdealDamage({ result, catalog, busy, affected }: { result: IdealCheckResult; catalog: PairCatalog; busy: boolean; affected: boolean }) {
  const developer = useDeveloperMode();
  const missing = result.unmodelled.length > 0 || result.pairs.some((p) => p.attacks.some((a) => a.incomplete.length));
  return (
    <div className="ideal-damage" aria-busy={busy}>
      {result.pairs.map(({ pairId, label, attacks }) => {
        const pair = catalog.byId.get(pairId);
        const counted = attacks.filter((a) => strongestResult(a) > 0);
        const shared = (counted[0]?.conditions ?? []).filter((c) => counted.every((a) => a.conditions.includes(c)));
        const given = [...shared, ...(affected && counted.length ? ["target with a status or interference"] : [])];
        return (
          <section key={pairId} className="ideal-pair">
            <header>{pair && <PairPortrait pair={pair} />}<h3>{label}</h3></header>
            {given.length > 0 && <small className="muted-text">With {given.join(", ")}</small>}
            {!attacks.length && <p className="muted-text">No attacks that deal damage.</p>}
            {attacks.map((a, i) => (
              <div key={i} className="ideal-attack">
                <strong>{a.attack.name}</strong>
                <small className="muted-text">{[...(strongestResult(a) ? a.conditions.filter((c) => !shared.includes(c)).map((c) => `with ${c}`) : []), ...(a.attack.kind === "sync" ? ["sync move"] : a.attack.notes), ...(a.targetsHit > 1 ? ["hits every opponent"] : [])].join(" · ")}</small>
                {barsOf(a).map(([name, r]) => {
                  const said = resultText(r), at = (n: number) => `${Math.min(100, (n / DAMAGE_CAP) * 100)}%`;
                  return (
                    <div key={name} className="ideal-bar">
                      <span>{name}</span>
                      <span className="ideal-track" aria-hidden="true"><i style={{ width: at(r.max) }} /><b style={{ width: at(r.min) }} /></span>
                      <span className="ideal-value"><strong>{said.value}</strong> <small>{said.note}</small></span>
                    </div>
                  );
                })}
                {developer && <AttackDetails attack={a} />}
              </div>
            ))}
          </section>
        );
      })}
      <p className="helper">Per target; one hit does at most {whole(DAMAGE_CAP)}. Stats, ↑ Next, critical hits and lowered defenses are at their best.{missing && !developer && " Some effects aren't counted, so real damage may differ."}</p>
    </div>
  );
}
const strongestResult = (a: IdealAttack) => Math.max(a.first?.max ?? 0, a.later?.max ?? 0);

function AttackDetails({ attack }: { attack: IdealAttack }) {
  return (
    <details>
      <summary>Details</summary>
      <div className="damage-details">
        {attack.boosts.length > 0 && <><strong>Power boosts</strong><ul>{attack.boosts.map((b) => <li key={b.name}>{b.name} +{b.percent}%</li>)}</ul></>}
        {attack.incomplete.length > 0 && <><strong>Not counted</strong><ul>{attack.incomplete.map((n) => <li key={n}>{n}</li>)}</ul></>}
        <strong>Trace</strong>
        <ol className="trace">{attack.steps.map((t, i) => <li key={i}><span>{t.label}</span> <code>{t.operation}</code> {fmt(t.output)}</li>)}</ol>
      </div>
    </details>
  );
}
