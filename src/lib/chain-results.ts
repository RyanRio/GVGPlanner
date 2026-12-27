// Works out chains (play-chain.ts) one after the other in a worker, for the battle plan's board and the chain that is open. The damage
// engine only loads once there is something to work out.
import { useEffect, useRef, useState } from "react";
import type { StageOutcome } from "./attack-chain";
import { hasMoves, readPlay } from "./attempt-play";
import type { BattleAttempt } from "./battle-plan";
import type { ChainHow, ChainSources, PlayedAttempts, ReadyChain } from "./play-chain";
import type { PlayChainReply } from "./play-chain-worker";

/** Also for attempts with only teams and tickets, where something is known about them. */
export const anythingKnown = ({ attempts, reality }: Pick<ChainJob, "attempts" | "reality">) => attempts.some((a) => a.play || reality?.known[a.id]) || Boolean(reality?.reported.length);
export interface ChainJob extends ChainHow { key: string; attempts: readonly BattleAttempt[]; sources: ChainSources }
export interface ChainResult {
  played: PlayedAttempts;
  /** Rotations changed since they were picked, when the stage fell with them as they were and doesn't now. */
  since: string[] | null;
}
export type ChainAnswer = ChainResult | { error: string };
export const chainOf = (answer: ChainAnswer | undefined): ChainResult | null => (answer && !("error" in answer) ? answer : null);

let worker: Worker | null = null, sent = 0;
const waiting = new Map<number, { resolve: (played: PlayedAttempts) => void; reject: (e: Error) => void }>();
function play(ready: ReadyChain): Promise<PlayedAttempts> {
  if (!worker) {
    worker = new Worker(new URL("./play-chain-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<PlayChainReply>) => {
      const call = waiting.get(data.id);
      waiting.delete(data.id);
      if ("error" in data) call?.reject(new Error(data.error)); else call?.resolve(data.played);
    };
    worker.onerror = (e) => {
      for (const { reject } of waiting.values()) reject(new Error(e.message || "The damage engine could not be started."));
      waiting.clear(); worker?.terminate(); worker = null;
    };
  }
  const id = ++sent;
  return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker!.postMessage({ id, ready }); });
}

/** Answers by everything they depend on. */
const known = new Map<string, PlayedAttempts>();
const MOST_KNOWN = 300;
async function playKnown(ready: ReadyChain): Promise<PlayedAttempts> {
  const key = JSON.stringify(ready), found = known.get(key);
  if (found) return found;
  const played = await play(ready);
  known.set(key, played);
  if (known.size > MOST_KNOWN) known.delete(known.keys().next().value!);
  return played;
}

/** The names of rotations that have a newer version than the one picked. */
const changedSince = (attempts: readonly BattleAttempt[], { options }: ChainSources) => [...new Set(attempts.flatMap((a) => {
  const play = readPlay(a.play), option = play?.own ? undefined : options.find((o) => o.key === play?.rotation);
  return option && play!.version && play!.version !== option.run.saved.id && option.run.versions.some((v) => v.id === play!.version) ? [option.name] : [];
}))];

async function answer({ attempts, key: _, sources, ...how }: ChainJob): Promise<ChainResult> {
  const { readyChain } = await import("./play-chain");
  const played = await playKnown(await readyChain(attempts, sources, how)), changed = played.outcome.kind === "falls" ? [] : changedSince(attempts, sources);
  if (!changed.length) return { played, since: null };
  const then = await playKnown(await readyChain(attempts, sources, { ...how, asPicked: true, brief: true }));
  return { played, since: better(then.outcome, played.outcome) ? changed : null };
}
const better = (then: StageOutcome, now: StageOutcome) => then.kind === "falls" || (then.kind === "maybe" && now.kind === "stands");

/** Edits often follow each other quickly. */
const WAIT = 250;
/** `jobs` must keep its identity while nothing changed. Answers appear one by one, and one that is being worked out again stays until the new one is there. */
export function useChainResults(jobs: readonly ChainJob[]): { answers: ReadonlyMap<string, ChainAnswer>; /** Those whose answer isn't for what is shown yet. */ busy: ReadonlySet<string>; /** Whether both are about these jobs already. */ current: boolean } {
  const [answers, setAnswers] = useState<ReadonlyMap<string, ChainAnswer>>(new Map());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [of, setOf] = useState<readonly ChainJob[] | null>(null);
  const latest = useRef(answers);
  useEffect(() => {
    const worth = jobs.filter(anythingKnown), open = new Set(worth.map((j) => j.key)), now = new Map([...latest.current].filter(([key]) => open.has(key)));
    const show = () => { latest.current = new Map(now); setAnswers(latest.current); setBusy(new Set(open)); setOf(jobs); };
    show();
    if (!worth.length) return;
    let stale = false;
    const timer = window.setTimeout(() => void (async () => {
      for (const job of worth) {
        let result: ChainAnswer;
        try { result = await answer(job); } catch (e) { result = { error: e instanceof Error ? e.message : String(e) }; }
        if (stale) return;
        now.set(job.key, result); open.delete(job.key); show();
      }
    })(), WAIT);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [jobs]);
  return { answers, busy, current: of === jobs };
}

/** Chains worth working out for the board: those with an attack that has moves. */
export const worthPlaying = (attempts: readonly BattleAttempt[]) => attempts.some(hasMoves);
