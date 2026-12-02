import { useMemo, useState } from "react";
import type { GymChallenge, PairCatalog } from "./types";
import { damageLabels } from "./lib/important-pairs";
import { extraRoleLabels, extraRolesOf, generalistSections, isGeneralistSection, pokemonTypes, sectionCategories, type ExtraRole } from "./lib/type-pair-catalog";
import type { TypePairEntry } from "./lib/type-pair-catalog";

const sectionHelp: Record<string, string> = {
  "Physical break": "Pairs that break the gauge quickly with physical hits. Offered in every team.",
  "Special break": "Pairs that break the gauge quickly with special hits. Offered in every team.",
  "Support & debuff": "Generalist setup: defense drops, status, field effects, chip. Offered in every team.",
  "Off-type": "Strong attackers for circuits without the supereffective-only rule (C1–6). Pick their damage kind.",
  Cheer: "Cheap runs that leave buffs or debuffs for the next attacker.",
};

/**
 * The Pair Catalog: every pair the gym considers relevant, by section. Type sections hold
 * attackers, support and rebuff for leaders weak to that type; generalist sections apply to
 * all leaders. Challenges and team pickers read from here, so nothing is picked per challenge.
 */
export function TypePairCatalog({
  catalog,
  entries,
  challenges,
  onSave,
  onDelete,
}: {
  catalog: PairCatalog;
  entries: TypePairEntry[];
  challenges: GymChallenge[];
  onSave: (entries: TypePairEntry[]) => Promise<void>;
  onDelete: (entry: TypePairEntry) => Promise<void>;
}) {
  const current = challenges.find((c) => c.isCurrent);
  const [section, setSection] = useState(() => current?.leaders[0]?.weaknessType || "Fire");
  const [search, setSearch] = useState("");
  const [pairInput, setPairInput] = useState("");
  const allowed = sectionCategories(section);
  const [category, setCategory] = useState<TypePairEntry["damageCategory"]>(allowed[0]);
  const [notes, setNotes] = useState("");
  const [extras, setExtras] = useState<ExtraRole[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const count = (name: string) => entries.filter((e) => e.usefulType === name).length;
  const leadersFor = (type: string) => (current?.leaders ?? []).filter((l) => l.weaknessType === type).map((l) => l.leaderName);
  const options = useMemo(() => [...catalog.byId.values()].sort((a, b) => a.label.localeCompare(b.label)), [catalog]);

  function choose(next: string) {
    setSection(next);
    setPairInput("");
    setNotes("");
    setCategory(sectionCategories(next)[0]);
    setExtras([]);
    setMessage("");
  }
  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setMessage(success);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Catalog operation failed.");
    } finally {
      setBusy(false);
    }
  }
  const visible = entries
    .filter((e) => e.usefulType === section && `${catalog.byId.get(e.pairId)?.label} ${e.notes}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => allowed.indexOf(a.damageCategory) - allowed.indexOf(b.damageCategory)
      || (catalog.byId.get(a.pairId)?.label ?? "").localeCompare(catalog.byId.get(b.pairId)?.label ?? ""));
  const generalist = isGeneralistSection(section);
  const usedBy = leadersFor(section);

  const tab = (name: string) => (
    <button type="button" key={name} className={`tab-button ${name === section ? "active" : ""} ${!generalist && leadersFor(name).length ? "current-type" : ""}`}
      onClick={() => choose(name)} title={leadersFor(name).length ? `Current: ${leadersFor(name).join(", ")}` : undefined}>
      {name} <span className="tab-count">{count(name)}</span>
    </button>
  );

  return (
    <section className="panel type-catalog">
      <div className="panel-header">
        <div>
          <p className="section-kicker">Reusable planning data</p>
          <h2>Pair Catalog</h2>
        </div>
      </div>
      <p className="helper">
        Every relevant pair, by type and by generalist role. Challenges use this automatically: a leader's pairs are its
        weakness type's section plus the generalist sections, and team pickers offer the same list.
      </p>
      <p className="section-kicker catalog-group-label">Types{current ? ` · bold = weakness in ${current.name}` : ""}</p>
      <div className="tab-row type-tabs">{pokemonTypes.map(tab)}</div>
      <p className="section-kicker catalog-group-label">Generalists · every leader</p>
      <div className="tab-row type-tabs">{generalistSections.map(tab)}</div>

      <p className="helper">
        {generalist ? sectionHelp[section]
          : usedBy.length ? `${section} attackers, support and rebuff pairs for ${usedBy.join(", ")}. A pair can have one main role plus support and/or rebuff.`
          : `${section} attackers, support and rebuff pairs. A pair can have one main role plus support and/or rebuff.`}
      </p>

      <form
        className="catalog-entry-form"
        onSubmit={(event) => {
          event.preventDefault();
          const pair = options.find((p) => p.label === pairInput || p.pairId === pairInput);
          if (!pair) {
            setMessage("Choose a pair from the search results.");
            return;
          }
          void run(async () => {
            await onSave([{ usefulType: section, pairId: pair.pairId, damageCategory: category, notes, ...(generalist ? {} : { extraRoles: extras.filter((r) => r !== category) }) }]);
            setPairInput("");
            setNotes("");
            setExtras([]);
          }, `${pair.label} saved to ${section}.`);
        }}
      >
        <label className="field">
          <span>Pair for {section}</span>
          <input required list="catalog-pair-options" value={pairInput} onChange={(event) => setPairInput(event.target.value)} placeholder="Search pair name" />
        </label>
        <datalist id="catalog-pair-options">
          {options.map((pair) => <option key={pair.pairId} value={pair.label} />)}
        </datalist>
        {allowed.length > 1 ? (
          <label className="field">
            <span>Role</span>
            <select aria-label="Role" value={category} onChange={(event) => setCategory(event.target.value as TypePairEntry["damageCategory"])}>
              {allowed.map((c) => <option key={c} value={c}>{damageLabels[c]}</option>)}
            </select>
          </label>
        ) : <span />}
        {generalist ? <span /> : (
          <fieldset className="extra-roles">
            <legend>Also</legend>
            {(["sub_dps", "rebuff"] as const).filter((r) => r !== category).map((r) => (
              <label className="inline-check" key={r}>
                <input type="checkbox" checked={extras.includes(r)}
                  onChange={(event) => setExtras((current) => event.target.checked ? [...current, r] : current.filter((x) => x !== r))} />
                {r === "sub_dps" ? "Support" : "Applies rebuff"}
              </label>
            ))}
          </fieldset>
        )}
        <label className="field">
          <span>Notes</span>
          <input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Why this pair is useful" />
        </label>
        <button className="primary-button" type="submit" disabled={busy}>Save</button>
      </form>
      {message && <p role="status">{message}</p>}
      <label className="field">
        <span>Filter {section}</span>
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Pair name or notes" />
      </label>
      <div className="catalog-table-wrap">
        <table className="catalog-table">
          <thead>
            <tr><th>Pair</th><th>Native type</th>{!generalist || section === "Off-type" ? <th>Role</th> : null}<th>Notes</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {visible.map((entry) => {
              const pair = catalog.byId.get(entry.pairId);
              const fixable = !allowed.includes(entry.damageCategory);
              return (
                <tr key={entry.pairId}>
                  <td>{pair?.label ?? entry.pairId}</td>
                  <td>{pair?.type}</td>
                  {!generalist || section === "Off-type" ? <td>{damageLabels[entry.damageCategory]}{extraRolesOf(entry).map((r) => ` + ${extraRoleLabels[r]}`).join("")}{fixable && <small> · reclassify</small>}</td> : null}
                  <td>{entry.notes}</td>
                  <td>
                    <div className="button-row">
                      <button className="ghost-button" type="button" disabled={busy} onClick={() => {
                        setPairInput(pair?.label ?? entry.pairId);
                        setCategory(allowed.includes(entry.damageCategory) ? entry.damageCategory : allowed[0]);
                        setNotes(entry.notes);
                        setExtras(extraRolesOf(entry));
                      }}>Edit</button>
                      <button className="ghost-button" type="button" disabled={busy}
                        onClick={() => void run(() => onDelete(entry), `Removed from ${section}. Challenges updated.`)}>Remove</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!visible.length && <p className="empty-state">No {section} pairs yet.</p>}
    </section>
  );
}
