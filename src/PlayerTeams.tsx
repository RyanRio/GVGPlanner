// One player's saved teams, coloured by how far their pairs are built (rules: lib/player-teams.ts).
import { DevNote } from "./DevNote";
import { GuestBadge } from "./GuestBadge";
import { useMemo, useState } from "react";
import { shortLabel } from "./lib/pair-label";
import { groupByType, INVESTMENT_TIERS, playerTeams, tierLabels, type InvestmentTier, type PairInvestment, type PlayerTeam } from "./lib/player-teams";
import type { TeamTemplate } from "./lib/team-planning";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

type Shown = InvestmentTier | "missing";
const SHOWN: Shown[] = [...INVESTMENT_TIERS, "missing"];
const labels: Record<Shown, string> = { ...tierLabels, missing: "Missing one pair" };
const meanings: Record<Shown, string> = {
  max: "Every pair is at the highest move level that matters for its scout type",
  ready: "Every pair is where the gym wants it; Master, Arc and Poké Fair pairs can still go to 5/5",
  partial: "At least one pair is halfway: 2/5 for Master, Arc and Poké Fair, 5/5 to 9/10 for EX Fair",
  low: "At least one pair is below that",
  missing: "Owns every pair but one",
};
const shownAs = (t: PlayerTeam): Shown => t.tier ?? "missing";

export function PlayerTeams({ templates, members, catalog, challenge, memberId, onMember }: {
  templates: TeamTemplate[];
  members: ImportedMember[];
  catalog: PairCatalog;
  challenge: GymChallenge;
  memberId: string | null;
  onMember: (id: string) => void;
}) {
  const [shown, setShown] = useState<Set<Shown>>(() => new Set(INVESTMENT_TIERS));
  const [otherTypes, setOtherTypes] = useState(false);
  const sorted = useMemo(() => [...members].sort((a, b) => a.displayName.localeCompare(b.displayName)), [members]);
  const member = sorted.find((m) => m.id === memberId) ?? sorted[0];
  const groups = useMemo(() => {
    const all = member ? groupByType(playerTeams(templates, member, catalog.byId, challenge), challenge) : [];
    const inChallenge = new Set(challenge.leaders.map((l) => l.weaknessType));
    return all.map((g) => ({ ...g, extra: g.type !== null && !inChallenge.has(g.type) }));
  }, [templates, member, catalog, challenge]);
  if (!member) return <p className="empty-state">No rosters yet. Add one on the Roster page.</p>;
  if (!templates.length) return <p className="empty-state">Create teams first; this page shows how well each player has built them.</p>;

  const visible = groups.filter((g) => otherTypes || !g.extra);
  // A team for two types is in two groups but counts once.
  const counted = new Map(visible.flatMap((g) => g.teams).map((t) => [t.team.id, shownAs(t)]));
  const count = (key: Shown) => [...counted.values()].filter((v) => v === key).length;
  const toggle = (key: Shown) => setShown((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next; });

  return (
    <div className="step-body player-teams">
      <div className="player-teams-bar">
        <label className="field"><span>Player</span>
          <select value={member.id} onChange={(e) => onMember(e.target.value)}>{sorted.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
        </label>
        <div className="chip-row" role="group" aria-label="Investment to show">
          {SHOWN.map((key) => (
            <button key={key} type="button" className={`chip tier-chip ${shown.has(key) ? "on" : ""}`} aria-pressed={shown.has(key)} title={meanings[key]} onClick={() => toggle(key)}>
              <span className={`tier-dot tier-${key}`} aria-hidden="true" />{labels[key]} · {count(key)}
            </button>
          ))}
        </div>
        {groups.some((g) => g.extra) && <label className="inline-check"><input type="checkbox" checked={otherTypes} onChange={(e) => setOtherTypes(e.target.checked)} />Also types not in {challenge.name}</label>}
      </div>
      {visible.map((group) => {
        const teams = group.teams.filter((t) => shown.has(shownAs(t)));
        const hidden = group.teams.length - teams.length;
        return (
          <section key={group.key} className="player-type">
            <h3>{group.type ?? "Any type"}{group.leaders.length > 0 && <small>{group.leaders.join(", ")}</small>}</h3>
            {teams.length > 0 && <ul className="player-team-grid">{teams.map((t) => <TeamRow key={t.team.id} entry={t} catalog={catalog} />)}</ul>}
            {!teams.length && <p className="helper">{hidden ? `${hidden} team${hidden === 1 ? "" : "s"} hidden by the filter above.` : `${member.displayName} has no saved team here, not even with one pair missing.`}</p>}
          </section>
        );
      })}
      <p className="helper">A team takes the color of its least built pair. An arrow shows the level a pair still needs.</p>
      <DevNote>
        Maxed is 3/5 for most pairs, 5/5 for Master, Arc and Poké Fair (Ready from 3/5), and 10/5 for EX Fair.
        EX and EX role are assumed. Where a player owns an alternate that is built further, that one is shown.
      </DevNote>
    </div>
  );
}

function TeamRow({ entry, catalog }: { entry: PlayerTeam; catalog: PairCatalog }) {
  const { team, pairs } = entry;
  const key = shownAs(entry);
  return (
    <li className={`player-team tier-${key}`}>
      <header>
        <strong>{team.name}</strong><GuestBadge name={team.guestName} />
        {team.purpose !== "attack" && <span className="purpose-chip setup">{team.purpose}</span>}
        <span className={`tier-badge tier-${key}`} title={meanings[key]}>{labels[key]}</span>
      </header>
      <div className="team-slots-row">
        {pairs.map((pair, i) => {
          const id = pair?.pairId ?? team.slots[i]!.pairId, info = catalog.byId.get(id);
          return (
            <span key={i} className={`slot-chip ${pair ? "" : "not-owned"}`} title={`${info?.label ?? id}\n${pair ? pairNote(pair) : "Not owned"}`}>
              <TeamPreview team={[id]} catalog={catalog} />
              <small>{shortLabel(info, id)}</small>
              <span className={`tier-badge tier-${pair?.tier ?? "missing"}`}>{pair ? `${pair.level}/5${pair.level < pair.wantedLevel ? ` → ${pair.wantedLevel}/5` : ""}` : "Not owned"}</span>
            </span>
          );
        })}
      </div>
    </li>
  );
}

function pairNote(pair: PairInvestment) {
  if (pair.tier === "max") return `${pair.level}/5: maxed`;
  return `${pair.level}/5: ${pair.tier === "ready" ? "ready, " : ""}maxed at ${pair.maxLevel}/5`;
}
