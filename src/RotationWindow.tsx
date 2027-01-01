// The rotation window: one rotation with its full Timeline to look at and its editor to change it, over the list of rotations. Both show
// the same attacks (lib/rotation-work.ts), so a change made in one is in the other. Nothing is saved for the gym until Save; until then
// changes stay in this browser (lib/rotation-drafts.ts) and can be undone one by one.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BattleSession, SessionAction } from "@battleplanner/engine";
import type { ChallengeExport } from "../shared/challenge-export.mjs";
import type { GridPair } from "../shared/sync-grid.mjs";
import { buildsRun, withBuilds, type AttackGearContext } from "./lib/attack-builds";
import { chainName, damageOfAttack, fieldIn, leftText, luckNote, outcomeOf, outcomeText, relink, startAfter, type ChainAttack, type StageOutcome } from "./lib/attack-chain";
import { damageDealt, loadBattleKit, onlyLasting, sessionFromReference, type BattleKit } from "./lib/battle-engine";
import { aboutMoves, breakName, MOVE_BREAKS, notAboutMoves, type EnemySetupState } from "./lib/battle-engine-bridge";
import { withEnemyMove } from "./lib/enemy-moves";
import { breaksOn } from "./lib/move-breaks";
import { dcSetup, dcShared, DC_TICKETS, isDamageChallenge } from "./lib/damage-challenge";
import { parameterChoices } from "./lib/battle-parameters";
import { formatDamage, type CellSummary } from "./lib/damage-log";
import { allDown, healthAtEnd, healthOf, isFaintLuck, isGamble, settleTurn, startHealth, withFaintPick } from "./lib/enemy-health";
import { maxSlot, startAtMax } from "./lib/max-rotation";
import { maxContext, setupPays, type MaxResult } from "./lib/max-runs";
import type { RotationDraft } from "./lib/rotation-builds";
import { NO_DRAFT } from "./lib/rotation-builds";
import { rotationOf } from "./lib/rotation-compare";
import { draftRuns, dropDraft, keepDraft, readDraft, type StoredDraft } from "./lib/rotation-drafts";
import { isChain, isPrepared, type RotationEntry, type RotationRunSource } from "./lib/rotation-list";
import { stepOf } from "./lib/battle-screen";
import { copyName, enemiesDealt, rotationReference } from "./lib/rotation-record";
import { readRecipe, readRotationStart, replayRotation, rewindSession, rotationSteps, withGauge, type NextAttack, type RotationStep, type SharedRotation } from "./lib/rotation-replay";
import { followRows, moveStep, rowsInBattle, weatherSet, type Place } from "./lib/rotation-rows";
import type { AttemptPlay } from "./lib/attempt-play";
import type { BattleAttempt } from "./lib/battle-plan";
import { rotationText } from "./lib/rotation-text";
import { attacksOf, levelsOf, levelText, recipeAtLevels, variantName, type Levels } from "./lib/rotation-variants";
import { openAttacks, planAfter, recipeOfAttacks, recordOfAttacks, stepsLeftOver, viewOf, withoutSetup, type AttackView } from "./lib/rotation-work";
import { useDeveloperMode } from "./lib/settings";
import { estimateChange, simulationUnitDamage } from "./lib/simulation-estimates";
import { saveCalculatedEstimate, saveSimulation, type CalculatedEstimate, type SavedSimulation } from "./lib/simulations-data";
import { gymTeams, teamDamage, teamsForLeader, type EarlierDamage, type TeamTemplate, type TicketCount } from "./lib/team-planning";
import { rotationLink, showRotationInUrl } from "./lib/tool-link";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { BattleScreen } from "./BattleScreen";
import { ChainCheck } from "./ChainCheck";
import { GuestBadge } from "./GuestBadge";
import { HealthBar, HealthFigure } from "./HealthList";
import { NewRotation } from "./NewRotation";
import { OtherMode, type Counterpart, type OtherModeTarget } from "./OtherMode";
import { RecordedVsCalculated } from "./RecordedVsCalculated";
import { PairGrid, PairKit, TeamGear, useLiveBuilds } from "./RotationBuilds";
import { RotationCompare } from "./RotationCompare";
import { battleRows, EnemyBars, FaintChoice, MovePicker, NextAttackForm, RotationFinder, ruleOf, StepDetails, StepRows, type NewAttack } from "./RotationEditor";
import { count, editedText, isEdited, isRun, message, NeutralNote, runNotes, SetupChoice, unneeded, usedActions, Verdict } from "./RotationNotes";
import { RotationTimeline } from "./RotationTimeline";
import { TeamPreview } from "./TeamPreview";
import { ParameterOptions, ProtectionList, type TeamSetupProps } from "./TeamSetup";
import { alike, fullName, VariantBar, type VariantSet } from "./RotationVariants";
import { usePhone } from "./usePhone";

/** A rotation as it is open here. */
export interface RotationWork {
  kit: BattleKit;
  attacks: ChainAttack[];
  /** The attack that is shown. */
  at: number;
  circuit: number;
  name: string;
  /** Saving makes a rotation of its own. */
  asNew: boolean;
  /** Set when it is the gym's for every Gym Battle, which saving keeps. */
  shared: SharedRotation | null;
  /** By the engine; nobody has tried it in game. */
  found: boolean;
  /** A battle file: it can't be started again with other builds. */
  imported: boolean;
  /** Saving it puts it with this rotation as a variant. */
  variantOf?: string;
  /** The rotation for the other mode it is made from. */
  from?: string;
}
export type Tab = "timeline" | "edit" | "rivals" | "players";
/** What is open: a saved rotation by the run looked at, or a new one. */
export type OpenRotation = { line: string; slot: number } | { line: null; slot: number; teamId: string | null; /** Goes on with the new one that wasn't saved. */ resume?: boolean; /** Said above it, such as what it is made from. */ note?: string };
export interface RotationWindowSetup extends Pick<TeamSetupProps, "onBuildsChanged" | "onRosterChanged"> { cells: CellSummary[]; earlier: EarlierDamage[]; calculated: CalculatedEstimate[]; onEstimatesChanged: () => Promise<void> }

/** The Damage Challenge for a Gym Battle's rotation, and the other way round. */
export interface OtherModeSetup {
  /** Where an attack of this type is played there; null: nowhere. */ target: (type: string) => OtherModeTarget | null;
  counterparts: (line: string) => readonly Counterpart[];
  /** Goes on with a new one for the other mode; false when it wasn't opened. */ onMake: ((draft: StoredDraft) => boolean) | null;
}
/** Leaves the attack that is open, with what was changed in it, and then does `then`. */
export type Leave = (then: () => void) => void;
/** The rotation that the attack is one of (ChainWindow.tsx), shown around it. */
export interface WholeRotation {
  name: string; onName: (name: string) => void; /** Next to the name. */ facts: ReactNode; title: string;
  /** Stays when another attack opens. */ tab: { current: Tab }; /** Damage of the attacks before the open one. */ earlier: number;
  changed: boolean; /** null: nothing to save, or it isn't theirs. */ onSave: (() => Promise<void>) | null; onCopy: (() => Promise<void>) | null; isNew: boolean;
  /** Its attacks, to go to another one. */ attacks: (leave: Leave) => ReactNode; settings: (leave: Leave) => ReactNode; result: (leave: Leave) => ReactNode; footer: (leave: Leave) => ReactNode;
  /** To go to its variants. */ variants: (leave: Leave) => ReactNode; /** The others of them, for Compare players. */ variantSet: VariantSet | null; id: string | null; /** Makes one with these levels; null: not here. */ onVariant: ((levels: Levels) => void) | null;
}
/** One attempt of a chain (ChainResult.tsx) instead of a rotation: it starts from what the ones before leave, and what is changed belongs to the chain. */
export interface ChainMoves {
  run: RotationRunSource; after: BattleSession | null; name: string; /** Moves made from nothing, not from a rotation. */ fresh: boolean; /** Of the attempt, from 1. */ number: number;
  /** Only to look at. */ locked: boolean;
  /** `same` = as it was opened, but for the cheer. */ onKeep: (own: NextAttack, same: boolean) => void; /** It was saved as a rotation with this id. */ onRotation: (id: string) => void;
  whole?: WholeRotation;
}
/** Attacks to start a rotation with several from. */
export type FirstAttack = Pick<BattleAttempt, "tickets" | "team"> & { play: AttemptPlay };

const UNDO_STEPS = 50;

