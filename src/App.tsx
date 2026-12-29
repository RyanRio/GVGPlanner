import { validateChallengeForm } from "./lib/challenge-form";
import { PhoneNav, type PhoneNavPage } from "./PhoneNav";
import { SettingsButton } from "./SettingsDialog";
import BattlePlanner, { type BattleView } from "./BattlePlanner";
import { mayOpen, PAGE_NAMES, pageFromUrl, pageShown, pageUrl, type AppView } from "./lib/page-link";
import { TypePairCatalog } from "./TypePairCatalog";
import { updateSettings, useSettings } from "./lib/settings";
import { clearGuestSnapshot, isGuestPath, loadGuestSnapshot } from "./lib/guest";
import { fetchTypePairCatalog, saveTypePairCatalog, deleteTypePairCatalog } from "./lib/type-pair-data";
import { CheerTeams } from "./CheerTeams";
import { GauntletPlanner } from "./GauntletPlanner";
import { NO_ROSTER_EDITS, RosterEditor, type RosterEdits } from "./RosterEditor";
import { entryRebuffs, entrySupports } from "./lib/type-pair-catalog";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { FormEvent, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchCurrentProfile, getSession, onAuthStateChange, signIn, signInWithDiscord, signOut } from "./lib/auth";
import {
  deleteRosterMember,
  fetchCatalog,
  fetchChallengeList,
  fetchCurrentChallenge,
  fetchImportedMembers,
  saveGymChallenge,
  setGuestsSeePlan,
  setCurrentChallenge
} from "./lib/gvg-data";
import { buildGreedyLeaderAssignments, buildLeaderRecommendations } from "./lib/recommendations";
import type {
  AuthProfile,
  GymChallenge,
  GymChallengeLeader,
  GymChallengeModifiers,
  ImportedMember,
  ManualLeaderAssignments,
  PairCatalog
} from "./types";

const RecordsPage = lazy(() => import("./RecordsPage"));

const battleViews: readonly BattleView[] = ["battle-plan", "teams", "tools", "player-tickets", "battle-progress", "outlook", "damage-log"];
const adminViews: readonly AppView[] = ["roster", "gauntlet", "challenge-admin", "type-catalog"];
const isBattleView = (view: AppView): view is BattleView => (battleViews as readonly AppView[]).includes(view);
/** Short enough for the bar at the bottom of a phone. */
const phoneNames: Partial<Record<AppView, string>> = { "battle-plan": "Plan", tools: "Damage", "player-tickets": "Tickets", "battle-progress": "Progress", "damage-log": "Log", "challenge-admin": "Admin", "type-catalog": "Catalog" };

interface ChallengeDraft {
  id: string;
  name: string;
  notes: string;
  leaders: GymChallengeLeader[];
  modifiers: GymChallengeModifiers;
  roundStats: GymChallenge["roundStats"];
  setupPairs: GymChallenge["setupPairs"];
}


const weaknessTypes = [
  "Bug",
  "Dark",
  "Dragon",
  "Electric",
  "Fairy",
  "Fighting",
  "Fire",
  "Flying",
  "Ghost",
  "Grass",
  "Ground",
  "Ice",
  "Normal",
  "Poison",
  "Psychic",
  "Rock",
  "Steel",
  "Water"
];

function createEmptyChallengeDraft(): ChallengeDraft {
  return {
    id: "",
    name: "",
    notes: "",
    leaders: Array.from({ length: 8 }, (_, index) => ({
      slotNumber: index + 1,
      leaderName: "",
      bossType: "",
      weaknessType: "",
      battle1Effect: "",
      battle2Effect: "",
      battle3Effect: "",
      importantPairs: [],
      rebuffPairs: []
    })),
    modifiers: {
      modifier1: "",
      modifier2: "",
      modifier3: ""
    },
    roundStats: [],
    setupPairs: {
      physicalBreakPairs: [],
      specialBreakPairs: [],
      debuffChipPairs: [],
      offTypePairs: []
    }
  };
}

function challengeToDraft(challenge: GymChallenge): ChallengeDraft {
  return {
    id: challenge.id,
    name: challenge.name,
    notes: challenge.notes,
    leaders: challenge.leaders.map((leader) => ({
      ...leader,
      importantPairs: [...leader.importantPairs],
      rebuffPairs: [...leader.rebuffPairs]
    })),
    modifiers: { ...challenge.modifiers },
    roundStats: challenge.roundStats.map((round) => ({ ...round })),
    setupPairs: {
      physicalBreakPairs: [...challenge.setupPairs.physicalBreakPairs],
      specialBreakPairs: [...challenge.setupPairs.specialBreakPairs],
      debuffChipPairs: [...challenge.setupPairs.debuffChipPairs],
      offTypePairs: [...challenge.setupPairs.offTypePairs]
    }
  };
}

