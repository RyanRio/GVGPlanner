// Builds & Damage › Rotations: every rotation the gym saved, best damage per ticket first, with everyone at full investment
// (lib/max-rotation.ts), so a planner sees what is possible before asking who can do it. One opens in a window of its own to look at
// and to change (RotationWindow.tsx), and so does a new one.
import { useEffect, useMemo, useRef, useState } from "react";
import type { SessionBuild, SessionSetup } from "@battleplanner/engine";
import type { ChallengeExport } from "../shared/challenge-export.mjs";
import { buildChallengeExport } from "../shared/challenge-export.mjs";
import { rotationId, rotationVersions, sharedOf } from "../shared/rotation-versions.mjs";
import { rotationTypes, type OwnFolder } from "../shared/rotation-folders.mjs";
import { battleRuleKey, emptyBattlePlan } from "./lib/battle-plan";
import { loadBattleKit, startFrom } from "./lib/battle-engine";
import { formatDamage } from "./lib/damage-log";
import { maxSlot, startAtMax, type MaxRun } from "./lib/max-rotation";
import { afterSetup, damageOf, maxJobs, maxKey, rankedRun, useMaxRuns, type MaxResult } from "./lib/max-runs";
import type { OpenBuild } from "./lib/battle-builds";
import type { BuildAccess } from "./lib/member-builds-data";
import type { EnemySetupState } from "./lib/battle-engine-bridge";
import { FINDER_ACTIONS, startGridFinder, usualActions } from "./lib/rotation-finder";
import { isChain, lineOf, onePerRotation, rotationsForLeader, teamHasPairs, type RotationEntry, type RotationRunSource } from "./lib/rotation-list";
import { draftLines, dropDraft, readDraft } from "./lib/rotation-drafts";
import { rotationRecord } from "./lib/rotation-record";
import { replayRotation } from "./lib/rotation-replay";
import { deleteRotationReport, fetchRotationReports, type RotationTimeReport } from "./lib/rotation-reports-data";
import { deleteSimulation, fetchCalculatedEstimates, saveSimulation, type CalculatedEstimate, type SavedSimulation } from "./lib/simulations-data";
import { damageProfile, teamFitsBattle, teamsForLeader, type TeamTemplate, type TicketCount } from "./lib/team-planning";
import { battleFolderName, battlesOfRotations, folderPath, rotationTree, type TreeFolder } from "./lib/rotation-tree";
import { linkedRotation } from "./lib/tool-link";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { chainKey, deleteAttackChain, fetchAttackChains, type AttackChain } from "./lib/attack-chains-data";
import { chainOf, useChainResults, type ChainJob } from "./lib/chain-results";
import { fieldIn } from "./lib/attack-chain";
import { chainSources } from "./ChainResult";
import { chainDamage, ChainRow, chainWidest } from "./ChainRow";
import { GuestBadge } from "./GuestBadge";
import { FolderBrowser, FolderForm, RotationFolderPicker } from "./RotationFolders";
import { count, editedText, isEdited, isRun, message, NeutralNote, runNotes, usedActions, Verdict } from "./RotationNotes";
import { RotationReports } from "./RotationReports";
import { RotationWindow, type OpenRotation, type RotationWindowSetup } from "./RotationWindow";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

const sideShare = (run: MaxRun) => (run.enemies.length > 1 ? run.sides / (run.enemies.length - 1) : 0);

/** What was looked at last, which stays when another tab is opened in between. */
interface View { pickedId: string; leader: number | "all"; tickets: TicketCount | "any"; folderKey: string }
let lastView: View | null = null;

/** A Gym Battle and what is looked at in it. */
interface PickedBattle { challenge: GymChallenge; exported: ChallengeExport | null; slot: number; circuit: number; circuitCount: number; onSelectBattle: (slot: number, circuit: number) => void }

