// A member's own attacks still to do, first thing on the Battle Plan on phones.
import { dayLabel, pendingBattleAttempts, type BattlePlan, type BattleReport, type Schedule } from "./lib/battle-plan";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, PairCatalog } from "./types";

const FIRST = 3;

export function MyAttacks({ mySlug, challenge, plan, reports, schedule, catalog, openCircuit, onSelect, onAll }: {
  mySlug: string; challenge: GymChallenge; plan: BattlePlan; reports: BattleReport[]; schedule: Schedule; catalog: PairCatalog;
  /** The circuit the gym is on: later ones aren't open yet. */ openCircuit: number;
  onSelect: (slot: number, circuit: number) => void; onAll: () => void;
}) {
  const mine = pendingBattleAttempts(plan, reports).filter(({ attempt }) => attempt.memberId === mySlug)
    .sort((a, b) => a.cell.circuit - b.cell.circuit || a.cell.leaderSlot - b.cell.leaderSlot);
  if (!mine.length) return null;
  const tickets = mine.reduce((sum, { attempt }) => sum + attempt.tickets, 0);
  return (
    <section className="panel my-attacks">
      <header><h2>Your attacks</h2><small>{mine.length} to do · {tickets} {tickets === 1 ? "ticket" : "tickets"}</small></header>
      <ul>
        {mine.slice(0, FIRST).map(({ cell, attempt }) => {
          const leader = challenge.leaders.find((l) => l.slotNumber === cell.leaderSlot);
          // Attempts planned before this one and not reported yet.
          const at = cell.attempts.findIndex((a) => a.id === attempt.id);
          const waits = cell.attempts.slice(0, at).some((a) => !reports.some((r) => r.attemptId === a.id && r.status !== "void"));
          return (
            <li key={attempt.id}>
              <button type="button" onClick={() => onSelect(cell.leaderSlot, cell.circuit)}>
                <strong>{leader?.leaderName ?? `Leader ${cell.leaderSlot}`} C{cell.circuit}</strong>
                <span>{attempt.purpose === "setup" ? "Setup" : "Attack"} · {attempt.tickets} {attempt.tickets === 1 ? "ticket" : "tickets"}</span>
                <TeamPreview team={attempt.team} catalog={catalog} />
                <small>{cell.circuit > openCircuit ? `Opens after C${cell.circuit - 1}` : waits ? "After the attack before yours" : `Ready, ${dayLabel(attempt, schedule).replace(" (auto)", "")}`}</small>
              </button>
            </li>
          );
        })}
      </ul>
      {mine.length > FIRST && <button className="link-button" type="button" onClick={onAll}>All {mine.length}</button>}
    </section>
  );
}
