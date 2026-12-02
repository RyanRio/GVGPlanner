import { useMemo, useState } from "react";
import type { CatalogPair, GymChallenge, PairCatalog } from "./types";
import { extraRoleLabels, extraRolesOf, isGeneralistSection, type TypePairEntry } from "./lib/type-pair-catalog";
import { damageProfile, OFF_TYPE, type TeamTemplate } from "./lib/team-planning";

const categoryLabel: Record<string, string> = { physical: "physical", special: "special", both: "phys + spec", sub_dps: "support", rebuff: "rebuff", unclassified: "" };

export function newTeam(type: string): TeamTemplate {
  return {
    id: crypto.randomUUID(),
    name: "",
    type,
    challengeId: null,
    leaderSlot: null,
    purpose: "attack",
    slots: [0, 1, 2].map(() => ({ pairId: "", alternates: [] })),
    estimates: {},
    notes: "",
  };
}

export function shortLabel(pair: CatalogPair | undefined, fallback = "") {
  if (!pair) return fallback;
  const alt = pair.trainerAlt
    .replace("Arc Suit", "Arc").replace(/^Sygna Suit.*/, "SS").replace("Champion", "NC").replace("Special Costume", "SC")
    .replace(/Anniversary \d{4}/, "Anni").replace(/Holiday \d{4}/, "Hol").replace(/^Alt\.?.*/, "Alt");
  return `${alt ? `${alt} ` : ""}${pair.trainerName}`;
}

type Option = { id: string; label: string };
type Group = { label: string; options: Option[] };

/**
 * Only relevant pairs, all from the Pair Catalog: the team type's section (attackers, support,
 * rebuff) plus the generalist sections. Off-type teams draw on the Off-type section and any
 * catalogued damage dealer instead of one type.
 */
function useGroups(team: TeamTemplate, catalog: PairCatalog, typeCatalog: TypePairEntry[]): Group[] {
  return useMemo(() => {
    const label = (id: string, extra = "") => `${catalog.byId.get(id)?.label ?? id}${extra ? ` · ${extra}` : ""}`;
    const seen = new Set<string>();
    const group = (name: string, items: Option[]): Group => ({
      label: name,
      options: items.filter((o) => !seen.has(o.id) && seen.add(o.id)),
    });
    const rank = (c: string) => ({ physical: 0, special: 0, both: 0, unclassified: 1, sub_dps: 2, rebuff: 3 })[c] ?? 4;
    const sorted = (entries: TypePairEntry[]) =>
      [...entries].sort((a, b) => rank(a.damageCategory) - rank(b.damageCategory) || label(a.pairId).localeCompare(label(b.pairId)));
    const typed = (entries: TypePairEntry[], showSection = false) =>
      sorted(entries).map((e) => ({ id: e.pairId, label: label(e.pairId, [categoryLabel[e.damageCategory], ...extraRolesOf(e).map((r) => `+${extraRoleLabels[r]}`), showSection ? e.usefulType : ""].filter(Boolean).join(", ")) }));
    const section = (name: string) => typeCatalog.filter((e) => e.usefulType === name);
    const generalists = (["Physical break", "Special break", "Support & debuff", "Cheer"] as const)
      .map((name) => group(name, section(name).map((e) => ({ id: e.pairId, label: label(e.pairId, e.notes.slice(0, 40)) }))));
    const groups =
      team.type === OFF_TYPE
        ? [
            group("Off-type attackers", typed(section("Off-type"))),
            ...generalists,
            group("Other catalogued damage dealers", typed(typeCatalog.filter((e) => !isGeneralistSection(e.usefulType) && ["physical", "special", "both"].includes(e.damageCategory)), true)),
          ]
        : [group(`${team.type} pairs`, typed(section(team.type))), ...generalists];
    return groups.filter((g) => g.options.length);
  }, [team.type, catalog, typeCatalog]);
}

export function TeamEditor({
  initial,
  catalog,
  typeCatalog,
  onSave,
  onCancel,
}: {
  initial: TeamTemplate;
  /** Kept for callers; pair options come from the Pair Catalog. */
  challenge?: GymChallenge;
  catalog: PairCatalog;
  typeCatalog: TypePairEntry[];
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
  const listed = new Set(groups.flatMap((g) => g.options.map((o) => o.id)));
  const chosen = team.slots.filter((s) => s.pairId);
  const autoName = chosen.map((s) => shortLabel(catalog.byId.get(s.pairId), s.pairId)).join(" + ");
  const profile = damageProfile(team, typeCatalog, catalog.byId);
  const isNew = !initial.name;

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
      <p className="section-kicker">{team.type === OFF_TYPE ? "Off-type team · any leader without a super-effective-only rule" : `${team.type} team`}</p>
      <div className="slot-editor">
        {team.slots.map((s, i) => (
          <label className="field" key={i}>
            <span>Pair {i + 1}</span>
            <select
              value={s.pairId}
              onChange={(e) => setTeam((t) => ({ ...t, slots: t.slots.map((x, j) => (j === i ? { pairId: e.target.value, alternates: [] } : x)) }))}
            >
              <option value="">— none —</option>
              {s.pairId && !listed.has(s.pairId) && <option value={s.pairId}>{catalog.byId.get(s.pairId)?.label ?? s.pairId} (current)</option>}
              {groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.options.filter((o) => o.id === s.pairId || !team.slots.some((x) => x.pairId === o.id)).map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            {s.alternates.length > 0 && <small>or {s.alternates.map((a) => shortLabel(catalog.byId.get(a), a)).join(", ")}</small>}
          </label>
        ))}
      </div>
      {chosen.length > 0 && (
        <p className="helper fit-line">
          Deals {profile.unknown ? "an unknown kind of" : profile.physical && profile.special ? "physical and special" : profile.physical ? "physical" : "special"} damage ·
          {" "}usable on {[profile.physical && "physical-only", profile.special && "special-only", team.type !== OFF_TYPE && "super-effective-only"].filter(Boolean).join(", ") || "no-rule"} circuits
          {team.type === OFF_TYPE ? " (not super-effective-only)" : ""}, plus status-required and move-gauge circuits.
        </p>
      )}
      <div className="team-editor-grid">
        <label className="field span-2">
          <span>Name (optional)</span>
          <input value={team.name} maxLength={80} placeholder={autoName || "Named after its pairs"} onChange={(e) => setTeam((t) => ({ ...t, name: e.target.value }))} />
        </label>
        <label className="field span-2">
          <span>Notes</span>
          <input value={team.notes} placeholder="Order, sync timing, who sets up…" onChange={(e) => setTeam((t) => ({ ...t, notes: e.target.value }))} />
        </label>
      </div>
      {!typeCatalog.some((e) => isGeneralistSection(e.usefulType)) && (
        <p className="helper">No break, support or cheer pairs are in the Pair Catalog yet. Add them there and they'll be offered here.</p>
      )}
      {groups.length === 0 && <p className="warning">No relevant pairs yet: add {team.type} pairs in the Pair Catalog.</p>}
      {error && <p className="warning">{error}</p>}
      <div className="button-row">
        <button className="primary-button" type="button" disabled={!chosen.length || busy} onClick={() => void save(false)}>{busy ? "Saving…" : "Save team"}</button>
        {!isNew && <button className="ghost-button" type="button" disabled={!chosen.length || busy} onClick={() => void save(true)}>Save as copy</button>}
        <button className="ghost-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
