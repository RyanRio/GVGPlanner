// Builds & Damage › Rotations: every rotation the gym saved, best damage per ticket first, with everyone at full investment
// (lib/max-rotation.ts), so a planner sees what is possible before asking who can do it. One opens in a window of its own to look at
// and to change (RotationWindow.tsx), and so does a new one.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SessionBuild, SessionSetup } from "@battleplanner/engine";
import type { ChallengeExport } from "../shared/challenge-export.mjs";
import { buildChallengeExport } from "../shared/challenge-export.mjs";
import { rotationId, rotationVersions, sharedOf } from "../shared/rotation-versions.mjs";
import { memberFolders, rotationTypes, type MemberFolder, type OwnFolder } from "../shared/rotation-folders.mjs";
import { battleRuleKey, emptyBattlePlan, newAttempt, type BattleAttempt, type BattlePlan, type BattleReport } from "./lib/battle-plan";
import { loadBattleKit, startFrom } from "./lib/battle-engine";
import { formatDamage, type CellSummary, type RunScore } from "./lib/damage-log";
import { maxSlot, startAtMax, type MaxRun } from "./lib/max-rotation";
import { afterSetup, damageOf, maxJobs, maxKey, rankedRun, useMaxRuns, type MaxResult } from "./lib/max-runs";
import type { OpenBuild } from "./lib/battle-builds";
import type { BuildAccess } from "./lib/member-builds-data";
import type { EnemySetupState } from "./lib/battle-engine-bridge";
import { FINDER_ACTIONS, startGridFinder, usualActions } from "./lib/rotation-finder";
import { isChain, lineOf, onePerRotation, rotationsForLeader, teamHasPairs, type RotationEntry, type RotationRunSource } from "./lib/rotation-list";
import { draftLines, dropDraft, keepDraft, readDraft, type StoredDraft } from "./lib/rotation-drafts";
import { circuitOf, circuitRanges, isGeneral, isMeantFor, shownOn } from "./lib/rotation-circuits";
import { rotationRecord } from "./lib/rotation-record";
import { replayRotation } from "./lib/rotation-replay";
import { deleteRotationReport, fetchRotationReports, type RotationTimeReport } from "./lib/rotation-reports-data";
import { deleteSimulation, fetchCalculatedEstimates, saveSimulation, type CalculatedEstimate, type SavedSimulation } from "./lib/simulations-data";
import { damageProfile, teamFitsBattle, teamsForLeader, type TeamTemplate, type TicketCount } from "./lib/team-planning";
import { battleFolderName, battlesOfRotations, folderPath, rotationTree, type TreeFolder } from "./lib/rotation-tree";
import { linkedChain, linkedRotation } from "./lib/tool-link";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { chainDrafts, chainKey, deleteAttackChain, dropChainDraft, fetchAttackChains, readChainDraft, type AttackChain, type ChainPick, type OpenChain } from "./lib/attack-chains-data";
import { attemptPattern, rotationOptions, withSavedMoves } from "./lib/attempt-play";
import type { ClearChecker } from "./lib/clear-check";
import { chainsWith, partLines, partsOnlyIn } from "./lib/rotation-parts";
import { apartOf, attacksOf, columnOf, FULL_COLUMN, chainAttacks, levelsOf, putTogether, takenOut, teamGroups, teamItems, variantLabels, withMadeLevels, type VariantRow } from "./lib/rotation-variants";
import { fetchRotationVariants, saveRotationVariants } from "./lib/rotation-variants-data";
import { chainOf, useChainResults, type ChainJob } from "./lib/chain-results";
import { fieldIn } from "./lib/attack-chain";
import { shortLabel } from "./lib/pair-label";
import { chainSources } from "./ChainResult";
import { AttackPaths } from "./AttackPaths";
import { ClearTable } from "./ClearTable";
import { withReportedGear } from "./lib/reported-gear";
import { ChainWindow, type PlanChain } from "./ChainWindow";
import { chainDamage, ChainRow, chainWidest } from "./ChainRow";
import { GuestBadge } from "./GuestBadge";
import { FolderBrowser, FolderForm, RotationFolderPicker } from "./RotationFolders";
import { count, editedText, isEdited, isRun, message, NeutralNote, runNotes, usedActions, Verdict } from "./RotationNotes";
import { ReportedRotations } from "./ReportedRotations";
import { RotationReports } from "./RotationReports";
import { RotationWindow, type FirstAttack, type OpenRotation, type OtherModeSetup, type RotationWindowSetup } from "./RotationWindow";
import { fullName, mostOf, ticketsIn, VariantGrid, type VariantItem, type VariantSet } from "./RotationVariants";
import { RotationRivals, type RivalAttack } from "./RotationRivals";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, GymChallengeLeader, ImportedMember, PairCatalog } from "./types";

const sideShare = (run: MaxRun) => (run.enemies.length > 1 ? run.sides / (run.enemies.length - 1) : 0);

const NO_CELLS: readonly CellSummary[] = [];
/** What was looked at last, which stays when another tab is opened in between. */
interface View { pickedId: string; leader: number | "all"; tickets: TicketCount | "any"; meantFor: number | "any"; folderKey: string }
let lastView: View | null = null;

/** A Gym Battle and what is looked at in it. */
interface PickedBattle { challenge: GymChallenge; exported: ChallengeExport | null; slot: number; circuit: number; circuitCount: number; onSelectBattle: (slot: number, circuit: number) => void }

