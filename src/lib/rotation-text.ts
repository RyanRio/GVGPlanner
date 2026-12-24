// A rotation as the text players write: a line per stretch between two enemy attacks, an empty line before each sync move, and in
// brackets the Moves Up Next a hit uses. The Rotations tab copies it and the bot's /rotation prints it.
import type { MaxRun } from "./max-rotation";
import { spentEffects, timelineOf } from "./rotation-rows";
import { replayRotation, rewindSession } from "./rotation-replay";

const BOOSTS: Partial<Record<string, string>> = { smun: "SMUN", pmun: "PMUN", syncmun: "SyMUN" };

/** The team's names as short as they can be: "Red", or "Red (1996)" next to another Red. */
export function shortNames(names: readonly string[]): string[] {
  const tidy = names.map((n) => n.replace(/\s+/g, " ").trim()), short = tidy.map((n) => n.replace(/\s*\(.*\)/, ""));
  return short.map((n, i) => (short.filter((x) => x === n).length > 1 ? tidy[i]! : n));
}

/**
 * `nameOf` gives the trainer of a SyncPairsTracker id. The order is played once more against enemies without a known HP: in an early
 * circuit they fall before its end, and the text is of the whole rotation, whichever circuit is looked at.
 */
export function rotationText(run: Pick<MaxRun, "kit" | "session" | "played" | "rows">, nameOf: (pairId: string) => string): string {
  const pairs = run.session.builds.map((b) => b.pair);
  const names = shortNames(pairs.map((p) => nameOf(p.trackerPairId)));
  const name = (id: string) => names[pairs.findIndex((p) => p.id === id)] ?? "";
  const first = rewindSession(run.session);
  const endless = <E extends object>(enemies: readonly E[]) => enemies.map((e) => ({ ...e, maxHp: undefined }));
  const start = { ...first, enemies: endless(first.enemies), initialEnemies: endless(first.initialEnemies) };
  const { session, steps } = replayRotation(run.kit.engine, start, run.played, { delaySync: true });
  const { rows } = timelineOf(session, run.played.map((s, i) => ({ kind: s.kind, turn: steps[i]!.turn, damage: 0 })), run.rows);
  let text = "";
  for (const row of rows) {
    let fresh = true;
    for (const { index, turn } of row.steps) {
      const step = run.played[index]!;
      if (step.kind !== "action") continue;
      const sync = session.actions.find((a) => a.id === step.actionId && a.actorPairId === step.actorId)?.kind === "sync";
      const ally = pairs.find((p) => p.id === step.actionId.split("@")[1])?.id;
      const [aimed] = turn?.perEnemy ?? [];
      // Moves aim at the center unless said otherwise.
      const side = turn?.perEnemy.length === 1 && aimed!.targetId !== session.enemies[0]!.id ? session.enemies.find((e) => e.id === aimed!.targetId)?.label.toLowerCase() : "";
      const used = turn ? spentEffects(turn).flatMap((e) => (BOOSTS[e.key] ? [`${e.value} ${BOOSTS[e.key]}`] : [])) : [];
      const notes = turn ? used : ["not possible with this build"];
      if (text) text += sync ? "\n\n" : fresh ? "\n" : ", ";
      text += `${name(step.actorId)} ${sync ? "sync" : step.label.replace(/ → .*$/, "")}${ally ? ` on ${ally === step.actorId ? "self" : name(ally)}` : ""}${side ? ` on ${side}` : ""}${notes.length ? ` (${notes.join(", ")})` : ""}`;
      fresh = false;
    }
  }
  return text;
}
