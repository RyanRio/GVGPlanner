// Whether the attempts of a battle, one after the other, clear it: under them in the battle plan and in a rotation with several attacks (ChainWindow.tsx). The moves and
// builds of one of them open in the rotation window.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChallengeExport } from "../shared/challenge-export.mjs";
import type { ChainEditing } from "./AttemptPlay";
import { ChainGear } from "./ChainGear";
import { HealthList } from "./HealthList";
import { fieldIn, leftText, luckNote, outcomeText, percent } from "./lib/attack-chain";
import { emptyAttack, readPlay, rotationOptions, type RotationOption } from "./lib/attempt-play";
import { loadBattleKit, type BattleKit } from "./lib/battle-engine";
import type { BattleAttempt } from "./lib/battle-plan";
import type { ChainReality } from "./lib/chain-reality";
import { chainOf, useChainResults, type ChainAnswer, type ChainJob } from "./lib/chain-results";
import { formatDamage } from "./lib/damage-log";
import { shortLabel } from "./lib/pair-label";
import { attackOf, attackRun, type ChainSources } from "./lib/play-chain";
import { rotationsForLeader } from "./lib/rotation-list";
import type { SavedSimulation } from "./lib/simulations-data";
import type { BuildAccess } from "./lib/member-builds-data";
import type { TeamTemplate } from "./lib/team-planning";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { count, message } from "./RotationNotes";
import type { ChainMoves, RotationWindowSetup } from "./RotationWindow";
import type { TeamSetupProps } from "./TeamSetup";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

const RotationWindow = lazy(() => import("./RotationWindow").then((m) => ({ default: m.RotationWindow })));

/** What chains against a leader are worked out from. */
export const chainSources = (slot: number, { simulations, ...rest }: Omit<ChainSources, "options"> & { simulations: readonly SavedSimulation[] }): ChainSources =>
  ({ ...rest, options: rotationOptions(rotationsForLeader(rest.challenge, slot, [...rest.templates], simulations)) });

const NONE: readonly RotationOption[] = [];
const NO_JOBS: readonly ChainJob[] = [];
export interface ChainSetup {
  attempts: readonly BattleAttempt[]; slot: number; circuit: number;
  /** null until everything is loaded. */
  sources: ChainSources | null;
  typeCatalog: readonly TypePairEntry[];
  /** Replaces an attempt whose moves were changed; null when nothing can be changed. */
  onAttempt: ((attempt: BattleAttempt) => void) | null;
  /** What was reported and what the teams did before; keeps its identity while nothing changed. */
  reality?: ChainReality;
  /** Attempts that can't be changed any more, by id. */
  locked?: ReadonlySet<string>;
}
export interface ChainView { editing: ChainEditing; players: boolean; setPlayers: (on: boolean) => void; answer: ChainAnswer | undefined; busy: boolean; attempts: readonly BattleAttempt[]; moves: BattleAttempt | null; closeMoves: () => void }

/** One battle's attempts worked out while they are edited. */
export function useChain({ attempts, slot, circuit, sources, typeCatalog, reality }: ChainSetup): ChainView {
  const [players, setPlayers] = useState(true), [moves, setMoves] = useState<BattleAttempt | null>(null);
  // A battle without attempts is a new empty list every time.
  const worked = attempts.length ? attempts : null;
  const jobs = useMemo((): readonly ChainJob[] => (sources && worked ? [{ key: `${slot}:${circuit}`, attempts: worked, sources, slot, circuit, players, reality }] : NO_JOBS), [worked, sources, slot, circuit, players, reality]);
  const { answers, busy, current } = useChainResults(jobs), answer = answers.get(`${slot}:${circuit}`), isBusy = busy.size > 0 || !current;
  // An attempt's moves are played on what the ones before it leave, so those have to be known.
  const ready = sources !== null && !isBusy;
  const editing: ChainEditing = { options: sources?.options ?? NONE, leaderType: sources?.challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "", typeCatalog, answer, busy: isBusy, onMoves: ready ? setMoves : null };
  return { editing, players, setPlayers, answer, busy: isBusy, attempts, moves, closeMoves: () => setMoves(null) };
}

