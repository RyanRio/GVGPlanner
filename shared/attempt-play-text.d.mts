import type { AttemptPlay } from "../src/lib/attempt-play";
import type { ChainEnds } from "../src/lib/chain-ends";
export function leavesText(ends: ChainEnds | null | undefined, leaderType: string): string;
export function playText(play: AttemptPlay | undefined, leaderType: string, nameOf?: (key: string) => string | null | undefined): string;
