// The simulator: build a rotation move by move on BattlePlanner's pure session module, save it for the gym, and see what each
// player's investment, builds and gear make of it (RotationCompare). Every step can be changed afterwards: the whole rotation is
// then played again (lib/rotation-replay.ts). Saving is for gym members and linked guests, turning one into a team's calculated estimate is
// admin-only and preview-first. How the numbers were worked out shows in developer mode only.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActionPreview, BattleSession, SessionAction } from "@battleplanner/engine";
import { buildChallengeExport } from "../shared/challenge-export.mjs";
import { chainName, damageOfAttack, fieldIn, leftText, luckNote, luckOfAttack, outcomeText, relink, stageOutcome, startAfter, type ChainAttack } from "./lib/attack-chain";
import { buildsRun, withBuilds } from "./lib/attack-builds";
import { damageDealt, loadBattleKit, onlyLasting, sessionFromReference, type BattleKit, type SimulationDetails } from "./lib/battle-engine";
import { startingSyncBuffs } from "./lib/battle-engine-bridge";
import { allDown, healthAtEnd, healthOf, faintLuck, isGamble, settleTurn, startHealth, withFaintPick, type EnemyHealth, type FaintCall } from "./lib/enemy-health";
import { formatDamage, type CellSummary } from "./lib/damage-log";
import { maxSlot, startAtMax } from "./lib/max-rotation";
import { lineOf, type RotationPlace } from "./lib/rotation-list";
import { FINDER_ACTIONS, startFinder, usualActions } from "./lib/rotation-finder";
import { rotationBattle, rotationOf } from "./lib/rotation-compare";
import { luckText, readRecipe, readRotationStart, replayRotation, rewindSession, rotationSteps, turnDamage, withGauge, type RotationStep, type SharedRotation } from "./lib/rotation-replay";
import { parameterChoices } from "./lib/battle-parameters";
import { isChanged, NO_DRAFT, type RotationDraft } from "./lib/rotation-builds";
import { followRows, moveStep, nextPlace, rowRanges, rowSteps, toggleRow, usualRows, type Place } from "./lib/rotation-rows";
import { linkedRotation, rotationLink, showRotationInUrl } from "./lib/tool-link";
import { useDeveloperMode } from "./lib/settings";
import { copyName, enemiesDealt, rotationRecord, rotationReference, type RotationOrigin } from "./lib/rotation-record";
import { estimateChange, simulationUnitDamage } from "./lib/simulation-estimates";
import { ChainCheck } from "./ChainCheck";
import { DamageFigure } from "./DamageFigure";
import { HealthBar, HealthFigure, HealthList } from "./HealthList";
import {
  fetchSimulation, saveCalculatedEstimate, saveSimulation, type CalculatedEstimate, type SavedSimulation,
} from "./lib/simulations-data";
import { teamDamage, type EarlierDamage, type TicketCount } from "./lib/team-planning";
import { RecordedVsCalculated } from "./RecordedVsCalculated";
import { RotationBuilds } from "./RotationBuilds";
import { RotationCompare } from "./RotationCompare";
import { TeamPreview } from "./TeamPreview";
import { ParameterOptions, ProtectionList, TeamSetupControls, useTeamSetup, type TeamSetupProps } from "./TeamSetup";
import { useStepDrag } from "./useStepDrag";

const fmt = (n: number) => Math.round(n).toLocaleString();
const sum = (values: Record<string, number>) => Object.values(values).reduce((s, v) => s + v, 0);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const message = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e));

/** What the open rotation is, apart from its battle. */
interface Origin extends RotationOrigin {
  /** A battle file that isn't known to be from this Gym Battle: it can't be started again with other builds. */
  imported: boolean;
}
type Details = SimulationDetails;
/** A battle handed over by the Rotations tab. */
export interface OpenedRotation { session: BattleSession; kit: BattleKit; origin: RotationOrigin; details: Details | null; name: string; /** Rows set by hand; null = the usual rule. */ rows: number[] | null;
  /** The rotation that saving updates (lineOf in lib/rotation-list.ts); null = a new one. */
  line: string | null;
  /** Set when it is the gym's for every Gym Battle, which saving keeps. */
  shared: SharedRotation | null;
  /** The linked guest whose it is. */
  guestId: string | null;
  /** Nobody has tried it in game. */
  found: boolean }
/** A saved chain of attacks, which the simulator loads itself. */
export interface OpenedChain { savedId: string; origin: Pick<RotationOrigin, "slot" | "circuit" | "teamId"> }

/** The rows our rule gives this battle, and the enemy attacks lost to flinching. */
const ruleOf = (session: BattleSession) => usualRows(battleRows(session));
const battleRows = (session: BattleSession) => rowSteps(session, rotationSteps(session).map((s, i) => ({ kind: s.kind, turn: session.history[i]! })));
const savedRows = (reference: unknown) => readRecipe((reference as { gvgplanner?: unknown } | null)?.gvgplanner)?.rows ?? null;