export function ChainResult({ view, sources, slot, circuit, quiet = false, bars = true, children }: {
  view: ChainView; sources: ChainSources | null; slot: number; circuit: number; /** Only the buttons. */ quiet?: boolean; /** Without them where the enemies are shown already. */ bars?: boolean; /** Buttons. */ children?: ReactNode;
}) {
  const { answer, busy, players, setPlayers } = view, result = chainOf(answer);
  const [gear, setGear] = useState(false), [kit, setKit] = useState<BattleKit | null>(null), [error, setError] = useState("");
  useEffect(() => { if (gear && !kit) loadBattleKit().then(setKit, (e) => setError(message(e))); }, [gear, kit]);
  const field = useMemo(() => (sources ? fieldIn(sources.exported, slot, circuit) : null), [sources, slot, circuit]);
  if (quiet || (!answer && !busy)) return children ? <div className="button-row">{children}</div> : null;
  const played = result?.played, placeOf = (id: string) => view.attempts.findIndex((a) => a.id === id) + 1;
  // A report that nobody planned has no row of its own.
  const open = played?.steps.flatMap((s) => (s.open ? [`Attempt ${placeOf(s.id)} counts as nothing. ${s.notes[0]}`] : placeOf(s.id) ? [] : s.notes)) ?? [], real = played?.steps.filter((s) => s.reported).at(-1);
  const notes = played ? [
    played.outcome.kind === "stands" ? leftText(played.health) : "", luckNote(played.outcome), ...open,
    ...(real ? [`Goes on from the reported HP: ${real.health.map((e) => (e.down ? "down" : e.left ? formatDamage(e.left.mean) : "?")).join(" · ")}`] : []),
  ].filter(Boolean) : [];
  return (
    <section className={`stage-outcome chain-result ${played?.outcome.kind ?? ""}`} aria-label="Do these attempts clear it?" aria-busy={busy}>
      {!answer ? <p>Working out whether these attempts clear it…</p>
        : !played ? <p className="warning">{(answer as { error: string }).error}</p>
        : <p role="status">
          <strong>{outcomeText(played.outcome, played.steps.filter((s) => !s.open && !s.over).length)}</strong>
          {result.since && <small className="warning">It did with {result.since.join(" and ")} as saved when it was picked. A newer version was saved since.</small>}
          {notes.map((t) => <small key={t}>{t}.</small>)}
        </p>}
      {(!players || view.attempts.some((a) => a.memberId)) && <label className="field"><span>Counted with</span>
        <select value={players ? "1" : "0"} onChange={(e) => setPlayers(e.target.value === "1")}><option value="1">The chosen players' own builds</option><option value="0">The levels the rotations are for</option></select></label>}
      {played && bars && <HealthList health={played.health} title="Left at the end" />}
      {children && <div className="button-row">{children}</div>}
      {played && played.attacks.length > 0 && field && played.outcome.kind !== "unknown" && (
        <details className="stage-check" onToggle={(e) => setGear(e.currentTarget.open)}>
          <summary>Gear needed</summary>
          {error ? <p className="warning">{error}</p> : gear && kit && sources && <ChainGear kit={kit} attacks={played.attacks} ends={played.ends} field={field} delaySync leaderType={view.editing.leaderType} teams={sources.templates} catalog={sources.catalog} />}
        </details>
      )}
    </section>
  );
}

/** For the plan's board: null where there is nothing to say. */
export function ChainBadge({ answer }: { answer: ChainAnswer | undefined }) {
  const result = chainOf(answer);
  if (!result || result.played.outcome.kind === "unknown") return null;
  const { outcome, health, steps } = result.played, open = steps.filter((s) => s.open).length;
  const [look, text] = result.since ? ["short", "No longer clears"] : outcome.kind === "falls" ? ["likely", "Calculated to clear"] : outcome.kind === "maybe" ? ["tight", `Calculated to clear in ${percent(outcome.chance)}`]
    : ["unknown", `Calculated: ${formatDamage(health.reduce((s, e) => s + (e.down ? 0 : e.left?.mean ?? 0), 0))} left`];
  return <span className={`clear-badge ${look}`} title={result.since ? `${result.since.join(" and ")} changed since it was picked` : open ? `${count(open, "attempt")} not worked out` : "Worked out from the attempts' rotations"}>{text}</span>;
}

export type WindowProps = Pick<TeamSetupProps, "members" | "access" | "isAdmin" | "onOpenBuild"> & {
  challenge: GymChallenge; exported: ChallengeExport | null; templates: TeamTemplate[]; typeCatalog: TypePairEntry[]; simulations: readonly SavedSimulation[]; circuitCount: number; readOnly: boolean; guestId: string | null; setup: RotationWindowSetup;
  members: ImportedMember[]; access: BuildAccess; catalog: PairCatalog;
  /** After a rotation was saved from here. */ onSaved: () => Promise<void>;
};
/** The attempt whose moves are open, on what the ones before it leave. */
export function useMoves(view: ChainView, chain: ChainSetup): { open: ChainMoves | null; error: string } {
  const { attempts, slot, circuit, sources } = chain, latest = useRef(chain);
  latest.current = chain;
  const { moves } = view, [open, setOpen] = useState<ChainMoves | null>(null), [error, setError] = useState("");
  useEffect(() => {
    setOpen(null); setError("");
    if (!moves || !sources) return;
    let stale = false;
    const index = attempts.findIndex((a) => a.id === moves.id), result = chainOf(view.answer), after = result?.played.before[moves.id] ?? null, was = readPlay(moves.play);
    /** The attempts may have changed while the window was open. */
    const change = (next: (had: BattleAttempt) => BattleAttempt) => { const { attempts: now, onAttempt } = latest.current, had = now.find((a) => a.id === moves.id); if (had) onAttempt?.(next(had)); };
    void (async () => {
      const fresh = !was, empty = was?.own && !was.own.steps.length ? was.own : fresh ? emptyAttack(moves.team, moves.tickets, null) : null;
      const attack = empty ? { recipe: empty, shared: null, team: sources.templates.find((t) => t.id === empty.teamId) ?? null } : await attackOf(moves, sources, { slot, circuit, players: false });
      if (stale) return;
      if (typeof attack === "string") { setError(`${attack}.`); return; }
      const name = sources.options.find((o) => o.key === was?.rotation)?.name, cheered = Boolean(attack.recipe.enemySetup.cheer);
      setOpen({ run: attackRun(attack, circuit), after, name: name ?? moves.team.map((id) => shortLabel(sources.catalog.byId.get(id), id)).join(", ").slice(0, 80), fresh: !name, number: index + 1, locked: !chain.onAttempt || Boolean(chain.locked?.has(moves.id)),
        onKeep: (own, same) => change((had) => {
          const { play: now, ...rest } = had, is = readPlay(now), cheer = Boolean(own.enemySetup.cheer);
          // Changed back: it is the rotation again, unless that was saved in between.
          if (same && (fresh || (is?.rotation === was.rotation && is?.version === was.version))) return { ...rest, tickets: moves.tickets, team: moves.team, ...(was ? { play: { ...was, ...(cheer === cheered ? {} : { cheer }) } } : {}) };
          return { ...rest, tickets: own.tickets, team: own.builds.map((b) => b.pairId), play: { ...is, own, cheer } };
        }),
        onRotation: (id) => change((had) => ({ ...had, play: { rotation: `saved:${id}`, version: id, ...(readPlay(had.play)?.before ? { before: readPlay(had.play)!.before } : {}) } })) });
    })().catch((e) => { if (!stale) setError(message(e)); });
    return () => { stale = true; };
  }, [moves]);
  return { open: open && moves ? open : null, error };
}

/** The moves of one attempt of the battle plan. */
export function AttemptMoves({ view, chain, ...props }: { view: ChainView; chain: ChainSetup } & WindowProps) {
  const { open, error } = useMoves(view, chain);
  if (error) return <p className="warning" role="alert">{error}</p>;
  if (!open || !props.exported) return null;
  return <MovesWindow open={open} slot={chain.slot} circuit={chain.circuit} onClose={view.closeMoves} {...props} />;
}
/** The rotation window on one attempt. */
export function MovesWindow({ open, slot, circuit, onClose, ...props }: { open: ChainMoves; slot: number; circuit: number; onClose: () => void } & WindowProps) {
  return (
    <Suspense fallback={null}>
      <RotationWindow open={{ line: null, slot, teamId: null }} entry={null} chain={open} base={() => undefined} startWithoutSetup={false} circuit={circuit} onSelectBattle={() => {}} folders={null} reports={null}
        onLine={() => {}} onDelete={async () => {}} onClose={onClose} {...props} />
    </Suspense>
  );
}
