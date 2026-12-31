// A rotation with several attacks on the same enemies, open over the list of rotations (Rotations.tsx). One attack at a time is in the
// rotation window (RotationWindow.tsx), on what those before it leave; "All attacks" has them in order, to add, swap, reorder, describe or
// give to a player. Each attack is a saved rotation that others can use too, so changing one asks where the change goes. Unsaved changes
// stay in this browser until they are saved or discarded.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { shortRuleLabel } from "../shared/battle-rule.mjs";
import type { ChallengeExport } from "../shared/challenge-export.mjs";
import type { GridPair } from "../shared/sync-grid.mjs";
import { AttemptEditor } from "./BattleAttemptEditor";
import { ChainResult, chainSources, MovesWindow, useChain, useMoves, type ChainSetup } from "./ChainResult";
import { GuestBadge } from "./GuestBadge";
import { loadBattleKit } from "./lib/battle-engine";
import { notAboutMoves } from "./lib/battle-engine-bridge";
import { chainName, fieldIn } from "./lib/attack-chain";
import { chainKey, dropChainDraft, keepChainDraft, saveAttackChain, type AttackChain, type ChainPick, type OpenChain } from "./lib/attack-chains-data";
import { emptyAttack, hasMoves, readPlay } from "./lib/attempt-play";
import type { OpenBuild } from "./lib/battle-builds";
import { battleRule, battleRuleKey, newAttempt, type BattleAttempt } from "./lib/battle-plan";
import { chainOf } from "./lib/chain-results";
import { knownDamage, type ChainReality } from "./lib/chain-reality";
import type { ClearChecker } from "./lib/clear-check";
import { formatDamage } from "./lib/damage-log";
import { maxContext } from "./lib/max-runs";
import type { BuildAccess } from "./lib/member-builds-data";
import { attackOf } from "./lib/play-chain";
import { saveAttack } from "./lib/save-attack";
import { otherUses } from "./lib/rotation-parts";
import { atLevels, chainAttacks, levelsOf, levelText, variantName, type Levels } from "./lib/rotation-variants";
import type { SavedSimulation } from "./lib/simulations-data";
import { damageProfile, teamFitsBattle, teamsForLeader, type TeamTemplate } from "./lib/team-planning";
import { chainLink, showChainInUrl } from "./lib/tool-link";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { count, message } from "./RotationNotes";
import type { Leave, RotationWindowSetup, Tab, WholeRotation } from "./RotationWindow";
import { fullName, VariantBar, type VariantSet } from "./RotationVariants";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

/** Puts attempts in the plan; says why when it can't. */
export type PlanChain = (slot: number, circuit: number, attempts: BattleAttempt[]) => string | null;
type Where = "everywhere" | "here";
const RIGHT_AWAY: Leave = (then) => then();