function findMemberDisplayName(members: ImportedMember[], memberId: string) {
  return members.find((member) => member.id === memberId)?.displayName ?? "";
}

function buildWorkbookManualAssignments(members: ImportedMember[], manualAssignments: ManualLeaderAssignments) {
  return Object.fromEntries(
    Object.entries(manualAssignments).map(([slotNumber, assignment]) => [
      Number(slotNumber),
      {
        primary: findMemberDisplayName(members, assignment.primaryMemberId),
        secondary: findMemberDisplayName(members, assignment.secondaryMemberId)
      }
    ])
  );
}

function App() {
  const [typeEntries, setTypeEntries] = useState<TypePairEntry[]>([]);
  const [profile, setProfile] = useState<AuthProfile | null>(null);
  /** The signed-in account is an admin's, also while it views as a guest. */
  const [isAdminLogin, setIsAdminLogin] = useState(false);
  const { viewAsGuest } = useSettings();
  /** Why the guest view didn't load, shown once the admin view is back. */
  const guestViewError = useRef("");
  const [catalog, setCatalog] = useState<PairCatalog | null>(null);
  const [members, setMembers] = useState<ImportedMember[]>([]);
  /** The gym's own: linked guests have a roster too, but aren't planned with. */
  const players = useMemo(() => members.filter((m) => m.guestName === undefined), [members]);
  const [rosterEdits, setRosterEdits] = useState<RosterEdits>(NO_ROSTER_EDITS);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [status, setStatus] = useState("Checking session...");
  const [error, setError] = useState("");
  const [isBooting, setIsBooting] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [currentChallenge, setCurrentChallengeState] = useState<GymChallenge | null>(null);
  const [challengeList, setChallengeList] = useState<GymChallenge[]>([]);
  const [requestedView, setRequestedView] = useState<AppView>(() => pageFromUrl());
  /** The database gives a guest nothing of a private plan, so its pages aren't offered either. */
  const planPrivate = Boolean(profile && (profile.appRole === "guest" || profile.guestId !== null) && currentChallenge && !currentChallenge.guestsSeePlan);
  const activeView: AppView = profile ? pageShown(requestedView, profile.appRole, planPrivate) : requestedView;
  /** Opens a page at its top, as a step the browser's Back button undoes. */
  const setActiveView = useCallback((view: AppView) => {
    if (pageFromUrl() !== view) { window.history.pushState(null, "", pageUrl(view)); window.scrollTo(0, 0); }
    setRequestedView(view);
  }, []);
  const pickedPlan = useRef("");
  useEffect(() => {
    const back = () => {
      // Choosing another Gym Battle isn't a step of its own, so an earlier address can still name the one before.
      const url = new URL(window.location.href);
      if (pickedPlan.current && url.searchParams.get("plan") !== pickedPlan.current) {
        url.searchParams.set("plan", pickedPlan.current);
        window.history.replaceState(window.history.state, "", url);
      }
      setRequestedView(pageFromUrl());
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useEffect(() => { document.title = profile ? `${PAGE_NAMES[activeView]} · GVGPlanner` : "GVGPlanner"; }, [activeView, profile]);
  // Local development always offers email sign-in; elsewhere it is behind "Guest sign-in" or /guest.
  const [showEmailLogin, setShowEmailLogin] = useState(() => import.meta.env.DEV || isGuestPath(window.location.pathname));
  const [planningChallengeId, setPlanningChallengeId] = useState(() => new URLSearchParams(window.location.search).get("plan") ?? "");
  pickedPlan.current = planningChallengeId;
  const [planningDirty, setPlanningDirty] = useState(false);
  useEffect(() => { if (!planningDirty) setError((message) => message.startsWith("Save the current plan") ? "" : message); }, [planningDirty]);
  const [challengeDraft, setChallengeDraft] = useState<ChallengeDraft>(createEmptyChallengeDraft());
  const [selectedChallengeId, setSelectedChallengeId] = useState("");
  const [isSavingChallenge, setIsSavingChallenge] = useState(false);
  const [hasAttemptedChallengeSave, setHasAttemptedChallengeSave] = useState(false);
  const challengeIssues = hasAttemptedChallengeSave ? validateChallengeForm(challengeDraft) : [];
  const challengeFieldInvalid = (field: string) => challengeIssues.some((issue) => issue.field === field);
  const [isSettingCurrentChallenge, setIsSettingCurrentChallenge] = useState(false);
  const [selectedRound, setSelectedRound] = useState(4);
  const [setupDutyMemberIds, setSetupDutyMemberIds] = useState<string[]>([]);
  const [manualAssignments, setManualAssignments] = useState<ManualLeaderAssignments>({});

  useEffect(() => {
    let disposed = false;

    async function bootstrap() {
      try {
        const session = await getSession();
        if (disposed) return;

        if (!session) {
          setStatus("Sign in to access the gym roster planner.");
          setIsBooting(false);
          return;
        }

        await loadAppData({ showBootScreen: true });
      } catch (loadError) {
        if (disposed) return;
        setError(loadError instanceof Error ? loadError.message : "Failed to initialize the app.");
        setIsBooting(false);
      }
    }

    const unsubscribe = onAuthStateChange((_event, session) => {
      if (disposed) return;

      if (!session) {
        clearGuestSnapshot();
        setTypeEntries([]);
        setProfile(null);
        setCatalog(null);
        setMembers([]);
        setRosterEdits(NO_ROSTER_EDITS);
        setCurrentChallengeState(null);
        setChallengeList([]);
        setChallengeDraft(createEmptyChallengeDraft());
        setSelectedChallengeId("");
        setRequestedView(pageFromUrl());
        setSelectedRound(4);
        setManualAssignments({});
        setSetupDutyMemberIds([]);
        setStatus("Sign in to access the gym roster planner.");
        setError("");
        setIsBooting(false);
        return;
      }
    });

    void bootstrap();

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, []);

  async function loadAppData(options?: { preferredChallengeId?: string; showBootScreen?: boolean }) {
    if (options?.showBootScreen) {
      setIsBooting(true);
    }
    setError("");

    try {
      const ownProfile = await fetchCurrentProfile();
      if (!ownProfile) {
        await signOut();
        setError("Ask a gym officer to link your Discord account to your roster entry, then sign in again.");
        return;
      }

      setIsAdminLogin(ownProfile.appRole === "admin");
      const asGuest = ownProfile.appRole === "admin" && viewAsGuest;
      const currentProfile: typeof ownProfile = asGuest ? { ...ownProfile, appRole: "guest" } : ownProfile;

      // Guests can't query the gym tables; load their anonymised copy before anything reads it.
      if (currentProfile.appRole === "guest") {
        try { await loadGuestSnapshot(); } catch (guestError) {
          // An admin must not be locked out by a guest view that doesn't load; the effect below then loads the admin view.
          if (asGuest) {
            guestViewError.current = `The guest view didn't load: ${guestError instanceof Error ? guestError.message : String(guestError)}`;
            updateSettings({ viewAsGuest: false });
          }
          throw guestError;
        }
      }
      else clearGuestSnapshot();

      const catalogRequest = fetchCatalog();
      const [currentCatalog, currentMembers, nextCurrentChallenge, nextChallengeList, nextTypeEntries] = await Promise.all([
        catalogRequest,
        fetchImportedMembers(catalogRequest),
        fetchCurrentChallenge(),
        currentProfile.appRole !== "guest" ? fetchChallengeList() : Promise.resolve([]),
        fetchTypePairCatalog()
      ]);

      setTypeEntries(nextTypeEntries);
      setProfile(currentProfile);
      setCatalog(currentCatalog);
      setMembers(currentMembers);
      setCurrentChallengeState(nextCurrentChallenge);
      setChallengeList(nextChallengeList);
      setSetupDutyMemberIds(nextCurrentChallenge?.setupDutyMemberIds ?? []);
      setManualAssignments(nextCurrentChallenge?.manualAssignments ?? {});

      if (currentProfile.appRole === "admin") {
        const selectedChallenge =
          nextChallengeList.find(
            (challenge) => challenge.id === (options?.preferredChallengeId ?? selectedChallengeId)
          ) ??
          nextChallengeList[0] ??
          null;

        if (selectedChallenge) {
          setSelectedChallengeId(selectedChallenge.id);
          setChallengeDraft(challengeToDraft(selectedChallenge));
        } else {
          setSelectedChallengeId("");
          setChallengeDraft(createEmptyChallengeDraft());
        }
      } else {
        setSelectedChallengeId("");
        setChallengeDraft(createEmptyChallengeDraft());
        setRequestedView(pageFromUrl());
        setManualAssignments({});
      }

      setStatus("");
      if (guestViewError.current) setError(guestViewError.current);
      guestViewError.current = "";
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load app data.");
    } finally {
      setIsBooting(false);
    }
  }

  // Switching the view replaces everything that was loaded.
  const loadedAsGuest = useRef(viewAsGuest);
  useEffect(() => {
    if (loadedAsGuest.current === viewAsGuest) return;
    loadedAsGuest.current = viewAsGuest;
    if (isAdminLogin) void loadAppData({ showBootScreen: true });
  }, [viewAsGuest, isAdminLogin]);

  async function reloadMembers() {
    if (!catalog) return;
    setMembers(await fetchImportedMembers(catalog));
  }

  /** Guests read a copy of the gym data, so refreshing means downloading a new one. */
  async function refreshGuestData() {
    if (!catalog) return;
    await loadGuestSnapshot();
    const [nextMembers, nextChallenge, nextTypeEntries] = await Promise.all([
      fetchImportedMembers(catalog),
      fetchCurrentChallenge(),
      fetchTypePairCatalog()
    ]);
    setMembers(nextMembers);
    setCurrentChallengeState(nextChallenge);
    setTypeEntries(nextTypeEntries);
  }

  async function refreshTypeCatalogState() {
    const [entries, current, list] = await Promise.all([fetchTypePairCatalog(),fetchCurrentChallenge(),fetchChallengeList()]);
    // Challenge pair lists are derived from the catalog in the database; just reload them.
    setTypeEntries(entries); setCurrentChallengeState(current); setChallengeList(list);
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoggingIn(true);
    setError("");

    try {
      await signIn(loginEmail.trim(), loginPassword);
      if (isGuestPath(window.location.pathname)) window.history.replaceState(null, "", `/${window.location.search}`);
      await loadAppData({ showBootScreen: true });
      setLoginPassword("");
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Login failed.");
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function handleDiscordLogin() {
    setIsLoggingIn(true);
    setError("");
    try {
      await signInWithDiscord();
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Discord sign-in failed.");
      setIsLoggingIn(false);
    }
  }

  async function handleLogout() {
    try {
      await signOut();
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : "Sign out failed.");
    }
  }

  async function handleDeleteMember(memberId: string, name: string) {
    if (!window.confirm(`Remove ${name} and their roster? This can't be undone.`)) return;
    try {
      await deleteRosterMember(memberId);
      await loadAppData();
      setStatus("Removed roster member.");
      setError("");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Failed to remove roster member.");
    }
  }

  function handleSelectChallenge(challengeId: string) {
    setHasAttemptedChallengeSave(false);
    setSelectedChallengeId(challengeId);

    const selectedChallenge = challengeList.find((challenge) => challenge.id === challengeId);
    setChallengeDraft(selectedChallenge ? challengeToDraft(selectedChallenge) : createEmptyChallengeDraft());
    setError("");
  }

  function handleChallengeFieldChange(field: "name" | "notes", value: string) {
    setChallengeDraft((current) => ({
      ...current,
      [field]: value
    }));
  }

  function handleLeaderChange(
    slotNumber: number,
    field: "leaderName" | "bossType" | "weaknessType" | "battle1Effect" | "battle2Effect" | "battle3Effect",
    value: string
  ) {
    setChallengeDraft((current) => ({
      ...current,
      leaders: current.leaders.map((leader) =>
        leader.slotNumber === slotNumber
          ? {
              ...leader,
              [field]: value
            }
          : leader
      )
    }));
  }

  function handleModifierChange(field: keyof GymChallengeModifiers, value: string) {
    setChallengeDraft((current) => ({
      ...current,
      modifiers: {
        ...current.modifiers,
        [field]: value
      }
    }));
  }

  function handleCreateNewChallenge() {
    setHasAttemptedChallengeSave(false);
    setSelectedChallengeId("");
    setChallengeDraft(createEmptyChallengeDraft());
    setError("");
  }

  async function handleSaveChallenge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setHasAttemptedChallengeSave(true);
    const issues = validateChallengeForm(challengeDraft);
    if (issues.length) {
      setError("");
      document.getElementById(issues[0].field)?.focus();
      return;
    }
    setIsSavingChallenge(true);
    setError("");

    try {
      const challengeId = await saveGymChallenge({
        id: challengeDraft.id,
        name: challengeDraft.name.trim(),
        notes: challengeDraft.notes.trim(),
        leaders: challengeDraft.leaders.map((leader) => ({
          ...leader,
          leaderName: leader.leaderName.trim(),
          bossType: leader.bossType.trim(),
          weaknessType: leader.weaknessType.trim(),
          battle1Effect: leader.battle1Effect.trim(),
          battle2Effect: leader.battle2Effect.trim(),
          battle3Effect: leader.battle3Effect.trim()
        })),
        modifiers: {
          modifier1: challengeDraft.modifiers.modifier1.trim(),
          modifier2: challengeDraft.modifiers.modifier2.trim(),
          modifier3: challengeDraft.modifiers.modifier3.trim()
        },
        roundStats: challengeDraft.roundStats,
        setupPairs: challengeDraft.setupPairs
      });

      await loadAppData({ preferredChallengeId: challengeId });
      setSelectedChallengeId(challengeId);
      setStatus(challengeDraft.id ? "Challenge updated." : "Challenge created.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save challenge.");
    } finally {
      setIsSavingChallenge(false);
    }
  }

  async function handleSetCurrentChallenge(challengeId: string) {
    setIsSettingCurrentChallenge(true);
    setError("");

    try {
      await setCurrentChallenge(challengeId);
      await loadAppData({ preferredChallengeId: challengeId });
      setStatus("Current challenge updated.");
    } catch (setCurrentError) {
      setError(setCurrentError instanceof Error ? setCurrentError.message : "Failed to set current challenge.");
    } finally {
      setIsSettingCurrentChallenge(false);
    }
  }

  async function handleGuestsSeePlan({ id, name, guestsSeePlan }: GymChallenge) {
    if (!guestsSeePlan && !window.confirm(`Show the plan, reports, discussion and rotations of ${name} to all guests?`)) return;
    setIsSettingCurrentChallenge(true);
    setError("");
    try {
      await setGuestsSeePlan(id, !guestsSeePlan);
      const set = (c: GymChallenge) => (c.id === id ? { ...c, guestsSeePlan: !guestsSeePlan } : c);
      setChallengeList((list) => list.map(set));
      setCurrentChallengeState((c) => c && set(c));
      setStatus(guestsSeePlan ? `${name} is private to the gym.` : `Guests now see the plan of ${name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Changing who sees the plan failed.");
    } finally {
      setIsSettingCurrentChallenge(false);
    }
  }

  const leaderRecommendations = useMemo(
    () => buildLeaderRecommendations(currentChallenge, players),
    [currentChallenge, players]
  );
  const assignmentPlan = useMemo(
    () =>
      buildGreedyLeaderAssignments(currentChallenge, leaderRecommendations, players, {
        setupDutyMemberIds: currentChallenge?.setupDutyMemberIds ?? setupDutyMemberIds,
        manualAssignments
      }),
    [currentChallenge, leaderRecommendations, players, setupDutyMemberIds, manualAssignments]
  );

  async function handleExportWorkbook() {
    if (!currentChallenge) return;

    // The spreadsheet code is as large as the rest of the site, so it is only fetched for an export.
    const loaded = await import("./lib/export-workbook").catch(() => null);
    if (!loaded) { setError("The export couldn't be loaded. Reload the page and try again."); return; }
    const { exportGymChallengeWorkbook } = loaded;
    exportGymChallengeWorkbook({
      challenge: currentChallenge,
      members: players,
      selectedRound,
      recommendations: leaderRecommendations,
      assignmentPlan,
      manualAssignments: buildWorkbookManualAssignments(players, manualAssignments)
    });
  }

  if (isBooting) {
    return (
      <div className="shell shell-centered">
        <section className="panel login-panel">
          <h1>GVGPlanner</h1>
          <p className="lede">{status}</p>
        </section>
      </div>
    );
  }

  if (!profile || !catalog) {
    return (
      <div className="shell shell-centered">
        <section className="panel login-panel">
          <p className="eyebrow">Pokemon Masters EX | Gym Battle Planner</p>
          <h1>Sign In</h1>
          <p className="lede">
            Sign in with the Discord account your gym officer linked to your roster entry.
          </p>
          <button className="primary-button" type="button" disabled={isLoggingIn} onClick={() => void handleDiscordLogin()}>
            Sign in with Discord
          </button>

          {!showEmailLogin && (
            <button className="ghost-button" type="button" onClick={() => setShowEmailLogin(true)}>
              Guest sign-in
            </button>
          )}

          {showEmailLogin && (
            <>
              <form className="login-form" onSubmit={handleLogin}>
                <label className="field">
                  <span>Email</span>
                  <input
                    type="email"
                    value={loginEmail}
                    onChange={(event) => setLoginEmail(event.target.value)}
                    placeholder="Email"
                    autoComplete="username"
                  />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input
                    type="password"
                    value={loginPassword}
                    onChange={(event) => setLoginPassword(event.target.value)}
                    placeholder="Password"
                    autoComplete="current-password"
                  />
                </label>
                <button className="primary-button" type="submit" disabled={isLoggingIn}>
                  {isLoggingIn ? "Signing in..." : "Sign in"}
                </button>
              </form>
              {import.meta.env.DEV && <div className="dev-creds">
                <p className="helper">Local dev credentials</p>
                <code>member@gvgplanner.local / GauntletMember123!</code>
                <code>admin@gvgplanner.local / GauntletAdmin123!</code>
                <code>guest@gvgplanner.local / GauntletGuest123!</code>
              </div>}
            </>
          )}

          {error ? <p className="warning">{error}</p> : null}
        </section>
      </div>
    );
  }

  const isAdmin = profile.appRole === "admin";
  const isGuest = profile.appRole === "guest";
  /** Signed in with Discord and linked as a guest: sees what members see, and only changes what is theirs. */
  const linkedGuest = profile.guestId !== null;
  /** Admins plan any Gym Battle. Members and linked guests see the current one, and pick any on Builds & Damage, which shows no plan. */
  const canPickChallenge = isAdmin || (!isGuest && activeView === "tools");
  const planningChallenge = (canPickChallenge ? challengeList.find((entry) => entry.id === planningChallengeId) : null) ?? currentChallenge;

  const tab = (view: AppView) => (
    <button key={view} type="button" className={`tab-button ${activeView === view ? "active" : ""}`} aria-current={activeView === view ? "page" : undefined} onClick={() => setActiveView(view)}>{PAGE_NAMES[view]}</button>
  );
  const phonePages: PhoneNavPage[] = [...battleViews, "records" as const, ...adminViews].filter((view) => mayOpen(view, profile.appRole, planPrivate)).map((view) => ({ view, label: PAGE_NAMES[view], short: phoneNames[view] }));

  return (
    <div className="shell">
      <main className="layout">
        <section className="panel compact-panel site-header">
          <div className="panel-header compact-header">
            <h1>GVGPlanner</h1>
            {canPickChallenge && <label className="field planning-challenge-picker header-challenge"><span>{isAdmin ? "Planning challenge" : "Gym Battle"}</span><select aria-label={isAdmin ? "Planning challenge" : "Gym Battle"} value={planningChallenge?.id ?? ""} onChange={(event) => {
              if (planningDirty) { setError("Save the current plan or close its report before choosing another challenge."); return; }
              setPlanningChallengeId(event.target.value); setError(""); const url = new URL(window.location.href); url.searchParams.set("plan",event.target.value); window.history.replaceState(null,"",url);
            }}><option value="" disabled>Select a challenge</option>{challengeList.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.isCurrent ? " (current event)" : ""}</option>)}</select></label>}
            <div className="header-actions">
              {(error || status) && <span className={`status-pill ${error ? "error" : "ready"}`} role="status">{error || status}</span>}
              <SettingsButton canViewAsGuest={isAdminLogin} guestViewBlocked={planningDirty || rosterEdits.draft.size > 0} />
              <button className="ghost-button sign-out" onClick={handleLogout} type="button">Sign out</button>
            </div>
          </div>

          {isGuest && isAdminLogin && (
            <p className="guest-view-bar" role="status">You're viewing the site as a guest.
              <button type="button" className="ghost-button" disabled={planningDirty} onClick={() => updateSettings({ viewAsGuest: false })}>Back to admin view</button></p>
          )}
          <nav className="tab-row planning-navigation" aria-label="Pages">
            {battleViews.filter((view) => mayOpen(view, profile.appRole, planPrivate)).map(tab)}
            {!isGuest && tab("records")}
            {!isAdmin && <>{tab("roster")}{tab("gauntlet")}</>}
          </nav>
          {isAdmin && <nav className="tab-row secondary-navigation" aria-label="Rosters and administration">{adminViews.map(tab)}</nav>}

          {activeView === "challenge-admin" && isAdmin && (
            <div className="button-row">
              <button className="ghost-button" onClick={handleCreateNewChallenge} type="button">New challenge</button>
              <button className="ghost-button" onClick={handleExportWorkbook} type="button" disabled={!currentChallenge}>Export .xlsx</button>
            </div>
          )}
        </section>

        {isBattleView(activeView) ? (
          planningChallenge ? null : <section className="panel"><h2>No current Gym Battle</h2>{isAdmin && <p>Set one in Challenge Admin to start planning.</p>}</section>
        ) : activeView === "roster" ? (
          <>
            {catalog && <RosterEditor members={members} catalog={catalog} isAdmin={isAdmin} isGuest={isGuest} edits={rosterEdits} onEdits={setRosterEdits} onRosterChanged={reloadMembers} />}
            {isAdmin && <section className="panel">
              <div className="panel-header">
                <h2>Members</h2>
              </div>

              <div className="member-list">
                {members.length ? (
                  members
                    .slice()
                    .sort((a, b) => a.displayName.localeCompare(b.displayName))
                    .map((member) => (
                      <article className="member-card" key={member.id}>
                        <div>
                          <h3>{member.displayName}</h3>
                          <p>{member.pairs.length} pairs</p>
                        </div>
                        <button className="ghost-button" onClick={() => handleDeleteMember(member.id, member.displayName)} type="button">
                          Remove
                        </button>
                      </article>
                    ))
                ) : (
                  <div className="empty-state">No members yet.</div>
                )}
              </div>
            </section>}
            {catalog && players.length > 0 && <CheerTeams members={players} catalog={catalog} typeCatalog={typeEntries} isAdmin={isAdmin} challenge={currentChallenge} />}
          </>
        ) : activeView === "gauntlet" ? (
          catalog ? <GauntletPlanner members={linkedGuest ? members : players} catalog={catalog} isAdmin={isAdmin} onRosterChanged={reloadMembers} /> : null
        ) : activeView === "records" ? (
          catalog && !isGuest ? <Suspense fallback={<section className="panel"><p className="empty-state">Loading records…</p></section>}>
            <RecordsPage catalog={catalog} startWith={planningChallenge?.id ?? null} profileId={profile.id} isAdmin={isAdmin} readOnly={linkedGuest} />
          </Suspense> : null
        ) : activeView === "type-catalog" && isAdmin ? (
          <TypePairCatalog catalog={catalog} entries={typeEntries} challenges={challengeList}
            onSave={async (entries) => { await saveTypePairCatalog(entries); await refreshTypeCatalogState(); }}
            onDelete={async (entry) => { await deleteTypePairCatalog(entry); await refreshTypeCatalogState(); }} />
        ) : (
          <div className="admin-grid">
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h2>Challenge library</h2>
                </div>
              </div>

              <div className="challenge-list">
                {challengeList.length ? (
                  challengeList.map((challenge) => (
                    <article className="challenge-list-item" key={challenge.id}>
                      <div>
                        <h3>{challenge.name}</h3>
                        {challenge.isCurrent && <p>Current challenge</p>}
                        <p>{challenge.guestsSeePlan ? "Guests see its plan and rotations" : "Plan private to the gym"}</p>
                      </div>
                      <div className="button-row">
                        <button className="ghost-button" onClick={() => handleSelectChallenge(challenge.id)} type="button">
                          Edit
                        </button>
                        <button
                          className="ghost-button"
                          onClick={() => handleSetCurrentChallenge(challenge.id)}
                          disabled={challenge.isCurrent || isSettingCurrentChallenge}
                          type="button"
                        >
                          {challenge.isCurrent ? "Current" : "Set current"}
                        </button>
                        <button className="ghost-button" onClick={() => handleGuestsSeePlan(challenge)} disabled={isSettingCurrentChallenge} type="button">
                          {challenge.guestsSeePlan ? "Hide from guests" : "Show to guests"}
                        </button>
                      </div>
                    </article>
                  ))
                ) : (
                  <div className="empty-state">No challenges saved yet.</div>
                )}
              </div>
            </section>

            <section className="panel">
              <div className="panel-header">
                <div>
                  <h2>{challengeDraft.id ? "Edit challenge" : "New challenge"}</h2>
                </div>
              </div>

              <form className="challenge-form" onSubmit={handleSaveChallenge} noValidate>
                {challengeIssues.length > 0 && <div className="warning challenge-validation" role="alert" id="challenge-validation"><strong>Complete the required challenge fields:</strong><ul>{challengeIssues.map((issue) => <li key={issue.field}><a href={`#${issue.field}`}>{issue.message}</a></li>)}</ul></div>}
                <datalist id="sync-pair-options">
                  {Array.from(catalog.byId.values()).map((pair) => (
                    <option key={pair.pairId} value={pair.label} />
                  ))}
                </datalist>

                <label className="field">
                  <span>Challenge name</span>
                  <input
                    type="text"
                    id="challenge-name" required aria-invalid={challengeFieldInvalid("challenge-name")} aria-describedby={challengeFieldInvalid("challenge-name") ? "challenge-validation" : undefined}
                    value={challengeDraft.name}
                    onChange={(event) => handleChallengeFieldChange("name", event.target.value)}
                    placeholder="Example: Week 1 Gym Rotation"
                  />
                </label>

                <label className="field">
                  <span>Notes</span>
                  <textarea
                    value={challengeDraft.notes}
                    onChange={(event) => handleChallengeFieldChange("notes", event.target.value)}
                    placeholder="Optional notes about the current rotation or strategy."
                    rows={3}
                  />
                </label>

                <p className="helper">Pairs come from the <button className="inline-link" type="button" onClick={() => setActiveView("type-catalog")}>Pair Catalog</button>.</p>
                <div className="leaders-grid" id="challenge-leaders">
                  {challengeDraft.leaders.map((leader) => (
                    <article className="leader-editor" key={leader.slotNumber}>
                      <p className="leader-slot">Leader {leader.slotNumber}</p>
                      <label className="field">
                        <span>Name</span>
                        <input
                          type="text"
                          id={`leader-name-${leader.slotNumber}`} required aria-invalid={challengeFieldInvalid(`leader-name-${leader.slotNumber}`)}
                          value={leader.leaderName}
                          onChange={(event) => handleLeaderChange(leader.slotNumber, "leaderName", event.target.value)}
                          placeholder={`Leader ${leader.slotNumber}`}
                        />
                      </label>

                      <label className="field">
                        <span>Weakness type</span>
                        <select
                          id={`leader-weakness-${leader.slotNumber}`} required aria-invalid={challengeFieldInvalid(`leader-weakness-${leader.slotNumber}`)}
                          value={leader.weaknessType}
                          onChange={(event) =>
                            handleLeaderChange(leader.slotNumber, "weaknessType", event.target.value)
                          }
                        >
                          <option value="">Select type</option>
                          {weaknessTypes.map((type) => (
                            <option key={type} value={type}>
                              {type}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field">
                        <span>Boss type</span>
                        <select
                          value={leader.bossType}
                          onChange={(event) => handleLeaderChange(leader.slotNumber, "bossType", event.target.value)}
                        >
                          <option value="">Select type</option>
                          {weaknessTypes.map((type) => (
                            <option key={`${leader.slotNumber}-boss-${type}`} value={type}>
                              {type}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field">
                        <span>Battle 1 effect</span>
                        <input
                          type="text"
                          value={leader.battle1Effect}
                          onChange={(event) => handleLeaderChange(leader.slotNumber, "battle1Effect", event.target.value)}
                          placeholder="Acuity"
                        />
                      </label>

                      <label className="field">
                        <span>Battle 2 effect</span>
                        <input
                          type="text"
                          value={leader.battle2Effect}
                          onChange={(event) => handleLeaderChange(leader.slotNumber, "battle2Effect", event.target.value)}
                          placeholder="Bedazzle 1"
                        />
                      </label>

                      <label className="field">
                        <span>Battle 3 effect</span>
                        <input
                          type="text"
                          value={leader.battle3Effect}
                          onChange={(event) => handleLeaderChange(leader.slotNumber, "battle3Effect", event.target.value)}
                          placeholder="Discombobulate 9"
                        />
                      </label>

                      <LeaderCatalogSummary type={leader.weaknessType} entries={typeEntries} />
                    </article>
                  ))}
                </div>

                <div className="modifier-grid">
                  <label className="field">
                    <span>Modifier 1</span>
                    <input
                      type="text"
                      id="challenge-modifier1" required aria-invalid={challengeFieldInvalid("challenge-modifier1")}
                      value={challengeDraft.modifiers.modifier1}
                      onChange={(event) => handleModifierChange("modifier1", event.target.value)}
                      placeholder="Only super effective"
                    />
                  </label>
                  <label className="field">
                    <span>Modifier 2</span>
                    <input
                      type="text"
                      id="challenge-modifier2" required aria-invalid={challengeFieldInvalid("challenge-modifier2")}
                      value={challengeDraft.modifiers.modifier2}
                      onChange={(event) => handleModifierChange("modifier2", event.target.value)}
                      placeholder="Apply status"
                    />
                  </label>
                  <label className="field">
                    <span>Modifier 3</span>
                    <input
                      type="text"
                      id="challenge-modifier3" required aria-invalid={challengeFieldInvalid("challenge-modifier3")}
                      value={challengeDraft.modifiers.modifier3}
                      onChange={(event) => handleModifierChange("modifier3", event.target.value)}
                      placeholder="Only special"
                    />
                  </label>
                </div>

                <button className="primary-button" disabled={isSavingChallenge} type="submit">
                  {isSavingChallenge ? "Saving..." : challengeDraft.id ? "Save challenge" : "Create challenge"}
                </button>
              </form>
            </section>
          </div>
        )}
        {planningChallenge && <BattlePlanner key={planningChallenge.id} viewer={{ profileId: profile.id, displayName: profile.displayName }} challenge={planningChallenge} challenges={challengeList} onDirtyChange={setPlanningDirty} members={players} everyone={members} catalog={catalog} isAdmin={isAdmin} isGuest={isGuest} guestId={profile.guestId} onGuestRefresh={refreshGuestData} onRosterChanged={reloadMembers}
          view={isBattleView(activeView) ? activeView : "battle-plan"}
          visible={isBattleView(activeView)} onView={(view) => {
            // Opened from a team: stays with the Gym Battle that team was looked at in.
            if (!isAdmin && view === "tools") setPlanningChallengeId("");
            setActiveView(view);
          }} />}
      </main>
      <PhoneNav pages={phonePages} active={activeView} onView={(view) => setActiveView(view as AppView)} onSignOut={handleLogout} />
    </div>
  );
}

function LeaderCatalogSummary({ type, entries }: { type: string; entries: TypePairEntry[] }) {
  if (!type) return null;
  const own = entries.filter((e) => e.usefulType === type);
  const n = (test: (c: string) => boolean) => own.filter((e) => test(e.damageCategory)).length;
  const attackers = n((c) => c === "physical" || c === "special" || c === "both");
  return (
    <p className="helper leader-catalog-summary">
      {own.length
        ? `${type} catalog: ${attackers} attacker${attackers === 1 ? "" : "s"}, ${own.filter(entrySupports).length} support, ${own.filter(entryRebuffs).length} rebuff`
        : `No ${type} pairs in the Pair Catalog yet.`}
    </p>
  );
}

export default App;
