import { useState } from "react";
import type { CatalogPair, PairCatalog } from "./types";

/** Where the pair and effect icons are loaded from. */
export const TRACKER_ICONS = "https://pomasters.github.io/SyncPairsTracker/";

export function PairPortrait({ pair }: { pair: CatalogPair }) {
  const [failed, setFailed] = useState(false);
  const path = pair.imagePaths?.find(
    (p) => p.startsWith("icons/") && !p.includes(".."),
  );
  return path && !failed ? (
    <img
      width="36"
      height="36"
      loading="lazy"
      src={`${TRACKER_ICONS}${path}`}
      alt={pair.label}
      title={pair.label}
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="pair-portrait-fallback" title={pair.label}>
      {pair.trainerName.slice(0, 2) || "?"}
    </span>
  );
}
export function TeamPreview({
  team,
  catalog,
}: {
  team: string[];
  catalog: PairCatalog;
}) {
  return team.length ? (
    <span className="battle-team-strip" aria-label="Assigned team">
      {team.map((id) => {
        const pair = catalog.byId.get(id);
        return pair ? (
          <PairPortrait key={id} pair={pair} />
        ) : (
          <span key={id} title={id}>
            ?
          </span>
        );
      })}
    </span>
  ) : null;
}
