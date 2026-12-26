// The folders of the Rotations tab: the Gym Battle looked at, in it one folder per type and those the gym made, and next to it the
// rotations that do the same in any Gym Battle. Nobody files the first and last kind; they follow from the rotations. Pure.
import { folderCircuits, OTHER_TYPES, type OwnFolder } from "../../shared/rotation-folders.mjs";
import type { RotationEntry } from "./rotation-list";

export interface TreeFolder {
  /** The id of the gym's own; "battle", "any", "battle/Flying", "any/Grass" for the others. */
  key: string;
  name: string;
  circuits: string;
  /** Set for one the gym made. */
  own: OwnFolder | null;
  /** Ids of the rotations in it and in the folders under it. */
  rotations: string[];
  folders: TreeFolder[];
}

/** "Pasio Gym Battle No. 6" → "Gym Battle 6"; any other name as it is. */
export const battleFolderName = (challenge: string) => { const n = /Gym Battle No\.?\s*(\d+)/i.exec(challenge)?.[1]; return n ? `Gym Battle ${n}` : challenge; };

/** `listed` = every rotation of the Gym Battle's leaders, also more than once; `types` = rotation id → type (rotationTypes). */
export function rotationTree(challenge: string, listed: readonly Pick<RotationEntry, "id" | "anyLeader">[], types: ReadonlyMap<string, string>, own: readonly OwnFolder[]): TreeFolder[] {
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const ids = new Set(listed.map((e) => e.id));
  const top = (key: string, name: string, any: boolean): TreeFolder => {
    const rotations = [...new Set(listed.filter((e) => e.anyLeader === any).map((e) => e.id))], byType = new Map<string, string[]>();
    for (const id of rotations) { const type = types.get(id) ?? OTHER_TYPES; byType.set(type, [...(byType.get(type) ?? []), id]); }
    const folders = [...byType].map(([type, inType]) => ({ key: `${key}/${type}`, name: type, circuits: "", own: null, rotations: inType, folders: [] }))
      .sort((a, b) => Number(a.name === OTHER_TYPES) - Number(b.name === OTHER_TYPES) || byName(a, b));
    return { key, name, circuits: "", own: null, rotations, folders };
  };
  const battle = top("battle", battleFolderName(challenge), false), any = top("any", "Any Gym Battle", true);
  const made = own.map((f): TreeFolder => ({ key: f.id, name: f.name, circuits: folderCircuits(f), own: f, rotations: f.rotations.filter((id) => ids.has(id)), folders: [] })).sort(byName);
  // One that only holds rotations of another Gym Battle, or deleted ones, isn't this one's.
  const here = (f: TreeFolder) => f.rotations.length > 0 || !f.own!.rotations.length;
  battle.folders.push(...made.filter(here));
  battle.rotations = [...new Set([...battle.rotations, ...made.filter(here).flatMap((f) => f.rotations)])];
  return [battle, ...(any.rotations.length ? [any] : []), ...made.filter((f) => !here(f))];
}

/** The folder with this key and those it is in, from the top; empty when there is none. */
export function folderPath(folders: readonly TreeFolder[], key: string): TreeFolder[] {
  for (const f of folders) {
    if (f.key === key) return [f];
    const under = folderPath(f.folders, key);
    if (under.length) return [f, ...under];
  }
  return [];
}
