// Builds & Damage › Rotations: every rotation the gym saved, best damage per ticket first, with everyone at full investment
// (lib/max-rotation.ts), so a planner sees what is possible before asking who can do it. One opens into its steps and into what each
// player would make of it; changing it happens in the simulator.
import { useEffect, useMemo, useRef, useState } from "react";
import type { SessionBuild, SessionSetup } from "@battleplanner/engine";
import type { ChallengeExport } from "../shared/challenge-export.mjs";
import { rotationTypes, type OwnFolder } from "../shared/rotation-folders.mjs";
import { battleRuleKey } from "./lib/battle-plan";
import { loadBattleKit, startFrom } from "./lib/battle-engine";
import { formatDamage } from "./lib/damage-log";
import { maxSlot, startAtMax, type MaxRun } from "./lib/max-rotation";
import { afterSetup, damageOf, maxContext, maxJobs, maxKey, playDraft, rankedRun, setupPays, useMaxRuns, type MaxResult } from "./lib/max-runs";
import { isChanged, NO_DRAFT, type RotationDraft } from "./lib/rotation-builds";
import type { OpenBuild } from "./lib/battle-builds";
import type { BuildAccess } from "./lib/member-builds-data";
import { rotationOf } from "./lib/rotation-compare";
import type { EnemySetupState } from "./lib/battle-engine-bridge";
import { FINDER_ACTIONS, startGridFinder, usualActions } from "./lib/rotation-finder";
import { clearVerdict, isChain, isNeutral, lineOf, onePerRotation, rotationsForLeader, runNeeds, setupParts, setupUse, teamHasPairs, type RotationEntry, type RotationPlace, type RotationRunSource } from "./lib/rotation-list";
import { copyName, rebuiltRecord, rotationRecord } from "./lib/rotation-record";
import { rowsInBattle } from "./lib/rotation-rows";
import { luckOdds, replayRotation } from "./lib/rotation-replay";
import { rotationText } from "./lib/rotation-text";
import { deleteRotationReport, fetchRotationReports, type RotationTimeReport } from "./lib/rotation-reports-data";
import { useDeveloperMode } from "./lib/settings";
import { deleteSimulation, saveSimulation, type SavedSimulation } from "./lib/simulations-data";
import { damageProfile, gymTeams, teamFitsBattle, teamsForLeader, type TeamTemplate, type TicketCount } from "./lib/team-planning";
import { suggestSetupTeams } from "./lib/setup-effects";
import { battleFolderName, folderPath, rotationTree, type TreeFolder } from "./lib/rotation-tree";
import { linkedRotation, rotationLink, showRotationInUrl } from "./lib/tool-link";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { GuestBadge } from "./GuestBadge";
import { parameterName } from "./lib/battle-parameters";
import { RotationBuilds } from "./RotationBuilds";
import { RotationCompare } from "./RotationCompare";
import { FolderBrowser, FolderForm, RotationFolderPicker } from "./RotationFolders";
import { RotationReports } from "./RotationReports";
import { RotationTimeline } from "./RotationTimeline";
import type { OpenedChain, OpenedRotation } from "./Simulator";
import { fieldIn, outcomeText, luckNote, stageOutcome, type ChainAttack } from "./lib/attack-chain";
import { ChainCheck } from "./ChainCheck";
import { HealthBar, HealthFigure } from "./HealthList";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const message = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e));
const isRun = (r: MaxResult | undefined): r is MaxRun => Boolean(r && "session" in r);
const sideShare = (run: MaxRun) => (run.enemies.length > 1 ? run.sides / (run.enemies.length - 1) : 0);
const skippedSteps = (run: MaxRun) => run.steps.filter((s) => s.status === "skipped" && !s.over).length;
const unneeded = (run: MaxRun) => run.steps.filter((s) => s.over).length;
const usedActions = (run: MaxRun) => run.played.filter((s, i) => s.kind === "action" && run.steps[i]!.status === "done").length;

/** What was looked at last, which stays when another tab is opened in between. */
interface View { challengeId: string; leader: number | "all"; tickets: TicketCount | "any"; folderKey: string }
let lastView: View | null = null;

