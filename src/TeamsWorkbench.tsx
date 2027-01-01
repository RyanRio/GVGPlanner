import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BattlePlan, BattleReport } from "./lib/battle-plan";
import { battleRuleKey } from "./lib/battle-plan";
import { formatDamage, summarizeChallenge, type RunScore } from "./lib/damage-log";
import { fetchRunScores } from "./lib/battle-plan-data";
import { fetchEarlierDamage } from "./lib/damage-history-data";
import {
  buildLabel,
  damageProfile,
  damageValueText,
  damageValueTitle,
  fieldTeam,
  fitReason,
  forAllTypes,
  gymTeams,
  isOffType,
  linearEstimates,
  teamDamage,
  teamFitsBattle,
  teamsForLeader,
  typesLabel,
  type EarlierDamage,
  type TeamTemplate,
} from "./lib/team-planning";
import { deleteTeamTemplate, fetchTeamTemplates, saveTeamTemplate, setTeamDefaultGear } from "./lib/team-templates-data";
import type { BuildRequest, OpenBuild } from "./lib/battle-builds";
import { makeDefaultBuilds, pairsNeedingBuild } from "./lib/default-builds";
import { showRotationInUrl, pushToolInUrl, showToolInUrl, toolFromUrl, TOOLS, type Tool } from "./lib/tool-link";
import { fetchBuildAccess, saveMemberBuild, type BuildAccess } from "./lib/member-builds-data";
import { supabaseGearStore } from "./lib/gear-sets-data";
import type { OwnFolder } from "../shared/rotation-folders.mjs";
import { fetchRotationFolders } from "./lib/rotation-folders-data";
import { fieldIn } from "./lib/attack-chain";
import { byMode, counterparts, DAMAGE_CHALLENGE, DAMAGE_CHALLENGE_EXPORT, DAMAGE_CHALLENGE_ID, DC_CIRCUIT, dcSlot } from "./lib/damage-challenge";
import { keepDraft, readDraft, type StoredDraft } from "./lib/rotation-drafts";
import { fetchAllSimulations, fetchCalculatedEstimates, type CalculatedEstimate, type SavedSimulation } from "./lib/simulations-data";
import { guestSnapshot } from "./lib/guest";
import { GuestBadge } from "./GuestBadge";
import { fetchTypePairCatalog } from "./lib/type-pair-data";
import { extraRoleLabels, extraRolesOf, isGeneralistSection, type TypePairEntry } from "./lib/type-pair-catalog";
import { damageLabels } from "./lib/important-pairs";
import { PlayerTeams } from "./PlayerTeams";
import { newTeam, TeamEditor } from "./TeamEditor";
import { shortLabel } from "./lib/pair-label";
import { MoreMenu } from "./MoreMenu";
import { TeamPreview } from "./TeamPreview";
import { lineOf, rotationsForLeader, usesTeam } from "./lib/rotation-list";
import { damageOf, maxKey, maxJobs, rankedRun, useMaxRuns } from "./lib/max-runs";
import { buildChallengeExport } from "../shared/challenge-export.mjs";
import type { PlanChain } from "./ChainWindow";
import type { ChainPick } from "./lib/attack-chains-data";
import type { ClearChecker } from "./lib/clear-check";
import type { OpenRotation, OtherModeSetup } from "./RotationWindow";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

// The engine-backed views load on first open (BattlePlanner engine + data stay out of the main bundle).
const DamageCheck = lazy(() => import("./DamageCheck"));
const TeamPlayerGrid = lazy(() => import("./TeamPlayerGrid"));
const BuildManager = lazy(() => import("./BuildManager"));
const PairBuildDialog = lazy(() => import("./PairBuildDialog"));
const Rotations = lazy(() => import("./Rotations"));
const DamageChallenge = lazy(() => import("./DamageChallenge"));
const GearManager = lazy(() => import("./GearManager"));

type Step = "pairs" | "teams" | "fielding" | "player";
type StepGroup = { label: string; numbered?: boolean; steps: [Step | Tool, string][] };
/** Only the first group is a sequence, so only it is numbered; the others are to open at any time. */
const teamSteps: StepGroup[] = [
  { label: "Plan teams", numbered: true, steps: [["pairs", "Relevant pairs"], ["teams", "Teams"], ["fielding", "Who can field"]] },
  { label: "Look up a player", steps: [["player", "Player's teams"]] },
];
/** The "Builds & Damage" page: not tied to one leader's team library. */
const toolSteps: StepGroup[] = [
  { label: "Test a team", steps: [["damage", "Damage check"], ["grid", "Team by player"]] },
  { label: "Rotations", steps: [["rotations", "Rotations"], ["dc", "Damage Challenge"]] },
  { label: "Builds and gear", steps: [["builds", "Builds"], ["gear", "Gear"]] },
];
const toolTitles: Record<Tool, string> = { damage: "Damage check", grid: "Team by player", rotations: "Rotations", dc: "Damage Challenge", builds: "Pair builds", gear: "Gear" };
const NO_BUILDS: BuildAccess = { builds: [], memberIds: new Map(), mySlug: null, gearSets: [], teamGear: [], gearError: "" };

/** The tool looked at last, which stays open when another Gym Battle is picked. */
let lastTool: Tool = "damage";

