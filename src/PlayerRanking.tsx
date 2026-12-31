// Damage check: everyone who has the team, best first, and up to three of them side by side.
import { useEffect, useMemo, useState } from "react";
import { DAMAGE_CAP, type IdealAttack } from "../shared/ideal-damage.mjs";
import { MOVES_PER_SYNC } from "../shared/team-forecast.mjs";
import { runIdealCheck, type IdealCheckInput, type IdealCheckResult } from "./lib/battle-engine";
import { formatDamage } from "./lib/damage-log";
import type { BuildAccess } from "./lib/member-builds-data";
import { shortLabel } from "./lib/pair-label";
import { differences, playerInput, scoreOf, slotBuilds, useTeamScores, type DamageJob, type PlayerInput } from "./lib/player-damage";
import type { TeamTemplate } from "./lib/team-planning";
import { Built } from "./Built";
import { TeamPreview } from "./TeamPreview";
import type { ImportedMember, PairCatalog } from "./types";

export const MOST_PINS = 3;
export const SCORE_TEXT = `one sync and ${MOVES_PER_SYNC} of the best moves from each damage dealer (no move more often than its MP allows), on all three opponents`;
export interface RankedPlayer extends PlayerInput { member: ImportedMember }
type Battle = Pick<IdealCheckInput, "unit" | "battle" | "syncBuffs">;

/** Players who have the team. The chosen one's builds can be changed on the page, so theirs come from there. */
export function useRankedPlayers({ team, members, access, catalog, leaderType, chosen }: {
  team: TeamTemplate | null; members: ImportedMember[]; access: BuildAccess; catalog: PairCatalog; leaderType: string | null; chosen: { id: string; input: PlayerInput | null };
}): RankedPlayer[] {
  const standard = useMemo(() => (team ? members.flatMap((member): RankedPlayer[] => { const input = playerInput(team, member, access, catalog, leaderType); return input ? [{ member, ...input }] : []; }) : []),
    [team, members, access, catalog, leaderType]);
  return useMemo(() => standard.map((p) => (p.member.id === chosen.id && chosen.input ? { member: p.member, ...chosen.input } : p)), [standard, chosen.id, chosen.input]);
}

export function PlayerRanking({ players, members, battle, chosen, onChoose, pins, onPins, catalog, mySlug }: {
  players: RankedPlayer[]; members: ImportedMember[]; battle: Battle; chosen: string; onChoose: (id: string) => void; pins: string[]; onPins: (ids: string[]) => void; catalog: PairCatalog; mySlug: string | null;
}) {
  const jobs = useMemo(() => players.map((p): DamageJob => ({ key: p.member.id, input: { slots: p.slots, gear: p.gear, ...battle } })), [players, battle]);
  const results = useTeamScores(jobs);
  const rows = players.map((p) => ({ p, result: results.get(p.member.id) })).sort((a, b) => scoreOf(b.result) - scoreOf(a.result));
  const most = Math.max(1, ...rows.map((r) => scoreOf(r.result)));
  const others = members.filter((m) => !players.some((p) => p.member.id === m.id));
  const nameOf = (m: ImportedMember) => `${m.displayName}${m.id === mySlug ? " (you)" : ""}`;
  const width = (n: number) => ({ width: `${(n / most) * 100}%` });
  return (
    <aside className="ranking" aria-label="Players">
      <div className="rot-legend" title={`Average rolls: ${SCORE_TEXT}`}><span className="center">Center</span><span className="sides">Sides</span></div>
      <ol className="ranking-rows">
        {rows.map(({ p, result }) => {
          const id = p.member.id, pinned = pins.includes(id), builds = slotBuilds(p.slots);
          return (
            <li key={id} className={`ranking-row ${id === chosen ? "selected" : ""}`}>
              <button type="button" className="ranking-main" aria-pressed={id === chosen} onClick={() => onChoose(id)}>
                <strong>{nameOf(p.member)}</strong>
                <span className="ranking-total">{!result ? "…" : "error" in result ? "" : formatDamage(result.damage)}</span>
                {result && "error" in result ? <span className="rot-row-error">{result.error}</span>
                  : <span className="rot-row-bar">{result && result.damage > 0 && <><span className="center" style={width(result.center)} />{result.sides > 0 && <span className="sides" style={width(result.sides)} />}</>}</span>}
                <span className="ranking-levels">{p.slots.map((s, i) => <span key={s.pairId} title={s.build ? undefined : "No build, so no grid or lucky skill"}><TeamPreview team={[s.pairId]} catalog={catalog} /><Built build={builds[i]!} pairId={s.pairId} catalog={catalog} />{s.build ? "" : "*"}</span>)}</span>
              </button>
              <button type="button" className="ghost-button ranking-pin" aria-pressed={pinned} aria-label={`${pinned ? "Unpin" : "Pin"} ${p.member.displayName}`}
                onClick={() => onPins(pinned ? pins.filter((x) => x !== id) : [...pins, id].slice(-MOST_PINS))}>{pinned ? "Unpin" : "Pin"}</button>
            </li>
          );
        })}
      </ol>
      {!players.length && <p className="empty-state">Nobody has all three pairs yet.</p>}
      {players.some((p) => p.slots.some((s) => !s.build)) && <small className="muted-text">* no build, so no grid</small>}
      {others.length > 0 && (
        <details className="ranking-others" open={others.some((m) => m.id === chosen) || undefined}>
          <summary>{others.length} without all three pairs</summary>
          <div className="chip-row">{others.map((m) => <button key={m.id} type="button" className={`chip ${m.id === chosen ? "on" : ""}`} aria-pressed={m.id === chosen} onClick={() => onChoose(m.id)}>{nameOf(m)}</button>)}</div>
        </details>
      )}
    </aside>
  );
}

