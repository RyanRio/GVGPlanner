// Unsaved changes to rotations, kept in this browser until they are saved or discarded, so leaving the rotation window loses nothing.
// One per rotation, and one for a new rotation. They hold what a saved rotation holds, and are played again when it is opened.
import type { RotationRunSource } from "./rotation-list";
import { readRecipe, type RotationRecipe } from "./rotation-replay";
import type { SavedSimulation } from "./simulations-data";
import type { TeamTemplate, TicketCount } from "./team-planning";

export interface StoredDraft {
  name: string; slot: number; circuit: number;
  /** The first attack's; later ones have theirs in the recipe. */
  tickets: TicketCount; teamId: string | null;
  recipe: RotationRecipe;
  /** The attack that was open. */
  at: number;
  opponentCount: 1 | 2 | 3;
  /** The saved version it was made from; null for a new rotation. */
  base: string | null;
  /** Saving makes a rotation of its own, although it was opened from a saved one. */
  asNew: boolean;
  /** Saving puts it with this rotation as a variant (rotation-variants.ts). */ variantOf?: string;
}
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
const NEW = "new";
const prefix = (challengeId: string) => `gvgplanner.rotation-draft.${challengeId}.`;
const keyOf = (challengeId: string, line: string | null) => prefix(challengeId) + (line ?? NEW);
const browser = (): Store | null => { try { return window.localStorage; } catch { return null; } };

function parse(text: string | null): StoredDraft | null {
  try {
    const raw = JSON.parse(text ?? "null") as StoredDraft | null, recipe = readRecipe(raw?.recipe);
    if (!raw || !recipe || recipe.builds.length !== 3 || typeof raw.name !== "string" || ![raw.slot, raw.circuit].every(Number.isInteger) || ![1, 2, 3].includes(raw.tickets)) return null;
    const attacks = 1 + (recipe.next?.length ?? 0);
    return { name: raw.name, slot: raw.slot, circuit: raw.circuit, tickets: raw.tickets, teamId: typeof raw.teamId === "string" ? raw.teamId : null, recipe, at: Number.isInteger(raw.at) && raw.at >= 0 && raw.at < attacks ? raw.at : 0,
      opponentCount: [1, 2, 3].includes(raw.opponentCount) ? raw.opponentCount : 3, base: typeof raw.base === "string" ? raw.base : null, asNew: raw.asNew === true, ...(typeof raw.variantOf === "string" ? { variantOf: raw.variantOf } : {}) };
  } catch { return null; }
}

/** `line` null = the new rotation. */
export const readDraft = (challengeId: string, line: string | null, store = browser()) => parse(store?.getItem(keyOf(challengeId, line)) ?? null);
/** False when the browser won't keep it. */
export function keepDraft(challengeId: string, line: string | null, draft: StoredDraft, store = browser()): boolean {
  try { store!.setItem(keyOf(challengeId, line), JSON.stringify(draft)); return true; } catch { return false; }
}
export function dropDraft(challengeId: string, line: string | null, store = browser()) { try { store?.removeItem(keyOf(challengeId, line)); } catch { /* nothing kept there */ } }
/** The rotations of a Gym Battle with unsaved changes, by line; null = the new one. */
export function draftLines(challengeId: string, store = browser()): Set<string | null> {
  const lines = new Set<string | null>();
  try {
    for (let i = 0; store && i < store.length; i++) {
      const key = store.key(i), own = key?.startsWith(prefix(challengeId)) ? key.slice(prefix(challengeId).length) : null;
      if (own) lines.add(own === NEW ? null : own);
    }
  } catch { /* no storage: nothing is kept */ }
  return lines;
}

/** Its attacks as if they were saved, to be played by openAttacks (rotation-work.ts). */
export function draftRuns({ name, circuit, tickets, teamId, recipe }: StoredDraft, teams: readonly TeamTemplate[]): RotationRunSource[] {
  const teamOf = (id: string | null) => teams.find((t) => t.id === id) ?? null, pairsOf = (r: Pick<RotationRecipe, "builds">) => r.builds.map((b) => b.pairId);
  const saved: SavedSimulation = { id: "draft", challengeId: null, leaderSlot: null, circuit, teamId, memberId: null, pairIds: pairsOf(recipe), tickets, name, perEnemy: [], totalMax: 0, battlePlannerCommit: null, dataVersion: "", guestId: null, guestName: null, createdBy: "", createdAt: "", recipe };
  const runs: RotationRunSource[] = [];
  [{ ...recipe, tickets, teamId }, ...(recipe.next ?? [])].forEach((a, i) => runs.push({
    key: `draft#${i + 1}`, label: "", pairIds: pairsOf(a), tickets: a.tickets, team: teamOf(a.teamId), shared: recipe.shared ?? null, guestName: null, guestId: null, saved, versions: [saved], attack: i, before: runs[i - 1] ?? null,
  }));
  return runs;
}