export function TeamsWorkbench({
  page, onPage, challenge, challenges, plan, reports, members, everyone, guestId, catalog, isAdmin, slot, circuit, onSelectBattle, onRosterChanged, profileId, chainPick, onChainPicked, onPlanChain, onReport, checker,
}: {
  profileId: string;
  /** Attempts of the battle plan to open as a rotation with several attacks. */
  chainPick: ChainPick | null;
  onChainPicked: () => void;
  /** null: the plan isn't theirs to change. */
  onPlanChain: PlanChain | null;
  /** Opens a battle report to correct it; null: not theirs to change. */
  onReport: ((report: BattleReport) => void) | null;
  /** What teams without a rotation are expected to do; null until it is loaded. */
  checker: ClearChecker | null;
  /** The team library, or the build and damage tools that work across it. One component, so a team or build opened on one page is there on the other. */
  page: "teams" | "tools";
  onPage: (page: "teams" | "tools") => void;
  /** The selected battle, shared with the rest of the planner. */
  slot: number;
  circuit: number;
  onSelectBattle: (slot: number, circuit: number) => void;
  onRosterChanged: () => Promise<void>;
  challenge: GymChallenge;
  /** Every Gym Battle; empty for the shared guest login. */
  challenges: GymChallenge[];
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  /** With linked guests: who can be looked up in the tools. */
  everyone: ImportedMember[];
  guestId: string | null;
  catalog: PairCatalog;
  isAdmin: boolean;
}) {
  const [teamStep, setTeamStep] = useState<Step>("teams");
  const [tool, setTool] = useState<Tool>(() => (chainPick ? "rotations" : toolFromUrl() ?? lastTool));
  const step = page === "teams" ? teamStep : tool;
  const setStep = (next: Step | Tool) => {
    const isTool = (TOOLS as readonly string[]).includes(next);
    // The address names the rotation open on this view; the next view would take it for a shared link.
    if (next !== step) showRotationInUrl(null);
    // Another tool on the same page is a step the Back button undoes; another page is App's to put in the history.
    if (isTool && page === "tools" && next !== step) pushToolInUrl(next as Tool);
    if (isTool) setTool(next as Tool); else setTeamStep(next as Step);
    if (isTool !== (page === "tools")) onPage(isTool ? "tools" : "teams");
  };
  useEffect(() => {
    const back = () => { const given = toolFromUrl(); if (given) setTool(given); };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useEffect(() => {
    lastTool = tool;
    showToolInUrl(page === "tools" ? tool : null);
    return () => showToolInUrl(null);
  }, [page, tool]);
  /** Default gym builds being made, or what came of it. */
  const [defaultBuilds, setDefaultBuilds] = useState<{ busy: boolean; text: string }>({ busy: false, text: "" });
  const [templates, setTemplates] = useState<TeamTemplate[]>([]);
  const [typeCatalog, setTypeCatalog] = useState<TypePairEntry[]>([]);
  const [loadError, setLoadError] = useState("");
  /** Off-type teams fit every leader, so the library leaves them out until asked. */
  const [showOffType, setShowOffType] = useState(false);
  /** The circuit of the damage on the team cards: the last one until another is picked, as that shows what a team can reach. */
  const [pickedCardCircuit, setCardCircuit] = useState<number | null>(null);
  const cardCircuit = Math.min(pickedCardCircuit ?? plan.circuitCount, plan.circuitCount);
  const [editing, setEditing] = useState<TeamTemplate | null>(null);
  const [buildAccess, setBuildAccess] = useState<BuildAccess>(NO_BUILDS);
  const [buildRequest, setBuildRequest] = useState<BuildRequest | null>(null);
  // The shared guest login can't save builds, so nothing offers them the build window.
  const isGuest = guestSnapshot() !== null;
  const canMakeTeams = isAdmin || guestId !== null;
  /** Linked guests change their own teams. */
  const canChange = (team: TeamTemplate) => isAdmin || (guestId !== null && team.guestId === guestId);
  const openBuild: OpenBuild | undefined = isGuest ? undefined : setBuildRequest;
  /** The player looked up in Player's teams; until one is picked, the signed-in member. */
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [damageTeamId, setDamageTeamId] = useState<string | null>(null);
  const [damageMemberId, setDamageMemberId] = useState<string | null>(null);
  const [calculated, setCalculated] = useState<CalculatedEstimate[]>([]);
  const [everySimulation, setSimulations] = useState<SavedSimulation[] | null>(null);
  /** Of every Gym Battle: the Rotations tab lists them all. Those for the Damage Challenge are never among them. */
  const { gym: allSimulations, dc: dcSimulations } = useMemo(() => (everySimulation ? byMode(everySimulation) : { gym: null, dc: null }), [everySimulation]);
  const simulations = useMemo(() => allSimulations?.filter((s) => s.challengeId === null || s.challengeId === challenge.id) ?? null, [allSimulations, challenge.id]);
  /** null until read, and where the database has none. */
  const [rotationFolders, setRotationFolders] = useState<OwnFolder[] | null>(null);
  /** The rotation to open in the Rotations tab, or the team to start a new one with. */
  const [rotationPick, setRotationPick] = useState<OpenRotation | null>(null);
  /** The same for the Damage Challenge tab. */
  const [dcPick, setDcPick] = useState<OpenRotation | null>(null);
  /** The id of a saved one to open, of any Gym Battle. */
  const [rotationSaved, setRotationSaved] = useState<string | null>(null);
  const [scores, setScores] = useState<Map<string, RunScore>>(new Map());
  const [earlier, setEarlier] = useState<EarlierDamage[]>([]);
  const leader = challenge.leaders.find((l) => l.slotNumber === slot) ?? challenge.leaders[0];
  const pairRows = useMemo(() => {
    const rank = (c: string) => ({ physical: 0, special: 0, both: 0, sub_dps: 1, rebuff: 2, unclassified: 3 })[c] ?? 4;
    const own = typeCatalog.filter((e) => e.usefulType === leader?.weaknessType).sort((a, b) => rank(a.damageCategory) - rank(b.damageCategory));
    return [...own, ...typeCatalog.filter((e) => isGeneralistSection(e.usefulType))];
  }, [typeCatalog, leader?.weaknessType]);

  async function reload() {
    try {
      const [t, c] = await Promise.all([fetchTeamTemplates(), fetchTypePairCatalog()]);
      setTemplates(t);
      setTypeCatalog(c);
      setLoadError("");
      await reloadBuilds();
      await reloadCalculated();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load teams.");
    }
  }
  async function reloadCalculated() {
    try {
      setCalculated(await fetchCalculatedEstimates(challenge.id));
    } catch (e) {
      setLoadError(`Calculated estimates: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  async function reloadBuilds() {
    try {
      setBuildAccess(await fetchBuildAccess());
    } catch (e) {
      // Builds are optional for every view; report and carry on without them.
      setLoadError(`Saved builds: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  async function reloadSimulations() {
    try { setSimulations(await fetchAllSimulations(challenge.id)); } catch (e) {
      setSimulations((before) => before ?? []);
      setLoadError(`Saved rotations: ${e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e)}`);
    }
  }
  useEffect(() => { setSimulations(null); void reloadSimulations(); }, [challenge.id]);
  // On phones the views are one row that scrolls sideways: keep the open one in sight.
  const stepper = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = stepper.current, open = row?.querySelector<HTMLElement>(".step.active");
    if (row && open) row.scrollLeft = open.offsetLeft - row.offsetLeft - (row.clientWidth - open.clientWidth) / 2;
  }, [step, page]);
  async function reloadFolders() {
    try { setRotationFolders(await fetchRotationFolders()); } catch (e) {
      setLoadError(`Rotation folders: ${e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e)}`);
    }
  }
  useEffect(() => { if (step === "rotations") void reloadFolders(); }, [step]);
  async function save(team: TeamTemplate) {
    await saveTeamTemplate(team);
    await reload();
  }
  /** Gives the teams' pairs a gym build with a full grid where the gym has none; builds people saved are never touched. */
  async function addDefaultBuilds(teams: TeamTemplate[]) {
    if (!isAdmin || defaultBuilds.busy) return;
    setDefaultBuilds({ busy: true, text: "" });
    try {
      // Fresh from the database, so a build someone saved meanwhile counts.
      const access = await fetchBuildAccess();
      const pairIds = pairsNeedingBuild(teams, access.builds);
      const progress = (done: number) => setDefaultBuilds({ busy: true, text: `Making default builds: ${done} of ${pairIds.length}…` });
      if (pairIds.length) progress(0);
      const without = await makeDefaultBuilds(pairIds, typeCatalog, access.builds, (b) => saveMemberBuild(b, access.memberIds), progress);
      const names = without.map((id) => catalog.byId.get(id)?.label ?? id).join(", ");
      setDefaultBuilds({ busy: false, text: without.length ? `No default build for ${names}: there's no battle data for them yet.` : "" });
    } catch (e) {
      setDefaultBuilds({ busy: false, text: `Default builds: ${e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e)}` });
    }
    await reloadBuilds();
  }

  useEffect(() => {
    // Screenshot scores mark runs whose score and HP drop disagree as tentative; optional.
    fetchRunScores(challenge.id).then(setScores).catch(() => {});
  }, [challenge.id, reports]);
  useEffect(() => {
    // Earlier challenges: the fallback for teams with no qualifying run here yet; optional.
    fetchEarlierDamage(challenge).then(setEarlier).catch(() => setEarlier([]));
  }, [challenge.id, challenge.createdAt]);
  const cells = useMemo(() => summarizeChallenge(challenge, plan, reports, scores), [challenge, plan, reports, scores]);
  const leaderTeams = useMemo(
    () => {
      // Attack teams first (typed, then off-type), then setup and cheer teams.
      const rank = (t: TeamTemplate) => (t.purpose === "attack" ? Number(forAllTypes(t)) : t.purpose === "setup" ? 2 : 3);
      return teamsForLeader(templates, challenge, slot).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    },
    [templates, challenge, slot],
  );
  const offTypeCount = leaderTeams.filter(isOffType).length;
  const libraryTeams = useMemo(() => (showOffType ? leaderTeams : leaderTeams.filter((t) => !isOffType(t))), [leaderTeams, showOffType]);
  const offTypeToggle = offTypeCount > 0 && (
    <label className="inline-check off-type-toggle"><input type="checkbox" checked={showOffType} onChange={(e) => setShowOffType(e.target.checked)} />Show off-type teams ({offTypeCount})</label>
  );
  const leaderRules = useMemo(() => {
    const seen = new Map<string, number[]>();
    for (let c = 1; c <= plan.circuitCount; c++) {
      const rule = battleRuleKey(challenge, c, slot) || "No rules";
      seen.set(rule, [...(seen.get(rule) ?? []), c]);
    }
    return [...seen.entries()];
  }, [challenge, slot, plan.circuitCount]);

  const exported = useMemo(() => {
    try { return buildChallengeExport({ challenge, circuitCount: plan.circuitCount, exportedAt: "", source: "local" }); } catch { return null; }
  }, [challenge, plan.circuitCount]);
  // The leader's rotations on the team cards, with everyone at full investment on the cards' own circuit.
  const cardRotations = useMemo(() => (step === "teams" && simulations && buildAccess !== NO_BUILDS ? rotationsForLeader(challenge, slot, templates, simulations) : []), [step, challenge, slot, templates, simulations, buildAccess]);
  const cardDamage = useMaxRuns(useMemo(() => (exported ? maxJobs(cardRotations, { exported, challenge, circuit: cardCircuit, access: buildAccess, catalog, cheer: false }) : []), [cardRotations, exported, challenge, cardCircuit, buildAccess, catalog]));

  // Nothing is offered until the builds are known.
  const needBuild = useMemo(() => (buildAccess.memberIds.size ? pairsNeedingBuild(gymTeams(templates), buildAccess.builds).length : 0), [templates, buildAccess]);

  /** Guests see a private plan's folders as little as the plan. */
  const planMembers = useMemo(() => ((isGuest || guestId !== null) && !challenge.guestsSeePlan ? null : members.map((m) => ({ id: m.id, name: m.displayName }))), [isGuest, guestId, challenge.guestsSeePlan, members]);

  const windowSetup = { cells, earlier, calculated, onEstimatesChanged: reloadCalculated, onBuildsChanged: reloadBuilds, onRosterChanged };
  /* ---------- between the Gym Battle and the Damage Challenge ---------- */
  /** One new rotation is kept at a time, in each of them. */
  const startIn = (battle: string, draft: StoredDraft) => {
    if (readDraft(battle, null) && !window.confirm("You have a new rotation that isn't saved yet. Start another one and lose it?")) return false;
    if (keepDraft(battle, null, draft)) return true;
    window.alert("This browser doesn't keep unsaved rotations, so this can't be started here.");
    return false;
  };
  const inDamageChallenge = useMemo((): OtherModeSetup => ({
    target: (type) => { const s = dcSlot(type); return s === null ? null : { dc: true, exported: DAMAGE_CHALLENGE_EXPORT, slot: s, title: DAMAGE_CHALLENGE.name, circuits: [DC_CIRCUIT], circuit: DC_CIRCUIT }; },
    counterparts: (line) => counterparts(line, everySimulation ?? []).map((s) => ({ id: s.id, name: s.name || "Untitled", open: () => { setDcPick({ line: lineOf(s), slot: dcSlot(s.recipe?.shared?.leaderType ?? "") ?? 1 }); setStep("dc"); } })),
    onMake: (draft) => { if (!startIn(DAMAGE_CHALLENGE_ID, draft)) return false; setDcPick({ line: null, slot: draft.slot, teamId: draft.teamId, resume: true, note: "The same moves without a setup and without sync buffs at the start. Change what doesn't fit, then save." }); setStep("dc"); return true; },
  }), [everySimulation, step]);
  const inGymBattle = useMemo((): OtherModeSetup => ({
    target: (type) => {
      const l = challenge.leaders.find((x) => x.weaknessType === type), circuits = l && exported ? Array.from({ length: plan.circuitCount }, (_, i) => i + 1).filter((c) => fieldIn(exported, l.slotNumber, c)) : [];
      return l && exported && circuits.length ? { dc: false, exported, slot: l.slotNumber, title: l.leaderName, circuits, circuit: circuits.includes(circuit) ? circuit : circuits.at(-1)! } : null;
    },
    counterparts: (line) => counterparts(line, everySimulation ?? []).map((s) => ({ id: s.id, name: s.name || "Untitled", open: () => { setRotationSaved(s.id); setStep("rotations"); } })),
    onMake: (draft) => { if (!startIn(challenge.id, draft)) return false; onSelectBattle(draft.slot, draft.circuit); setRotationPick({ line: null, slot: draft.slot, teamId: draft.teamId, resume: true, note: "The same moves with the sync buffs of 2 tickets. Change what doesn't fit, then save." }); setStep("rotations"); return true; },
  }), [everySimulation, exported, challenge, plan.circuitCount, circuit, step]);
  const setupProps = {
    circuit, onCircuit: (next: number) => onSelectBattle(slot, next), circuitCount: plan.circuitCount, typeCatalog, onBuildsChanged: reloadBuilds, onRosterChanged,
  };

  return (
    <section className="panel teams-workbench">
      <div className="panel-header">
        <div>
          <h2>{page === "teams" ? "Team library" : toolTitles[tool]}</h2>
        </div>
        {/* A player's teams cover every leader at once; builds and gear belong to pairs and players. */}
        {step !== "player" && step !== "builds" && step !== "gear" && step !== "rotations" && step !== "dc" && <label className="field">
          <span>Leader</span>
          <select value={slot} onChange={(e) => onSelectBattle(Number(e.target.value), circuit)}>
            {challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}
          </select>
        </label>}
      </div>
      <nav ref={stepper} className="stepper" aria-label={page === "teams" ? "Team library views" : "Builds and damage views"}>
        {(page === "teams" ? teamSteps : toolSteps).map((group) => (
          <div key={group.label} className="step-group" role="group" aria-label={group.label}>
            {group.steps.map(([key, label], i) => (
              <Fragment key={key}>
                {group.numbered && i > 0 && <span className="step-arrow" aria-hidden="true">›</span>}
                <button type="button" className={`step ${step === key ? "active" : ""}`} aria-current={step === key ? "page" : undefined} onClick={() => setStep(key)}>
                  {group.numbered && <span className="step-n">{i + 1}</span>}{label}
                </button>
              </Fragment>
            ))}
          </div>
        ))}
      </nav>
      {loadError && <p className="warning">{loadError}</p>}
      {defaultBuilds.text && <p className={defaultBuilds.busy ? "helper" : "warning"} role="status">{defaultBuilds.text}</p>}
      {isAdmin && needBuild > 0 && !defaultBuilds.busy && (step === "teams" || step === "builds") && !editing && (
        <p className="helper default-builds-offer">
          {needBuild} {needBuild === 1 ? "pair" : "pairs"} in saved teams {needBuild === 1 ? "has" : "have"} no gym build with a sync grid.
          {" "}<button type="button" className="ghost-button" onClick={() => void addDefaultBuilds(gymTeams(templates))}>Add default builds</button>
        </p>
      )}

      {step === "pairs" && (
        <div className="step-body">
          <div className="rule-strip">
            {leaderRules.map(([rule, circuits]) => (
              <span key={rule} className="badge muted-badge">{rule} · C{circuits.join(", C")}</span>
            ))}
          </div>
          {pairRows.length ? (
            <div className="catalog-table-wrap">
              <table className="catalog-table data-table phone-cards">
                <thead><tr><th>Pair</th><th>Use</th><th className="num">Owners</th><th>Builds</th></tr></thead>
                <tbody>
                  {pairRows.map((p) => {
                    const owners = members.map((m) => ({ m, owned: m.pairs.find((x) => x.pairId === p.pairId) })).filter((x) => x.owned)
                      .sort((a, b) => buildLabel(b.owned!).localeCompare(buildLabel(a.owned!), undefined, { numeric: true }));
                    return (
                      <tr key={`${p.usefulType}-${p.pairId}`}>
                        <td>{openBuild
                          ? <button type="button" className="pair-cell pair-open" title="Open its builds" onClick={() => openBuild({ pairId: p.pairId, start: "list" })}><TeamPreview team={[p.pairId]} catalog={catalog} />{catalog.byId.get(p.pairId)?.label ?? p.pairId}</button>
                          : <span className="pair-cell"><TeamPreview team={[p.pairId]} catalog={catalog} />{catalog.byId.get(p.pairId)?.label ?? p.pairId}</span>}</td>
                        <td>{p.usefulType === leader.weaknessType ? damageLabels[p.damageCategory] + extraRolesOf(p).map((r) => ` + ${extraRoleLabels[r]}`).join("") : p.usefulType}<small>{catalog.byId.get(p.pairId)?.roleLabel}</small></td>
                        <td className="num" data-label="Owners">{owners.length}</td>
                        <td className="builds">{owners.slice(0, 6).map(({ m, owned }) => `${m.displayName} ${buildLabel(owned!)}${buildAccess.builds.some((b) => b.pairId === p.pairId && b.memberSlug === m.id) ? " ★" : ""}`).join(" · ") || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty-state">No pairs yet for {leader.leaderName}.{isAdmin && ` Add ${leader.weaknessType} and generalist pairs in the Pair Catalog.`}</p>
          )}
        </div>
      )}

      {step === "teams" && (
        <div className="step-body">
          {editing ? (
            <TeamEditor
              key={editing.id + editing.name}
              initial={editing}
              challenge={challenge}
              catalog={catalog}
              typeCatalog={typeCatalog}
              builds={buildAccess.builds}
              canBuild={isAdmin}
              onOpenBuild={openBuild}
              onCancel={() => setEditing(null)}
              onSave={async (team) => { await save(team); if (isOffType(team)) setShowOffType(true); setEditing(null); void addDefaultBuilds([team]); }}
            />
          ) : (
            <>
              {canMakeTeams && (
                <div className="button-row">
                  <button className="primary-button" type="button" onClick={() => setEditing(newTeam([leader.weaknessType]))}>New {leader.weaknessType} team</button>
                  <button className="ghost-button" type="button" onClick={() => setEditing(newTeam([]))}>New off-type team</button>
                  <button className="ghost-button" type="button" onClick={() => setEditing(newTeam([leader.weaknessType], "setup"))}>New {leader.weaknessType} setup team</button>
                </div>
              )}
              {(offTypeToggle || cardRotations.length > 0) && (
                <div className="library-options">
                  {cardRotations.length > 0 && <label className="field"><span>Rotation damage on</span>
                    <select value={cardCircuit} onChange={(e) => setCardCircuit(Number(e.target.value))}>
                      {Array.from({ length: plan.circuitCount }, (_, i) => i + 1).map((c) => <option key={c} value={c}>C{c}</option>)}
                    </select></label>}
                  {offTypeToggle}
                </div>
              )}
              {libraryTeams.length ? (
                <div className="team-grid">
                  {libraryTeams.map((team) => (
                    <TeamCard
                      key={team.id}
                      team={team}
                      challenge={challenge}
                      slot={slot}
                      leaderRules={leaderRules}
                      catalog={catalog}
                      typeCatalog={typeCatalog}
                      members={members}
                      values={teamDamage(team, cells, earlier)}
                      isAdmin={isAdmin}
                      canChange={canChange(team)}
                      canCopy={canMakeTeams}
                      builds={buildAccess.builds}
                      onOpenBuild={openBuild}
                      onEdit={() => setEditing(team)}
                      onDuplicate={() => setEditing({ ...team, id: crypto.randomUUID(), guestId: undefined, guestName: undefined, name: `${team.name} (copy)`.slice(0, 80), slots: team.slots.map((s) => ({ ...s })) })}
                      onDelete={() => { if (window.confirm(`Delete team "${team.name}"?`)) void deleteTeamTemplate(team.id).then(reload).catch((e) => setLoadError(e.message)); }}
                      onSaveEstimates={(estimates) => save({ ...team, estimates })}
                      onDamageCheck={() => { setDamageMemberId(null); setDamageTeamId(team.id); setStep("damage"); }}
                      onSimulate={() => { setRotationPick({ line: null, slot, teamId: team.id }); setStep("rotations"); }}
                      calculated={calculated.filter((c) => c.teamId === team.id && c.leaderSlot === slot)}
                      circuit={cardCircuit}
                      rotations={cardRotations.filter((e) => usesTeam(e, team)).map((e) => ({ id: e.runs[0]!.key, name: e.name, damage: damageOf(e, (r) => cardDamage.get(maxKey(e, r))), withSetup: e.runs.some((r) => { const run = cardDamage.get(maxKey(e, r)); return Boolean(run && "session" in run && rankedRun(run, r.tickets).setup === "counted"); }) }))}
                      onRotation={(line) => { onSelectBattle(slot, cardCircuit); setRotationPick({ line, slot }); setStep("rotations"); }}
                    />
                  ))}
                </div>
              ) : (
                <p className="empty-state">{offTypeCount > 0 ? `Only off-type teams for ${leader.leaderName} so far.` : `No teams for ${leader.leaderName} yet.`}</p>
              )}
            </>
          )}
        </div>
      )}

      {step === "fielding" && <FieldingMatrix teams={libraryTeams} offTypeToggle={offTypeToggle} members={members} catalog={catalog} builds={buildAccess} onPlayer={(id) => { setPlayerId(id); setStep("player"); }} />}

      {step === "player" && <PlayerTeams templates={templates} members={everyone} catalog={catalog} challenge={challenge} memberId={playerId ?? buildAccess.mySlug} onMember={setPlayerId} />}

      {step === "damage" && (
        <Suspense fallback={<p className="helper">Loading…</p>}>
          <DamageCheck key={`${slot}-${damageTeamId ?? ""}-${damageMemberId ?? ""}`} challenge={challenge} slot={slot} {...setupProps} teams={leaderTeams}
            members={everyone} catalog={catalog} access={buildAccess} cells={cells} earlier={earlier} calculated={calculated} initialTeamId={damageTeamId} initialMemberId={damageMemberId}
            isAdmin={isAdmin} onOpenBuild={openBuild} />
        </Suspense>
      )}

      {step === "grid" && (
        <Suspense fallback={<p className="helper">Loading…</p>}>
          <TeamPlayerGrid challenge={challenge} slot={slot} circuit={circuit} onCircuit={setupProps.onCircuit} circuitCount={plan.circuitCount} teams={leaderTeams} members={members} catalog={catalog}
            access={buildAccess} onOpen={(teamId, memberId) => { setDamageTeamId(teamId); setDamageMemberId(memberId); setStep("damage"); }} />
        </Suspense>
      )}

      {step === "rotations" && (
        <Suspense fallback={<p className="helper">Loading rotations…</p>}>
          {allSimulations === null ? <p className="empty-state">Loading rotations…</p> : (
            <Rotations planMembers={planMembers} picked={{ challenge, exported, slot, circuit, circuitCount: plan.circuitCount, onSelectBattle }} challenges={challenges} templates={templates} typeCatalog={typeCatalog}
              simulations={allSimulations} members={everyone} catalog={catalog} access={buildAccess} isAdmin={isAdmin} readOnly={isGuest} guestId={guestId} pick={rotationPick} onPicked={() => { setRotationPick(null); setRotationSaved(null); }} onChanged={reloadSimulations} folders={rotationFolders} onFoldersChanged={reloadFolders} onOpenBuild={openBuild}
              windowSetup={windowSetup}
              usedIn={(line) => plan.cells.filter((c) => c.attempts.some((a) => a.play?.rotation === line || a.play?.rotation?.startsWith(`${line}#`))).map((c) => `${challenge.leaders.find((l) => l.slotNumber === c.leaderSlot)?.leaderName} C${c.circuit}`)}
              profileId={profileId} chainPick={chainPick} onChainPicked={onChainPicked} onPlanChain={onPlanChain} checker={checker} plan={plan} scores={scores} onReport={onReport} otherMode={inDamageChallenge} pickSaved={rotationSaved} />
          )}
        </Suspense>
      )}

      {step === "dc" && (
        <Suspense fallback={<p className="helper">Loading rotations…</p>}>
          {dcSimulations === null ? <p className="empty-state">Loading rotations…</p> : (
            <DamageChallenge simulations={dcSimulations} templates={templates} challenges={challenges.length ? challenges : [challenge]} typeCatalog={typeCatalog} members={everyone} catalog={catalog} access={buildAccess} isAdmin={isAdmin} readOnly={isGuest} guestId={guestId}
              pick={dcPick} onPicked={() => setDcPick(null)} onChanged={reloadSimulations} windowSetup={windowSetup} otherMode={inGymBattle} onOpenBuild={openBuild} />
          )}
        </Suspense>
      )}

      {step === "builds" && (
        <Suspense fallback={<p className="helper">Loading builds…</p>}>
          {openBuild ? (
            <BuildManager key={leader?.weaknessType} leaderType={leader?.weaknessType ?? ""} leaderTypes={[...new Set(challenge.leaders.map((l) => l.weaknessType))].filter(Boolean)}
              teams={templates} typeCatalog={typeCatalog} members={everyone} catalog={catalog} access={buildAccess} simulations={simulations ?? []} isAdmin={isAdmin} onOpenBuild={openBuild} />
          ) : <p className="empty-state">Guests can't see saved builds.</p>}
        </Suspense>
      )}

      {step === "gear" && (
        <Suspense fallback={<p className="helper">Loading gear…</p>}>
          <GearManager members={everyone} catalog={catalog} access={buildAccess} store={{ ...supabaseGearStore(buildAccess.memberIds), setTeamDefault: setTeamDefaultGear }} teams={templates} isAdmin={isAdmin}
            leaderType={leader?.weaknessType ?? null} onChanged={reload} />
        </Suspense>
      )}

      {buildRequest && (
        <Suspense fallback={null}>
          <PairBuildDialog request={buildRequest} members={everyone} catalog={catalog} access={buildAccess} simulations={simulations ?? []} isAdmin={isAdmin}
            onChanged={reloadBuilds} onClose={() => setBuildRequest(null)} />
        </Suspense>
      )}
    </section>
  );
}

function TeamCard({
  team, challenge, slot, leaderRules, catalog, typeCatalog, members, values, isAdmin, canChange, canCopy, builds, onOpenBuild, onEdit, onDuplicate, onDelete, onSaveEstimates, onDamageCheck, onSimulate, calculated, circuit, rotations, onRotation,
}: {
  team: TeamTemplate;
  challenge: GymChallenge;
  slot: number;
  leaderRules: [string, number[]][];
  catalog: PairCatalog;
  typeCatalog: TypePairEntry[];
  members: ImportedMember[];
  values: ReturnType<typeof teamDamage>;
  isAdmin: boolean;
  /** Edit and delete it. */
  canChange: boolean;
  canCopy: boolean;
  builds: BuildAccess["builds"];
  onOpenBuild?: OpenBuild;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onSaveEstimates: (estimates: TeamTemplate["estimates"]) => Promise<void>;
  onDamageCheck: () => void;
  onSimulate: () => void;
  calculated: CalculatedEstimate[];
  circuit: number;
  /** `damage` per ticket at full investment; undefined while it is worked out, null when it can't be. */
  rotations: { id: string; name: string; damage: number | null | undefined; /** Its figure counts a setup run and its ticket. */ withSetup: boolean }[];
  onRotation: (id: string) => void;
}) {
  const [editingDamage, setEditingDamage] = useState(false);
  const three = team.estimates[3];
  const [center, setCenter] = useState(three ? +(three.center / 1e6).toFixed(1) : "");
  const [side, setSide] = useState(three ? +(three.side / 1e6).toFixed(1) : "");
  const weakness = challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "";
  const profile = damageProfile(team, typeCatalog, catalog.byId);
  const fielders = members.filter((m) => fieldTeam(team, m).status === "full").length;
  const blocked = leaderRules.map(([rule, circuits]) => ({ rule, circuits, reason: fitReason(team, profile, rule, weakness) })).filter((x) => x.reason);
  const usable = leaderRules.filter(([rule]) => teamFitsBattle(team, profile, rule, weakness)).flatMap(([, c]) => c);
  const v3 = values[3];
  return (
    <article className="team-card">
      <header>
        {forAllTypes(team) ? <span className="badge muted-badge">{isOffType(team) ? "Off-type" : "All types"}</span>
          : team.types.length > 1 && <span className="badge muted-badge">{typesLabel(team)}</span>}
        {team.purpose !== "attack" && <span className="purpose-chip setup">{team.purpose}</span>}
        <strong>{team.name}</strong>
        <GuestBadge name={team.guestName} />
      </header>
      <div className="team-slots-row">
        {team.slots.map((s, i) => {
          const pairs = [catalog.byId.get(s.pairId)?.label, ...s.alternates.map((a) => `or ${catalog.byId.get(a)?.label ?? a}`)].join("\n");
          const face = <>
            <TeamPreview team={[s.pairId]} catalog={catalog} />
            <small>{shortLabel(catalog.byId.get(s.pairId), s.pairId)}{s.alternates.length ? ` +${s.alternates.length}` : ""}</small>
          </>;
          if (!onOpenBuild) return <span key={i} className="slot-chip" title={pairs}>{face}</span>;
          const saved = builds.filter((b) => b.pairId === s.pairId);
          const status = saved.some((b) => b.memberSlug === null) ? "Gym build" : saved.length ? `${saved.length} build${saved.length === 1 ? "" : "s"}` : isAdmin ? "Add build" : "No build";
          return (
            <button key={i} type="button" className="slot-chip slot-open" title={`${pairs}\n\nOpen its builds`} onClick={() => onOpenBuild({ pairId: s.pairId, start: "list" })}>
              {face}<small className={saved.length ? "slot-built" : "slot-unbuilt"}>{status}</small>
            </button>
          );
        })}
      </div>
      <dl className="team-stats">
        {v3 && <div><dt>3-ticket run</dt><dd className={v3.source} title={damageValueTitle(v3)}>
          {damageValueText(v3, formatDamage)}
          {v3.from && <small className="from-badge" title={`No qualifying run in ${challenge.name} yet; measured in ${v3.from}`}>from {v3.from}</small>}</dd></div>}
        {calculated.length > 0 && (() => {
          const latest = [...calculated].sort((a, b) => b.circuit - a.circuit || b.tickets - a.tickets)[0]!;
          return <div><dt>Calculated</dt><dd className="calculated" title="From a saved simulation (average of the damage rolls); shown apart from recorded damage">
            {formatDamage(latest.center)} center · {formatDamage(latest.side)} sides <small>C{latest.circuit}, {latest.tickets} tkt{calculated.length > 1 ? ` +${calculated.length - 1}` : ""}</small></dd></div>;
        })()}
        <div><dt>Owned by</dt><dd>{fielders}</dd></div>
        {team.purpose === "attack" && <div><dt>Usable on</dt><dd>{usable.length}/{leaderRules.flatMap(([, c]) => c).length} circuits</dd></div>}
      </dl>
      {rotations.length > 0 && (
        <div className="team-rotations">
          <small>Rotations: damage per ticket on C{circuit}, full investment</small>
          {[...rotations].sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1)).map((r) => (
            <button key={r.id} type="button" onClick={() => onRotation(r.id)}><span>{r.name}{r.withSetup && <small> · setup ticket counted</small>}</span><strong>{r.damage === undefined ? "…" : r.damage === null ? "?" : formatDamage(r.damage)}</strong></button>
          ))}
        </div>
      )}
      {profile.unknown && isAdmin && team.purpose === "attack" && <p className="warning team-notes">Mark its attacker physical or special in the Pair Catalog.</p>}
      {blocked.length > 0 && <p className="helper team-notes">Not on {blocked.map((b) => `C${b.circuits.join(",")} (${b.reason})`).join("; ")}</p>}
      {team.notes && <p className="helper team-notes">{team.notes}</p>}
      {editingDamage && (
        <div className="damage-inputs">
          <label className="field"><span>Center, 3 tickets (M)</span><input type="number" min={0} step={0.1} value={center} onChange={(e) => setCenter(e.target.value === "" ? "" : Number(e.target.value))} /></label>
          <label className="field"><span>Each side, 3 tickets (M)</span><input type="number" min={0} step={0.1} value={side} onChange={(e) => setSide(e.target.value === "" ? "" : Number(e.target.value))} /></label>
          <button className="primary-button" type="button" onClick={() => {
            const c = Number(center) * 1e6, s = Number(side) * 1e6;
            void onSaveEstimates(c > 0 || s > 0 ? linearEstimates({ center: c / 3, side: s / 3 }) : {}).then(() => setEditingDamage(false));
          }}>Save</button>
          <small>1- and 2-ticket runs scale from this. Recorded runs replace it.</small>
        </div>
      )}
      <div className="button-row">
        {team.slots.length === 3 && <button className="ghost-button" type="button" onClick={onDamageCheck}>Damage check</button>}
        {team.slots.length === 3 && <button className="ghost-button" type="button" onClick={onSimulate}>New rotation</button>}
        {canChange && <button className="ghost-button" type="button" onClick={onEdit}>Edit</button>}
        {(canCopy || canChange || isAdmin) && <MoreMenu label={`More for ${team.name}`}>
          {canCopy && <button className="ghost-button" type="button" onClick={onDuplicate}>Duplicate</button>}
          {isAdmin && <button className="ghost-button" type="button" onClick={() => setEditingDamage(!editingDamage)}>Set expected damage</button>}
          {canChange && <button className="ghost-button danger" type="button" onClick={onDelete}>Delete</button>}
        </MoreMenu>}
      </div>
    </article>
  );
}

function FieldingMatrix({ teams, offTypeToggle, members, catalog, builds, onPlayer }: {
  teams: TeamTemplate[]; offTypeToggle: ReactNode; members: ImportedMember[]; catalog: PairCatalog; builds: BuildAccess; onPlayer: (id: string) => void;
}) {
  const hasBuild = (memberSlug: string, pairId: string | null) => Boolean(pairId) && builds.builds.some((b) => b.pairId === pairId && b.memberSlug === memberSlug);
  const [showAll, setShowAll] = useState(false);
  if (!teams.length) return <div className="step-body">{offTypeToggle}<p className="empty-state">{offTypeToggle ? "This leader only has off-type teams so far." : "Create teams first; this grid shows who owns each one."}</p></div>;
  const grid = members.map((m) => ({ m, fits: teams.map((t) => fieldTeam(t, m)) }));
  const rows = showAll ? grid : grid.filter((r) => r.fits.some((f) => f.status !== "none"));
  return (
    <div className="step-body">
      {offTypeToggle}
      <label className="inline-check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Show members who own none of these teams</label>
      <div className="catalog-table-wrap">
        <table className="catalog-table data-table fielding-table phone-cards lines">
          <thead>
            <tr>
              <th>Member</th>
              {teams.map((t, i) => {
                const count = grid.filter((r) => r.fits[i].status === "full").length;
                return <th key={t.id} className={count <= 2 ? "scarce" : ""}>{t.name}<GuestBadge name={t.guestName} /><small>{count} own it</small></th>;
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ m, fits }) => (
              <tr key={m.id}>
                <td><button type="button" className="pair-open" title="See all their teams" onClick={() => onPlayer(m.id)}>{m.displayName}</button></td>
                {fits.map((f, i) => (
                  <td key={teams[i].id} data-label={teams[i].name} className={`fit ${f.status}`}
                    title={f.slots.map((s) => `${s.pairId ? catalog.byId.get(s.pairId)?.label ?? s.pairId : `Pair ${s.slot + 1}`}: ${s.ok ? s.build : "missing"}`).join("\n")}>
                    {f.status === "full" ? "✓" : f.status === "partial" ? "½" : ""}
                    {f.status !== "none" && <small>{f.slots.map((s) => (s.ok ? `${s.build}${hasBuild(m.id, s.pairId) ? "★" : ""}` : "✗")).join(" · ")}</small>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="helper">✓ owns all three pairs · ½ missing one · ★ has a saved build</p>
    </div>
  );
}
