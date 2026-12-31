// "Use leftover tickets" in Players & Tickets (src/lib/leftover-tickets.ts). Advice only: Add puts one attack in the draft.
import { DevNote } from "./DevNote";
import { useMemo, useState } from "react";
import type { PairCatalog } from "./types";
import { describeUnfit } from "./lib/battle-plan";
import { formatDamage } from "./lib/damage-log";
import { leftoverTickets, type LeftoverInput, type LeftoverMember, type LeftoverUse } from "./lib/leftover-tickets";
import { damageValueText, damageValueTitle } from "./lib/team-planning";
import { BuiltTeam } from "./Built";
import { TeamPreview } from "./TeamPreview";

const idleText: Record<NonNullable<LeftoverMember["reason"]>, string> = {
  away: "they have no available day left",
  "no-team": "none of their saved teams with a damage figure helps what is left",
  covered: "with these suggestions, every battle shown is likely to clear; show more circuits to plan further",
};

export function LeftoverTicketsPanel({ input, unplanned, playerFilter, catalog, memberName, leaderName, disabled, onAdd, onSelect }: {
  input: Omit<LeftoverInput, "catalog">;
  /** Tickets with no planned use over all members, for the heading. */
  unplanned: number;
  playerFilter: string;
  catalog: PairCatalog;
  memberName: (id: string) => string;
  leaderName: (slot: number) => string;
  disabled: boolean;
  onAdd: (use: LeftoverUse) => void;
  onSelect: (slot: number, circuit: number) => void;
}) {
  const [open, setOpen] = useState(false);
  // Only worked out while the panel is open; follows the draft as it is edited.
  const all = useMemo(() => (open ? leftoverTickets({ ...input, catalog: catalog.byId }) : []), [open, input, catalog]);
  const members = all.filter((m) => !playerFilter || m.memberId === playerFilter);
  const tickets = (n: number) => `${n} ticket${n === 1 ? "" : "s"}`;

  const row = (use: LeftoverUse, first: boolean) => {
    const battle = `${leaderName(use.leaderSlot)} C${use.circuit}`;
    return (
      <div className="suggestion-row" key={`${use.leaderSlot}:${use.circuit}:${use.unplanned}`}>
        <TeamPreview team={use.pairIds} catalog={catalog} />
        <div className="suggestion-text">
          <p>
            <button type="button" className="link-button inline" onClick={() => onSelect(use.leaderSlot, use.circuit)}>{battle}</button> · {use.team.name} · {tickets(use.tickets)}{" "}
            <span className={`clear-badge ${use.group === "finishes" ? (use.tight ? "tight" : "likely") : ""}`}>
              {use.group === "finishes" ? (use.tight ? "Finishes, tight" : "Likely finishes") : "Helps"}
            </span>
          </p>
          <small>{damageValueText(use.damage, formatDamage)} · {damageValueTitle(use.damage)}</small>
          <small>
            Builds <BuiltTeam builds={use.builds} pairIds={use.pairIds} catalog={catalog} />{use.role && ` · ${use.role.text}`}
            {use.scheduled && (use.scheduled.day === null
              ? <span className="suggestion-over"> · {describeUnfit(use.scheduled)}</span>
              : <> · day {use.scheduled.day}{(use.scheduled.overLimit || use.scheduled.away) && <span className="suggestion-over"> ({use.scheduled.away ? "not available" : "over the daily limit"})</span>}</>)}
          </small>
          {use.uncertain && <small className="suggestion-over">A planned attack here has no damage figure, so the battle may need less.</small>}
        </div>
        {/* Later uses count on the earlier ones, so they are added in order. */}
        {first && <button className="ghost-button" type="button" disabled={disabled} aria-label={`Add ${memberName(use.memberId)} to ${battle}`} onClick={() => onAdd(use)}>Add</button>}
      </div>
    );
  };

  return (
    <details className="subpanel attack-suggestions" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Use leftover tickets ({unplanned} unplanned)</summary>
      <p className="helper">The best use left for each member's tickets. Suggestions count on each other, so add them from the top.</p>
      <DevNote>
        The best remaining use for each member's unplanned tickets, lowest circuit first. Suggestions count on each other, so two members aren't sent
        to finish the same battle; a "finishes" tag relies on the others too. They are worked out again after each Add. Damage is a rough average. Opening-lineup battles are left to their crew.
        Players are preferred where their role fits. For players without one, weaker rosters are preferred on early circuits and stronger ones on late circuits (roster 1 is the strongest).
      </DevNote>
      {open && !members.length && <p className="helper">No unplanned tickets.</p>}
      <div className="suggestion-list">
        {members.map((m) => (
          <div key={m.memberId} className="leftover-member">
            <p><strong>{memberName(m.memberId)}</strong> · {tickets(m.unplanned)} unplanned{m.uses[0] && ` · roster ${m.uses[0].roster.rank} of ${m.uses[0].roster.of}`}</p>
            {m.uses[0] && row(m.uses[0], true)}
            {m.uses.length > 1 && (
              <details className="suggestion-others">
                <summary>Then {m.uses.length - 1} more</summary>
                {m.uses.slice(1).map((u) => row(u, false))}
              </details>
            )}
            {m.idle > 0 && (
              <small>
                {tickets(m.idle)} without a use: {idleText[m.reason!]}.
                {m.untested && ` They could try ${m.untested.team.name} on ${leaderName(m.untested.leaderSlot)} C${m.untested.circuit}, which has no damage figure.`}
              </small>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
