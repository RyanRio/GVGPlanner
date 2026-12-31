// Builds & Damage › Rotations › Clear table: for each circuit of a leader, the cheapest ways to clear it with the rotations of this Gym
// Battle, and what each of them needs (lib/clear-table.ts).
import { useMemo, useState } from "react";
import { percent } from "./lib/attack-chain";
import { newAttempt, type BattleAttempt, type BattlePlan } from "./lib/battle-plan";
import { withRotation } from "./lib/attempt-play";
import { parameterChoices, parameterName } from "./lib/battle-parameters";
import { MOST_GEAR } from "./lib/chain-gear";
import { battleKey, circuitsText, CLEARS, MOST_TICKETS, overall, type Cheers, type ClearPool, type ClearSettings, type ClearWay } from "./lib/clear-table";
import { LOW_LEVEL, useClearTable, type ClearLine, type ClearWho } from "./lib/clear-table-runs";
import { formatDamage, type CellSummary } from "./lib/damage-log";
import { realClears, reportedAttacks, reportedDamage, type RealClear } from "./lib/reported-rotations";
import type { ChainSources } from "./lib/play-chain";
import { DevNote } from "./DevNote";
import { count } from "./RotationNotes";
import { BuiltTeam } from "./Built";
import { TeamPreview } from "./TeamPreview";
import { buildLabel } from "./lib/team-planning";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

const GEAR = [0, 15, 30, 36, MOST_GEAR];
/** Ways shown at once per circuit; the others open below them. */
const FIRST = 2;
let last: ClearSettings = { gear: 30, cheers: "none", level: 5 }, lastWho = "all";