export default function Rotations({ challenge, exported, circuit, circuitCount, onSelectBattle, slot, templates, typeCatalog, simulations, folders: ownFolders, members, catalog, access, isAdmin, readOnly, guestId, pick, onPicked, onChanged, onFoldersChanged, onEdit, onOpenBuild }: {
  challenge: GymChallenge; exported: ChallengeExport | null; circuit: number; circuitCount: number; slot: number;
  onSelectBattle: (slot: number, circuit: number) => void;
  templates: TeamTemplate[]; typeCatalog: TypePairEntry[]; simulations: SavedSimulation[]; members: ImportedMember[]; catalog: PairCatalog; access: BuildAccess; isAdmin: boolean;
  /** The shared guest login: nothing can be saved. */ readOnly: boolean; /** The linked guest looking at it. */ guestId: string | null;
  /** The gym's own folders; null when the database has none yet. */
  folders: OwnFolder[] | null; onFoldersChanged: () => Promise<void>;
  /** Opened from a team card, or from the simulator after saving. */
  pick: RotationPlace | null; onPicked: () => void;
  /** After a rotation was saved or deleted. */
  onChanged: () => Promise<void>;
  onEdit: (battle: OpenedRotation | OpenedChain) => void;
  onOpenBuild?: OpenBuild;
}) {
  const [view] = useState(() => (lastView?.challengeId === challenge.id ? lastView : null));
  const [leader, setLeader] = useState<number | "all">(view?.leader ?? "all");
  const [tickets, setTickets] = useState<TicketCount | "any">(view?.tickets ?? "any");
  const [cheer, setCheer] = useState(false);
  /** Every rotation is looked at without the setup run it is made for. */
  const [noSetup, setNoSetup] = useState(false);
  /** "" = all; else a folder's key. */
  const [folderKey, setFolderKey] = useState(view?.folderKey ?? "");
  useEffect(() => { lastView = { challengeId: challenge.id, leader, tickets, folderKey }; }, [challenge.id, leader, tickets, folderKey]);
  const [folderForm, setFolderForm] = useState<"new" | "edit" | null>(null);
  const [open, setOpen] = useState<RotationPlace | null>(pick);
  const [error, setError] = useState("");
  const [linked] = useState(linkedRotation);

  useEffect(() => {
    if (pick) onPicked();
    else if (linked) {
      const sim = simulations.find((s) => s.id === linked);
      if (sim) {
        // One for every leader opens under the one looked at, if it is for that one.
        const line = lineOf(sim), lists = (s: number) => byLeader.get(s)?.some((e) => e.runs.some((r) => r.key === line));
        const at = sim.leaderSlot ?? (lists(slot) ? slot : [...byLeader.keys()].find(lists)) ?? slot;
        setOpen({ line, slot: at }); onSelectBattle(at, sim.circuit);
      }
      else setError("The linked rotation was deleted or belongs to another Gym Battle.");
    }
    return () => showRotationInUrl(null);
  }, []);

  const [reports, setReports] = useState<RotationTimeReport[]>([]);
  useEffect(() => { fetchRotationReports().then(setReports, (e) => setError(message(e))); }, []);
  const deleteReport = !isAdmin ? null : (r: RotationTimeReport) => {
    if (window.confirm(`Delete this report by ${r.reportedBy}?`)) deleteRotationReport(r.id).then(() => setReports((all) => all.filter((x) => x.id !== r.id)), (e) => setError(message(e)));
  };

  const byLeader = useMemo(() => new Map(challenge.leaders.map((l) => [l.slotNumber, rotationsForLeader(challenge, l.slotNumber, templates, simulations)])), [challenge, templates, simulations]);
  const types = useMemo(() => rotationTypes(simulations, { weaknessOf: (s) => challenge.leaders.find((l) => l.slotNumber === s)?.weaknessType, typeOf: (id) => catalog.byId.get(id)?.type }), [simulations, challenge, catalog]);
  const tree = useMemo(() => rotationTree(challenge.name, [...byLeader.values()].flat(), types, ownFolders ?? []), [challenge.name, byLeader, types, ownFolders]);
  const path = folderPath(tree, folderKey), folder = path.at(-1) ?? null, ownFolder = folder?.own ?? null;
  const entries = useMemo(() => (leader === "all" ? [...byLeader.values()].flat() : byLeader.get(leader) ?? [])
    .filter((e) => (tickets === "any" || e.runs.some((r) => r.tickets === tickets)) && (!folder || folder.rotations.includes(e.id))), [byLeader, leader, tickets, folder]);
  const openEntry = open ? byLeader.get(open.slot)?.find((e) => e.runs.some((r) => r.key === open.line)) ?? null : null;
  const shown = useMemo(() => (openEntry ? [openEntry] : entries), [openEntry, entries]);
  const jobs = useMemo(() => (exported ? maxJobs(shown, { exported, challenge, circuit, access, catalog, cheer }) : []), [shown, exported, challenge, circuit, access, catalog, cheer]);
  const results = useMaxRuns(jobs);
  const madeFor = (entry: RotationEntry, run: RotationRunSource) => results.get(maxKey(entry, run));
  const resultOf = (entry: RotationEntry, run: RotationRunSource) => { const r = madeFor(entry, run); return noSetup && !isChain(entry) && isRun(r) ? r.fresh ?? r : r; };
  const leaderOf = (s: number) => challenge.leaders.find((l) => l.slotNumber === s);

  const ranked = entries.map((entry) => ({ entry, damage: damageOf(entry, (r) => resultOf(entry, r)) })).sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1));
  const rows = leader === "all" ? onePerRotation(ranked, (s) => leaderOf(s)?.weaknessType ?? "") : ranked;
  const most = Math.max(1, ...rows.flatMap(({ entry }) => entry.runs.map((r) => { const x = resultOf(entry, r); if (!isRun(x)) return 0; const { total, tickets } = rankedRun(x, r.tickets); return total / tickets; })));

  /** A folder for some circuits shows its damage in one of them. */
  const inFolder = (c: number, f: OwnFolder | null = ownFolder) => !f?.firstCircuit || (c >= f.firstCircuit && c <= f.lastCircuit!);
  const allCircuits = Array.from({ length: circuitCount }, (_, i) => i + 1);
  function openFolder(to: TreeFolder | null) {
    const f = to?.own ?? null;
    setFolderKey(to?.key ?? ""); setFolderForm(null);
    // Not an empty folder because of the leader looked at before.
    if (to && leader !== "all" && !byLeader.get(leader)?.some((e) => to.rotations.includes(e.id))) setLeader("all");
    const first = allCircuits.find((c) => inFolder(c, f));
    if (!inFolder(circuit, f) && first) onSelectBattle(slot, first);
  }
  /** Folders are the gym's to change. */
  const canFile = ownFolders !== null && !readOnly && guestId === null;
  const folderNames = [battleFolderName(challenge.name), "Any Gym Battle", ...types.values(), ...(ownFolders ?? []).map((f) => f.name)];
  const controls = (
    <div className="damage-controls">
      {!openEntry && <label className="field"><span>Leader</span>
        <select value={leader} onChange={(e) => { const next = e.target.value === "all" ? "all" : Number(e.target.value); setLeader(next); if (next !== "all") onSelectBattle(next, circuit); }}>
          <option value="all">All leaders</option>
          {challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}
        </select></label>}
      <label className="field"><span>Circuit</span>
        <select value={circuit} onChange={(e) => onSelectBattle(slot, Number(e.target.value))}>{allCircuits.filter((c) => c === circuit || openEntry || inFolder(c)).map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
      {!openEntry && <label className="field"><span>Tickets per run</span>
        <select value={tickets} onChange={(e) => setTickets(e.target.value === "any" ? "any" : Number(e.target.value) as TicketCount)}>
          <option value="any">Any</option>{[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}
        </select></label>}
      <label className="field"><span>Cheer</span>
        <select value={cheer ? "1" : "0"} onChange={(e) => setCheer(e.target.value === "1")}><option value="0">As planned</option><option value="1">Always +50%</option></select></label>
      {!openEntry && <label className="field"><span>Setup run</span>
        <select value={noSetup ? "0" : "1"} onChange={(e) => setNoSetup(e.target.value === "0")}><option value="1">When it pays off</option><option value="0">None, fresh enemies</option></select></label>}
    </div>
  );

  async function deleteVersions(versions: readonly SavedSimulation[]) {
    // Oldest first: were it to stop halfway, the newest version is still the one shown.
    try { for (const sim of [...versions].reverse()) await deleteSimulation(sim.id); } finally { await onChanged(); }
  }
  const [deleting, setDeleting] = useState<string | null>(null);
  /** From the list the whole rotation goes, with all its runs. */
  async function deleteEntry(entry: RotationEntry) {
    // The attacks of a chain are one saved rotation.
    const lines = [...new Map(entry.runs.map((r) => [r.saved.id, r])).values()], versions = lines.flatMap((r) => r.versions);
    const parts = [...(lines.length > 1 ? [`its ${lines.length} runs`] : []), ...(versions.length > lines.length ? ["older versions"] : [])];
    if (!window.confirm(`Delete "${entry.name}"${parts.length ? ` with ${parts.join(" and ")}` : ""}${entry.runs[0]!.shared ? " for every Gym Battle" : ""}? This can't be undone.`)) return;
    setDeleting(entry.id); setError("");
    try { await deleteVersions(versions); } catch (e) { setError(`"${entry.name}" was not fully deleted: ${message(e)}`); } finally { setDeleting(null); }
  }
  const canDelete = (entry: RotationEntry) => !readOnly && (isAdmin || (guestId !== null && entry.runs.every((r) => r.guestId === guestId)));

  if (openEntry) {
    const target = leaderOf(openEntry.slot);
    return (
      <div className="step-body rotations">
        {error && <p className="warning" role="alert">{error}</p>}
        <RotationDetail key={openEntry.id} entry={openEntry} startRun={open!.line} result={(r) => madeFor(openEntry, r)} noSetup={noSetup} teams={templates} setupTeams={target ? teamsForLeader(gymTeams(templates), challenge, target.slotNumber) : []} typeCatalog={typeCatalog} leaderName={target?.leaderName ?? ""} leaderType={target?.weaknessType ?? ""} circuit={circuit} controls={controls}
          folders={canFile && <RotationFolderPicker rotation={openEntry.id} type={`${openEntry.anyLeader ? "Any Gym Battle" : battleFolderName(challenge.name)} › ${types.get(openEntry.id) ?? ""}`} folders={ownFolders} taken={folderNames} circuitCount={circuitCount} onChanged={onFoldersChanged} onError={setError} />}
          reports={<RotationReports reports={reports.filter((r) => openEntry.runs.some((run) => run.versions.some((v) => v.id === r.simulationId)))} onDelete={deleteReport} />}
          exported={exported!} challenge={challenge} simulations={simulations} members={members} catalog={catalog} access={access} isAdmin={isAdmin} readOnly={readOnly} guestId={guestId} cheer={cheer} onError={setError} onClose={() => { setOpen(null); setError(""); }} onEdit={onEdit} onOpenBuild={onOpenBuild}
          onSaved={async (line) => { await onChanged(); setOpen({ line, slot: openEntry.slot }); }}
          backTo={folder?.name ?? "All rotations"} onDelete={async (versions, whole) => { try { await deleteVersions(versions); } finally { if (whole) setOpen(null); } }} />
      </div>
    );
  }
  const without = leader === "all" ? [] : teamsForLeader(templates, challenge, leader).filter((t) => t.purpose === "attack" && t.slots.length === 3
    && !(byLeader.get(leader) ?? []).some((e) => e.runs.some((r) => r.team?.id === t.id || teamHasPairs(t, r.pairIds)))
    && teamFitsBattle(t, damageProfile(t, typeCatalog, catalog.byId), battleRuleKey(challenge, circuit, leader), leaderOf(leader)?.weaknessType ?? ""));
  return (
    <div className="step-body rotations">
      {error && <p className="warning" role="alert">{error}</p>}
      <FolderBrowser path={path} folders={folder ? folder.folders : tree} onOpen={openFolder} />
      {controls}
      {canFile && (folderForm ? (
        <FolderForm key={folderForm + folderKey} folder={folderForm === "edit" ? ownFolder : null} taken={folderNames} circuitCount={circuitCount} onClose={() => setFolderForm(null)}
          onSaved={async (id) => { await onFoldersChanged(); setFolderKey(id); }} onDeleted={async () => { setFolderKey(""); await onFoldersChanged(); }} />
      ) : (
        <div className="button-row">
          <button className="ghost-button" type="button" onClick={() => setFolderForm("new")}>New folder</button>
          {ownFolder && <button className="ghost-button" type="button" onClick={() => setFolderForm("edit")}>Edit folder</button>}
        </div>
      ))}
      <div className="rotation-bar">
        <p className="helper">Average damage per ticket with every pair at 5/5 EX, EX role and full superawakening, and the gym's builds and gear.</p>
        <div className="rot-legend" aria-hidden="true"><span className="center">Center</span><span className="sides">Sides</span></div>
      </div>
      <RotationReports reports={reports} onDelete={deleteReport} onOpen={(r) => {
        const at = [...byLeader].flatMap(([s, list]) => list.flatMap((e) => e.runs.filter((run) => run.versions.some((v) => v.id === r.simulationId)).map((run) => ({ line: run.key, slot: s })))).sort((a, b) => Number(b.slot === slot) - Number(a.slot === slot))[0];
        return at ? () => setOpen(at) : null;
      }} />
      {rows.length ? (
        <ol className="rotation-list">
          {rows.map(({ entry, damage }) => (
            <li key={`${entry.slot}${entry.id}`} className={canDelete(entry) ? "deletable" : ""}>
              <button type="button" className="rotation-row" onClick={() => setOpen({ line: entry.runs[0]!.key, slot: entry.slot })}>
                <RotationRow entry={entry} damage={damage} result={(r) => resultOf(entry, r)} most={most} leader={leader === "all" ? `${leaderOf(entry.slot)?.leaderName} · ${leaderOf(entry.slot)?.weaknessType} weak` : ""}
                  leaderType={leaderOf(entry.slot)?.weaknessType ?? ""} catalog={catalog} folders={(ownFolders ?? []).filter((f) => f !== ownFolder && f.rotations.includes(entry.id)).map((f) => f.name)} />
              </button>
              {canDelete(entry) && <button type="button" className="ghost-button danger rotation-delete" disabled={deleting !== null} aria-label={`Delete ${entry.name}`} onClick={() => void deleteEntry(entry)}>{deleting === entry.id ? "Deleting…" : "Delete"}</button>}
            </li>
          ))}
        </ol>
      ) : folder ? <p className="empty-state">{folder.rotations.length ? `Nothing in ${folder.name} fits this leader and number of tickets.` : ownFolder?.rotations.length ? `What is in ${folder.name} belongs to another Gym Battle or was deleted. Pick the Gym Battle at the top of the page.` : `${folder.name} is empty.${canFile ? " Open a rotation to put it in." : ""}`}</p>
        : <p className="empty-state">No rotations {leader === "all" ? "yet. Pick a leader to find some for its teams, or build one in the simulator." : `for ${leaderOf(leader)?.leaderName} yet${tickets === "any" ? "" : ` with ${count(tickets, "ticket")}`}.`}</p>}
      {leader === "all" ? rows.length > 0 && <p className="helper">Pick a leader to find rotations for teams that have none.</p>
        : without.length > 0 && exported && (
          <FindMissing key={`${leader}-${circuit}`} teams={without} catalog={catalog} onSaved={onChanged} find={(team, how, onCancel) => findRotation({ team, how, slot: leader, circuit, challenge, exported, access, catalog, onCancel })} />
        )}
    </div>
  );
}

/** Whether the stage falls by the last attack of a chain. */
const chainOutcome = (runs: readonly MaxRun[]) => stageOutcome(runs.at(-1)!.health, runs.flatMap((r) => r.steps.flatMap((s) => s.luck)));

function Verdict({ entry, result }: { entry: RotationEntry; result: (run: RotationRunSource) => MaxResult | undefined }) {
  const runs = entry.runs.map(result);
  if (!runs.every(isRun)) return null;
  if (isChain(entry)) {
    const outcome = chainOutcome(runs);
    return <span className={`clear-badge verdict-${{ falls: "clears", maybe: "maybe", stands: "short", unknown: "none" }[outcome.kind]}`}>{outcomeText(outcome, runs.length)}</span>;
  }
  const { kind, text } = clearVerdict(runs.map((r) => r.figures));
  return <span className={`clear-badge verdict-${kind}`}>{text}{runs.some(afterSetup) && " after setup"}</span>;
}

function NeutralNote({ entry, leaderType }: { entry: RotationEntry; leaderType: string }) {
  if (entry.attackType === null) return null;
  return <small>{isNeutral(entry, leaderType) ? "neutral damage" : "supereffective"}</small>;
}

/** A shared run was changed on the site, which keeps its note. A new version with a note of its own has nothing to explain. */
const isEdited = ({ shared, versions: [, before] }: RotationRunSource) => Boolean(shared && before && (before.recipe?.shared?.note ?? shared.note) === shared.note);
const editedText = (saved: SavedSimulation) => `Edited ${new Date(saved.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;

/** What the run needs beforehand, and what keeps its figure from being certain. */
function runNotes(source: RotationRunSource, run: MaxRun, leaderType: string): { needs: string[]; luck: string; untried: boolean; skipped: number } {
  const needs = runNeeds(run.enemySetup, leaderType, { afterFirstRun: source.shared?.run === "next", freshShare: run.fresh && run.total ? run.fresh.total / run.total : 0 });
  if (run.enemySetup.parameter) needs.push(`Played with the parameter "${parameterName(run.enemySetup.parameter)}", whatever this battle has`);
  const lucky = run.steps.reduce((s, r) => s + r.luck.length, 0), odds = luckOdds(run.steps);
  return { luck: lucky ? `Counts on ${count(lucky, "lucky effect")}${odds === null ? "" : `, ${Math.round(odds * 100) || "under 1"}% likely`}` : "", needs, untried: run.found, skipped: skippedSteps(run) };
}

/** With or without the setup run, what that run has to leave on the enemies, and who could do it. */
function SetupChoice({ made, fresh, on, onChange, leaderType, teams, catalog, typeCatalog }: {
  made: MaxRun; fresh: MaxRun; on: boolean; onChange: (on: boolean) => void; leaderType: string; teams: TeamTemplate[]; catalog: PairCatalog; typeCatalog: TypePairEntry[];
}) {
  const [best, ...others] = useMemo(() => suggestSetupTeams(teams, made.enemySetup, leaderType, catalog.byId, typeCatalog), [teams, made, leaderType, catalog, typeCatalog]);
  const use = setupUse(made.total ? fresh.total / made.total : 0);
  const name = (id: string) => catalog.byId.get(id)?.trainerName ?? id;
  const list = new Intl.ListFormat("en-US");
  return (
    <section className="rot-setup" aria-label="Setup run">
      <div className="rot-setup-choice" role="group" aria-label="Enemies">
        {([[true, "With setup run", made], [false, "No setup, fresh enemies", fresh]] as const).map(([value, label, { total, figures }]) => (
          <button key={label} type="button" aria-pressed={on === value} onClick={() => onChange(value)}><span>{label}</span><strong>{formatDamage(total)}</strong><small>{clearVerdict([figures]).text}</small></button>
        ))}
      </div>
      <p>{use === "same" ? "Does as much here without a setup run. It is made for enemies with:" : `${use === "helps" ? "Does more after a setup run" : "Needs a setup run first"}, usually 1 ticket, that leaves on the enemies:`}</p>
      <div className="rot-setup-parts">{setupParts(made.enemySetup, leaderType).map((p) => <span key={p} className="badge">{p}</span>)}</div>
      {best ? (
        <div className="rot-setup-team">
          <TeamPreview team={best.team.slots.map((s) => s.pairId)} catalog={catalog} />
          <div><small>Suggested setup team</small><strong>{best.team.name}</strong>
            {best.missing.length > 0 && <small>Its pairs have no tag for {list.format(best.missing)}, so check that part.</small>}
            {best.otherStatus.length > 0 && <small>Keep {list.format(best.otherStatus.map((p) => `${name(p.pairId)} from causing ${new Intl.ListFormat("en-US", { type: "disjunction" }).format(p.statuses.map((s) => s.toLowerCase()))}`))}: an enemy keeps its first status.</small>}
            {others.length > 0 && <small>Or: {others.slice(0, 2).map((o) => o.team.name).join("; ")}</small>}
            <small>Picked from the gym's setup teams by their pairs' tags. How much one run leaves isn't calculated.</small></div>
        </div>
      ) : <p className="helper">None of the gym's setup teams for {leaderType} can leave this. Add one on the Teams page to see it here.</p>}
    </section>
  );
}

function RotationRow({ entry, damage, result, most, leader, leaderType, catalog, folders }: {
  entry: RotationEntry; damage: number | null | undefined; result: (run: RotationRunSource) => MaxResult | undefined; most: number; leader: string; leaderType: string; catalog: PairCatalog;
  /** The other folders of the gym it is in. */ folders: readonly string[];
}) {
  const lone = isChain(entry) ? undefined : entry.runs.map(result).find(afterSetup), setup = isRun(lone) ? rankedRun(lone, entry.runs[0]!.tickets).setup : "none";
  return (
    <>
      <span className="rotation-title"><strong>{entry.name}</strong><GuestBadge name={entry.runs[0]!.guestName} />{leader && <small>{leader}</small>}<NeutralNote entry={entry} leaderType={leaderType} /><Verdict entry={entry} result={result} />{folders.map((f) => <span key={f} className="badge">{f}</span>)}</span>
      <span className="rotation-total"><strong>{damage === undefined ? "…" : damage === null ? "?" : formatDamage(damage)}</strong><small>per ticket{{ none: "", counted: ", setup ticket counted", skipped: ", without setup" }[setup]}</small></span>
      {entry.runs.map((source) => {
        const run = result(source);
        const ranked = isRun(run) ? rankedRun(run, source.tickets) : null;
        const width = (figures: readonly { mean: number }[]) => ({ width: `${(figures.reduce((s, e) => s + e.mean, 0) / ranked!.tickets / most) * 100}%` });
        const notes = isRun(run) ? runNotes(source, run, leaderType) : null;
        return (
          <span key={source.key} className="rotation-run">
            <span className="rotation-team"><TeamPreview team={[...source.pairIds]} catalog={catalog} />{source.label && <small>{source.label}</small>}</span>
            {run && "error" in run ? <span className="rot-row-error">{run.error}</span> : (
              <span className="rotation-figures">
                <span className="rot-row-bar">{ranked && <><span className="center" style={width(ranked.figures.slice(0, 1))} />{ranked.figures.slice(1).some((e) => e.mean > 0) && <span className="sides" style={width(ranked.figures.slice(1))} />}</>}</span>
                {isRun(run) && <small>{formatDamage(run.center)} center{run.enemies.length > 1 && ` · ${formatDamage(sideShare(run))} each side`} · {count(usedActions(run), "action")} · {count(source.tickets, "ticket")}</small>}
                {isRun(run) && run.fresh && <small>{formatDamage(run.total)} in all after setup · {formatDamage(run.fresh.total)} against fresh enemies</small>}
                {notes?.needs.map((n) => <small key={n}>{n}</small>)}
                {notes?.luck && <small>{notes.luck}</small>}
                {isEdited(source) && <small>{editedText(source.saved)}</small>}
                {notes?.untried && <small>Not tried in game yet</small>}
                {notes !== null && notes.skipped > 0 && <small className="rot-bad">{count(notes.skipped, "step")} not possible here</small>}
              </span>
            )}
          </span>
        );
      })}
    </>
  );
}

function RotationDetail({ entry, startRun, result, noSetup, teams, setupTeams, typeCatalog, leaderName, leaderType, circuit, controls, folders, reports, exported, challenge, simulations, members, catalog, access, isAdmin, readOnly, guestId, cheer, onError, onClose, onEdit, onOpenBuild, onDelete, onSaved, backTo }: {
  /** The folder it is closed to. */ backTo: string;
  entry: RotationEntry; /** The run to show first. */ startRun: string; result: (run: RotationRunSource) => MaxResult | undefined; /** Starts without the setup. */ noSetup: boolean; teams: TeamTemplate[]; /** The leader's teams. */ setupTeams: TeamTemplate[]; typeCatalog: TypePairEntry[]; leaderName: string; leaderType: string; circuit: number; controls: React.ReactNode; folders: React.ReactNode; reports: React.ReactNode;
  exported: ChallengeExport; challenge: GymChallenge; simulations: SavedSimulation[]; members: ImportedMember[]; catalog: PairCatalog; access: BuildAccess; isAdmin: boolean; readOnly: boolean; guestId: string | null;
  onError: (text: string) => void; onClose: () => void; onEdit: (battle: OpenedRotation | OpenedChain) => void; onOpenBuild?: OpenBuild; /** Deletes these versions; `whole` = nothing of the rotation is left. */ onDelete: (versions: readonly SavedSimulation[], whole: boolean) => Promise<void>;
  /** Every run has a cheer now, also those made without one. */
  cheer: boolean;
  /** After its rows were saved, with the line they are in now. */
  onSaved: (line: string) => Promise<void>;
}) {
  const developer = useDeveloperMode(), challengeId = challenge.id;
  const [runKey, setRunKey] = useState(startRun);
  const [tab, setTab] = useState<"steps" | "builds" | "players">("steps");
  const [copied, setCopied] = useState<"link" | "text" | null>(null);
  const source = entry.runs.find((r) => r.key === runKey) ?? entry.runs[0]!;
  const mine = guestId !== null && source.guestId === guestId;
  /** The run as it was made; `run` is the one looked at, with or without its setup. */
  const made = result(source);
  const [setupOn, setSetupOn] = useState<boolean | null>(noSetup ? false : null);
  const chained = isChain(entry);
  const withSetup = !chained && isRun(made) && made.fresh !== null && (setupOn ?? setupPays(made));
  const shownRun = (r: MaxResult | undefined) => (!chained && isRun(r) && r.fresh && !(setupOn ?? setupPays(r)) ? r.fresh : r);
  const run = shownRun(made);
  const battle = exported.battles.find((b) => b.circuit === circuit && b.slot === entry.slot) ?? null;
  const rotation = useMemo(() => (isRun(run) ? rotationOf(run.session, (id) => catalog.byId.get(id)?.label ?? id) : null), [run, catalog]);
  const saved = source.saved;
  /** Changes made under Builds; they stay while another tab or circuit is looked at. */
  const [draft, setDraft] = useState<RotationDraft>(NO_DRAFT);
  useEffect(() => setDraft(NO_DRAFT), [saved.id, source.key]);
  const mayLeave = () => !isChanged(draft) || window.confirm("Discard the changes to the builds?");
  const notes = isRun(run) ? runNotes(source, run, leaderType) : null;
  const all = entry.runs.map((r) => shownRun(result(r)));
  const chainLuck = chained && all.every(isRun) ? luckNote(chainOutcome(all)) : "";
  // A run repeated after a first one doesn't clear a stage by itself.
  const played = all.every(isRun) && (chained || entry.runs.length === 1) && source.shared?.run !== "next" ? all : null;
  // The same runs come in a new list on every render.
  const kept = useRef(played);
  if (played?.length !== kept.current?.length || played?.some((r, i) => r !== kept.current![i])) kept.current = played;
  const attacks = useMemo(() => kept.current?.map((r, i): ChainAttack => ({ session: r.session, plan: r.played, tickets: entry.runs[i]!.tickets, teamId: entry.runs[i]!.team?.id ?? null, enemySetup: r.enemySetup, details: null, rows: null, gear: r.ownGear })) ?? null, [kept.current]);
  const field = useMemo(() => fieldIn(exported, entry.slot, circuit), [exported, entry.slot, circuit]);
  // The address names the version shown, for sharing.
  useEffect(() => { showRotationInUrl(saved.id); return () => showRotationInUrl(null); }, [saved.id]);
  const name = saved.name || entry.name;
  async function saveRows(rows: number[], copy: boolean, played: MaxRun) {
    const id = await saveSimulation(rotationRecord({ challengeId, kit: played.kit, session: played.session, name: copy ? copyName(name) : name, line: copy ? null : source.key, shared: copy ? null : source.shared, found: played.found, rows: rowsInBattle(rows, played.steps.map((s) => s.turn)),
      origin: { slot: entry.slot, circuit, teamId: source.team?.id ?? null, tickets: source.tickets, memberId: null, enemySetup: played.enemySetup, gear: played.ownGear } }));
    await onSaved(copy ? `saved:${id}` : source.key);
  }
  // Every attack of a chain counts, since the later ones go on from the one that changes.
  const changing = chained ? entry.runs : [source], runsNow = chained ? all : [run];
  const context = (withCheer: boolean) => maxContext(entry.slot, { exported, challenge, circuit, access, catalog, cheer: withCheer });
  const playBuilds = async (d: RotationDraft) => (await playDraft(changing, source.attack, d, context(cheer))).runs.map((r) => shownRun(r) as MaxRun);
  async function saveBuilds(d: RotationDraft, copy: boolean) {
    const { recipe, runs: [first, ...later] } = await playDraft(changing, source.attack, d, context(false)), [{ team, tickets, key, shared }] = changing as [RotationRunSource];
    const into = copy ? { line: null, shared: null } : { line: key, shared };
    const record = rotationRecord({ challengeId, kit: first!.kit, session: first!.session, name: copy ? copyName(name) : name, ...into, found: recipe.found, rows: recipe.rows,
      origin: { slot: entry.slot, circuit, teamId: team?.id ?? null, tickets, memberId: null, enemySetup: recipe.enemySetup, gear: recipe.gear },
      later: later.map((r, i) => ({ session: r.session, plan: r.played, tickets: changing[i + 1]!.tickets, teamId: changing[i + 1]!.team?.id ?? null, enemySetup: r.enemySetup, details: null, rows: r.rows, gear: r.ownGear })) });
    const id = await saveSimulation(rebuiltRecord(record, recipe, into));
    setDraft(NO_DRAFT);
    await onSaved(copy ? `saved:${id}` : source.key);
  }
  const copy = async (what: "link" | "text") => {
    try {
      await navigator.clipboard.writeText(what === "link" ? rotationLink(saved.id, { plan: challengeId, tool: "rotations" })
        : isRun(run) ? rotationText(run, (id) => catalog.byId.get(id)?.trainerName ?? id) : "");
      setCopied(what);
      window.setTimeout(() => setCopied(null), 2000);
    } catch (e) { onError(message(e)); }
  };
  return (
    <>
      <header className="rot-head">
        <TeamPreview team={[...source.pairIds]} catalog={catalog} />
        <div className="rot-title"><h3 className="rot-heading">{entry.name}</h3><span>{leaderName} C{circuit} · {count(source.tickets, "ticket")} <GuestBadge name={source.guestName} /> <NeutralNote entry={entry} leaderType={leaderType} /> <Verdict entry={entry} result={(r) => shownRun(result(r))} /></span></div>
        <div className="button-row">
          <button className="primary-button" type="button" disabled={!isRun(run) || cheer || (chained && readOnly)} title={cheer ? "Set Cheer to As planned to edit it" : chained && readOnly ? "Guests can't open several attacks in a row in the simulator" : ""} onClick={() => {
            if (!mayLeave()) return;
            // With its setup, whatever is looked at: saving it would otherwise lose the setup.
            if (isChain(entry)) onEdit({ savedId: saved.id, origin: { slot: entry.slot, circuit: saved.circuit, teamId: saved.teamId } });
            else if (isRun(made)) onEdit({ session: made.session, kit: made.kit, details: made.details, rows: made.rows && rowsInBattle(made.rows, made.steps.map((s) => s.turn)), name, line: source.key, shared: source.shared, guestId: source.guestId, found: made.found,
              origin: { slot: entry.slot, circuit, teamId: source.team?.id ?? null, tickets: source.tickets, memberId: null, enemySetup: made.enemySetup, gear: made.ownGear } });
          }}>Edit in simulator</button>
          <button className="ghost-button" type="button" disabled={!isRun(run)} onClick={() => void copy("text")}>{copied === "text" ? "Text copied" : "Copy as text"}</button>
          <button className="ghost-button" type="button" onClick={() => void copy("link")}>{copied === "link" ? "Link copied" : "Copy link"}</button>
          {isAdmin && source.versions.length > 1 && <button className="ghost-button danger" type="button" onClick={() => {
            if (window.confirm(`Delete the newest version of "${name}"? The one before it comes back.`)) onDelete([saved], false).catch((e) => onError(message(e)));
          }}>Undo last edit</button>}
          {(isAdmin || mine) && <button className="ghost-button danger" type="button" onClick={() => { if (window.confirm(`Delete "${name}"${source.versions.length > 1 ? " and its older versions" : ""}${source.shared ? " for every leader and Gym Battle" : ""}?`)) onDelete(source.versions, true).catch((e) => onError(message(e))); }}>Delete</button>}
          <button className="ghost-button" type="button" onClick={() => { if (mayLeave()) onClose(); }}>{backTo === "All rotations" ? backTo : `Back to ${backTo}`}</button>
        </div>
      </header>
      {folders}
      {reports}
      {controls}
      {entry.runs.length > 1 && (
        <div className="tab-row" role="tablist" aria-label="Run">
          {entry.runs.map((r) => <button key={r.key} type="button" role="tab" aria-selected={r === source} className={`tab-button ${r === source ? "active" : ""}`} onClick={() => { if (r !== source && mayLeave()) setRunKey(r.key); }}>{r.label}</button>)}
        </div>
      )}
      {!run ? <p className="helper">Working out the damage…</p> : !isRun(run) ? <p className="warning">{run.error}</p> : (
        <>
          {!chained && isRun(made) && made.fresh && <SetupChoice made={made} fresh={made.fresh} on={withSetup} onChange={setSetupOn} leaderType={leaderType} teams={setupTeams} catalog={catalog} typeCatalog={typeCatalog} />}
          <div className="rot-enemies">
            {run.health.map((e) => (
              <article key={e.id} className="rot-enemy">
                <div className="rot-target"><strong>{e.label}</strong><HealthFigure enemy={e} /><HealthBar enemy={e} />{e.maxHp && <small>of {formatDamage(e.maxHp)} at the end</small>}</div>
              </article>
            ))}
          </div>
          <ul className="rotation-conditions">
            {(chained || !(isRun(made) && made.fresh)) && notes!.needs.map((n) => <li key={n}>{n}.</li>)}
            {notes!.luck && <li>{notes!.luck}.</li>}
            {source.before && <li>Starts from the damage, stat drops, rebuffs and conditions that {source.before.label.toLowerCase()} leaves.</li>}
            {chainLuck && <li>All attacks together: {chainLuck[0]!.toLowerCase() + chainLuck.slice(1)}.</li>}
            {source.shared?.run === "next" && <li>Shown with the enemies at full health, so the damage of the run before isn't taken off.</li>}
            {unneeded(run) > 0 && <li>Every enemy is down before the last {count(unneeded(run), "step")}, so {unneeded(run) === 1 ? "it isn't" : "they aren't"} counted.</li>}
            {notes!.untried && <li>Found by the engine and not tried in game yet, so check that the team survives {count(usedActions(run), "action")}.</li>}
            {isEdited(source) && <li>{editedText(saved)}, so it can differ from what its note says.</li>}
            {source.shared?.note && <li>{source.shared.note}</li>}
            {run.details.unmodelled.length > 0 && <li>Some enemy effects aren't counted, so real damage may be lower.</li>}
            {run.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
          {attacks && field && run.health.every((e) => e.maxHp) && <ChainCheck kit={run.kit} attacks={attacks} field={field} delaySync leaderType={entry.attackType ?? leaderType} teams={teams} members={members} access={access} catalog={catalog} />}
          <div className="tab-row" role="tablist">
            <button type="button" role="tab" aria-selected={tab === "steps"} className={`tab-button ${tab === "steps" ? "active" : ""}`} onClick={() => setTab("steps")}>Timeline</button>
            <button type="button" role="tab" aria-selected={tab === "builds"} className={`tab-button ${tab === "builds" ? "active" : ""}`} onClick={() => setTab("builds")}>Builds{isChanged(draft) && " (not saved)"}</button>
            <button type="button" role="tab" aria-selected={tab === "players"} className={`tab-button ${tab === "players" ? "active" : ""}`} onClick={() => setTab("players")}>Compare players</button>
          </div>
          {tab === "steps" ? (
            <RotationTimeline key={`${saved.id}${withSetup}`} run={run} catalog={catalog} developer={developer} saveHint={chained ? "Open it in the simulator to change the rows of a chain." : cheer ? "Set Cheer to As planned to save these rows." : isRun(made) && run !== made ? "Turn the setup on to save these rows." : null} copyOnly={guestId !== null && !mine} onSave={readOnly ? null : (rows, copy) => saveRows(rows, copy, run)} />
          ) : tab === "builds" ? (
            <RotationBuilds key={`${saved.id}${source.key}`} run={run} all={runsNow.every(isRun) ? runsNow : [run]} attack={chained ? source.attack : 0} name={name} draft={draft} onDraft={setDraft} onPlay={playBuilds} onSave={readOnly ? null : saveBuilds} copyOnly={guestId !== null && !mine}
              access={access} members={members} catalog={catalog} simulations={simulations} isAdmin={isAdmin} onOpenBuild={onOpenBuild} />
          ) : rotation && battle && (
            <RotationCompare kit={run.kit} rotation={rotation} recordedName="Full investment" battle={battle} opponentCount={3} enemySetup={run.enemySetup} after={run.before?.session ?? null} tickets={source.tickets} ticketTable={exported.tickets} team={source.team}
              leaderType={entry.attackType ?? leaderType} members={members} access={access} catalog={catalog} developer={developer} />
          )}
          {developer && (
            <details className="rot-more"><summary>How this was calculated</summary>
              <ul><li>Gear: {run.gear}.</li>{run.details.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></details>
          )}
        </>
      )}
    </>
  );
}

/** What a search assumes about the attack. */
interface FindOptions { actions: number; tickets: TicketCount; weakened: boolean }
/** Enemies as earlier attacks can leave them. */
const WEAKENED: EnemySetupState = { defenseRank: -6, specialDefenseRank: -6, rebuffRanks: 3 };

/** Looks for a rotation, its sync grids and lucky skills with the damage engine, everyone at full investment, and saves it for the gym. */
async function findRotation({ team, how, slot, circuit, challenge, exported, access, catalog, onCancel }: {
  team: TeamTemplate; how: FindOptions; slot: number; circuit: number; challenge: GymChallenge; exported: ChallengeExport; access: BuildAccess; catalog: PairCatalog; onCancel: (cancel: () => void) => void;
}): Promise<void> {
  const kit = await loadBattleKit();
  const context = { battles: exported.battles, slot, circuit, ticketTable: exported.tickets, leaderType: challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "", access, catalog, cheer: false };
  const slots = await Promise.all(team.slots.map((s) => maxSlot(kit, s.pairId, catalog.byId.get(s.pairId)?.label ?? s.pairId, access)));
  const enemySetup = how.weakened ? WEAKENED : {};
  const { setup } = await startAtMax(kit, slots, team, enemySetup, how.tickets, context);
  const search = startGridFinder(setup, how.actions);
  onCancel(search.cancel);
  const { steps, grids, luckySkills } = await search.found;
  const builds = setup.builds.map((b, i) => ({ ...(b as SessionBuild), selectedGridCellIds: grids![i]!, luckySkillId: luckySkills![i]! })) as SessionSetup["builds"];
  const played = replayRotation(kit.engine, startFrom(kit.engine, { ...setup, builds }), steps).session;
  const record = rotationRecord({ challengeId: challenge.id, kit, session: played, name: team.name, found: true, origin: { slot, circuit, teamId: team.id, tickets: how.tickets, memberId: null, enemySetup } });
  if (!record.totalMax) throw new Error("no move does damage here");
  await saveSimulation(record);
}

/** Teams without a rotation, and a button that finds one for each. */
function FindMissing({ teams, catalog, find, onSaved }: {
  teams: TeamTemplate[]; catalog: PairCatalog; find: (team: TeamTemplate, how: FindOptions, onCancel: (cancel: () => void) => void) => Promise<void>; onSaved: () => Promise<void>;
}) {
  const [actions, setActions] = useState(usualActions(1));
  const [tickets, setTickets] = useState<TicketCount>(1);
  const [weakened, setWeakened] = useState(false);
  const [running, setRunning] = useState<{ name: string; at: number; of: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  // Stopping ends the search that runs; `turn` tells an old run that it was stopped.
  const turn = useRef(0);
  const cancel = useRef<() => void>(() => {});
  const stop = () => { turn.current++; cancel.current(); setRunning(null); };
  useEffect(() => () => { turn.current++; cancel.current(); }, []);
  async function start(list: TeamTemplate[]) {
    const mine = ++turn.current;
    setProblems([]);
    for (const [i, team] of list.entries()) {
      setRunning({ name: team.name, at: i + 1, of: list.length });
      try {
        await find(team, { actions, tickets, weakened }, (c) => { cancel.current = c; if (turn.current !== mine) c(); });
        if (turn.current === mine) await onSaved();
      } catch (e) { if (turn.current === mine) setProblems((p) => [...p, `${team.name}: ${message(e)}`]); }
      if (turn.current !== mine) return;
    }
    setRunning(null);
  }
  const valid = actions >= FINDER_ACTIONS.min && actions <= FINDER_ACTIONS.max;
  return (
    <section className="rotation-missing">
      <h3 className="rot-heading">Teams without a rotation</h3>
      <p className="helper">The engine can look for a strong order, with the sync grids and lucky skills for it, at full investment, and save it for the gym. That takes a few minutes per team, longer with more tickets. A team usually gets about 9 actions per ticket; use fewer if it falls earlier.</p>
      <div className="button-row">
        <label className="field"><span>Actions</span><input type="number" min={FINDER_ACTIONS.min} max={FINDER_ACTIONS.max} value={actions} disabled={running !== null} onChange={(e) => setActions(Number(e.target.value))} /></label>
        <label className="field"><span>Tickets</span><select value={tickets} disabled={running !== null} onChange={(e) => { const chosen = Number(e.target.value) as TicketCount; setTickets(chosen); setActions(usualActions(chosen)); }}>{[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label className="field"><span>Enemies</span><select value={weakened ? "1" : "0"} disabled={running !== null} onChange={(e) => setWeakened(e.target.value === "1")}>
          <option value="0">Fresh</option><option value="1">Weakened (defenses −6, rebuff −3)</option></select></label>
        {running ? <><span role="status">Searching for {running.name}{running.of > 1 ? ` (${running.at} of ${running.of})` : ""}…</span><button className="ghost-button" type="button" onClick={stop}>Stop</button></>
          : teams.length > 1 && <button className="primary-button" type="button" disabled={!valid} onClick={() => void start(teams)}>Find for all {teams.length}</button>}
      </div>
      {problems.length > 0 && <p className="warning" role="alert">No rotation saved. {problems.join(". ")}.</p>}
      <ul>{teams.map((t) => (
        <li key={t.id}><TeamPreview team={t.slots.map((s) => s.pairId)} catalog={catalog} /><span>{t.name}</span>
          <button className="ghost-button" type="button" disabled={running !== null || !valid} aria-label={`Find a rotation for ${t.name}`} onClick={() => void start([t])}>Find a rotation</button></li>
      ))}</ul>
    </section>
  );
}