export function RotationWindow({ open, entry, chain, variantsOf, onVariant, usedIn = [], partOf = [], rivals, otherMode, onAttacks, base, startWithoutSetup, exported, circuit, circuitCount, onSelectBattle, templates, simulations, readOnly, guestId, setup, folders, reports, onLine, onSaved, onDelete, onClose, ...props }: Pick<TeamSetupProps, "challenge" | "members" | "catalog" | "access" | "isAdmin" | "onOpenBuild"> & {
  open: OpenRotation; /** The saved rotation; null for a new one. */ entry: RotationEntry | null; chain?: ChainMoves;
  /** The variants a rotation belongs to, by its id. Left out: this database can't keep them. */ variantsOf?: (id: string) => VariantSet; /** Goes on with a new one; null: not theirs to make. */ onVariant?: ((draft: StoredDraft) => boolean) | null;
  /** The battles of the plan that use it, by name. */ usedIn?: readonly string[]; /** The rotations with several attacks that have it as one. */ partOf?: readonly { name: string; open: () => void }[];
  /** How a single attack does next to the others, as it is now. */ rivals?: (attack: FirstAttack, own: { id: string | null; /** What full clears are linked to; null for one that isn't saved. */ line: string | null; levels: ReadonlyMap<string, number | null>; /** Only one line, which opens the rest. */ onOpen: (() => void) | null }, go: (then: () => void) => void) => ReactNode;
  /** Left out: it isn't shown what it does in the other mode. */ otherMode?: OtherModeSetup;
  /** Goes on with these as the attacks of a new rotation. */ onAttacks?: (name: string, circuit: number, attacks: FirstAttack[]) => void;
  /** The saved run on the picked circuit. */ base: (run: RotationRunSource) => MaxResult | undefined;
  startWithoutSetup: boolean; exported: ChallengeExport | null; circuit: number; circuitCount: number; onSelectBattle: (slot: number, circuit: number) => void;
  templates: TeamTemplate[]; typeCatalog: TypePairEntry[]; simulations: readonly SavedSimulation[];
  /** The shared guest login: nothing can be saved. */ readOnly: boolean; /** The linked guest looking at it. */ guestId: string | null;
  setup: RotationWindowSetup; folders: ReactNode; reports: ReactNode;
  /** Goes to another run of the rotation. */ onLine: (line: string) => void;
  /** After it was saved, with the line it is in. */ onSaved: (line: string, variantOf?: string) => Promise<void>;
  /** Deletes these versions; `whole` = nothing of the rotation is left. */ onDelete: (versions: readonly SavedSimulation[], whole: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const developer = useDeveloperMode(), { challenge, catalog, access, members, isAdmin } = props, { slot } = open;
  /** No circuits, tickets, setup or HP there. */
  const dc = isDamageChallenge(challenge);
  const leader = challenge.leaders.find((l) => l.slotNumber === slot);
  const source = entry?.runs.find((r) => r.key === open.line) ?? entry?.runs[0] ?? null;
  /** The attacks that are saved as one rotation. */
  const chained = entry !== null && isChain(entry), runs = useMemo(() => (chained ? entry.runs : source ? [source] : []), [entry, source, chained]);
  /** What Save updates; null = a new rotation. */
  const line: string | null = runs[0]?.key ?? null, saved = source?.saved ?? null;
  /** One from before variants gets its levels when it is put with others. */
  const made = [...levelsOf(attacksOf(saved?.recipe)).values()].join();

  /* ---------- the rotation, its unsaved changes and Undo ---------- */
  const [work, setWork] = useState<RotationWork | null>(null);
  const [changed, setChanged] = useState(false);
  const [past, setPast] = useState<{ work: RotationWork; changed: boolean }[]>([]);
  const [tab, setTab] = useState<Tab>(chain?.whole?.tab.current ?? "timeline");
  useEffect(() => { if (chain?.whole) chain.whole.tab.current = tab; }, [tab]);
  const [selected, setSelected] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  /** Gear needed is open next to the moves. */
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  /** Newest state, for what finishes later; `home` = where unsaved changes are kept, `loaded` = the saved version it was made from. */
  const now = useRef<{ work: RotationWork | null; changed: boolean; home: string | null; loaded: { id: string | null; access: unknown; /** The levels it was opened for; left out: whatever it says. */ made?: string }; typing: boolean }>({ work: null, changed: false, home: line, loaded: { id: null, access: null }, typing: false });
  const show = (next: RotationWork | null, isChanged: boolean) => { now.current.work = next; now.current.changed = isChanged; setWork(next); setChanged(isChanged); };
  /** `view` = only looked at differently, nothing to save. */
  function put(next: RotationWork, { view = false, typing = false, select = null as number | null, note = "" } = {}) {
    const { work: before, changed: was } = now.current;
    // A name is typed letter by letter, and undone as a whole.
    if (!view && before && !(typing && now.current.typing)) setPast((p) => [...p.slice(1 - UNDO_STEPS), { work: before, changed: was }]);
    now.current.typing = typing;
    show(next, was || !view);
    if (!typing) { setSelected(select); setAdding(false); setNotice(note); setError(""); setEstimatePlan(null); }
  }
  const run = async (what: () => Promise<void> | void) => {
    setBusy(true);
    try { await what(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };

  /** Keeps unsaved changes in this browser. */
  function persist() {
    const { work: w, changed: is, home, loaded } = now.current;
    if (chain) {
      if (!w || chain.locked || !(is || kept.current.last)) return;
      const own = recipeAsAttack(w), text = JSON.stringify(own);
      if (text === kept.current.last) return;
      kept.current.last = text;
      chain.onKeep(own, sameMoves(own, kept.current.opened ? recipeAsAttack(kept.current.opened) : null));
      return;
    }
    if (!w || !is || w.imported) return;
    const { recipe } = recipeOfAttacks(w.kit, w.attacks, { found: w.found, from: w.from, shared: w.shared }), [first] = w.attacks;
    keepDraft(challenge.id, home, { name: w.name, slot, circuit: w.circuit, tickets: first!.tickets, teamId: first!.teamId, recipe, at: w.at, opponentCount: first!.session.context.opponentCount, base: loaded.id, asNew: w.asNew, ...(w.variantOf ? { variantOf: w.variantOf } : {}) });
  }
  /** For an attempt: as it was opened, and what its chain was told last. */
  const kept = useRef<{ opened: RotationWork | null; last: string }>({ opened: null, last: "" });
  const persistNow = useRef(persist);
  persistNow.current = persist;
  useEffect(() => { if (chain ? !chain.whole || !work : !changed) return; const timer = window.setTimeout(() => persistNow.current(), 400); return () => window.clearTimeout(timer); }, [work, changed]);
  useEffect(() => {
    const keep = () => persistNow.current();
    window.addEventListener("pagehide", keep);
    return () => { window.removeEventListener("pagehide", keep); keep(); };
  }, []);

  const recipeAsAttack = (w: RotationWork): NextAttack => {
    const { recipe: { next: _next, found: _found, line: _line, shared: _shared, ...own } } = recipeOfAttacks(w.kit, w.attacks, { found: w.found }), [first] = w.attacks;
    return { ...own, tickets: first!.tickets, teamId: first!.teamId };
  };
  const loading = useRef(0);
  const contextOn = (c: number, opponentCount?: 1 | 2 | 3) => ({ ...maxContext(slot, { exported: exported!, challenge, circuit: c, access, catalog, cheer: false }), opponentCount });
  async function load(useDraft: boolean) {
    const turn = ++loading.current;
    if (!exported) { setError("This Gym Battle has no enemy stats yet."); return; }
    const begin = (next: RotationWork, isChanged: boolean, note = "") => {
      if (turn !== loading.current) return;
      const same = now.current.home === line && now.current.work !== null;
      now.current.home = line; now.current.loaded = { id: saved?.id ?? null, access, made };
      setPast([]); show(next, isChanged); setSelected(null); setAdding(false); setEstimatePlan(null); setError(""); setNotice(note); live.reset();
      if (!same) { setSetupOn(startWithoutSetup ? false : null); setGridOf(null); }
    };
    await run(async () => {
      const draft = useDraft ? readDraft(challenge.id, line) : null;
      if (draft) try {
        const on = line ? circuit : draft.circuit;
        const { kit, attacks, found } = await openAttacks(draftRuns(draft, templates), contextOn(on, draft.opponentCount));
        begin({ kit, attacks, found, at: draft.at, circuit: on, name: draft.name, asNew: draft.asNew || !line, shared: draft.recipe.shared ?? null, imported: false, ...(draft.recipe.from ? { from: draft.recipe.from } : {}), ...(draft.variantOf && !line ? { variantOf: draft.variantOf } : {}) }, true,
          draft.base && draft.base !== saved?.id ? "Somebody saved a newer version after you started changing this one. Save would replace it, so discard your changes to see it, or save them as a copy." : (!line && open.line === null && open.note) || "These are your unsaved changes, kept in this browser.");
        return;
      } catch (e) { if (!runs.length) throw e; setNotice("Your unsaved changes couldn't be opened, so this is the saved version."); }
      if (chain) {
        const { kit, attacks, found } = await openAttacks([chain.run], { ...contextOn(circuit), after: chain.after });
        const opened: RotationWork = { kit, attacks: attacks.map((a) => ({ ...a, after: chain.after })), found, at: 0, circuit, name: chain.name, asNew: true, shared: chain.run.shared, imported: false };
        if (!kept.current.last) kept.current.opened = opened;
        begin(opened, false);
        if (!attacks[0]!.plan.length) setTab("edit");
        return;
      }
      if (!runs.length) return;
      const { kit, attacks, found } = await openAttacks(runs, contextOn(circuit));
      begin({ kit, attacks, found, at: source!.attack, circuit, name: saved!.name || entry!.name, asNew: false, shared: source!.shared, imported: false }, false);
    });
  }
  useEffect(() => {
    const { work: w, changed: is, home, loaded } = now.current;
    if (chain) { if (!w) void load(false); return; }
    if (!line) { if (!w && open.line === null && open.resume) { setTab(readDraft(challenge.id, null)?.variantOf ? "timeline" : "edit"); void load(true); } return; }
    if (w && home === line) {
      // Just saved here, or somebody else's version came in while this one is being changed.
      if (loaded.id === saved!.id && (is || (loaded.access === access && (loaded.made ?? made) === made))) return;
      if (is) { setNotice("A newer version of this rotation was saved in the meantime. Saving yours would replace it."); return; }
    }
    void load(true);
  }, [line, saved?.id, access, made]);
  // The address names the version shown, for sharing.
  useEffect(() => { if (chain) return; showRotationInUrl(saved?.id ?? null); return () => showRotationInUrl(null); }, [saved?.id]);

  /* ---------- what it is played on ---------- */
  const kit = work?.kit ?? null, attacks = work?.attacks ?? [], at = work?.at ?? 0, current = attacks[at] ?? null, session = current?.session ?? null;
  const attackType = work?.shared?.attackType ?? leader?.weaknessType ?? "";
  const gearContext = useMemo((): AttackGearContext => ({ teams: templates, access, catalog, leaderType: attackType }), [templates, access, catalog, attackType]);
  const fieldOn = (c: number) => {
    const found = exported && fieldIn(exported, slot, c);
    if (!found) throw new Error(`C${c} has no enemy stats for this leader yet.`);
    return found;
  };
  const field = useMemo(() => (exported && work && !work.imported ? fieldIn(exported, slot, work.circuit) : null), [exported, slot, work?.circuit, work?.imported]);
  const battle = work && exported?.battles.find((b) => b.circuit === work.circuit && b.slot === slot) || null;
  const circuits = useMemo(() => Array.from({ length: circuitCount }, (_, i) => i + 1).filter((c) => exported && fieldIn(exported, slot, c)), [exported, slot, circuitCount]);
  const parameters = useMemo(() => parameterChoices(exported?.battles ?? []), [exported]);
  const leaderTeams = useMemo(() => teamsForLeader(templates, challenge, slot), [templates, challenge, slot]);
  const attackTeams = useMemo(() => leaderTeams.filter((t) => t.slots.length === 3), [leaderTeams]);
  const label = (pairId: string) => catalog.byId.get(pairId)?.label ?? pairId;
  const steps = useMemo(() => (session ? rotationSteps(session) : []), [session]);
  // Battle files can hold events this page can't play again; their steps stay as they are.
  const editable = steps.every((s) => s.kind !== "unsupported"), playable = Boolean(field) && editable;
  const leftOver = useMemo(() => (kit && current ? stepsLeftOver(kit, current) : []), [kit, current]);
  const impossible = current ? current.plan.length - current.session.history.length - leftOver.length : 0;

  /** Every attack played again from the start. */
  const replayAll = (w: RotationWork, list: readonly ChainAttack[], c: number) => withBuilds(w.kit, list, 0, NO_DRAFT, fieldOn(c), gearContext);
  const toCircuit = (c: number) => run(async () => {
    const w = now.current.work!, list = await replayAll(w, w.attacks, c);
    onSelectBattle(slot, c);
    // A saved rotation is only looked at somewhere else then. A new one is made for its circuit.
    put({ ...w, attacks: list, circuit: c, name: line ? w.name : w.name.replace(` · C${w.circuit}`, ` · C${c}`) }, { view: line !== null || !now.current.changed });
  });
  const change = (edit: (attack: ChainAttack, i: number) => ChainAttack, name?: string) => run(async () => {
    const w = now.current.work!;
    put({ ...w, attacks: await replayAll(w, w.attacks.map(edit), w.circuit), name: name ?? w.name });
  });
  const withSetup = (patch: Partial<EnemySetupState>) => (a: ChainAttack): ChainAttack => {
    const next: EnemySetupState = { ...a.enemySetup, ...patch }, { cheer, parameter, ...rest } = notAboutMoves(next);
    return { ...a, enemySetup: { ...rest, ...(cheer ? { cheer } : {}), ...(parameter ? { parameter } : {}), ...aboutMoves(next) } };
  };

  /* ---------- builds and gear ---------- */
  const [gridOf, setGridOf] = useState<string | null>(null);
  const live = useLiveBuilds(useMemo(() => (kit && current && playable ? buildsRun(kit, current, gearContext) : null), [kit, current, playable, gearContext]),
    { access, members, catalog, simulations, isAdmin }, (draft: RotationDraft) => run(async () => {
      const w = now.current.work!, before = w.attacks[w.at]!;
      const list = await withBuilds(w.kit, w.attacks, w.at, draft, fieldOn(w.circuit), gearContext), after = list[w.at]!;
      const lost = lostSteps(w.kit, after) - lostSteps(w.kit, before);
      put({ ...w, attacks: list }, { select: null, note: lost > 0 ? `${count(lost, "move")} ${lost === 1 ? "isn't" : "aren't"} possible with these builds. The Timeline shows which.` : "" });
    }));
  /** Leaves what is shown now; a grid that breaks a rule can't come along. */
  const leave = (then: () => void) => void run(async () => {
    if (!(await live.flush()) && !window.confirm(`${live.problems.join(" ")} Leave without that change?`)) return;
    persist(); live.reset(); then();
  });
  const undo = () => void run(async () => {
    const last = past.at(-1), w = now.current.work;
    if (live.changed) { live.reset(); return; }
    if (!last || !w) return;
    const { circuit: c } = w, same = last.work.circuit === c;
    const attacksThen = same ? last.work.attacks : await replayAll(last.work, last.work.attacks, c);
    setPast((p) => p.slice(0, -1)); now.current.typing = false;
    show({ ...last.work, attacks: attacksThen, circuit: c }, last.changed);
    if (!last.changed) dropDraft(challenge.id, now.current.home);
    live.reset(); setSelected(null); setAdding(false); setNotice(""); setError(""); setEstimatePlan(null);
  });

  /* ---------- the steps ---------- */
  /** The open attack goes on as `next`; those after it meet other enemies then. */
  function update(next: BattleSession, { select = null as number | null, rows, plan = rotationSteps(next), note = "", patch = {} as Partial<RotationWork> }: { select?: number | null; rows?: number[] | null; plan?: RotationStep[]; note?: string; patch?: Partial<RotationWork> } = {}) {
    const w = now.current.work!, own = w.attacks[w.at]!;
    // Rows set by hand stay, and a new last step goes where the rule puts it.
    const set = rows === undefined ? own.rows && followRows(own.rows, battleRows(next), next.history.length > own.session.history.length) : rows;
    const kept = set && next.history.length && set.join() !== ruleOf(next).starts.join() ? set : null;
    let list = w.attacks.map((a, i) => (i === w.at ? { ...a, session: next, plan, rows: kept } : a)), lost = 0;
    if (w.at < list.length - 1 && !w.imported) ({ attacks: list, lost } = relink(w.kit, list, w.at, fieldOn(w.circuit)));
    put({ ...w, attacks: list, ...patch }, { select, note: [note, lost ? `${count(lost, "move")} of the later attacks can't be used any more after this change.` : ""].filter(Boolean).join(" ") });
  }
  const setRows = (rows: number[] | null) => {
    const w = now.current.work!, own = w.attacks[w.at]!, kept = rows && rows.join() !== ruleOf(own.session).starts.join() ? rows : null;
    put({ ...w, attacks: w.attacks.map((a, i) => (i === w.at ? { ...a, rows: kept } : a)) }, { select: selected });
  };
  /** Steps that weren't possible aren't in the battle, so changing its steps leaves them out. */
  const dropped = () => (impossible > 0 ? `${count(impossible, "step")} that ${impossible === 1 ? "wasn't" : "weren't"} possible here ${impossible === 1 ? "is" : "are"} left out now. Undo brings ${impossible === 1 ? "it" : "them"} back.` : "");
  /** Plays the attack again with changed steps. Refused when one of them would stop working. */
  function edit(next: RotationStep[], select: number | null, rows?: number[] | null): boolean {
    if (!kit || !session) return false;
    const all = [...next, ...leftOver], result = replayRotation(kit.engine, rewindSession(session), all);
    const broken = result.steps.findIndex((s, i) => i < next.length && s.status === "skipped" && !s.over);
    if (broken >= 0) { setError(`Not changed, because step ${broken + 1} (${next[broken]!.label}) wouldn't work: ${result.steps[broken]!.notes.at(-1)}`); return false; }
    const length = result.session.history.length, over = result.steps.filter((s) => s.over).length;
    update(result.session, { select: select !== null && select < length ? select : null, rows: rows && rows.filter((s) => s < length), plan: planAfter(result.session, all, result.steps),
      note: [dropped(), over > leftOver.length ? `Every enemy is down before the last ${count(over, "step")}, so ${over === 1 ? "it isn't" : "they aren't"} needed here.` : ""].filter(Boolean).join(" ") });
    return true;
  }
  /** Says whether the rolls of a step brought an enemy down. */
  const decide = (step: number, enemyId: string, down: boolean) =>
    edit(steps.map((s, i) => (i === step && s.kind === "action" ? { ...s, selected: withFaintPick(s.selected, enemyId, down) } : s)), selected);
  /** Moves a step to another place or row. Only the rows change when the order stays the same. */
  function moveTo(step: number, to: Place) {
    if (!session || !current) return;
    const moved = moveStep(current.rows ?? ruleOf(session).starts, steps.length, step, to);
    if (moved.order.every((s, i) => s === i)) setRows(moved.starts);
    else edit(moved.order.map((i) => steps[i]!), selected === null ? null : moved.order.indexOf(selected), moved.starts);
    return moved.order.indexOf(step);
  }
  const act = (action: SessionAction) => void run(() => {
    if (!kit || !session) return;
    const ready = withGauge(kit.engine, session, action), next = kit.engine.commitAction(ready.session, ready.preview, { selected: kit.engine.defaultSelection(ready.preview) });
    update(settleTurn(next, left).session, { note: dropped() });
  });
  /** The same from the phone's battle screen, which can be at an earlier moment: `base` is the battle after its first `at` steps. */
  function playAt(base: BattleSession, at: number, action: SessionAction, keep: boolean): boolean {
    if (!kit || !session) return false;
    if (at === session.history.length) { act(action); return true; }
    try { return edit([...steps.slice(0, at), stepOf(kit.engine, base, action, healthAtEnd(base)), ...(keep ? steps.slice(at) : [])], null); } catch (e) { setError(message(e)); return false; }
  }
  const event = (make: (s: BattleSession) => BattleSession) => void run(() => { if (session) update(make(session), { select: selected, note: dropped() }); });

  /* ---------- attacks in a row ---------- */
  function rechained(w: RotationWork, list: ChainAttack[], to: number, note = "") {
    // A chain made from a single rotation is a new one: saving it must not replace that rotation.
    const single = w.attacks.length < 2;
    put({ ...w, attacks: list, at: to, name: chainName(w.name, list.map((a) => a.tickets)), ...(single ? { asNew: true, shared: null } : {}) }, { note });
  }
  /** One more attack on what the last one left; `teamId` null = the same team with the same builds. */
  const addAttack = ({ teamId, tickets, cheer, builds }: NewAttack) => run(async () => {
    const w = now.current.work!, last = w.attacks.at(-1)!, on = fieldOn(w.circuit), { opponentCount } = last.session.context;
    const { cheer: _, ...lasting } = notAboutMoves(onlyLasting(w.attacks[0]!.enemySetup ?? {})), enemySetup = { ...lasting, ...(cheer ? { cheer } : {}) };
    const team = teamId ? templates.find((t) => t.id === teamId) : null;
    let started: Pick<ChainAttack, "session" | "details">;
    if (team) {
      const full = await Promise.all(team.slots.map((s) => maxSlot(w.kit, s.pairId, label(s.pairId), access)));
      const { session: fresh, setup: _setup, gear: _gear, gearChoice: _choice, defaultGear: _default, attackTypeId: _type, ...details } = await startAtMax(w.kit, full, team, enemySetup, tickets, { ...contextOn(w.circuit), leaderType: attackType }, opponentCount, last.session);
      started = { session: fresh, details };
    } else started = startAfter(w.kit, last.session.builds, last.session.builds.map((b) => label(b.pair.trackerPairId)), on, { tickets, setup: enemySetup }, last.session);
    rechained(w, [...w.attacks, { ...started, plan: [], tickets, teamId: team?.id ?? last.teamId, enemySetup, rows: null, gear: team ? null : last.gear, followsGym: team ? {} : last.followsGym }], w.attacks.length);
    live.reset(); setTab("edit"); setGridOf(builds ? (team?.slots[0]?.pairId ?? last.session.builds[0]!.pair.trackerPairId) : null);
  });
  const removeAttack = () => void run(() => {
    const w = now.current.work!;
    rechained(w, relink(w.kit, w.attacks.filter((_, i) => i !== w.at), w.at - 1, fieldOn(w.circuit)).attacks, w.at - 1);
    live.reset();
  });

  /* ---------- saving ---------- */
  /** Linked guests only save over what is theirs. */
  const mine = guestId !== null && source?.guestId === guestId, canReplace = guestId === null || !line || Boolean(work?.asNew) || mine;
  const [estimatePlan, setEstimatePlan] = useState<{ text: string; changed: boolean } | null>(null);
  async function store(copy: boolean): Promise<string> {
    if (!(await live.flush())) throw new Error(live.problems.join(" "));
    const w = now.current.work!, own = copy || w.asNew;
    // Two of the same name couldn't be told apart in the list.
    const name = copy && !w.asNew && w.name === (saved?.name || entry?.name) ? copyName(w.name) : w.name, into = own ? null : line, shared = dc ? dcShared(name, leader!.weaknessType, w.shared?.note) : own ? null : w.shared;
    const id = await saveSimulation(recordOfAttacks(w.kit, w.attacks, { challengeId: challenge.id, slot, circuit: w.circuit, name, found: w.found, line: into, from: w.from, shared }));
    dropDraft(challenge.id, now.current.home);
    const next = into ?? `saved:${id}`;
    now.current.home = next; now.current.loaded = { id, access };
    const { variantOf, ...kept } = w;
    setPast([]); show({ ...kept, name, asNew: false, shared, imported: false }, false); setNotice(own ? `Saved as "${name}".` : "Saved.");
    await onSaved(next, variantOf);
    return id;
  }
  /** As a rotation of its own, made for enemies as this attempt meets them. */
  const saveApart = () => void run(async () => {
    setError("");
    if (!(await live.flush())) throw new Error(live.problems.join(" "));
    const name = now.current.work!.name === chain!.name && !chain!.fresh ? copyName(chain!.name) : now.current.work!.name;
    const w = now.current.work!, [a] = w.attacks, met = a!.session.initialEnemies[0]!, type = a!.session.context.weaknessTypeId, breaks = breaksOn({ battle: a!.session.initialBattle }, met.id);
    const setup: EnemySetupState = { ...a!.enemySetup, defenseRank: Math.min(0, met.defenseRank), specialDefenseRank: Math.min(0, met.specialDefenseRank), rebuffRanks: Math.min(3, Math.max(0, -(met.typeRebuffRanks[type] ?? 0))), ...(met.conditions.length ? { conditions: [...met.conditions] } : {}), ...(breaks.length ? { breaks } : {}) };
    const alone = await withBuilds(w.kit, [{ ...a!, after: null, enemySetup: setup }], 0, NO_DRAFT, fieldOn(w.circuit), gearContext);
    const id = await saveSimulation(recordOfAttacks(w.kit, alone, { challengeId: challenge.id, slot, circuit: w.circuit, name, found: w.found, line: null, shared: null }));
    now.current.changed = false;
    await onSaved(`saved:${id}`);
    chain!.onRotation(id); onClose();
  });
  const save = (copy: boolean) => void run(async () => { setError(""); await store(copy); });
  const discard = () => { if (!window.confirm("Discard the unsaved changes?")) return; if (!chain) dropDraft(challenge.id, now.current.home); now.current.changed = false; if (line || chain) void load(false); else { show(null, false); setPast([]); } };
  const [copied, setCopied] = useState<"link" | "text" | null>(null);
  const copyOut = (what: "link" | "text") => void run(async () => {
    await navigator.clipboard.writeText(what === "link" ? rotationLink(saved!.id, dc ? { tool: "dc" } : { plan: challenge.id, tool: "rotations" }) : rotationText(viewOf(kit!, current!), (id) => catalog.byId.get(id)?.trainerName ?? id));
    setCopied(what);
    window.setTimeout(() => setCopied(null), 2000);
  });
  function download() {
    const { session: s, enemySetup, rows, gear } = attacks[0]!, a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(rotationReference(kit!, s, enemySetup, { found: work!.found, rows: rows ?? undefined, gear }), null, 2)], { type: "application/json" }));
    a.download = `${(work!.name || "rotation").replace(/[^\w.-]+/g, "_")}.battle-reference.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  const importFile = (file: File, name: string) => void run(async () => {
    const raw: unknown = JSON.parse(await file.text()), stored = readRotationStart(raw), recipe = readRecipe((raw as { gvgplanner?: unknown } | null)?.gvgplanner);
    const [s, k] = await Promise.all([sessionFromReference(raw), loadBattleKit()]), own = rotationSteps(s);
    // Enemies it brings down leave the field, also in a file from before that was counted.
    const again = own.some((x) => x.kind === "unsupported") ? null : replayRotation(k.engine, rewindSession(s), own), whole = again && !again.steps.some((x) => x.status === "skipped" && !x.over) ? again.session : s;
    begin({ kit: k, attacks: [{ session: whole, plan: rotationSteps(whole), tickets: 1, teamId: null, enemySetup: stored?.enemySetup ?? null, details: null, rows: recipe?.rows ?? null, gear: recipe?.gear }], at: 0, circuit, name, asNew: true, shared: null, found: false, imported: !stored });
  });
  function begin(next: RotationWork) { now.current.home = null; now.current.loaded = { id: null, access }; setPast([]); show(next, false); setTab("edit"); setSelected(null); setNotice(""); setError(""); setSetupOn(null); setGridOf(null); }
  /** One new rotation is kept at a time. */
  const start = (next: RotationWork) => { if (!readDraft(challenge.id, null) || window.confirm("You have a new rotation that isn't saved yet. Start another one and lose it?")) { dropDraft(challenge.id, null); begin(next); } };

  const { whole } = chain ?? {};
  /** After what is typed in a grid and what was changed last is in the whole rotation. */
  const saveWhole = (how: "onSave" | "onCopy") => void run(async () => { setError(""); if (!(await live.flush())) throw new Error(live.problems.join(" ")); persist(); await whole![how]!(); });
  const ownAttack = (own: NextAttack, isNew: boolean): FirstAttack => ({ tickets: own.tickets, team: own.builds.map((b) => b.pairId), play: { ...(line && !isNew ? { rotation: line, version: saved!.id } : {}), own, cheer: Boolean(own.enemySetup.cheer) } });
  /** One more attack after what is open, saved or not. */
  const goOn = () => leave(() => {
    const w = now.current.work!, unsaved = now.current.changed || !line;
    const attacksNow = unsaved ? [ownAttack(recipeAsAttack(w), Boolean(w.asNew))]
      : runs.map((r): FirstAttack => ({ tickets: r.tickets, team: [...r.pairIds], play: { rotation: r.key, version: r.saved.id } }));
    if (unsaved) { now.current.changed = false; dropDraft(challenge.id, now.current.home); }
    onAttacks!(w.name, w.circuit, attacksNow);
  });

  /* ---------- variants ---------- */
  const variantId = !line || work?.asNew ? null : entry!.id, inSet = !chain && variantsOf ? (variantId ? variantsOf(variantId) : work?.variantOf ? variantsOf(work.variantOf) : null) : null;
  /** The same moves for other levels, as a new rotation. */
  const makeVariant = !inSet || !onVariant || !field || !editable || work?.imported ? null : (levels: Levels) => leave(() => {
    const w = now.current.work!, [first] = w.attacks, pairs = new Map(w.attacks.flatMap((a) => a.session.builds.map((b) => [b.pair.trackerPairId, b.pair] as const)));
    const recipe = recipeAtLevels(recipeOfAttacks(w.kit, w.attacks, { found: w.found }).recipe, levels, (id) => pairs.get(id) as unknown as GridPair | undefined);
    const opened = onVariant({ name: variantName(entry?.name ?? w.name, [...levelsOf(attacksOf(recipe)).values()]), slot, circuit: w.circuit, tickets: first!.tickets, teamId: first!.teamId, recipe, at: w.at, opponentCount: first!.session.context.opponentCount, base: null, asNew: true, variantOf: inSet.base });
    // Closing this one mustn't keep it over the new one.
    if (opened && now.current.home === null) now.current.changed = false;
  });
  /* ---------- the other mode ---------- */
  const otherTarget = useMemo(() => (chain || !otherMode ? null : otherMode.target(attackType)), [otherMode, attackType, chain === undefined]);
  /** Attacks in a row don't exist in the Damage Challenge. */
  const comparesModes = attacks.length === 1 && playable && !chained && !work?.imported && steps.length > 0;
  const counterparts = useMemo(() => (line && otherMode ? otherMode.counterparts(line) : []), [line, otherMode]);
  /** The same moves started as the other mode starts them, as a new rotation. */
  function makeOther(attack: ChainAttack, c: number) {
    const w = now.current.work!, type = attackType, name = w.name.replace(/ · (C\d+|DC)$/, "").slice(0, 74), to = otherTarget!;
    const { recipe } = recipeOfAttacks(w.kit, [{ ...attack, enemySetup: to.dc ? dcSetup(attack.enemySetup ?? {}) : attack.enemySetup }], { found: w.found, ...(line && !w.asNew ? { from: line } : {}), shared: to.dc ? dcShared(name, type) : null });
    otherMode!.onMake!({ name: `${name} · ${to.dc ? "DC" : `C${c}`}`, slot: to.slot, circuit: c, tickets: DC_TICKETS, teamId: attack.teamId, recipe, at: 0, opponentCount: attack.session.context.opponentCount, base: null, asNew: true });
  }
  const levelPairs = [...levelsOf(attacks.map((a) => ({ builds: a.session.builds.map((b) => ({ pairId: b.pair.trackerPairId, moveLevel: b.moveLevel, gridCellIds: [], luckySkillId: null, ...(a.levels?.[b.pair.trackerPairId] ? { at: a.levels[b.pair.trackerPairId] } : {}) })) })))].map(([id, level]) => ({ id, level }));
  /** The open attack to compare with others. The same object until its moves, builds or tickets change. */
  const comparable = !rivals || chain || chained || !work || work.imported || !steps.length ? null
    : JSON.stringify(line && !work.asNew && !changed ? { tickets: runs[0]!.tickets, team: [...runs[0]!.pairIds], play: { rotation: line, version: saved!.id } } : ownAttack(recipeAsAttack(work), Boolean(work.asNew)));
  const nowAttack = useMemo(() => (comparable ? JSON.parse(comparable) as FirstAttack : null), [comparable]);
  const rivalsNow = (onOpen: (() => void) | null) => rivals!(nowAttack!, { id: variantId, line: work?.asNew ? null : line, levels: new Map(levelPairs.map((p) => [p.id, p.level])), onOpen }, leave);
  const ownLevels = session && levelText(session.builds.map((b) => current?.levels?.[b.pair.trackerPairId] ?? null));

  /* ---------- the Timeline ---------- */
  const view = useMemo(() => (kit && current && tab === "timeline" ? viewOf(kit, current) : null), [kit, current, tab]);
  /** The same steps on enemies nobody attacked before; only for a single attack that is made for prepared ones. */
  const [fresh, setFresh] = useState<{ of: ChainAttack; view: AttackView; outcome: StageOutcome } | null>(null);
  /** The Move Breaks somebody still has when the open attack ends. */
  const breaksLeft = session ? MOVE_BREAKS.filter((b) => session.enemies.some((e) => !e.fainted && breaksOn(session, e.id).includes(b))).map(breakName).join(" and ") : "";
  /** The enemies (0 = center) that have a Move Break at some point of the open attack, or are set to keep theirs. */
  const broken = session ? session.enemies.flatMap((e, i) => (current?.enemySetup?.breakByHand?.includes(i) || [session.initialBattle, ...session.history.map((t) => t.after)].some((battle) => breaksOn({ battle }, e.id).length) ? [i] : [])) : [];
  /** Weather a pair puts up in the open attack; it can be there only to end the boss's own. */
  const ownWeather = session?.history.some((t) => weatherSet(t)) ?? false;
  const repeated = work?.shared?.run === "next", prepared = Boolean(current?.enemySetup && attacks.length === 1 && playable && !repeated && isPrepared(current.enemySetup));
  useEffect(() => {
    if (!prepared || tab !== "timeline" || !kit || !current || !field || fresh?.of === current) return;
    let stale = false;
    withBuilds(kit, [{ ...current, enemySetup: withoutSetup(current.enemySetup!) }], 0, NO_DRAFT, field, gearContext).then(([a]) => { if (!stale) setFresh({ of: current, view: viewOf(kit, a!), outcome: outcomeOf(kit, [a!], field).outcome }); }, (e) => { if (!stale) setError(message(e)); });
    return () => { stale = true; };
  }, [prepared, tab, kit, current, field, gearContext]);
  const unprepared = prepared && fresh?.of === current ? fresh.view : null;
  /** null = whichever does more. */
  const [setupOn, setSetupOn] = useState<boolean | null>(null);
  const looksPrepared = !unprepared || !view || (setupOn ?? setupPays({ total: view.total, fresh: unprepared })), looked = looksPrepared ? view : unprepared;
  const notes = view && current ? runNotes({ ...view, enemySetup: current.enemySetup ?? {}, fresh: unprepared }, leader?.weaknessType ?? "", repeated) : null;

  /** From a move in one view to the same in the other. */
  const [jump, setJump] = useState<{ step: number; to: Tab } | null>(null);
  const goTo = (to: Tab, turn: number) => {
    setTab(to);
    if (to === "edit") { setSelected(turn); setJump({ step: turn, to }); }
    else { setSetupOn(true); setJump({ step: viewOf(kit!, current!).steps.findIndex((s) => s.turn === turn), to }); }
  };
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (jump) dialog.current?.querySelector(jump.to === "edit" ? `[data-step="${jump.step}"]` : `#tl-step-${jump.step}`)?.scrollIntoView({ block: "center" }); }, [jump]);
  useEffect(() => { if (dialog.current && !dialog.current.open) { dialog.current.showModal(); dialog.current.focus(); } }, []);

  /* ---------- its damage ---------- */
  const dealt = useMemo(() => (session ? damageDealt(session) : null), [session]), health = useMemo(() => (session ? healthOf(session) : []), [session]);
  const left = session ? health.at(-1)?.health ?? startHealth(session) : [];
  /** Enemies the last step may have brought down, until someone says how to count it. */
  const undecided = editable ? health.at(-1)?.calls.filter((c) => isGamble(c) && !c.picked) ?? [] : [];
  const { outcome } = useMemo(() => outcomeOf(kit!, attacks, field), [kit, work?.attacks, field]);
  const total = useMemo(() => attacks.reduce((s, a) => s + damageOfAttack(a.session), 0), [work?.attacks]);
  const savedRuns = runs.map(base), savedTotal = savedRuns.length && savedRuns.every(isRun) ? savedRuns.reduce((s, r) => s + damageOfAttack(r.session), 0) : null;
  const more = changed && savedTotal && circuit === work?.circuit ? total / savedTotal - 1 : 0;
  const rotation = useMemo(() => (session ? rotationOf(session, label) : null), [session, catalog]);
  const centerHp = (c: number) => (exported && fieldIn(exported, slot, c)?.center.hp) || 0;
  /** The first circuit whose enemies have more HP. */
  const tougher = work && circuits.find((c) => c > work.circuit && centerHp(c) > centerHp(work.circuit));
  const team = current ? templates.find((t) => t.id === current.teamId) ?? null : null;
  const recorded = team && current ? teamDamage(team, setup.cells, setup.earlier)[current.tickets] : undefined;
  const calculated = team && work && current ? setup.calculated.find((c) => c.teamId === team.id && c.leaderSlot === slot && c.circuit === work.circuit && c.tickets === current.tickets) : undefined;
  const unitDamage = useMemo(() => (session ? simulationUnitDamage(enemiesDealt(session)) : null), [session]);
  /** An attack without moves can't be saved. */
  const unfinished = attacks.some((a) => !a.session.history.length), last = at === attacks.length - 1;

  const tabButton = (key: Tab, text: string, short = text) => <button type="button" role="tab" aria-label={text} aria-selected={tab === key} className={`tab-button ${tab === key ? "active" : ""}`} onClick={() => { if (tab !== key) leave(() => { setTab(key); setJump(null); }); }}>{phone ? short : text}</button>;
  const close = () => {
    if (work?.imported && changed && !window.confirm("Close this battle file without saving it?")) return;
    leave(onClose);
  };

  const phone = usePhone();
  const nameInput = (w: RotationWork, title?: string) => <input aria-label="Rotation name" value={whole ? whole.name : w.name} placeholder={whole?.title} maxLength={80} title={title}
    onChange={(e) => (whole ? whole.onName(e.target.value) : put({ ...w, name: e.target.value }, { typing: true, view: Boolean(chain) }))} />;
  const canSave = !readOnly && !unfinished && live.problems.length === 0;
  /** Parts that the page and the phone's battle screen both have. */
  const pieces = work && kit && session && current && rotation ? (() => {
    const madeFor = !chain && line && !work.asNew && saved && saved.circuit !== work.circuit ? saved.circuit : null;
    const settings = (<>
      <div className="damage-controls">
        {whole?.settings(leave)}
        {!chain && !dc && <label className="field"><span>Circuit</span>
          <select value={work.circuit} disabled={busy || !playable} onChange={(e) => void toCircuit(Number(e.target.value))}>{(circuits.includes(work.circuit) ? circuits : [work.circuit, ...circuits]).map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>}
        {!dc && <><label className="field"><span>Tickets</span>
          <select value={current.tickets} disabled={busy || !playable} onChange={(e) => { const tickets = Number(e.target.value) as TicketCount; void change((a, i) => (i === at ? { ...a, tickets } : a), attacks.length > 1 ? chainName(work.name, attacks.map((a, i) => (i === at ? tickets : a.tickets))) : undefined); }}>{[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label className="field"><span>Cheer</span>
          <select value={current.enemySetup?.cheer ? "1" : "0"} disabled={busy || !playable} onChange={(e) => void change((a, i) => (i === at ? withSetup({ cheer: e.target.value === "1" })(a) : a))}><option value="0">None</option><option value="1">+50% power</option></select></label>
        <label className="field parameter-field"><span>Parameter</span>
          <select title="The rule this battle has" value={current.enemySetup?.parameter ?? ""} disabled={busy || !playable} onChange={(e) => void change(withSetup({ parameter: e.target.value || undefined }))}><ParameterOptions rule={battle?.rule ?? null} choices={parameters} /></select></label></>}
        {!repeated && !dc && (breaksLeft || current.enemySetup?.breakOver) && <label className="field"><span>{breaksLeft || "Break"} at the end</span>
          <select title="What the next attack starts with. A Break ends by itself after two moves of its enemy; choose this if they were all gone sooner" value={current.enemySetup?.breakOver ? "over" : "stays"} disabled={busy || !playable} onChange={(e) => void change((a, i) => (i === at ? withSetup({ breakOver: e.target.value === "over" || undefined })(a) : a))}><option value="stays">Stays</option><option value="over">Has run out</option></select></label>}
        {!repeated && broken.map((i) => <label key={i} className="field"><span>Break on {session.enemies[i]!.label.toLowerCase()}</span>
          <select title="It ends after two moves of this enemy. If it stayed longer in the battle, let it stay. The × on the enemy's Break ends it" value={current.enemySetup?.breakByHand?.includes(i) ? "hand" : "auto"} disabled={busy || !playable} onChange={(e) => { const hand = e.target.value === "hand"; void change((a, n) => (n === at ? withSetup({ breakByHand: [0, 1, 2].filter((x) => (x === i ? hand : a.enemySetup?.breakByHand?.includes(x))) })(a) : a)); }}><option value="auto">Ends after 2 moves</option><option value="hand">Stays until I end it</option></select></label>)}
        {!repeated && (ownWeather || current.enemySetup?.weatherOff) && <label className="field"><span>Weather</span>
          <select title="Weather that is only there to end the boss's own doesn't count for damage. The hits have to wait until it is gone" value={current.enemySetup?.weatherOff ? "off" : "counts"} disabled={busy || !playable} onChange={(e) => void change((a, i) => (i === at ? withSetup({ weatherOff: e.target.value === "off" || undefined })(a) : a))}><option value="counts">Counts</option><option value="off">Wears off</option></select></label>}
      </div>
      {madeFor !== null && !dc && <p className="helper">{work.shared ? `For any circuit, listed with its damage on C${madeFor}.${changed ? ` Save lists it with C${work.circuit}.` : ""}` : changed ? `Made for C${madeFor}. Save makes it one for C${work.circuit}.` : `Made for C${madeFor}, only looked at on C${work.circuit}.`}{" "}
        {!work.shared && !changed && !readOnly && canReplace && <button type="button" className="ghost-button" disabled={busy || !playable} onClick={() => put({ ...work, name: work.name.replace(` · C${madeFor}`, ` · C${work.circuit}`) })}>Make it one for C{work.circuit}</button>}</p>}
    </>);
    const runTabs = entry && entry.runs.length > 1 && !chained && (
      <div className="tab-row" role="tablist" aria-label="Run">
        {entry.runs.map((r) => <button key={r.key} type="button" role="tab" aria-selected={r === source} className={`tab-button ${r === source ? "active" : ""}`} onClick={() => { if (r !== source) leave(() => onLine(r.key)); }}>{r.label}</button>)}
        <Verdict entry={entry} result={base} />
      </div>
    );
    const list = whole ? whole.attacks(leave) : attacks.length > 1 && (
      <ol className="chain" aria-label="Attacks">
        {attacks.map((a, i) => (
          <li key={i}><button type="button" aria-current={i === at ? "step" : undefined} onClick={() => { if (i !== at) leave(() => { put({ ...now.current.work!, at: i }, { view: true }); setGridOf(null); }); }}>
            <TeamPreview team={a.session.builds.map((b) => b.pair.trackerPairId)} catalog={catalog} />
            <span><strong>Attack {i + 1}</strong><small>{count(a.tickets, "ticket")}</small></span>
            <span className="num">{a.session.history.length ? formatDamage(damageOfAttack(a.session)) : "No moves yet"}</span>
          </button></li>
        ))}
      </ol>
    );
    const stage = whole ? tab !== "players" && whole.result(leave) : tab !== "players" && tab !== "rivals" && (attacks.length > 1 || session.history.length > 0) && (tab === "edit" || looksPrepared) && !dc && (
      <section className={`stage-outcome ${repeated ? "" : outcome.kind}`} aria-label="Does the stage fall?">
        {repeated ? <p>The enemies are at full health here, so the damage of the run before isn't taken off.</p>
          : <p role="status"><strong>{outcomeText(outcome, attacks.length)}{prepared ? " after the setup run" : ""}</strong>{[luckNote(outcome), outcome.kind === "stands" ? leftText(healthAtEnd(attacks.at(-1)!.session)) : ""].filter(Boolean).map((t) => <small key={t}>{t}.</small>)}</p>}
        <div className="button-row">
          {onAttacks && playable && !repeated && (attacks.length === 1 ? <button className="ghost-button" type="button" disabled={busy || unfinished} onClick={goOn}>Add an attack after it</button>
            : chained && <button className="ghost-button" type="button" disabled={busy || changed} title={changed ? "Save your changes first" : "Makes a new rotation of them, where each can be swapped, reordered or given to a player"} onClick={goOn}>Rebuild with separate attacks</button>)}
          {attacks.length > 1 && last && playable && outcome.kind !== "falls" && !adding && <button className="ghost-button" type="button" disabled={busy || !session.history.length || undecided.length > 0} title={undecided.length ? "First say how to count the enemy that may be down" : ""} onClick={() => leave(() => setAdding(true))}>Next attack</button>}
          {at > 0 && tab === "edit" && <button className="ghost-button" type="button" disabled={busy} onClick={removeAttack}>Remove attack {at + 1}</button>}
        </div>
        {field && editable && !chain && !repeated && outcome.kind !== "unknown" && attacks.every((x) => x.plan.length) && (
          // Next to the moves it would push them off the screen, and work itself out again after every change.
          <details className="stage-check" key={tab} open={tab === "timeline" || checking} onToggle={(e) => { if (tab === "edit") setChecking(e.currentTarget.open); }}>
            <summary>Gear needed, or played by one of the players</summary>
            {(tab === "timeline" || checking) && <ChainCheck kit={kit} attacks={attacks} field={field} delaySync leaderType={attackType} teams={templates} members={members} access={access} catalog={catalog} />}
          </details>
        )}
        {adding && <NextAttackForm number={attacks.length + 1} teams={attackTeams} cheer={Boolean(current.enemySetup?.cheer)} busy={busy} onStart={(a) => void addAttack(a)} onCancel={() => setAdding(false)} />}
      </section>
    );
    const question = undecided.map((c) => <FaintChoice key={c.enemyId} call={c} onPick={(down) => decide(steps.length - 1, c.enemyId, down)} />);
    const over = allDown(session) && !undecided.length && <div className="faint-choice"><p>Every enemy of C{work.circuit} is down, so no more moves or syncs can be added.</p>
      {tougher && playable && !chain && <button type="button" className="ghost-button" disabled={busy} onClick={() => void toCircuit(tougher)}>Go on at C{tougher}, where they have more HP</button>}</div>;
    const grid = gridOf && <PairGrid key={gridOf} live={live} pairId={gridOf} name={work.name} isAdmin={isAdmin} catalog={catalog} onOpenBuild={props.onOpenBuild} onClose={() => setGridOf(null)} />;
    const stepList = (
      <section className="rot-steps" aria-label="Steps">
        <h3 className="rot-heading">Steps</h3>
        {!steps.length && <RotationFinder key={`${at}-${current.tickets}`} session={session} tickets={current.tickets} onFound={(order) => void run(() => {
          const result = replayRotation(kit.engine, session, order), broken = result.steps.findIndex((s) => s.status === "skipped" && !s.over);
          if (broken >= 0) throw new Error(`The rotation found doesn't work with these builds. Step ${broken + 1}, ${order[broken]!.label}: ${result.steps[broken]!.notes.at(-1)}`);
          update(result.session, { patch: { found: true } });
        })} onError={setError} />}
        <StepRows health={health} session={session} steps={steps} rows={current.rows} catalog={catalog} selected={selected} editable={editable} onSelect={setSelected} onMove={moveTo} onRows={setRows}
          onEnemyMove={playable && !busy ? (turn, move) => void change((a, i) => (i === at ? withSetup({ enemyMoves: withEnemyMove(a.enemySetup?.enemyMoves, turn, move) })(a) : a)) : null}
          details={(i) => <StepDetails key={i} session={session} kit={kit} steps={steps} index={i} developer={developer} onEdit={edit} calls={i === steps.length - 1 && undecided.length ? [] : health[i]?.calls ?? []} onFaint={(id, down) => decide(i, id, down)} onShow={() => goTo("timeline", i)} />} />
        {leftOver.length > 0 && <p className="helper">Then, not needed on C{work.circuit} because every enemy is down: {leftOver.map((s) => s.label.replace(/ → .*$/, "")).join(", ")}. {leftOver.length === 1 ? "It stays" : "They stay"} in the rotation.{" "}
          <button type="button" className="link-button" onClick={() => update(session, { plan: steps, select: selected })}>Leave {leftOver.length === 1 ? "it" : "them"} out</button></p>}
        {impossible > 0 && <p className="helper">{count(impossible, "step")} {impossible === 1 ? "isn't" : "aren't"} possible here and {impossible === 1 ? "isn't" : "aren't"} listed. The Timeline shows which.</p>}
      </section>
    );
    const footer = (
      <footer className="rotation-window-more">
        <div className="button-row">
          {current.plan.length > 0 && editable && <button className="ghost-button" type="button" onClick={() => copyOut("text")}>{copied === "text" ? "Text copied" : "Copy as text"}</button>}
          {saved && <button className="ghost-button" type="button" title={changed ? "Opens the saved version, without your changes" : ""} onClick={() => copyOut("link")}>{copied === "link" ? "Link copied" : "Copy link"}</button>}
          {changed && !whole && <button className="ghost-button" type="button" disabled={busy} onClick={discard}>Discard changes</button>}
          {developer && attacks.length === 1 && <button className="ghost-button" type="button" onClick={download}>Export battle file</button>}
          {source && isAdmin && source.versions.length > 1 && <button className="ghost-button danger" type="button" disabled={busy} onClick={() => {
            if (window.confirm(`Delete the newest version of "${source.saved.name || entry!.name}"? The one before it comes back.`)) void run(() => onDelete([source.saved], false));
          }}>Go back to the version before</button>}
          {source && !readOnly && (isAdmin || mine) && <button className="ghost-button danger" type="button" disabled={busy} onClick={() => {
            if (!window.confirm(`Delete "${source.saved.name || entry!.name}"${source.versions.length > 1 ? " and its older versions" : ""}${source.shared && !dc ? " for every leader and Gym Battle" : ""}?`)) return;
            void run(async () => { now.current.changed = false; dropDraft(challenge.id, now.current.home); await onDelete(source.versions, true); });
          }}>Delete</button>}
        </div>
        {whole?.footer(leave)}
        {folders}
        {reports}
        {!chain && !dc && (developer || recorded || calculated) && team && attacks.length === 1 && unitDamage && (
          <details className="rot-more">
            <summary>Recorded damage</summary>
            <RecordedVsCalculated tickets={current.tickets} recorded={recorded} calculated={calculated} />
            {isAdmin && (!estimatePlan
              ? <button className="ghost-button" type="button" disabled={!session.history.length || busy} onClick={() =>
                  setEstimatePlan(estimateChange(`${team.name}, C${work.circuit}, ${count(current.tickets, "ticket")}`, calculated ? { center: calculated.center, side: calculated.side } : null, unitDamage))}>Use as calculated estimate…</button>
              : <>
                  <p className="helper">{estimatePlan.text}{(changed || !saved) && " The rotation is saved along with it."}</p>
                  <div className="button-row">
                    <button className="primary-button" type="button" disabled={!estimatePlan.changed || busy} onClick={() => void run(async () => {
                      await saveCalculatedEstimate({ teamId: team.id, challengeId: challenge.id, leaderSlot: slot, circuit: work.circuit, tickets: current.tickets }, unitDamage, changed || !saved ? await store(false) : saved.id);
                      setEstimatePlan(null);
                      await setup.onEstimatesChanged();
                    })}>Apply</button>
                    <button className="ghost-button" type="button" onClick={() => setEstimatePlan(null)}>Cancel</button>
                  </div>
                </>)}
          </details>
        )}
        {developer && (
          <details className="rot-more">
            <summary>How this was calculated</summary>
            {current.details && <ProtectionList protections={current.details.protections} />}
            <ul>{current.details ? current.details.assumptions.map((a, i) => <li key={i}>{a}</li>) : <li>Opened battle: builds and the starting state come from the file.</li>}</ul>
            <small className="muted-text">BattlePlanner data {kit.manifest.dataVersion}{kit.manifest.battlePlannerCommit ? ` (${kit.manifest.battlePlannerCommit})` : ""}, game data {kit.manifest.gameDataVersion ?? "?"}.</small>
          </details>
        )}
      </footer>
    );
    return { settings, runTabs, list, stage, question, over, grid, stepList, footer };
  })() : null;

  if (phone && tab === "edit" && work && kit && session && current && pieces) return (
    <dialog ref={dialog} className="rotation-window" tabIndex={-1} aria-label={work.name || "New rotation"} onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); close(); }}>
      <BattleScreen key={`${line}${at}`} session={session} kit={kit} catalog={catalog} label={label} busy={busy} fixed={!editable} rows={current.rows} start={jump?.to === "edit" ? jump.step : null}
        title={whole?.title ?? (work.name || "New rotation")} facts={[leader?.leaderName, ...(dc ? [leader?.weaknessType] : [`C${work.circuit}`, count(current.tickets, "ticket")]), whole ? `attack ${chain!.number}` : attacks.length > 1 ? `attack ${at + 1} of ${attacks.length}` : "", (whole ? whole.changed : changed) ? "unsaved" : ""].filter(Boolean).join(" · ")}
        earlier={whole?.earlier ?? attacks.slice(0, at).reduce((s, a) => s + damageOfAttack(a.session), 0)} question={undecided.length ? pieces.question : null} notice={pieces.over || notice} error={error || (live.problems.length ? `Not counted yet: ${live.problems.join(" ")}` : "")}
        onPlay={playAt} onChance={(step, selected) => { edit(steps.map((s, i) => (i === step && s.kind === "action" ? { ...s, selected } : s)), null); }} onCut={(from) => { edit(steps.slice(0, from), null); }} onEvent={event}
        onTarget={(id) => put({ ...work, attacks: attacks.map((a, i) => (i === at ? { ...a, session: kit.engine.setTarget(session, id) } : a)) }, { view: true, select: selected })}
        onUndo={past.length || live.changed ? undo : null} onClose={close} save={whole ? whole.onSave && canSave ? { label: "Save", act: () => saveWhole("onSave") } : null : canSave && !chain && canReplace && (changed || !line) ? { label: "Save", act: () => save(false) } : null}
        pairKit={(pairId, openPanel) => <PairKit live={live} pairId={pairId} open={false} onOpen={() => { setGridOf(pairId); openPanel("gear"); }} />}
        panels={[
          { id: "steps", label: "Steps", hint: steps.length ? String(steps.length) : "Find a rotation", body: pieces.stepList },
          { id: "gear", label: "Gear, lucky skills and sync grids", body: <><TeamGear live={live} />{session.builds.map(({ pair: { trackerPairId: id } }) => <div key={id} className="bs-kit"><strong>{label(id)}</strong><PairKit live={live} pairId={id} open={gridOf === id} onOpen={() => setGridOf(gridOf === id ? null : id)} /></div>)}{pieces.grid}</> },
          { id: "battle", label: dc ? "Breaks and weather" : "Circuit, tickets and rules", body: <>{pieces.settings}{pieces.runTabs}{pieces.list}{pieces.stage}</> },
          { id: "more", label: "Name and more", body: <><label className="field"><span>Rotation name</span>{nameInput(work)}</label>{pieces.footer}</> },
        ]}
        actions={[
          { label: "Timeline", act: () => leave(() => { setTab("timeline"); setJump(null); }) }, ...(rivals && !chain && !chained ? [{ label: "Compare rotations", act: () => leave(() => { setTab("rivals"); setJump(null); }) }] : []), { label: "Compare players", act: () => leave(() => { setTab("players"); setJump(null); }) },
          ...(canSave && !chain && line && !work.asNew ? [{ label: "Save as copy", act: () => save(true) }] : []), ...(canSave && chain && !whole ? [{ label: "Save as a rotation", act: saveApart }] : []), ...(canSave && whole?.onCopy ? [{ label: "Save as copy", act: () => saveWhole("onCopy") }] : []),
        ]} />
    </dialog>
  );
  return (
    <dialog ref={dialog} className="rotation-window" tabIndex={-1} aria-label={whole?.title ?? (work?.name || "New rotation")} onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); close(); }}>
      <header className="rotation-window-head" data-window-head>
        {work && rotation ? (
          <>
            <TeamPreview team={rotation.pairIds} catalog={catalog} />
            <div className="rot-title">
              {nameInput(work, chain && !whole ? "Its name if you save it as a rotation" : undefined)}
              {whole ? <span>{whole.facts}</span> : <span>{leader?.leaderName} · {dc && `${leader?.weaknessType} weak · `}{formatDamage(looksPrepared || tab !== "timeline" ? total : unprepared!.total)} in all{" "}
                {chain && <>· <strong>Attempt {chain.number} on C{work.circuit}</strong></>}{" "}
                {Math.abs(more) >= 0.0005 && <strong className={more > 0 ? "ok-text" : "rot-bad"}>{more > 0 ? "+" : "−"}{Math.abs(more * 100).toFixed(1)}% vs. saved</strong>}
                {" "}{changed && <span className="badge unsaved">{chain ? "Changed for this battle" : "Unsaved changes"}</span>} <GuestBadge name={source?.guestName ?? null} /> {entry && <NeutralNote entry={entry} leaderType={leader?.weaknessType ?? ""} />}</span>}
            </div>
          </>
        ) : <h3 className="rot-title">{whole?.title ?? entry?.name ?? "New rotation"}</h3>}
        <div className="button-row">
          {work && <button className="ghost-button" type="button" disabled={busy || (!past.length && !live.changed)} onClick={undo}>Undo</button>}
          {work && whole?.onSave && <button className="primary-button" type="button" disabled={busy || !canSave} onClick={() => saveWhole("onSave")}>{whole.isNew ? "Save as new" : "Save"}</button>}
          {work && whole?.onCopy && <button className={whole.onSave || !whole.changed ? "ghost-button" : "primary-button"} type="button" disabled={busy || !canSave} onClick={() => saveWhole("onCopy")}>Save as copy</button>}
          {work && chain && !whole && !readOnly && <button className="ghost-button" type="button" disabled={busy || unfinished || live.problems.length > 0} onClick={saveApart}>Save as a rotation</button>}
          {work && !chain && !readOnly && canReplace && (changed || !line) && <button className="primary-button" type="button" disabled={busy || unfinished || live.problems.length > 0} onClick={() => save(false)}>{work.asNew ? "Save as new" : "Save"}</button>}
          {work && !readOnly && line && !work.asNew && <button className={canReplace || !changed ? "ghost-button" : "primary-button"} type="button" disabled={busy || unfinished || live.problems.length > 0} onClick={() => save(true)}>Save as copy</button>}
          <button className={chain && !whole && changed ? "primary-button" : "ghost-button"} type="button" onClick={close}>{chain && !whole && changed ? "Keep changes" : "Close"}</button>
        </div>
        {work && <div className="tab-row" role="tablist">{tabButton("timeline", "Timeline")}{tabButton("edit", "Edit")}{rivals && !chain && !chained && tabButton("rivals", "Compare rotations", "Rotations")}{tabButton("players", "Compare players", "Players")}</div>}
      </header>

      <div className="rotation-window-body">
        {error && <p className="warning" role="alert">{error}</p>}
        {live.problems.length > 0 && <p className="warning" role="alert">Not counted yet: {live.problems.join(" ")}</p>}
        {notice && <p className="helper" role="status">{notice}</p>}
        {chain?.locked && <p className="helper">This is only to look at. Changes made here aren't kept.</p>}
        {!work && (line || busy || chain ? !error && <p className="helper">Working out the damage…</p> : exported && (
          <NewRotation key={slot} {...props} slot={slot} circuit={circuit} onCircuit={(c) => onSelectBattle(slot, c)} circuitCount={circuitCount} teams={leaderTeams} initialTeamId={open.line === null ? open.teamId : null}
            onBuildsChanged={setup.onBuildsChanged} onRosterChanged={setup.onRosterChanged} onLeader={(s) => onSelectBattle(s, circuit)} onStart={start} onImport={developer ? importFile : undefined} />
        ))}
        {work && kit && session && current && rotation && pieces && (
          <>
            {!readOnly && changed && line && !work.asNew && <p className="helper">{canReplace ? `Save updates "${saved!.name || entry!.name}" for the whole gym${work.shared && !dc ? ", under every leader" : ""}. Save as copy leaves it as it is.` : `Guests can't change "${saved!.name || entry!.name}", so save your changes as a copy.`}</p>}
            {whole ? whole.variants(leave) : inSet && <VariantBar id={variantId} set={inSet} newLabel={levelText(levelPairs.map((p) => p.level)) ?? fullName(levelPairs.map((p) => p.id), catalog)} pairs={levelPairs} catalog={catalog} busy={busy} go={leave} onMake={makeVariant} onError={setError} />}
            {pieces.settings}
            {pieces.runTabs}
            {pieces.list}

            {tab === "timeline" && looked && view && (
              <>
                {unprepared && <SetupChoice made={{ ...view, enemySetup: current.enemySetup! }} fresh={unprepared} chances={{ made: outcome, fresh: fresh!.outcome }} on={looksPrepared} onChange={setSetupOn} leaderType={leader?.weaknessType ?? ""} teams={gymTeams(leaderTeams)} catalog={catalog} typeCatalog={props.typeCatalog} />}
                <div className="rot-enemies">
                  {looked.health.map((e) => (
                    <article key={e.id} className="rot-enemy"><div className="rot-target"><strong>{e.label}</strong><HealthFigure enemy={e} /><HealthBar enemy={e} />{e.maxHp && <small>of {formatDamage(e.maxHp)} at the end</small>}</div></article>
                  ))}
                </div>
              </>
            )}
            {tab === "edit" && <EnemyBars health={left} session={session} kit={kit} dealt={dealt} developer={developer} onTarget={(id) => put({ ...work, attacks: attacks.map((a, i) => (i === at ? { ...a, session: kit.engine.setTarget(session, id) } : a)) }, { view: true, select: selected })} onEvent={event} />}

            {pieces.stage}

            {tab === "timeline" && otherMode && otherTarget && comparesModes && (
              <OtherMode kit={kit} attack={current} target={otherTarget} context={gearContext} counterparts={line ? counterparts.map((c) => ({ ...c, open: () => leave(c.open) })) : []} onMake={readOnly || !otherMode.onMake ? null : (a, c) => leave(() => makeOther(a, c))} />
            )}

            {(tab === "timeline" || tab === "edit") && nowAttack && rivalsNow(() => { setTab("rivals"); setJump(null); })}
            {tab === "rivals" && (nowAttack ? rivalsNow(null) : <p className="empty-state">{steps.length ? "A battle file can't be compared." : "Add some moves first."}</p>)}

            {tab === "timeline" && looked && notes && (
              <>
                <ul className="rotation-conditions">
                  {!unprepared && notes.needs.map((n) => <li key={n}>{n}.</li>)}
                  {notes.luck && <li>{notes.luck}.</li>}
                  {usedIn.length > 0 && <li>Used in the battle plan: {usedIn.join(", ")}. Saving a change changes it there too.</li>}
                  {partOf.length > 0 && <li>This shows the attack on its own. It is played in {partOf.map(({ name, open: go }, i) => <span key={name + i}>{i > 0 && ", "}<button type="button" className="link-button" onClick={() => leave(go)}>{name}</button></span>)}.</li>}
                  {chain && chain.number > 1 && <li>Starts from the HP, stat drops, rebuffs, conditions and Move Breaks that the {whole ? "attacks" : "attempts"} before it leave.</li>}
                  {at > 0 && <li>Starts from the damage, stat drops, rebuffs, conditions and Move Breaks that attack {at} leaves.</li>}
                  {unneeded(looked) > 0 && <li>Every enemy is down before the last {count(unneeded(looked), "step")}, so {unneeded(looked) === 1 ? "it isn't" : "they aren't"} counted.{looked.steps.some((s) => s.luck.some(isFaintLuck)) && ` ${unneeded(looked) === 1 ? "It still matters" : "They still matter"} when an enemy stays up longer than shown.`}</li>}
                  {work.found && <li>Found by the engine and not tried in game yet, so check that the team survives {count(usedActions(looked), "action")}.</li>}
                  {source && !changed && isEdited(source) && <li>{editedText(source.saved)}, so it can differ from what its note says.</li>}
                  {work.shared?.note && <li>{work.shared.note}</li>}
                  {(current.details?.unmodelled.length ?? 0) > 0 && <li>Some enemy effects aren't counted, so real damage may be lower.</li>}
                  {current.details?.gridProblems.map((n) => <li key={n}>{n}</li>)}
                  {session.builds.filter((b) => !b.selectedGridCellIds.length).map((b) => <li key={b.pair.id}>{label(b.pair.trackerPairId)} has no sync grid, so it counts without one.</li>)}
                </ul>
                {current.plan.length ? <RotationTimeline key={`${line}${at}${looksPrepared}${jump?.to === "timeline" ? jump.step : ""}`} run={looked} catalog={catalog} developer={developer} shown={jump?.to === "timeline" ? jump.step : null}
                  onRows={looksPrepared && editable ? (rows) => setRows(rows && rowsInBattle(rows, looked.steps.map((s) => s.turn))) : null} onEdit={looksPrepared ? (turn) => goTo("edit", turn) : null} />
                  : <p className="empty-state">No moves yet. Add some under Edit.</p>}
              </>
            )}

            {tab === "edit" && (
              <>
                {prepared && <p className="helper">Edited as after its setup run. {notes?.needs.join(". ")}</p>}
                <TeamGear live={live} />
                <div className="rot-editor">
                  <div className="rot-next">
                    {pieces.question}
                    {pieces.over}
                    {left.some((e) => e.gone > 0) && <p className="helper">Every enemy left may be down already. Add moves until they surely are, or stop here.</p>}
                    <MovePicker session={session} kit={kit} label={label} catalog={catalog} busy={busy || undecided.length > 0} onAct={act} onEvent={event}
                      builds={(pairId) => <PairKit live={live} pairId={pairId} open={gridOf === pairId} onOpen={() => setGridOf(gridOf === pairId ? null : pairId)} />} />
                    {pieces.grid}
                  </div>
                  {pieces.stepList}
                </div>
              </>
            )}

            {tab === "players" && (!steps.length ? <p className="empty-state">Add some moves first.</p>
              : work.imported || !battle || !editable ? <p className="empty-state">This battle file can't be replayed with other players' builds. Start the rotation from a saved team instead.</p>
              : <RotationCompare kit={kit} rotation={rotation} recordedName={ownLevels ? `This variant (${ownLevels})` : "Full investment"} variants={alike((whole?.variantSet ?? inSet)?.list ?? [], (whole ? whole.id : variantId) ?? (whole?.variantSet ?? inSet)?.base ?? "").filter((v) => v.id !== (whole ? whole.id : variantId)).map((v) => ({ ...v, open: () => leave(v.open) }))} onVariant={whole ? whole.onVariant && ((levels) => leave(() => whole.onVariant!(levels))) : makeVariant} battle={battle} opponentCount={session.context.opponentCount} enemySetup={current.enemySetup} after={at ? attacks[at - 1]!.session : chain?.after ?? null} tickets={current.tickets}
                  ticketTable={exported?.tickets ?? []} team={team} leaderType={attackType || null} members={members} access={access} catalog={catalog} developer={developer} />)}

            {pieces.footer}
          </>
        )}
      </div>
    </dialog>
  );
}

/** Whether an attack is still what it was; a cheer comes from another player. */
function sameMoves(a: NextAttack, b: NextAttack | null) {
  const plain = ({ enemySetup: { cheer: _, ...setup }, ...rest }: NextAttack) => JSON.stringify({ ...rest, setup });
  return b !== null && plain(a) === plain(b);
}
const lostSteps = (kit: BattleKit, attack: ChainAttack) => Math.max(0, attack.plan.length - attack.session.history.length - stepsLeftOver(kit, attack).length);
