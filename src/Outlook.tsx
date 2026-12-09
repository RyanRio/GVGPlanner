import { useMemo } from "react";
import { battleRuleKey, type BattlePlan, type BattleReport } from "./lib/battle-plan";
import { formatDamage, positions } from "./lib/damage-log";
import { buildOutlook, type OutlookRun } from "./lib/outlook";
import type { TeamTemplate } from "./lib/team-planning";
import { savedTeamFor } from "../shared/damage-chain.mjs";
import { shortRuleLabel } from "../shared/battle-rule.mjs";
import type { GymChallenge, ImportedMember } from "./types";

// Pokémon type colours for leader lanes (the type the gym attacks with). Dark text on light hues.
const TYPE_COLOURS: Record<string, [string, boolean]> = {
  Normal: ["#9a9a6e", false], Fire: ["#e8722a", false], Water: ["#4f7fe0", false], Electric: ["#e6b800", true],
  Grass: ["#5fa83a", false], Ice: ["#6cc4c0", true], Fighting: ["#c22e28", false], Poison: ["#9b3e9b", false],
  Ground: ["#c39a3c", false], Flying: ["#8c78e0", false], Psychic: ["#e8507f", false], Bug: ["#8fa312", false],
  Rock: ["#a8932b", false], Ghost: ["#735797", false], Dragon: ["#6a3ef0", false], Dark: ["#6b5446", false],
  Steel: ["#8d8da8", false], Fairy: ["#d4789e", false],
};
const typeStyle = (type: string) => {
  const [bg, dark] = TYPE_COLOURS[type] ?? ["#7b7b7b", false];
  return { "--type": bg, "--type-ink": dark ? "#1d1a00" : "#ffffff" } as React.CSSProperties;
};
const ruleText = (key: string) => shortRuleLabel(key).split(";")[0].trim() || "No rule";

