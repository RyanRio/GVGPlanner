import { DevNote } from "./DevNote";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BattlePlan, BattleReport } from "./lib/battle-plan";
import { battleRule } from "./lib/battle-plan";
import { fetchRunScores } from "./lib/battle-plan-data";
import {
  damageByTeam,
  entryPoints,
  formatDamage,
  formatFloor,
  playerDamage,
  positions,
  summarizeChallenge,
  teamKey,
  type RunScore,
} from "./lib/damage-log";
import type { TeamTemplate } from "./lib/team-planning";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";
import { TeamPreview } from "./TeamPreview";
import { usePhone } from "./usePhone";

/** Runs listed at first on a phone, and how many more each time. */
const PHONE_ENTRIES = 15, PHONE_TEAMS = 6;

export function DamageLog({
  challenge,
  plan,
  reports,
  members,
  catalog,
  templates,
  onSelectBattle,
}: {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  catalog: PairCatalog;
  templates: TeamTemplate[];
  onSelectBattle: (slot: number, circuit: number) => void;
}) {
  const [leaderFilter, setLeaderFilter] = useState(0);
  const [playerFilter, setPlayerFilter] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const phone = usePhone();
  const [shown, setShown] = useState(PHONE_ENTRIES);
  const [allTeams, setAllTeams] = useState(false);
  const log = useRef<HTMLElement>(null);
  /** The tables above filter the log, which on a phone is far below them. */
  const toLog = () => { if (phone) log.current?.scrollIntoView({ behavior: "smooth" }); };
  const [scores, setScores] = useState<Map<string, RunScore>>(new Map());
  useEffect(() => {
    // Screenshot scores are optional: without them points are estimated from damage.
    fetchRunScores(challenge.id).then(setScores).catch(() => {});
  }, [challenge.id, reports]);
  const cells = useMemo(
    () => summarizeChallenge(challenge, plan, reports, scores),
    [challenge, plan, reports, scores],
  );
  const players = useMemo(() => playerDamage(cells), [cells]);
  const teams = useMemo(() => damageByTeam(cells.flatMap((c) => c.entries), templates), [cells, templates]);
  const teamName = (row: { team: TeamTemplate | null; pairIds: string[] }) =>
    row.team?.name ?? row.pairIds.map((id) => catalog.byId.get(id)?.label.split(" & ")[0] ?? id).join(" + ");
  const name = (id: string) => members.find((m) => m.id === id)?.displayName ?? id;
  const leaderName = (slot: number) =>
    challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ?? `Leader ${slot}`;
  const open = cells.filter((c) => !c.cleared);
  const entries = cells
    .filter((c) => !leaderFilter || c.leaderSlot === leaderFilter)
    .flatMap((c) => c.entries.map((e) => ({ cell: c, entry: e })))
    .filter(({ entry }) => !playerFilter || entry.report.memberId === playerFilter)
    .filter(({ entry }) => !teamFilter || (entry.report.team.length > 0 && teamKey(entry.report, templates).key === teamFilter))
    .sort(
      (a, b) =>
        b.entry.report.day - a.entry.report.day ||
        b.cell.circuit - a.cell.circuit ||
        a.cell.leaderSlot - b.cell.leaderSlot,
    );

  return (
    <>
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Damage per ticket</h2>
            <DevNote>
              Damage is the drop in remaining HP between consecutive reports in a battle (a clear counts as zero left).
              Attempts with unknown HP are excluded from rates rather than guessed.
            </DevNote>
          </div>
        </div>
        {players.length ? (
          <div className="catalog-table-wrap">
            <table className="catalog-table data-table phone-cards">
              <thead>
                <tr>
                  <th>Player</th>
                  <th className="num">Attempts</th>
                  <th className="num">Tickets</th>
                  <th className="num">Measured damage</th>
                  <th className="num">Per ticket</th>
                  <th>Best attempt</th>
                </tr>
              </thead>
              <tbody>
                {players.map((p) => (
                  <tr key={p.memberId}>
                    <td>
                      <button type="button" className="link-button inline" onClick={() => { setPlayerFilter(p.memberId === playerFilter ? "" : p.memberId); toLog(); }}>
                        {name(p.memberId)}
                      </button>
                    </td>
                    <td data-label="Attempts" className="num">{p.attempts}</td>
                    <td data-label="Tickets" className="num">{p.tickets}</td>
                    <td data-label="Damage" className="num">{formatDamage(p.damage)}</td>
                    <td data-label="Per ticket" className="num strong">{formatDamage(p.perTicket)}</td>
                    <td data-label="Best" className="wide">
                      {p.best ? (
                        <span className="best-attempt">
                          <TeamPreview team={p.best.report.team} catalog={catalog} />
                          <small>
                            {leaderName(p.best.report.leaderSlot)} C{p.best.report.circuit} · {formatDamage(p.best.perTicket)}/t
                          </small>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state">No reports with HP yet. Record remaining HP when reporting attempts to build the log.</p>
        )}
      </section>

      {teams.length > 0 && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Damage per team</h2>
              <DevNote>
                Attempts grouped by the saved team they match (alternates included), or by their exact pairs when no saved team matches.
                Rates count each enemy only in runs where it survived; ≥ marks a minimum from runs that killed it.
                Tentative runs are counted but left out of the rates. Click a team to filter the log below.
              </DevNote>
            </div>
          </div>
          <div className="catalog-table-wrap">
            <table className="catalog-table data-table phone-cards">
              <thead>
                <tr>
                  <th>Team</th>
                  <th className="num">Attempts</th>
                  <th className="num">Tickets</th>
                  <th className="num">Measured damage</th>
                  <th className="num">Per ticket</th>
                  <th className="num">Center / ticket</th>
                  <th>Players</th>
                  <th>Best attempt</th>
                </tr>
              </thead>
              <tbody>
                {(phone && !allTeams ? teams.slice(0, PHONE_TEAMS) : teams).map((t) => (
                  <tr key={`${t.purpose}:${t.key}`} className={teamFilter === t.key ? "selected-row" : ""}>
                    <td>
                      <span className="pair-cell">
                        <TeamPreview team={t.pairIds} catalog={catalog} />
                        <button type="button" className="link-button inline" onClick={() => { setTeamFilter(t.key === teamFilter ? "" : t.key); toLog(); }}>
                          {teamName(t)}
                        </button>
                      </span>
                      <small>{t.purpose}{t.team ? "" : " · not a saved team"}</small>
                    </td>
                    <td data-label="Attempts" className="num">
                      {t.attempts}
                      {t.tentative > 0 && <small title="Unplanned, marked uncertain, or score and HP disagree: left out of the rates">{t.tentative} tentative</small>}
                    </td>
                    <td data-label="Tickets" className="num">{t.tickets}</td>
                    <td data-label="Damage" className="num">{formatDamage(t.damage)}</td>
                    <td data-label="Per ticket" className="num strong" title={t.perTicketAtLeast ? "Every run killed an enemy, so this is a minimum" : undefined}>{formatFloor(t.perTicket, t.perTicketAtLeast)}</td>
                    <td data-label="Center / ticket" className="num" title={t.centerAtLeast ? "The center died in every run, so this is a minimum" : undefined}>{formatFloor(t.centerPerTicket, t.centerAtLeast)}</td>
                    <td data-label="Players" className="wide">{t.players.map(name).join(", ")}</td>
                    <td data-label="Best" className="wide">
                      {t.best ? (
                        <small>
                          {name(t.best.report.memberId)} · {leaderName(t.best.report.leaderSlot)} C{t.best.report.circuit} · {formatDamage(t.best.perTicket)}/t
                        </small>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {phone && !allTeams && teams.length > PHONE_TEAMS && <button className="ghost-button show-more" type="button" onClick={() => setAllTeams(true)}>Show all {teams.length} teams</button>}
        </section>
      )}

      {open.length > 0 && (
        <section className="panel">
          <h2>Tickets still needed</h2>
          <DevNote>Estimate = remaining HP ÷ this battle's observed attack damage per ticket. It ignores setup turns and rule changes.</DevNote>
          <div className="projection-grid">
            {open.map((c) => (
              <button
                key={`${c.leaderSlot}:${c.circuit}`}
                type="button"
                className="projection-card"
                onClick={() => onSelectBattle(c.leaderSlot, c.circuit)}
              >
                <span className="rule-label">{battleRule(challenge, c.circuit, c.leaderSlot)}</span>
                <strong>
                  {leaderName(c.leaderSlot)} · C{c.circuit}
                </strong>
                <span className="hp-bars">
                  {positions.map((p) => {
                    const start = c.startHp[p];
                    const left = c.remaining[p];
                    const pct = start && left !== null ? Math.max(0, Math.min(100, (left / start) * 100)) : null;
                    return (
                      <span key={p} className="hp-bar" title={`${p}: ${left === null ? "unknown" : left.toLocaleString()} HP left`}>
                        <span className="hp-label">{p[0].toUpperCase()}</span>
                        <span className="hp-track">
                          <span className={`hp-fill ${pct === null ? "unknown" : ""}`} style={{ width: `${pct ?? 100}%` }} />
                        </span>
                      </span>
                    );
                  })}
                </span>
                <span className="projection-figures">
                  <span>
                    <b>{formatDamage(c.remainingTotal)}</b> left
                  </span>
                  <span>
                    <b>{formatDamage(c.attackPerTicket)}</b>/ticket
                  </span>
                  <span>
                    <b>{c.projectedTickets ?? "?"}</b> tickets est.
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="panel" ref={log}>
        <div className="panel-header">
          <div>
            <h2>Damage log</h2>
          </div>
          <div className="button-row">
            <label className="field">
              <span>Leader</span>
              <select value={leaderFilter} onChange={(e) => setLeaderFilter(Number(e.target.value))}>
                <option value={0}>All leaders</option>
                {challenge.leaders.map((l) => (
                  <option key={l.slotNumber} value={l.slotNumber}>
                    {l.leaderName}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Player</span>
              <select value={playerFilter} onChange={(e) => setPlayerFilter(e.target.value)}>
                <option value="">All players</option>
                {players.map((p) => (
                  <option key={p.memberId} value={p.memberId}>
                    {name(p.memberId)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Team</span>
              <select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)}>
                <option value="">All teams</option>
                {[...new Map(teams.map((t) => [t.key, t])).values()].map((t) => (
                  <option key={t.key} value={t.key}>
                    {teamName(t)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <p className="helper">≥ 💀 died in that run, so its damage is a minimum · ~ estimated points · tentative runs don't count for a team's damage</p>
        <DevNote>
          Damage and HP left are per unit (center, left, right). Points come from the results screenshot when one was submitted;
          ~ marks an estimate from damage ÷ the circuit's full HP × its points. ≥ 💀 marks an enemy killed in that run: its damage
          is a minimum (overkill is lost), while the enemies that survived show exact damage. Tentative runs (unplanned, or the
          score and HP drop disagree by more than 5% of full HP) are shown but left out of team damage.
        </DevNote>
        {entries.length ? (
          <div className="catalog-table-wrap">
            <table className="catalog-table data-table damage-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Battle</th>
                  <th>Player</th>
                  <th>Team</th>
                  <th className="num">Tickets</th>
                  <th className="num">Center</th>
                  <th className="num">Left</th>
                  <th className="num">Right</th>
                  <th className="num">Total</th>
                  <th className="num">Per ticket</th>
                  <th className="num">Points</th>
                  <th>HP left</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {(phone ? entries.slice(0, shown) : entries).map(({ cell, entry }) => (
                  <tr key={entry.report.id} className={[entry.report.cleared ? "cleared-row" : "", entry.tentative ? "run-tentative-row" : ""].join(" ").trim()}>
                    <td data-label="Day">{entry.report.day}</td>
                    <td>
                      <button type="button" className="link-button inline" onClick={() => onSelectBattle(cell.leaderSlot, cell.circuit)}>
                        {leaderName(cell.leaderSlot)} C{cell.circuit}
                      </button>
                      <small>{battleRule(challenge, cell.circuit, cell.leaderSlot)}</small>
                    </td>
                    <td>
                      {name(entry.report.memberId)}
                      <small>
                        {entry.report.purpose}
                        {entry.report.status === "in_progress" ? " · in progress" : ""}
                        {entry.report.cleared ? " · cleared" : ""}
                      </small>
                      {entry.tentative && (
                        <span className="run-tentative" title={`Tentative: ${entry.tentative.text}. Shown, but left out of team damage.`}>
                          tentative · {entry.tentative.reason === "mismatch" ? "score ≠ HP" : entry.tentative.reason}
                        </span>
                      )}
                    </td>
                    <td>
                      <TeamPreview team={entry.report.team} catalog={catalog} />
                    </td>
                    <td className="num" data-label="Tickets">{entry.report.tickets}</td>
                    {positions.map((p) => (
                      <td className={`num pos${entry.killed[p] ? " killed-cell" : ""}`} key={p} data-label={p[0].toUpperCase() + p.slice(1)}
                        title={entry.killed[p] ? `${p} killed: at least ${formatDamage(entry.damage[p])} (overkill is lost)` : undefined}>
                        {entry.killed[p] ? <>≥{formatDamage(entry.damage[p])} <span aria-label="killed">💀</span></> : formatDamage(entry.damage[p])}
                      </td>
                    ))}
                    <td className="num pos" data-label="Total">{entry.complete ? formatFloor(entry.total, positions.some((p) => entry.killed[p])) : "—"}</td>
                    <td className="num strong pos" data-label="Per ticket">{entry.perTicket === null ? "—" : formatFloor(entry.perTicket, positions.some((p) => entry.killed[p]))}</td>
                    <td className="num" data-label="Points">
                      <Points points={entryPoints(challenge, entry, scores)} />
                    </td>
                    <td className="hp-left-cell" data-label="HP left">
                      {positions.map((p) => {
                        const left = entry.hpAfter[p];
                        const full = cell.startHp[p];
                        return (
                          <span key={p}>
                            {p[0].toUpperCase()} {left === null ? "?" : formatDamage(left)}
                            {left !== null && full ? <small> {Math.round((left / full) * 100)}%</small> : null}
                          </span>
                        );
                      })}
                    </td>
                    <td className="notes-cell">{entry.report.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state">No attempts match these filters.</p>
        )}
        {phone && entries.length > shown && <button className="ghost-button show-more" type="button" onClick={() => setShown(shown + PHONE_ENTRIES)}>Show more ({entries.length - shown} left)</button>}
      </section>
    </>
  );
}

function Points({ points }: { points: ReturnType<typeof entryPoints> }) {
  if (!points) return <>—</>;
  return points.estimated ? (
    <span title="Estimated from damage dealt">~{points.value.toLocaleString()}</span>
  ) : (
    <span title="From the results screenshot">{points.value.toLocaleString()}</span>
  );
}
