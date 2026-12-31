// "Suggest an attack" for the selected battle (src/lib/attack-suggestions.ts). Advice only: Add puts the attack in the draft.
import { DevNote } from "./DevNote";
import { useMemo, useState } from "react";
import type { PairCatalog } from "./types";
import { formatDamage } from "./lib/damage-log";
import { suggestAttacks, type AttackSuggestion, type AttackSuggestionInput, type UnknownTeam } from "./lib/attack-suggestions";
import { damageValueText, damageValueTitle, type TeamTemplate, type TicketCount } from "./lib/team-planning";
import { BuiltTeam } from "./Built";
import { TeamPreview } from "./TeamPreview";

const TOP = 8;
type Pick = { memberId: string; tickets: TicketCount; pairIds: string[] };

export function AttackSuggestionsPanel({ input, slot, circuit, catalog, memberName, disabled, onAdd }: {
  input: Omit<AttackSuggestionInput, "catalog">;
  slot: number;
  circuit: number;
  catalog: PairCatalog;
  memberName: (id: string) => string;
  /** The draft can't take another attempt right now. */
  disabled: boolean;
  onAdd: (pick: Pick, team: TeamTemplate) => void;
}) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  // Only worked out while the panel is open; follows the draft as it is edited.
  const result = useMemo(() => (open ? suggestAttacks({ ...input, catalog: catalog.byId }, slot, circuit) : null), [open, input, catalog, slot, circuit]);
  const copies = result?.copies ?? [];
  const tickets = (n: number) => `${n} ticket${n === 1 ? "" : "s"}`;

  const row = (s: AttackSuggestion, main: boolean) => {
    const total = s.tickets * (copies.length + 1);
    return (
      <div className="suggestion-row" key={`${s.memberId}:${s.pairIds.join(",")}`}>
        <TeamPreview team={s.pairIds} catalog={catalog} />
        <div className="suggestion-text">
          <p>
            {main && <strong>{memberName(s.memberId)} · </strong>}
            {s.team.name} · {tickets(s.tickets)}{" "}
            <span className={`clear-badge ${s.group === "finishes" ? (s.tight ? "tight" : "likely") : ""}`}>
              {s.group === "finishes" ? (s.tight ? "Finishes, tight" : "Likely finishes") : "Helps"}
            </span>
          </p>
          <small>{damageValueText(s.damage, formatDamage)} · {damageValueTitle(s.damage)}</small>
          {s.own && <small>Own runs ({s.own.runs}): {formatDamage(s.own.center)} center · {formatDamage(s.own.side)} sides</small>}
          <small>
            Builds <BuiltTeam builds={s.builds} pairIds={s.pairIds} catalog={catalog} /> · {tickets(s.unplanned)} unplanned · {s.role ? s.role.text : `roster ${s.roster.rank} of ${s.roster.of}`}
            {copies.length > 0 && <span className={total > s.unplanned ? "suggestion-over" : undefined}> · {total} if also copied to later circuits</span>}
          </small>
        </div>
        <button className="ghost-button" type="button" disabled={disabled} aria-label={`Add ${memberName(s.memberId)} with ${s.team.name}`} onClick={() => onAdd(s, s.team)}>Add</button>
      </div>
    );
  };

  return (
    <details className="subpanel attack-suggestions" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Suggest an attack</summary>
      {result && result.state !== "open" && (
        <p className="helper">{result.state === "cleared" ? "This battle is cleared." : "The planned attacks are already likely to clear this battle."}</p>
      )}
      {result?.state === "open" && (<>
        <DevNote>
          Each member's best saved team for what this battle still needs. Damage is a rough average, so close figures count as equal and the
          member with more unplanned tickets comes first. Players move up where their role fits and down elsewhere. For players without one, weaker rosters move up on
          early circuits and stronger ones on late circuits (roster 1 is the strongest).
        </DevNote>
        {copies.length > 0 && <p className="helper">Filling later circuits would copy this battle to C{copies.join(", C")}.</p>}
        {!result.members.length && !result.unknown.length && <p className="helper">No member with tickets left can field a saved attack team that fits this battle.</p>}
        <div className="suggestion-list">
          {(all ? result.members : result.members.slice(0, TOP)).map((m) => (
            <div key={m.best.memberId}>
              {row(m.best, true)}
              {m.others.length > 0 && (
                <details className="suggestion-others">
                  <summary>{m.others.length} other team{m.others.length === 1 ? "" : "s"} for {memberName(m.best.memberId)}</summary>
                  {m.others.map((s) => row(s, false))}
                </details>
              )}
            </div>
          ))}
        </div>
        {result.members.length > TOP && (
          <button className="ghost-button" type="button" onClick={() => setAll(!all)}>{all ? `Show the top ${TOP}` : `Show all ${result.members.length} members`}</button>
        )}
        {result.unknown.length > 0 && (<>
          <h4>No damage figure yet</h4>
          <div className="suggestion-list">
            {result.unknown.map((u) => <UnknownRow key={u.team.id} entry={u} catalog={catalog} memberName={memberName} disabled={disabled} onAdd={onAdd} />)}
          </div>
        </>)}
      </>)}
    </details>
  );
}

function UnknownRow({ entry, catalog, memberName, disabled, onAdd }: {
  entry: UnknownTeam; catalog: PairCatalog; memberName: (id: string) => string; disabled: boolean; onAdd: (pick: Pick, team: TeamTemplate) => void;
}) {
  const [memberId, setMemberId] = useState("");
  const chosen = entry.members.find((m) => m.memberId === memberId) ?? entry.members[0]!;
  return (
    <div className="suggestion-row">
      <TeamPreview team={chosen.pairIds} catalog={catalog} />
      <div className="suggestion-text">
        <p><strong>{entry.team.name}</strong> · {chosen.tickets} ticket{chosen.tickets === 1 ? "" : "s"}</p>
        <select aria-label={`Member for ${entry.team.name}`} value={chosen.memberId} onChange={(e) => setMemberId(e.target.value)}>
          {entry.members.map((m) => <option key={m.memberId} value={m.memberId}>{memberName(m.memberId)} · {m.builds.join(" / ")} · {m.unplanned} unplanned</option>)}
        </select>
        {entry.related.length
          ? entry.related.slice(0, 3).map((r) => (
            <small key={r.team.id}>Related: {r.team.name} ({r.sharedPairs} shared pairs), {r.tickets}t: {damageValueText(r.damage, formatDamage)} · {damageValueTitle(r.damage)}</small>
          ))
          : <small>No related team with a figure.</small>}
      </div>
      <button className="ghost-button" type="button" disabled={disabled} aria-label={`Add ${memberName(chosen.memberId)} with ${entry.team.name}`} onClick={() => onAdd(chosen, entry.team)}>Add</button>
    </div>
  );
}
