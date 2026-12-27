// Folders of saved rotations, for the site and the bot. Every rotation is in the folder of its type by itself; the gym makes others
// (gym_rotation_folders), and a rotation can be in any number of those.
import { rotationId, rotationVersions, sharedOf } from "./rotation-versions.mjs";

export const OTHER_TYPES = "Other types";

/**
 * The type a rotation is filed under. A shared one says it. For a leader's own it is worked out from its pairs: the leader's weakness if
 * one of them has it, else the type most of them have, as it is then an off-type rotation.
 */
export function rotationType(shared, pairTypes, weakness) {
  if (shared?.attackType) return shared.attackType;
  const types = pairTypes.filter(Boolean);
  if (weakness && (types.includes(weakness) || !types.length)) return weakness;
  return types.find((t, i) => types.indexOf(t) !== i) ?? (types.length === 1 ? types[0] : OTHER_TYPES);
}

/** Rotation id → type, from every saved version. */
export function rotationTypes(saved, { weaknessOf, typeOf }) {
  const types = new Map();
  for (const [line, versions] of rotationVersions(saved)) {
    const shared = sharedOf(versions);
    types.set(rotationId(line, shared), rotationType(shared, versions[0].pairIds.map(typeOf), weaknessOf(versions[0].leaderSlot, versions[0].challengeId)));
  }
  return types;
}

/** "C4 to C6"; "" for one without circuits. */
export const folderCircuits = ({ firstCircuit, lastCircuit }) => (!firstCircuit ? "" : firstCircuit === lastCircuit ? `C${firstCircuit}` : `C${firstCircuit} to C${lastCircuit}`);

/**
 * The folders as they are listed: the gym's own by name, then one per type. `key` = the folder's id, or the type.
 * `types` = rotation id → type (rotationTypes); only rotations in it count, as a folder can hold ones of an earlier Gym Battle.
 */
export function rotationFolders(types, own) {
  const byType = new Map();
  for (const [id, type] of types) byType.set(type, [...(byType.get(type) ?? []), id]);
  const byName = (a, b) => a.name.localeCompare(b.name);
  return [
    ...own.map((f) => ({ key: f.id, name: f.name, own: true, circuits: folderCircuits(f), rotations: f.rotations.filter((id) => types.has(id)) })).sort(byName),
    ...[...byType].map(([type, rotations]) => ({ key: type, name: type, own: false, circuits: "", rotations })).sort((a, b) => Number(a.key === OTHER_TYPES) - Number(b.key === OTHER_TYPES) || byName(a, b)),
  ];
}

/**
 * Lines of rotations that are only listed under a rotation with several attacks (gym_attack_chains): those with an attempt that says so
 * (`play.part`, src/lib/attempt-play.ts).
 */
export const partLines = (chains) => new Set(chains.flatMap((c) => c.attempts.flatMap(({ play }) => (play?.part === true && play.rotation && !play.ends ? [play.rotation.replace(/#\d+$/, "")] : []))));
