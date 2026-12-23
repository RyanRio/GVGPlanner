// Worker thread for /compare: loads BattlePlanner's engine and works out the comparison, so a slow team search never holds up the bot.
// workerData: { root, pairs: [{ id, partners: [id, id] | null }], setup } with SyncPairsTracker ids. Answers { rows } or { error }.
import { parentPort, workerData } from "node:worker_threads";
import { compareIdeal } from "../../shared/ideal-damage.mjs";
import { loadKit } from "./ideal-kit.mjs";

try {
  const kit = await loadKit(workerData.root);
  const byId = new Map(kit.pairs.map((p) => [p.trackerPairId, p]));
  const find = (id) => byId.get(id) ?? (() => { throw new Error(`No battle data for pair ${id} yet.`); })();
  const wanted = workerData.pairs.map((p) => ({ pair: find(p.id), partners: p.partners?.map(find) ?? null }));
  parentPort.postMessage({ rows: compareIdeal(kit, wanted, { setup: workerData.setup }) });
} catch (error) {
  parentPort.postMessage({ error: error?.message ?? "The comparison failed." });
}
