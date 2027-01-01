import type { SharedRotation } from "../src/lib/rotation-replay";

export interface VersionedRotation { id: string; createdAt: string; recipe: { line?: string | null; shared?: SharedRotation; from?: string } | null }
export function lineOf(sim: Pick<VersionedRotation, "id" | "recipe">): string;
export function rotationVersions<T extends VersionedRotation>(saved: readonly T[]): Map<string, T[]>;
export function sharedOf(versions: readonly Pick<VersionedRotation, "recipe">[]): SharedRotation | null;
export function rotationId(line: string, shared: Pick<SharedRotation, "chain"> | null): string;
export function isDamageChallengeRotation(sim: { recipe?: { shared?: { mode?: string } | null } | null }): boolean;
export function madeFromOf(versions: readonly Pick<VersionedRotation, "recipe">[]): string | null;
export function runLabel(shared: SharedRotation | null): string;
export function runOrder(shared: SharedRotation | null): number;
