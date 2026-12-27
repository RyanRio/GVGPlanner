// Builds & Damage › Rotations › Clear table: for each circuit of a leader, the cheapest ways to clear it with the rotations of this Gym
// Battle, and what each of them needs (lib/clear-table.ts).
import { useMemo, useState } from "react";
import { percent } from "./lib/attack-chain";
import { newAttempt, type BattleAttempt } from "./lib/battle-plan";
import { withRotation } from "./lib/attempt-play";
import { parameterChoices, parameterName } from "./lib/battle-parameters";
import { MOST_GEAR } from "./lib/chain-gear";
import { circuitsText, CLEARS, MOST_TICKETS, overall, type Cheers, type ClearPool, type ClearSettings, type ClearWay } from "./lib/clear-table";
import { LOW_LEVEL, useClearTable, type ClearLine } from "./lib/clear-table-runs";
import type { ChainSources } from "./lib/play-chain";
import { DevNote } from "./DevNote";
import { count } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, PairCatalog } from "./types";

const GEAR = [0, 15, 30, 36, MOST_GEAR];
/** Ways shown at once per circuit; the others open below them. */
const FIRST = 2;
let last: ClearSettings = { gear: 30, cheers: "none", level: 5 };

export function ClearTable({ sources, challenge, slot, onSlot, catalog, onOpen }: {
  /** Of the leader; null until everything is loaded. Keeps its identity while nothing changed. */ sources: ChainSources | null;
  challenge: GymChallenge; slot: number; onSlot: (slot: number) => void; catalog: PairCatalog;
  onOpen: (attempts: BattleAttempt[], circuit: number) => void;
}) {
  const [settings, setSettings] = useState(last);
  const change = (patch: Partial<ClearSettings>) => setSettings((s) => (last = { ...s, ...patch }));
  const { pool, lines, left, error } = useClearTable(sources, slot, settings);
  const parameters = useMemo(() => parameterChoices(sources?.exported.battles ?? []), [sources]);
  const open = (way: ClearWay, circuit: number) => onOpen(way.attacks.flatMap((i, n) => {
    const option = sources?.options.find((o) => o.key === pool?.attacks[i]?.key), cheer = settings.cheers === "all" || (settings.cheers === "last" && n === way.attacks.length - 1);
    if (!option) return [];
    const attempt = withRotation(newAttempt(), option);
    return [{ ...attempt, play: { ...attempt.play, cheer } }];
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
        <label className="field"><span>Move level</span>
          <select value={settings.level} onChange={(e) => change({ level: Number(e.target.value) as ClearSettings["level"] })}>{[5, 4, 3].map((l) => <option key={l} value={l}>{l}/5</option>)}</select></label>
      </div>
      <DevNote>Only saved rotations of this leader are combined, each as often as it helps, by different players. The search goes ticket by ticket and builds on the best few orders, so it can miss a cheaper one. A way clears from {percent(CLEARS)} on, lucky effects counted by how likely they are. Whether the team survives isn't checked. Below 5/5 every pair has that move level and the gym's builds cut to it.</DevNote>
      {error && <p className="warning" role="alert">{error}</p>}
      <p className="helper" role="status">{left > 0 ? "Working it out…" : pool && !pool.attacks.length ? "No rotations with moves for this leader yet." : ""}</p>
      <ol className="clear-lines">
        {lines.map((line) => <Line key={line.circuits.join()} line={line} pool={pool} settings={settings} catalog={catalog} onOpen={(way) => open(way, line.circuits[0]!)} />)}
      </ol>
    </div>
  );
}

function Line({ line: { circuits, row, low }, pool, settings, catalog, onOpen }: { line: ClearLine; pool: ClearPool | null; settings: ClearSettings; catalog: PairCatalog; onOpen: (way: ClearWay) => void }) {
  const [all, setAll] = useState(false), done = row && "ways" in row ? row : null;
  // The best one that clears as set comes first, then what one ticket fewer would take.
  const best = done?.ways.find((w) => overall(w) >= CLEARS), ways = done ? [...(best ? [best] : []), ...done.ways.filter((w) => w !== best)] : [], shown = all ? ways : ways.slice(0, FIRST);
  return (
    <li className="clear-line">
      <header>
        <h4>{circuitsText(circuits)}</h4>
        <strong>{!row ? "…" : done ? (done.tickets === null ? `Not with ${count(MOST_TICKETS, "ticket")}` : count(done.tickets, "ticket")) : ""}</strong>
        {done && settings.level !== LOW_LEVEL && low !== undefined && <small>{low === null ? `Not at ${LOW_LEVEL}/5` : low === done.tickets ? `Same at ${LOW_LEVEL}/5` : `${low} at ${LOW_LEVEL}/5`}</small>}
      </header>
      {row && "error" in row && <p className="rot-row-error">{row.error}</p>}
      {pool && ways.length > 0 && <ul>{shown.map((way) => <li key={way.attacks.join()}><Way way={way} pool={pool} gear={settings.gear} catalog={catalog} onOpen={() => onOpen(way)} /></li>)}</ul>}
      {ways.length > FIRST && <button type="button" className="ghost-button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${ways.length - FIRST} more`}</button>}
    </li>
  );
}

function Way({ way, pool, gear, catalog, onOpen }: { way: ClearWay; pool: ClearPool; gear: number; catalog: PairCatalog; onOpen: () => void }) {
  const attacks = way.attacks.map((i) => pool.attacks[i]!), chance = overall(way), enough = chance >= CLEARS;
  const names = attacks.map((a) => a.name).join(" → ");
  return (
    <button type="button" className="clear-way" title={names} onClick={onOpen}>
      <span className="badge">{attacks.map((a) => a.tickets).join("-")}</span>
      <span className="clear-teams">{attacks.map((a, i) => <TeamPreview key={i} team={a.pairIds} catalog={catalog} />)}</span>
      <span className="clear-needs">
        <span className={`clear-badge verdict-${enough ? "clears" : "maybe"}`}>{!enough && way.gear !== null ? `With ${way.gear}% gear` : chance > 0.995 ? "Clears" : `Clears ${percent(chance)}`}</span>
        {enough && way.gear !== null && <small>{way.gear === 0 ? "No gear needed" : `Needs ${way.gear}% gear`}</small>}
        {!enough && way.gear !== null && <small>{percent(chance)} with {gear}%</small>}
        {way.luck.length > 0 && <small title={way.luck.join("\n")}>Counts on {way.luck.length === 1 ? "a lucky effect" : `${way.luck.length} lucky effects`}{way.odds === null ? "" : `, ${percent(way.odds)} likely`}{way.withoutLuck === null ? "" : `. ${percent(way.withoutLuck)} without`}</small>}
      </span>
      <span className="clear-names">{attacks.map((a, i) => <small key={i}>{a.name}</small>)}</span>
    </button>
  );
}
