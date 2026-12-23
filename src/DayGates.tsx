import { describeGate, type DayStatus, type Schedule, type ScheduleProblem } from "./lib/battle-plan";
import { describeRelease, type TicketRules } from "../shared/ticket-rules.mjs";
import type { GymChallenge } from "./types";

/**
 * How far each leader gets per event day on the planned attempts and the tickets members have,
 * and what stops it going further. Days are automatic (a day set on an attempt is a floor).
 * The leader furthest behind each day is highlighted: it's what holds the gym back.
 * With a goal circuit, tentative circuits after it get their own table (leftover tickets only).
 */
export function DayGates({ challenge, schedule, rules, problems, availabilityError, currentDay, memberName, onSelect }: {
  challenge: GymChallenge;
  schedule: Schedule;
  rules: TicketRules;
  /** Attempts availability or the daily limit gets in the way of. */
  problems: ScheduleProblem[];
  availabilityError: boolean;
  currentDay: number | null;
  memberName: (id: string) => string;
  onSelect: (slot: number, circuit: number) => void;
}) {
  const name = (slot: number) => challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ?? `Leader ${slot}`;
  if (!schedule.timeline.length) return null;
  const goal = schedule.goalCircuit;
  const table = (timeline: DayStatus[], tentative: boolean) => (
      <div className="catalog-table-wrap">
        <table className={`data-table day-gates-table${tentative ? " tentative" : ""}`}>
          <thead>
            <tr><th>Day</th>{timeline[0].leaders.map((l) => <th key={l.slot}>{name(l.slot)}</th>)}</tr>
          </thead>
          <tbody>
            {timeline.map((d) => {
              const open = d.leaders.filter((l) => l.gate);
              const behind = open.length ? Math.min(...open.map((l) => l.through ?? 0)) : null;
              return (
                <tr key={d.day} className={currentDay === d.day ? "today" : ""}>
                  <th scope="row">Day {d.day}{currentDay === d.day ? <small>today</small> : null}</th>
                  {d.leaders.map((l) => (
                    <td key={l.slot} className={l.gate && (l.through ?? 0) === behind ? "gating" : l.gate ? "" : "done"}>
                      <button type="button" className="link-button inline" onClick={() => onSelect(l.slot, l.gate?.circuit ?? l.through ?? 1)}>
                        {l.through ? `C${l.through}` : "—"}
                      </button>
                      <small>{l.gate ? describeGate(l.gate, memberName).replace(/^C\d+: /, `C${l.gate.circuit} · `) : tentative && !l.through ? "nothing tentative planned" : "plan done"}</small>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
  );
  return (
    <section className="day-gates">
      <h3>Day by day{goal ? ` · goal C${goal}` : ""}</h3>
      <p className="helper">
        Attempts without a day go on the earliest day their player has the tickets ({describeRelease(rules.release)}) and is available, in circuit order.
        {rules.attacksPerDay !== null ? ` Each player gets at most ${rules.attacksPerDay} attacks a day, setup runs included (change it in Event settings).` : ""}
        {rules.release === "all" ? " A circuit opens for everyone once every leader's earlier planned circuits are done." : ""} Each cell is the last circuit
        whose planned attempts are done by the end of that day, and what stops the next one. The leader furthest behind each day is highlighted.
      </p>
      {availabilityError ? <p className="helper" role="status">Players' availability couldn't be loaded, so these days ignore it.</p> : null}
      {problems.length ? (
        <div className="day-gates-problems" role="status">
          <strong>Scheduling conflicts</strong>
          <ul>
            {problems.map(({ cell, attempt, day, cause }) => (
              <li key={attempt.id}>
                <button type="button" className="link-button inline" onClick={() => onSelect(cell.leaderSlot, cell.circuit)}>
                  {name(cell.leaderSlot)} C{cell.circuit}
                </button>{" "}
                · {memberName(attempt.memberId)} ({attempt.tickets}t):{" "}
                {day === null
                  ? `${cause === "limit" ? "no day left within the daily attack limit" : "no suitable day"}. Later attempts ${rules.release === "all" ? "on later circuits" : "for this leader"} wait for it.`
                  : `set for day ${day}, when they ${cause === "limit" ? "already have their attacks for the day" : "aren't available"}.`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {table(schedule.timeline, false)}
      {goal && schedule.tentativeTimeline?.length ? (
        <>
          <h3>Tentative circuits (after C{goal})</h3>
          <p className="helper">
            Scheduled only with the tickets left after the goal: a leader starts them the day its goal circuits are done.
            "—" means no tentative circuit is done yet.
          </p>
          {table(schedule.tentativeTimeline, true)}
        </>
      ) : null}
    </section>
  );
}
