// A member's own attacks still to do, first thing on the Battle Plan on phones.
import { dayLabel, type BattlePlan, type BattleReport, type Schedule } from "./lib/battle-plan";
import { myAttacks } from "./lib/my-attacks";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, PairCatalog } from "./types";

const FIRST = 3;

export function MyAttacks({ mySlug, challenge, plan, reports, schedule, catalog, openCircuit, onSelect, onAll }: {
  mySlug: string; challenge: GymChallenge; plan: BattlePlan; reports: BattleReport[]; schedule: Schedule; catalog: PairCatalog;
  /** The circuit the gym is on: later ones aren't open yet. */ openCircuit: number;
  onSelect: (slot: number, circuit: number) => void; onAll: () => void;
}) {
  const mine = myAttacks(plan, reports, mySlug, openCircuit);
  if (!mine.length) return null;
  const tickets = mine.reduce((sum, { attempt }) => sum + attempt.tickets, 0);
  return (
    <section className="panel my-attacks">
      <header><h2>Your attacks</h2><small>{mine.length} to do · {tickets} {tickets === 1 ? "ticket" : "tickets"}</small></header>
      <ul>
        {mine.slice(0, FIRST).map(({ leaderSlot, circuit, attempt, state, tentative }) => (
          <li key={attempt.id}>
            <button type="button" className={state} onClick={() => onSelect(leaderSlot, circuit)}>
              <strong>{challenge.leaders.find((l) => l.slotNumber === leaderSlot)?.leaderName ?? `Leader ${leaderSlot}`} C{circuit}</strong>
              <span>{attempt.purpose === "setup" ? "Setup" : "Attack"} · {attempt.tickets} {attempt.tickets === 1 ? "ticket" : "tickets"}{tentative ? " · tentative" : ""}</span>
              <TeamPreview team={attempt.team} catalog={catalog} />
              <small>{state === "closed" ? `Opens after C${circuit - 1}` : state === "waits" ? "After the attack before yours" : `Ready, ${dayLabel(attempt, schedule).replace(" (auto)", "")}`}</small>
            </button>
          </li>
        ))}
      </ul>
      {mine.length > FIRST && <button className="link-button" type="button" onClick={onAll}>All {mine.length}</button>}
    </section>
  );
}
