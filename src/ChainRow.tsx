// A rotation with several attacks in the list (Rotations.tsx). Each attack is still the rotation it points to, so a better version of
// that one shows here too.
import { luckNote, outcomeText, stageOutcome } from "./lib/attack-chain";
import type { AttackChain } from "./lib/attack-chains-data";
import { attemptPattern, readPlay } from "./lib/attempt-play";
import { parameterName } from "./lib/battle-parameters";
import { endsText } from "./lib/chain-ends";
import { chainOf, type ChainAnswer, type ChainResult } from "./lib/chain-results";
import { formatDamage } from "./lib/damage-log";
import type { PlayedStep } from "./lib/play-chain";
import { lineOf } from "./lib/rotation-list";
import type { SavedSimulation } from "./lib/simulations-data";
import { GuestBadge } from "./GuestBadge";
import { count } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { GymChallengeLeader, PairCatalog } from "./types";

/** Average damage per ticket; undefined while it is worked out, null when it can't be. */
export function chainDamage(chain: AttackChain, answer: ChainAnswer | undefined): number | null | undefined {
  if (!answer) return undefined;
  const result = chainOf(answer);
  return result && result.played.steps.reduce((sum, s) => sum + (s.damage ?? 0), 0) / chain.attempts.reduce((sum, a) => sum + a.tickets, 0);
}
/** The most damage per ticket of one attack, for the length of the bars. */
export const chainWidest = (chain: AttackChain, result: ChainResult | null) => Math.max(0, ...(result?.played.steps.map((s) => (s.damage ?? 0) / (chain.attempts.find((a) => a.id === s.id)?.tickets ?? 1)) ?? []));

/** What one attack did to the center and to the sides together. */
function split(steps: readonly PlayedStep[], i: number): [number, number, number] {
  const left = (e: PlayedStep["health"][number] | undefined, full: number | null) => e?.left?.mean ?? full ?? 0;
  const [center = 0, ...sides] = steps[i]!.health.map((e, j) => Math.max(0, left(steps[i - 1]?.health[j], e.maxHp) - left(e, e.maxHp)));
  return [center, sides.reduce((s, d) => s + d, 0), sides.length];
}

export function ChainRow({ unsaved, chain, answer, damage, most, leader, simulations, catalog, folders }: {
  chain: AttackChain; answer: ChainAnswer | undefined; damage: number | null | undefined; most: number; leader: GymChallengeLeader | undefined; simulations: readonly SavedSimulation[]; catalog: PairCatalog;
  /** The other folders of the gym it is in. */ folders: readonly string[]; /** Has changes that are only in this browser. */ unsaved: boolean;
}) {
  const result = chainOf(answer), played = result?.played;
  return (
    <>
      <span className="rotation-title"><strong>{chain.name}</strong><span className="badge" title="Tickets of each attack">{attemptPattern(chain.attempts)}</span>{unsaved && <span className="badge unsaved">Unsaved changes</span>}<GuestBadge name={chain.guestName} /><small>{leader?.leaderName} C{chain.circuit} · {leader?.weaknessType} weak</small>
        {played && <span className={`clear-badge verdict-${{ falls: "clears", maybe: "maybe", stands: "short", unknown: "none" }[played.outcome.kind]}`}>{outcomeText(played.outcome, played.steps.filter((s) => !s.open && !s.over).length)}</span>}
        {folders.map((f) => <span key={f} className="badge">{f}</span>)}</span>
      <span className="rotation-total"><strong>{damage === undefined ? "…" : damage === null ? "?" : formatDamage(damage)}</strong><small>per ticket</small></span>
      {chain.attempts.map((attempt, i) => {
        const at = played?.steps.findIndex((s) => s.id === attempt.id) ?? -1, step = played?.steps[at], play = readPlay(attempt.play);
        const [center, sides, n] = step ? split(played!.steps, at) : [0, 0, 0], width = (d: number) => ({ width: `${(d / attempt.tickets / most) * 100}%` });
        // Newest first, so the first one with this line is the one played.
        const sim = simulations.find((s) => lineOf(s) === play?.rotation?.replace(/#\d+$/, "")), parameter = (play?.own ?? sim?.recipe)?.enemySetup?.parameter;
        const team = attempt.team.length ? attempt.team : sim?.pairIds ?? [];
        return (
          <span key={attempt.id} className="rotation-run">
            <span className="rotation-team">{team.length > 0 && <TeamPreview team={[...team]} catalog={catalog} />}<small>Attack {i + 1}</small></span>
            {answer && !result ? <span className="rot-row-error">{(answer as { error: string }).error}</span> : (
              <span className="rotation-figures">
                <span className="rot-row-bar">{step && !step.open && <><span className="center" style={width(center)} />{sides > 0 && <span className="sides" style={width(sides)} />}</>}</span>
                {sim && <small>{sim.name}</small>}
                {play?.ends && <small>Leaves {endsText(play.ends, leader?.weaknessType ?? "") || "nothing"}</small>}
                {step?.over ? <small>Not needed, every enemy is down</small> : step && !step.open && !play?.ends && <small>{formatDamage(center)} center{n > 0 && ` · ${formatDamage(sides / n)} each side`}{step.actions !== undefined && ` · ${count(step.actions, "action")}`} · {count(attempt.tickets, "ticket")}</small>}
                {parameter && <small>Played with the parameter "{parameterName(parameter)}", whatever this battle has</small>}
                {step?.luck?.length ? <small>{luckNote({ ...stageOutcome([], step.luck), kind: "falls" })}</small> : null}
                {step?.notes.map((t) => <small key={t}>{t}.</small>)}
              </span>
            )}
          </span>
        );
      })}
    </>
  );
}
