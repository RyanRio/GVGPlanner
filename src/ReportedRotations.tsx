// Builds & Damage › Rotations › From reports: teams that members attacked with and that have no rotation yet, or did more than their
// rotation can (lib/reported-rotations.ts). A new rotation starts filled in with what the report says.
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { emptyAttack } from "./lib/attempt-play";
import type { BattlePlan, BattleReport } from "./lib/battle-plan";
import { endsOf } from "./lib/chain-ends";
import { chainOf } from "./lib/chain-results";
import { formatDamage, formatFloor, type CellSummary, type RunScore } from "./lib/damage-log";
import type { ChainSources } from "./lib/play-chain";
import { useReportReviews, useReportVerdicts } from "./lib/report-verdicts";
import { comparable, MARK_TEXT, markOf, otherCauses, reportedAttacks, reportedRotations, startKey, type Expected, type ReportedAttack, type ReportedRotation, type ReportMark, type RunVerdict } from "./lib/reported-rotations";
import type { StoredDraft } from "./lib/rotation-drafts";
import type { RotationOption } from "./lib/attempt-play";
import { wasCheered } from "../shared/report-rotations.mjs";
import { shortLabel } from "./lib/pair-label";
import { teamHasPairs } from "./lib/rotation-list";
import type { TeamTemplate, TicketCount } from "./lib/team-planning";
import { count } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

export const ReportBadge = ({ mark }: { mark: ReportMark }) => <span className={`clear-badge ${mark === "review" ? "tight" : mark === "levels" || mark === "setup" ? "" : "short"}`}>{MARK_TEXT[mark]}</span>;
const real = ({ real, atLeast }: RunVerdict) => formatFloor(real, atLeast);
/** "23.4M, calculated 20.1M (up to 21.0M) with Fairy opener" */
export const verdictText = (v: RunVerdict): string => (v.closest ? `${real(v)}, calculated ${formatDamage(v.closest.mean)} (up to ${formatDamage(v.closest.best)}) with ${v.closest.option.name}` : `${real(v)}${v.busy ? ", working out its rotation…" : ""}`);

/** What a team is listed under when its runs differ. */
const ORDER: readonly ReportMark[] = ["review", "rotation", "setup", "levels"];
/** Reported attacks shown at once; the others open below them. */
const FIRST = 8;

