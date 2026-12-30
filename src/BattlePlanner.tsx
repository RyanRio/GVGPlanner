import { useDeveloperMode } from "./lib/settings";
import { DevNote } from "./DevNote";
import { PlayerRoles } from "./PlayerRoles";
import { AttemptMoves, ChainBadge, ChainResult, chainSources, useChain, type ChainSetup } from "./ChainResult";
import type { ChainPick } from "./lib/attack-chains-data";
import { chainOf, useChainResults, worthPlaying, type ChainJob } from "./lib/chain-results";
import { fieldIn } from "./lib/attack-chain";
import { fetchBuildAccess, type BuildAccess } from "./lib/member-builds-data";
import { buildChallengeExport } from "../shared/challenge-export.mjs";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";
import type {
  BattleAttempt,
  BattlePlan,
  BattleReport,
} from "./lib/battle-plan";
import {
  activeReport,
  applyBulk,
  battleRule,
  battleRuleKey,
  cellReports,
  cloneAttempts,
  datamineBattleStart,
  dayLabel,
  emptyBattlePlan,
  emptyStrategy,
  eventDay,
  getCell,
  goalCircuit,
  isStalled,
  isTentativeCircuit,
  newAttempt,
  nextCircuit,
  attemptDay,
  planSchedule,
  planTicketRules,
  playerBudget,
  scheduleProblems,
  pendingBattleAttempts,
  replaceCell,
  seedSpecialists,
} from "./lib/battle-plan";
import {
  fetchBattleWorkspace,
  fetchRunScores,
  recordBattleReport,
  saveBattlePlan,
} from "./lib/battle-plan-data";
import { fetchGymAvailability } from "./lib/availability-data";
import { eventAvailability, type GymAvailability } from "../shared/availability.mjs";
import { BattleDiscussion } from "./BattleDiscussion";
import { attackLimit, DEFAULT_ATTACKS_PER_DAY, describeRelease, MAX_ATTACKS_PER_DAY, ticketsReleased, type TicketRelease } from "../shared/ticket-rules.mjs";
import { DayGates } from "./DayGates";
import { canMove, moveAttack } from "./lib/move-attack";
import { OpeningLineupEditor } from "./OpeningLineupEditor";
import { DamageLog } from "./DamageLog";
import { Outlook } from "./Outlook";
import { TeamsWorkbench } from "./TeamsWorkbench";
import { cheerPairIds, damageProfile, teamFitsBattle, teamsForLeader, gymTeams, type EarlierDamage, type TeamTemplate } from "./lib/team-planning";
import { fetchCalculatedEstimates, fetchSimulations, type CalculatedEstimate, type SavedSimulation } from "./lib/simulations-data";
import { fetchEarlierDamage } from "./lib/damage-history-data";
import { endsOf } from "./lib/chain-ends";
import { readPlay } from "./lib/attempt-play";
import { knownDamage, reportedRuns, type ChainReality } from "./lib/chain-reality";
import { clearChecker, clearLabel, type ClearCheck } from "./lib/clear-check";
import { ClearBadge, ClearCheckPanel, ClearSummary } from "./ClearCheckPanel";
import { suggestedAttempt } from "./lib/attack-suggestions";
import { conflictKey, mergePlans, PARTS, samePlan, stillDiffers, takeTheirs, type PlanConflict } from "./lib/plan-merge";
import { AttackSuggestionsPanel } from "./AttackSuggestionsPanel";
import { GymPlanPanel, useGymPlanWork } from "./GymPlanPanel";
import { LeftoverTicketsPanel } from "./LeftoverTicketsPanel";
import { setupRanBefore } from "../shared/damage-chain.mjs";
import { fetchTeamTemplates } from "./lib/team-templates-data";
import { fetchTypePairCatalog } from "./lib/type-pair-data";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { buildPlanPost } from "../shared/discord-plan-post.mjs";
import { playText } from "../shared/attempt-play-text.mjs";
import { shortRuleLabel } from "../shared/battle-rule.mjs";
import { formatDamage, orderedCellReports, startingHp, summarizeCell, summarizeChallenge, type RunScore } from "./lib/damage-log";
import {
  addBattleComment,
  commentCounts,
  deleteBattleComment,
  fetchBattleComments,
  type BattleComment,
} from "./lib/comments";
import {
  initials,
  readDisplayName,
  storeDisplayName,
  useLiveChallenge,
  type LiveChange,
} from "./lib/live";
import { AttemptEditor, ReportEditor } from "./BattleAttemptEditor";
import { FillForwardPanel } from "./FillForwardPanel";
import { ReportBadge, verdictText } from "./ReportedRotations";
import { withReportedGear } from "./lib/reported-gear";
import { markOf, playedRotation, reportedAttacks } from "./lib/reported-rotations";
import { useReportReviews, useReportVerdicts } from "./lib/report-verdicts";
import { TeamPreview } from "./TeamPreview";
import { MyAttacks } from "./MyAttacks";
import { useMedia } from "./usePhone";
import { usePhoneBattle } from "./usePhoneBattle";

const scrollBehavior = (): ScrollBehavior => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
const scrollPage = (top: number) => window.scrollTo({ top, behavior: scrollBehavior() });