export function ChainWindow({ open, all, startAt, challenge, exported, circuitCount, templates, typeCatalog, simulations, members, catalog, access, isAdmin, readOnly, guestId, profileId, checker, usedIn, onPlanChain, onChanged, onSaved, onDelete, onClose, folders, windowSetup, onOpenBuild, variantsOf, onVariant }: {
  /** As for the rotation window. */ variantsOf?: (id: string) => VariantSet; onVariant?: ((chain: ChainPick) => void) | null;
  /** As it is when it opens; what is unsaved wins over what is saved. */ open: OpenChain;
  /** Every saved one; null: this database can't keep them yet. */ all: readonly AttackChain[] | null;
  /** The attack to show first, by id; null: all of them. Left out: the first one with moves. */ startAt?: string | null;
  challenge: GymChallenge; exported: ChallengeExport | null; circuitCount: number; templates: TeamTemplate[]; typeCatalog: TypePairEntry[]; simulations: SavedSimulation[];
  /** With linked guests. */ members: ImportedMember[]; catalog: PairCatalog; access: BuildAccess; isAdmin: boolean; /** The shared guest login: nothing can be saved. */ readOnly: boolean; guestId: string | null; /** Whoever looks at it. */ profileId: string;
  /** What teams without a rotation are expected to do; null when that isn't known. */ checker: ClearChecker | null;
  /** The battles of the plan that use a rotation, by its line. */ usedIn: (line: string) => string[];
  /** null: not theirs to change. */ onPlanChain: PlanChain | null;
  /** After a rotation was saved. */ onChanged: () => Promise<void>; onSaved: (chain: AttackChain, variantOf?: string) => void; /** Asks first; null: not theirs. */ onDelete: ((chain: AttackChain) => void) | null;
  onClose: () => void; /** Under a saved one. */ folders: ReactNode; windowSetup: RotationWindowSetup; onOpenBuild?: OpenBuild;
}) {
  const [chain, setChain] = useState<OpenChain>(open);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  /** Set right away, for what follows a change before the page shows it. */
  const latest = useRef(chain);
  const show = (next: OpenChain) => { latest.current = next; setChain(next); };
  const put = (patch: Partial<OpenChain>) => { show({ ...latest.current, ...patch, changed: true }); setNotice(""); setError(""); };
  useEffect(() => { if (chain.changed && chain.attempts.length) keepChainDraft(challenge.id, chain); else if (!chain.changed) dropChainDraft(challenge.id, chain.id); }, [chain]);
  useEffect(() => { showChainInUrl(chain.id); return () => showChainInUrl(null); }, [chain.id]);

  const { slot, circuit, attempts } = chain, leader = challenge.leaders.find((l) => l.slotNumber === slot) ?? challenge.leaders[0]!;
  const sources = useMemo(() => (exported && fieldIn(exported, slot, circuit) ? chainSources(slot, { exported, challenge, templates, access, catalog, members, simulations }) : null), [exported, slot, circuit, challenge, templates, access, catalog, members, simulations]);
  /** A team without a rotation counts with what it did before. */
  const reality = useMemo((): ChainReality => ({ known: checker ? knownDamage(checker.project(slot, circuit, [...attempts]).runs) : {}, reported: [] }), [checker, slot, circuit, attempts]);
  const setup: ChainSetup = { reality, attempts, slot, circuit, sources, typeCatalog, onAttempt: (next) => put({ attempts: latest.current.attempts.map((a) => (a.id === next.id ? next : a)) }) };
  const view = useChain(setup), played = chainOf(view.answer)?.played ?? null;
  const own = all?.find((c) => c.id === chain.id) ?? null, mine = own !== null && !readOnly && (isAdmin || own.createdBy === profileId);
  const firstName = sources?.options.find((o) => o.key === readPlay(attempts[0]?.play)?.rotation)?.name;
  const title = chain.name.trim() || chainName(firstName ?? `${leader.leaderName} C${circuit}`, attempts.map((a) => a.tickets));

  /* ---------- which attack is open ---------- */
  /** An attack's id; null = all of them. It opens once what the attacks before it leave is known. */
  const [shown, setShown] = useState<string | null>(() => (startAt !== undefined ? startAt : open.attempts.find(hasMoves)?.id ?? null));
  const moves = useMoves(view, setup), { onMoves } = view.editing;
  /** What the open attack started from. */
  const [opened, setOpened] = useState<string | null>(null);
  const target = attempts.find((a) => a.id === shown) ?? null, wanted = target && `${target.id} ${slot} ${circuit}`;
  useEffect(() => {
    if (wanted === opened) return;
    if (view.moves) { view.closeMoves(); return; }
    if (!wanted) setOpened(null); else if (onMoves) { setOpened(wanted); onMoves(target!); }
  }, [wanted, opened, view.moves, onMoves]);
  useEffect(() => { if (moves.error) { setError(moves.error); setShown(null); } }, [moves.error]);
  const goTo = (id: string | null) => { setError(""); setNotice(""); setShown(id); };

  const add = (attempt: BattleAttempt, openIt = false) => { put({ attempts: [...latest.current.attempts, attempt] }); if (openIt) goTo(attempt.id); };
  const last = [...attempts].reverse().find((a) => a.team.length === 3);
  /** The team of the last attack once more, with the builds it has there and no moves yet. */
  const again = () => void run(async () => {
    const before = readPlay(last!.play)?.ends || !hasMoves(last!) ? null : await attackOf(last!, sources!, { slot, circuit, players: false });
    const { rows: _, ...recipe } = before && typeof before !== "string" ? before.recipe : emptyAttack(last!.team, last!.tickets, null);
    // Whether a Break or the weather has run out is about the moves it doesn't have.
    const enemySetup = notAboutMoves(recipe.enemySetup);
    add({ ...newAttempt(), memberId: last!.memberId, tickets: last!.tickets, team: [...last!.team], play: { own: { ...recipe, enemySetup, steps: [] } } }, true);
  });
  const run = async (what: () => Promise<void>) => { setBusy(true); setError(""); try { await what(); } catch (e) { setError(message(e)); } finally { setBusy(false); } };

  /* ---------- saving ---------- */
  const [asking, setAsking] = useState<{ name: string; uses: string[]; answer: (where: Where | null) => void } | null>(null);
  /** Guests only change what is theirs, and an attack of an older rotation is saved together with the others of it. */
  const mayChange = (line: string) => { const run = sources?.options.find((o) => o.key === line)?.run; return Boolean(run && !run.before && !run.saved.recipe?.next?.length && (guestId === null || run.guestId === guestId)); };
  async function store(copy: boolean) {
    if (!sources) throw new Error(`C${circuit} has no enemy stats for this leader yet.`);
    const now = latest.current, into = !copy && mine ? own!.id : null;
    const changedHere = (a: BattleAttempt) => { const had = readPlay(own?.attempts.find((x) => x.id === a.id)?.play), is = readPlay(a.play); return JSON.stringify(had?.own) !== JSON.stringify(is?.own) || had?.rotation !== is?.rotation; };
    // Every question first, so nothing is saved halfway when somebody goes back.
    const todo: { attempt: BattleAttempt; line: string | null }[] = [], settled = new Map<string, Where>();
    for (const attempt of now.attempts) {
      const play = readPlay(attempt.play), option = sources.options.find((o) => o.key === play?.rotation);
      if (!play?.own?.steps.length || (option && !changedHere(attempt))) continue;
      if (!option) { todo.push({ attempt, line: null }); continue; }
      if (!mayChange(option.key)) continue;
      const uses = otherUses(option.key, { chains: all ?? [], inside: copy ? null : now.id, inPlan: usedIn(option.key) });
      const twice = now.attempts.some((a) => a.id !== attempt.id && readPlay(a.play)?.rotation === option.key);
      if (twice) uses.unshift("another attack here");
      let where = settled.get(option.key) ?? (uses.length ? null : "everywhere");
      if (!where) {
        where = await new Promise<Where | null>((answer) => setAsking({ name: option.name, uses, answer }));
        setAsking(null);
        if (!where) return;
      }
      settled.set(option.key, twice ? "here" : where);
      if (where === "everywhere") todo.push({ attempt, line: option.key });
    }
    const saved = new Map<string, BattleAttempt>(), name = copy && own && title === own.name ? `${title.slice(0, 73)} (copy)` : title;
    try {
      for (const { attempt, line } of todo) {
        const { own: attack, ...play } = readPlay(attempt.play)!, option = sources.options.find((o) => o.key === line) ?? null, sim = option?.run.saved, at = now.attempts.indexOf(attempt);
        const on = sim && (sim.leaderSlot === null || sim.leaderSlot === slot) && fieldIn(sources.exported, slot, sim.circuit) ? sim.circuit : circuit;
        const id = await saveAttack(attack!, { name: sim?.name || `${title.slice(0, 64)} · attack ${at + 1}`, challengeId: challenge.id, context: maxContext(slot, { exported: sources.exported, challenge, circuit: on, access, catalog, cheer: false }),
          team: option?.run.team ?? templates.find((t) => t.id === attack!.teamId) ?? null, before: played?.before[attempt.id] ?? null, into: option?.run ?? null });
        const { cheer } = attack!.enemySetup;
        saved.set(attempt.id, { ...attempt, tickets: attack!.tickets, play: { ...play, rotation: line ?? `saved:${id}`, version: id, ...(cheer || play.cheer !== undefined ? { cheer: Boolean(cheer) } : {}), ...(line ? {} : { part: true }) } });
      }
    } finally {
      // Also what was saved before something went wrong, so it isn't saved twice.
      if (saved.size) { await onChanged(); put({ attempts: latest.current.attempts.map((a) => saved.get(a.id) ?? a) }); }
    }
    const stored = await saveAttackChain(challenge.id, { ...latest.current, name }, into);
    dropChainDraft(challenge.id, now.id);
    onSaved(stored, copy ? undefined : now.variantOf);
    show({ id: stored.id, name: stored.name, slot: stored.slot, circuit: stored.circuit, attempts: latest.current.attempts, changed: false });
    setNotice(`Saved as "${stored.name}".`);
  }
  const canKeep = !readOnly && all !== null && attempts.length > 0 && sources !== null && !view.busy;
  const onSave = canKeep && (!own || mine) && (chain.changed || !own) ? () => store(false) : null, onCopy = canKeep && own ? () => store(true) : null;
  const discard = () => { if (!window.confirm(own ? "Discard the unsaved changes?" : `Discard "${title}"? It was never saved.`)) return; dropChainDraft(challenge.id, chain.id); if (!own) { show({ ...latest.current, changed: false }); onClose(); return; }
    view.closeMoves(); setOpened(null); show({ id: own.id, name: own.name, slot: own.slot, circuit: own.circuit, attempts: structuredClone(own.attempts), changed: false }); goTo(own.attempts.find(hasMoves)?.id ?? null); };
  const [copied, setCopied] = useState(false);

  /* ---------- variants ---------- */
  const inSet = variantsOf && (chain.id || chain.variantOf) ? variantsOf(chain.id ? chainKey(chain.id) : chain.variantOf!) : null;
  const recipeFor = (line: string) => sources?.options.find((o) => o.key === line)?.run.saved.recipe ?? null;
  const levelPairs = [...levelsOf(chainAttacks(chain, recipeFor))].map(([id, level]) => ({ id, level }));
  /** The same attacks for other levels, each with moves of its own, so that the rotations they come from stay as they are. */
  const makeVariant = !inSet || !onVariant || !sources || !levelPairs.length ? null : (levels: Levels) => void run(async () => {
    const kit = await loadBattleKit(), now = latest.current, engineIds = kit.crosswalk(Object.keys(levels)).byGvgId, pairs = new Map(await Promise.all(Object.keys(levels).map(async (id) => [id, await kit.loadPair(engineIds.get(id)!)] as const)));
    const next: BattleAttempt[] = [];
    for (const attempt of now.attempts) {
      const play = readPlay(attempt.play), attack = hasMoves(attempt) ? await attackOf(attempt, sources, { slot, circuit, players: false }) : null;
      if (attack && typeof attack === "string") throw new Error(`Attack ${next.length + 1}: ${attack}.`);
      const own = attack && typeof attack !== "string" ? atLevels(attack.recipe, levels, (id) => pairs.get(id) as unknown as GridPair | undefined) : null;
      next.push({ ...attempt, id: newAttempt().id, ...(own ? { play: { own, ...(play?.before ? { before: play.before } : {}), cheer: Boolean(own.enemySetup.cheer) } } : {}) });
    }
    onVariant({ name: variantName(title, [...levelsOf(next.flatMap((a) => (a.play?.own ? [a.play.own] : []))).values()]), slot, circuit, attempts: next, variantOf: inSet.base });
  });
  const variants = (leave: Leave) => inSet && <VariantBar id={chain.id && chainKey(chain.id)} set={inSet} newLabel={levelText(levelPairs.map((p) => p.level)) ?? fullName(levelPairs.map((p) => p.id), catalog)} pairs={levelPairs} catalog={catalog} busy={busy} go={leave} onMake={makeVariant && ((levels) => leave(() => makeVariant(levels)))} onError={setError} />;

  /* ---------- parts of the page, around one attack and with all of them ---------- */
  const total = played ? played.steps.reduce((sum, s) => sum + (s.damage ?? 0), 0) : null;
  const facts = <>{leader.leaderName} C{circuit}{total !== null && ` · ${formatDamage(total)} in all`} {chain.changed && <span className="badge unsaved">Unsaved changes</span>} <GuestBadge name={own?.guestName ?? null} /></>;
  const strip = (leave: Leave) => (
    <ol className="chain" aria-label="Attacks">
      {attempts.map((a, i) => {
        const step = played?.steps.find((s) => s.id === a.id), left = step?.health.map((e) => (e.down ? "down" : e.left ? formatDamage(e.left.mean) : "?")).join(" · ");
        return (
          <li key={a.id}><button type="button" aria-current={a.id === shown ? "step" : undefined} onClick={() => { if (a.id !== shown) leave(() => goTo(hasMoves(a) ? a.id : null)); }}>
            {a.team.length > 0 && <TeamPreview team={a.team} catalog={catalog} />}
            <span><strong>Attack {i + 1}</strong><small>{count(a.tickets, "ticket")}</small></span>
            <span className="num">{!step ? (view.busy ? "…" : "") : step.over ? "Not needed" : step.open ? "Not known" : formatDamage(step.damage ?? 0)}{step && !step.over && left && <small>{step.health.every((e) => e.down) ? "all down" : `left ${left}`}</small>}</span>
          </button></li>
        );
      })}
      <li className="chain-all"><button type="button" aria-current={shown === null ? "step" : undefined} onClick={() => { if (shown !== null) leave(() => goTo(null)); }}><span><strong>All attacks</strong><small>Add, swap or reorder</small></span></button></li>
    </ol>
  );
  const settings = () => (<>
    <label className="field"><span>Leader</span><select value={slot} disabled={busy} onChange={(e) => put({ slot: Number(e.target.value) })}>{challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}</select></label>
    <label className="field"><span>Circuit</span><select value={circuit} disabled={busy} onChange={(e) => put({ circuit: Number(e.target.value) })}>{Array.from({ length: Math.max(circuitCount, circuit) }, (_, i) => <option key={i + 1} value={i + 1}>C{i + 1}</option>)}</select></label>
  </>);
  const result = (leave: Leave) => (
    <ChainResult view={view} sources={sources} slot={slot} circuit={circuit} bars={shown === null}>
      {onPlanChain && <button className="ghost-button" type="button" onClick={() => leave(() => {
        if (!window.confirm(`Replace the planned attempts of ${leader.leaderName} C${circuit} with these attacks? The plan is only saved once you press Save plan.`)) return;
        const why = onPlanChain(slot, circuit, latest.current.attempts.map((a) => { const { part: _, ...play } = readPlay(a.play) ?? {}; return a.play ? { ...a, play } : a; }));
        if (why) setError(why); else onClose();
      })}>Put in the battle plan</button>}
    </ChainResult>
  );
  const footer = (leave: Leave) => (<>
    <div className="button-row">
      {own && !chain.changed && <button className="ghost-button" type="button" onClick={() => void run(async () => { await navigator.clipboard.writeText(chainLink(own.id, { plan: challenge.id, tool: "rotations" })); setCopied(true); window.setTimeout(() => setCopied(false), 2000); })}>{copied ? "Link copied" : "Copy link to all attacks"}</button>}
      {chain.changed && <button className="ghost-button" type="button" disabled={busy} onClick={discard}>Discard changes</button>}
      {own && mine && onDelete && <button className="ghost-button danger" type="button" disabled={busy} onClick={() => leave(() => onDelete(own))}>Delete all attacks</button>}
    </div>
    {own && folders}
  </>);
  const note = readOnly ? "With the shared guest login nothing can be saved. This stays in this browser." : all === null ? "This can't be saved yet, because the database hasn't been updated for it. It stays in this browser." : own && !mine && chain.changed ? `Only an admin or whoever saved "${own.name}" can change it, so save yours as a copy.` : "";
  const before = played?.steps.slice(0, Math.max(0, played.steps.findIndex((s) => s.id === shown))) ?? [], tab = useRef<Tab>("timeline");
  const whole: WholeRotation = { tab, earlier: before.reduce((sum, s) => sum + (s.damage ?? 0), 0), name: chain.name, onName: (name) => put({ name }), title, facts, changed: chain.changed, isNew: !own, onSave: onSave && (() => guarded(onSave)), onCopy: onCopy && (() => guarded(onCopy)), attacks: strip, settings, result, footer, variants, variantSet: inSet, id: chain.id && chainKey(chain.id), onVariant: makeVariant };
  /** The window around an attack shows its own errors. */
  async function guarded(what: () => Promise<void>) { setBusy(true); try { await what(); } finally { setBusy(false); } }

  const dialog = useRef<HTMLDialogElement>(null), inAttack = shown !== null && moves.open !== null && opened === wanted;
  useEffect(() => { if (!inAttack && dialog.current && !dialog.current.open) { dialog.current.showModal(); dialog.current.focus(); } }, [inAttack]);
  const teams = useMemo(() => {
    const forLeader = teamsForLeader(templates, challenge, slot), rule = battleRuleKey(challenge, circuit, slot);
    return { attack: forLeader.filter((t) => t.purpose === "attack" && teamFitsBattle(t, damageProfile(t, typeCatalog, catalog.byId), rule, leader.weaknessType)), setup: forLeader };
  }, [templates, challenge, slot, circuit, typeCatalog, catalog, leader.weaknessType]);
  const rule = shortRuleLabel(battleRuleKey(challenge, circuit, slot)) && battleRule(challenge, circuit, slot);
  return (<>
    {inAttack ? (
      <MovesWindow key={opened} open={{ ...moves.open!, whole }} slot={slot} circuit={circuit} onClose={onClose} challenge={challenge} exported={exported} templates={templates} typeCatalog={typeCatalog} simulations={simulations} circuitCount={circuitCount}
        members={members} catalog={catalog} access={access} isAdmin={isAdmin} readOnly={readOnly} guestId={guestId} setup={windowSetup} onOpenBuild={onOpenBuild} onSaved={onChanged} />
    ) : (
      <dialog ref={dialog} className="rotation-window" tabIndex={-1} aria-label={title} onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); onClose(); }}>
        <header className="rotation-window-head" data-window-head>
          <div className="rot-title"><input aria-label="Rotation name" value={chain.name} maxLength={80} placeholder={title} onChange={(e) => put({ name: e.target.value })} /><span>{facts}</span></div>
          <div className="button-row">
            {onSave && <button className="primary-button" type="button" disabled={busy} onClick={() => void run(onSave)}>{own ? "Save" : "Save as new"}</button>}
            {onCopy && <button className={mine || !chain.changed ? "ghost-button" : "primary-button"} type="button" disabled={busy} onClick={() => void run(onCopy)}>Save as copy</button>}
            <button className="ghost-button" type="button" onClick={onClose}>Close</button>
          </div>
        </header>
        <div className="rotation-window-body">
          {error && <p className="warning" role="alert">{error}</p>}
          {notice && <p className="helper" role="status">{notice}</p>}
          {note && <p className="helper">{note}</p>}
          {strip(RIGHT_AWAY)}
          {shown !== null ? <p className="helper" role="status">Working out what the attacks before it leave…</p> : <>
            {variants(RIGHT_AWAY)}
            <div className="damage-controls">{settings()}</div>
            {rule && <p className="helper">{rule}</p>}
            {!sources && <p className="warning">C{circuit} has no enemy stats for this leader yet, so nothing can be worked out.</p>}
            <section className="chain-open" aria-label="All attacks">
              <AttemptEditor attempts={attempts} members={members} catalog={catalog} readOnly={false} withDays={false} teamOptions={teams} onChange={(next) => put({ attempts: next })}
                chain={sources ? { ...view.editing, parts: !readOnly, onMoves: onMoves && ((a) => { if (!a.play) put({ attempts: latest.current.attempts.map((x) => { if (x.id !== a.id) return x; const { play: _, ...rest } = x; return rest; }) }); goTo(a.id); }) } : undefined} />
              <div className="button-row">
                {last && sources && <button className="ghost-button" type="button" disabled={busy || attempts.length >= 30} onClick={again}>+ Same team again</button>}
                <button className="ghost-button" type="button" disabled={attempts.length >= 30} onClick={() => add({ ...newAttempt(), tickets: 1 })}>+ Other attack</button>
                <button className="ghost-button" type="button" disabled={attempts.length >= 30} onClick={() => add(newAttempt("setup"))}>+ Setup run</button>
              </div>
              {attempts.length > 0 && result(RIGHT_AWAY)}
            </section>
          </>}
          <footer className="rotation-window-more">{footer(RIGHT_AWAY)}</footer>
        </div>
      </dialog>
    )}
    {asking && <AskWhere {...asking} />}
  </>);
}

/** Before a rotation that others use is changed. */
function AskWhere({ name, uses, answer }: { name: string; uses: string[]; answer: (where: Where | null) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="ask-where" aria-label="Where should the change count?" onCancel={(e) => { e.preventDefault(); answer(null); }}>
      <h3>Change "{name}" everywhere?</h3>
      <p>It is also in {new Intl.ListFormat("en-US").format(uses)}.</p>
      <div className="button-row">
        <button className="primary-button" type="button" onClick={() => answer("here")}>Only here</button>
        <button className="ghost-button" type="button" onClick={() => answer("everywhere")}>Everywhere</button>
        <button className="ghost-button" type="button" onClick={() => answer(null)}>Cancel</button>
      </div>
    </dialog>
  );
}