export default function Simulator(props: TeamSetupProps & {
  cells: CellSummary[]; earlier?: EarlierDamage[]; calculated: CalculatedEstimate[]; simulations: readonly SavedSimulation[]; isAdmin: boolean; isGuest: boolean; guestId: string | null; onEstimatesChanged: () => Promise<void>;
  opened: OpenedRotation | OpenedChain | null; onOpened: () => void; onSaved: () => Promise<void>; /** Goes to the Rotations tab, to one rotation when `place` is given. */ onRotations: (place?: RotationPlace) => void;
}) {
  const developer = useDeveloperMode();
  const setup = useTeamSetup({ ...props, fullInvestment: true });
  const { challenge, catalog } = props;
  const [opponents, setOpponents] = useState<1 | 2 | 3>(3);
  const [session, setSession] = useState<BattleSession | null>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [kit, setKit] = useState<BattleKit | null>(null);
  /** The attacks on the same enemies, once there is more than one; the one at `at` is open, and its state here is the newest. */
  const [chain, setChain] = useState<ChainAttack[]>([]);
  const [at, setAt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<"moves" | "builds" | "players">("moves");
  /** Changes under Builds that the open attack isn't played with yet. */
  const [draft, setDraft] = useState<RotationDraft>(NO_DRAFT);
  const mayLeave = () => !isChanged(draft) || window.confirm("Discard the changes to the builds?");
  const [selected, setSelected] = useState<number | null>(null);
  const [rows, setRows] = useState<number[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  /** The rotation this one was opened from, which saving updates. */
  const [line, setLine] = useState<string | null>(null);
  const [shared, setShared] = useState<SharedRotation | null>(null);
  const [madeBy, setMadeBy] = useState<string | null>(null);
  /** Linked guests only save over what is theirs. */
  const canReplace = props.guestId === null || line === null || madeBy === props.guestId;
  const [openedName, setOpenedName] = useState("");
  const [found, setFound] = useState(false);
  const [changed, setChanged] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [name, setName] = useState("");
  const [estimatePlan, setEstimatePlan] = useState<{ text: string; changed: boolean } | null>(null);
  const [linked] = useState(linkedRotation);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (props.opened && "savedId" in props.opened) { void openSaved(props.opened.savedId); props.onOpened(); }
    else if (props.opened) { show({ ...props.opened, origin: { ...props.opened.origin, imported: false }, id: null }); props.onOpened(); }
    else if (linked) void openSaved(linked);
    // Leaving the simulator (or changing the leader) closes the rotation, so the address shouldn't name it any more.
    return () => showRotationInUrl(null);
  }, []);

  const run = async (work: () => Promise<void> | void) => {
    setBusy(true);
    try { await work(); setError(""); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  /** A saved battle with the enemies it brings down off the field, also when it was saved before that was counted. */
  function withFaints(k: BattleKit, saved: BattleSession): BattleSession {
    const own = rotationSteps(saved);
    if (own.some((s) => s.kind === "unsupported")) return saved;
    const again = replayRotation(k.engine, rewindSession(saved), own);
    return again.steps.some((s) => s.status === "skipped" && !s.over) ? saved : again.session;
  }
  /** Show a battle; `id` = the saved rotation it is. */
  function show(next: { session: BattleSession; kit: BattleKit; origin: Origin; details: Details | null; name: string; id: string | null; rows: number[] | null; line: string | null; shared?: SharedRotation | null; guestId?: string | null; found: boolean; chain?: ChainAttack[] }) {
    setChain(next.chain ?? []); setAt(0); setAdding(false); setDraft(NO_DRAFT);
    setLine(next.line); setShared(next.shared ?? null); setMadeBy(next.guestId ?? null); setOpenedName(next.name); setFound(next.found); setChanged(false); setRows(next.rows); setKit(next.kit); setSession(next.session); setOrigin(next.origin); setDetails(next.details); setName(next.name);
    setSavedId(next.id); showRotationInUrl(next.id); setSelected(null); setEstimatePlan(null); setNotice(""); setTab("moves");
  }
  /** `own` = the rows it has now; left out: they stay, and a new last step goes where the rule puts it. */
  function update(next: BattleSession, select: number | null, own: number[] | null = rows && followRows(rows, battleRows(next), next.history.length > (session?.history.length ?? 0))) {
    const kept = own && next.history.length && own.join() !== ruleOf(next).starts.join() ? own : null;
    // The attacks after this one meet other enemies now.
    const linked = kit && origin && at < chain.length - 1 ? relink(kit, chain.map((a, i) => (i === at ? { ...a, session: next, plan: rotationSteps(next), rows: kept } : a)), at, fieldOf(origin)) : null;
    if (linked) setChain(linked.attacks);
    setRows(kept); setAdding(false);
    setSession(next); setChanged(true); setSelected(select); setSavedId(null); showRotationInUrl(null); setEstimatePlan(null); setError(""); setNotice(linked?.lost ? `${count(linked.lost, "move")} of the later attacks can't be used any more after this change.` : "");
  }

  /** The stage as the engine takes it. */
  function fieldOf({ slot, circuit }: Pick<Origin, "slot" | "circuit">) {
    const field = exported && fieldIn(exported, slot, circuit);
    if (!field) throw new Error(`C${circuit} has no enemy stats for this leader yet.`);
    return field;
  }
  /** Opens one of the attacks. */
  function openAttack(list: ChainAttack[], to: number) {
    const { session: s, tickets, teamId, enemySetup, details: d, rows: r, plan, gear } = list[to]!;
    setChain(list.length > 1 ? list : []); setAt(to); setSession(s); setDetails(d); setRows(r); setOrigin((o) => o && { ...o, tickets, teamId, enemySetup, gear });
    setSelected(null); setEstimatePlan(null); setAdding(false); setDraft(NO_DRAFT); setTab("moves"); setError("");
    setNotice(plan.length > s.history.length ? `${count(plan.length - s.history.length, "move")} left out: not possible or not needed after what the attacks before do now.` : "");
  }
  /** The chain is another one now, so it isn't the saved one any more. */
  function rechained(list: ChainAttack[]) {
    // A chain made from a single rotation is a new one: saving it must not replace that rotation.
    if (chain.length < 2) { setLine(null); setShared(null); setOpenedName(""); }
    setName(chainName(name, list.map((a) => a.tickets))); setChanged(true); setSavedId(null); showRotationInUrl(null);
  }
  /** One more attack on what the last one left; `teamId` null = the same team with the same builds. */
  async function addAttack({ teamId, tickets, cheer, builds }: NewAttack) {
    await run(async () => {
      if (!kit || !session || !origin || !exported) return;
      const field = fieldOf(origin), opponentCount = session.context.opponentCount;
      const list = [...attacks];
      // Rotations from before the setup was saved: worked out from their start, as for the comparison.
      if (!list[0]!.enemySetup) list[0] = { ...list[0]!, enemySetup: rotationBattle(kit, rotationOf(list[0]!.session, label), { ...field, opponentCount, tickets: list[0]!.tickets }, null).battle.setup };
      const { cheer: _, ...lasting } = onlyLasting(list[0]!.enemySetup!), enemySetup = { ...lasting, ...(cheer ? { cheer } : {}) };
      const next = teamId ? props.teams.find((t) => t.id === teamId) : null;
      let started: Pick<ChainAttack, "session" | "details">;
      if (next) {
        const full = await Promise.all(next.slots.map((s) => maxSlot(kit, s.pairId, label(s.pairId), props.access)));
        const { session: fresh, setup: _setup, gear: _gear, gearChoice: _choice, defaultGear: _default, attackTypeId: _type, ...rest } = await startAtMax(kit, full, next, enemySetup, tickets, { battles: exported.battles, slot: origin.slot, circuit: origin.circuit, ticketTable: exported.tickets,
          leaderType: leader?.weaknessType ?? "", access: props.access, catalog, cheer: false }, opponentCount, session);
        started = { session: fresh, details: rest };
      } else started = startAfter(kit, session.builds, session.builds.map((b) => label(b.pair.trackerPairId)), field, { tickets, setup: enemySetup }, session);
      list.push({ ...started, plan: [], tickets, teamId: next?.id ?? origin.teamId, enemySetup, rows: null, gear: next ? null : origin.gear });
      rechained(list);
      openAttack(list, list.length - 1);
      if (builds) setTab("builds");
    });
  }
  /** Plays the open attack, and those after it, with the changes made under Builds. */
  async function useBuilds(change: RotationDraft) {
    if (!kit || !field) return;
    const list = await withBuilds(kit, attacks, at, change, field, gearContext), without = list.slice(at + 1).filter((a) => a.plan.length > a.session.history.length && !allDown(a.session)).length;
    openAttack(list, at);
    if (without) setNotice((own) => [own, `Some moves of ${without === 1 ? "a later attack" : "later attacks"} can't be used any more.`].filter(Boolean).join(" "));
    setChanged(true); setSavedId(null); showRotationInUrl(null);
  }
  /** Plays every attack again on another circuit's enemies, or with another parameter ("" = the battle's own). */
  const replayOn = (circuit: number, parameter: string) => void run(async () => {
    if (!kit || !origin || !exported) return;
    const list = attacks.map((a) => ({ ...a }));
    // Rotations from before the setup was saved: worked out from their start on the circuit they were made for.
    if (!list[0]!.enemySetup) { const { session: s, tickets } = list[0]!; list[0]!.enemySetup = rotationBattle(kit, rotationOf(s, label), { ...fieldOf(origin), opponentCount: s.context.opponentCount, tickets }, null).battle.setup; }
    for (const a of list) { const { parameter: _, ...rest } = a.enemySetup ?? {}; a.enemySetup = { ...rest, ...(parameter ? { parameter } : {}) }; }
    const next = await withBuilds(kit, list, 0, NO_DRAFT, fieldOf({ slot: origin.slot, circuit }), gearContext);
    openAttack(next, at);
    setOrigin((o) => o && { ...o, circuit }); setName((n) => n.replace(` · C${origin.circuit}`, ` · C${circuit}`));
    setChanged(true); setSavedId(null); showRotationInUrl(null);
  });
  const removeAttack = () => void run(() => {
    if (!kit || !origin) return;
    const list = relink(kit, attacks.filter((_, i) => i !== at), at - 1, fieldOf(origin)).attacks;
    rechained(list);
    openAttack(list, at - 1);
  });

  /** A new rotation starts with everyone at full investment, like the Rotations tab; whose roster can do it is what Compare players shows. */
  async function start() {
    await run(async () => {
      const { slots, center, battle, circuit, team, tickets, enemySetup } = setup;
      if (!slots || !team || !exported) throw new Error("Pick a team first.");
      if (!center || !battle) throw new Error(`C${circuit} has no enemy stats for this leader yet.`);
      const k = await loadBattleKit();
      const full = await Promise.all(slots.map((s) => maxSlot(k, s.pairId, s.label, { builds: s.build ? [{ ...s.build, memberSlug: null, isDefault: true }] : [] })));
      const { session: fresh, setup: _setup, gear: _gear, gearChoice: _choice, defaultGear: _default, attackTypeId: _type, ...rest } = await startAtMax(k, full, team, enemySetup, tickets, { battles: exported.battles, slot: props.slot, circuit, ticketTable: exported.tickets,
        leaderType: setup.weaknessType, access: props.access, catalog, cheer: false }, opponents);
      show({ session: fresh, kit: k, details: rest, id: null, rows: null, line: null, found: false, name: `${team.name} · C${circuit}`.slice(0, 80),
        origin: { slot: props.slot, circuit, teamId: team.id, tickets, enemySetup, imported: false, memberId: null } });
    });
  }
  async function openSaved(id: string) {
    await run(async () => {
      const sim = await fetchSimulation(id, challenge.id);
      if (!sim) throw new Error("This rotation was deleted, or belongs to another Gym Battle.");
      if (sim.challengeId !== null && sim.challengeId !== challenge.id) throw new Error("This rotation belongs to another Gym Battle.");
      const slot = sim.leaderSlot ?? props.slot;
      // One without its battle (entered by hand, or read by the shared guest login) only has its steps, which the Rotations tab plays.
      if (sim.recipe && !(sim.reference as { initial?: unknown }).initial) { props.onRotations({ line: lineOf(sim), slot }); return; }
      const [s, k] = await Promise.all([sessionFromReference(sim.reference), loadBattleKit()]);
      const first = withFaints(k, s), enemySetup = readRotationStart(sim.reference)?.enemySetup ?? null, saved = (sim.reference as { next?: unknown[] }).next ?? [];
      const later = await Promise.all((sim.recipe?.next ?? []).map(async ({ steps: plan, tickets, teamId, enemySetup: own, rows: r, gear }, i): Promise<ChainAttack> => ({ session: await sessionFromReference(saved[i]), plan, tickets, teamId, enemySetup: own, details: null, rows: r ?? null, gear })));
      const linked = later.length ? relink(k, [{ session: first, plan: rotationSteps(first), tickets: sim.tickets, teamId: sim.teamId, enemySetup, details: null, rows: savedRows(sim.reference), gear: sim.recipe?.gear }, ...later], 0, fieldOf({ slot, circuit: sim.circuit })).attacks : [];
      show({ session: first, chain: linked, kit: k, details: null, id: sim.id, rows: savedRows(sim.reference), line: lineOf(sim), shared: sim.recipe?.shared, guestId: sim.guestId, found: sim.recipe?.found ?? false, name: sim.name,
        origin: { slot, circuit: sim.circuit, teamId: sim.teamId, tickets: sim.tickets, memberId: sim.memberId, imported: false, enemySetup, gear: sim.recipe?.gear } });
    });
  }
  async function importFile(file: File) {
    await run(async () => {
      const raw: unknown = JSON.parse(await file.text());
      const [s, k] = await Promise.all([sessionFromReference(raw), loadBattleKit()]);
      const stored = readRotationStart(raw);
      show({ session: withFaints(k, s), kit: k, details: null, id: null, rows: savedRows(raw), line: null, found: false, name: file.name.replace(/\.json$/i, "").slice(0, 80),
        origin: { slot: props.slot, circuit: setup.circuit, teamId: setup.team?.id ?? null, tickets: setup.tickets, memberId: null, enemySetup: stored?.enemySetup ?? null, gear: readRecipe((raw as { gvgplanner?: unknown } | null)?.gvgplanner)?.gear, imported: !stored } });
    });
  }

  const label = (pairId: string) => catalog.byId.get(pairId)?.label ?? pairId;
  const steps = useMemo(() => (session ? rotationSteps(session) : []), [session]);
  // Battle files can hold events this page can't play again; their steps stay as they are.
  const editable = steps.every((s) => s.kind !== "unsupported");
  const dealt = useMemo(() => (session ? damageDealt(session) : null), [session]);
  const health = useMemo(() => (session ? healthOf(session) : []), [session]);
  const left = session ? health.at(-1)?.health ?? startHealth(session) : [];
  /** Enemies the last step may have brought down, until someone says how to count it. */
  const undecided = editable ? health.at(-1)?.calls.filter((c) => isGamble(c) && !c.picked) ?? [] : [];
  const perEnemy = session ? enemiesDealt(session) : [];
  const unitDamage = simulationUnitDamage(perEnemy);
  const team = origin ? props.teams.find((t) => t.id === origin.teamId) ?? null : null;
  const exported = useMemo(() => {
    try { return buildChallengeExport({ challenge, circuitCount: props.circuitCount, exportedAt: "", source: "local" }); } catch { return null; }
  }, [challenge, props.circuitCount]);
  const battle = origin ? exported?.battles.find((b) => b.circuit === origin.circuit && b.slot === origin.slot) ?? null : null;
  const leader = challenge.leaders.find((l) => l.slotNumber === (origin?.slot ?? props.slot));
  const rotation = useMemo(() => (session ? rotationOf(session, label) : null), [session, catalog]);

  /** Every attack as it is now. */
  const attacks = useMemo((): ChainAttack[] => {
    if (!session || !origin) return [];
    const own = chain[at], { tickets, teamId, enemySetup, gear } = origin;
    // One that was only looked at keeps the moves it is meant to have.
    const open = { session, plan: own?.session === session ? own.plan : rotationSteps(session), tickets, teamId, enemySetup, details, rows, gear };
    return chain.length ? chain.map((a, i) => (i === at ? open : a)) : [open];
  }, [session, origin, chain, at, details, rows]);
  const field = useMemo(() => (exported && origin && !origin.imported ? fieldIn(exported, origin.slot, origin.circuit) : null), [exported, origin]);
  const circuits = useMemo(() => (exported && origin ? exported.battles.filter((b) => b.slot === origin.slot && fieldIn(exported, b.slot, b.circuit)).map((b) => b.circuit) : []), [exported, origin?.slot]);
  const parameters = useMemo(() => parameterChoices(exported?.battles ?? []), [exported]);
  const centerHp = (circuit: number) => (exported && origin ? fieldIn(exported, origin.slot, circuit)?.center.hp ?? 0 : 0);
  /** The first circuit whose enemies have more HP. */
  const tougher = origin && circuits.find((c) => c > origin.circuit && centerHp(c) > centerHp(origin.circuit));
  const gearContext = { teams: props.teams, access: props.access, catalog, leaderType: shared?.attackType ?? leader?.weaknessType ?? "" };
  const buildRuns = useMemo(() => (tab === "builds" && kit ? attacks.map((a) => buildsRun(kit, a, gearContext)) : []), [tab, kit, attacks, props.teams, props.access, catalog, gearContext.leaderType]);
  const outcome = useMemo(() => stageOutcome(attacks.length ? healthAtEnd(attacks.at(-1)!.session) : [], attacks.flatMap((a) => luckOfAttack(a.session))), [attacks]);

  /** A new battle with the steps played in it. Refused when one doesn't work with these builds. */
  function played(k: BattleKit, from: BattleSession, next: RotationStep[], what: string): BattleSession {
    const result = replayRotation(k.engine, from, next);
    const broken = result.steps.findIndex((s) => s.status === "skipped" && !s.over);
    if (broken >= 0) throw new Error(`${what} doesn't work with these builds. Step ${broken + 1}, ${next[broken]!.label}: ${result.steps[broken]!.notes.at(-1)}`);
    return result.session;
  }
  /** Play the whole rotation again with changed steps. Refused when a step would stop working. */
  function edit(next: RotationStep[], select: number | null, own?: number[] | null) {
    if (!kit || !session) return;
    const result = replayRotation(kit.engine, rewindSession(session), next);
    const broken = result.steps.findIndex((s) => s.status === "skipped" && !s.over);
    if (broken >= 0) { setError(`Not changed, because step ${broken + 1} (${next[broken]!.label}) wouldn't work: ${result.steps[broken]!.notes.at(-1)}`); return; }
    const over = result.steps.filter((s) => s.over).length;
    update(result.session, select !== null && select < result.session.history.length ? select : null, over && own ? own.filter((s) => s < result.session.history.length) : own);
    if (over) setNotice(`Every enemy is down before the last ${count(over, "step")}, so ${over === 1 ? "it was" : "they were"} left out.`);
  }
  /** Says whether the rolls of a step brought an enemy down. */
  const decide = (step: number, enemyId: string, down: boolean) =>
    edit(steps.map((s, i) => (i === step && s.kind === "action" ? { ...s, selected: withFaintPick(s.selected, enemyId, down) } : s)), selected);
  /** Moves a step to another place or row. Only the rows change when the order stays the same, so nothing is played again then. */
  function moveTo(step: number, to: Place) {
    if (!session) return;
    const moved = moveStep(rows ?? ruleOf(session).starts, steps.length, step, to), at = moved.order.indexOf(step);
    if (moved.order.every((s, i) => s === i)) update(session, selected, moved.starts);
    else edit(moved.order.map((i) => steps[i]!), selected === null ? null : moved.order.indexOf(selected), moved.starts);
    return at;
  }
  function act(action: SessionAction) {
    void run(() => {
      if (!kit || !session) return;
      const ready = withGauge(kit.engine, session, action);
      const next = kit.engine.commitAction(ready.session, ready.preview, { selected: kit.engine.defaultSelection(ready.preview) });
      update(settleTurn(next, left).session, next.history.length - 1);
    });
  }
  const event = (change: (s: BattleSession) => BattleSession) => void run(() => { if (session) { const next = change(session); update(next, next.history.length > session.history.length ? next.history.length - 1 : selected); } });
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(rotationReference(kit!, session!, origin!.enemySetup, { found, rows: rows ?? undefined, gear: origin!.gear }), null, 2)], { type: "application/json" }));
    a.download = `${(name || "rotation").replace(/[^\w.-]+/g, "_")}.battle-reference.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  /** Saves for the gym: a new version of the rotation it was opened from, or a rotation of its own. Says which line it is in and its id. */
  async function store(copy: boolean) {
    if (!kit || !session || !origin) throw new Error("There is no rotation to save.");
    const into = copy ? null : line;
    // Two of the same name couldn't be told apart in the list.
    const [{ session: first, tickets, teamId, enemySetup, rows: firstRows, gear }, ...later] = attacks as [ChainAttack, ...ChainAttack[]];
    const id = await saveSimulation(rotationRecord({ challengeId: challenge.id, kit, session: first, origin: { ...origin, tickets, teamId, enemySetup, gear }, later, name: copy && name === openedName ? copyName(name) : name, rows: firstRows ?? undefined, found, line: into, shared: copy ? null : shared }));
    return { id, line: into ?? `saved:${id}` };
  }
  /** Saves without leaving the simulator, for an estimate that rests on the rotation. */
  async function storeHere(): Promise<string> {
    const saved = await store(false);
    setSavedId(saved.id); setLine(saved.line); setOpenedName(name); setChanged(false);
    await props.onSaved();
    return saved.id;
  }
  async function save(copy: boolean) {
    await run(async () => {
      const slot = origin!.slot, saved = await store(copy);
      await props.onSaved();
      props.onRotations({ line: saved.line, slot });
    });
  }
  async function copyLink(id: string) {
    await run(async () => {
      await navigator.clipboard.writeText(rotationLink(id, { plan: challenge.id, tool: "simulator" }));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  }

  if (!setup.attackTeams.length && !linked && !props.opened && !session) return <p className="empty-state">Save a three-pair team first. Rotations start from a saved team.</p>;
  const hidden = <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />;

  if (!session || !kit || !origin || !rotation) {
    return (
      <div className="step-body simulator">
        {error && <p className="warning" role="alert">{error}</p>}
        {setup.attackTeams.length > 0 && (
          <section>
            <TeamSetupControls setup={setup} showUnit={false} extra={
              <label className="field"><span>Enemies</span>
                <select value={opponents} onChange={(e) => setOpponents(Number(e.target.value) as 1 | 2 | 3)}>
                  <option value={3}>Center + 2 sides</option><option value={2}>Center + 1 side</option><option value={1}>Center only</option>
                </select></label>} />
            <p className="helper">Every pair is at 5/5 EX with EX role and full superawakening. Compare players shows what each member would do with the rotation.</p>
            {!setup.center && <p className="warning">C{setup.circuit} has no enemy stats for this leader yet.</p>}
            <div className="button-row">
              <button className="primary-button" type="button" disabled={busy || !setup.slots || !setup.center} onClick={() => void start()}>{busy ? "Loading…" : "Start rotation"}</button>
              <button className="ghost-button" type="button" onClick={() => props.onRotations()}>See all rotations</button>
              {developer && <button className="ghost-button" type="button" onClick={() => fileInput.current?.click()}>Import battle file</button>}
              {hidden}
            </div>
          </section>
        )}
      </div>
    );
  }

  const recorded = team ? teamDamage(team, props.cells, props.earlier)[origin.tickets] : undefined;
  const calculated = team ? props.calculated.find((c) => c.teamId === team.id && c.leaderSlot === origin.slot && c.circuit === origin.circuit && c.tickets === origin.tickets) : undefined;
  /** An attack without moves can't be saved. */
  const unfinished = attacks.some((a) => !a.session.history.length), last = at === attacks.length - 1;
  const unaccounted = details?.unmodelled.length ?? 0;

  return (
    <div className="step-body simulator">
      <header className="rot-head">
        <TeamPreview team={rotation.pairIds} catalog={catalog} />
        <div className="rot-title">
          <input aria-label="Rotation name" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setChanged(true); if (savedId) { setSavedId(null); showRotationInUrl(null); } }} />
          <span>
            {leader?.leaderName}{" "}
            {field && editable ? <select aria-label="Circuit" value={origin.circuit} disabled={busy} onChange={(e) => { if (mayLeave()) replayOn(Number(e.target.value), origin.enemySetup?.parameter ?? ""); }}>{circuits.map((c) => <option key={c} value={c}>C{c}</option>)}</select> : `C${origin.circuit}`} ·{" "}
            <select aria-label="Tickets" value={origin.tickets} onChange={(e) => {
              const tickets = Number(e.target.value) as TicketCount;
              void run(() => { const next = withFaints(kit, kit.engine.changeStartingSyncBuffs(session, startingSyncBuffs(exported?.tickets ?? [], tickets))); update(next, selected); setOrigin({ ...origin, tickets }); if (chain.length) setName(chainName(name, attacks.map((a, i) => (i === at ? tickets : a.tickets)))); });
            }}>{[1, 2, 3].map((t) => <option key={t} value={t}>{count(t, "ticket")}</option>)}</select>
            {field && editable && <>{" "}· <select aria-label="Parameter" title="The rule this battle has" value={origin.enemySetup?.parameter ?? ""} disabled={busy} onChange={(e) => { if (mayLeave()) replayOn(origin.circuit, e.target.value); }}><ParameterOptions rule={battle?.rule ?? null} choices={parameters} /></select></>}
          </span>
        </div>
        <div className="button-row">
          {!props.isGuest && (savedId
            ? <button className="primary-button" type="button" disabled={busy} onClick={() => void copyLink(savedId)}>{copied ? "Link copied" : "Copy link"}</button>
            : canReplace && <button className="primary-button" type="button" disabled={busy || unfinished || (line !== null && !changed)} onClick={() => { if (mayLeave()) void save(false); }}>Save</button>)}
          {!props.isGuest && line && <button className={canReplace ? "ghost-button" : "primary-button"} type="button" disabled={busy || unfinished} onClick={() => { if (mayLeave()) void save(true); }}>Save as copy</button>}
          {developer && attacks.length === 1 && <button className="ghost-button" type="button" onClick={download}>Export battle file</button>}
          <button className="ghost-button" type="button" onClick={() => {
            if (!mayLeave()) return;
            if (attacks.some((a) => a.session.history.length) && !savedId && (changed || !line) && !window.confirm("Close this rotation without saving it?")) return;
            if (line) { props.onRotations({ line, slot: origin.slot }); return; }
            setSession(null); setChain([]); setAt(0); setOrigin(null); setDetails(null); setSavedId(null); setError(""); showRotationInUrl(null);
          }}>Close</button>
        </div>
      </header>
      {!props.isGuest && line && changed && !canReplace && <p className="helper">Guests can't change "{openedName}", so save your changes as a copy.</p>}
      {!props.isGuest && line && changed && canReplace && <p className="helper">Save updates "{openedName}" for the whole gym{shared ? ", under every leader" : ""}. Save as copy leaves it as it is.</p>}
      {error && <p className="warning" role="alert">{error}</p>}

      {notice && <p className="helper" role="status">{notice}</p>}

      {attacks.length > 1 && (
        <ol className="chain" aria-label="Attacks">
          {attacks.map((a, i) => (
            <li key={i}><button type="button" aria-current={i === at ? "step" : undefined} onClick={() => { if (i !== at && mayLeave()) openAttack(attacks, i); }}>
              <TeamPreview team={a.session.builds.map((b) => b.pair.trackerPairId)} catalog={catalog} />
              <span><strong>Attack {i + 1}</strong><small>{count(a.tickets, "ticket")}</small></span>
              <span className="num">{a.session.history.length ? formatDamage(damageOfAttack(a.session)) : "No moves yet"}</span>
            </button></li>
          ))}
        </ol>
      )}

      <EnemyBars health={left} session={session} kit={kit} dealt={dealt} developer={developer} onTarget={(id) => setSession(kit.engine.setTarget(session, id))} onEvent={event} />

      {(attacks.length > 1 || session.history.length > 0) && (
        <section className={`stage-outcome ${outcome.kind}`} aria-label="Does the stage fall?">
          <p role="status"><strong>{outcomeText(outcome, attacks.length)}</strong>{[luckNote(outcome), outcome.kind === "stands" ? leftText(healthAtEnd(attacks.at(-1)!.session)) : ""].filter(Boolean).map((t) => <small key={t}>{t}.</small>)}</p>
          <div className="button-row">
            {last && battle && outcome.kind !== "falls" && !adding && <button className="primary-button" type="button" disabled={busy || !session.history.length || undecided.length > 0} title={undecided.length ? "First say how to count the enemy that may be down" : ""} onClick={() => { if (mayLeave()) { setDraft(NO_DRAFT); setAdding(true); } }}>Next attack</button>}
            {at > 0 && <button className="ghost-button" type="button" disabled={busy} onClick={() => { if (!session.history.length || window.confirm(`Remove attack ${at + 1} and its moves?`)) removeAttack(); }}>Remove attack {at + 1}</button>}
          </div>
          {field && editable && outcome.kind !== "unknown" && attacks.every((x) => x.plan.length) && <ChainCheck kit={kit} attacks={attacks} field={field} delaySync={false} leaderType={leader?.weaknessType ?? ""} teams={props.teams} members={props.members} access={props.access} catalog={catalog} />}
          {adding && <NextAttackForm number={attacks.length + 1} teams={setup.attackTeams} cheer={Boolean(origin.enemySetup?.cheer)} busy={busy} onStart={(a) => void addAttack(a)} onCancel={() => setAdding(false)} />}
        </section>
      )}

      <div className="tab-row" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "moves"} className={`tab-button ${tab === "moves" ? "active" : ""}`} onClick={() => setTab("moves")}>Rotation</button>
        <button type="button" role="tab" aria-selected={tab === "builds"} className={`tab-button ${tab === "builds" ? "active" : ""}`} onClick={() => setTab("builds")}>Builds{isChanged(draft) && " (not used yet)"}</button>
        <button type="button" role="tab" aria-selected={tab === "players"} className={`tab-button ${tab === "players" ? "active" : ""}`} onClick={() => setTab("players")}>Compare players</button>
      </div>

      {tab === "moves" ? (
        <div className="rot-editor">
          <div className="rot-next">
            {undecided.map((c) => <FaintChoice key={c.enemyId} call={c} onPick={(down) => decide(steps.length - 1, c.enemyId, down)} />)}
            {allDown(session) && !undecided.length && <div className="faint-choice"><p>Every enemy of C{origin.circuit} is down, so no more moves or syncs can be added.</p>
              {tougher && field && editable && <button type="button" className="ghost-button" disabled={busy} onClick={() => { if (mayLeave()) replayOn(tougher, origin.enemySetup?.parameter ?? ""); }}>Go on at C{tougher}, where they have more HP</button>}</div>}
            {left.some((e) => e.gone > 0) && <p className="helper">Every enemy left may be down already. Add moves until they surely are, or stop here.</p>}
            <MovePicker session={session} kit={kit} label={label} catalog={catalog} busy={busy || undecided.length > 0} onAct={act} onEvent={event} />
          </div>
          <section className="rot-steps" aria-label="Steps">
            <div className="rot-steps-head">
              <h3 className="rot-heading">Steps</h3>
              <button className="ghost-button" type="button" disabled={!steps.length} onClick={() => {
                if (editable) edit(steps.slice(0, -1), null); else update(kit.engine.undo(session), null);
              }}>Undo</button>
            </div>
            {!steps.length && <RotationFinder key={`${at}-${origin.tickets}`} session={session} tickets={origin.tickets} onFound={(order) => void run(() => {
              const next = played(kit, session, order, "The rotation found"); update(next, null); setFound(true); if (!chain.length) setName(`Found rotation · C${origin.circuit}`);
            })} onError={setError} />}
            <StepRows health={health} session={session} steps={steps} rows={rows} catalog={catalog} selected={selected} editable={editable} onSelect={setSelected} onMove={moveTo}
              onRows={(own) => update(session, selected, own)} details={(i) => <StepDetails key={i} session={session} kit={kit} steps={steps} index={i} developer={developer} onEdit={edit} calls={i === steps.length - 1 && undecided.length ? [] : health[i]?.calls ?? []} onFaint={(id, down) => decide(i, id, down)} />} />
          </section>
        </div>
      ) : tab === "builds" ? (!field || !editable || !buildRuns[at] ? <p className="empty-state">This battle file can't be played with other builds. Start the rotation from a saved team instead.</p>
        : <RotationBuilds key={at} run={buildRuns[at]} all={buildRuns} attack={at} name={name} draft={draft} onDraft={setDraft} onPlay={async (d) => (await withBuilds(kit, attacks, at, d, field, gearContext)).map((a) => buildsRun(kit, a, gearContext))}
            onSave={useBuilds} copyOnly={false} inSimulator access={props.access} members={props.members} catalog={catalog} simulations={props.simulations} isAdmin={props.isAdmin} onOpenBuild={props.onOpenBuild} />)
        : steps.length === 0 ? <p className="empty-state">Add some moves first.</p>
        : origin.imported || !battle || !editable ? <p className="empty-state">This battle file can't be replayed with other players' builds. Start the rotation from a saved team instead.</p>
        : <RotationCompare kit={kit} rotation={rotation} battle={battle} opponentCount={session.context.opponentCount} enemySetup={origin.enemySetup} after={at ? attacks[at - 1]!.session : null} tickets={origin.tickets}
            ticketTable={exported?.tickets ?? []} team={team} leaderType={leader?.weaknessType ?? null} members={props.members} access={props.access} catalog={catalog} developer={developer} />}

      {unaccounted > 0 && !developer && <p className="helper">Some enemy effects aren't counted, so real damage may be lower.</p>}
      {details && details.gridProblems.length > 0 && <p className="warning">{details.gridProblems.join(" ")}</p>}
      {(developer || recorded || calculated) && team && attacks.length === 1 && (
        <details className="rot-more">
          <summary>Recorded damage</summary>
          <RecordedVsCalculated tickets={origin.tickets} recorded={recorded} calculated={calculated} />
          {props.isAdmin && (!estimatePlan
            ? <button className="ghost-button" type="button" disabled={!session.history.length || busy} onClick={() =>
                setEstimatePlan(estimateChange(`${team.name}, C${origin.circuit}, ${count(origin.tickets, "ticket")}`, calculated ? { center: calculated.center, side: calculated.side } : null, unitDamage))}>Use as calculated estimate…</button>
            : <>
                <p className="helper">{estimatePlan.text}{!savedId && " The rotation is saved along with it."}</p>
                <div className="button-row">
                  <button className="primary-button" type="button" disabled={!estimatePlan.changed || busy} onClick={() => void run(async () => {
                    await saveCalculatedEstimate({ teamId: team.id, challengeId: challenge.id, leaderSlot: origin.slot, circuit: origin.circuit, tickets: origin.tickets }, unitDamage, savedId ?? await storeHere());
                    setEstimatePlan(null);
                    await props.onEstimatesChanged();
                  })}>Apply</button>
                  <button className="ghost-button" type="button" onClick={() => setEstimatePlan(null)}>Cancel</button>
                </div>
              </>)}
        </details>
      )}
      {developer && (
        <details className="rot-more">
          <summary>How this was calculated</summary>
          {details && <ProtectionList protections={details.protections} />}
          <ul>{details ? details.assumptions.map((a, i) => <li key={i}>{a}</li>) : <li>Opened battle: builds and the starting state come from the saved rotation.</li>}</ul>
          <small className="muted-text">BattlePlanner data {kit.manifest.dataVersion}{kit.manifest.battlePlannerCommit ? ` (${kit.manifest.battlePlannerCommit})` : ""}, game data {kit.manifest.gameDataVersion ?? "?"}.</small>
        </details>
      )}
    </div>
  );
}

const rank = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);


interface NewAttack { /** null = the same team. */ teamId: string | null; tickets: TicketCount; cheer: boolean; /** Goes to its builds first. */ builds: boolean }
/** Who attacks next, on what this attack leaves. */
function NextAttackForm({ number, teams, cheer: before, busy, onStart, onCancel }: {
  number: number; teams: readonly { id: string; name: string }[]; cheer: boolean; busy: boolean; onStart: (attack: NewAttack) => void; onCancel: () => void;
}) {
  const [teamId, setTeamId] = useState("");
  const [tickets, setTickets] = useState<TicketCount>(1);
  const [cheer, setCheer] = useState(before);
  return (
    <div className="next-attack">
      <div className="damage-controls">
        <label className="field"><span>Team</span>
          <select autoFocus value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">Same team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="field"><span>Tickets</span>
          <select value={tickets} onChange={(e) => setTickets(Number(e.target.value) as TicketCount)}>{[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label className="field"><span>Cheer</span>
          <select value={cheer ? "1" : "0"} onChange={(e) => setCheer(e.target.value === "1")}><option value="0">none</option><option value="1">+50% power</option></select></label>
      </div>
      <p className="helper">The enemies keep the damage, stat drops, rebuffs and conditions from attack {number - 1}. Flinching, Move Breaks, fields and the team's boosts are over.</p>
      <div className="button-row">
        <button className="primary-button" type="button" disabled={busy} onClick={() => onStart({ teamId: teamId || null, tickets, cheer, builds: false })}>{busy ? "Loading…" : `Start attack ${number}`}</button>
        <button className="ghost-button" type="button" disabled={busy} onClick={() => onStart({ teamId: teamId || null, tickets, cheer, builds: true })}>Change its builds first</button>
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** The rolls decide whether an enemy is down: the planner says which way the rotation goes on. */
function FaintChoice({ call, onPick }: { call: FaintCall; onPick: (down: boolean) => void }) {
  const percent = Math.round(call.chance * 100);
  return (
    <fieldset className="faint-choice">
      <legend>{call.label} is down in {percent}% of cases</legend>
      <div className="button-row">
        <button type="button" className={call.picked && call.down ? "primary-button" : "ghost-button"} aria-pressed={call.picked && call.down} onClick={() => onPick(true)}>Go on as if it fainted<small>{percent}% likely</small></button>
        <button type="button" className={call.picked && !call.down ? "primary-button" : "ghost-button"} aria-pressed={call.picked && !call.down} onClick={() => onPick(false)}>Count on it surviving<small>{100 - percent}% likely</small></button>
      </div>
    </fieldset>
  );
}

/** The enemies: what they have left, and which one the next move aims at. */
function EnemyBars({ health, session, kit, dealt, developer, onTarget, onEvent }: {
  health: readonly EnemyHealth[]; session: BattleSession; kit: BattleKit; dealt: ReturnType<typeof damageDealt> | null; developer: boolean;
  onTarget: (id: string) => void; onEvent: (change: (s: BattleSession) => BattleSession) => void;
}) {
  const { battle, enemies } = session;
  const targetId = (() => { try { return kit.engine.selectedEnemy(session).id; } catch { return null; } })();
  return (
    <div className="rot-enemies">
      {enemies.map((e) => {
        const d = dealt?.perEnemy[e.id];
        const own = health.find((h) => h.id === e.id)!;
        const marks = [e.defenseRank && `Def ${rank(e.defenseRank)}`, e.specialDefenseRank && `Sp. Def ${rank(e.specialDefenseRank)}`,
          ...Object.values(e.typeRebuffRanks).filter(Boolean).map((v) => `Rebuff ${rank(v!)}`)].filter(Boolean);
        return (
          <article key={e.id} className={`rot-enemy ${e.fainted ? "fainted" : ""} ${targetId === e.id && !e.fainted ? "targeted" : ""}`}>
            <button type="button" className="rot-target" aria-pressed={targetId === e.id} disabled={e.fainted} title="Aim the next moves at this enemy" onClick={() => onTarget(e.id)}>
              <strong>{e.label}</strong>
              <HealthFigure enemy={own} />
              <HealthBar enemy={own} />
              {e.maxHp ? <small>left of {formatDamage(e.maxHp)}</small> : null}
            </button>
            <div className="rot-marks">
              {marks.map((m) => <small key={String(m)}>{m}</small>)}
              {e.conditions.map((c) => <span key={c} className="badge">{c}<button className="chip-x" type="button" aria-label={`Clear ${c}`} onClick={() => onEvent((s) => kit.engine.clearEnemyCondition(s, e.id, c))}>×</button></span>)}
              {!e.maxHp && (enemies.length > 1 || e.fainted) && <button className="link-button" type="button" onClick={() => onEvent((s) => kit.engine.toggleFainted(s, e.id))}>{e.fainted ? "Back on field" : "Mark fainted"}</button>}
            </div>
            {developer && d && <DamageFigure stats={d} format={fmt} />}
          </article>
        );
      })}
      <div className="rot-state">
        <span><small>Sync in</small><strong>{battle.syncCountdown || "Ready"}</strong></span>
        <span><small>Sync buffs</small><strong>{battle.syncBuffRanks}</strong></span>
        <span><small>Gauge</small><strong>{battle.moveGauge}/6</strong></span>
        {battle.fields.filter((f) => f.remainingActions === null || f.remainingActions > 0).map((f) => <span key={f.kind + f.id} className="badge muted-badge">{f.id}</span>)}
      </div>
    </div>
  );
}

/** Shown while a rotation has no steps: lets the engine look for one. */
function RotationFinder({ session, tickets, onFound, onError }: { session: BattleSession; tickets: number; onFound: (steps: RotationStep[]) => void; onError: (text: string) => void }) {
  const [actions, setActions] = useState(usualActions(tickets));
  const [cancel, setCancel] = useState<(() => void) | null>(null);
  const running = useRef<(() => void) | null>(null);
  useEffect(() => () => running.current?.(), []);
  // A result for a battle that changed meanwhile (tickets, target) would be out of date.
  useEffect(() => { running.current?.(); running.current = null; setCancel(null); }, [session]);
  const stop = () => { running.current?.(); running.current = null; setCancel(null); };
  function find() {
    const search = startFinder({ session, maxActions: actions });
    running.current = search.cancel;
    setCancel(() => search.cancel);
    search.steps.then(onFound, (e) => onError(message(e))).finally(() => { running.current = null; setCancel(null); });
  }
  return (
    <div className="rot-finder">
      <p className="helper">Pick a move to start, or let the finder look for a strong order with these builds.</p>
      <label className="field"><span>Actions before the team falls</span>
        <input type="number" min={FINDER_ACTIONS.min} max={FINDER_ACTIONS.max} value={actions} disabled={Boolean(cancel)}
          onChange={(e) => setActions(Number(e.target.value))} /></label>
      {cancel
        ? <div className="button-row"><span role="status">Searching, about {actions > 9 ? "a minute" : "half a minute"}…</span><button className="ghost-button" type="button" onClick={stop}>Stop</button></div>
        : <button className="ghost-button" type="button" disabled={!(actions >= FINDER_ACTIONS.min && actions <= FINDER_ACTIONS.max)} onClick={find}>Find a rotation</button>}
      <small className="muted-text">With {count(tickets, "ticket")} a team usually gets about {usualActions(tickets)} actions. Check that you survive that long.</small>
    </div>
  );
}

/** Every move of the three pairs with the damage it would do next. One press adds it. */
function MovePicker({ session, kit, label, catalog, busy, onAct, onEvent }: {
  session: BattleSession; kit: BattleKit; label: (pairId: string) => string; catalog: TeamSetupProps["catalog"]; busy: boolean;
  onAct: (action: SessionAction) => void; onEvent: (change: (s: BattleSession) => BattleSession) => void;
}) {
  const next = useMemo(() => new Map<SessionAction, { damage: number; waited: number; why: string }>(session.actions.map((action) => {
    try {
      const { preview, waited } = withGauge(kit.engine, session, action);
      const damage = (preview.across?.perEnemy ?? []).reduce((s, hit) => s + hit.rolls.reduce((t, r) => t + r.damage, 0) / hit.rolls.length, 0);
      return [action, { damage, waited, why: "" }] as const;
    } catch (e) {
      return [action, { damage: 0, waited: 0, why: message(e) }] as const;
    }
  })), [session, kit]);
  return (
    <div className="rot-pairs">
      {session.builds.map(({ pair }) => {
        const state = session.battle.pairStates[pair.id];
        const forms = [...new Set([pair.baseForm, ...(pair.forms ?? []).map((f) => f.name)].filter((f): f is string => Boolean(f)))];
        const hp = state?.currentHPPercent ?? 100;
        const boosts = state ? [state.attackRank && `Atk ${rank(state.attackRank)}`, state.specialAttackRank && `Sp. Atk ${rank(state.specialAttackRank)}`, state.criticalRateRank && `Crit ${rank(state.criticalRateRank)}`,
          state.physicalMovesUpNext && `Physical next ${rank(state.physicalMovesUpNext)}`, state.specialMovesUpNext && `Special next ${rank(state.specialMovesUpNext)}`,
          state.syncMoveUpNext && `Sync next ${rank(state.syncMoveUpNext)}`, state.superEffectiveUpNext && "Supereffective next", ...state.statusConditions].filter(Boolean) : [];
        return (
          <article key={pair.id} className="rot-pair">
            <header><TeamPreview team={[pair.trackerPairId]} catalog={catalog} /><strong>{label(pair.trackerPairId)}</strong></header>
            <div className="rot-marks">{boosts.map((b) => <small key={String(b)}>{b}</small>)}</div>
            <div className="rot-moves">
              {session.actions.filter((a) => a.actorPairId === pair.id && kit.engine.hasMove(session.battle, a)).map((a) => {
                const n = next.get(a)!;
                const left = a.maximumUses ? state?.remainingUses?.[a.id.split("@")[0]!] ?? a.maximumUses : null;
                const wait = a.kind === "sync" ? session.battle.syncCountdown : 0;
                const facts = [wait ? `countdown ${wait}` : "", a.gaugeCost ? `${a.gaugeCost} gauge` : "", left !== null ? `${left} left` : ""].filter(Boolean).join(" · ");
                return (
                  <button key={a.id} type="button" className={`rot-move ${a.kind === "sync" ? "sync" : ""}`} disabled={busy || Boolean(n.why)} title={n.why || (n.waited ? `Waits for ${n.waited} more gauge` : "")} onClick={() => onAct(a)}>
                    <span>{a.label}{facts && <small>{facts}</small>}</span>
                    {n.damage > 0 && <strong>{formatDamage(n.damage)}</strong>}
                  </button>
                );
              })}
            </div>
            <div className="rot-pair-state">
              <label>HP <input type="number" min={1} max={100} defaultValue={hp} key={`${hp}-${session.history.length}`} aria-label={`${label(pair.trackerPairId)} HP percent`}
                onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v <= 100 && v !== hp) onEvent((s) => kit.engine.recordHp(s, pair.id, v)); }} />%</label>
              {forms.length > 1 && (
                <label>Form <select value={state?.form ?? pair.baseForm ?? forms[0]} onChange={(e) => onEvent((s) => kit.engine.recordForm(s, pair.id, e.target.value))}>
                  {forms.map((f) => <option key={f} value={f}>{f}</option>)}
                </select></label>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

/** One step opened: what happened by chance, its place in the rotation and a note. Any change plays the rotation again. */
/** The steps in rows, each what fits before an enemy attack. A step moves by its handle, by the arrow keys on it, or by the buttons under it. */
function StepRows({ health, session, steps, rows, catalog, selected, editable, onSelect, onMove, onRows, details }: {
  health: ReturnType<typeof healthOf>; session: BattleSession; steps: RotationStep[]; rows: number[] | null; catalog: TeamSetupProps["catalog"]; selected: number | null; editable: boolean;
  onSelect: (step: number | null) => void; /** Says where the step ended up. */ onMove: (step: number, to: Place) => number | undefined; onRows: (rows: number[] | null) => void; details: (step: number) => React.ReactNode;
}) {
  const usual = useMemo(() => ruleOf(session), [session]);
  const starts = rows ?? usual.starts;
  const ranges = rowRanges(starts, steps.length);
  const { drag, handle } = useStepDrag(onMove);
  const list = useRef<HTMLOListElement>(null);
  const focus = useRef<number | null>(null);
  // The step moved by key keeps the focus, also when it is in another row now.
  useLayoutEffect(() => {
    if (focus.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-step="${focus.current}"] .step-handle`)?.focus();
    focus.current = null;
  });
  const go = (step: number, by: -1 | 1) => { const to = nextPlace(starts, steps.length, step, by); return to && (() => onMove(step, to)); };
  const target = drag?.place;
  const dropClass = (row: number, others: number) => (target?.row === row && target.at >= others ? "drop-end" : "");
  return (
    <>
      {steps.length > 1 && editable && <p className="helper">Each row is what fits before an enemy attack. Drag moves between rows, for example when the enemies still can't move.{" "}
        {rows && <button type="button" className="link-button" onClick={() => onRows(null)}>Use the usual rows</button>}</p>}
      <ol className={`step-rows ${drag ? "dragging" : ""}`} ref={list}>
        {ranges.map(([from, to], r) => {
          const own = Array.from({ length: to - from }, (_, k) => from + k), others = own.filter((i) => i !== drag?.step);
          return (
            <li key={r} data-row={r} className={dropClass(r, others.length)}>
              {r > 0 && <div className="tl-attack"><span>Enemies attack</span></div>}
              <ol aria-label={`Row ${r + 1}`}>
                {own.map((i) => {
                  const step = steps[i]!, turn = session.history[i]!;
                  const damage = sum(turnDamage(turn));
                  const pair = session.builds.find((b) => b.pair.id === step.actorId)?.pair;
                  const aim = step.kind === "action" && session.enemies.length > 1 && turn.perEnemy.length === 1 ? session.enemies.find((e) => e.id === step.targetId)?.label : null;
                  const [earlier, later] = [go(i, -1), go(i, 1)];
                  return (
                    <li key={i} data-step={i} className={`${selected === i ? "selected" : ""} ${drag?.step === i ? "dragged" : ""} ${target?.row === r && others[target.at] === i ? "drop-before" : ""}`}>
                      {i > from && usual.lost.includes(i) && <span className="tl-lost">Flinch: attack lost</span>}
                      <div className="step-line">
                        {editable && steps.length > 1 && (
                          <button type="button" className="step-handle" aria-label={`Move ${step.label}, step ${i + 1} in row ${r + 1}. Arrow keys move it.`} title="Drag to move" {...handle(i)}
                            onKeyDown={(e) => {
                              const move = e.key === "ArrowUp" ? earlier : e.key === "ArrowDown" ? later : null;
                              if (e.key === "ArrowUp" || e.key === "ArrowDown") e.preventDefault();
                              const at = move?.();
                              if (at !== undefined) focus.current = at;
                            }}><span aria-hidden="true">⠿</span></button>
                        )}
                        <button type="button" className="rot-step" aria-expanded={selected === i} onClick={() => onSelect(selected === i ? null : i)}>
                          <span className="rot-n">{i + 1}</span>
                          {pair ? <TeamPreview team={[pair.trackerPairId]} catalog={catalog} /> : <span />}
                          <span className="rot-step-name">{step.label}{aim && damage > 0 && <small>{aim}</small>}{step.note && <small>{step.note}</small>}
                            {health[i]?.calls.map((c) => <small key={c.enemyId} className={isGamble(c) ? "tl-note" : ""}>{isGamble(c) ? `Counts on a ${faintLuck(c)}` : c.down && `${c.label} down`}</small>)}</span>
                          <span className="num">{damage > 0 ? formatDamage(damage) : ""}</span>
                        </button>
                      </div>
                      {selected === i && editable && (
                        <div className="step-more">
                          <div className="button-row">
                            <button className="ghost-button" type="button" disabled={!earlier} onClick={() => earlier?.()}>Earlier</button>
                            <button className="ghost-button" type="button" disabled={!later} onClick={() => later?.()}>Later</button>
                            {i > 0 && <button className="ghost-button" type="button" onClick={() => onRows(toggleRow(starts, i))}>{i === from ? "Join the row above" : "Enemies attack before this"}</button>}
                          </div>
                          {details(i)}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              {health[to - 1] && <HealthList health={health[to - 1]!.health} title="Health left after this row" />}
            </li>
          );
        })}
        {drag && <li data-row={ranges.length} className={`step-new-row ${target?.row === ranges.length ? "active" : ""}`}>New row</li>}
      </ol>
    </>
  );
}

function StepDetails({ session, kit, steps, index, developer, onEdit, calls, onFaint }: {
  session: BattleSession; kit: BattleKit; steps: RotationStep[]; index: number; developer: boolean; calls: readonly FaintCall[]; onFaint: (enemyId: string, down: boolean) => void; onEdit: (steps: RotationStep[], select: number | null) => void;
}) {
  const step = steps[index]!;
  const preview = useMemo((): ActionPreview | null => {
    if (step.kind !== "action") return null;
    let before = replayRotation(kit.engine, rewindSession(session), steps.slice(0, index)).session;
    const action = before.actions.find((a) => a.id === step.actionId && a.actorPairId === step.actorId);
    if (step.targetId && before.enemies.some((e) => e.id === step.targetId && !e.fainted)) before = kit.engine.setTarget(before, step.targetId);
    // A battle file that can't be played again keeps its steps, possible or not.
    try { return action ? withGauge(kit.engine, before, action).preview : null; } catch { return null; }
  }, [session, index]);
  const change = (patch: Partial<RotationStep>) => onEdit(steps.map((s, i) => (i === index ? { ...s, ...patch } as RotationStep : s)), index);
  const chances = preview?.outcomes.filter((o) => o.optional) ?? [];
  const toggle = (id: string, group: string | undefined, on: boolean) => {
    if (step.kind !== "action") return;
    const sameGroup = new Set(group ? chances.filter((o) => o.group === group).map((o) => o.id) : []);
    change({ selected: on ? [...step.selected.filter((x) => !sameGroup.has(x)), id] : step.selected.filter((x) => x !== id) });
  };
  return (
    <div className="rot-details">
      {calls.filter(isGamble).map((c) => <FaintChoice key={c.enemyId} call={c} onPick={(down) => onFaint(c.enemyId, down)} />)}
      {step.kind === "action" && chances.length > 0 && (
        <fieldset>
          <legend>Did these happen?</legend>
          {chances.map((o) => (
            <label key={o.id} className="inline-check">
              <input type="checkbox" checked={step.selected.includes(o.id)} onChange={(e) => toggle(o.id, o.group, e.target.checked)} />{luckText(o.label).replace(/^Passive /, "")}
            </label>
          ))}
        </fieldset>
      )}
      <label className="field"><span>Note</span><input defaultValue={step.note} maxLength={200} onBlur={(e) => { if (e.target.value !== step.note) change({ note: e.target.value }); }} /></label>
      {developer && step.kind === "action" && (
        <>
          <label className="field"><span>Observed damage</span><input type="number" min={0} defaultValue={step.observed ?? ""} onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== step.observed) change({ observed: v }); }} /></label>
          <label className="field"><span>Seconds</span><input type="number" min={0} step={0.1} defaultValue={step.durationSeconds || ""} onBlur={(e) => { const v = Number(e.target.value) || 0; if (v !== step.durationSeconds) change({ durationSeconds: v }); }} /></label>
          {session.history[index]!.outcomes.length > 0 && <small>Applied: {session.history[index]!.outcomes.join("; ")}</small>}
          {preview?.damage && (
            <details>
              <summary>Calculation</summary>
              <div className="damage-details">
                <span className={`exact-badge ${preview.damage.exact ? "exact" : "inexact"}`}>{preview.damage.exact ? "engine: exact" : "engine: not exact"}</span>
                <ul>{preview.damage.assumptions.map((a, i) => <li key={i}>{a}</li>)}{preview.damage.warnings.map((w, i) => <li key={`w${i}`} className="warning">{w.message}</li>)}</ul>
                <ol className="trace">{preview.damage.damage.trace.map((t, i) => <li key={i}><span>{t.label}</span> <code>{t.operation}</code> {t.input.toLocaleString()} → {t.output.toLocaleString()}</li>)}</ol>
              </div>
            </details>
          )}
        </>
      )}
      <div className="button-row">
        <button className="ghost-button danger" type="button" onClick={() => onEdit(steps.filter((_, i) => i !== index), null)}>Remove</button>
      </div>
    </div>
  );
}