export default function Rotations({ picked, challenges: known, templates, typeCatalog, simulations: allSimulations, folders: ownFolders, members, catalog, access, isAdmin, readOnly, guestId, pick, onPicked, onChanged, onFoldersChanged, windowSetup, onOpenBuild, usedIn, onChain, profileId, onOpenChain }: {
  /** Whoever looks at it. */ profileId: string; /** Opens a saved chain of the picked Gym Battle in the chain builder. */ onOpenChain: (chain: AttackChain) => void;
  /** The battles of the plan that use a rotation, by its line; for the picked Gym Battle. */ usedIn: (line: string) => string[];
  /** Opens the chain builder with these runs, on the picked Gym Battle. */ onChain: (slot: number, circuit: number, name: string, runs: readonly RotationRunSource[]) => void;
  /** The one picked at the top of the page. Rotations of another Gym Battle are looked at in theirs. */ picked: PickedBattle;
  /** Every Gym Battle; empty when only the picked one is known. */ challenges: readonly GymChallenge[];
  templates: TeamTemplate[]; typeCatalog: TypePairEntry[]; /** Of every Gym Battle. */ simulations: SavedSimulation[]; members: ImportedMember[]; catalog: PairCatalog; access: BuildAccess; isAdmin: boolean;
  /** The shared guest login: nothing can be saved. */ readOnly: boolean; /** The linked guest looking at it. */ guestId: string | null;
  /** The gym's own folders; null when the database has none yet. */
  folders: OwnFolder[] | null; onFoldersChanged: () => Promise<void>;
  /** Opened from a team card: one of its rotations, or a new one for it. */
  pick: OpenRotation | null; onPicked: () => void;
  /** After a rotation was saved or deleted. */
  onChanged: () => Promise<void>;
  /** What the rotation window needs besides. */ windowSetup: RotationWindowSetup;
  onOpenBuild?: OpenBuild;
}) {
  const [view] = useState(() => (lastView && lastView.pickedId !== picked.challenge.id ? { ...lastView, leader: "all" as const } : lastView));
  const [leader, setLeader] = useState<number | "all">(view?.leader ?? "all");
  const [tickets, setTickets] = useState<TicketCount | "any">(view?.tickets ?? "any");
  const [cheer, setCheer] = useState(false);
  /** Every rotation is looked at without the setup run it is made for. */
  const [noSetup, setNoSetup] = useState(false);
  /** "" = all; else a folder's key. */
  const [folderKey, setFolderKey] = useState(view?.folderKey ?? "");
  useEffect(() => { lastView = { pickedId: picked.challenge.id, leader, tickets, folderKey }; }, [picked.challenge.id, leader, tickets, folderKey]);

  /* ---------- every rotation in its folder, and the Gym Battle of the open one ---------- */
  const challenges = useMemo(() => (known.some((c) => c.id === picked.challenge.id) ? known.map((c) => (c.id === picked.challenge.id ? picked.challenge : c)) : [picked.challenge]), [known, picked.challenge]);
  const homes = useMemo(() => battlesOfRotations(allSimulations, challenges), [allSimulations, challenges]);
  const types = useMemo(() => rotationTypes(allSimulations, { weaknessOf: (s, id) => challenges.find((c) => c.id === id)?.leaders.find((l) => l.slotNumber === s)?.weaknessType, typeOf: (id) => catalog.byId.get(id)?.type }), [allSimulations, challenges, catalog]);
  /** Saved chains that somebody put in a folder; the others are only on the Chains page. */
  const [chains, setChains] = useState<AttackChain[]>([]);
  useEffect(() => { fetchAttackChains(null).then((all) => setChains(all ?? []), (e) => setError(message(e))); }, []);
  const filed = useMemo(() => { const ids = new Set((ownFolders ?? []).flatMap((f) => f.rotations)); return chains.filter((c) => ids.has(chainKey(c.id)) && challenges.some((b) => b.id === c.challengeId)); }, [chains, ownFolders, challenges]);
  /** Those with rotations, newest first. */
  const battles = useMemo(() => {
    const filled = new Set([...homes.values(), ...filed.map((c) => c.challengeId)]), found = challenges.filter((c) => filled.has(c.id)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return found.length ? found : [picked.challenge];
  }, [homes, filed, challenges, picked.challenge]);
  const tree = useMemo(() => rotationTree(battles, homes, types, ownFolders ?? [], new Map(filed.map((c) => [chainKey(c.id), c.challengeId]))), [battles, homes, types, ownFolders, filed]);
  const path = folderPath(tree, folderKey), folder = path.at(-1) ?? null, ownFolder = folder?.own ?? null;
  /** Where a folder's rotations are played. Among all of them, the picked Gym Battle if it has any, else the newest that does. */
  const battleIn = (f: TreeFolder | null) => (f ? f.battle ?? picked.challenge.id : battles.some((b) => b.id === picked.challenge.id) ? picked.challenge.id : battles[0]!.id);
  /** Of the open rotation, when it isn't the folder's. */
  const [openIn, setOpenIn] = useState<string | null>(pick ? picked.challenge.id : null);
  const battleId = openIn ?? battleIn(folder), challenge = challenges.find((c) => c.id === battleId) ?? picked.challenge, isPicked = challenge.id === picked.challenge.id;
  const simulations = useMemo(() => allSimulations.filter((s) => s.challengeId === null || s.challengeId === challenge.id), [allSimulations, challenge.id]);
  /** What is looked at in another Gym Battle than the picked one. */
  const [other, setOther] = useState<{ battle: string; slot: number; circuit: number } | null>(null);
  const circuitCount = isPicked ? picked.circuitCount : Math.max(emptyBattlePlan().circuitCount, ...simulations.filter((s) => s.challengeId !== null).map((s) => s.circuit));
  const { slot, circuit } = isPicked ? picked : other?.battle === challenge.id ? other : { slot: challenge.leaders[0]?.slotNumber ?? 1, circuit: Math.min(picked.circuit, circuitCount) };
  const select = (battle: string, s: number, c: number) => { if (battle === picked.challenge.id) picked.onSelectBattle(s, c); else setOther({ battle, slot: s, circuit: c }); };
  const onSelectBattle = (s: number, c: number) => select(challenge.id, s, c);
  const exported = useMemo(() => {
    if (isPicked) return picked.exported;
    try { return buildChallengeExport({ challenge, circuitCount, exportedAt: "", source: "local" }); } catch { return null; }
  }, [isPicked, picked.exported, challenge, circuitCount]);
  /** The picked Gym Battle's come with the page. */
  const [estimates, setEstimates] = useState<{ battle: string; list: CalculatedEstimate[] } | null>(null);
  const loadEstimates = async () => { if (!isPicked) setEstimates({ battle: challenge.id, list: await fetchCalculatedEstimates(challenge.id) }); };
  useEffect(() => { loadEstimates().catch((e) => setError(message(e))); }, [challenge.id, isPicked]);
  const setup: RotationWindowSetup = isPicked ? windowSetup : { ...windowSetup, calculated: estimates?.battle === challenge.id ? estimates.list : [], onEstimatesChanged: loadEstimates };
  const [folderForm, setFolderForm] = useState<"new" | "edit" | null>(null);
  const [open, setOpen] = useState<OpenRotation | null>(pick);
  /** Rotations with changes that are only in this browser. */
  const [unsaved, setUnsaved] = useState<ReadonlySet<string | null>>(new Set());
  useEffect(() => setUnsaved(draftLines(challenge.id)), [challenge.id, open]);
  function close() { setOpen(null); setOpenIn(null); setError(""); }
  const [error, setError] = useState("");
  const [linked] = useState(linkedRotation);

  /** Opens a rotation in its own Gym Battle, wherever the list is; one for any of them in the picked one. */
  function openSaved(sim: SavedSimulation, onCircuit?: number) {
    const line = lineOf(sim), shared = sharedOf(rotationVersions(allSimulations).get(line) ?? [sim]), id = homes.get(rotationId(line, shared)) ?? picked.challenge.id;
    const at = challenges.find((c) => c.id === id)!, s = sim.leaderSlot ?? at.leaders.find((l) => l.weaknessType === shared?.leaderType)?.slotNumber ?? (id === picked.challenge.id ? picked.slot : at.leaders[0]?.slotNumber ?? 1);
    setOpenIn(id); setOpen({ line, slot: s });
    if (onCircuit) select(id, s, onCircuit); else if (id !== challenge.id) select(id, s, circuit);
  }
  useEffect(() => {
    if (pick) onPicked();
    else if (linked) {
      const sim = allSimulations.find((s) => s.id === linked);
      if (sim) openSaved(sim, sim.circuit); else setError("The linked rotation was deleted.");
    }
  }, []);

  const [reports, setReports] = useState<RotationTimeReport[]>([]);
  useEffect(() => { fetchRotationReports().then(setReports, (e) => setError(message(e))); }, []);
  const deleteReport = !isAdmin ? null : (r: RotationTimeReport) => {
    if (window.confirm(`Delete this report by ${r.reportedBy}?`)) deleteRotationReport(r.id).then(() => setReports((all) => all.filter((x) => x.id !== r.id)), (e) => setError(message(e)));
  };

  const byLeader = useMemo(() => new Map(challenge.leaders.map((l) => [l.slotNumber, rotationsForLeader(challenge, l.slotNumber, templates, simulations)])), [challenge, templates, simulations]);
  const entries = useMemo(() => (leader === "all" ? [...byLeader.values()].flat() : byLeader.get(leader) ?? [])
    .filter((e) => (tickets === "any" || e.runs.some((r) => r.tickets === tickets)) && (homes.get(e.id) ?? challenge.id) === challenge.id && (!folder || folder.rotations.includes(e.id))), [byLeader, leader, tickets, folder, homes, challenge.id]);
  const openEntry = open?.line ? byLeader.get(open.slot)?.find((e) => e.runs.some((r) => r.key === open.line)) ?? null : null;
  const shown = useMemo(() => (openEntry ? [openEntry] : entries), [openEntry, entries]);
  const jobs = useMemo(() => (exported ? maxJobs(shown, { exported, challenge, circuit, access, catalog, cheer: cheer && !openEntry }) : []), [shown, exported, challenge, circuit, access, catalog, cheer, openEntry]);
  const results = useMaxRuns(jobs);
  const madeFor = (entry: RotationEntry, run: RotationRunSource) => results.get(maxKey(entry, run));
  const resultOf = (entry: RotationEntry, run: RotationRunSource) => { const r = madeFor(entry, run); return noSetup && !isChain(entry) && isRun(r) ? r.fresh ?? r : r; };
  const leaderOf = (s: number) => challenge.leaders.find((l) => l.slotNumber === s);

  const ranked = entries.map((entry) => ({ entry, damage: damageOf(entry, (r) => resultOf(entry, r)) })).sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1));
  const rows = leader === "all" ? onePerRotation(ranked, (s) => leaderOf(s)?.weaknessType ?? "") : ranked;
  const chainsHere = useMemo(() => filed.filter((c) => c.challengeId === challenge.id && (leader === "all" || c.slot === leader) && (tickets === "any" || c.attempts.some((a) => a.tickets === tickets)) && (!folder || folder.rotations.includes(chainKey(c.id)))),
    [filed, challenge.id, leader, tickets, folder]);
  // On the battle each was made for, whatever circuit is picked for the rotations.
  const chainJobs = useMemo((): ChainJob[] => {
    if (!exported || open) return [];
    const sources = new Map<number, ReturnType<typeof chainSources>>();
    return chainsHere.filter((c) => fieldIn(exported, c.slot, c.circuit)).map((c) => {
      if (!sources.has(c.slot)) sources.set(c.slot, chainSources(c.slot, { exported, challenge, templates, access, catalog, members, simulations }));
      return { key: c.id, attempts: c.attempts, sources: sources.get(c.slot)!, slot: c.slot, circuit: c.circuit, players: false, brief: true };
    });
  }, [chainsHere, exported, challenge, templates, access, catalog, members, simulations, open === null]);
  const { answers: chainAnswers } = useChainResults(chainJobs);
  const listed = [...rows.map(({ entry, damage }) => ({ entry, chain: null, damage })), ...chainsHere.map((chain) => ({ entry: null, chain, damage: chainDamage(chain, chainAnswers.get(chain.id)) }))].sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1));
  const most = Math.max(1, ...chainsHere.map((c) => chainWidest(c, chainOf(chainAnswers.get(c.id)))), ...rows.flatMap(({ entry }) => entry.runs.map((r) => { const x = resultOf(entry, r); if (!isRun(x)) return 0; const { total, tickets } = rankedRun(x, r.tickets); return total / tickets; })));

  /** A folder for some circuits shows its damage in one of them. */
  const inFolder = (c: number, f: OwnFolder | null = ownFolder) => !f?.firstCircuit || (c >= f.firstCircuit && c <= f.lastCircuit!);
  const allCircuits = Array.from({ length: circuitCount }, (_, i) => i + 1);
  function openFolder(to: TreeFolder | null) {
    const f = to?.own ?? null;
    setFolderKey(to?.key ?? ""); setFolderForm(null);
    const at = battleIn(to);
    // Another Gym Battle has other leaders.
    if (at !== challenge.id) setLeader("all");
    // Not an empty folder because of the leader looked at before.
    else if (to && leader !== "all" && !byLeader.get(leader)?.some((e) => to.rotations.includes(e.id))) setLeader("all");
    const first = allCircuits.find((c) => inFolder(c, f));
    if (at === challenge.id) { if (!inFolder(circuit, f) && first) onSelectBattle(slot, first); return; }
    // The circuit stays, if the folder has it.
    const next = challenges.find((c) => c.id === at)!;
    select(at, at === picked.challenge.id ? picked.slot : next.leaders[0]?.slotNumber ?? 1, inFolder(circuit, f) ? circuit : first ?? circuit);
  }
  /** Folders are the gym's to change. */
  const canFile = ownFolders !== null && !readOnly && guestId === null;
  const folderNames = [...challenges.map((c) => battleFolderName(c.name)), "Any Gym Battle", ...types.values(), ...(ownFolders ?? []).map((f) => f.name)];
  const controls = (
    <div className="damage-controls">
      {<label className="field"><span>Leader</span>
        <select value={leader} onChange={(e) => { const next = e.target.value === "all" ? "all" : Number(e.target.value); setLeader(next); if (next !== "all") onSelectBattle(next, circuit); }}>
          <option value="all">All leaders</option>
          {challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}
        </select></label>}
      <label className="field"><span>Circuit</span>
        <select value={circuit} onChange={(e) => onSelectBattle(slot, Number(e.target.value))}>{allCircuits.filter((c) => c === circuit || inFolder(c)).map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
      {<label className="field"><span>Tickets per run</span>
        <select value={tickets} onChange={(e) => setTickets(e.target.value === "any" ? "any" : Number(e.target.value) as TicketCount)}>
          <option value="any">Any</option>{[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}
        </select></label>}
      <label className="field"><span>Cheer</span>
        <select value={cheer ? "1" : "0"} onChange={(e) => setCheer(e.target.value === "1")}><option value="0">As planned</option><option value="1">Always +50%</option></select></label>
      {<label className="field"><span>Setup run</span>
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
    try { await deleteVersions(versions); for (const r of lines) dropDraft(challenge.id, r.key); } catch (e) { setError(`"${entry.name}" was not fully deleted: ${message(e)}`); } finally { setDeleting(null); }
  }
  const mayDelete = (chain: AttackChain) => !readOnly && (isAdmin || chain.createdBy === profileId);
  async function deleteChain(chain: AttackChain) {
    if (!window.confirm(`Delete the chain "${chain.name}"? Its rotations stay. This can't be undone.`)) return;
    setDeleting(chain.id); setError("");
    try { await deleteAttackChain(chain.id); setChains((all) => all.filter((c) => c.id !== chain.id)); } catch (e) { setError(message(e)); } finally { setDeleting(null); }
  }
  const canDelete = (entry: RotationEntry) => !readOnly && (isAdmin || (guestId !== null && entry.runs.every((r) => r.guestId === guestId)));

  /** A rotation that isn't there any more closes. */
  const rotationWindow = open && (open.line === null || openEntry) && (
    <RotationWindow key={challenge.id} open={open} entry={openEntry} base={(r) => openEntry ? madeFor(openEntry, r) : undefined} startWithoutSetup={noSetup} exported={exported} circuit={circuit} circuitCount={circuitCount}
      onSelectBattle={(s, c) => { onSelectBattle(s, c); setOpen((o) => (o?.line === null && o.slot !== s ? { ...o, slot: s, teamId: null } : o)); }}
      challenge={challenge} templates={templates} typeCatalog={typeCatalog} simulations={simulations} members={members} catalog={catalog} access={access} isAdmin={isAdmin} readOnly={readOnly} guestId={guestId} onOpenBuild={onOpenBuild} setup={setup}
      usedIn={isPicked && openEntry ? [...new Set(openEntry.runs.flatMap((r) => usedIn(r.key)))] : []} chainBlocked={isPicked ? "" : `Pick ${battleFolderName(challenge.name)} at the top of the page first`} onChain={(runs) => onChain(open.slot, circuit, openEntry!.name, runs)}
      folders={openEntry && canFile && <RotationFolderPicker rotation={openEntry.id} type={`${openEntry.anyLeader ? "Any Gym Battle" : battleFolderName(challenges.find((c) => c.id === homes.get(openEntry.id))?.name ?? challenge.name)} › ${types.get(openEntry.id) ?? ""}`} folders={ownFolders} taken={folderNames} circuitCount={circuitCount} onChanged={onFoldersChanged} onError={setError} />}
      reports={openEntry && <RotationReports reports={reports.filter((r) => openEntry.runs.some((run) => run.versions.some((v) => v.id === r.simulationId)))} onDelete={deleteReport} />}
      onLine={(line) => setOpen({ line, slot: open.slot })} onSaved={async (line) => { await onChanged(); setOpen({ line, slot: open.slot }); }}
      onDelete={async (versions, whole) => { try { await deleteVersions(versions); } finally { if (whole) close(); } }} onClose={close} />
  );
  /** At most one per Gym Battle. */
  const unsavedNew = useMemo(() => challenges.flatMap((c) => { const draft = readDraft(c.id, null); return draft ? [{ battle: c, draft }] : []; }), [unsaved, challenges]);
  const without = leader === "all" ? [] : teamsForLeader(templates, challenge, leader).filter((t) => t.purpose === "attack" && t.slots.length === 3
    && !(byLeader.get(leader) ?? []).some((e) => e.runs.some((r) => r.team?.id === t.id || teamHasPairs(t, r.pairIds)))
    && teamFitsBattle(t, damageProfile(t, typeCatalog, catalog.byId), battleRuleKey(challenge, circuit, leader), leaderOf(leader)?.weaknessType ?? ""));
  return (
    <div className="step-body rotations">
      {error && <p className="warning" role="alert">{error}</p>}
      {rotationWindow}
      <div className="button-row">
        <button className="primary-button" type="button" disabled={!exported} onClick={() => setOpen({ line: null, slot: leader === "all" ? slot : leader, teamId: null })}>New rotation</button>
      </div>
      {unsavedNew.map(({ battle, draft }) => (
        <div key={battle.id} className="unsaved-rotation">
          <p><strong>{draft.name}</strong> <small>New rotation, not saved yet · {battleFolderName(battle.name)} · {battle.leaders.find((l) => l.slotNumber === draft.slot)?.leaderName} C{draft.circuit}</small></p>
          <div className="button-row">
            <button className="ghost-button" type="button" onClick={() => { setOpenIn(battle.id); select(battle.id, draft.slot, draft.circuit); setOpen({ line: null, slot: draft.slot, teamId: null, resume: true }); }}>Continue</button>
            <button className="ghost-button danger" type="button" onClick={() => { if (window.confirm(`Discard "${draft.name}"? It was never saved.`)) { dropDraft(battle.id, null); setUnsaved(draftLines(challenge.id)); } }}>Discard</button>
          </div>
        </div>
      ))}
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
        <p className="helper">Average damage per ticket at full investment, with the gym's builds and gear.</p>
        <div className="rot-legend" aria-hidden="true"><span className="center">Center</span><span className="sides">Sides</span></div>
      </div>
      <RotationReports reports={reports} onDelete={deleteReport} onOpen={(r) => {
        const sim = allSimulations.find((x) => x.id === r.simulationId);
        return sim ? () => openSaved(sim) : null;
      }} />
      {battles.length > 1 && (!folder || folder.folders.some((f) => f.battle !== folder.battle)) && <p className="helper">This lists {battleFolderName(challenge.name)}. Open another Gym Battle's folder for its rotations.</p>}
      {listed.length ? (
        <ol className="rotation-list">
          {listed.map(({ entry, chain, damage }) => chain ? (
            <li key={chain.id} className={mayDelete(chain) ? "deletable" : ""}>
              <button type="button" className="rotation-row" onClick={() => { if (isPicked) onOpenChain(chain); else setError(`Pick ${battleFolderName(challenge.name)} at the top of the page to open "${chain.name}".`); }}>
                <ChainRow chain={chain} answer={chainAnswers.get(chain.id)} damage={damage} most={most} leader={leaderOf(chain.slot)} simulations={simulations} catalog={catalog} folders={(ownFolders ?? []).filter((f) => f !== ownFolder && f.rotations.includes(chainKey(chain.id))).map((f) => f.name)} />
              </button>
              {mayDelete(chain) && <button type="button" className="ghost-button danger rotation-delete" disabled={deleting !== null} aria-label={`Delete ${chain.name}`} onClick={() => void deleteChain(chain)}>{deleting === chain.id ? "Deleting…" : "Delete"}</button>}
            </li>
          ) : (
            <li key={`${entry.slot}${entry.id}`} className={canDelete(entry) ? "deletable" : ""}>
              <button type="button" className="rotation-row" onClick={() => setOpen({ line: entry.runs[0]!.key, slot: entry.slot })}>
                <RotationRow unsaved={entry.runs.some((r) => unsaved.has(r.key))} entry={entry} damage={damage} result={(r) => resultOf(entry, r)} most={most} leader={leader === "all" ? `${leaderOf(entry.slot)?.leaderName} · ${leaderOf(entry.slot)?.weaknessType} weak` : ""}
                  leaderType={leaderOf(entry.slot)?.weaknessType ?? ""} catalog={catalog} folders={(ownFolders ?? []).filter((f) => f !== ownFolder && f.rotations.includes(entry.id)).map((f) => f.name)} />
              </button>
              {canDelete(entry) && <button type="button" className="ghost-button danger rotation-delete" disabled={deleting !== null} aria-label={`Delete ${entry.name}`} onClick={() => void deleteEntry(entry)}>{deleting === entry.id ? "Deleting…" : "Delete"}</button>}
            </li>
          ))}
        </ol>
      ) : folder ? <p className="empty-state">{folder.rotations.length ? `Nothing in ${folder.name} fits this leader and number of tickets.` : ownFolder?.rotations.length ? `What was in ${folder.name} was deleted.` : `${folder.name} is empty.${canFile ? " Open a rotation to put it in." : ""}`}</p>
        : <p className="empty-state">No rotations {leader === "all" ? "yet. Pick a leader to find some for its teams, or press New rotation." : `for ${leaderOf(leader)?.leaderName} yet${tickets === "any" ? "" : ` with ${count(tickets, "ticket")}`}.`}</p>}
      {leader === "all" ? rows.length > 0 && <p className="helper">Pick a leader to find rotations for teams that have none.</p>
        : without.length > 0 && exported && (
          <FindMissing key={`${leader}-${circuit}`} teams={without} catalog={catalog} onSaved={onChanged} find={(team, how, onCancel) => findRotation({ team, how, slot: leader, circuit, challenge, exported, access, catalog, onCancel })} />
        )}
    </div>
  );
}

function RotationRow({ unsaved, entry, damage, result, most, leader, leaderType, catalog, folders }: {
  entry: RotationEntry; damage: number | null | undefined; result: (run: RotationRunSource) => MaxResult | undefined; most: number; leader: string; leaderType: string; catalog: PairCatalog;
  /** The other folders of the gym it is in. */ folders: readonly string[]; /** Has changes that are only in this browser. */ unsaved: boolean;
}) {
  const lone = isChain(entry) ? undefined : entry.runs.map(result).find(afterSetup), setup = isRun(lone) ? rankedRun(lone, entry.runs[0]!.tickets).setup : "none";
  return (
    <>
      <span className="rotation-title"><strong>{entry.name}</strong>{unsaved && <span className="badge unsaved">Unsaved changes</span>}<GuestBadge name={entry.runs[0]!.guestName} />{leader && <small>{leader}</small>}<NeutralNote entry={entry} leaderType={leaderType} /><Verdict entry={entry} result={result} />{folders.map((f) => <span key={f} className="badge">{f}</span>)}</span>
      <span className="rotation-total"><strong>{damage === undefined ? "…" : damage === null ? "?" : formatDamage(damage)}</strong><small>per ticket{{ none: "", counted: ", setup ticket counted", skipped: ", without setup" }[setup]}</small></span>
      {entry.runs.map((source) => {
        const run = result(source);
        const ranked = isRun(run) ? rankedRun(run, source.tickets) : null;
        const width = (figures: readonly { mean: number }[]) => ({ width: `${(figures.reduce((s, e) => s + e.mean, 0) / ranked!.tickets / most) * 100}%` });
        const notes = isRun(run) ? runNotes(run, leaderType, source.shared?.run === "next") : null;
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
                {isRun(run) && run.found && <small>Not tried in game yet</small>}
                {notes !== null && notes.skipped > 0 && <small className="rot-bad">{count(notes.skipped, "step")} not possible here</small>}
              </span>
            )}
          </span>
        );
      })}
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
      <p className="helper">Looks for a strong order, with grids and lucky skills, and saves it for the gym. Takes a few minutes per team. A team usually gets about 9 actions per ticket.</p>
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