export function ClearTable({ sources, cells, plan, challenge, slot, onSlot, catalog, onOpen }: {
  /** What was reported in this Gym Battle; empty for another one than the picked. Both keep their identity while nothing changed. */ cells: readonly CellSummary[]; plan: Pick<BattlePlan, "cells">;
  /** Of the leader; null until everything is loaded. Keeps its identity while nothing changed. */ sources: ChainSources | null;
  challenge: GymChallenge; slot: number; onSlot: (slot: number) => void; catalog: PairCatalog;
  onOpen: (attempts: BattleAttempt[], circuit: number) => void;
}) {
  const [settings, setSettings] = useState(last);
  const change = (patch: Partial<ClearSettings>) => setSettings((s) => (last = { ...s, ...patch }));
  /** "all", "each" or a member's id. */
  const [picked, setPicked] = useState(lastWho), members = sources?.members, member = members?.find((m) => m.id === picked) ?? null, whose = member ? picked : picked === "each" ? "each" : "all";
  const who = useMemo((): ClearWho => (whose === "all" || whose === "each" ? whose : { member: whose }), [whose]);
  /** What members did without a rotation that has the moves. */
  const reported = useMemo(() => (sources ? reportedDamage(reportedAttacks(cells.filter((c) => c.leaderSlot === slot), plan, () => sources.options),
    (s, c) => { const battle = sources.exported.battles.find((b) => b.slot === s && b.circuit === c); return battle ? battleKey(battle) : `${c}`; }) : []), [sources, cells, plan, slot]);
  const clears = useMemo(() => realClears(cells).filter((c) => c.slot === slot), [cells, slot]);
  const { pool, lines, left, error } = useClearTable(sources, slot, settings, who, reported);
  const play = (value: string) => { const level = Number(value) as ClearSettings["level"]; setPicked((lastWho = level ? "all" : value)); change({ level: level || 5 }); };
  const parameters = useMemo(() => parameterChoices(sources?.exported.battles ?? []), [sources]);
  const open = (way: ClearWay, circuit: number, memberId = member?.id ?? "") => onOpen(way.attacks.flatMap((i, n): BattleAttempt[] => {
    const option = sources?.options.find((o) => o.key === pool?.attacks[i]?.key), cheer = settings.cheers === "all" || (settings.cheers === "last" && n === way.attacks.length - 1);
    const of = pool?.attacks[i];
    if (of?.reported) return [{ ...newAttempt(), memberId, tickets: of.tickets, team: [...of.pairIds], play: { ends: { defenseRank: 0, specialDefenseRank: 0, rebuffRanks: 0, damage: of.reported.damage }, reported: true } }];
    if (!option) return [];
    const attempt = withRotation(newAttempt(), option);
    return [{ ...attempt, memberId, play: { ...attempt.play, cheer } }];
  }), circuit);
  return (
    <div className="clear-table">
      <div className="damage-controls">
        <label className="field"><span>Leader</span>
          <select value={slot} onChange={(e) => onSlot(Number(e.target.value))}>{challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}</select></label>
        <label className="field"><span>Parameter</span>
          <select value={settings.parameter ?? ""} onChange={(e) => change({ parameter: e.target.value || undefined })}><option value="">The battle's own</option>{parameters.map((p) => <option key={p} value={p}>{parameterName(p)}</option>)}</select></label>
        <label className="field"><span>Moves gear</span>
          <select value={settings.gear} onChange={(e) => change({ gear: Number(e.target.value) })}>{GEAR.map((g) => <option key={g} value={g}>{g}%</option>)}</select></label>
        <label className="field"><span>Cheer</span>
          <select value={settings.cheers} onChange={(e) => change({ cheers: e.target.value as Cheers })}><option value="none">None</option><option value="last">On the last attack</option><option value="all">On every attack</option></select></label>
        <label className="field"><span>Played by</span>
          <select value={whose === "all" ? String(settings.level) : whose} onChange={(e) => play(e.target.value)}>
            {[5, 4, 3].map((l) => <option key={l} value={l}>Everyone at {l}/5</option>)}
            <option value="each">Each member</option>
            {(members ?? []).map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select></label>
      </div>
      <DevNote>Only saved rotations of this leader are combined, each as often as it helps. The search goes ticket by ticket and builds on the best few orders, so it can miss a cheaper one. A way clears from {percent(CLEARS)} on, lucky effects counted by how likely they are. Whether the team survives isn't checked. Below 5/5 every pair has that move level and the gym's builds cut to it. A member plays every attack of a way alone, with the levels of their roster, the rotation's grids cut to their levels (also when they saved another build), and the gear they recorded or reported a rotation with, else the moves gear set here. "Needs" counts everyone with the same gear.</DevNote>
      {error && <p className="warning" role="alert">{error}</p>}
      <p className="helper" role="status">{left > 0 ? `Working it out… ${left} left` : pool && !pool.attacks.length ? "No rotations with moves for this leader yet." : pool && member && !lines.length ? `${member.displayName} doesn't have every pair of any rotation for this leader.` : ""}</p>
      <ol className="clear-lines">
        {lines.map((line) => <Line key={line.circuits.join()} line={line} pool={pool} settings={settings} catalog={catalog} member={member} members={members ?? []} clears={clears.filter((c) => line.circuits.includes(c.circuit))} onOpen={(way, id) => open(way, line.circuits[0]!, id)} />)}
      </ol>
    </div>
  );
}

function Line({ line: { circuits, row, low, members: each }, pool, settings, catalog, member, members, clears, onOpen }: { /** By members, in game. */ clears: readonly RealClear[]; line: ClearLine; pool: ClearPool | null; settings: ClearSettings; catalog: PairCatalog; member: ImportedMember | null; members: readonly ImportedMember[]; onOpen: (way: ClearWay, memberId?: string) => void }) {
  const [all, setAll] = useState(false), done = row && "ways" in row ? row : null;
  // The best one that clears as set comes first, then what one ticket fewer would take.
  const best = done?.ways.find((w) => overall(w) >= CLEARS), ways = done ? [...(best ? [best] : []), ...done.ways.filter((w) => w !== best)] : [], shown = all ? ways : ways.slice(0, FIRST);
  return (
    <li className="clear-line">
      <header>
        <h4>{circuitsText(circuits)}</h4>
        <strong>{!row ? "…" : done ? (done.tickets === null ? `Not with ${count(MOST_TICKETS, "ticket")}` : count(done.tickets, "ticket")) : ""}</strong>
        {each.length > 0 && done?.tickets && <small>at 5/5</small>}
        {done && settings.level !== LOW_LEVEL && low !== undefined && <small>{low === null ? `Not at ${LOW_LEVEL}/5` : low === done.tickets ? `Same at ${LOW_LEVEL}/5` : `${low} at ${LOW_LEVEL}/5`}</small>}
      </header>
      <InGame clears={clears} members={members} />
      {row && "error" in row && <p className="rot-row-error">{row.error}</p>}
      {pool && each.length > 0 && <Members each={each} members={members} pool={pool} onOpen={onOpen} />}
      {pool && ways.length > 0 && <ul>{shown.map((way) => <li key={way.attacks.join()}><Way way={way} pool={pool} gear={settings.gear} catalog={catalog} member={member} onOpen={() => onOpen(way)} /></li>)}</ul>}
      {ways.length > FIRST && <button type="button" className="ghost-button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${ways.length - FIRST} more`}</button>}
    </li>
  );
}

/** The fewest tickets it was really cleared with, whatever is calculated. */
function InGame({ clears, members }: { clears: readonly RealClear[]; members: readonly ImportedMember[] }) {
  if (!clears.length) return null;
  const least = Math.min(...clears.map((c) => c.tickets)), best = clears.filter((c) => c.tickets === least), others = clears.length - best.length, name = (id: string) => members.find((m) => m.id === id)?.displayName ?? id;
  return <p className="clear-real"><span className="clear-badge likely">Cleared in game</span> {best.map((c) => `with ${c.pattern} on C${c.circuit} by ${c.memberIds.map(name).join(", ")}`).join("; ")}{others > 0 && <small> {count(others, "clear")} with more tickets</small>}</p>;
}

/** Who clears it alone with how many tickets, the fewest first. */
function Members({ each, members, pool, onOpen }: { each: ClearLine["members"]; members: readonly ImportedMember[]; pool: ClearPool; onOpen: (way: ClearWay, memberId: string) => void }) {
  const named = each.map((e) => ({ ...e, name: members.find((m) => m.id === e.id)?.displayName ?? e.id })), known = named.flatMap((m) => (m.row && "tickets" in m.row ? [{ ...m, row: m.row }] : []));
  const by = [...new Set(known.flatMap((m) => (m.row.tickets === null ? [] : [m.row.tickets])))].sort((a, b) => a - b), never = known.filter((m) => m.row.tickets === null), failed = named.filter((m) => m.row && "error" in m.row), waiting = named.filter((m) => !m.row).length, without = members.length - each.length;
  const rest = [never.length && by.length ? `${never.length} not with ${count(MOST_TICKETS, "ticket")}` : "", without ? `${without} without a team` : "", failed.length ? `${failed.length} not worked out` : "", waiting ? `${waiting} still to come` : ""].filter(Boolean);
  return (
    <dl className="clear-members">
      {by.map((tickets) => (
        <div key={tickets}>
          <dt>{count(tickets, "ticket")}</dt>
          <dd>{known.filter((m) => m.row.tickets === tickets).map((m) => { const [way] = m.row.ways; return way && <button key={m.id} type="button" className="ghost-button" title={way.attacks.map((i) => pool.attacks[i]!.name).join(" → ")} onClick={() => onOpen(way, m.id)}>{m.name}<small>{way.attacks.map((i) => pool.attacks[i]!.tickets).join("-")}</small></button>; })}</dd>
        </div>
      ))}
      {!by.length && !waiting && never.length > 0 && <div><dt>Nobody alone</dt></div>}
      {rest.length > 0 && <div><dd><small title={[...never, ...failed].map((m) => m.name).join(", ")}>{rest.join(" · ")}</small></dd></div>}
    </dl>
  );
}

function Way({ way, pool, gear, catalog, member, onOpen }: { way: ClearWay; pool: ClearPool; gear: number; catalog: PairCatalog; member: ImportedMember | null; onOpen: () => void }) {
  const attacks = way.attacks.map((i) => pool.attacks[i]!), chance = overall(way), enough = chance >= CLEARS;
  const names = attacks.map((a) => a.name).join(" → ");
  return (
    <button type="button" className="clear-way" title={names} onClick={onOpen}>
      <span className="badge">{attacks.map((a) => a.tickets).join("-")}</span>
      <span className="clear-teams">{attacks.map((a, i) => <TeamPreview key={i} team={a.pairIds} catalog={catalog} />)}</span>
      <span className="clear-needs">
        <span className={`clear-badge verdict-${enough ? "clears" : "maybe"}`}>{!enough && way.gear !== null ? `With ${way.gear}% gear` : chance > 0.995 ? "Clears" : `Clears ${percent(chance)}`}</span>
        {enough && way.gear !== null && attacks.some((a) => !a.reported) && <small>{way.gear === 0 ? "No gear needed" : `Needs ${way.gear}% gear`}</small>}
        {!enough && way.gear !== null && <small>{percent(chance)} with {gear}%</small>}
        {way.luck.length > 0 && <small title={way.luck.join("\n")}>Counts on {way.luck.length === 1 ? "a lucky effect" : `${way.luck.length} lucky effects`}{way.odds === null ? "" : `, ${percent(way.odds)} likely`}{way.withoutLuck === null ? "" : `. ${percent(way.withoutLuck)} without`}</small>}
      </span>
      <span className="clear-names">{attacks.map((a, i) => <small key={i}>{a.name}{a.reported && `, ${formatDamage(a.reported.damage.center)} center, ${formatDamage(a.reported.damage.side)} each side`}{member && <> (<BuiltTeam builds={a.pairIds.map((id) => { const own = member.pairs.find((p) => p.pairId === id); return own ? buildLabel(own) : "–"; })} pairIds={a.pairIds} catalog={catalog} between=", " />)</>}</small>)}</span>
    </button>
  );
}