export type BattleView = "battle-plan" | "teams" | "tools" | "player-tickets" | "battle-progress" | "outlook" | "damage-log";
export default function BattlePlanner({
  challenge,
  challenges,
  members,
  everyone,
  catalog,
  isAdmin,
  isGuest = false,
  guestId,
  onGuestRefresh,
  onRosterChanged,
  view,
  onView,
  visible,
  onDirtyChange,
  viewer,
}: {
  viewer: { profileId: string; displayName: string };
  challenge: GymChallenge;
  /** Every Gym Battle; empty for the shared guest login. */
  challenges: GymChallenge[];
  members: ImportedMember[];
  /** With linked guests, for the tools that work with one player's roster. */
  everyone: ImportedMember[];
  catalog: PairCatalog;
  isAdmin: boolean;
  /** Anonymised read-only view: no discussion and no live channel. */
  isGuest?: boolean;
  /** Signed in as a linked guest: their roster entry. */
  guestId: string | null;
  onGuestRefresh?: () => Promise<void>;
  onRosterChanged: () => Promise<void>;
  view: BattleView;
  /** Moves to another page of the planner. */
  onView: (view: BattleView) => void;
  visible: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  /** The database gives a guest nothing of a private plan (20261228020000_private_plans.sql). */
  const planPrivate = (isGuest || guestId !== null) && !challenge.guestsSeePlan;
  const [plan, setPlan] = useState<BattlePlan>(emptyBattlePlan);
  const [saved, setSaved] = useState<BattlePlan>(emptyBattlePlan);
  const [reports, setReports] = useState<BattleReport[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  /** Why the attack that was last asked to move stays. */
  const [moveNote, setMoveNote] = useState<{ id: string; text: string } | null>(null);
  const movedAttack = useRef<{ id: string; by: 1 | -1 } | null>(null);
  // It is listed under another day now: the arrows stay under the keyboard.
  useEffect(() => {
    const moved = movedAttack.current;
    movedAttack.current = null;
    if (moved) [moved.by, -moved.by].some((by) => { const button = document.querySelector<HTMLButtonElement>(`[data-move="${moved.id}:${by}"]:not(:disabled)`); button?.focus(); return button; });
  });
  const [error, setError] = useState("");
  const [history, setHistory] = useState<BattlePlan[]>([]);
  const [slot, setSlot] = useState(challenge.leaders[0]?.slotNumber ?? 1);
  const [circuit, setCircuit] = useState(1);
  const [rangeStart, setRangeStart] = useState(1);
  const [leaderFilter, setLeaderFilter] = useState(0);
  const [playerFilter, setPlayerFilter] = useState("");
  const [manualDay, setManualDay] = useState(1);
  const [availability, setAvailability] = useState<GymAvailability | null>(null);
  const [availabilityError, setAvailabilityError] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const [clipboard, setClipboard] = useState<ReturnType<typeof getCell> | null>(
    null,
  );
  const [presetName, setPresetName] = useState("");
  const [ruleSpecific, setRuleSpecific] = useState(false);
  const [bulkMode, setBulkMode] = useState("setup");
  const [setupPlayer, setSetupPlayer] = useState("");
  const [presetId, setPresetId] = useState("");
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(15);
  const [overwrite, setOverwrite] = useState(false);
  const [bulkPreview, setBulkPreview] = useState<ReturnType<
    typeof applyBulk
  > | null>(null);
  const [report, setReport] = useState<BattleReport | null>(null);
  /** Circuits side by side on the board. */
  const shownCircuits = useMedia("(min-width: 1600px)") ? 6 : 4;
  const phoneBattle = usePhoneBattle(visible ? view : "");
  const columns = useRef(1);
  columns.current = phoneBattle.phone ? 1 : shownCircuits;
  /** Counts the battles picked, so that each pick brings its details into view. */
  const [jump, setJump] = useState(0);
  const detail = useRef<HTMLElement>(null);
  const reportBox = useRef<HTMLDivElement>(null);
  /** Where the list was scrolled to when a battle was picked from it. */
  const [backTo, setBackTo] = useState<number | null>(null);
  /** Outside the Battle Plan the details show once a battle was picked there. */
  const [pickedOn, setPickedOn] = useState<BattleView | null>(null);
  useEffect(() => {
    if (!jump) return;
    setPickedOn(view);
  }, [jump]);
  const jumped = useRef(0);
  useEffect(() => {
    const top = detail.current?.getBoundingClientRect().top;
    if (jumped.current === jump || top === undefined) return;
    jumped.current = jump;
    if (phoneBattle.phone || (top >= 0 && top < window.innerHeight * 0.6)) return;
    if (view !== "battle-plan") setBackTo((from) => from ?? window.scrollY);
    // The board stays partly in sight, so another cell can be picked without scrolling back.
    scrollPage(window.scrollY + top - (view === "battle-plan" ? window.innerHeight * 0.4 : 16));
  }, [jump, pickedOn]);
  useEffect(() => { jumped.current = jump; setPickedOn(null); setBackTo(null); }, [view]);
  useEffect(() => { if (report) reportBox.current?.scrollIntoView({ block: "start", behavior: scrollBehavior() }); }, [report?.id]);
  // Saved simulator battles for the open report's leader (the rotation it used).
  const [reportSimulations, setReportSimulations] = useState<SavedSimulation[]>([]);
  const reportSlot = report?.leaderSlot ?? null;
  useEffect(() => {
    setReportSimulations([]);
    if (reportSlot === null || isGuest) return;
    let live = true;
    fetchSimulations(challenge.id, reportSlot)
      .then((sims) => { if (live) setReportSimulations(sims.filter((s) => { const type = s.recipe?.shared?.leaderType ?? "any"; return s.challengeId !== null || type === "any" || type === challenge.leaders.find((l) => l.slotNumber === reportSlot)?.weaknessType; })); })
      .catch(() => {});
    return () => { live = false; };
  }, [challenge.id, reportSlot, isGuest]);
  // Screenshot scores: runs whose score and HP drop disagree are tentative (left out of the projection).
  const [runScores, setRunScores] = useState<Map<string, RunScore>>(new Map());
  useEffect(() => {
    fetchRunScores(challenge.id).then(setRunScores).catch(() => {});
  }, [challenge.id, reports]);
  const [autoDay, setAutoDay] = useState(true);
  // Circuit range for the Discord post (0 = no limit).
  const [postFrom, setPostFrom] = useState(0);
  const [postTo, setPostTo] = useState(0);
  const [comments, setComments] = useState<BattleComment[]>([]);
  const [authorName, setAuthorName] = useState(() =>
    readDisplayName(viewer.displayName),
  );
  const [remoteNotice, setRemoteNotice] = useState("");
  const [teamLibrary, setTeamLibrary] = useState<{ teams: TeamTemplate[]; /** With guests' own: rotations may use them. */ all: TeamTemplate[]; typeCatalog: TypePairEntry[] }>({ teams: [], all: [], typeCatalog: [] });
  const [calculated, setCalculated] = useState<CalculatedEstimate[]>([]);
  const [teamsReady, setTeamsReady] = useState(false);
  useEffect(() => {
    // Saved teams power the team pickers; the planner works without them. Reload whenever the
    // planner is shown again, since teams may have been added in another tab (e.g. Setup & cheer teams).
    if (!visible) return;
    Promise.all([fetchTeamTemplates(), fetchTypePairCatalog()])
      // A plan is made with the gym's own teams. A guest's team counts once an admin duplicates it.
      .then(([teams, typeCatalog]) => setTeamLibrary({ teams: gymTeams(teams), all: teams, typeCatalog }))
      .catch(() => {})
      .finally(() => setTeamsReady(true));
    // Simulated damage is only mentioned next to teams with no other figure; optional.
    fetchCalculatedEstimates(challenge.id).then(setCalculated).catch(() => {});
  }, [challenge.id, view, visible]);
  // Earlier challenges: the damage fallback for teams with no qualifying run here yet; optional.
  const [earlierDamage, setEarlierDamage] = useState<EarlierDamage[]>([]);
  useEffect(() => {
    let live = true;
    fetchEarlierDamage(challenge).then((e) => { if (live) setEarlierDamage(e); }).catch(() => {});
    return () => { live = false; };
  }, [challenge.id, challenge.createdAt]);
  /** The Refresh button. Only it downloads a new guest copy; the 30s timer stays local. */
  async function refresh() {
    if (isGuest) {
      await onGuestRefresh?.();
      const [teams, typeCatalog] = await Promise.all([fetchTeamTemplates(), fetchTypePairCatalog()]);
      setTeamLibrary({ teams: gymTeams(teams), all: teams, typeCatalog });
    }
    await load();
  }
  /** Counts loads and saves of our own: what was asked for before one of them is out of date. */
  const loads = useRef(0);
  const dirty = JSON.stringify(plan) !== JSON.stringify(saved);
  useEffect(() => {
    onDirtyChange?.(dirty || Boolean(report));
    return () => onDirtyChange?.(false);
  }, [dirty, report, onDirtyChange]);
  /** What a reload that comes back later has to look at. */
  const now = useRef({ plan, saved, reports, busy, dirty });
  now.current = { plan, saved, reports, busy, dirty };
  /** Somebody else recorded the attempt of the open report, or corrected it. */
  const overtaken = report !== null && reports.some((r) => r.attemptId === report.attemptId && (r.id !== report.id || r.revision !== report.revision));
  /** What somebody else changed while it was changed here too; saving keeps ours. */
  const [clashes, setClashes] = useState<PlanConflict[]>([]);
  const conflicts = dirty ? clashes.filter((c) => stillDiffers(plan, saved, c)) : [];
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (reloadTimer.current) clearTimeout(reloadTimer.current); }, []);
  function syncSoon() {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => {
      if (now.current.busy) syncSoon();
      else void sync().catch((e) => setError(e.message));
    }, 400);
  }
  function handleLiveChange(change: LiveChange) {
    if (change.table === "gym_battle_comments") void fetchBattleComments(challenge.id).then(setComments).catch(() => {});
    else syncSoon();
  }
  const live = useLiveChallenge(
    challenge.id,
    {
      name: authorName.trim() || viewer.displayName,
      view,
      leaderSlot: view === "battle-plan" ? slot : null,
      circuit: view === "battle-plan" ? circuit : null,
      editing: dirty || Boolean(report),
    },
    handleLiveChange,
    !isGuest && !planPrivate,
  );
  const otherViewers = live.viewers.filter((v) => !v.self);
  const counts = useMemo(() => commentCounts(comments), [comments]);
  const datamineStart = datamineBattleStart(challenge);
  // A saved start wins; otherwise the datamine's battle start drives the event day.
  const effectiveStart = plan.startAt ?? datamineStart;
  const rules = planTicketRules(plan);
  const currentDay = autoDay ? eventDay(effectiveStart, clock) : null;
  // Before the event starts (day 0) keep planning against the chosen day.
  const day = currentDay && currentDay > 0 ? currentDay : manualDay;
  const selected = getCell(plan, slot, circuit);
  const leader = challenge.leaders.find((l) => l.slotNumber === slot)!;
  const memberName = (id: string) =>
    members.find((m) => m.id === id)?.displayName ?? (id || "Unassigned");
  const loadAvailability = () =>
    fetchGymAvailability()
      .then((data) => {
        setAvailability(data);
        setAvailabilityError(false);
      })
      .catch(() => setAvailabilityError(true));
  useEffect(() => void loadAvailability(), [challenge.id]);
  /** Shows the saved plan, without the draft. */
  async function load() {
    void loadAvailability();
    loads.current++;
    const workspace = await fetchBattleWorkspace(challenge);
    setPlan(workspace.plan);
    setSaved(workspace.plan);
    setReports(workspace.reports);
    setLoaded(true);
    setHistory([]);
    setBulkPreview(null);
    setRemoteNotice("");
    setClashes([]);
  }
  /** Fetches what others saved and puts it under the draft. Null when something of ours overtook it. */
  async function sync() {
    void loadAvailability();
    const started = loads.current;
    const workspace = await fetchBattleWorkspace(challenge);
    const { plan: mine, saved: base, reports: old, dirty: edited } = now.current;
    if (started !== loads.current || workspace.plan.version < base.version) return null;
    if (JSON.stringify(old) !== JSON.stringify(workspace.reports)) setReports(workspace.reports);
    // Nothing new: what was worked out from the plan stays valid, such as an open preview or a plan by tickets.
    const fresh = JSON.stringify(base) !== JSON.stringify(workspace.plan);
    const merged = mergePlans(base, mine, workspace.plan, workspace.reports);
    if (!edited) merged.plan = workspace.plan;
    else if (merged.plan.version === mine.version && samePlan(merged.plan, mine)) merged.plan = mine;
    if (fresh) { setSaved(workspace.plan); setBulkPreview(null); }
    if (merged.plan !== mine && (fresh || edited)) {
      setPlan(merged.plan);
      // Undo takes back our own steps only.
      setHistory((steps) => steps.map((step) => mergePlans(base, step, workspace.plan, workspace.reports).plan));
    }
    if (edited && fresh) {
      setClashes((known) => [...known.filter((c) => !merged.conflicts.some((x) => conflictKey(x) === conflictKey(c))), ...merged.conflicts]);
      setRemoteNotice("Somebody else saved the plan. Their changes are in your draft now.");
    }
    // The next step of a save may come before the page is drawn again.
    now.current = { ...now.current, plan: merged.plan, saved: workspace.plan, reports: workspace.reports };
    return { ...merged, edited };
  }
  /** Saves the draft, on top of what others saved in the meantime. */
  async function save() {
    for (let tries = 0; ; tries++) {
      try {
        await saveBattlePlan(challenge.id, now.current.plan);
        break;
      } catch (e) {
        const before = now.current, merged = await sync();
        if (!merged || tries >= 3 || (merged.plan === before.plan && before.saved.version === now.current.saved.version)) throw e;
        if (merged.conflicts.length) throw new Error("Not saved yet: somebody else changed the same thing.");
      }
    }
    await load();
  }
  useEffect(() => {
    let disposed = false;
    fetchBattleWorkspace(challenge)
      .then((data) => {
        if (!disposed) {
          setPlan(data.plan);
          setSaved(data.plan);
          setReports(data.reports);
          setLoaded(true);
          // Opens at the circuit the gym is on: the first one a leader still has to clear.
          const next = challenge.leaders.flatMap((l) => { const c = nextCircuit(data.plan, data.reports, l.slotNumber); return c ? [{ slot: l.slotNumber, circuit: c }] : []; })
            .sort((a, b) => a.circuit - b.circuit)[0];
          if (next) { setSlot(next.slot); setCircuit(next.circuit); setRangeStart(Math.max(1, Math.min(next.circuit, data.plan.circuitCount - columns.current + 1))); }
        }
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      });
    fetchBattleComments(challenge.id)
      .then((data) => !disposed && setComments(data))
      .catch(() => {
        /* discussion is optional; the plan still works without it */
      });
    return () => {
      disposed = true;
    };
  }, [challenge.id]);
  useEffect(() => {
    const timer = setInterval(() => {
      setClock(Date.now());
      // Realtime pushes changes; polling is only the fallback when the channel is down.
      if (live.status !== "live" && visible && loaded && !busy)
        void sync().catch((e) => setError(e.message));
    }, 30000);
    return () => clearInterval(timer);
  }, [visible, loaded, busy, challenge.id, live.status]);
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty || report) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty, report]);
  function change(next: BattlePlan) {
    if (busy) return;
    if (report) {
      setError("Save or close the open report before editing the plan.");
      return;
    }
    setHistory((old) => [...old.slice(-29), plan]);
    setPlan(next);
    setMoveNote(null);
    setBulkPreview(null);
    setMessage("");
  }
  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(success);
    } catch (e) {
      setError(!(e instanceof Error) ? "Operation failed." : /fetch|NetworkError|Load failed/i.test(e.message) ? "No connection. Try again in a moment." : e.message);
    } finally {
      setBusy(false);
    }
  }
  function selectBattle(nextSlot: number, nextCircuit: number) {
    if (busy) return;
    if (report) {
      setError("Save or close the open report before changing battles.");
      // On a phone the report is on the battle's own screen, which Back may have closed.
      if (view !== "teams" && view !== "tools") phoneBattle.show();
      return;
    }
    setSlot(nextSlot);
    setCircuit(nextCircuit);
    setBulkPreview(null);
    setJump((n) => n + 1);
    if (view !== "teams" && view !== "tools") phoneBattle.show();
  }
  /** Did a setup run before this report in its battle, from the battle's reports? */
  function setupBeforeFromReports(r: Pick<BattleReport, "leaderSlot" | "circuit" | "attemptId">) {
    const cell = plan.cells.find((c) => c.leaderSlot === r.leaderSlot && c.circuit === r.circuit);
    return setupRanBefore(cell?.attempts.map((a) => a.id) ?? [], reports, r);
  }
  function openReport(attempt?: BattleAttempt) {
    const existing = attempt && reports.find((r) => r.attemptId === attempt.id);
    const attemptId = attempt?.id ?? crypto.randomUUID();
    setReport(
      existing ?? {
        id: crypto.randomUUID(),
        revision: 0,
        attemptId,
        leaderSlot: slot,
        circuit,
        memberId: attempt?.memberId ?? "",
        purpose: attempt?.purpose ?? "attack",
        tickets: attempt?.tickets ?? 1,
        day: Math.max(1, day),
        team: attempt?.team ?? [],
        status: "completed",
        cleared: false,
        hp: { center: null, left: null, right: null },
        notes: "",
        setupBefore: setupBeforeFromReports({ leaderSlot: slot, circuit, attemptId }),
        cheerMemberId: null,
        cheerPairId: null,
        rotationSimulationId: null,
        rotationText: null,
      },
    );
  }
  const budgetPlayers = useMemo(() => {
    const players = members.map(({ id, displayName }) => ({ id, displayName }));
    for (const id of new Set([
      ...plan.cells.flatMap((cell) => cell.attempts.map((a) => a.memberId)),
      ...reports.map((r) => r.memberId),
    ]))
      if (id && !players.some((p) => p.id === id))
        players.push({ id, displayName: `${id} (inactive roster)` });
    return players;
  }, [members, plan, reports]);
  const availableDays = useMemo(
    () => (availability ? eventAvailability(availability, effectiveStart) : undefined),
    // currentDay: entries expire as the event goes on.
    [availability, effectiveStart, currentDay],
  );
  // Days for attempts without one, from tickets, circuit order, availability and the daily limit (never before today).
  const scheduling = useMemo(() => ({ leaderSlots: challenge.leaders.map((l) => l.slotNumber), fromDay: currentDay && currentDay > 0 ? currentDay : 1, availableDays }), [challenge.leaders, currentDay, availableDays]);
  const schedule = useMemo(() => planSchedule(plan, reports, scheduling), [plan, reports, scheduling]);
  // Is each planned rotation expected to clear its battle? Follows the draft as it is edited.
  const checker = useMemo(() => {
    if (!teamsReady) return null;
    return clearChecker({
      challenge, plan, reports, templates: teamLibrary.teams, typeCatalog: teamLibrary.typeCatalog, catalog: catalog.byId,
      scores: runScores, earlier: earlierDamage, calculated,
    });
  }, [teamsReady, challenge, plan, reports, teamLibrary, catalog, runScores, earlierDamage, calculated]);
  const clearChecks = useMemo(() => checker && new Map(challenge.leaders.flatMap((l) => Array.from({ length: plan.circuitCount }, (_, i) =>
    [`${l.slotNumber}:${i + 1}`, checker.battle(l.slotNumber, i + 1)] as const))), [checker, challenge.leaders, plan.circuitCount]);
  // What the planned attempts come to one after the other, with their rotations on each battle's own HP and rules (lib/play-chain.ts).
  const [rotations, setRotations] = useState<SavedSimulation[] | null>(null);
  const [builds, setBuilds] = useState<BuildAccess | null>(null);
  const loadRotations = async () => { const [sims, access] = await Promise.all([fetchSimulations(challenge.id), fetchBuildAccess()]); setRotations(sims); setBuilds(access); };
  useEffect(() => { if (visible && (view === "battle-plan" || (view === "player-tickets" && isAdmin))) loadRotations().catch((e) => setError(`Saved rotations: ${e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e)}`)); }, [challenge.id, view, visible, isAdmin]);
  const exported = useMemo(() => { try { return buildChallengeExport({ challenge, circuitCount: plan.circuitCount, exportedAt: "", source: "local" }); } catch { return null; } }, [challenge, plan.circuitCount]);
  const ownGear = useMemo(() => rotations && builds && withReportedGear(builds, reports, rotations, challenge), [rotations, builds, reports, challenge]);
  const sources = useMemo(() => (rotations && ownGear && exported && teamsReady
    ? new Map(challenge.leaders.map((l) => [l.slotNumber, chainSources(l.slotNumber, { exported, challenge, templates: teamLibrary.all, access: ownGear, catalog, members, simulations: rotations })])) : null),
    [rotations, ownGear, exported, teamsReady, challenge, teamLibrary, catalog, members]);
  /** Reports count instead of what was planned, and a team without a rotation with what it did before. */
  const realityOf = (leaderSlot: number, c: number, attempts: readonly BattleAttempt[]): ChainReality => ({
    known: checker ? knownDamage(checker.project(leaderSlot, c, [...attempts]).runs) : {}, reported: reportedRuns(attempts, orderedCellReports(plan, reports, leaderSlot, c)),
  });
  const gymPlanWork = useGymPlanWork(challenge.id);
  const boardJobs = useMemo((): ChainJob[] => (sources && view === "battle-plan" ? plan.cells.flatMap(({ leaderSlot, circuit: c, attempts }) => (worthPlaying(attempts) && sources.has(leaderSlot) && fieldIn(exported!, leaderSlot, c)
    && !cellReports(reports, leaderSlot, c).some((r) => r.cleared && r.status === "completed")
    ? [{ key: `${leaderSlot}:${c}`, attempts, sources: sources.get(leaderSlot)!, slot: leaderSlot, circuit: c, players: true, brief: true, reality: realityOf(leaderSlot, c, attempts) }] : [])) : []), [sources, exported, plan.cells, reports, view, checker]);
  const { answers: boardChains } = useChainResults(boardJobs);
  /** The clear check can't tell, but the planned rotations were played: their badge on the board answers it. */
  const calculatedInstead = (check: ClearCheck) => check.status === "unknown" && chainOf(boardChains.get(`${check.leaderSlot}:${check.circuit}`)) !== null;
  const noLonger = boardJobs.filter((j) => chainOf(boardChains.get(j.key))?.since);
  const reality = useMemo(() => realityOf(slot, circuit, selected.attempts), [slot, circuit, plan.cells, reports, checker]);
  /** Without any, the clear check says it all. */
  const calculates = selected.attempts.some((a) => a.play);
  const chain: ChainSetup = {
    reality,
    attempts: selected.attempts, slot, circuit, sources: view === "battle-plan" && exported && fieldIn(exported, slot, circuit) ? sources?.get(slot) ?? null : null, typeCatalog: teamLibrary.typeCatalog,
    onAttempt: isAdmin && !busy ? (next) => change(replaceCell(plan, { ...selected, overridden: true, attempts: selected.attempts.map((a) => (a.id === next.id ? next : a)) })) : null,
    locked: new Set(reports.filter((r) => r.status !== "void").map((r) => r.attemptId)),
  };
  const chainView = useChain(chain);
  /** Opens the attempts of a battle as a rotation with several attacks, a copy. */
  const [chainPick, setChainPick] = useState<ChainPick | null>(null);
  const suggestionInput = useMemo(() => checker && isAdmin ? {
    challenge, plan, reports, members, templates: teamLibrary.teams, typeCatalog: teamLibrary.typeCatalog, checker,
    cells: summarizeChallenge(challenge, plan, reports, runScores), earlier: earlierDamage,
  } : null, [checker, isAdmin, challenge, plan, reports, members, teamLibrary, runScores, earlierDamage]);
  const leftoverInput = useMemo(() => checker && isAdmin ? {
    challenge, plan, reports, members, templates: teamLibrary.teams, typeCatalog: teamLibrary.typeCatalog, checker,
    availableDays, fromDay: currentDay && currentDay > 0 ? currentDay : 1,
  } : null, [checker, isAdmin, challenge, plan, reports, members, teamLibrary, availableDays, currentDay]);
  const roleInput = useMemo(() => suggestionInput && {
    challenge, plan, members, templates: teamLibrary.teams, typeCatalog: teamLibrary.typeCatalog, cells: suggestionInput.cells, earlier: earlierDamage, availableDays,
  }, [suggestionInput, challenge, plan, members, teamLibrary, earlierDamage, availableDays]);
  const playerRows = useMemo(
    () =>
      budgetPlayers.map((m) => ({
        member: m,
        budget: playerBudget(plan, reports, m.id, day, schedule),
      })),
    [budgetPlayers, plan, reports, day, schedule],
  );
  // Circuits after the goal are tentative: their tickets are shown separately.
  const tentativeShown = goalCircuit(plan) < plan.circuitCount;
  const unsavedReports = cellReports(reports, slot, circuit);
  // Whether a saved rotation explains the attacks reported in this battle.
  const hereSummary = useMemo(() => summarizeCell(challenge, plan, reports, slot, circuit, runScores), [challenge, plan, reports, slot, circuit, runScores]);
  const reportedHere = useMemo(() => (sources && view === "battle-plan" ? reportedAttacks([hereSummary], plan, (s) => sources.get(s)?.options ?? []) : []), [sources, view, hereSummary, plan]);
  const sourcesOf = useMemo(() => (sources ? (s: number) => sources.get(s) ?? null : null), [sources]);
  const { verdicts } = useReportVerdicts(reportedHere, plan, sourcesOf);
  const { reviewed } = useReportReviews(challenge.id);
  const reportMark = (id: string) => { const run = reportedHere.find((r) => r.entry.report.id === id), verdict = verdicts.get(id) ?? null, mark = run && markOf(run, verdict, reviewed); return run ? <>{mark && <> <ReportBadge mark={mark} /></>}{verdict?.closest && <small>{verdictText(verdict)}</small>}</> : null; };
  const leaderTeams = teamsForLeader(teamLibrary.teams, challenge, slot);
  const battleTeams = {
    attack: leaderTeams.filter(
      (t) => t.purpose === "attack" && teamFitsBattle(t, damageProfile(t, teamLibrary.typeCatalog, catalog.byId), battleRuleKey(challenge, circuit, slot), leader?.weaknessType ?? ""),
    ),
    // Setup runs aren't limited by damage rules: any saved team for this leader (setup/cheer teams first).
    setup: leaderTeams,
  };
  const selectedDamage = summarizeCell(challenge, plan, reports, slot, circuit, runScores);
  const latestHp = [...unsavedReports]
    .reverse()
    .find(
      (r) => r.hp.center !== null || r.hp.left !== null || r.hp.right !== null,
    );
  const presets = plan.presets.filter((p) => p.leaderSlot === slot);
  const availableRules = [
    ...new Set(
      Array.from({ length: plan.circuitCount }, (_, i) =>
        battleRuleKey(challenge, i + 1, slot),
      ),
    ),
  ].filter(Boolean);
  const [bulkRule, setBulkRule] = useState("");
  const developer = useDeveloperMode();
  /** Pages where the plan itself is worked on; Outlook and Damage Log only show it. */
  const planning = view !== "outlook" && view !== "damage-log";
  useEffect(() => { if (!message) return; const timer = setTimeout(() => setMessage(""), 8000); return () => clearTimeout(timer); }, [message]);
  // The circuit the gym is on: the first one a leader still stands in.
  const gymCircuit = useMemo(() => Math.min(plan.circuitCount, ...challenge.leaders.map((l) => nextCircuit(plan, reports, l.slotNumber) ?? plan.circuitCount)), [plan, reports, challenge.leaders]);
  // Phones show one circuit at a time, so the board starts there.
  const started = useRef(false);
  useEffect(() => { if (loaded && !started.current) { started.current = true; if (phoneBattle.phone) setRangeStart(gymCircuit); } }, [loaded, gymCircuit, phoneBattle.phone]);
  if (!visible) return null;
  if (!loaded)
    return (
      <section className="panel">
        <h2>Battle planner</h2>
        <p role="status">{error || "Loading shared battle plan…"}</p>
        {error && (
          <button
            className="ghost-button"
            type="button"
            onClick={() => void run(load, "Loaded plan.")}
          >
            Retry
          </button>
        )}
      </section>
    );
  if (planPrivate && view !== "teams" && view !== "tools")
    return (
      <section className="panel">
        <p className="section-kicker">{challenge.name}</p>
        <h2>The gym keeps this plan private</h2>
        <div className="button-row"><button className="ghost-button" type="button" onClick={() => onView("tools")}>Open Builds & Damage</button></div>
      </section>
    );
  const shownLeaders = challenge.leaders.filter(
    (l) => !leaderFilter || l.slotNumber === leaderFilter,
  );
  const circuits = Array.from(
    { length: Math.min(shownCircuits, plan.circuitCount - rangeStart + 1) },
    (_, i) => rangeStart + i,
  );
  /** Moves an open attempt a day, and says what has to be done first when it can't. */
  const shiftAttack = (id: string, by: 1 | -1) => {
    const moved = moveAttack(plan, reports, id, by, scheduling);
    if (!moved) return;
    movedAttack.current = { id, by };
    if ("plan" in moved) change(moved.plan);
    else setMoveNote({ id, text: moved.waitsFor ? `First: ${challenge.leaders.find((l) => l.slotNumber === moved.waitsFor!.cell.leaderSlot)?.leaderName} C${moved.waitsFor.cell.circuit}, ${memberName(moved.waitsFor.attempt.memberId)}` : "Not enough tickets on that day" });
  };
  /** What stands in the way of an open attempt, beyond the day it is listed under. */
  const upcomingNote = (a: BattleAttempt) => {
    const label = dayLabel(a, schedule), plain = /^day \d+( \(auto\))?$/.test(label) ? "" : label;
    const earliest = playerBudget(plan, reports, a.memberId, day, schedule).affordableFrom(a.tickets);
    const tickets = earliest === null ? "Beyond event budget" : rules.release !== "all" && earliest > day ? `Needs day ${earliest} income` : "";
    return [plain, tickets].filter(Boolean).join(" · ");
  };
  const unassigned = pendingBattleAttempts(plan, reports).filter(({ attempt }) => !attempt.memberId).reduce((sum, { attempt }) => sum + attempt.tickets, 0);
  // Columns of the ticket table with nothing to say are left out.
  const shownBudgets = playerRows.filter(({ member }) => !playerFilter || playerFilter === member.id).map((r) => r.budget);
  const anyUnscheduled = shownBudgets.some((b) => b.unscheduled > 0);
  const anyTarget = (plan.strategy?.allocations ?? []).some((a) => !a.conditional && a.ticketBudget);
  const anyWarning = anyUnscheduled || shownBudgets.some((b) => b.breaches.length > 0 || b.eventRemaining < 0);
  const savePlan = () => void run(save, "Battle plan saved.");
  const conflictName = (c: PlanConflict) => ("part" in c ? PARTS[c.part] : `${challenge.leaders.find((l) => l.slotNumber === c.slot)?.leaderName ?? `Leader ${c.slot}`} C${c.circuit}`);
  const conflictList = conflicts.length > 0 && (
    <div className="plan-conflicts" role="alert">
      <span>Changed by somebody else too. Save plan keeps yours.</span>
      {conflicts.map((c) => (
        <span key={conflictKey(c)}>
          {"part" in c ? <strong>{conflictName(c)}</strong> : <button className="inline-link" type="button" onClick={() => selectBattle(c.slot, c.circuit)}>{conflictName(c)}</button>}{" "}
          <button className="ghost-button" type="button" disabled={busy || Boolean(report)} aria-label={`Use their ${conflictName(c)}`} onClick={() => change(takeTheirs(plan, saved, c))}>Use theirs</button>
        </span>
      ))}
    </div>
  );
  const undo = () => { setPlan(history.at(-1)!); setHistory(history.slice(0, -1)); setBulkPreview(null); };
  const stepLeader = (by: number) => { const next = challenge.leaders[challenge.leaders.findIndex((l) => l.slotNumber === slot) + by]; if (next) { selectBattle(next.slotNumber, circuit); window.scrollTo(0, 0); } };
  /** One battle of the board. */
  const boardCell = (l: GymChallenge["leaders"][number], c: number) => {
    const cell = getCell(plan, l.slotNumber, c);
    const results = cellReports(reports, l.slotNumber, c);
    const cleared = results.some(
      (r) => r.cleared && r.status === "completed",
    );
    const inProgress = results.some(
      (r) => r.status === "in_progress",
    );
    // Every planned attempt is used up but the battle isn't cleared: it needs another attack.
    const stalled = !cleared && isStalled(cell.attempts, results);
    const check = clearChecks?.get(`${l.slotNumber}:${c}`);
    const checkLabel = check ? clearLabel(check) : "";
    const filtered = cell.attempts.filter(
      (a) => !playerFilter || a.memberId === playerFilter,
    );
    // Runs reported without a planned attempt here (e.g. an extra run): shown, not added to the plan.
    const planned = new Set(cell.attempts.map((a) => a.id));
    const extra = results.filter(
      (r) => !planned.has(r.attemptId) && r.status !== "void" && (!playerFilter || r.memberId === playerFilter),
    );
    return (
        <button
          className={`battle-cell ${slot === l.slotNumber && circuit === c ? "selected" : ""} ${cleared ? "cleared" : ""} ${stalled ? "stalled" : ""} ${isTentativeCircuit(plan, c) ? "tentative" : ""}`}
          type="button"
          aria-label={`${l.leaderName} circuit ${c}${stalled ? ", needs another attack" : ""}${checkLabel ? `, ${checkLabel}` : ""}`}
          title={stalled ? "All planned attempts are done but it isn't cleared: plan another attack." : undefined}
          onClick={() => {
            selectBattle(l.slotNumber, c);
          }}
        >
          <span className="cell-topline">
            <span className="rule-label">
              {shortRuleLabel(battleRuleKey(challenge, c, l.slotNumber)) ? battleRule(challenge, c, l.slotNumber).replace(/ \(zero (special|physical) damage\)/i, "") : ""}
            </span>
            <span className="cell-social">
              {otherViewers
                .filter((v) => v.leaderSlot === l.slotNumber && v.circuit === c)
                .slice(0, 3)
                .map((v) => (
                  <span key={v.key} className={`avatar tiny ${v.editing ? "editing" : ""}`} title={`${v.name} is ${v.editing ? "editing" : "viewing"} this battle`}>
                    {initials(v.name)}
                  </span>
                ))}
              {(counts.get(`${l.slotNumber}:${c}`) ?? 0) > 0 && (
                <span className="comment-count" title="Discussion messages">
                  💬 {counts.get(`${l.slotNumber}:${c}`)}
                </span>
              )}
            </span>
          </span>
          <strong>
            {cleared
              ? "Cleared"
              : stalled
                ? "Needs another attack"
                : inProgress
                ? "In progress"
                : cell.attempts.length
                  ? "Planned"
                  : "Unplanned"}
            {isAdmin && cell.overridden ? " · Override" : ""}
          </strong>
          {check && !calculatedInstead(check) && <ClearBadge check={check} />}
          <ChainBadge answer={boardChains.get(`${l.slotNumber}:${c}`)} />
          {filtered.map((a) => {
            const done = activeReport(reports, a.id);
            // A report that used a different ticket count shows the actual count in red.
            const changed = done && done.tickets !== a.tickets;
            return (
              <span className="cell-attempt" key={a.id}>
                {cell.attempts.findIndex((attempt) => attempt.id === a.id) + 1}
                . {a.purpose === "setup" ? "S" : "A"} · {memberName(a.memberId)} ·{" "}
                {changed ? (
                  <span className="ticket-diff" title={`Planned ${a.tickets}t, reported ${done.tickets}t`}>
                    <s>{a.tickets}t</s> {done.status === "skipped" ? "skipped" : `${done.tickets}t`}
                  </span>
                ) : (
                  `${a.tickets}t`
                )}{" "}
                {done ? "✓" : ""}
                <TeamPreview team={a.team} catalog={catalog} />
              </span>
            );
          })}
          {extra.map((r) => (
            <span className="cell-attempt unplanned" key={r.id} title="Reported without a planned attempt">
              + {r.purpose === "setup" ? "S" : "A"} · {memberName(r.memberId)} ·{" "}
              {r.status === "skipped" ? "skipped" : `${r.tickets}t`} (unplanned){" "}
              {r.status === "in_progress" ? "…" : "✓"}
            </span>
          ))}
          {!filtered.length && !extra.length && (
            <span>
              {playerFilter
                ? "No matching planned attempts"
                : isAdmin ? "Add rotation" : ""}
            </span>
          )}
          <CellTickets attempts={cell.attempts} reports={reports} />
        </button>
    );
  };
  return (
    <div className={`battle-workspace${phoneBattle.shown ? " battle-shown" : ""}`}>
      {/* The teams, build and damage pages have nothing to do with the plan; its bar stays only while there is something to save. */}
      {view !== "tools" && view !== "teams" && <section className="panel battle-toolbar">
        <div className="toolbar-title">
          <p className="section-kicker">{challenge.name}</p>
          <h2>
            {view === "battle-plan"
              ? "Battle Plan"
              : view === "player-tickets"
                ? "Players & Tickets"
                : view === "damage-log"
                  ? "Damage Log"
                  : view === "outlook"
                    ? "Outlook"
                  : "Battle Progress"}
          </h2>
          {(dirty || developer) && <p className="helper">
            {dirty ? "Unsaved draft" : `Saved version ${plan.version}`}
          </p>}
          {!isGuest && <div className="live-bar">
            <span className={`live-dot ${live.status}`} aria-hidden="true" />
            <span>
              {live.status === "live"
                ? "Live"
                : live.status === "connecting"
                  ? "Connecting…"
                  : "Offline · refreshing every 30s"}
            </span>
            {otherViewers.length > 0 && (
              <span className="viewer-stack" aria-label={`${otherViewers.length} others here`}>
                {otherViewers.slice(0, 8).map((v) => {
                  const where =
                    v.leaderSlot && v.circuit
                      ? `${challenge.leaders.find((l) => l.slotNumber === v.leaderSlot)?.leaderName ?? `Leader ${v.leaderSlot}`} C${v.circuit}`
                      : v.view.replaceAll("-", " ");
                  return (
                    <span
                      key={v.key}
                      className={`avatar ${v.editing ? "editing" : ""}`}
                      title={`${v.name} · ${where}${v.editing ? " · editing" : ""}`}
                    >
                      {initials(v.name)}
                    </span>
                  );
                })}
                {otherViewers.length > 8 && <span className="avatar more">+{otherViewers.length - 8}</span>}
              </span>
            )}
          </div>}
          {remoteNotice && dirty && <p className="remote-notice" role="status">{remoteNotice}</p>}
        </div>
        <div className="button-row">
          {/* The bot posts the plan for members. */}
          {planning && (isAdmin || developer) && <><span className="post-range" title="Only these circuits in the Discord post">
            <select aria-label="Post from circuit" value={postFrom} onChange={(e) => { const v = Number(e.target.value); setPostFrom(v); if (v && postTo && postTo < v) setPostTo(v); }}>
              <option value={0}>All circuits</option>
              {Array.from({ length: plan.circuitCount }, (_, i) => i + 1).map((c) => <option key={c} value={c}>From C{c}</option>)}
            </select>
            {postFrom > 0 && (
              <select aria-label="Post to circuit" value={postTo} onChange={(e) => setPostTo(Number(e.target.value))}>
                <option value={0}>onward</option>
                {Array.from({ length: plan.circuitCount }, (_, i) => i + 1).filter((c) => c >= postFrom).map((c) => <option key={c} value={c}>to C{c}</option>)}
              </select>
            )}
          </span>
          <button
            className="ghost-button"
            type="button"
            title="Copy this day's open attempts as a Discord message (uses saved and draft changes)"
            onClick={() => {
              const post = buildPlanPost({
                challengeName: challenge.name,
                day,
                circuits: postFrom ? { from: postFrom, to: postTo || undefined } : undefined,
                leaders: challenge.leaders.map((l) => ({ slot: l.slotNumber, name: l.leaderName, weakness: l.weaknessType })),
                cells: plan.cells,
                reports,
                dayOf: (a) => attemptDay(a, schedule),
                memberLabel: (id) => members.find((m) => m.id === id)?.displayName ?? id,
                ruleFor: (leaderSlot, c) => shortRuleLabel(battleRuleKey(challenge, c, leaderSlot)),
                pairLabel: (id) => catalog.byId.get(id)?.label ?? id,
                teamNames: teamLibrary.teams.map((t) => t.name),
                playOf: (a, { leaderSlot }) => playText(readPlay(a.play), challenge.leaders.find((l) => l.slotNumber === leaderSlot)?.weaknessType ?? "",
                  (key) => (sources ? sources.get(leaderSlot)?.options.find((o) => o.key === key)?.name ?? null : "")),
              });
              void navigator.clipboard
                .writeText(post.chunks.join("\n\n"))
                .then(() =>
                  setMessage(
                    `Copied day ${day}${postFrom ? ` C${postFrom}${postTo === postFrom ? "" : postTo ? `–C${postTo}` : "+"}` : ""} plan: ${post.attemptCount} attempts${post.chunks.length > 1 ? ` in ${post.chunks.length} Discord-sized parts` : ""}.`,
                  ),
                )
                .catch(() => setError("Clipboard unavailable in this browser."));
            }}
          >
            Copy day {day} Discord post
          </button></>}
          <button
            className="ghost-button"
            type="button"
            disabled={busy}
            onClick={() => { if (!dirty || window.confirm("Discard your unsaved changes and load the saved plan?")) void run(refresh, "Loaded latest plan."); }}
          >
            {dirty ? "Reload (discard draft)" : "Refresh"}
          </button>
          {planning && (isAdmin || developer) && <button
            className="ghost-button not-on-phones"
            type="button"
            onClick={() =>
              // Fetched when needed: the spreadsheet code is as large as the rest of the site.
              void import("./lib/battle-plan-workbook").then((m) => m.exportBattlePlan(challenge, plan, reports, members, catalog))
                .catch(() => setError("The export couldn't be loaded."))
            }
          >
            Export plan .xlsx
          </button>}
        </div>
        {view !== "outlook" && view !== "damage-log" && <div className="battle-controls">
          <label className="field">
            <span>{isAdmin ? "Budget day" : "Day"}</span>
            <select
              aria-label="Budget day"
              value={autoDay && effectiveStart ? "auto" : manualDay}
              onChange={(e) => {
                setAutoDay(e.target.value === "auto");
                if (e.target.value !== "auto")
                  setManualDay(Number(e.target.value));
              }}
            >
              {effectiveStart && (
                <option value="auto">
                  {currentDay && currentDay > 0
                    ? `Live: day ${currentDay}`
                    : `Live: starts ${new Date(effectiveStart).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`}
                </option>
              )}
              {[0, 1, 2, 3, 4, 5, 6, 7].map((d) => (
                <option key={d} value={d}>
                  {d === 0
                    ? "Before event"
                    : rules.release === "all" ? `Day ${d}` : `Day ${d}: ${ticketsReleased(d, rules.release)} tickets received`}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Player filter</span>
            <select
              aria-label="Player filter"
              value={playerFilter}
              onChange={(e) => setPlayerFilter(e.target.value)}
            >
              <option value="">All players</option>
              {budgetPlayers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                </option>
              ))}
            </select>
          </label>
        </div>}
        {isAdmin && planning && (
          <details>
            <summary>Event settings</summary>
            <div className="battle-controls">
              {datamineStart && (
                <div className="field datamine-start">
                  <span>Datamine battle start</span>
                  <p className="helper">
                    {new Date(datamineStart).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} your time
                    {plan.startAt
                      ? plan.startAt === datamineStart ? " · in use" : " · a different start is saved"
                      : " · used automatically until a start is saved"}
                  </p>
                  {isAdmin && plan.startAt !== datamineStart && (
                    <button className="ghost-button" type="button" disabled={busy} onClick={() => change({ ...plan, startAt: datamineStart })}>
                      Use datamine start
                    </button>
                  )}
                </div>
              )}
              <label className="field">
                <span>Day 1 reset (your local time)</span>
                <input
                  aria-label="Event start"
                  type="datetime-local"
                  value={plan.startAt ? toLocalInput(plan.startAt) : ""}
                  onChange={(e) =>
                    change({
                      ...plan,
                      startAt: e.target.value
                        ? new Date(e.target.value).toISOString()
                        : null,
                    })
                  }
                />
              </label>
              <label className="field">
                <span>Circuits shown in plan (1–60)</span>
                <input
                  aria-label="Circuit count"
                  type="number"
                  min="1"
                  max="60"
                  value={plan.circuitCount}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (!Number.isInteger(value) || value < 1 || value > 60)
                      return;
                    if (
                      plan.cells.some(
                        (c) =>
                          c.circuit > value &&
                          (c.attempts.length > 0 || c.notes),
                      ) ||
                      reports.some(
                        (r) => r.circuit > value && r.status !== "void",
                      )
                    ) {
                      setError(
                        "Remove future draft cells before reducing the range. Reported history cannot be hidden.",
                      );
                      return;
                    }
                    change({
                      ...plan,
                      circuitCount: value,
                      cells: plan.cells.filter((c) => c.circuit <= value),
                    });
                    setRangeStart(Math.min(rangeStart, value));
                    setCircuit(Math.min(circuit, value));
                    setTo(value);
                  }}
                />
              </label>
              <label className="field">
                <span>Goal: last committed circuit</span>
                <input
                  aria-label="Goal circuit"
                  type="number"
                  min="1"
                  max={plan.circuitCount}
                  placeholder={`All (C${plan.circuitCount})`}
                  value={plan.strategy?.goalCircuit ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const value = raw === "" ? null : Number(raw);
                    if (value !== null && (!Number.isInteger(value) || value < 1 || value > plan.circuitCount)) return;
                    change({ ...plan, strategy: { ...(plan.strategy ?? emptyStrategy()), goalCircuit: value } });
                  }}
                />
              </label>
              <label className="field">
                <span>Tickets arrive</span>
                <select
                  aria-label="Tickets arrive"
                  value={plan.strategy?.ticketRelease ?? ""}
                  onChange={(e) => change({ ...plan, strategy: { ...(plan.strategy ?? emptyStrategy()), ticketRelease: (e.target.value || null) as TicketRelease | null } })}
                >
                  <option value="">{planTicketRules({ ...plan, strategy: undefined }).release === "all" ? "Auto: all on day 1" : "Auto: 12, then 3 a day"}</option>
                  <option value="all">All 30 tickets on day 1</option>
                  <option value="daily">12 on day 1, then 3 a day</option>
                </select>
              </label>
              <label className="field">
                <span>Attacks per player per day</span>
                <input
                  aria-label="Attacks per player per day"
                  type="number"
                  min="1"
                  max={MAX_ATTACKS_PER_DAY}
                  placeholder={rules.release === "all" ? `${DEFAULT_ATTACKS_PER_DAY} (default)` : "No limit"}
                  value={plan.strategy?.attacksPerDay ?? ""}
                  onChange={(e) => {
                    const value = e.target.value === "" ? null : Number(e.target.value);
                    if (value !== null && (!Number.isInteger(value) || value < 1 || value > MAX_ATTACKS_PER_DAY)) return;
                    change({ ...plan, strategy: { ...(plan.strategy ?? emptyStrategy()), attacksPerDay: value } });
                  }}
                />
              </label>
            </div>
            <p className="helper">
              Circuits after the goal are tentative: planned only with leftover tickets. A blank goal commits to every circuit.
            </p>
            <p className="helper">
              The daily limit counts attacks and setup runs. Set one player's own limit in Players & Tickets.
            </p>
          </details>
        )}
      </section>}

      {view === "battle-plan" && (isAdmin || Boolean(plan.strategy && (plan.strategy.allocations.length || plan.strategy.dayOneMemberIds.length || plan.strategy.notes))) && (
        <PlayerRoles
          key={challenge.id}
          strategy={plan.strategy ?? emptyStrategy()}
          challenge={challenge}
          circuitCount={plan.circuitCount}
          members={members}
          catalog={catalog}
          input={roleInput}
          readOnly={!isAdmin || busy}
          onChange={(strategy, summary) => { change({ ...plan, strategy }); if (summary) setMessage(summary); }}
        />
      )}
      {phoneBattle.phone && view === "battle-plan" && builds?.mySlug && (
        <MyAttacks mySlug={builds.mySlug} challenge={challenge} plan={plan} reports={reports} schedule={schedule} catalog={catalog} openCircuit={gymCircuit} onSelect={selectBattle}
          onAll={() => { setPlayerFilter(builds.mySlug!); onView("player-tickets"); window.scrollTo(0, 0); }} />
      )}
      {view === "teams" || view === "tools" ? (
        <TeamsWorkbench
          page={view}
          onPage={onView}
          challenge={challenge}
          challenges={challenges}
          plan={plan}
          reports={reports}
          members={members}
          everyone={everyone}
          guestId={guestId}
          catalog={catalog}
          isAdmin={isAdmin}
          slot={slot}
          circuit={circuit}
          onSelectBattle={selectBattle}
          onRosterChanged={onRosterChanged}
          profileId={viewer.profileId}
          chainPick={chainPick}
          checker={checker}
          onChainPicked={() => setChainPick(null)}
          onReport={!isAdmin || busy ? null : (r) => {
            if (dirty) { setError("Save the plan before correcting a report."); return; }
            selectBattle(r.leaderSlot, r.circuit); setReport(r); phoneBattle.showNext(); onView("battle-plan");
          }}
          onPlanChain={!isAdmin || busy ? null : (toSlot, toCircuit, attempts) => {
            const cell = getCell(plan, toSlot, toCircuit), own = new Set(cell.attempts.map((a) => a.id));
            if (report) return "Save or close the open battle report first.";
            if (cellReports(reports, toSlot, toCircuit).some((r) => r.status !== "void")) return "That battle already has reports, so change its attempts in the battle plan.";
            const names = new Set(members.map((m) => m.id));
            // An attempt that came from this battle stays the same one, with its day.
            change(replaceCell(plan, { ...cell, overridden: true, attempts: attempts.map((a) => ({ ...(own.has(a.id) ? a : cloneAttempts([a])[0]!), memberId: names.has(a.memberId) ? a.memberId : "" })) }));
            setSlot(toSlot); setCircuit(toCircuit); setRangeStart(toCircuit); setLeaderFilter(0);
            phoneBattle.showNext();
            onView("battle-plan");
            setMessage(`Put in the plan for C${toCircuit}. Review it, then Save plan.`);
            return null;
          }}
        />
      ) : view === "outlook" ? (
        <Outlook
          challenge={challenge}
          plan={plan}
          reports={reports}
          members={members}
          templates={teamLibrary.teams}
        />
      ) : view === "damage-log" ? (
        <DamageLog
          challenge={challenge}
          plan={plan}
          reports={reports}
          members={members}
          catalog={catalog}
          templates={teamLibrary.teams}
          onSelectBattle={selectBattle}
        />
      ) : view === "player-tickets" ? (
        <section className="panel">
          <div className="budget-summary">
            <span>
              <strong>
                {playerRows.reduce((s, r) => s + r.budget.spent, 0)}
              </strong>{" "}
              spent through day {day}
            </span>
            <span>
              <strong>
                {playerRows.reduce((s, r) => s + r.budget.pendingTotal, 0)}
              </strong>{" "}
              pending tickets{tentativeShown ? ` (goal, to C${goalCircuit(plan)})` : ""}
            </span>
            <span>
              <strong>
                {playerRows.reduce((s, r) => s + r.budget.unscheduled, 0)}
              </strong>{" "}
              unscheduled
            </span>
            {tentativeShown && (
              <span className="tentative-summary">
                <strong>{playerRows.reduce((s, r) => s + r.budget.tentativeTotal, 0)}</strong>{" "}
                tentative (C{goalCircuit(plan) + 1}+) ·{" "}
                <strong>{playerRows.reduce((s, r) => s + Math.max(0, r.budget.afterTentative), 0)}</strong>{" "}
                tickets still unplanned
              </span>
            )}
          </div>
          {unassigned > 0 && <p className="helper">
            {unassigned} planned {unassigned === 1 ? "ticket has" : "tickets have"} no player yet.
          </p>}
          {suggestionInput && leftoverInput && (
            <GymPlanPanel
              work={gymPlanWork}
              sources={sources}
              plan={plan}
              reports={reports}
              cells={suggestionInput.cells}
              availableDays={availableDays}
              fromDay={leftoverInput.fromDay}
              challenge={challenge}
              catalog={catalog}
              memberName={memberName}
              disabled={busy || Boolean(report)}
              onSelect={selectBattle}
              onApply={(next, text) => { change(next); setMessage(text); }}
            />
          )}
          {leftoverInput && (
            <LeftoverTicketsPanel
              input={leftoverInput}
              unplanned={playerRows.filter((r) => members.some((m) => m.id === r.member.id)).reduce((s, r) => s + Math.max(0, r.budget.afterTentative), 0)}
              playerFilter={playerFilter}
              catalog={catalog}
              memberName={memberName}
              leaderName={(s) => challenge.leaders.find((l) => l.slotNumber === s)?.leaderName ?? `Leader ${s}`}
              disabled={busy || Boolean(report)}
              onSelect={selectBattle}
              onAdd={(use) => {
                const cell = getCell(plan, use.leaderSlot, use.circuit);
                change(replaceCell(plan, { ...cell, overridden: true, attempts: [...cell.attempts, suggestedAttempt(use, use.team.name)] }));
                setMessage(`Added ${memberName(use.memberId)} with ${use.team.name} to ${challenge.leaders.find((l) => l.slotNumber === use.leaderSlot)?.leaderName} C${use.circuit}. Review, then Save plan.`);
              }}
            />
          )}
          <div className="battle-table-scroll">
            <table className="budget-table phone-cards">
              <thead>
                <tr>
                  <th>Player</th>
                  <th>Received</th>
                  <th>Spent</th>
                  <th>Available now</th>
                  <th>Planned by day {day}</th>
                  <th>After scheduled</th>
                  <th>Attacks on day {day}</th>
                  <th>Daily attack limit</th>
                  {anyUnscheduled && <th>Unscheduled</th>}
                  {anyTarget && <th>Ticket target</th>}
                  <th>{tentativeShown ? "Goal committed / 30" : "Event committed / 30"}</th>
                  {tentativeShown && <th>Tentative (C{goalCircuit(plan) + 1}+)</th>}
                  {tentativeShown && <th>Left after tentative</th>}
                  {anyWarning && <th>Warnings</th>}
                </tr>
              </thead>
              <tbody>
                {playerRows
                  .filter(
                    ({ member }) => !playerFilter || playerFilter === member.id,
                  )
                  .map(({ member, budget: b }) => (
                    <tr key={member.id}>
                      <th>{member.displayName}</th>
                      <td data-label="Received">{b.released}</td>
                      <td data-label="Spent">{b.spent}</td>
                      <td data-label="Available">{b.available}</td>
                      <td data-label={`Planned by day ${day}`}>{b.scheduled}</td>
                      <td data-label="After that"
                        className={b.afterScheduled < 0 ? "budget-danger" : ""}
                      >
                        {b.afterScheduled}
                      </td>
                      <td data-label="Attacks that day" className={b.attacksToday > (attackLimit(rules, member.id) ?? Infinity) ? "budget-danger" : ""}>
                        {b.attacksToday}
                      </td>
                      <td data-label="Daily limit">
                        {isAdmin ? (
                          <input
                            aria-label={`Daily attack limit for ${member.displayName}`}
                            type="number"
                            min="1"
                            max={MAX_ATTACKS_PER_DAY}
                            style={{ width: "5.5rem" }}
                            placeholder={rules.attacksPerDay === null ? "None" : String(rules.attacksPerDay)}
                            value={rules.playerAttacksPerDay[member.id] ?? ""}
                            disabled={busy}
                            onChange={(e) => {
                              const value = Number(e.target.value);
                              if (e.target.value !== "" && (!Number.isInteger(value) || value < 1 || value > MAX_ATTACKS_PER_DAY)) return;
                              const { [member.id]: _own, ...others } = rules.playerAttacksPerDay;
                              change({ ...plan, strategy: { ...(plan.strategy ?? emptyStrategy()), playerAttacksPerDay: e.target.value === "" ? others : { ...others, [member.id]: value } } });
                            }}
                          />
                        ) : attackLimit(rules, member.id) ?? "None"}
                      </td>
                      {anyUnscheduled && <td data-label="Unscheduled">{b.unscheduled}</td>}
                      {anyTarget && <td data-label="Target">
                        {(plan.strategy?.allocations ?? [])
                          .filter(
                            (a) => a.memberId === member.id && !a.conditional,
                          )
                          .reduce((sum, a) => sum + (a.ticketBudget ?? 0), 0) ||
                          "–"}
                      </td>}
                      <td data-label="Committed">{b.totalCommitted} / 30</td>
                      {tentativeShown && (
                        <td data-label="Tentative" className="tentative-cell" title={b.tentativeUnfit ? `${b.tentativeUnfit} tentative tickets don't fit` : undefined}>
                          {b.tentativeTotal}{b.tentativeUnfit ? ` (${b.tentativeUnfit} don't fit)` : ""}
                        </td>
                      )}
                      {tentativeShown && (
                        <td data-label="Left after" className={b.afterTentative < 0 ? "budget-danger" : ""}>{b.afterTentative}</td>
                      )}
                      {anyWarning && <td className="wide">
                        {b.breaches.length
                          ? `Over budget on days ${b.breaches.join(", ")}. `
                          : ""}
                        {b.eventRemaining < 0
                          ? `${-b.eventRemaining} tickets over event budget. `
                          : ""}
                        {b.unscheduled > 0
                          ? "Some planned work has no day; see Day by day in Battle Progress."
                          : ""}
                      </td>}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <h3>Upcoming work</h3>
          <DevNote>
            Attempts without a day count on the earliest day that fits circuit order and their
            player's availability{rules.attacksPerDay !== null ? `, up to ${rules.attacksPerDay} attacks a day unless they have their own limit` : ""} ({describeRelease(rules.release)}).
            What fits on no day is on the last one. The arrows set the day by hand, also over the daily limit; an attack can't go before those it waits for.
            Tickets below consider actual spending through the selected day.
          </DevNote>
          {(["goal", "tentative"] as const).map((scope) => {
            const open = pendingBattleAttempts(plan, reports, scope).filter(({ attempt }) => !playerFilter || attempt.memberId === playerFilter).sort((a, b) => a.cell.circuit - b.cell.circuit || a.cell.leaderSlot - b.cell.leaderSlot);
            if (!open.length) return null;
            const days = [...new Set(open.map(({ attempt }) => attemptDay(attempt, schedule)))].sort((a, b) => (a ?? 99) - (b ?? 99));
            const list = days.map((d) => (
              <section className="upcoming-day" key={d ?? "none"}>
                <h4>{d === null ? "No day" : `Day ${d}`}{d !== null && d === currentDay ? " · today" : ""}</h4>
                <ul>
                  {open.filter(({ attempt }) => attemptDay(attempt, schedule) === d).map(({ cell, attempt: a }) => {
                    const note = moveNote?.id === a.id ? moveNote.text : !a.memberId ? "Assign a player" : upcomingNote(a), battle = `${memberName(a.memberId)}, ${challenge.leaders.find((l) => l.slotNumber === cell.leaderSlot)?.leaderName} C${cell.circuit}`;
                    const arrow = (by: 1 | -1) => isAdmin && d !== null && (
                      <button className="ghost-button icon-button" type="button" data-move={`${a.id}:${by}`} disabled={busy || !canMove(d, by, scheduling.fromDay)} aria-label={`${battle}: a day ${by < 0 ? "earlier" : "later"}`} title={`A day ${by < 0 ? "earlier" : "later"}`} onClick={() => shiftAttack(a.id, by)}>{by < 0 ? "◀" : "▶"}</button>
                    );
                    return (
                      <li key={a.id}>
                        {arrow(-1)}
                        <button className="upcoming-row" type="button" onClick={() => selectBattle(cell.leaderSlot, cell.circuit)}>
                          <strong>{memberName(a.memberId)}</strong>
                          <span>
                            {challenge.leaders.find((l) => l.slotNumber === cell.leaderSlot)?.leaderName} C{cell.circuit} · {a.purpose} · {a.tickets} {a.tickets === 1 ? "ticket" : "tickets"}
                          </span>
                          {note && <small className="upcoming-note" role={moveNote?.id === a.id ? "status" : undefined}>{note}</small>}
                        </button>
                        {arrow(1)}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ));
            return scope === "goal" ? <div key={scope}>{list}</div> : (
              <details key={scope} className="upcoming-tentative">
                <summary>Tentative work after C{goalCircuit(plan)} ({open.length})</summary>{list}
              </details>
            );
          })}
        </section>
      ) : view === "battle-progress" ? (
        <section className="panel">
          <h3>Leader progress</h3>
          <div className="leader-progress-grid">
            {shownLeaders.map((l) => {
              const next = nextCircuit(plan, reports, l.slotNumber);
              const running = reports.filter(
                (r) =>
                  r.leaderSlot === l.slotNumber && r.status === "in_progress",
              );
              const nextAttempt = next
                ? getCell(plan, l.slotNumber, next).attempts.find(
                    (a) => !activeReport(reports, a.id),
                  )
                : undefined;
              const ready = nextAttempt?.memberId
                ? playerBudget(plan, reports, nextAttempt.memberId, day, schedule)
                    .available >= nextAttempt.tickets
                : false;
              return (
                <button
                  className={`leader-progress-card ${slot === l.slotNumber ? "selected" : ""}`}
                  type="button"
                  key={l.slotNumber}
                  onClick={() => {
                    selectBattle(l.slotNumber, next ?? plan.circuitCount);
                  }}
                >
                  <strong>{l.leaderName}</strong>
                  <span>
                    {next
                      ? `Next uncleared: circuit ${next}`
                      : "All planned circuits cleared"}
                  </span>
                  {running.length > 0 && <span>
                    In progress: {running.map((r) => `${memberName(r.memberId)} (C${r.circuit})`).join(", ")}
                  </span>}
                  {!running.length && next && (
                    <span>
                      {nextAttempt
                        ? `${memberName(nextAttempt.memberId)} · ${nextAttempt.tickets}t · ${!nextAttempt.memberId ? "assign player" : !ready ? "waiting for tickets" : dayLabel(nextAttempt, schedule)}`
                        : "Nothing planned"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <DayGates challenge={challenge} schedule={schedule} rules={rules} problems={scheduleProblems(plan, schedule)} availabilityError={availabilityError} currentDay={currentDay && currentDay > 0 ? currentDay : null}
            memberName={memberName} onSelect={(s, c) => selectBattle(s, c)} />
        </section>
      ) : (
        <section className="panel board-panel">
          {phoneBattle.phone && (
            <div className="phone-board-nav">
              <select aria-label="Leader filter" value={leaderFilter} onChange={(e) => setLeaderFilter(Number(e.target.value))}>
                <option value="0">All leaders</option>
                {challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName}</option>)}
              </select>
              {!leaderFilter && <span className="phone-stepper">
                <button type="button" aria-label="Previous circuit" disabled={rangeStart <= 1} onClick={() => setRangeStart(rangeStart - 1)}>‹</button>
                <select aria-label="Circuit" value={rangeStart} onChange={(e) => setRangeStart(Number(e.target.value))}>
                  {Array.from({ length: plan.circuitCount }, (_, i) => i + 1).map((c) => <option key={c} value={c}>C{c}{c === gymCircuit ? " · now" : isTentativeCircuit(plan, c) ? " · maybe" : ""}</option>)}
                </select>
                <button type="button" aria-label="Next circuit" disabled={rangeStart >= plan.circuitCount} onClick={() => setRangeStart(rangeStart + 1)}>›</button>
              </span>}
            </div>
          )}
          <div className="board-nav">
            <label className="field">
              <span>Leader filter</span>
              <select
                aria-label="Leader filter"
                value={leaderFilter}
                onChange={(e) => setLeaderFilter(Number(e.target.value))}
              >
                <option value="0">All leaders</option>
                {challenge.leaders.map((l) => (
                  <option key={l.slotNumber} value={l.slotNumber}>
                    {l.leaderName}
                  </option>
                ))}
              </select>
            </label>
            <div className="button-row">
              <button
                className="ghost-button"
                type="button"
                disabled={rangeStart <= 1}
                onClick={() => setRangeStart(Math.max(1, rangeStart - shownCircuits))}
              >
                ← Earlier circuits
              </button>
              <label className="field">
                <span>First circuit</span>
                <select
                  aria-label="First circuit"
                  value={rangeStart}
                  onChange={(e) => setRangeStart(Number(e.target.value))}
                >
                  {Array.from({ length: plan.circuitCount }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="ghost-button"
                type="button"
                disabled={rangeStart + shownCircuits > plan.circuitCount}
                onClick={() =>
                  setRangeStart(Math.min(plan.circuitCount, rangeStart + shownCircuits))
                }
              >
                Later circuits →
              </button>
            </div>
          </div>
          {clearChecks && (
            <ClearSummary
              checks={[...clearChecks.values()].filter((c) => !calculatedInstead(c))}
              leaderName={(s) => challenge.leaders.find((l) => l.slotNumber === s)?.leaderName ?? `Leader ${s}`}
              onSelect={(s, c) => {
                selectBattle(s, c);
                setRangeStart(c);
                setLeaderFilter(0);
              }}
            />
          )}
          {noLonger.length > 0 && (
            <div className="warning chain-notice" role="status">
              <p>A rotation was changed, and {noLonger.length === 1 ? "a battle that uses it no longer clears" : `${noLonger.length} battles that use it no longer clear`} by the calculation.</p>
              <div className="button-row">{noLonger.map((j) => <button key={j.key} className="ghost-button" type="button" onClick={() => { selectBattle(j.slot, j.circuit); setRangeStart(j.circuit); setLeaderFilter(0); }}>
                {challenge.leaders.find((l) => l.slotNumber === j.slot)?.leaderName} C{j.circuit}</button>)}</div>
            </div>
          )}
          {phoneBattle.phone ? (
            <ul className="phone-board">
              {(leaderFilter
                ? Array.from({ length: plan.circuitCount }, (_, i) => ({ l: shownLeaders[0]!, c: i + 1 }))
                : shownLeaders.map((l) => ({ l, c: rangeStart }))
              ).map(({ l, c }) => (
                <li key={`${l.slotNumber}:${c}`}>
                  <h3>{leaderFilter ? `Circuit ${c}` : l.leaderName}<small>{leaderFilter ? (isTentativeCircuit(plan, c) ? "Tentative" : "") : `${l.weaknessType} weak`}</small></h3>
                  {boardCell(l, c)}
                </li>
              ))}
            </ul>
          ) : <div className="battle-table-scroll">
            <table className="battle-board">
              <thead>
                <tr>
                  <th>Leader / weakness</th>
                  {circuits.map((c) => (
                    <th key={c} className={isTentativeCircuit(plan, c) ? "tentative-col" : undefined}>
                      Circuit {c}
                      {isTentativeCircuit(plan, c) && <span className="tentative-badge" title="After the goal circuit: planned with leftover tickets, counted separately">Tentative</span>}
                      <small>
                        {challenge.roundStats
                          .find((r) => r.roundNumber === c)
                          ?.middleHp.toLocaleString() ?? "—"}{" "}
                        center HP
                      </small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shownLeaders.map((l) => (
                  <tr key={l.slotNumber}>
                    <th>
                      {l.leaderName}
                      <small>{l.weaknessType} weak</small>
                    </th>
                    {circuits.map((c) => <td key={c}>{boardCell(l, c)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
        </section>
      )}

      {(view === "battle-plan" || (view !== "outlook" && view !== "tools" && view !== "teams" && (pickedOn === view || report))) && (<>
      {phoneBattle.shown && (
        <div className="phone-battle-bar">
          <button type="button" onClick={phoneBattle.close}>‹ Back</button>
          <strong>{leader.leaderName} C{circuit}</strong>
          <span className="phone-stepper">
            <button type="button" aria-label="Previous leader" disabled={slot === challenge.leaders[0]?.slotNumber} onClick={() => stepLeader(-1)}>‹</button>
            <button type="button" aria-label="Next leader" disabled={slot === challenge.leaders.at(-1)?.slotNumber} onClick={() => stepLeader(1)}>›</button>
          </span>
        </div>
      )}
      <section className="panel rotation-panel" ref={detail} aria-label="Selected battle">
        {backTo !== null && <button className="ghost-button back-to-list" type="button" onClick={() => { scrollPage(backTo); setBackTo(null); }}>↑ Back to where you were</button>}
        <div className="panel-header">
          <div>
            <h2>
              {leader.leaderName} · Circuit {circuit}
            </h2>
            <p className="helper">{battleRule(challenge, circuit, slot)}</p>
          </div>
          <div className="button-row">
            <label className="field">
              <span>Leader</span>
              <select
                aria-label="Selected leader"
                value={slot}
                onChange={(e) => {
                  selectBattle(Number(e.target.value), circuit);
                }}
              >
                {challenge.leaders.map((l) => (
                  <option key={l.slotNumber} value={l.slotNumber}>
                    {l.leaderName}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Circuit</span>
              <select
                aria-label="Selected circuit"
                value={circuit}
                onChange={(e) => {
                  selectBattle(slot, Number(e.target.value));
                }}
              >
                {Array.from({ length: plan.circuitCount }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {i + 1}{isTentativeCircuit(plan, i + 1) ? " (tentative)" : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {selectedDamage.entries.length > 0 && !selectedDamage.cleared && (
          <p className="projection-line">
            {formatDamage(selectedDamage.remainingTotal)} HP left · {formatDamage(selectedDamage.attackPerTicket)} per attack ticket so far ·{" "}
            {selectedDamage.projectedTickets === null
              ? "not enough recorded damage on every enemy to estimate tickets"
              : `≈ ${selectedDamage.projectedTickets} more tickets to clear`}
          </p>
        )}
        {latestHp && !selectedDamage.cleared && (
          <p className="hp-summary">
            Last reported HP: center{" "}
            {latestHp.hp.center?.toLocaleString() ?? "unknown"} · left{" "}
            {latestHp.hp.left?.toLocaleString() ?? "unknown"} · right{" "}
            {latestHp.hp.right?.toLocaleString() ?? "unknown"}
          </p>
        )}
        {leader.importantPairs.length > 0 && (
          <details>
            <summary>Important pairs</summary>
            <div className="badge-row">
              {leader.importantPairs.map((pair) => (
                <span className="badge" key={pair.pairId}>
                  {pair.label} ·{" "}
                  {
                    members.filter((m) =>
                      m.pairs.some((p) => p.pairId === pair.pairId),
                    ).length
                  }{" "}
                  owners
                </span>
              ))}
            </div>
          </details>
        )}
        {(isAdmin || selected.notes) && <label className="field">
          <span>Notes</span>
          <input
            aria-label="Battle notes"
            disabled={!isAdmin || busy}
            value={selected.notes}
            onChange={(e) =>
              change(
                replaceCell(plan, {
                  ...selected,
                  notes: e.target.value,
                  overridden: true,
                }),
              )
            }
          />
        </label>}
        {/* Without recorded damage there is only the calculation. */}
        {clearChecks?.get(`${slot}:${circuit}`) && !(clearChecks.get(`${slot}:${circuit}`)!.status === "unknown" && calculates && chainOf(chainView.answer)) && <ClearCheckPanel check={clearChecks.get(`${slot}:${circuit}`)!} memberName={memberName} />}
        <AttemptEditor
          schedule={schedule}
          teamOptions={battleTeams}
          attempts={selected.attempts}
          members={members}
          catalog={catalog}
          reports={reports}
          readOnly={!isAdmin || busy}
          chain={chain.sources ? chainView.editing : undefined}
          onChange={(attempts) =>
            change(
              replaceCell(plan, { ...selected, attempts, overridden: true }),
            )
          }
          onReport={(attempt) => {
            if (dirty) {
              setError("Save the plan before recording a result.");
              return;
            }
            openReport(attempt);
          }}
        />
        {chain.sources && (
          <ChainResult view={chainView} sources={chain.sources} slot={slot} circuit={circuit} quiet={!calculates}>
            <button className="ghost-button" type="button" onClick={() => {
              // What was already played starts the copy, as what it left.
              const real = chainOf(chainView.answer)?.played.real, left = real && endsOf(real), done = new Set(reality.reported.map((r) => r.attemptId));
              setChainPick({ name: `${leader.leaderName} C${circuit}`, slot, circuit, attempts: left ? [{ ...newAttempt(), tickets: 1, notes: "Already played", play: { ends: left } }, ...selected.attempts.filter((a) => !done.has(a.id))] : selected.attempts });
              onView("tools");
            }}>{selected.attempts.length ? "Try changes without the plan" : "Try attacks without the plan"}</button>
            {hereSummary.cleared && !isGuest && <button className="ghost-button" type="button" onClick={() => {
              setChainPick({ name: `${leader.leaderName} C${circuit}, as cleared`, slot, circuit, attempts: playedRotation(hereSummary, selected.attempts, chain.sources!.options) });
              onView("tools");
            }}>Save as rotation</button>}
          </ChainResult>
        )}
        {chain.sources && exported && builds && (
          <AttemptMoves view={chainView} chain={chain} challenge={challenge} exported={exported} templates={teamLibrary.all} typeCatalog={teamLibrary.typeCatalog} simulations={rotations ?? []} circuitCount={plan.circuitCount}
            members={members} catalog={catalog} access={ownGear ?? builds} isAdmin={isAdmin} readOnly={isGuest} guestId={guestId} onSaved={loadRotations}
            setup={{ cells: [], earlier: [], calculated: [], onEstimatesChanged: async () => {}, onBuildsChanged: loadRotations, onRosterChanged }} />
        )}
        {isAdmin && (
          <div className="button-row">
            <button
              className="ghost-button"
              type="button"
              disabled={busy || selected.attempts.length >= 30}
              onClick={() =>
                change(
                  replaceCell(plan, {
                    ...selected,
                    overridden: true,
                    attempts: [...selected.attempts, newAttempt("setup")],
                  }),
                )
              }
            >
              + Setup attempt
            </button>
            <button
              className="ghost-button"
              type="button"
              disabled={busy || selected.attempts.length >= 30}
              onClick={() =>
                change(
                  replaceCell(plan, {
                    ...selected,
                    overridden: true,
                    attempts: [...selected.attempts, newAttempt()],
                  }),
                )
              }
            >
              + Attack attempt
            </button>
            <button
              className="ghost-button"
              type="button"
              disabled={busy || !selected.attempts.length}
              onClick={() => {
                setClipboard(structuredClone(selected));
                setMessage(
                  "Rotation copied. Choose another battle and paste, or apply it to a circuit range.",
                );
              }}
            >
              Copy rotation
            </button>
            <button
              className="ghost-button"
              type="button"
              disabled={busy || !clipboard || unsavedReports.length > 0}
              onClick={() =>
                change(
                  replaceCell(plan, {
                    ...selected,
                    notes: clipboard!.notes,
                    attempts: cloneAttempts(clipboard!.attempts),
                    overridden: true,
                  }),
                )
              }
            >
              Paste rotation (replace)
            </button>
            <button
              className="ghost-button"
              type="button"
              disabled={busy || dirty}
              onClick={() => openReport()}
            >
              Record unplanned attempt
            </button>
          </div>
        )}
        {suggestionInput && (
          <AttackSuggestionsPanel
            key={`suggest:${slot}:${circuit}`}
            input={suggestionInput}
            slot={slot}
            circuit={circuit}
            catalog={catalog}
            memberName={memberName}
            disabled={busy || Boolean(report) || selected.attempts.length >= 30}
            onAdd={(pick, team) => {
              change(replaceCell(plan, { ...selected, overridden: true, attempts: [...selected.attempts, suggestedAttempt(pick, team.name)] }));
              setMessage(`Added ${memberName(pick.memberId)} with ${team.name} to C${circuit}. Review, then Save plan.`);
            }}
          />
        )}
        <OpeningLineupEditor challenge={challenge} plan={plan} members={members} templates={teamLibrary.teams} readOnly={!isAdmin || busy}
          onChange={(next, summary) => { change(next); setMessage(summary); }} />
        {isAdmin && (
          <FillForwardPanel
            key={`${selected.leaderSlot}:${selected.circuit}`}
            challenge={challenge}
            plan={plan}
            reports={reports}
            cell={selected}
            busy={busy}
            memberName={memberName}
            onApply={(next, summary) => {
              change(next);
              setMessage(summary);
            }}
          />
        )}
        {isAdmin && (
          <div className="inline-check">
            <button
              className="ghost-button"
              type="button"
              disabled={
                busy ||
                unsavedReports.length > 0 ||
                (!selected.attempts.length && !selected.notes)
              }
              onClick={() =>
                change({
                  ...plan,
                  cells: plan.cells.filter(
                    (cell) =>
                      cell.leaderSlot !== slot || cell.circuit !== circuit,
                  ),
                })
              }
            >
              Clear unreported cell
            </button>{" "}
            <label>
              <input
                type="checkbox"
                checked={selected.overridden}
                disabled={busy}
                onChange={(e) =>
                  change(
                    replaceCell(plan, {
                      ...selected,
                      overridden: e.target.checked,
                    }),
                  )
                }
              />{" "}
              Protect this cell from default/bulk changes
            </label>
          </div>
        )}
        {report && (
          <div ref={reportBox} className="report-box">{overtaken && <p className="remote-notice" role="alert">Somebody else just recorded this attempt. Close this and open it again to see theirs.</p>}<ReportEditor
            report={report}
            members={members}
            catalog={catalog}
            maxHp={startingHp(challenge, report.circuit)}
            teams={teamsForLeader(teamLibrary.teams, challenge, report.leaderSlot)}
            setupDefault={setupBeforeFromReports(report)}
            cheerPairs={cheerPairIds(teamLibrary.teams, teamLibrary.typeCatalog)}
            simulations={reportSimulations}
            busy={busy}
            onChange={setReport}
            onClose={() => setReport(null)}
            onSave={() =>
              void run(async () => {
                await recordBattleReport(challenge.id, report).catch(async (e) => { await sync(); throw e; });
                setReport(null);
                await load();
              }, "Battle report saved.")
            }
          /></div>
        )}
        {unsavedReports.length > 0 && <h3>Recorded attempts</h3>}
        {unsavedReports.map((r) => (
            <div className="report-row" key={r.id}>
              <span>
                <strong>{memberName(r.memberId)}</strong> · {r.purpose} · day{" "}
                {r.day} · {r.tickets} {r.tickets === 1 ? "ticket" : "tickets"} · {r.status.replaceAll("_", " ")}
                {r.cleared ? " · CLEARED" : ""}
                {reportMark(r.id)}
                <small>{r.notes}</small>
              </span>
              {isAdmin && (
                <button
                  className="ghost-button"
                  type="button"
                  disabled={busy || dirty}
                  onClick={() => setReport(r)}
                >
                  Correct report
                </button>
              )}
            </div>
          ))}
        {!isGuest && <BattleDiscussion
          comments={comments.filter((c) => c.leaderSlot === slot && c.circuit === circuit)}
          authorName={authorName}
          onAuthorNameChange={(name) => {
            setAuthorName(name);
            storeDisplayName(name);
          }}
          profileId={viewer.profileId}
          isAdmin={isAdmin}
          onSend={guestId !== null ? null : async (body) => {
            await addBattleComment(challenge.id, slot, circuit, authorName, body);
            setComments(await fetchBattleComments(challenge.id));
          }}
          onDelete={async (id) => {
            await deleteBattleComment(id);
            setComments(await fetchBattleComments(challenge.id));
          }}
        />}
        {reports.some(
          (r) =>
            r.leaderSlot === slot &&
            r.circuit === circuit &&
            r.status === "void",
        ) && (
          <details>
            <summary>Voided reports</summary>
            {reports
              .filter(
                (r) =>
                  r.leaderSlot === slot &&
                  r.circuit === circuit &&
                  r.status === "void",
              )
              .map((r) => (
                <div className="report-row" key={r.id}>
                  <span>
                    {memberName(r.memberId)} · {r.notes}
                  </span>
                  {isAdmin && (
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={busy || dirty}
                      onClick={() => setReport(r)}
                    >
                      Correct report
                    </button>
                  )}
                </div>
              ))}
          </details>
        )}
      </section>

      {isAdmin && view === "battle-plan" && (
        <section className="panel bulk-panel"><details>
          <summary><strong>Leader defaults & bulk editing</strong></summary>
          <p className="helper">
            Applies to {leader.leaderName}. Battles with reports are always skipped.
          </p>
          <div className="battle-controls">
            <label className="field">
              <span>Rotation name</span>
              <input
                aria-label="Rotation name"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder={`${leader.leaderName} rotation`}
              />
            </label>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={ruleSpecific}
                onChange={(e) => setRuleSpecific(e.target.checked)}
              />{" "}
              Only use for this battle rule
            </label>
            <button
              className="ghost-button"
              type="button"
              disabled={
                busy || !selected.attempts.length || plan.presets.length >= 128
              }
              onClick={() => {
                const id = crypto.randomUUID();
                change({
                  ...plan,
                  presets: [
                    ...plan.presets,
                    {
                      id,
                      name: presetName || `${leader.leaderName} rotation`,
                      leaderSlot: slot,
                      rule: ruleSpecific
                        ? battleRuleKey(challenge, circuit, slot)
                        : "",
                      attempts: cloneAttempts(selected.attempts),
                    },
                  ],
                });
                setPresetId(id);
                setBulkMode("preset");
              }}
            >
              Save selected rotation as preset
            </button>
            <button
              className="ghost-button"
              type="button"
              disabled={busy}
              onClick={() =>
                change(
                  seedSpecialists(
                    plan,
                    challenge.leaders,
                    challenge.manualAssignments,
                  ),
                )
              }
            >
              Create presets from specialists
            </button>
          </div>
          <div className="battle-controls">
            <label className="field">
              <span>Bulk action</span>
              <select
                aria-label="Bulk action"
                value={bulkMode}
                onChange={(e) => {
                  setBulkMode(e.target.value);
                  setBulkPreview(null);
                }}
              >
                <option value="setup">Set setup player</option>
                <option value="preset">Apply saved rotation</option>
                <option value="clipboard">Paste copied rotation</option>
              </select>
            </label>
            {bulkMode === "setup" ? (
              <label className="field">
                <span>Setup player</span>
                <select
                  aria-label="Default setup player"
                  value={setupPlayer}
                  onChange={(e) => {
                    setSetupPlayer(e.target.value);
                    setBulkPreview(null);
                  }}
                >
                  <option value="">No setup / remove setup attempts</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
              </label>
            ) : bulkMode === "preset" ? (
              <label className="field">
                <span>Saved rotation</span>
                <select
                  aria-label="Saved rotation"
                  value={presetId}
                  onChange={(e) => {
                    setPresetId(e.target.value);
                    setBulkPreview(null);
                  }}
                >
                  <option value="">Select preset</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.rule ? ` · ${p.rule}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="helper">
                {clipboard
                  ? `Copied C${clipboard.circuit}, ${clipboard.attempts.length} attempts`
                  : "Copy a rotation first."}
              </p>
            )}
            <label className="field">
              <span>From circuit</span>
              <input
                aria-label="Bulk from circuit"
                type="number"
                min="1"
                max={plan.circuitCount}
                value={from}
                onChange={(e) => {
                  setFrom(Number(e.target.value));
                  setBulkPreview(null);
                }}
              />
            </label>
            <label className="field">
              <span>Through circuit</span>
              <input
                aria-label="Bulk through circuit"
                type="number"
                min="1"
                max={plan.circuitCount}
                value={to}
                onChange={(e) => {
                  setTo(Number(e.target.value));
                  setBulkPreview(null);
                }}
              />
            </label>
            <label className="field">
              <span>Rule filter</span>
              <select
                aria-label="Bulk rule filter"
                value={bulkRule}
                onChange={(e) => {
                  setBulkRule(e.target.value);
                  setBulkPreview(null);
                }}
              >
                <option value="">All rules</option>
                {availableRules.map((rule) => (
                  <option key={rule} value={rule}>
                    {rule}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(e) => {
                setOverwrite(e.target.checked);
                setBulkPreview(null);
              }}
            />{" "}
            Include manually overridden cells
          </label>
          <div className="button-row">
            <button
              className="ghost-button"
              type="button"
              disabled={
                busy ||
                !Number.isInteger(from) ||
                !Number.isInteger(to) ||
                from < 1 ||
                to > plan.circuitCount ||
                from > to ||
                (bulkMode === "preset" &&
                  !presets.some((p) => p.id === presetId)) ||
                (bulkMode === "clipboard" && !clipboard)
              }
              onClick={() => {
                const preset = presets.find((p) => p.id === presetId);
                setBulkPreview(
                  applyBulk(plan, reports, challenge, slot, {
                    from,
                    to,
                    overwrite,
                    setupMemberId:
                      bulkMode === "setup" ? setupPlayer : undefined,
                    preset: bulkMode === "preset" ? preset : undefined,
                    source: bulkMode === "clipboard" ? clipboard! : undefined,
                    rule:
                      bulkMode === "preset" && preset?.rule
                        ? preset.rule
                        : bulkRule,
                  }),
                );
              }}
            >
              Preview bulk changes
            </button>
            {bulkMode === "preset" && (
              <button
                className="ghost-button"
                type="button"
                disabled={busy || !presetId}
                onClick={() =>
                  change({
                    ...plan,
                    presets: plan.presets.filter((p) => p.id !== presetId),
                  })
                }
              >
                Delete selected preset
              </button>
            )}
          </div>
          {bulkPreview && (
            <div className="bulk-preview">
              <p role="status">
                {bulkPreview.changed.length} circuits to change. Skipped:{" "}
                {bulkPreview.protectedCircuits.length} with reports,{" "}
                {bulkPreview.overriddenCircuits.length} manual overrides.
              </p>
              {bulkPreview.changed.map((c) => (
                <p key={c}>
                  <strong>Circuit {c}</strong>:{" "}
                  {getCell(plan, slot, c).attempts.length} attempts →{" "}
                  {getCell(bulkPreview.plan, slot, c)
                    .attempts.map(
                      (a) =>
                        `${memberName(a.memberId)} ${a.purpose} ${a.tickets}t`,
                    )
                    .join(" → ") || "No attempts"}
                </p>
              ))}
              <button
                className="primary-button"
                type="button"
                disabled={!bulkPreview.changed.length || busy}
                onClick={() => change(bulkPreview.plan)}
              >
                Apply bulk changes to draft
              </button>
            </div>
          )}
        </details></section>
      )}
      </>)}
      {/* The toolbar with Save plan and its messages is out of sight on a phone. */}
      {phoneBattle.phone && (dirty || busy || message || error) && (
        <div className={`phone-save${error ? " error" : ""}`} role="status">
          {conflictList}
          <span>{error || message || (busy ? "Saving…" : "Unsaved draft")}</span>
          {!dirty && (message || error) && <button className="ghost-button" type="button" onClick={() => { setMessage(""); setError(""); }}>OK</button>}
          {isAdmin && dirty && <button className="ghost-button" type="button" disabled={busy || !history.length} onClick={undo}>Undo</button>}
          {isAdmin && dirty && <button className="primary-button" type="button" disabled={busy || Boolean(report)} onClick={savePlan}>Save plan</button>}
        </div>
      )}
      {!phoneBattle.phone && (dirty || message || error) && (
        <div className="plan-bar">
          <div className="plan-bar-text">
            {conflictList}
            {error ? <p role="alert" className="warning">{error}{dirty ? " Your draft has been kept." : ""}</p>
              : <p role="status">{message || "Unsaved changes to the plan"}</p>}
          </div>
          {dirty && isAdmin && <>
            <button className="ghost-button" type="button" disabled={busy || !history.length} onClick={() => { undo(); setMessage(""); }}>Undo</button>
            <button className="primary-button" type="button" disabled={busy || Boolean(report)} title={report ? "Save or close the open report first" : undefined}
              onClick={savePlan}>{busy ? "Saving…" : "Save plan"}</button>
          </>}
          {(error || (message && !dirty)) && <button className="ghost-button icon-button" type="button" aria-label="Dismiss" onClick={() => { setError(""); setMessage(""); }}>×</button>}
        </div>
      )}
    </div>
  );
}
/** "1 setup + 2 attack tickets"; reported attempts count the tickets actually used. */
function CellTickets({ attempts, reports }: { attempts: BattleAttempt[]; reports: BattleReport[] }) {
  const of = (purpose: BattleAttempt["purpose"]) => attempts.filter((a) => a.purpose === purpose).reduce((s, a) => s + (activeReport(reports, a.id)?.tickets ?? a.tickets), 0);
  const setup = of("setup"), attack = of("attack");
  if (!setup && !attack) return null;
  return <small>{[setup && `${setup} setup`, attack && `${attack} attack`].filter(Boolean).join(" + ")} {setup + attack === 1 ? "ticket" : "tickets"}</small>;
}
function toLocalInput(iso: string) {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
