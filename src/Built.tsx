import { missingEx } from "./lib/team-planning";
import type { PairCatalog } from "./types";

/** A pair's investment ("10EX") with what the roster lacks of EX and EX role in red, since every damage figure counts them. */
export function Built({ build, pairId, catalog }: { build: string; pairId: string; catalog: PairCatalog }) {
  const missing = missingEx(build, catalog.byId.get(pairId));
  return <span>{build}{missing && <span className="not-yet" title="Not in the roster yet, but counted">{missing}</span>}</span>;
}

/** The same for a whole team. */
export const BuiltTeam = ({ builds, pairIds, catalog, between = " / " }: { builds: readonly string[]; pairIds: readonly string[]; catalog: PairCatalog; between?: string }) => (
  <>{builds.map((b, i) => <span key={i}>{i > 0 && between}<Built build={b} pairId={pairIds[i]!} catalog={catalog} /></span>)}</>
);
