import { useMemo, useRef, useState } from "react";
import type { MemberBuild, OpenBuild } from "./lib/battle-builds";
import type { GymChallenge, PairCatalog } from "./types";
import { GYM_GEAR_KINDS, GYM_GEAR_KIND_LABELS, type GymGearKind } from "../shared/gear-sets.mjs";
import { shortLabel } from "./lib/pair-label";
import { filterPairs, NO_FILTER } from "./lib/roster-edit";
import { PairTile } from "./PairTile";
import { TeamPreview } from "./TeamPreview";
import { entryRebuffs, entrySupports, extraRoleLabels, extraRolesOf, isGeneralistSection, pokemonTypes, type TypePairEntry } from "./lib/type-pair-catalog";
import { damageProfile, forAllTypes, typesLabel, type TeamPurpose, type TeamTemplate } from "./lib/team-planning";

const categoryLabel: Record<string, string> = { physical: "physical", special: "special", both: "phys + spec", sub_dps: "support", rebuff: "rebuff", unclassified: "" };

/** types: [] = every leader (off-type for attack teams). */
export function newTeam(types: string[], purpose: TeamPurpose = "attack"): TeamTemplate {
  return {
    id: crypto.randomUUID(),
    name: "",
    types,
    challengeId: null,
    leaderSlot: null,
    purpose,
    slots: [0, 1, 2].map(() => ({ pairId: "", alternates: [] })),
    estimates: {},
    notes: "",
  };
}

/** detail: what the pair does here ("special, +rebuff"). */
type Option = { id: string; detail: string };
type Group = { label: string; options: Option[] };

/**
 * Only relevant pairs, all from the Pair Catalog: the sections of the team's types (attackers,
 * support, rebuff) plus the generalist sections. Attack teams for all types (off-type) draw on the
 * Off-type section and any catalogued damage dealer; setup/cheer teams for all types on every
 * rebuff and support entry.
 */
function useGroups(team: TeamTemplate, catalog: PairCatalog, typeCatalog: TypePairEntry[]): Group[] {
  return useMemo(() => {
    const label = (id: string) => catalog.byId.get(id)?.label ?? id;
    const seen = new Set<string>();
    const group = (name: string, items: Option[]): Group => ({
      label: name,
      options: items.filter((o) => !seen.has(o.id) && seen.add(o.id)),
    });
    const rank = (c: string) => ({ physical: 0, special: 0, both: 0, unclassified: 1, sub_dps: 2, rebuff: 3 })[c] ?? 4;
    const sorted = (entries: TypePairEntry[]) =>
      [...entries].sort((a, b) => rank(a.damageCategory) - rank(b.damageCategory) || label(a.pairId).localeCompare(label(b.pairId)));
    const typed = (entries: TypePairEntry[], showSection = false) =>
      sorted(entries).map((e) => ({ id: e.pairId, detail: [categoryLabel[e.damageCategory], ...extraRolesOf(e).map((r) => `+${extraRoleLabels[r]}`), showSection ? e.usefulType : ""].filter(Boolean).join(", ") }));
    const section = (name: string) => typeCatalog.filter((e) => e.usefulType === name);
    const generalists = (["Physical break", "Special break", "Support & debuff", "Cheer"] as const)
      .map((name) => group(name, section(name).map((e) => ({ id: e.pairId, detail: e.notes.slice(0, 40) }))));
    const typeGroups = team.types.map((t) => group(`${t} pairs`, typed(section(t))));
    const groups = !forAllTypes(team)
      ? team.purpose === "attack" ? [...typeGroups, ...generalists] : [...generalists, ...typeGroups]
      : team.purpose === "attack"
        ? [
            group("Off-type attackers", typed(section("Off-type"))),
            ...generalists,
            group("Other catalogued damage dealers", typed(typeCatalog.filter((e) => !isGeneralistSection(e.usefulType) && ["physical", "special", "both"].includes(e.damageCategory)), true)),
          ]
        : [
            ...generalists,
            group("Rebuff (any type)", typed(typeCatalog.filter((e) => !isGeneralistSection(e.usefulType) && entryRebuffs(e)), true)),
            group("Type support (any type)", typed(typeCatalog.filter((e) => !isGeneralistSection(e.usefulType) && entrySupports(e)), true)),
          ];
    return groups.filter((g) => g.options.length);
  }, [team.types, team.purpose, catalog, typeCatalog]);
}

const purposeLabels: Record<TeamPurpose, string> = { attack: "Attack", setup: "Setup", cheer: "Cheer" };
const toggleType = (list: string[], t: string) => (list.includes(t) ? list.filter((x) => x !== t) : [...list, t]);

