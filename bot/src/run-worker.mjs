// Runs one job in its own thread, so work with the damage engine never holds up the bot. The worker answers once: { error } or its result.
import { Worker } from "node:worker_threads";

/** `file`: the worker, next to this file. */
export function runWorker(file, workerData, { timeoutMs, late, stopped }) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(file, import.meta.url), { workerData });
    const timer = setTimeout(() => finish(reject, new Error(late)), timeoutMs);
    const finish = (settle, value) => { clearTimeout(timer); settle(value); void worker.terminate(); };
    worker.once("message", (m) => (m.error ? finish(reject, new Error(m.error)) : finish(resolve, m)));
    worker.once("error", (error) => finish(reject, error));
    worker.once("exit", () => finish(reject, new Error(stopped)));
  });
}

/** One job at a time: they keep a processor core busy for seconds. */
export function createQueue() {
  let last = Promise.resolve();
  return (job) => { const next = last.then(job, job); last = next.catch(() => {}); return next; };
}
