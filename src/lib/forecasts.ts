// Engine forecasts for the role proposal, worked out by a few web workers and kept until the page is reloaded.
import type { Forecast, ForecastQuery, Forecasts } from "./role-allocation";
import type { ForecastReply } from "./forecast-worker";

const known = new Map<string, Forecast | null>();
const MOST_WORKERS = 4;

/** Works out the queries not known yet. Throws when the engine can't be loaded; what was finished before stays known. */
export async function runForecasts(queries: readonly ForecastQuery[], onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<Forecasts> {
  // The same team at different levels shares its grid searches, so one worker takes them together.
  const groups = new Map<string, ForecastQuery[]>();
  for (const q of queries) if (!known.has(q.key)) { const key = `${[...q.pairIds].sort().join(",")}|${q.weaknessType}`; groups.set(key, [...(groups.get(key) ?? []), q]); }
  const waiting = [...groups.values()].sort((a, b) => b.length - a.length);
  const total = waiting.reduce((sum, g) => sum + g.length, 0);
  let done = 0;
  onProgress(done, total);
  const workers: Worker[] = [];
  const stop = () => workers.forEach((w) => w.terminate());
  try {
    await Promise.all(Array.from({ length: Math.min(MOST_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 2) - 1), waiting.length) }, () => new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL("./forecast-worker.ts", import.meta.url), { type: "module" });
      workers.push(worker);
      const next = () => { const group = waiting.shift(); if (group) worker.postMessage(group); else resolve(); };
      signal.addEventListener("abort", () => reject(new DOMException("Stopped.", "AbortError")), { once: true });
      worker.onerror = (e) => reject(new Error(e.message || "The damage engine could not be started."));
      worker.onmessage = ({ data }: MessageEvent<ForecastReply>) => {
        if ("error" in data) return reject(new Error(data.error));
        for (const [key, value] of data.results) known.set(key, value);
        done += data.results.length;
        onProgress(done, total);
        next();
      };
      next();
    })));
  } finally {
    stop();
  }
  return known;
}
