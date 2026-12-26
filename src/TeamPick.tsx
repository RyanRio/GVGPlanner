// Up to three pairs, found by name. A pair nobody could make out counts as one.
import { useMemo, useState } from "react";
import { UNKNOWN_PAIR } from "./lib/clear-records";
import { filterPairs, NO_FILTER } from "./lib/roster-edit";
import { PairTile } from "./PairTile";
import type { PairCatalog } from "./types";

export function TeamPick({ team, catalog, onChange }: { team: string[]; catalog: PairCatalog; onChange: (team: string[]) => void }) {
  const [query, setQuery] = useState("");
  const hits = useMemo(() => (query.trim() ? filterPairs(catalog.byId.values(), { ...NO_FILTER, query }, new Map(), new Map()).filter((p) => !team.includes(p.pairId)).slice(0, 6) : []), [query, catalog, team]);
  const add = (id: string) => { onChange([...team, id]); setQuery(""); };
  return (
    <div className="record-team">
      <div className="chip-row">
        {team.map((id, i) => {
          const name = id === UNKNOWN_PAIR ? "Unknown pair" : catalog.byId.get(id)?.label ?? id;
          return <button key={i} type="button" className="chip on" aria-label={`Remove ${name}`} onClick={() => onChange(team.filter((_, j) => j !== i))}>{name} ×</button>;
        })}
        {team.length < 3 && <button type="button" className="chip" onClick={() => add(UNKNOWN_PAIR)}>+ Unknown pair</button>}
      </div>
      {team.length < 3 && <label className="field"><span>Add pair {team.length + 1}</span><input type="search" value={query} placeholder="Trainer, Pokémon, outfit…" onChange={(e) => setQuery(e.target.value)} /></label>}
      {hits.length > 0 && <ul className="pair-tiles">{hits.map((p) => <li key={p.pairId}><PairTile pair={p} detail={p.type} onClick={() => add(p.pairId)} /></li>)}</ul>}
      {query.trim() && !hits.length && <p className="helper">No pairs match.</p>}
    </div>
  );
}
