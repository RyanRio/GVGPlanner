// Builds & Damage › Builds: pick a pair by type or search and click it to open its build window (PairBuildDialog).
import { useMemo, useState } from "react";
import type { MemberBuild, OpenBuild } from "./lib/battle-builds";
import { ANY_TYPE, buildPairGroups, GENERALISTS, type BuildFilter, type BuildScope } from "./lib/build-picker";
import type { TeamTemplate } from "./lib/team-planning";
import { pokemonTypes, type TypePairEntry } from "./lib/type-pair-catalog";
import type { BuildAccess } from "./lib/member-builds-data";
import { pairsInRotations } from "./lib/rotation-builds";
import type { SavedSimulation } from "./lib/simulations-data";
import { PairTile } from "./PairTile";
import type { ImportedMember, PairCatalog } from "./types";

export default function BuildManager({ leaderType, leaderTypes, teams, typeCatalog, members, catalog, access, simulations, isAdmin, onOpenBuild }: {
  /** The selected leader's weakness type: the type shown first. */
  leaderType: string;
  /** Every weakness type in this challenge, listed first. */
  leaderTypes: string[];
  teams: TeamTemplate[];
  typeCatalog: TypePairEntry[];
  members: ImportedMember[];
  catalog: PairCatalog;
  access: BuildAccess;
  /** Rotations have builds of their own, listed here too. */
  simulations: readonly SavedSimulation[];
  isAdmin: boolean;
  onOpenBuild: OpenBuild;
}) {
  const me = access.mySlug;
  const [filter, setFilter] = useState<BuildFilter>({ type: leaderType || ANY_TYPE, query: "", scope: "all" });
  const change = (patch: Partial<BuildFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const mine = useMemo(() => new Set(members.find((m) => m.id === me)?.pairs.map((p) => p.pairId)), [members, me]);
  const builds = useMemo(() => {
    const map = new Map<string, MemberBuild[]>();
    for (const b of access.builds) map.set(b.pairId, [...(map.get(b.pairId) ?? []), b]);
    return map;
  }, [access.builds]);
  const inRotations = useMemo(() => pairsInRotations(simulations), [simulations]);
  const groups = useMemo(() => buildPairGroups({ catalog: catalog.byId, typeCatalog, teams, filter, mine, built: new Set([...builds.keys(), ...inRotations]) }),
    [catalog, typeCatalog, teams, filter, mine, builds, inRotations]);
  const searching = filter.query.trim() !== "";
  const types: [string, string][] = [
    ...[...leaderTypes, ...pokemonTypes.filter((t) => !leaderTypes.includes(t))].map((t): [string, string] => [t, t]),
    [GENERALISTS, "Breaks, support & off-type"], [ANY_TYPE, "All"],
  ];
  const scopes: [BuildScope, string][] = [["all", "Every pair"], ...(me ? [["mine", "On my roster"] as [BuildScope, string]] : []), ["built", "Has a build"]];

  return (
    <div className="step-body build-manager">
      <p className="helper">
        Click a pair to see all its builds: the gym's, the players' and those in rotations. A gym build applies to everyone who hasn't saved their own; a rotation keeps its own copy, which you change in the rotation.
        {!me && !isAdmin && " Sign in with Discord to save your own builds; this login can only read them."}
      </p>
      <div className="build-toolbar">
        <label className="field"><span>Search every type</span>
          <input type="search" value={filter.query} placeholder="Trainer, Pokémon, outfit, role…" onChange={(e) => change({ query: e.target.value })} /></label>
        <div className="chip-row" role="group" aria-label="Show">
          {scopes.map(([key, label]) => (
            <button key={key} type="button" className={`chip ${filter.scope === key ? "on" : ""}`} aria-pressed={filter.scope === key} onClick={() => change({ scope: key })}>{label}</button>
          ))}
        </div>
      </div>
      <div className="chip-row" role="group" aria-label="Type">
        {types.map(([key, label]) => {
          const on = !searching && filter.type === key;
          return (
            <button key={label} type="button" className={`chip ${on ? "on" : ""}`} aria-pressed={on} title={leaderTypes.includes(key) ? "A weakness type in this challenge" : undefined}
              onClick={() => change({ type: key, query: "" })}>{leaderTypes.includes(key) ? <strong>{label}</strong> : label}</button>
          );
        })}
      </div>
      {groups.map((g) => (
        <section key={g.title} className="build-group">
          <h3>{g.title} <small className="muted-text">{g.pairs.length}</small></h3>
          <ul className="pair-tiles">
            {g.pairs.map((p) => {
              const saved = builds.get(p.pairId) ?? [];
              const gym = saved.some((b) => b.memberSlug === null);
              const own = saved.filter((b) => b.memberSlug !== null).length;
              const status = [gym ? "gym build" : "", own ? `${own} member build${own === 1 ? "" : "s"}` : "", inRotations.has(p.pairId) ? "in rotations" : ""].filter(Boolean).join(", ");
              return (
                <li key={p.pairId}>
                  <PairTile pair={p} detail={p.pokemonName} title={`${p.label}${status ? ` (${status})` : ""}`} label={`${p.label}, ${status || "no builds"}`}
                    onClick={() => onOpenBuild({ pairId: p.pairId, start: "list" })}>
                    {gym && <b className="pair-tile-gym">Gym</b>}
                    {inRotations.has(p.pairId) && <b className="pair-tile-rotation">Rotation</b>}
                    {own > 0 && <b className="pair-tile-count">{own}</b>}
                  </PairTile>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {groups.length ? <p className="helper"><b className="pair-tile-gym">Gym</b> has a gym build · <b className="pair-tile-count">2</b> number of member builds · <b className="pair-tile-rotation">Rotation</b> has builds in rotations</p>
        : <p className="empty-state">No pairs match.</p>}
    </div>
  );
}