export function TeamEditor({
  initial,
  challenge,
  catalog,
  typeCatalog,
  builds = [],
  canBuild = false,
  onOpenBuild,
  onSave,
  onCancel,
}: {
  initial: TeamTemplate;
  /** Its leaders' weakness types are listed first in the type picker. */
  challenge?: GymChallenge;
  catalog: PairCatalog;
  typeCatalog: TypePairEntry[];
  builds?: readonly MemberBuild[];
  /** Whether this login can save gym builds. */
  canBuild?: boolean;
  onOpenBuild?: OpenBuild;
  onSave: (team: TeamTemplate) => Promise<void>;
  onCancel: () => void;
}) {
  const [team, setTeam] = useState<TeamTemplate>(() => ({
    ...initial,
    slots: [...initial.slots, ...[0, 1, 2].map(() => ({ pairId: "", alternates: [] }))].slice(0, 3),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = useGroups(team, catalog, typeCatalog);
  const [picking, setPicking] = useState<number | null>(() => (initial.slots.some((s) => s.pairId) ? null : 0));
  const [query, setQuery] = useState("");
  const slotRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const shownGroups = useMemo<Group[]>(() => {
    if (!query.trim()) return groups;
    const options = filterPairs(catalog.byId.values(), { ...NO_FILTER, query }, new Map(), new Map()).map((p) => ({ id: p.pairId, detail: p.type }));
    return options.length ? [{ label: "Matches from every pair", options }] : [];
  }, [groups, query, catalog]);
  /** Fill the open slot, then move on to the next empty one. */
  function pick(index: number, pairId: string) {
    const slots = team.slots.map((x, j) => (j === index && x.pairId !== pairId ? { pairId, alternates: [] } : x));
    setTeam((t) => ({ ...t, slots }));
    const next = [1, 2].map((n) => (index + n) % 3).find((j) => !slots[j]!.pairId) ?? null;
    setPicking(pairId ? next : index);
    setQuery("");
    if (pairId && next === null) slotRefs.current[index]?.focus();
  }
  const chosen = team.slots.filter((s) => s.pairId);
  const autoName = chosen.map((s) => shortLabel(catalog.byId.get(s.pairId), s.pairId)).join(" + ");
  const profile = damageProfile(team, typeCatalog, catalog.byId);
  const isNew = !initial.name;
  const leaderTypes = [...new Set(challenge?.leaders.map((l) => l.weaknessType) ?? [])];
  const typeChoices = [...leaderTypes, ...pokemonTypes.filter((t) => !leaderTypes.includes(t))];

  async function save(asCopy: boolean) {
    if (!chosen.length) return;
    setBusy(true);
    setError("");
    try {
      const name = (team.name.trim() || autoName).slice(0, 80);
      await onSave({ ...team, id: asCopy ? crypto.randomUUID() : team.id, name: asCopy && team.name.trim() === initial.name ? `${name} (copy)`.slice(0, 80) : name, slots: chosen });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
      setBusy(false);
    }
  }

  return (
    <section className="team-editor" aria-label="Team editor">
      <p className="section-kicker">
        {purposeLabels[team.purpose]} team · {forAllTypes(team) ? (team.purpose === "attack" ? "off-type: any leader without a super-effective-only rule" : "every leader") : typesLabel(team)}
      </p>
      <div className="chip-row" role="group" aria-label="Purpose">
        <span className="chip-label">Purpose</span>
        {(["attack", "setup", "cheer"] as const).map((p) => (
          <button type="button" key={p} className={`chip ${team.purpose === p ? "on" : ""}`} aria-pressed={team.purpose === p}
            onClick={() => setTeam((t) => ({ ...t, purpose: p }))}>{purposeLabels[p]}</button>
        ))}
      </div>
      <div className="chip-row" role="group" aria-label="Types">
        <span className="chip-label">For</span>
        <button type="button" className={`chip ${forAllTypes(team) ? "on" : ""}`} aria-pressed={forAllTypes(team)}
          onClick={() => setTeam((t) => ({ ...t, types: [] }))}>All types</button>
        {typeChoices.map((ty) => (
          <button type="button" key={ty} className={`chip ${team.types.includes(ty) ? "on" : ""}`} aria-pressed={team.types.includes(ty)}
            title={leaderTypes.includes(ty) ? "A weakness type in this challenge" : undefined}
            onClick={() => setTeam((t) => ({ ...t, types: toggleType(t.types, ty) }))}>{leaderTypes.includes(ty) ? <strong>{ty}</strong> : ty}</button>
        ))}
      </div>
      <div className="slot-editor">
        {team.slots.map((s, i) => (
          <div className="slot-editor-pair" key={i}>
          <span className="slot-editor-label">Pair {i + 1}</span>
          <button type="button" ref={(el) => { slotRefs.current[i] = el; }} className={`slot-pick ${picking === i ? "open" : ""}`} aria-expanded={picking === i}
            aria-label={`Pair ${i + 1}: ${s.pairId ? catalog.byId.get(s.pairId)?.label ?? s.pairId : "choose a pair"}`}
            onClick={() => { setPicking(picking === i ? null : i); setQuery(""); }}>
            {s.pairId ? <><TeamPreview team={[s.pairId]} catalog={catalog} /><span>{catalog.byId.get(s.pairId)?.label ?? s.pairId}</span></> : <span className="muted-text">Choose a pair</span>}
          </button>
          {s.alternates.length > 0 && <small className="muted-text">or {s.alternates.map((a) => shortLabel(catalog.byId.get(a), a)).join(", ")}</small>}
          {s.pairId && onOpenBuild && (() => {
            const saved = builds.filter((b) => b.pairId === s.pairId);
            const hasGym = saved.some((b) => b.memberSlug === null);
            return (
              <div className="button-row">
                {canBuild && !hasGym && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId: s.pairId, start: "gym" })}>New gym build</button>}
                {saved.length > 0 && <button className="ghost-button" type="button" onClick={() => onOpenBuild({ pairId: s.pairId, start: "list" })}>Builds ({saved.length})</button>}
              </div>
            );
          })()}
          </div>
        ))}
      </div>
      {picking !== null && (
        <div className="pair-picker" role="group" aria-label={`Choose pair ${picking + 1}`}>
          <div className="build-toolbar">
            <label className="field"><span>Choose pair {picking + 1}, or search every pair</span>
              <input type="search" value={query} placeholder="Trainer, Pokémon, outfit, role…" onChange={(e) => setQuery(e.target.value)} /></label>
            <div className="button-row">
              {team.slots[picking]!.pairId && <button type="button" className="ghost-button" onClick={() => pick(picking, "")}>Remove pair</button>}
              <button type="button" className="ghost-button" onClick={() => { slotRefs.current[picking]?.focus(); setPicking(null); }}>Close</button>
            </div>
          </div>
          <div className="pair-picker-groups">
            {shownGroups.map((g) => {
              const options = g.options.filter((o) => catalog.byId.has(o.id) && !team.slots.some((x, j) => j !== picking && x.pairId === o.id));
              return options.length > 0 && (
                <section key={g.label} className="build-group">
                  <h3>{g.label}</h3>
                  <ul className="pair-tiles">
                    {options.map((o) => <li key={o.id}><PairTile pair={catalog.byId.get(o.id)!} detail={o.detail} selected={team.slots[picking]!.pairId === o.id} onClick={() => pick(picking, o.id)} /></li>)}
                  </ul>
                </section>
              );
            })}
            {!shownGroups.length && <p className="empty-state">{query.trim() ? "No pairs match." : "No relevant pairs yet. Search every pair instead."}</p>}
          </div>
        </div>
      )}
      {chosen.length > 0 && team.purpose === "attack" && (
        <p className="helper fit-line">
          Deals {profile.unknown ? "an unknown kind of" : profile.physical && profile.special ? "physical and special" : profile.physical ? "physical" : "special"} damage ·
          {" "}usable on {[profile.physical && "physical-only", profile.special && "special-only", !forAllTypes(team) && "super-effective-only"].filter(Boolean).join(", ") || "no-rule"} circuits
          {forAllTypes(team) ? " (not super-effective-only)" : ""}, plus status-required and move-gauge circuits.
        </p>
      )}
      <div className="team-editor-grid">
        <label className="field span-2">
          <span>Name (optional)</span>
          <input value={team.name} maxLength={80} placeholder={autoName || "Named after its pairs"} onChange={(e) => setTeam((t) => ({ ...t, name: e.target.value }))} />
        </label>
        <label className="field span-2">
          <span>Gym default gear</span>
          <select value={team.defaultGear ?? "moves"} onChange={(e) => setTeam((t) => ({ ...t, defaultGear: e.target.value as GymGearKind }))}>
            {GYM_GEAR_KINDS.map((k) => <option key={k} value={k}>{GYM_GEAR_KIND_LABELS[k]}</option>)}
          </select>
        </label>
        <label className="field span-2">
          <span>Notes</span>
          <input value={team.notes} placeholder={team.purpose === "attack" ? "Order, sync timing, who sets up…" : "What it leaves behind: rebuff, breaks, stat drops, status…"} onChange={(e) => setTeam((t) => ({ ...t, notes: e.target.value }))} />
        </label>
      </div>
      {!typeCatalog.some((e) => isGeneralistSection(e.usefulType)) && (
        <p className="helper">No break, support or cheer pairs are in the Pair Catalog yet. Add them there and they'll be offered here.</p>
      )}
      {error && <p className="warning">{error}</p>}
      <div className="button-row">
        <button className="primary-button" type="button" disabled={!chosen.length || busy} onClick={() => void save(false)}>{busy ? "Saving…" : "Save team"}</button>
        {!isNew && <button className="ghost-button" type="button" disabled={!chosen.length || busy} onClick={() => void save(true)}>Save as copy</button>}
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