export default function Rotations({ picked, challenges: known, templates, typeCatalog, simulations: rawSimulations, folders: ownFolders, members, catalog, access: savedAccess, isAdmin, readOnly, guestId, pick, onPicked, onChanged, onFoldersChanged, windowSetup, onOpenBuild, usedIn, profileId, chainPick, onChainPicked, onPlanChain, checker, plan, scores, onReport, planMembers, otherMode, pickSaved }: {
  /** The Damage Challenge, for what a rotation does there. */ otherMode: OtherModeSetup; /** The id of a saved rotation to open, of any Gym Battle. */ pickSaved: string | null;
  /** Whose rotations of the plan get a folder; null: the plan is private to them. */ planMembers: readonly { id: string; name: string }[] | null;
  /** Of the picked Gym Battle, for what was reported there. */ plan: BattlePlan; scores: ReadonlyMap<string, RunScore>;
  /** Opens a battle report to correct it; null: not theirs to change. */ onReport: ((report: BattleReport) => void) | null;
  /** Whoever looks at it. */ profileId: string;
  /** Attempts of the battle plan, to try changes to them. */ chainPick: ChainPick | null; onChainPicked: () => void;
  /** Puts attacks in the plan of the picked Gym Battle; null: not theirs to change. */ onPlanChain: PlanChain | null; /** What teams without a rotation are expected to do there; null until it is loaded. */ checker: ClearChecker | null;
  /** The battles of the plan that use a rotation, by its line; for the picked Gym Battle. */ usedIn: (line: string) => string[];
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
  const [view] = useState(() => (lastView && lastView.pickedId !== picked.challenge.id ? { ...lastView, leader: "all" as const, meantFor: "any" as const } : lastView));
  const [leader, setLeader] = useState<number | "all">(view?.leader ?? "all");
  const [tickets, setTickets] = useState<TicketCount | "any">(view?.tickets ?? "any");
  /** Only rotations made for this circuit. Not the circuit of the battle that is open. */
  const [meantFor, setMeantFor] = useState<number | "any">(view?.meantFor ?? "any");
  const [cheer, setCheer] = useState(false);
  /** Every rotation is looked at without the setup run it is made for. */
  const [noSetup, setNoSetup] = useState(false);
  /** "" = all; else a folder's key. */
  const [folderKey, setFolderKey] = useState(view?.folderKey ?? "");
  useEffect(() => { lastView = { pickedId: picked.challenge.id, leader, tickets, meantFor, folderKey }; }, [picked.challenge.id, leader, tickets, meantFor, folderKey]);

  /* ---------- every rotation in its folder, and the Gym Battle of the open one ---------- */
  const challenges = useMemo(() => (known.some((c) => c.id === picked.challenge.id) ? known.map((c) => (c.id === picked.challenge.id ? picked.challenge : c)) : [picked.challenge]), [known, picked.challenge]);
  /** Those with several attacks that point to other rotations; undefined until they are loaded, null when the database can't keep them yet. */
  const [savedChains, setChains] = useState<AttackChain[] | null | undefined>(undefined);
  /** Where rotations were put by hand; null: this database can't keep it yet, or it isn't loaded. */
  const [variantRows, setVariantRows] = useState<VariantRow[] | null>(null);
  const loadVariants = async () => setVariantRows(await fetchRotationVariants());
  useEffect(() => { loadVariants().catch((e) => setError(message(e))); }, []);
  const { saved: allSimulations, chains: leveled } = useMemo(() => withMadeLevels(rawSimulations, savedChains ?? []), [rawSimulations, savedChains]);
  const allChains = savedChains && leveled;
  useEffect(() => { fetchAttackChains(null).then(setChains, (e) => { setChains([]); setError(message(e)); }); }, []);
  const chains = useMemo(() => (allChains ?? []).flatMap((c) => {
    const battle = challenges.find((b) => b.id === c.challengeId);
    if (!battle) return [];
    // Attacks saved with only their reported damage get the moves once their team has a rotation.
    if (!c.attempts.some((a) => a.play?.reported)) return [c];
    return [{ ...c, attempts: withSavedMoves(c.attempts, rotationOptions(rotationsForLeader(battle, c.slot, templates, allSimulations.filter((s) => s.challengeId === null || s.challengeId === battle.id)))) }];
  }), [allChains, challenges, templates, allSimulations]);
  /** Only listed under those they are an attack of. */
  const parts = useMemo(() => partLines(chains), [chains]);
  const savedHomes = useMemo(() => battlesOfRotations(allSimulations, challenges), [allSimulations, challenges]);
  const homes = useMemo(() => new Map([...[...savedHomes].filter(([id]) => !parts.has(id)), ...chains.map((c): [string, string] => [chainKey(c.id), c.challengeId])]), [savedHomes, parts, chains]);
  const types = useMemo(() => {
    const weaknessOf = (s: number | null, id?: string | null) => challenges.find((c) => c.id === id)?.leaders.find((l) => l.slotNumber === s)?.weaknessType, found = rotationTypes(allSimulations, { weaknessOf, typeOf: (id) => catalog.byId.get(id)?.type });
    // Its attacks can be of any type; what they are for is the leader.
    for (const c of chains) { const type = weaknessOf(c.slot, c.challengeId); if (type) found.set(chainKey(c.id), type); }
    return found;
  }, [allSimulations, chains, challenges, catalog]);
  /** Those with rotations, newest first. */
  const battles = useMemo(() => {
    const filled = new Set(homes.values()), found = challenges.filter((c) => filled.has(c.id)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return found.length ? found : [picked.challenge];
  }, [homes, challenges, picked.challenge]);
  /** The members' folders, whoever looks at it first. */
  const planned = useMemo(() => {
    if (!planMembers || allChains === undefined) return null;
    const members = memberFolders(planMembers, plan.cells, allSimulations, chains.filter((c) => c.challengeId === picked.challenge.id)), me = savedAccess.mySlug;
    return { battle: picked.challenge.id, members: members.sort((a, b) => Number(b.id === me) - Number(a.id === me) || a.name.localeCompare(b.name)) };
  }, [planMembers, plan.cells, allSimulations, chains, allChains === undefined, picked.challenge.id, savedAccess.mySlug]);
  const tree = useMemo(() => rotationTree(battles, homes, types, ownFolders ?? [], planned), [battles, homes, types, ownFolders, planned]);
  const path = folderPath(tree, folderKey), folder = path.at(-1) ?? null, ownFolder = folder?.own ?? null, member = folder?.member ?? null;
  /** Where a folder's rotations are played. Among all of them, the picked Gym Battle if it has any, else the newest that does. */
  const battleIn = (f: TreeFolder | null) => (f ? f.battle ?? picked.challenge.id : battles.some((b) => b.id === picked.challenge.id) ? picked.challenge.id : battles[0]!.id);
  /** Of the open rotation, when it isn't the folder's. */
  const [openIn, setOpenIn] = useState<string | null>(pick ? picked.challenge.id : null);
  const battleId = openIn ?? battleIn(folder), challenge = challenges.find((c) => c.id === battleId) ?? picked.challenge, isPicked = challenge.id === picked.challenge.id;
  /** The entries of the list. A rotation for a type is played against the leader of this Gym Battle that is weak to it. */
  const groups = useMemo(() => {
    const placeOf = (type: string, id: string) => { for (const b of [challenge, challenges.find((c) => c.id === homes.get(id))]) { const l = b?.leaders.find((x) => x.weaknessType === type); if (l) return `${b!.id}:${l.slotNumber}`; } return type; };
    return teamGroups(teamItems(allSimulations, chains, parts, placeOf), variantRows ?? []);
  }, [allSimulations, chains, parts, variantRows, homes, challenges, challenge]);
  const simulations = useMemo(() => allSimulations.filter((s) => s.challengeId === null || s.challengeId === challenge.id), [allSimulations, challenge.id]);
  // Gear that members reported in the picked Gym Battle counts as theirs.
  const access = useMemo(() => withReportedGear(savedAccess, windowSetup.cells.flatMap((c) => c.entries.map((e) => e.report)), allSimulations, picked.challenge), [savedAccess, windowSetup.cells, allSimulations, picked.challenge]);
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
  /** One with several attacks that is open; `n` tells one opened after another apart. */
  const [chainOpen, setChainOpen] = useState<{ chain: OpenChain; startAt?: string | null; n: number } | null>(null);
  const [unsavedChains, setUnsavedChains] = useState<ReadonlySet<string | null>>(new Set());
  useEffect(() => { setUnsaved(draftLines(challenge.id)); setUnsavedChains(chainDrafts(challenge.id)); }, [challenge.id, open, chainOpen]);
  /** The level a variant is to be made for, by the one opened for it. */
  const [making, setMaking] = useState<{ id: string; column: number } | null>(null);
  function close() { setMaking(null); setOpen(null); setChainOpen(null); setOpenIn(null); setError(""); }
  function openChain(battle: string, chain: OpenChain, startAt?: string | null) {
    setMaking(null); setOpen(null); setOpenIn(battle); select(battle, chain.slot, chain.circuit);
    setChainOpen((was) => ({ chain, startAt, n: (was?.n ?? 0) + 1 }));
  }
  /** Goes on with unsaved changes, if there are any. */
  const openSavedChain = (c: AttackChain) => openChain(c.challengeId, readChainDraft(c.challengeId, c.id) ?? { id: c.id, name: c.name, slot: c.slot, circuit: c.circuit, attempts: structuredClone(c.attempts), changed: false });
  /** One new rotation is kept at a time. */
  function openNewChain(battle: string, pick: ChainPick, startAt?: string | null) {
    if (!readChainDraft(battle, null) || window.confirm("You have a new rotation with several attacks that isn't saved yet. Start another one and lose it?")) openChain(battle, { ...pick, id: null, changed: true }, startAt);
  }
  useEffect(() => { if (chainPick) { openNewChain(picked.challenge.id, chainPick, null); onChainPicked(); } }, [chainPick]);
  const [linkedTo] = useState(linkedChain);
  useEffect(() => {
    if (!linkedTo || !allChains || chainPick || pick) return;
    const found = chains.find((c) => c.id === linkedTo);
    if (found) openSavedChain(found); else setError("The linked rotation was deleted.");
  }, [allChains === undefined]);
  const [error, setError] = useState("");
  const [linked] = useState(() => pickSaved ?? linkedRotation());

  /** Opens a rotation in its own Gym Battle and on its own circuit, wherever the list is; one for any of them in the picked one. */
  function openSaved(sim: SavedSimulation) {
    const line = lineOf(sim), shared = sharedOf(rotationVersions(allSimulations).get(line) ?? [sim]), id = savedHomes.get(rotationId(line, shared)) ?? picked.challenge.id;
    const at = challenges.find((c) => c.id === id)!, s = sim.leaderSlot ?? at.leaders.find((l) => l.weaknessType === shared?.leaderType)?.slotNumber ?? (id === picked.challenge.id ? picked.slot : at.leaders[0]?.slotNumber ?? 1);
    setOpenIn(id); setOpen({ line, slot: s }); select(id, s, sim.circuit);
  }
  useEffect(() => {
    if (pick) onPicked();
    else if (linked) {
      const sim = allSimulations.find((s) => s.id === linked);
      if (sim) openSaved(sim); else setError("The linked rotation was deleted.");
      if (pickSaved) onPicked();
    }
  }, []);

  const [reports, setReports] = useState<RotationTimeReport[]>([]);
  useEffect(() => { fetchRotationReports().then(setReports, (e) => setError(message(e))); }, []);
  const deleteReport = !isAdmin ? null : (r: RotationTimeReport) => {
    if (window.confirm(`Delete this report by ${r.reportedBy}?`)) deleteRotationReport(r.id).then(() => setReports((all) => all.filter((x) => x.id !== r.id)), (e) => setError(message(e)));
  };

  const byLeader = useMemo(() => new Map(challenge.leaders.map((l) => [l.slotNumber, rotationsForLeader(challenge, l.slotNumber, templates, simulations)])), [challenge, templates, simulations]);
  /** One for a type under the leader that is weak to it, also when a team of another leader has the same pairs. */
  const entryOf = useMemo(() => {
    const byId = new Map<string, RotationEntry>();
    for (const l of challenge.leaders) for (const e of byLeader.get(l.slotNumber) ?? []) if (!byId.has(e.id) || e.runs.some((r) => r.shared?.leaderType === l.weaknessType)) byId.set(e.id, e);
    return byId;
  }, [byLeader, challenge]);
  /** By folder id, so a rotation that the gym put in a folder for C4 to C6 is meant for each of those. */
  const isFor = (id: string, own: number, c: number, general = false) => isMeantFor(id, general ? null : own, c, ownFolders ?? []);
  /** The circuits whose rule lets a rotation for every Gym Battle do damage; none for one made for a circuit. */
  const generalOn = useMemo(() => {
    const found = new Map<RotationEntry, ReadonlySet<number>>();
    for (const [s, list] of byLeader) for (const e of list) if (isGeneral(e)) {
      const team = { purpose: "attack" as const, types: e.attackType ? [e.attackType] : [], slots: [...new Set(e.runs.flatMap((r) => r.pairIds))].map((pairId) => ({ pairId, alternates: [] })) } as Pick<TeamTemplate, "purpose" | "types" | "slots">;
      const profile = damageProfile(team, typeCatalog, catalog.byId), weakness = challenge.leaders.find((l) => l.slotNumber === s)?.weaknessType ?? "";
      found.set(e, new Set(Array.from({ length: circuitCount }, (_, i) => i + 1).filter((c) => teamFitsBattle(team, profile, battleRuleKey(challenge, c, s), weakness))));
    }
    return found;
  }, [byLeader, challenge, circuitCount, typeCatalog, catalog]);
  const isForEntry = (e: RotationEntry, c: number) => isFor(e.id, circuitOf(e), c, isGeneral(e)) || Boolean(generalOn.get(e)?.has(c));
  /** Where the member whose folder is open plays it: "Falkner C7, C9". */
  const playsIn = (id: string) => challenge.leaders.flatMap((l) => { const on = (member?.battles.get(id) ?? []).filter((b) => b.slot === l.slotNumber).map((b) => b.circuit).sort((a, b) => a - b); return on.length ? [`${l.leaderName} ${on.map((c) => `C${c}`).join(", ")}`] : []; });
  const badgesOf = (id: string) => [...playsIn(id), ...(ownFolders ?? []).filter((f) => f !== ownFolder && f.rotations.includes(id)).map((f) => f.name)];
  /** Under the leader they play it against; under its own when it isn't among that leader's. */
  const isPlayed = (m: MemberFolder, e: RotationEntry) => { const on = m.battles.get(e.id); return Boolean(on) && (on!.some((b) => b.slot === e.slot) || !on!.some((b) => byLeader.get(b.slot)?.some((x) => x.id === e.id))); };
  /** A plan can use rotations that are filed under another Gym Battle. */
  const inMembers = folder?.folders.some((f) => f.member) ?? false;
  /** Those in the open folder, whatever circuit and tickets are picked. */
  const inView = useMemo(() => (leader === "all" ? [...byLeader.values()].flat() : byLeader.get(leader) ?? [])
    .filter((e) => !parts.has(e.id) && (member ? isPlayed(member, e) : (inMembers || (homes.get(e.id) ?? challenge.id) === challenge.id) && (!folder || folder.rotations.includes(e.id)))), [byLeader, leader, folder, homes, parts, challenge.id]);
  const found = useMemo(() => inView.filter((e) => (tickets === "any" || e.runs.some((r) => r.tickets === tickets)) && (meantFor === "any" || isForEntry(e, meantFor))), [inView, tickets, meantFor, ownFolders, generalOn]);
  /** Teams whose other variants are shown too, which the folder or the filters leave out. */
  const [withOthers, setWithOthers] = useState<ReadonlySet<string>>(new Set());
  const isAdded = (id: string) => withOthers.has(groups.keyOf(id));
  const entries = useMemo(() => {
    const has = new Set(found.map((e) => e.id));
    return withOthers.size ? [...found, ...[...entryOf.values()].filter((e) => !has.has(e.id) && !parts.has(e.id) && isAdded(e.id))] : found;
  }, [found, withOthers, entryOf, parts, groups]);
  /** The clear table or the attack paths instead of the list. */
  const [instead, setInstead] = useState<"table" | "paths" | null>(null);
  /** Rotations and what is needed to play them, by leader, for the reported attacks. */
  const reportedOptions = useMemo(() => { const known = new Map([...byLeader].map(([s, list]) => [s, rotationOptions(list)])); return (s: number) => known.get(s) ?? []; }, [byLeader]);
  const reportedSources = useMemo(() => {
    const known = new Map<number, ReturnType<typeof chainSources>>();
    return (s: number) => {
      if (exported && !known.has(s)) known.set(s, chainSources(s, { exported, challenge, templates, access, catalog, members, simulations }));
      return known.get(s) ?? null;
    };
  }, [exported, challenge, templates, access, catalog, members, simulations]);
  /** Tells one new rotation opened over another apart. */
  const [filledIn, setFilledIn] = useState(0);
  /** False when it wasn't opened. */
  function openFilledIn(draft: StoredDraft, note: string): boolean {
    if (readDraft(challenge.id, null) && !window.confirm("You have a new rotation that isn't saved yet. Start another one and lose it?")) return false;
    if (!keepDraft(challenge.id, null, draft)) { setError("This browser doesn't keep unsaved rotations, so press New rotation and pick the team there."); return false; }
    setMaking(null); setOpenIn(challenge.id); select(challenge.id, draft.slot, draft.circuit); setChainOpen(null); setOpen({ line: null, slot: draft.slot, teamId: draft.teamId, resume: true, note });
    setFilledIn((n) => n + 1);
    return true;
  }
  const openEntry = open?.line ? byLeader.get(open.slot)?.find((e) => e.runs.some((r) => r.key === open.line)) ?? null : null;
  const shown = useMemo(() => (openEntry ? [openEntry] : instead ? [] : entries), [openEntry, entries, instead]);
  /** "C7", "Any circuit", or "C1 to C6" for a general one that the later circuits' rule stops. */
  const madeForText = (e: RotationEntry) => {
    const on = generalOn.get(e);
    return !on ? `C${circuitOf(e)}` : on.size === circuitCount ? "Any circuit" : circuitRanges([...on]) || "No circuit here";
  };
  /** Under a picked circuit it stands apart: it works there, but isn't made for it. */
  const isAside = (e: RotationEntry) => meantFor !== "any" && isGeneral(e) && !isFor(e.id, circuitOf(e), meantFor, true);
  /** The circuit a listed rotation's damage is for. One for any circuit keeps the one it was saved on, so a low circuit's HP doesn't hide what it does. */
  const playedOn = (e: RotationEntry) => shownOn(circuitOf(e), { filter: isAside(e) ? "any" : meantFor, folder: ownFolder, hasStats: (c) => Boolean(exported && fieldIn(exported, e.slot, c)) });
  // Listed on the circuit each was made for; the open one on whichever is looked at.
  const jobs = useMemo(() => (exported ? shown.flatMap((e) => maxJobs([e], { exported, challenge, circuit: openEntry ? circuit : playedOn(e), access, catalog, cheer: cheer && !openEntry })) : []),
    [shown, exported, challenge, openEntry ? circuit : null, meantFor, ownFolder, access, catalog, cheer, openEntry]);
  const results = useMaxRuns(jobs);
  const madeFor = (entry: RotationEntry, run: RotationRunSource) => results.get(maxKey(entry, run));
  const resultOf = (entry: RotationEntry, run: RotationRunSource) => { const r = madeFor(entry, run); return noSetup && !isChain(entry) && isRun(r) ? r.fresh ?? r : r; };
  const leaderOf = (s: number) => challenge.leaders.find((l) => l.slotNumber === s);

  const ranked = entries.map((entry) => ({ entry, damage: damageOf(entry, (r) => resultOf(entry, r)) })).sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1));
  const rows = leader === "all" ? onePerRotation(ranked, (s) => leaderOf(s)?.weaknessType ?? "") : ranked;
  const chainsInView = useMemo(() => chains.filter((c) => c.challengeId === challenge.id && (leader === "all" || c.slot === leader) && (!folder || folder.rotations.includes(chainKey(c.id)))), [chains, challenge.id, leader, folder]);
  const foundChains = useMemo(() => chainsInView.filter((c) => (tickets === "any" || c.attempts.some((a) => a.tickets === tickets)) && (meantFor === "any" || isFor(chainKey(c.id), c.circuit, meantFor))), [chainsInView, tickets, meantFor, ownFolders]);
  const chainsHere = useMemo(() => (withOthers.size ? [...foundChains, ...chains.filter((c) => c.challengeId === challenge.id && !foundChains.includes(c) && isAdded(chainKey(c.id)))] : foundChains), [foundChains, withOthers, chains, challenge.id, groups]);
  const insteadSources = useMemo(() => (instead && exported ? chainSources(slot, { exported, challenge, templates, access, catalog, members, simulations }) : null), [instead, exported, slot, challenge, templates, access, catalog, members, simulations]);
  // Always on the battle each was made for.
  const chainJobs = useMemo((): ChainJob[] => {
    if (!exported || open || chainOpen || instead) return [];
    const sources = new Map<number, ReturnType<typeof chainSources>>();
    return chainsHere.filter((c) => fieldIn(exported, c.slot, c.circuit)).map((c) => {
      if (!sources.has(c.slot)) sources.set(c.slot, chainSources(c.slot, { exported, challenge, templates, access, catalog, members, simulations }));
      return { key: c.id, attempts: c.attempts, sources: sources.get(c.slot)!, slot: c.slot, circuit: c.circuit, players: false, brief: true };
    });
  }, [chainsHere, exported, challenge, templates, access, catalog, members, simulations, open === null, chainOpen === null, instead]);
  const { answers: chainAnswers } = useChainResults(chainJobs);
  const listed = [...rows.map(({ entry, damage }) => ({ entry, chain: null, damage })), ...chainsHere.map((chain) => ({ entry: null, chain, damage: chainDamage(chain, chainAnswers.get(chain.id)) }))].sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1));
  const most = Math.max(1, ...chainsHere.map((c) => chainWidest(c, chainOf(chainAnswers.get(c.id)))), ...rows.flatMap(({ entry }) => entry.runs.map((r) => { const x = resultOf(entry, r); if (!isRun(x)) return 0; const { total, tickets } = rankedRun(x, r.tickets); return total / tickets; })));

  const allCircuits = Array.from({ length: circuitCount }, (_, i) => i + 1);
  /** Those with rotations made for them. The picked one stays, also when another leader has none. */
  const circuitsInView = useMemo(() => allCircuits.filter((c) => c === meantFor || inView.some((e) => isForEntry(e, c)) || chainsInView.some((x) => isFor(chainKey(x.id), x.circuit, c))), [circuitCount, meantFor, inView, chainsInView, ownFolders, generalOn]);
  function openFolder(to: TreeFolder | null) {
    setWithOthers(new Set()); setToggled(new Set());
    setFolderKey(to?.key ?? ""); setFolderForm(null);
    const at = battleIn(to);
    // Another Gym Battle has other leaders.
    if (at !== challenge.id) {
      setLeader("all"); setMeantFor("any");
      select(at, at === picked.challenge.id ? picked.slot : challenges.find((c) => c.id === at)!.leaders[0]?.slotNumber ?? 1, circuit);
      return;
    }
    if (!to) return;
    // Not an empty folder because of the leader or circuit looked at before.
    const any = (s: number | "all", c: number | "any") => (s === "all" ? [...byLeader.values()].flat() : byLeader.get(s) ?? []).some((e) => (to.member ? isPlayed(to.member, e) : to.rotations.includes(e.id)) && (c === "any" || isForEntry(e, c)))
      || chains.some((x) => x.challengeId === challenge.id && (s === "all" || x.slot === s) && to.rotations.includes(chainKey(x.id)) && (c === "any" || isFor(chainKey(x.id), x.circuit, c)));
    const s = any(leader, "any") ? leader : "all";
    setLeader(s);
    if (!any(s, meantFor)) setMeantFor("any");
  }
  /** What a guest saves is put in their folder by the database. */
  const saved = async () => { await onChanged(); if (guestId !== null) await onFoldersChanged(); };

  /* ---------- variants ---------- */
  const recipeFor = (line: string) => entryOf.get(line)?.runs[0]?.saved.recipe ?? [...entryOf.values()].flatMap((e) => e.runs).find((r) => r.key === line)?.saved.recipe ?? null;
  const openEntryOf = (entry: RotationEntry) => { const line = entry.runs[0]!.key; onSelectBattle(entry.slot, readDraft(challenge.id, line)?.circuit ?? playedOn(entry)); setMaking(null); setOpenIn(challenge.id); setChainOpen(null); setOpen({ line, slot: entry.slot }); };
  function variantsIn(ids: readonly string[]): VariantItem[] {
    const found = ids.flatMap((id): Omit<VariantItem, "label">[] => {
      const entry = entryOf.get(id), chain = chains.find((c) => chainKey(c.id) === id);
      if (entry) {
        const { recipe } = entry.runs[0]!.saved, levels = recipe ? levelsOf(attacksOf(recipe)) : new Map(entry.runs[0]!.pairIds.map((p) => [p, null])), several = isChain(entry);
        return [{ id, name: entry.name, levels, several, circuit: isGeneral(entry) ? null : circuitOf(entry), tickets: (several ? entry.runs : entry.runs.slice(0, 1)).map((r) => r.tickets).join("-"), open: () => openEntryOf(entry) }];
      }
      return chain ? [{ id, name: chain.name, levels: levelsOf(chainAttacks(chain, recipeFor)), several: true, circuit: chain.circuit, tickets: attemptPattern(chain.attempts), open: () => openSavedChain(chain) }] : [];
    }), byPlace = new Map<string, typeof found>(), labels = new Map<string, string>();
    for (const v of found) { const place = `${v.several} ${v.circuit}`; byPlace.set(place, [...(byPlace.get(place) ?? []), v]); }
    for (const list of byPlace.values()) for (const [id, label] of variantLabels(list, fullName(list.flatMap((v) => [...v.levels.keys()]), catalog))) labels.set(id, label);
    return found.map((v) => ({ ...v, label: labels.get(v.id)! }));
  }
  const isMine = (id: string) => guestId === null || entryOf.get(id)?.runs.every((r) => r.guestId === guestId) || chains.some((c) => chainKey(c.id) === id && c.createdBy === profileId);
  const canVary = variantRows !== null && !readOnly;
  const regroup = async (change: Parameters<typeof saveRotationVariants>[0]) => { try { await saveRotationVariants(change); } finally { await loadVariants(); } };
  const fileVariant = async (id: string, variantOf: string | undefined) => {
    if (!variantOf || !variantRows) return;
    // It goes with the others by itself, unless they were put elsewhere.
    if (!variantRows.some((r) => r.rotation === variantOf)) return;
    try { await regroup({ write: putTogether(id, variantOf) }); } catch (e) { setError(`Saved, but not as a variant: ${message(e)}`); }
  };
  /** Opens one with the form for another level. */
  const onEmpty = !canVary ? null : (from: VariantItem, column: number) => { from.open(); setMaking({ id: from.id, column }); };
  const variantsOf = (id: string): VariantSet => {
    const key = groups.keyOf(id), ids = groups.membersOf(key), entry = entryOf.get(id), chain = chains.find((c) => chainKey(c.id) === id), team = (pairs: Iterable<string>) => [...new Set(pairs)].sort().join(), slotOf = entry?.slot ?? chain?.slot;
    const own = entry ? team(entry.runs.flatMap((r) => r.pairIds)) : "";
    /** Those somebody listed apart. */
    const others = !canVary ? [] : [
      ...(own && !isChain(entry!) ? [...entryOf.values()].filter((e) => !parts.has(e.id) && !isChain(e) && !e.anyLeader && e.slot === slotOf && team(e.runs.flatMap((r) => r.pairIds)) === own).map((e) => ({ id: e.id, name: e.name })) : []),
      ...(chain ? chains.filter((c) => c.challengeId === challenge.id && c.slot === slotOf).map((c) => ({ id: chainKey(c.id), name: `${c.name} · C${c.circuit}` })) : []),
    ].filter((o) => !ids.includes(o.id) && isMine(o.id));
    return { base: id, list: variantsIn(ids), others, onEmpty, making: making?.id === id ? making.column : null, onPut: canVary ? (other) => regroup({ write: putTogether(other, id) }) : null, /* A guest wouldn't see it: the database shows them only what names rotations they see. */ onPutBack: canVary && guestId === null && apartOf(key) !== null ? () => regroup({ remove: [apartOf(key)!] }) : null, onTakeOut: canVary && guestId === null && apartOf(key) !== id ? () => regroup(takenOut(variantRows ?? [], id)) : null };
  };
  const onVariant = !canVary ? null : (draft: StoredDraft) => openFilledIn(draft, "The same moves for these levels. Change what doesn't fit, such as the moves or the tickets, then save.");
  /** What an open single attack is compared with: attacks and full clears for its leader, circuit and investment. */
  const rivalSources = useMemo(() => (open && exported ? chainSources(open.slot, { exported, challenge, templates, access, catalog, members, simulations }) : null), [open?.slot, exported, challenge, templates, access, catalog, members, simulations]);
  const rivalsFor = (attack: FirstAttack, own: { id: string | null; line: string | null; levels: ReadonlyMap<string, number | null>; onOpen: (() => void) | null }, go: (then: () => void) => void) => {
    if (!open || !rivalSources || !exported || !fieldIn(exported, open.slot, circuit)) return null;
    const most = mostOf(catalog), column = columnOf(own.levels, most), team = teamKey(attack.team), full = fullName(own.levels.keys(), catalog);
    return <Rivals key={`${open.slot}`} {...{ attack, column, team, id: own.id, slot: open.slot, circuit, line: own.line, investment: column === FULL_COLUMN ? full : `${column}/5`, sources: rivalSources, catalog, go, onOpen: own.onOpen }}
      pick={() => ({
        rivals: (byLeader.get(open.slot) ?? []).flatMap((e): RivalAttack[] => {
          const [run] = e.runs, sameTeam = teamKey(run!.pairIds) === team, { recipe } = run!.saved;
          if (e.id === own.id || parts.has(e.id) || e.runs.length > 1 || !recipe || !(sameTeam || circuitOf(e) === circuit && !isGeneral(e) || generalOn.get(e)?.has(circuit)) || columnOf(levelsOf([recipe]), most) !== column) return [];
          return [{ id: e.id, name: e.name, sameTeam, attack: attackIn(e), open: () => openEntryOf(e) }];
        }),
        saved: (byLeader.get(open.slot) ?? []).flatMap((e) => (e.runs.length > 1 || !e.runs[0]!.saved.recipe || columnOf(levelsOf([e.runs[0]!.saved.recipe]), most) !== column ? [] : [{ id: e.id, name: e.name, attack: attackIn(e) }])),
        linked: own.line === null ? [] : chainsWith(chains, own.line).filter((c) => c.challengeId === challenge.id && c.slot === open.slot && fieldIn(exported, c.slot, c.circuit)),
        clears: chains.filter((c) => c.challengeId === challenge.id && c.slot === open.slot && fieldIn(exported, c.slot, c.circuit) && columnOf(levelsOf(chainAttacks(c, recipeFor)), most) === column),
      })} depends={[byLeader, chains, parts, generalOn]}
      onUse={readOnly ? null : (clear, attempts) => openNewChain(challenge.id, { name: "", slot: clear.slot, circuit: clear.circuit, attempts: attempts.map((a) => ({ ...a, id: newAttempt().id })) }, null)} />;
  };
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
      <label className="field"><span>Made for</span>
        <select value={meantFor} onChange={(e) => setMeantFor(e.target.value === "any" ? "any" : Number(e.target.value))}>
          <option value="any">Any circuit</option>{circuitsInView.map((c) => <option key={c} value={c}>C{c}</option>)}
        </select></label>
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
  const variantsStay = (id: string) => (groups.membersOf(groups.keyOf(id)).length > 1 ? " Its other variants stay." : "");
  /** From the list the whole rotation goes, with all its runs. */
  async function deleteEntry(entry: RotationEntry) {
    // The attacks of a chain are one saved rotation.
    const lines = [...new Map(entry.runs.map((r) => [r.saved.id, r])).values()], versions = lines.flatMap((r) => r.versions);
    const parts = [...(lines.length > 1 ? [`its ${lines.length} runs`] : []), ...(versions.length > lines.length ? ["older versions"] : [])];
    if (!window.confirm(`Delete "${entry.name}"${parts.length ? ` with ${parts.join(" and ")}` : ""}${entry.runs[0]!.shared ? " for every Gym Battle" : ""}?${variantsStay(entry.id)} This can't be undone.`)) return;
    setDeleting(entry.id); setError("");
    try { await deleteVersions(versions); for (const r of lines) dropDraft(challenge.id, r.key); } catch (e) { setError(`"${entry.name}" was not fully deleted: ${message(e)}`); } finally { setDeleting(null); }
  }
  const mayDelete = (chain: AttackChain) => !readOnly && (isAdmin || chain.createdBy === profileId);
  async function deleteChain(chain: AttackChain) {
    // Its attacks go along when nothing else uses them and they are theirs to delete; the others are rotations of their own again.
    const byLine = rotationVersions(allSimulations), alone = partsOnlyIn(chain, chains, (line) => chain.challengeId !== picked.challenge.id || usedIn(line).length > 0)
      .flatMap((line) => { const versions = byLine.get(line); return versions && (isAdmin || (guestId !== null && versions[0]!.guestId === guestId)) ? [versions] : []; });
    if (!window.confirm(`Delete "${chain.name}"${alone.length ? ` and ${alone.length === 1 ? "the attack" : "the attacks"} only it has (${alone.map((v) => v[0]!.name || "Untitled").join(", ")})` : ""}?${variantsStay(chainKey(chain.id))} This can't be undone.`)) return;
    setDeleting(chain.id); setError("");
    try {
      await deleteAttackChain(chain.id); dropChainDraft(chain.challengeId, chain.id);
      close(); setChains((all) => all?.filter((c) => c.id !== chain.id));
      if (alone.length) await deleteVersions(alone.flat());
    } catch (e) { setError(message(e)); } finally { setDeleting(null); }
  }
  const canDelete = (entry: RotationEntry) => !readOnly && (isAdmin || (guestId !== null && entry.runs.every((r) => r.guestId === guestId)));

  /** A rotation that isn't there any more closes. */
  const rotationWindow = open && (open.line === null || openEntry) && (
    <RotationWindow key={`${challenge.id}-${filledIn}`} variantsOf={variantsOf} onVariant={onVariant} rivals={rivalsFor} otherMode={otherMode} open={open} entry={openEntry} base={(r) => openEntry ? madeFor(openEntry, r) : undefined} startWithoutSetup={noSetup} exported={exported} circuit={circuit} circuitCount={circuitCount}
      onSelectBattle={(s, c) => { onSelectBattle(s, c); setOpen((o) => (o?.line === null && o.slot !== s ? { ...o, slot: s, teamId: null } : o)); }}
      challenge={challenge} templates={templates} typeCatalog={typeCatalog} simulations={simulations} members={members} catalog={catalog} access={access} isAdmin={isAdmin} readOnly={readOnly} guestId={guestId} onOpenBuild={onOpenBuild} setup={setup}
      usedIn={isPicked && openEntry ? [...new Set(openEntry.runs.flatMap((r) => usedIn(r.key)))] : []}
      partOf={openEntry ? [...new Set(openEntry.runs.flatMap((r) => chainsWith(chains, r.saved.recipe?.next?.length ? lineOf(r.saved) : r.key)))].map((c) => ({ name: c.name, open: () => openSavedChain(c) })) : []}
      onAttacks={(name, onCircuit, attacks) => { const attempts = attacks.map((a): BattleAttempt => ({ ...newAttempt(), ...a })), next = { ...newAttempt(), tickets: 1 }; openNewChain(challenge.id, { name: attacks[0]!.play.rotation ? "" : name, slot: open.slot, circuit: onCircuit, attempts: attacks.length > 1 ? attempts : [...attempts, next] }, null); }}
      folders={openEntry && canFile && <RotationFolderPicker rotation={openEntry.id} type={`${openEntry.anyLeader ? "Any Gym Battle" : battleFolderName(challenges.find((c) => c.id === homes.get(openEntry.id))?.name ?? challenge.name)} › ${types.get(openEntry.id) ?? ""}`} folders={ownFolders!} taken={folderNames} circuitCount={circuitCount} onChanged={onFoldersChanged} onError={setError} />}
      reports={openEntry && <RotationReports reports={reports.filter((r) => openEntry.runs.some((run) => run.versions.some((v) => v.id === r.simulationId)))} onDelete={deleteReport} />}
      onLine={(line) => setOpen({ line, slot: open.slot })} onSaved={async (line, variantOf) => { await saved(); await fileVariant(line, variantOf); setOpen({ line, slot: open.slot }); }}
      onDelete={async (versions, whole) => { try { await deleteVersions(versions); } finally { if (whole) close(); } }} onClose={close} />
  );
  const chainWindow = chainOpen && allChains !== undefined && (
    <ChainWindow key={`${challenge.id}-${chainOpen.n}`} variantsOf={variantsOf} onVariant={canVary ? (next) => openNewChain(challenge.id, next, null) : null} open={chainOpen.chain} startAt={chainOpen.startAt} all={allChains} challenge={challenge} exported={exported} circuitCount={circuitCount} templates={templates} typeCatalog={typeCatalog} simulations={simulations}
      members={members} catalog={catalog} access={access} isAdmin={isAdmin} readOnly={readOnly} guestId={guestId} profileId={profileId} checker={isPicked ? checker : null} usedIn={isPicked ? usedIn : () => []} onPlanChain={isPicked ? onPlanChain : null}
      onChanged={onChanged} onSaved={(c, variantOf) => { void fileVariant(chainKey(c.id), variantOf); if (guestId !== null) void onFoldersChanged(); setChains((all) => [c, ...(all ?? []).filter((x) => x.id !== c.id)]); setChainOpen((o) => o && { ...o, chain: { ...o.chain, id: c.id } }); }} onDelete={(c) => void deleteChain(c)} onClose={close} windowSetup={setup} onOpenBuild={onOpenBuild}
      folders={canFile && chainOpen.chain.id && <RotationFolderPicker rotation={chainKey(chainOpen.chain.id)} type={`${battleFolderName(challenge.name)} › ${types.get(chainKey(chainOpen.chain.id)) ?? ""}`} folders={ownFolders!} taken={folderNames} circuitCount={circuitCount} onChanged={onFoldersChanged} onError={setError} />} />
  );
  const unsavedNewChains = useMemo(() => challenges.flatMap((c) => { const draft = readChainDraft(c.id, null); return draft ? [{ battle: c, draft }] : []; }), [unsavedChains, challenges]);
  /** At most one per Gym Battle. */
  const unsavedNew = useMemo(() => challenges.flatMap((c) => { const draft = readDraft(c.id, null); return draft ? [{ battle: c, draft }] : []; }), [unsaved, challenges]);
  const without = leader === "all" ? [] : teamsForLeader(templates, challenge, leader).filter((t) => t.purpose === "attack" && t.slots.length === 3
    && !(byLeader.get(leader) ?? []).some((e) => e.runs.some((r) => r.team?.id === t.id || teamHasPairs(t, r.pairIds))));
  /** A new rotation is made for the circuit picked in the list, if there is one. */
  const newOn = meantFor === "any" ? circuit : meantFor;
  /** One row per entry, with what the folder and the filters let through: the full clears first, then the teams by their best one. */
  const isClears = (t: { key: string }) => !groups.pairsOf(t.key).length;
  const teams = (() => {
    const wanted = new Set([...found.map((e) => e.id), ...foundChains.map((c) => chainKey(c.id))]), byKey = new Map<string, { key: string; slot: number; rows: { id: string; row: (typeof listed)[number]; wanted: boolean }[] }>();
    for (const row of listed) {
      const id = row.entry?.id ?? chainKey(row.chain!.id), slotOf = row.entry?.slot ?? row.chain!.slot, key = groups.keyOf(id), at = `${key} ${row.entry?.anyLeader ? slotOf : ""}`;
      const team = byKey.get(at) ?? { key, slot: slotOf, rows: [] };
      byKey.set(at, team); team.rows.push({ id, row, wanted: wanted.has(id) });
    }
    return [...byKey.values()].map((t) => ({ ...t, damage: t.rows.reduce<number | null | undefined>((best, { row: { damage } }) => ((damage ?? -1) > (best ?? -1) ? damage : best), t.rows[0]!.row.damage) })).filter((t) => t.rows.some((x) => x.wanted)).sort((a, b) => Number(isClears(b)) - Number(isClears(a)) || (isClears(a) ? a.slot - b.slot : (b.damage ?? -1) - (a.damage ?? -1)));
  })();
  const isAsideTeam = (t: (typeof teams)[number]) => t.rows.every(({ row }) => row.entry && isAside(row.entry)), aside = teams.filter(isAsideTeam), made = teams.filter((t) => !isAsideTeam(t));
  /** Teams that were opened, or closed where they start open. */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const flip = (set: ReadonlySet<string>, key: string) => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next; };
  /** Under a variant's tickets: what it does, and where the open folder's member plays it. */
  const infoOf = (rowsOf: (typeof teams)[number]["rows"]) => (v: VariantItem) => {
    const row = rowsOf.find((x) => x.id === v.id)?.row, played = chainOf(row?.chain ? chainAnswers.get(row.chain.id) : undefined)?.played;
    const lone = row?.entry && !isChain(row.entry) ? row.entry.runs.map((r) => resultOf(row.entry!, r)).find(afterSetup) : undefined;
    return [...playsIn(v.id), ...(v.several ? [count(ticketsIn(v), "ticket")] : []), played ? { falls: "clears", maybe: "may clear", stands: "doesn't clear", unknown: "" }[played.outcome.kind] : row?.damage ? `${formatDamage(row.damage)} per ticket` : row?.damage === undefined ? "…" : "", ...(lone ? ["after setup"] : []),
      ...(row?.chain ? unsavedChains.has(row.chain.id) : row?.entry?.runs.some((r) => unsaved.has(r.key))) ? ["unsaved changes"] : []].filter(Boolean).join(" · ");
  };
  const teamRow = (team: (typeof teams)[number]) => {
    const { key, rows: inTeam, damage } = team, mine = inTeam.filter((x) => x.wanted), hidden = groups.membersOf(key).length - mine.length, more = withOthers.has(key);
    // Whoever filed or plays some of them came for those, and a leader's full clears are what one picks a leader for.
    const pairs = groups.pairsOf(key), clears = !pairs.length, startsOpen = Boolean(folder?.own || member) || (clears && leader !== "all"), isOpen = more || toggled.has(key) !== startsOpen, leaderHere = leaderOf(team.slot), id = `team-${key}`;
    const others = hidden > 0 && <button type="button" className="link-button" aria-expanded={more} onClick={() => setWithOthers(flip(withOthers, key))}>{more ? "Only those of this view" : count(hidden, clears ? "other full clear" : "other variant")}</button>;
    const grid = <VariantGrid list={variantsIn(inTeam.map((x) => x.id))} on={new Set(more ? mine.map((x) => x.id) : [])} catalog={catalog} info={infoOf(inTeam)} onEmpty={hidden > 0 && !more ? null : onEmpty} />;
    const used = variantsIn(groups.clearsWith(key)), usedIn = used.length > 0 && (
      <div className="chip-row"><span className="chip-label">In full clears</span>{used.map((v) => <button key={v.id} type="button" className="chip" title={v.name} onClick={v.open}>C{v.circuit} · {v.tickets}</button>)}</div>
    );
    if (mine.length === 1) return listRow(mine[0]!.row, <>{more && grid}{others}{(more || hidden === 0) && usedIn}</>);
    return (
      <li key={id} className="team-row">
        <button type="button" className="rotation-row" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => { if (more) setWithOthers(flip(withOthers, key)); if (isOpen === (toggled.has(key) !== startsOpen)) setToggled(flip(toggled, key)); }}>
          <span className="rotation-title">{!clears && <TeamPreview team={[...pairs]} catalog={catalog} />}<strong>{clears ? "Full clears" : pairs.map((p) => shortLabel(catalog.byId.get(p), p)).join(", ")}</strong>
            <small>{(clears || leader === "all") && leaderHere && `${leaderHere.leaderName} · ${leaderHere.weaknessType} weak · `}{clears ? `${count(inTeam.length, "way")} · ${circuitRanges([...new Set(inTeam.map(({ row }) => row.chain?.circuit ?? circuitOf(row.entry!)))].sort((a, b) => a - b))}` : count(inTeam.length, "variant")}</small></span>
          {!clears && <span className="rotation-total"><strong>{damage === undefined ? "…" : damage === null ? "?" : formatDamage(damage)}</strong><small>per ticket at best</small></span>}
        </button>
        {isOpen && <div id={id}>{grid}{others}{usedIn}</div>}
      </li>
    );
  };
  const listRow = ({ entry, chain, damage }: (typeof listed)[number], under: ReactNode) => chain ? (
      <li key={chain.id}><div className={mayDelete(chain) ? "deletable" : ""}>
        <button type="button" className="rotation-row" onClick={() => openSavedChain(chain)}>
          <ChainRow unsaved={unsavedChains.has(chain.id)} chain={chain} answer={chainAnswers.get(chain.id)} damage={damage} most={most} leader={leaderOf(chain.slot)} simulations={simulations} catalog={catalog} folders={badgesOf(chainKey(chain.id))} />
        </button>
        {mayDelete(chain) && <button type="button" className="ghost-button danger rotation-delete" disabled={deleting !== null} aria-label={`Delete ${chain.name}`} onClick={() => void deleteChain(chain)}>{deleting === chain.id ? "Deleting…" : "Delete"}</button>}
      </div>{under}</li>
    ) : (
      <li key={`${entry.slot}${entry.id}`}><div className={canDelete(entry) ? "deletable" : ""}>
        <button type="button" className="rotation-row" onClick={() => openEntryOf(entry)}>
          <RotationRow unsaved={entry.runs.some((r) => unsaved.has(r.key))} entry={entry} damage={damage} result={(r) => resultOf(entry, r)} most={most} circuit={playedOn(entry)} madeFor={madeForText(entry)} leader={leader === "all" ? leaderOf(entry.slot) : undefined}
            leaderType={leaderOf(entry.slot)?.weaknessType ?? ""} catalog={catalog} folders={badgesOf(entry.id)} />
        </button>
        {canDelete(entry) && <button type="button" className="ghost-button danger rotation-delete" disabled={deleting !== null} aria-label={`Delete ${entry.name}`} onClick={() => void deleteEntry(entry)}>{deleting === entry.id ? "Deleting…" : "Delete"}</button>}
      </div>{under}</li>
  );
  /** Attacks picked in the clear table or the attack paths, as a rotation: one that is saved opens as it is. */
  function openAttempts(attempts: BattleAttempt[], c: number) {
    const [only] = attempts;
    if (attempts.length > 1 || only?.memberId) { openNewChain(challenge.id, { name: "", slot, circuit: c, attempts }); return; }
    if (only?.play?.rotation) { onSelectBattle(slot, c); setOpen({ line: only.play.rotation, slot }); }
  }
  return (
    <div className="step-body rotations">
      {error && <p className="warning" role="alert">{error}</p>}
      {rotationWindow}
      {chainWindow}
      <div className="button-row">
        <button className="primary-button" type="button" disabled={!exported} onClick={() => { const s = leader === "all" ? slot : leader; onSelectBattle(s, newOn); setOpen({ line: null, slot: s, teamId: null }); }}>New rotation</button>
        {([["table", "Clear table"], ["paths", "Attack paths"]] as const).map(([id, name]) => <button key={id} className="ghost-button" type="button" aria-pressed={instead === id} disabled={!exported} onClick={() => setInstead(instead === id ? null : id)}>{instead === id ? "Back to the list" : name}</button>)}
      </div>
      {instead === "table" ? <ClearTable sources={insteadSources} cells={isPicked ? windowSetup.cells : NO_CELLS} plan={plan} challenge={challenge} slot={slot} onSlot={(s) => { if (leader !== "all") setLeader(s); onSelectBattle(s, circuit); }} catalog={catalog} onOpen={openAttempts} />
        : instead === "paths" ? <AttackPaths sources={insteadSources} challenge={challenge} slot={slot} circuit={circuit} onSelect={(at, c) => { if (leader !== "all") setLeader(at); onSelectBattle(at, c); }} catalog={catalog} onOpen={openAttempts} /> : <>
      {unsavedNew.map(({ battle, draft }) => (
        <div key={battle.id} className="unsaved-rotation">
          <p><strong>{draft.name}</strong> <small>New rotation, not saved yet · {battleFolderName(battle.name)} · {battle.leaders.find((l) => l.slotNumber === draft.slot)?.leaderName} C{draft.circuit}</small></p>
          <div className="button-row">
            <button className="ghost-button" type="button" onClick={() => { setOpenIn(battle.id); select(battle.id, draft.slot, draft.circuit); setOpen({ line: null, slot: draft.slot, teamId: null, resume: true }); }}>Continue</button>
            <button className="ghost-button danger" type="button" onClick={() => { if (window.confirm(`Discard "${draft.name}"? It was never saved.`)) { dropDraft(battle.id, null); setUnsaved(draftLines(challenge.id)); } }}>Discard</button>
          </div>
        </div>
      ))}
      {unsavedNewChains.map(({ battle, draft }) => { const name = draft.name || `${draft.attempts.length} attacks`; return (
        <div key={`chain-${battle.id}`} className="unsaved-rotation">
          <p><strong>{name}</strong> <small>New rotation, not saved yet · {battleFolderName(battle.name)} · {battle.leaders.find((l) => l.slotNumber === draft.slot)?.leaderName} C{draft.circuit} · {attemptPattern(draft.attempts)}</small></p>
          <div className="button-row">
            <button className="ghost-button" type="button" onClick={() => openChain(battle.id, draft)}>Continue</button>
            <button className="ghost-button danger" type="button" onClick={() => { if (window.confirm(`Discard "${name}"? It was never saved.`)) { dropChainDraft(battle.id, null); setUnsavedChains(chainDrafts(challenge.id)); } }}>Discard</button>
          </div>
        </div>
      ); })}
      <FolderBrowser path={path} folders={folder ? folder.folders : tree} countOf={(f) => new Set(f.rotations.filter((id) => !parts.has(id)).map(groups.keyOf)).size} onOpen={openFolder} />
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
        <p className="helper">Average damage per ticket on the circuit each is made for, at full investment, or at a variant's levels, with the gym's gear.</p>
        <div className="rot-legend" aria-hidden="true"><span className="center">Center</span><span className="sides">Sides</span></div>
      </div>
      {isPicked && !open && !chainOpen && <ReportedRotations key={challenge.id} challenge={challenge} cells={windowSetup.cells} plan={plan} slot={leader} options={reportedOptions} sourcesOf={reportedSources} templates={templates} members={members} catalog={catalog} scores={scores} isAdmin={isAdmin}
        canMake={!readOnly && exported !== null} onMake={openFilledIn} onOpen={(o, s, c) => { onSelectBattle(s, c); setOpen({ line: o.key, slot: s }); }} onReport={onReport} />}
      <RotationReports reports={reports} onDelete={deleteReport} onOpen={(r) => {
        const sim = allSimulations.find((x) => x.id === r.simulationId);
        return sim ? () => openSaved(sim) : null;
      }} />
      {battles.length > 1 && (!folder || folder.folders.some((f) => f.battle !== folder.battle)) && <p className="helper">This lists {battleFolderName(challenge.name)}. Open another Gym Battle's folder for its rotations.</p>}
      {listed.length ? (
        <>
          {made.length > 0 ? <ol className="rotation-list">{made.map(teamRow)}</ol> : <p className="helper">Nothing is made for C{meantFor} alone.</p>}
          {aside.length > 0 && <><h3 className="rot-heading">For any circuit</h3><ol className="rotation-list">{aside.map(teamRow)}</ol></>}
        </>
      ) : folder ? <p className="empty-state">{folder.rotations.length ? `Nothing in ${folder.name} fits this leader, circuit and number of tickets.` : ownFolder?.rotations.length ? `What was in ${folder.name} was deleted.` : member || inMembers ? `The battle plan has no rotations for ${member?.name ?? "members"} yet.` : `${folder.name} is empty.${canFile ? " Open a rotation to put it in." : ""}`}</p>
        : <p className="empty-state">No rotations {meantFor !== "any" ? `made for C${meantFor}${leader === "all" ? "" : ` against ${leaderOf(leader)?.leaderName}`}${tickets === "any" ? "" : ` with ${count(tickets, "ticket")}`}.` : leader === "all" ? "yet. Pick a leader to find some for its teams, or press New rotation." : `for ${leaderOf(leader)?.leaderName} yet${tickets === "any" ? "" : ` with ${count(tickets, "ticket")}`}.`}</p>}
      {leader === "all" ? rows.length > 0 && <p className="helper">Pick a leader to find rotations for teams that have none.</p>
        : without.length > 0 && exported && (
          <FindMissing key={`${challenge.id}-${leader}-${newOn}`} teamsOn={(c) => without.filter((t) => teamFitsBattle(t, damageProfile(t, typeCatalog, catalog.byId), battleRuleKey(challenge, c, leader), leaderOf(leader)?.weaknessType ?? ""))} first={newOn}
            circuits={allCircuits.filter((c) => fieldIn(exported, leader, c))} catalog={catalog} onSaved={onChanged} find={(team, { circuit, ...how }, onCancel) => findRotation({ team, how, slot: leader, circuit, challenge, exported, access, catalog, onCancel })} />
        )}
      </>}
    </div>
  );
}