const averageOf = ({ first, later, attack }: IdealAttack) => {
  const r = attack.kind === "sync" ? first ?? later : later ?? first;
  return r ? (Math.min(r.min, DAMAGE_CAP) + Math.min(r.max, DAMAGE_CAP)) / 2 : 0;
};

/** The pinned players' attacks side by side; the first pinned is the one the others are compared with. */
export function PinnedPlayers({ players, battle, catalog, onClear }: { players: RankedPlayer[]; battle: Battle; catalog: PairCatalog; onClear: () => void }) {
  const [results, setResults] = useState<Array<IdealCheckResult | null>>([]);
  useEffect(() => {
    let stale = false;
    void Promise.all(players.map((p) => runIdealCheck({ slots: p.slots, gear: p.gear, ...battle }).catch(() => null))).then((r) => { if (!stale) setResults(r); });
    return () => { stale = true; };
  }, [players, battle]);
  if (players.length < 2) return players.length ? <p className="helper">Pin another player to compare with {players[0]!.member.displayName}.</p> : null;
  const attacks = new Map<string, { pairId: string; name: string; sync: boolean; damage: number[] }>();
  if (results.length === players.length) results.forEach((r, column) => r?.pairs.forEach(({ pairId, attacks: list }) => list.forEach((a) => {
    const key = `${pairId}|${a.attack.name}`, row = attacks.get(key) ?? { pairId, name: a.attack.name, sync: a.attack.kind === "sync", damage: [] };
    row.damage[column] = averageOf(a);
    attacks.set(key, row);
  })));
  const reference = players[0]!;
  return (
    <section className="pinned">
      <header><h3>Side by side</h3><button type="button" className="ghost-button" onClick={onClear}>Clear pins</button></header>
      <div className="catalog-table-wrap">
        <table className="data-table compact rot-table">
          <thead><tr><th className="rot-table-head">Average damage</th>{players.map((p) => <th key={p.member.id} className="num">{p.member.displayName}</th>)}</tr></thead>
          <tbody>
            <tr><th scope="row">Difference</th>{players.map((p, i) => {
              const what = i ? differences(p, reference, catalog) : [];
              return <td key={p.member.id} className="num pinned-why">{i ? (what.length ? what.map((w) => <small key={w}>{w}</small>) : <small>same levels, builds and gear</small>) : ""}</td>;
            })}</tr>
            {[...attacks.values()].filter((a) => a.damage.some((d) => d > 0)).map((a) => (
              <tr key={`${a.pairId}|${a.name}`}>
                <th scope="row"><span className="rot-table-step">{a.name}<small className="muted-text"> {shortLabel(catalog.byId.get(a.pairId), a.pairId)}{a.sync ? ", sync" : ""}</small></span></th>
                {players.map((p, i) => {
                  const own = a.damage[i], base = a.damage[0], change = i && own !== undefined && base ? Math.round((own / base - 1) * 100) : 0;
                  return <td key={p.member.id} className="num">{own === undefined ? "–" : formatDamage(own)}{change !== 0 && <small className={change < 0 ? "rot-bad" : "rot-good"}>{change > 0 ? "+" : "−"}{Math.abs(change)}%</small>}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
