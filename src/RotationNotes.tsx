// What stands next to a rotation's damage: what it needs beforehand, what it counts on, whether it clears, and what its setup run is
// for. Used by the list (Rotations.tsx) and the rotation window (RotationWindow.tsx).
import { useDeveloperMode } from "./lib/settings";
import { useMemo } from "react";
import { outcomeText, type StageOutcome } from "./lib/attack-chain";
import { parameterName } from "./lib/battle-parameters";
import type { EnemySetupState } from "./lib/battle-engine-bridge";
import { formatDamage } from "./lib/damage-log";
import { isFaintLuck } from "./lib/enemy-health";
import type { MaxRun } from "./lib/max-rotation";
import { afterSetup, type MaxResult } from "./lib/max-runs";
import { clearVerdict, isChain, isNeutral, runNeeds, setupParts, setupUse, type RotationEntry, type RotationRunSource } from "./lib/rotation-list";
import { luckOdds } from "./lib/rotation-replay";
import type { AttackView } from "./lib/rotation-work";
import { suggestSetupTeams } from "./lib/setup-effects";
import type { SavedSimulation } from "./lib/simulations-data";
import type { TeamTemplate } from "./lib/team-planning";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { TeamPreview } from "./TeamPreview";
import type { PairCatalog } from "./types";

export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export const message = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e));
export const isRun = (r: MaxResult | undefined): r is MaxRun => Boolean(r && "session" in r);
export const skippedSteps = (run: Pick<AttackView, "steps">) => run.steps.filter((s) => s.status === "skipped" && !s.over).length;
export const unneeded = (run: Pick<AttackView, "steps">) => run.steps.filter((s) => s.over).length;
export const usedActions = (run: Pick<AttackView, "steps" | "played">) => run.played.filter((s, i) => s.kind === "action" && run.steps[i]!.status === "done").length;

export function Verdict({ entry, result }: { entry: RotationEntry; result: (run: RotationRunSource) => MaxResult | undefined }) {
  const runs = entry.runs.map(result);
  if (!runs.every(isRun)) return null;
  if (isChain(entry)) {
    const outcome = runs.at(-1)!.outcome;
    return <span className={`clear-badge verdict-${{ falls: "clears", maybe: "maybe", stands: "short", unknown: "none" }[outcome.kind]}`}>{outcomeText(outcome, runs.length)}</span>;
  }
  const { kind, text } = clearVerdict(runs.map((r) => r.figures), runs.length === 1 ? runs[0]!.outcome.chance : 0);
  return <span className={`clear-badge verdict-${kind}`}>{text}{runs.some(afterSetup) && " after setup"}</span>;
}

export function NeutralNote({ entry, leaderType }: { entry: RotationEntry; leaderType: string }) {
  if (entry.attackType === null) return null;
  return <small>{isNeutral(entry, leaderType) ? "neutral damage" : "supereffective"}</small>;
}

/** A shared run was changed on the site, which keeps its note. A new version with a note of its own has nothing to explain. */
export const isEdited = ({ shared, versions: [, before] }: RotationRunSource) => Boolean(shared && before && (before.recipe?.shared?.note ?? shared.note) === shared.note);
export const editedText = (saved: SavedSimulation) => `Edited ${new Date(saved.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;

/** What the run needs beforehand, and what keeps its figure from being certain. */
export function runNotes(run: Pick<AttackView, "steps" | "total"> & { enemySetup: EnemySetupState; fresh: { total: number } | null }, leaderType: string, afterFirstRun: boolean): { needs: string[]; luck: string; skipped: number } {
  const needs = runNeeds(run.enemySetup, leaderType, { afterFirstRun, freshShare: run.fresh && run.total ? run.fresh.total / run.total : 0 });
  if (run.enemySetup.parameter) needs.push(`Played with the parameter "${parameterName(run.enemySetup.parameter)}", whatever this battle has`);
  const luck = run.steps.flatMap((s) => s.luck).filter((l) => !isFaintLuck(l)), lucky = luck.length, odds = luckOdds([{ luck }]);
  return { luck: lucky ? `Counts on ${count(lucky, "lucky effect")}${odds === null ? "" : `, ${Math.round(odds * 100) || "under 1"}% likely`}` : "", needs, skipped: skippedSteps(run) };
}

/** With or without the setup run, what that run has to leave on the enemies, and who could do it. */
export function SetupChoice({ made, fresh, chances, on, onChange, leaderType, teams, catalog, typeCatalog }: {
  made: Pick<AttackView, "total" | "figures"> & { enemySetup: EnemySetupState }; fresh: Pick<AttackView, "total" | "figures">; /** How likely each clears the stage. */ chances: { made: StageOutcome; fresh: StageOutcome }; on: boolean; onChange: (on: boolean) => void; leaderType: string; teams: TeamTemplate[]; catalog: PairCatalog; typeCatalog: TypePairEntry[];
}) {
  const developer = useDeveloperMode();
  const [best, ...others] = useMemo(() => suggestSetupTeams(teams, made.enemySetup, leaderType, catalog.byId, typeCatalog), [teams, made.enemySetup, leaderType, catalog, typeCatalog]);
  const use = setupUse(made.total ? fresh.total / made.total : 0);
  const name = (id: string) => catalog.byId.get(id)?.trainerName ?? id;
  const list = new Intl.ListFormat("en-US");
  return (
    <section className="rot-setup" aria-label="Setup run">
      <div className="rot-setup-choice" role="group" aria-label="Enemies">
        {([[true, "With setup run", made, chances.made], [false, "No setup, fresh enemies", fresh, chances.fresh]] as const).map(([value, label, { total, figures }, { chance }]) => (
          <button key={label} type="button" aria-pressed={on === value} onClick={() => onChange(value)}><span>{label}</span><strong>{formatDamage(total)}</strong><small>{clearVerdict([figures], chance).text}</small></button>
        ))}
      </div>
      <p>{use === "same" ? "Does as much here without a setup run. It is made for enemies with:" : `${use === "helps" ? "Does more after a setup run" : "Needs a setup run first"}, usually 1 ticket, that leaves on the enemies:`}</p>
      <div className="rot-setup-parts">{setupParts(made.enemySetup, leaderType).map((p) => <span key={p} className="badge">{p}</span>)}</div>
      {best ? (
        <div className="rot-setup-team">
          <TeamPreview team={best.team.slots.map((s) => s.pairId)} catalog={catalog} />
          <div><small>Suggested setup team</small><strong>{best.team.name}</strong>
            {best.missing.length > 0 && <small>Its pairs have no tag for {list.format(best.missing)}, so check that part.</small>}
            {best.otherStatus.length > 0 && <small>Keep {list.format(best.otherStatus.map((p) => `${name(p.pairId)} from causing ${new Intl.ListFormat("en-US", { type: "disjunction" }).format(p.statuses.map((s) => s.toLowerCase()))}`))}: an enemy keeps its first status.</small>}
            {others.length > 0 && <small>Or: {others.slice(0, 2).map((o) => o.team.name).join("; ")}</small>}
            {developer && <small>Picked from the gym's setup teams by their pairs' tags. How much one run leaves isn't calculated.</small>}</div>
        </div>
      ) : <p className="helper">None of the gym's setup teams for {leaderType} can leave this. Add one on the Teams page to see it here.</p>}
    </section>
  );
}
