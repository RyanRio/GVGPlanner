// A rotation as the text players write: a line per stretch between two enemy attacks, an empty line before each sync move, attacks by
// their first word, trainer moves as "TM", and in brackets the Moves Up Next a hit uses. The Rotations tab copies it and the bot's /rotation prints it.
import { isMpTrick } from "./battle-screen";
import type { MaxRun } from "./max-rotation";
import { spentEffects, timelineOf, weatherSet } from "./rotation-rows";
import { replayRotation, rewindSession } from "./rotation-replay";

const BOOSTS: Partial<Record<string, string>> = { smun: "SMUN", pmun: "PMUN", syncmun: "SyMUN" };

/** The team's names as short as they can be: "Red", or "Red (1996)" next to another Red. */
export function shortNames(names: readonly string[]): string[] {
  const tidy = names.map((n) => n.replace(/\s+/g, " ").trim()), short = tidy.map((n) => n.replace(/\s*\(.*\)/, ""));
  return short.map((n, i) => (short.filter((x) => x === n).length > 1 ? tidy[i]! : n));
}

/**
 * A move by its first word that says something: "The Original Thunder" is "Original", "I Better Go!" is "I Better". Next to another move of
 * the pair that starts the same it gets as many words as tell them apart: "Almighty Syrup".
 */
export function shortMove(name: string, moves: readonly string[]): string {
  const words = (n: string) => n.trim().replace(/^(the|an?)\s+/i, "").split(/\s+/);
  const own = words(name), others = moves.filter((m) => m !== name).map(words);
  let count = own.findIndex((w) => (w.match(/\p{L}/gu)?.length ?? 0) > 2) + 1 || own.length;
  const start = () => own.slice(0, count).join(" ").toLowerCase();
  while (count < own.length && others.some((o) => o.slice(0, count).join(" ").toLowerCase() === start())) count++;
  return own.slice(0, count).join(" ").replace(/(?<=[\p{L}\d])[!?,.…]+$/u, "");
}

type NamedSession = Pick<MaxRun["session"], "builds" | "actions">;
/** How a rotation's text calls a pair, and a move of it: "Red Original", "Hilbert TM (Path on Red)", "Blue sync". */
export function moveNames(session: NamedSession, nameOf: (pairId: string) => string) {
  const pairs = session.builds.map((b) => b.pair);
  const trainers = shortNames(pairs.map((p) => nameOf(p.trackerPairId)));
  const name = (id: string) => trainers[pairs.findIndex((p) => p.id === id)] ?? "";
  const move = (step: { actorId: string; actionId: string; label: string }) => {
    const own = session.actions.filter((a) => a.actorPairId === step.actorId), action = own.find((a) => a.id === step.actionId);
    const sync = action?.kind === "sync", trainer = action?.kind === "trainer-move";
    const plain = (label: string) => label.replace(/ → .*$/, "");
    // Told apart from the pair's other moves of its kind; a trainer move only needs a name when the pair has several.
    const names = [...new Set(own.filter((a) => a.kind === action?.kind).map((a) => plain(a.label)))];
    const short = shortMove(plain(step.label), names);
    const ally = pairs.find((p) => p.id === step.actionId.split("@")[1])?.id;
    const on = ally ? ` on ${ally === step.actorId ? "self" : name(ally)}` : "";
    const what = sync ? "sync" : !trainer ? `${short}${on}` : names.length > 1 ? `TM (${short}${on})` : `TM${on}`;
    return { sync, text: `${name(step.actorId)} ${what}`, /** With the move's whole name. */ long: `${name(step.actorId)} ${plain(step.label)}${on}` };
  };
  return { name, move };
}

/**
 * `nameOf` gives the trainer of a SyncPairsTracker id. The order is played once more against enemies without a known HP: in an early
 * circuit they fall before its end, and the text is of the whole rotation, whichever circuit is looked at.
 */
export function rotationText(run: Pick<MaxRun, "kit" | "session" | "played" | "rows">, nameOf: (pairId: string) => string): string {
  const first = rewindSession(run.session);
  const endless = <E extends object>(enemies: readonly E[]) => enemies.map((e) => ({ ...e, maxHp: undefined }));
  const start = { ...first, enemies: endless(first.enemies), initialEnemies: endless(first.initialEnemies) };
  const { session, steps } = replayRotation(run.kit.engine, start, run.played, { delaySync: true });
  const { rows } = timelineOf(session, run.played.map((s, i) => ({ kind: s.kind, turn: steps[i]!.turn, damage: 0 })), run.rows);
  const names = moveNames(session, nameOf);
  let text = "";
  for (const row of rows) {
    let fresh = true;
    for (const { index, turn } of row.steps) {
      const step = run.played[index]!;
      if (step.kind !== "action") continue;
      const { sync, text: move } = names.move(step);
      const [aimed] = turn?.perEnemy ?? [];
      // Moves aim at the center unless said otherwise.
      const side = turn?.perEnemy.length === 1 && aimed!.targetId !== session.enemies[0]!.id ? session.enemies.find((e) => e.id === aimed!.targetId)?.label.toLowerCase() : "";
      const used = turn ? spentEffects(turn).flatMap((e) => (BOOSTS[e.key] ? [`${e.value} ${BOOSTS[e.key]}`] : [])) : [];
      const weather = turn && turn.before.weatherWearsOff ? weatherSet(turn) : null;
      const notes = turn ? [...(used.length ? [used.join(", ")] : []), ...(turn.action.kind !== "sync" && isMpTrick(turn.before, turn.action) ? ["MP trick"] : []), ...(weather ? [`let the ${weather} wear off`] : [])] : ["not possible with this build"];
      if (text) text += sync ? "\n\n" : fresh ? "\n" : ", ";
      text += `${move}${side ? ` on ${side}` : ""}${notes.length ? ` (${notes.join("; ")})` : ""}`;
      fresh = false;
    }
  }
  return text;
}
