import type { SharedRotation } from "../src/lib/rotation-replay";
import type { VersionedRotation } from "./rotation-versions.mjs";

/** A folder the gym made, or a linked guest's own. */
export interface OwnFolder { /** It is a guest's, so other guests see what is in it too. */ guest?: boolean; id: string; name: string; firstCircuit: number | null; lastCircuit: number | null; createdBy?: string | null; /** Rotation ids. */ rotations: string[] }
export interface ListedFolder { key: string; name: string; own: boolean; circuits: string; rotations: string[] }
export const OTHER_TYPES: string;
export function rotationType(shared: Pick<SharedRotation, "attackType"> | null, pairTypes: readonly (string | null | undefined)[], weakness: string | null | undefined): string;
export function rotationTypes(saved: readonly (VersionedRotation & { pairIds: readonly string[]; leaderSlot: number | null; challengeId?: string | null })[], of: {
  weaknessOf: (slot: number | null, challengeId?: string | null) => string | null | undefined; typeOf: (pairId: string) => string | null | undefined }): Map<string, string>;
export function folderCircuits(folder: Pick<OwnFolder, "firstCircuit" | "lastCircuit">): string;
export function rotationFolders(types: ReadonlyMap<string, string>, own: readonly OwnFolder[]): ListedFolder[];
export function partLines(chains: readonly { attempts: readonly { play?: { rotation?: string; part?: true; ends?: unknown } }[] }[]): Set<string>;
