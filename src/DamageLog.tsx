import { useMemo, useState } from "react";
import type { BattlePlan, BattleReport } from "./lib/battle-plan";
import { battleRule } from "./lib/battle-plan";
import {
  formatDamage,
  playerDamage,
  positions,
  summarizeChallenge,
} from "./lib/damage-log";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";
import { TeamPreview } from "./TeamPreview";

export function DamageLog({
  challenge,
  plan,
  reports,
  members,
  catalog,
  onSelectBattle,
}: {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  catalog: PairCatalog;
  onSelectBattle: (slot: number, circuit: number) => void;
}) {
  const [leaderFilter, setLeaderFilter] = useState(0);
  const [playerFilter, setPlayerFilter] = useState("");
  const cells = useMemo(
    () => summarizeChallenge(challenge, plan, reports),
    [challenge, plan, reports],
  );
  const players = useMemo(() => playerDamage(cells), [cells]);
  const name = (id: string) => members.find((m) => m.id === id)?.displayName ?? id;
  const leaderName = (slot: number) =>
    challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ?? `Leader ${slot}`;
  const open = cells.filter((c) => !c.cleared);
  const entries = cells
    .filter((c) => !leaderFilter || c.leaderSlot === leaderFilter)
    .flatMap((c) => c.entries.map((e) => ({ cell: c, entry: e })))
    .filter(({ entry }) => !playerFilter || entry.report.memberId === playerFilter)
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
            <p className="section-kicker">From reported HP</p>
            <h2>Damage per ticket</h2>
            <p className="helper">
              Damage is the drop in remaining HP between consecutive reports in a battle (a clear counts as zero left).
              Attempts with unknown HP are excluded from rates rather than guessed.
            </p>
          </div>
        </div>
        {players.length ? (
          <div className="catalog-table-wrap">
            <table className="catalog-table data-table">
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
                      <button type="button" className="link-button inline" onClick={() => setPlayerFilter(p.memberId === playerFilter ? "" : p.memberId)}>
                        {name(p.memberId)}
                      </button>
                    </td>
                    <td className="num">{p.attempts}</td>
                    <td className="num">{p.tickets}</td>
                    <td className="num">{formatDamage(p.damage)}</td>
                    <td className="num strong">{formatDamage(p.perTicket)}</td>
                    <td>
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

      {open.length > 0 && (
        <section className="panel">
          <p className="section-kicker">Open battles</p>
          <h2>Tickets still needed</h2>
          <p className="helper">Estimate = remaining HP ÷ this battle's observed attack damage per ticket. It ignores setup turns and rule changes.</p>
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

      <section className="panel">
        <div className="panel-header">
          <div>
            <p className="section-kicker">Every reported attempt</p>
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
          </div>
        </div>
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
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(({ cell, entry }) => (
                  <tr key={entry.report.id} className={entry.report.cleared ? "cleared-row" : ""}>
                    <td>{entry.report.day}</td>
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
                    </td>
                    <td>
                      <TeamPreview team={entry.report.team} catalog={catalog} />
                    </td>
                    <td className="num">{entry.report.tickets}</td>
                    {positions.map((p) => (
                      <td className="num" key={p}>
                        {formatDamage(entry.damage[p])}
                      </td>
                    ))}
                    <td className="num">{entry.complete ? formatDamage(entry.total) : "—"}</td>
                    <td className="num strong">{formatDamage(entry.perTicket)}</td>
                    <td className="notes-cell">{entry.report.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state">No attempts match these filters.</p>
        )}
      </section>
    </>
  );
}
