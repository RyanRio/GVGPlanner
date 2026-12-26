// Rotations › Builds: the lucky skill and sync grid every pair of a rotation is played with, and where they come from.
import { useMemo } from "react";
import { defaultBuildFor, type OpenBuild } from "./lib/battle-builds";
import type { EnginePair } from "./lib/battle-engine";
import type { MaxRun } from "./lib/max-rotation";
import type { BuildAccess } from "./lib/member-builds-data";
import { buildFromRotation, sameSetup } from "./lib/rotation-builds";
import SyncGridEditor from "./SyncGridEditor";
import { isFreeCell } from "../shared/sync-grid.mjs";
import { TeamPreview } from "./TeamPreview";
import type { PairCatalog } from "./types";

export function RotationBuilds({ run, name, access, catalog, isAdmin, onOpenBuild }: {
  run: MaxRun; name: string; access: BuildAccess; catalog: PairCatalog; isAdmin: boolean; onOpenBuild?: OpenBuild;
}) {
  const me = access.mySlug;
  const pairs = useMemo(() => run.session.builds.map((b) => {
    // The battle holds the pair as it was loaded; its type only names what a battle needs.
    const pair = b.pair as unknown as EnginePair, pairId = pair.trackerPairId, setup = { gridCellIds: [...b.selectedGridCellIds], luckySkillId: b.luckySkillId ?? null };
    // Free cells may be listed or not, and count either way.
    const paid = (ids: readonly number[]) => ids.filter((id) => pair.grid.some((c) => c.cellId === id && !isFreeCell(c)));
    const gym = defaultBuildFor(access.builds, null, pairId);
    return { pairId, pair, moveLevel: b.moveLevel, setup, isGym: gym !== null && sameSetup({ ...setup, gridCellIds: paid(setup.gridCellIds) }, { ...gym, gridCellIds: paid(gym.gridCellIds) }) };
  }), [run, access.builds]);
  const lucky = (id: number | null) => (id === null ? "No lucky skill" : `Lucky skill: ${run.kit.engine.LUCKY_SKILLS.find((s) => s.id === id)?.name ?? id}`);
  return (
    <div className="rotation-builds">
      {pairs.map(({ pairId, pair, moveLevel, setup, isGym }) => {
        const label = catalog.byId.get(pairId)?.label ?? pairId;
        return (
          <section key={pairId} className="rotation-build" aria-label={`${label}'s build`}>
            <header>
              <TeamPreview team={[pairId]} catalog={catalog} />
              <div><h4>{label}</h4><p className="helper">{lucky(setup.luckySkillId)} · {isGym ? "the gym's default build" : "a build of this rotation, not the gym's default"}</p></div>
              {onOpenBuild && (
                <div className="button-row">
                  {!isGym && isAdmin && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: buildFromRotation(pairId, name, setup) })}>Save as gym build…</button>}
                  {me && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: buildFromRotation(pairId, name, setup, me) })}>Copy to my builds…</button>}
                  <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId, start: "list" })}>All builds</button>
                </div>
              )}
            </header>
            {setup.gridCellIds.length ? (
              <details open={!isGym}><summary>Sync grid</summary>
                <SyncGridEditor key={setup.gridCellIds.join()} kit={run.kit} pair={pair} initialSelection={setup.gridCellIds} moveLevel={moveLevel} readOnly onChange={() => {}} />
              </details>
            ) : <p className="helper">Played without a sync grid, because the gym has no build for it.</p>}
          </section>
        );
      })}
    </div>
  );
}