export function ReportedRotations({ challenge, cells, plan, slot, options, sourcesOf, templates, members, catalog, scores, isAdmin, canMake, onMake, onOpen, onReport }: {
  challenge: GymChallenge; cells: readonly CellSummary[]; plan: BattlePlan; /** The leader looked at. */ slot: number | "all";
  /** Keeps its identity while nothing changed, as does `sourcesOf`. */ options: (slot: number) => readonly RotationOption[]; sourcesOf: (slot: number) => ChainSources | null;
  templates: readonly TeamTemplate[]; members: readonly ImportedMember[]; catalog: PairCatalog; scores: ReadonlyMap<string, RunScore>;
  isAdmin: boolean; /** Whether they can save a rotation. */ canMake: boolean;
  onMake: (draft: StoredDraft, note: string) => void; onOpen: (option: RotationOption, slot: number, circuit: number) => void; onReport: ((report: BattleReport) => void) | null;
}) {
  const [shown, setShown] = useState(false), [all, setAll] = useState(false);
  const attacks = useMemo(() => reportedAttacks(cells, plan, options).filter((r) => slot === "all" || r.entry.report.leaderSlot === slot), [cells, plan, options, slot]);
  const { rotations, withoutTeam } = useMemo(() => reportedRotations(attacks), [attacks]);
  const strongest = (r: ReportedRotation) => r.runs.reduce((a, b) => (b.entry.total > a.entry.total ? b : a));
  const starts = useMemo(() => rotations.filter((r) => r.runs.every((x) => !x.options.length)).map(strongest), [rotations]);
  // Every comparison plays a rotation, so they wait until somebody looks.
  const { verdicts, answers, busy } = useReportVerdicts(attacks, plan, shown ? sourcesOf : null, starts);
  const { reviewed, review, error } = useReportReviews(challenge.id);
  if (!attacks.length) return null;
  const leaderOf = (s: number) => challenge.leaders.find((l) => l.slotNumber === s), nameOf = (id: string) => members.find((m) => m.id === id)?.displayName ?? id, label = (id: string) => catalog.byId.get(id)?.label ?? id;
  const mark = (run: ReportedAttack) => markOf(run, verdicts.get(run.entry.report.id) ?? null, reviewed);
  const rows = rotations.map((r) => { const marks = r.runs.map(mark); return { ...r, mark: ORDER.find((m) => marks.includes(m)) ?? null }; });
  const marked = rows.filter((r) => r.mark && r.mark !== "levels" && r.mark !== "setup"), setups = rows.filter((r) => r.mark === "setup"), levels = rows.filter((r) => r.mark === "levels"), fine = rows.filter((r) => !r.mark), missing = marked.filter((r) => r.mark === "rotation").length, over = marked.length - missing;

  function make(r: ReportedRotation) {
    const run = strongest(r), { report } = run.entry, team = templates.find((t) => !t.guestId && teamHasPairs(t, r.pairIds)) ?? null, pairIds = team?.slots.map((s) => s.pairId) ?? r.pairIds;
    const left = chainOf(answers.get(startKey(run)))?.played.real, before = left && endsOf(left);
    const { tickets, teamId, ...attack } = emptyAttack(pairIds, r.tickets, team?.id ?? null);
    const { hp: _, damage: __, ...weakened } = before ?? {};
    const cheer = wasCheered(report), notes = [
      `${nameOf(report.memberId)} did ${formatFloor(run.entry.total, run.entry.lowerBound)} with this team on C${report.circuit}`,
      ...(report.rotationText ? [`They wrote: ${report.rotationText}`] : []), ...(cheer ? ["It was cheered"] : []),
      ...(before ? ["The enemies start with what the attacks before it left"] : run.earlier.length || report.setupBefore ? ["Attacks before it may have lowered stats, so set that under the enemies if you know it"] : []),
    ];
    onMake({ name: team?.name ?? pairIds.map(label).join(", ").slice(0, 80), slot: r.slot, circuit: report.circuit, tickets: tickets as TicketCount, teamId, at: 0, opponentCount: 3, base: null, asNew: true,
      recipe: { ...attack, enemySetup: { ...weakened, ...(cheer ? { cheer } : {}) }, found: false, line: null } }, `${notes.join(". ")}.`);
  }
  /** "At 5/5 it does up to 26.6M. In the roster: Bea 1/5, Victor 1/5" */
  const levelsText = ({ entry: { report } }: ReportedAttack, full: Expected, own: Expected | null) => {
    if (own?.skipped) return `${count(own.skipped, "move")} of ${own.option.name} can't be used with this player's grid, so it needs an order of its own for these levels.`;
    const owned = members.find((m) => m.id === report.memberId)?.pairs ?? [], low = report.team.flatMap((id) => { const pair = owned.find((p) => p.pairId === id); return pair && pair.syncLevel >= 5 ? [] : [`${shortLabel(catalog.byId.get(id), id)} ${pair ? `${pair.syncLevel}/5` : "missing"}`]; });
    return `At 5/5 it does up to ${formatDamage(full.best)}. ${low.length ? `In the roster: ${low.join(", ")}` : "The roster says 5/5, so check the gear and builds"}.`;
  };
  const runLine = (run: ReportedAttack, buttons?: ReactNode): ReactNode => {
    const { report } = run.entry, verdict = verdicts.get(report.id)!, m = mark(run);
    return (
      <li key={report.id}>
        <div>
          <strong>{nameOf(report.memberId)}</strong><span>{leaderOf(report.leaderSlot)?.leaderName} C{report.circuit}{isTeamless(report) && `, ${count(report.tickets, "ticket")}`}</span><span>{comparable(run) ? verdictText(verdict) : "No HP reported"}</span>
          {(m === "review" || m === "levels") && <ReportBadge mark={m} />}
          {report.rotationText && <small>“{report.rotationText}”</small>}
          {m === "review" && <small>Before changing the rotation: {otherCauses(run, scores.has(report.id)).map((c) => c[0]!.toLowerCase() + c.slice(1)).join("; ")}.</small>}
          {m === "levels" && <small>{levelsText(run, verdict.levels!, verdict.closest)}</small>}
          {m === "setup" && <small>Nobody said what the attempts before it left on the enemies. With everything their pairs can leave it does up to {formatDamage(verdict.setup!.best)}. When you plan a setup, say what it leaves, so the attack after it can be compared.</small>}
          {m === "rotation" && verdict.idle && <small>{run.options[0]!.name} does no damage under this circuit's rule, so it was played in another way.</small>}
        </div>
        <div className="button-row">
          {(m === "review" || m === "setup") && isAdmin && <button type="button" className="ghost-button" onClick={() => void review([report])}>The rotation is fine</button>}
          {m === "levels" && isAdmin && <button type="button" className="ghost-button" onClick={() => void review([report])}>The levels are right</button>}
          {onReport && <button type="button" className="ghost-button" onClick={() => onReport(report)}>{m === "team" ? "Add the team" : "Correct report"}</button>}
          {buttons}
        </div>
      </li>
    );
  };
  const row = (r: (typeof rows)[number]) => {
    const measured = r.runs.filter((x) => x.entry.complete), average = measured.length ? measured.reduce((s, x) => s + x.entry.total, 0) / measured.length : null, known = r.runs.flatMap((x) => verdicts.get(x.entry.report.id)?.closest ?? []);
    const option = known[0]?.option ?? r.runs[0]!.options[0];
    return (
      <li key={r.key}>
        <details>
          <summary>
            <TeamPreview team={[...r.pairIds]} catalog={catalog} />
            <span className="reported-facts"><strong>{leaderOf(r.slot)?.leaderName} · {count(r.tickets, "ticket")}</strong>
              <small>{count(r.runs.length, "run")}{average !== null && `, average ${formatFloor(average, measured.some((x) => x.entry.lowerBound))}`}{known.length > 0 && `, calculated ${formatDamage(known.reduce((s, e) => s + e.mean, 0) / known.length)}`}</small></span>
            {r.mark && <ReportBadge mark={r.mark} />}
          </summary>
          <ul>{r.runs.map((x) => runLine(x))}</ul>
          <div className="button-row">
            {r.mark === "rotation" && canMake && <button type="button" className="primary-button" onClick={() => make(r)}>Make the rotation</button>}
            {option && <button type="button" className="ghost-button" onClick={() => onOpen(option, r.slot, strongest(r).entry.report.circuit)}>Open {option.name}</button>}
          </div>
        </details>
      </li>
    );
  };
  return (
    <details className="rotation-reports reported-rotations" onToggle={(e) => { if (e.target === e.currentTarget) setShown(e.currentTarget.open); }}>
      <summary>From reports ({[missing && `${missing} ${missing === 1 ? "needs" : "need"} a rotation`, over && `${over} to review`, setups.length && `${setups.length} with a setup to check`, levels.length && `${levels.length} with levels to check`, withoutTeam.length && `${withoutTeam.length} ${withoutTeam.length === 1 ? "needs" : "need"} a team`].filter(Boolean).join(", ") || count(rotations.length, "team")})</summary>
      {error && <p className="warning" role="alert">{error}</p>}
      {busy > 0 && <p className="helper" role="status">Comparing with the saved rotations, {busy} left…</p>}
      {marked.length > 0 && <ul>{(all ? marked : marked.slice(0, FIRST)).map(row)}</ul>}
      {marked.length > FIRST && !all && <button type="button" className="ghost-button" onClick={() => setAll(true)}>Show {marked.length - FIRST} more</button>}
      {setups.length > 0 && <details><summary>{MARK_TEXT.setup} ({setups.length})</summary><ul>{setups.map(row)}</ul></details>}
      {levels.length > 0 && <details><summary>{MARK_TEXT.levels} ({levels.length})</summary><ul>{levels.map(row)}</ul></details>}
      {withoutTeam.length > 0 && <details><summary>{MARK_TEXT.team} ({withoutTeam.length})</summary><ul>{withoutTeam.map((x) => runLine(x))}</ul></details>}
      {fine.length > 0 && <details><summary>Have a saved rotation ({fine.length})</summary><ul>{fine.map(row)}</ul></details>}
    </details>
  );
}
const isTeamless = (report: BattleReport) => new Set(report.team).size !== 3;
