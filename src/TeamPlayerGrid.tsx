// Builds & Damage › Team by player: one leader's attack teams against every player, colored by prepared damage.
import { DevNote } from "./DevNote";
import { GuestBadge } from "./GuestBadge";
import { useMemo, useState } from "react";
import { buildChallengeExport } from "../shared/challenge-export.mjs";
import { DEFAULT_SETUP } from "../shared/ideal-damage.mjs";
import { formatDamage } from "./lib/damage-log";
import type { BuildAccess } from "./lib/member-builds-data";
import { playerInput, scoreOf, slotBuilds, useTeamScores, type DamageJob } from "./lib/player-damage";
import type { TeamTemplate } from "./lib/team-planning";
import { SCORE_TEXT } from "./PlayerRanking";
import { BuiltTeam } from "./Built";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

export default function TeamPlayerGrid({ challenge, slot, circuit, onCircuit, circuitCount, teams, members, catalog, access, onOpen }: {
  challenge: GymChallenge; slot: number; circuit: number; onCircuit: (circuit: number) => void; circuitCount: number; teams: TeamTemplate[]; members: ImportedMember[]; catalog: PairCatalog;
  access: BuildAccess; onOpen: (teamId: string, memberId: string) => void;
}) {
  const [syncBuffs, setSyncBuffs] = useState(DEFAULT_SETUP.syncBuffs);
  const leaderType = challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? null;
  const battle = useMemo(() => {
    try { return buildChallengeExport({ challenge, circuitCount, exportedAt: "", source: "local" }).battles.find((b) => b.circuit === circuit && b.slot === slot) ?? null; } catch { return null; }
  }, [challenge, circuitCount, circuit, slot]);
  const unit = battle?.units.find((u) => u.position === "center") ?? null;
  const cells = useMemo(() => teams.filter((t) => t.purpose === "attack" && t.slots.length === 3).flatMap((team) => members.flatMap((member) => {
    const input = playerInput(team, member, access, catalog, leaderType);
    return input ? [{ key: `${team.id}|${member.id}`, team, member, input }] : [];
  })), [teams, members, access, catalog, leaderType]);
  const jobs = useMemo(() => (battle && unit ? cells.map((c): DamageJob => ({ key: c.key, input: { ...c.input, unit, battle, syncBuffs } })) : []), [cells, battle, unit, syncBuffs]);
  const results = useTeamScores(jobs);
  if (!unit) return <p className="warning">C{circuit} has no center stats for this leader yet.</p>;
  if (!cells.length) return <p className="empty-state">No player has all three pairs of a saved attack team for this leader.</p>;

  const byKey = new Map(cells.map((c) => [c.key, c]));
  const score = (key: string) => (byKey.has(key) ? scoreOf(results.get(key)) : -1);
  const most = Math.max(1, ...cells.map((c) => score(c.key)));
  const bestOf = <T extends { id: string }>(list: T[], keyWith: (x: T) => string[]) =>
    list.map((x) => ({ x, best: Math.max(-1, ...keyWith(x).map(score)) })).sort((a, b) => b.best - a.best).map(({ x }) => x);
  const rows = bestOf([...new Map(cells.map((c) => [c.team.id, c.team])).values()], (t) => members.map((m) => `${t.id}|${m.id}`));
  const columns = bestOf([...new Map(cells.map((c) => [c.member.id, c.member])).values()], (m) => rows.map((t) => `${t.id}|${m.id}`));
  const bestTeam = new Map(columns.map((m) => [m.id, bestOf(rows, (t) => [`${t.id}|${m.id}`])[0]!.id]));
  return (
    <div className="step-body">
      <div className="damage-controls team-grid-controls">
        <label className="field"><span>Circuit</span>
          <select value={circuit} onChange={(e) => onCircuit(Number(e.target.value))}>{Array.from({ length: circuitCount }, (_, i) => i + 1).map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
        <label className="field"><span>Sync buffs</span>
          <select value={syncBuffs} onChange={(e) => setSyncBuffs(Number(e.target.value))}>{Array.from({ length: 21 }, (_, n) => <option key={n} value={n}>{n}</option>)}</select></label>
      </div>
      {battle?.rule && !/^no rules?$/i.test(battle.rule) && <p className="helper">Battle rule: {battle.rule}.</p>}
      <div className="catalog-table-wrap">
        <table className="data-table compact heat-table">
          <thead><tr><th>Team</th>{columns.map((m) => <th key={m.id}>{m.displayName}{m.id === access.mySlug ? " (you)" : ""}</th>)}</tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <th scope="row">{t.name}<GuestBadge name={t.guestName} /><TeamPreview team={t.slots.map((s) => s.pairId)} catalog={catalog} /></th>
                {columns.map((m) => {
                  const cell = byKey.get(`${t.id}|${m.id}`);
                  if (!cell) return <td key={m.id} />;
                  const result = results.get(cell.key), damage = score(cell.key);
                  return (
                    <td key={m.id}>
                      <button type="button" className={`heat ${bestTeam.get(m.id) === t.id && damage > 0 ? "best" : ""}`} style={{ "--heat": `${Math.round((Math.max(0, damage) / most) * 70)}%` } as React.CSSProperties}
                        title={result && "error" in result ? result.error : cell.input.slots.map((s) => s.label).join("\n")} onClick={() => onOpen(t.id, m.id)}>
                        <strong>{!result ? "…" : "error" in result ? "?" : formatDamage(damage)}</strong><small><BuiltTeam builds={slotBuilds(cell.input.slots)} pairIds={cell.input.slots.map((s) => s.pairId)} catalog={catalog} between=" · " /></small>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="helper">Each player's best team is outlined. Pick a cell to open it.</p>
      <DevNote>Prepared damage: {SCORE_TEXT}.</DevNote>
    </div>
  );
}
