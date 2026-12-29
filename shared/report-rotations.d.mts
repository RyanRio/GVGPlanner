export interface PlayableRotation { key: string; pairIds: readonly string[]; tickets: number; /** Every version's id. */ ids: readonly string[] }
export function samePairs(a: readonly string[], b: readonly string[]): boolean;
export function pairsKey(pairIds: readonly string[]): string;
export function isTeam(team: unknown): boolean;
export function wasCheered(report: { cheerMemberId?: string | null; cheerPairId?: string | null; notes?: string | null }): boolean;
export function rotationsOfRun<R extends PlayableRotation>(run: { team: readonly string[]; tickets: number; rotationSimulationId?: string | null }, planned: { play?: { rotation?: string } } | null | undefined, rotations: readonly R[]): R[];