export function Outlook({
  challenge,
  plan,
  reports,
  members,
  templates,
}: {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  templates: TeamTemplate[];
}) {
  const outlook = useMemo(
    () => buildOutlook(challenge, plan, reports, members.map((m) => m.id), (c, s) => battleRuleKey(challenge, c, s)),
    [challenge, plan, reports, members],
  );
  const name = (id: string) => members.find((m) => m.id === id)?.displayName ?? (id || "Unassigned");
  const leaderOf = (slot: number) => challenge.leaders.find((l) => l.slotNumber === slot)!;
  const teamName = (run: OutlookRun) =>
    (run.team.length ? savedTeamFor(run.team, run.purpose, templates)?.name : null) ?? run.notes ?? "";
  const { gate, next } = outlook;

  if (gate === null)
    return <section className="panel"><h3>Every planned circuit is cleared</h3><p className="helper">Nothing left to plan for this event.</p></section>;

  const openLeft = outlook.open.filter((b) => !b.cleared);
  const laneMax = Math.max(1, ...outlook.lanes.map((l) => l.planned));
  const maxLane = Math.max(1, ...outlook.lanes.map((l) => Math.max(l.planned, l.pace?.expected ?? 0)));
  const chip = (run: OutlookRun, type: string) => (
    <span key={run.id} className={`outlook-chip ${run.purpose}${run.reported ? " done" : ""}${run.inProgress ? " live" : ""}`}
      style={{ ...typeStyle(type), flexGrow: run.tickets }} title={[name(run.memberId), `${run.purpose} ${run.tickets}t`, teamName(run)].filter(Boolean).join(" · ")}>
      <strong>{name(run.memberId)}</strong>
      <small>{run.purpose === "setup" ? "setup " : ""}{run.tickets}t{run.inProgress ? " · live" : run.reported ? " · done" : ""}</small>
    </span>
  );
  const teamsOf = (runs: OutlookRun[]) => [...new Set(runs.map(teamName).filter(Boolean))].join(" · ");

  return (
    <div className="outlook">
      <section className="panel outlook-head">
        <div>
          <h3>{openLeft.length ? `Finish ${openLeft.length} C${gate} ${openLeft.length === 1 ? "leader" : "leaders"}, then ${next ? `C${next} opens everywhere` : "the event is done"}` : `C${gate} is clear`}</h3>
          <p className="helper">No leader's C{gate + 1} opens until all {challenge.leaders.length} C{gate} battles are beaten. Updates live as reports and plan saves arrive.</p>
        </div>
        <div className="outlook-figures">
          <div><strong>{outlook.ticketsLeft}</strong><span>tickets left across the gym</span></div>
          <div><strong>{outlook.toCloseGate}</strong><span>planned to close C{gate}</span></div>
          {next && <div><strong>{outlook.onNext}</strong><span>planned on C{next}</span></div>}
        </div>
      </section>

      <section className="panel">
        <h3>Now: C{gate}</h3>
        <div className="outlook-open">
          {outlook.open.map((b) => {
            const l = leaderOf(b.leaderSlot);
            return (
              <div key={b.leaderSlot} className={`outlook-battle${b.cleared ? " cleared" : ""}`} style={typeStyle(l.weaknessType)}>
                <span className="outlook-name">{l.leaderName} <span className="outlook-type">{l.weaknessType}</span></span>
                {b.cleared ? <span className="helper">Cleared</span> : <>
                  {positions.map((p) => {
                    const max = b.startHp[p], left = b.remaining[p];
                    const pct = max && left !== null ? Math.max(0, Math.min(100, (left / max) * 100)) : null;
                    return (
                      <span className="outlook-hp" key={p}>
                        <span>{p === "center" ? "Center" : p === "left" ? "Left" : "Right"}</span>
                        <span className="outlook-hpbar"><i style={{ width: `${pct ?? 0}%` }} /></span>
                        <b title={b.stale[p] ? "Last reported value; a later run didn't record HP" : undefined}>{left === null ? "?" : `${b.stale[p] ? "≤" : ""}${formatDamage(left)}`}</b>
                      </span>
                    );
                  })}
                  <span className="outlook-track wrap">
                    {b.pending.length ? b.pending.map((r) => chip(r, l.weaknessType)) : <span className="helper">No runs planned</span>}
                  </span>
                </>}
              </div>
            );
          })}
        </div>
      </section>

      {next && (
        <>
          <div className="outlook-gate"><strong>Gate: all {challenge.leaders.length} C{gate} leaders beaten</strong><span>then C{next} opens</span></div>
          <section className="panel">
            <h3>Next: C{next}</h3>
            <div className="outlook-lanes">
              {outlook.lanes.map((lane) => {
                const l = leaderOf(lane.leaderSlot);
                return (
                  <div className="outlook-lane" key={lane.leaderSlot} style={typeStyle(l.weaknessType)}>
                    <div className="outlook-who">
                      <span className="outlook-name">{l.leaderName} <span className="outlook-type">{l.weaknessType}</span></span>
                      <span className="helper">{ruleText(battleRuleKey(challenge, lane.circuit, lane.leaderSlot))}</span>
                    </div>
                    <div className="outlook-track">
                      {lane.runs.length ? lane.runs.map((r) => chip(r, l.weaknessType)) : <span className="helper">Nothing planned yet</span>}
                      {lane.planned < laneMax && <span className="outlook-spacer" style={{ flexGrow: laneMax - lane.planned }} />}
                    </div>
                    <div className="outlook-total"><strong>{lane.planned}</strong><span>tickets</span></div>
                    {lane.runs.length > 0 && <div className="outlook-teams helper">{teamsOf(lane.runs)}</div>}
                  </div>
                );
              })}
            </div>
            <p className="helper outlook-key"><i className="setup" /> setup <i className="attack" /> attack · block width = tickets, in rotation order · faded = already reported</p>
          </section>
        </>
      )}

      <div className="outlook-cols">
        {next && (
          <section className="panel">
            <h3>C{next} tickets against past pace</h3>
            <p className="helper">Bar: planned tickets. Tick: tickets the same rule took on its latest cleared circuit, scaled by HP. Assumes damage per ticket holds.</p>
            <div className="outlook-pace">
              {outlook.lanes.map((lane) => {
                const l = leaderOf(lane.leaderSlot);
                const tight = lane.pace ? lane.planned < lane.pace.expected * 1.15 : false;
                return (
                  <div className="outlook-prow" key={lane.leaderSlot} style={typeStyle(l.weaknessType)}
                    title={lane.pace ? `C${lane.pace.circuit} took ${lane.pace.tickets} tickets` : "No cleared circuit with this rule yet"}>
                    <span>{l.leaderName}</span>
                    <span className="outlook-pbar">
                      <i style={{ width: `${(lane.planned / maxLane) * 100}%` }} />
                      {lane.pace && <em style={{ left: `${(lane.pace.expected / maxLane) * 100}%` }} />}
                    </span>
                    <b className={tight ? "tight" : ""}>{lane.planned}{lane.pace ? ` / ~${Math.round(lane.pace.expected)}` : ""}</b>
                  </div>
                );
              })}
            </div>
          </section>
        )}
        <section className="panel">
          <h3>Tickets by member</h3>
          <div className="outlook-scroll">
            <table className="data-table outlook-ledger">
              <thead><tr><th>Member</th><th className="num">Left</th><th className="num">C{gate}</th>{next && <th className="num">C{next}</th>}<th className="num">Later</th><th className="num">Unplanned</th></tr></thead>
              <tbody>
                {outlook.members.filter((m) => m.left > 0 || m.current + m.next + m.later > 0)
                  .sort((a, b) => a.rest - b.rest || name(a.memberId).localeCompare(name(b.memberId)))
                  .map((m) => (
                    <tr key={m.memberId}>
                      <td>{name(m.memberId)}</td>
                      <td className="num">{m.left}</td>
                      <td className="num">{m.current || "–"}</td>
                      {next && <td className="num">{m.next || "–"}</td>}
                      <td className="num">{m.later || "–"}</td>
                      <td className={`num${m.rest < 0 ? " over" : ""}`}>{m.rest}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