/** An attack that is saved on its own, as one of several. */
const attackIn = ({ runs: [run] }: RotationEntry) => ({ tickets: run!.tickets, team: [...run!.pairIds], play: { rotation: run!.key, version: run!.saved.id } });
const teamKey = (pairIds: readonly string[]) => [...pairIds].sort().join();
/** Keeps what is compared the same while only the open attack changes, so that nothing else is worked out again. */
function Rivals({ pick, depends, column, team, id, ...props }: Omit<React.ComponentProps<typeof RotationRivals>, "rivals" | "saved" | "clears" | "linked"> & { pick: () => Pick<React.ComponentProps<typeof RotationRivals>, "rivals" | "saved" | "clears" | "linked">; depends: readonly unknown[]; column: number; team: string; id: string | null }) {
  const picked = useMemo(pick, [...depends, column, team, id, props.line, props.slot, props.circuit]);
  return <RotationRivals {...props} {...picked} />;
}

function RotationRow({ unsaved, entry, damage, result, most, circuit, madeFor, leader, leaderType, catalog, folders }: {
  /** The one the damage is for. */ circuit: number; /** The circuits it is meant for. */ madeFor: string; /** Named when all of them are listed. */ leader: GymChallengeLeader | undefined;
  entry: RotationEntry; damage: number | null | undefined; result: (run: RotationRunSource) => MaxResult | undefined; most: number; leaderType: string; catalog: PairCatalog;
  /** Where the open folder's member plays it, and the other folders of the gym it is in. */ folders: readonly string[]; /** Has changes that are only in this browser. */ unsaved: boolean;
}) {
  const lone = isChain(entry) ? undefined : entry.runs.map(result).find(afterSetup), setup = isRun(lone) ? rankedRun(lone, entry.runs[0]!.tickets).setup : "none";
  return (
    <>
      <span className="rotation-title"><strong>{entry.name}</strong>{unsaved && <span className="badge unsaved">Unsaved changes</span>}<GuestBadge name={entry.runs[0]!.guestName} /><small>{leader && `${leader.leaderName} · `}{madeFor}{leader && ` · ${leader.weaknessType} weak`}{madeFor !== `C${circuit}` && ` · damage on C${circuit}`}</small><NeutralNote entry={entry} leaderType={leaderType} /><Verdict entry={entry} result={result} />{folders.map((f) => <span key={f} className="badge">{f}</span>)}</span>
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
function FindMissing({ teamsOn, first, circuits, catalog, find, onSaved }: {
  /** Those a circuit's rule lets play. */ teamsOn: (circuit: number) => TeamTemplate[]; /** The circuit it starts with. */ first: number; circuits: readonly number[];
  catalog: PairCatalog; find: (team: TeamTemplate, how: FindOptions & { circuit: number }, onCancel: (cancel: () => void) => void) => Promise<void>; onSaved: () => Promise<void>;
}) {
  const [circuit, setCircuit] = useState(circuits.includes(first) ? first : circuits[0] ?? first), teams = teamsOn(circuit);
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
        await find(team, { circuit, actions, tickets, weakened }, (c) => { cancel.current = c; if (turn.current !== mine) c(); });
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
        <label className="field"><span>Circuit</span><select value={circuit} disabled={running !== null} onChange={(e) => setCircuit(Number(e.target.value))}>{circuits.map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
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
