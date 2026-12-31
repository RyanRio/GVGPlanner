// Folders of saved rotations, for the site and the bot. Every rotation is in the folder of its type by itself, and in the folder of each
// member who plays it in the battle plan; the gym makes others (gym_rotation_folders), and a rotation can be in any number of those.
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
 * The folders as they are listed: that of member `me`, the gym's own by name, one per type, then the other members' (memberFolders).
 * `key` = the folder's id, the type, or memberKey.
 * `types` = rotation id → type (rotationTypes); only rotations in it count, as a folder can hold ones of an earlier Gym Battle.
 */
export function rotationFolders(types, own, members = [], me = null) {
  const byType = new Map();
  for (const [id, type] of types) byType.set(type, [...(byType.get(type) ?? []), id]);
  const byName = (a, b) => a.name.localeCompare(b.name);
  const ofMember = ({ id, name, rotations }) => ({ key: memberKey(id), name, own: false, circuits: "", rotations: rotations.filter((r) => types.has(r)) });
  return [
    ...members.filter((m) => m.id === me).map(ofMember),
    ...own.map((f) => ({ key: f.id, name: f.name, own: true, circuits: folderCircuits(f), rotations: f.rotations.filter((id) => types.has(id)) })).sort(byName),
    ...[...byType].map(([type, rotations]) => ({ key: type, name: type, own: false, circuits: "", rotations })).sort((a, b) => Number(a.key === OTHER_TYPES) - Number(b.key === OTHER_TYPES) || byName(a, b)),
    ...members.filter((m) => m.id !== me).map(ofMember).sort(byName),
  ];
}

/**
 * Lines of rotations that are only listed under a rotation with several attacks (gym_attack_chains): those with an attempt that says so
 * (`play.part`, src/lib/attempt-play.ts).
 */
export const partLines = (chains) => new Set(chains.flatMap((c) => c.attempts.flatMap(({ play }) => (play?.part === true && play.rotation && !play.ends ? [play.rotation.replace(/#\d+$/, "")] : []))));

/** A member's folder among the others. Without a colon: the bot's button ids are split at those. */
export const memberKey = (id) => `member-${id}`;

/**
 * What each member plays in a battle plan: one folder per member, also when it is still empty. Worked out from the plan each time and
 * stored nowhere, so it follows every change of it, and whoever can't read the plan has no such folders.
 * `cells` = the plan's battles; `saved` = every version of the rotations, `chains` = gym_attack_chains. An attack that is only listed under
 * a rotation with several attacks stands for that one. `battles` = rotation id → where they play it.
 */
export function memberFolders(members, cells, saved, chains) {
  const versions = rotationVersions(saved), parts = partLines(chains), played = new Map(members.map((m) => [m.id, new Map()]));
  const lineIn = ({ play }) => (!play?.rotation || play.ends ? null : versions.has(play.rotation) ? play.rotation : play.rotation.replace(/#\d+$/, ""));
  for (const { leaderSlot, circuit, attempts } of cells) {
    const planned = new Set(attempts.map(lineIn));
    for (const attempt of attempts) {
      const line = lineIn(attempt), rotations = played.get(attempt.memberId);
      if (!rotations || !versions.has(line)) continue;
      const within = parts.has(line) ? chains.filter((c) => c.attempts.some((a) => lineIn(a) === line)) : [];
      // The same attack can be in several of them: the one whose attacks are all planned here, if there is one.
      const whole = within.filter((c) => c.attempts.every((a) => !lineIn(a) || planned.has(lineIn(a))));
      const ids = within.length ? (whole.length ? whole : within).map((c) => `chain:${c.id}`) : [rotationId(line, sharedOf(versions.get(line)))];
      for (const id of ids) {
        const battles = rotations.get(id) ?? [];
        if (!battles.some((b) => b.slot === leaderSlot && b.circuit === circuit)) rotations.set(id, [...battles, { slot: leaderSlot, circuit }]);
      }
    }
  }
  return members.map(({ id, name }) => ({ id, name, rotations: [...played.get(id).keys()], battles: played.get(id) }));
}
