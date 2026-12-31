// The folders of the Rotations tab: one per Gym Battle with rotations, in it one per type and those the gym made, and next to them the
// rotations that do the same in any Gym Battle. The Gym Battle whose plan is open also has one per member, with what they play in it. The others don't depend on the Gym Battle picked at the top of the page. Nobody files the first and last kind; they follow from the rotations. Pure.
import { folderCircuits, memberKey, OTHER_TYPES, type MemberFolder, type OwnFolder } from "../../shared/rotation-folders.mjs";
import { rotationId, rotationVersions, sharedOf } from "../../shared/rotation-versions.mjs";
import type { GymChallenge } from "../types";
import type { SavedSimulation } from "./simulations-data";

export interface TreeFolder {
  /** The id of the gym's own; "battle:<id>", "any", "battle:<id>/Flying", "any/Grass", "battle:<id>/members", "member-<id>" for the others. */
  key: string;
  name: string;
  circuits: string;
  /** Set for one the gym made. */
  own: OwnFolder | null;
  /** Set for a member's: what they play in the plan of `battle`, wherever its rotations are filed otherwise. */
  member?: MemberFolder;
  /** The Gym Battle its rotations are played in; null = whichever is picked. */
  battle: string | null;
  /** Ids of the rotations in it and in the folders under it. */
  rotations: string[];
  folders: TreeFolder[];
}

/** "Pasio Gym Battle No. 6" → "Gym Battle 6"; any other name as it is. */
export const battleFolderName = (challenge: string) => { const n = /Gym Battle No\.?\s*(\d+)/i.exec(challenge)?.[1]; return n ? `Gym Battle ${n}` : challenge; };

/**
 * The Gym Battle a rotation belongs to, whichever one is looked at; null = every one. One saved for a type doesn't say it: it is the
 * newest Gym Battle with a leader weak to that type when the rotation was first saved.
 */
export function battleOfRotation(versions: readonly Pick<SavedSimulation, "challengeId" | "createdAt" | "recipe">[], challenges: readonly Pick<GymChallenge, "id" | "createdAt" | "leaders">[]): string | null | undefined {
  const shared = sharedOf(versions);
  if (!shared) return versions[0]!.challengeId ?? undefined;
  if (shared.leaderType === "any") return null;
  const first = Math.min(...versions.map((v) => Date.parse(v.createdAt)));
  const weak = challenges.filter((c) => c.leaders.some((l) => l.weaknessType === shared.leaderType)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return (weak.find((c) => Date.parse(c.createdAt) <= first) ?? weak.at(-1))?.id;
}
/** Rotation id → its Gym Battle (null = every one). One of a Gym Battle that isn't among `challenges` is left out. */
export function battlesOfRotations(saved: readonly SavedSimulation[], challenges: readonly GymChallenge[]): Map<string, string | null> {
  const homes = new Map<string, string | null>();
  for (const [line, versions] of rotationVersions(saved)) {
    const home = battleOfRotation(versions, challenges);
    if (home === null || challenges.some((c) => c.id === home)) homes.set(rotationId(line, sharedOf(versions)), home!);
  }
  return homes;
}

/** `battles` in the order they are listed; `homes` = battlesOfRotations; `types` = rotation id → type (rotationTypes); `plan` = its members' folders, in the order they are listed. */
export function rotationTree(battles: readonly Pick<GymChallenge, "id" | "name">[], homes: ReadonlyMap<string, string | null>, types: ReadonlyMap<string, string>, own: readonly OwnFolder[], plan: { battle: string; members: readonly MemberFolder[] } | null = null): TreeFolder[] {
  const homeOf = (id: string) => homes.get(id);
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const top = (key: string, name: string, battle: string | null): TreeFolder => {
    const rotations = [...homes].filter(([, home]) => home === battle).map(([id]) => id), byType = new Map<string, string[]>();
    for (const id of rotations) { const type = types.get(id) ?? OTHER_TYPES; byType.set(type, [...(byType.get(type) ?? []), id]); }
    const folders = [...byType].map(([type, inType]) => ({ key: `${key}/${type}`, name: type, circuits: "", own: null, battle, rotations: inType, folders: [] }))
      .sort((a, b) => Number(a.name === OTHER_TYPES) - Number(b.name === OTHER_TYPES) || byName(a, b));
    return { key, name, circuits: "", own: null, battle, rotations, folders };
  };
  const tops = battles.map((b) => top(battleKey(b.id), battleFolderName(b.name), b.id)), any = top("any", "Any Gym Battle", null), loose: TreeFolder[] = [];
  for (const f of [...own].sort(byName)) {
    const rotations = f.rotations.filter((id) => homeOf(id) !== undefined), of = tops.filter((t) => rotations.some((id) => homeOf(id) === t.battle)), circuits = folderCircuits(f);
    const made: TreeFolder = { key: f.id, name: f.name, circuits, own: f, battle: of[0]?.battle ?? null, rotations, folders: [] };
    if (of.length === 1) { of[0]!.folders.push(made); of[0]!.rotations = [...new Set([...of[0]!.rotations, ...rotations])]; continue; }
    // One with rotations of several Gym Battles is in none of them, and has a folder for each.
    made.folders = of.map((t) => ({ key: `${f.id}/${t.battle}`, name: t.name, circuits, own: null, battle: t.battle, rotations: rotations.filter((id) => (homeOf(id) ?? t.battle) === t.battle), folders: [] }));
    loose.push(made);
  }
  const planned = plan?.members.length ? tops.find((t) => t.battle === plan.battle) : undefined;
  if (planned) planned.folders.unshift({ key: `${planned.key}/members`, name: "Members", circuits: "", own: null, battle: planned.battle, rotations: [...new Set(plan!.members.flatMap((m) => m.rotations))],
    folders: plan!.members.map((m) => ({ key: memberKey(m.id), name: m.name, circuits: "", own: null, member: m, battle: planned.battle, rotations: m.rotations, folders: [] })) });
  return [...tops, ...(any.rotations.length ? [any] : []), ...loose];
}
export const battleKey = (challengeId: string) => `battle:${challengeId}`;

/** The folder with this key and those it is in, from the top; empty when there is none. */
export function folderPath(folders: readonly TreeFolder[], key: string): TreeFolder[] {
  for (const f of folders) {
    if (f.key === key) return [f];
    const under = folderPath(f.folders, key);
    if (under.length) return [f, ...under];
  }
  return [];
}
