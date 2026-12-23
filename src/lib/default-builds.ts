// Default gym builds: every pair in a saved team gets one with a full sync grid, unless the gym already has a build with a grid for it.
import { DEFAULT_BUILD_NAME, defaultGymBuild } from "../../shared/default-grid.mjs";
import type { MemberBuild } from "./battle-builds";
import type { DefaultGridQuery, DefaultGridReply } from "./default-build-worker";
import type { TeamTemplate } from "./team-planning";
import type { TypePairEntry } from "./type-pair-catalog";

/** Whether the gym still needs a default build for the pair. A few pairs have only free cells, so an empty default counts too. */
const lacksGymGrid = (builds: readonly MemberBuild[], pairId: string) =>
  !builds.some((b) => b.pairId === pairId && b.memberSlug === null && (b.gridCellIds.length > 0 || b.name === DEFAULT_BUILD_NAME));

/** The teams' pairs, alternates included, that have no gym build with a grid. */
export function pairsNeedingBuild(teams: readonly Pick<TeamTemplate, "slots">[], builds: readonly MemberBuild[]): string[] {
  const ids = new Set(teams.flatMap((t) => t.slots.flatMap((s) => [s.pairId, ...s.alternates])).filter(Boolean));
  return [...ids].filter((id) => lacksGymGrid(builds, id));
}

/** What the Pair Catalog uses the pair for: an attacker in any section is one, else its first category. */
export function catalogCategory(typeCatalog: readonly TypePairEntry[], pairId: string): string | null {
  const categories = typeCatalog.filter((e) => e.pairId === pairId).map((e) => e.damageCategory as string);
  return categories.find((c) => ["physical", "special", "both"].includes(c)) ?? categories[0] ?? null;
}

/** Works out each pair's grid and hands it to `save` as a gym build; an existing default build keeps its place. Returns the pairs without battle data. */
export function makeDefaultBuilds(pairIds: readonly string[], typeCatalog: readonly TypePairEntry[], builds: readonly MemberBuild[],
  save: (build: MemberBuild) => Promise<void>, onProgress: (done: number) => void): Promise<string[]> {
  if (!pairIds.length) return Promise.resolve([]);
  const worker = new Worker(new URL("./default-build-worker.ts", import.meta.url), { type: "module" });
  const without: string[] = [];
  let done = 0;
  return new Promise<string[]>((resolve, reject) => {
    // Saves run one after another, in the order the grids arrive.
    let saving = Promise.resolve();
    worker.onerror = (e) => reject(new Error(e.message || "The damage engine could not be started."));
    worker.onmessage = ({ data }: MessageEvent<DefaultGridReply>) => {
      if ("error" in data) return reject(new Error(data.error));
      saving = saving.then(async () => {
        if (data.grid) {
          const isDefault = !builds.some((b) => b.pairId === data.pairId && b.memberSlug === null && b.isDefault);
          await save(defaultGymBuild(data.pairId, data.grid, { isDefault }) as MemberBuild);
        } else without.push(data.pairId);
        onProgress(++done);
        if (done === pairIds.length) resolve(without);
      });
      saving.catch(reject);
    };
    worker.postMessage(pairIds.map((pairId): DefaultGridQuery => ({ pairId, category: catalogCategory(typeCatalog, pairId) })));
  }).finally(() => worker.terminate());
}
