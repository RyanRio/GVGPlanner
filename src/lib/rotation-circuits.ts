// Which circuits a rotation is meant for, for the "Made for" filter of the Rotations tab, and the one its damage is shown on. It is meant for
// the circuit it was saved on, and for those of a folder for some circuits (such as "C4 to C6") that the gym put it in. One for every
// Gym Battle (the searched ones) is general: its circuit is only the one it was worked out on. Pure.
import type { OwnFolder } from "../../shared/rotation-folders.mjs";
import type { RotationEntry } from "./rotation-list";

type Range = Pick<OwnFolder, "firstCircuit" | "lastCircuit">;
const covers = ({ firstCircuit, lastCircuit }: Range, c: number) => Boolean(firstCircuit) && c >= firstCircuit! && c <= lastCircuit!;

/** The circuit it was saved on. The runs of a shared one are saved apart; the last circuit counts then. */
export const circuitOf = (entry: Pick<RotationEntry, "runs">) => Math.max(...entry.runs.map((r) => r.saved.circuit));

/** Made for no circuit in particular: it works wherever the rule lets it. */
export const isGeneral = (entry: Pick<RotationEntry, "runs">) => entry.runs.some((r) => r.shared !== null);

/** "C1 to C6, C9"; `circuits` in order. */
export function circuitRanges(circuits: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const c of circuits) { const last = ranges.at(-1); if (last && last[1] === c - 1) last[1] = c; else ranges.push([c, c]); }
  return ranges.map(([a, b]) => (a === b ? `C${a}` : `C${a} to C${b}`)).join(", ");
}

/** `id`: as in the folders; `own`: the circuit it was saved on, null for a general one. */
export const isMeantFor = (id: string, own: number | null, circuit: number, folders: readonly (Range & Pick<OwnFolder, "rotations">)[]) =>
  own === circuit || folders.some((f) => covers(f, circuit) && f.rotations.includes(id));

/** Where its damage is shown: the circuit picked in the filter, else its own, or the first one of the open folder when that is for others. Without enemy stats there, the nearest one before it that has them. */
export function shownOn(own: number, { filter, folder, hasStats }: { filter: number | "any"; folder: Range | null; hasStats: (circuit: number) => boolean }): number {
  const wanted = filter !== "any" ? filter : folder?.firstCircuit && !covers(folder, own) ? folder.firstCircuit : own;
  for (let c = wanted; c > 0; c--) if (hasStats(c)) return c;
  return wanted;
}
