import { useMemo, useState } from "react";
import type { GymChallenge, GymChallengeLeader, PairCatalog } from "./types";
import { damageLabels, importantPairLabel } from "./lib/important-pairs";
import {
  defaultSelection,
  legacyCandidates,
  pokemonTypes,
  refreshCatalogSelection,
  selectCatalogPairs,
} from "./lib/type-pair-catalog";
import type { CatalogSelection, TypePairEntry } from "./lib/type-pair-catalog";

const categories = [
  "physical",
  "special",
  "both",
  "sub_dps",
  "unclassified",
] as const;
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
  const [type, setType] = useState("Fire");
  const [search, setSearch] = useState("");
  const [pairInput, setPairInput] = useState("");
  const [category, setCategory] =
    useState<TypePairEntry["damageCategory"]>("physical");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [importRows, setImportRows] = useState<
    | (TypePairEntry & {
        selected: boolean;
        sources: string[];
        conflicts: boolean;
      })[]
    | null
  >(null);
  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setMessage(success);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Catalog operation failed.",
      );
    } finally {
      setBusy(false);
    }
  }
  const visible = entries.filter(
    (entry) =>
      entry.usefulType === type &&
      `${catalog.byId.get(entry.pairId)?.label} ${entry.notes}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <section className="panel type-catalog">
      <div className="panel-header">
        <div>
          <p className="section-kicker">Reusable planning data</p>
          <h2>Type Pair Catalog</h2>
        </div>
      </div>
      <p className="helper">
        Choose which pairs are useful for each type. A pair can support multiple
        types, regardless of its native type. Challenge picks update
        automatically when this catalog changes. Manual additions, category
        overrides, and exclusions are preserved.
      </p>
      <div className="tab-row type-tabs">
        {pokemonTypes.map((value) => (
          <button
            type="button"
            className={`tab-button ${value === type ? "active" : ""}`}
            key={value}
            onClick={() => {
              setType(value);
              setPairInput("");
              setNotes("");
            }}
          >
            {value} (
            {entries.filter((entry) => entry.usefulType === value).length})
          </button>
        ))}
      </div>
      <form
        className="catalog-entry-form"
        onSubmit={(event) => {
          event.preventDefault();
          const pair = [...catalog.byId.values()].find(
            (p) => p.label === pairInput || p.pairId === pairInput,
          );
          if (!pair) {
            setMessage("Choose a pair from the search results.");
            return;
          }
          void run(async () => {
            await onSave([
              {
                usefulType: type,
                pairId: pair.pairId,
                damageCategory: category,
                notes,
              },
            ]);
            setPairInput("");
            setNotes("");
          }, "Catalog entry saved.");
        }}
      >
        <label className="field">
          <span>Pair useful for {type}</span>
          <input
            required
            list="catalog-pair-options"
            value={pairInput}
            onChange={(event) => setPairInput(event.target.value)}
            placeholder="Search pair name"
          />
        </label>
        <datalist id="catalog-pair-options">
          {[...catalog.byId.values()].map((pair) => (
            <option key={pair.pairId} value={pair.label} />
          ))}
        </datalist>
        <label className="field">
          <span>Category</span>
          <select
            aria-label="Category"
            value={category}
            onChange={(event) =>
              setCategory(event.target.value as typeof category)
            }
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {damageLabels[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Notes</span>
          <input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Why this pair is useful"
          />
        </label>
        <button className="primary-button" type="submit" disabled={busy}>
          Save entry
        </button>
      </form>
      {message && <p role="status">{message}</p>}
      <label className="field">
        <span>Filter {type} entries</span>
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Pair name or notes"
        />
      </label>
      <div className="catalog-table-wrap">
        <table className="catalog-table">
          <thead>
            <tr>
              <th>Pair</th>
              <th>Native type</th>
              <th>Category</th>
              <th>Notes</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((entry) => (
              <tr key={entry.pairId}>
                <td>{catalog.byId.get(entry.pairId)?.label ?? entry.pairId}</td>
                <td>{catalog.byId.get(entry.pairId)?.type}</td>
                <td>{damageLabels[entry.damageCategory]}</td>
                <td>{entry.notes}</td>
                <td>
                  <div className="button-row">
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setPairInput(
                          catalog.byId.get(entry.pairId)?.label ?? entry.pairId,
                        );
                        setCategory(entry.damageCategory);
                        setNotes(entry.notes);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => onDelete(entry),
                          "Entry removed. Linked challenges updated; manual overrides retained.",
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && (
        <p className="empty-state">No matching entries for {type} yet.</p>
      )}
      <hr />
      <h3>Import existing challenge picks</h3>
      <p className="helper">
        Review candidates grouped by leader weakness. Existing catalog entries
        are skipped. Resolve conflicting and unclassified categories before
        selecting those rows.
      </p>
      <button
        className="ghost-button"
        type="button"
        disabled={busy}
        onClick={() =>
          setImportRows(
            legacyCandidates(challenges)
              .filter(
                (row) =>
                  !entries.some(
                    (entry) =>
                      entry.pairId === row.pairId &&
                      entry.usefulType === row.usefulType,
                  ),
              )
              .map((row) => ({
                ...row,
                selected:
                  !row.conflicts && row.damageCategory !== "unclassified",
              })),
          )
        }
      >
        Preview import
      </button>
      {importRows && (
        <div className="catalog-import">
          {!importRows.length && <p>No new candidates to import.</p>}
          {importRows.map((row, index) => (
            <div
              className="catalog-import-row"
              key={`${row.usefulType}-${row.pairId}`}
            >
              <label>
                <input
                  type="checkbox"
                  checked={row.selected}
                  disabled={busy || row.damageCategory === "unclassified"}
                  onChange={(event) =>
                    setImportRows((rows) =>
                      rows!.map((r, i) =>
                        i === index
                          ? { ...r, selected: event.target.checked }
                          : r,
                      ),
                    )
                  }
                />{" "}
                {row.usefulType}: {catalog.byId.get(row.pairId)?.label}
              </label>
              <span className="helper">
                {row.sources.join("; ")}
                {row.conflicts ? " — Conflicting categories: review" : ""}
              </span>
              <select
                aria-label={`Import category for ${row.usefulType} ${catalog.byId.get(row.pairId)?.label}`}
                disabled={busy}
                value={row.damageCategory}
                onChange={(event) =>
                  setImportRows((rows) =>
                    rows!.map((r, i) =>
                      i === index
                        ? {
                            ...r,
                            damageCategory: event.target
                              .value as typeof category,
                            selected: false,
                          }
                        : r,
                    ),
                  )
                }
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {damageLabels[c]}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <button
            className="primary-button"
            type="button"
            disabled={busy || !importRows.some((row) => row.selected)}
            onClick={() =>
              void run(async () => {
                await onSave(importRows.filter((row) => row.selected));
                setImportRows(null);
              }, "Reviewed entries imported.")
            }
          >
            Import selected entries
          </button>
        </div>
      )}
    </section>
  );
}

export function CatalogFilters({
  selection,
  onChange,
}: {
  selection: CatalogSelection;
  onChange: (selection: CatalogSelection) => void;
}) {
  return (
    <div className="catalog-filters">
      <fieldset>
        <legend>Useful types</legend>
        <div className="badge-row">
          {pokemonTypes.map((type) => (
            <label key={type}>
              <input
                type="checkbox"
                checked={selection.types.includes(type)}
                onChange={(event) =>
                  onChange({
                    ...selection,
                    types: event.target.checked
                      ? [...selection.types, type]
                      : selection.types.filter((t) => t !== type),
                  })
                }
              />
              {type}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field">
        <span>Attackers</span>
        <select
          aria-label="Attackers"
          value={selection.damage}
          onChange={(event) =>
            onChange({
              ...selection,
              damage: event.target.value as CatalogSelection["damage"],
            })
          }
        >
          <option value="both">Physical and Special</option>
          <option value="physical">Physical</option>
          <option value="special">Special</option>
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={selection.includeSubDps}
          onChange={(event) =>
            onChange({ ...selection, includeSubDps: event.target.checked })
          }
        />{" "}
        Include Sub DPS
      </label>
    </div>
  );
}

export function LeaderCatalogPicker({
  leader,
  entries,
  catalog,
  onApply,
}: {
  leader: GymChallengeLeader;
  entries: TypePairEntry[];
  catalog: PairCatalog;
  onApply: (leader: GymChallengeLeader) => void;
}) {
  const [selection, setSelection] = useState(
    leader.catalogSelection ?? defaultSelection(leader.weaknessType),
  );
  const [open, setOpen] = useState(false);
  const candidates = useMemo(
    () =>
      selectCatalogPairs(entries, catalog.byId, {
        ...selection,
        excludedPairIds: [],
      }),
    [entries, catalog, selection],
  );
  const preview = refreshCatalogSelection(
    leader,
    selectCatalogPairs(entries, catalog.byId, selection),
    selection,
  );
  const additions = preview.importantPairs.filter(
    (pair) => !leader.importantPairs.some((p) => p.pairId === pair.pairId),
  );
  const removals = leader.importantPairs.filter(
    (pair) => !preview.importantPairs.some((p) => p.pairId === pair.pairId),
  );
  const changes = preview.importantPairs.filter((pair) =>
    leader.importantPairs.some(
      (p) =>
        p.pairId === pair.pairId && p.damageCategory !== pair.damageCategory,
    ),
  );
  return (
    <div className="catalog-picker">
      <button
        className="ghost-button"
        type="button"
        onClick={() => {
          if (!open)
            setSelection(
              leader.catalogSelection ?? defaultSelection(leader.weaknessType),
            );
          setOpen(!open);
        }}
      >
        {open ? "Close catalog preview" : "Select from catalog"}
      </button>
      {open && (
        <>
          <CatalogFilters selection={selection} onChange={setSelection} />
          <p className="helper">
            Mixed attackers match either damage filter. Unclassified entries are
            omitted. Manual additions, removals and category edits are
            preserved.
          </p>
          {candidates.map((pair) => (
            <label className="catalog-candidate" key={pair.pairId}>
              <input
                type="checkbox"
                checked={!selection.excludedPairIds.includes(pair.pairId)}
                onChange={(event) =>
                  setSelection({
                    ...selection,
                    excludedPairIds: event.target.checked
                      ? selection.excludedPairIds.filter(
                          (id) => id !== pair.pairId,
                        )
                      : [...selection.excludedPairIds, pair.pairId],
                  })
                }
              />
              {importantPairLabel(pair)}
            </label>
          ))}
          {!candidates.length && (
            <p>No catalog matches. Add entries in Type Pair Catalog.</p>
          )}
          <p role="status">
            {additions.length} additions, {removals.length} removals,{" "}
            {changes.length} category changes; {preview.importantPairs.length}{" "}
            resulting picks.
          </p>
          {additions.length > 0 && (
            <p className="helper">
              Add: {additions.map(importantPairLabel).join(", ")}
            </p>
          )}
          {removals.length > 0 && (
            <p className="helper">
              Remove: {removals.map(importantPairLabel).join(", ")}
            </p>
          )}
          {changes.length > 0 && (
            <p className="helper">
              Reclassify: {changes.map(importantPairLabel).join(", ")}
            </p>
          )}
          <button
            className="primary-button"
            type="button"
            onClick={() => {
              onApply(preview);
              setOpen(false);
            }}
          >
            Apply to draft
          </button>
          <p className="helper">
            Save the challenge to persist these picks and filters.
          </p>
        </>
      )}
    </div>
  );
}

export function ChallengeCatalogDefaults({
  leaders,
  entries,
  catalog,
  onApply,
}: {
  leaders: GymChallengeLeader[];
  entries: TypePairEntry[];
  catalog: PairCatalog;
  onApply: (leaders: GymChallengeLeader[]) => void;
}) {
  const savedSelections = leaders.flatMap((leader) =>
    leader.catalogSelection ? [leader.catalogSelection] : [],
  );
  const [selection, setSelection] = useState(() => ({
    ...defaultSelection(""),
    damage: savedSelections[0]?.damage ?? "both",
    includeSubDps: savedSelections[0]?.includeSubDps ?? true,
    types: [...new Set(savedSelections.flatMap((saved) => saved.types))],
  }));
  const [customTypes, setCustomTypes] = useState(savedSelections.length > 0);
  const [showPreview, setShowPreview] = useState(false);
  const effective = {
    ...selection,
    types: customTypes
      ? selection.types
      : [
          ...new Set(
            leaders.map((leader) => leader.weaknessType).filter(Boolean),
          ),
        ],
  };
  const filtered = leaders.map((leader) => ({
    ...leader,
    catalogSelection: {
      ...(leader.catalogSelection ?? defaultSelection(leader.weaknessType)),
      types: effective.types.includes(leader.weaknessType)
        ? [leader.weaknessType]
        : [],
      damage: effective.damage,
      includeSubDps: effective.includeSubDps,
    },
  }));
  const previews = filtered.map((leader) =>
    refreshCatalogSelection(
      leader,
      selectCatalogPairs(entries, catalog.byId, leader.catalogSelection),
      leader.catalogSelection,
    ),
  );
  return (
    <section className="catalog-picker">
      <h3>Catalog preferences for this challenge</h3>
      <CatalogFilters
        selection={effective}
        onChange={(next) => {
          setCustomTypes(
            next.types.join() !== effective.types.join() || customTypes,
          );
          setSelection(next);
        }}
      />
      <button
        className="ghost-button"
        type="button"
        onClick={() => {
          setCustomTypes(false);
        }}
      >
        Use challenge weaknesses
      </button>{" "}
      <button
        className="ghost-button"
        type="button"
        onClick={() => onApply(filtered)}
      >
        Set leader filters
      </button>{" "}
      <button
        className="ghost-button"
        type="button"
        onClick={() => setShowPreview(!showPreview)}
      >
        Preview all leader picks
      </button>
      <p className="helper">
        Sets each leader to its weakness if that type is selected. Preview all
        picks here, or use individual leader previews to override types and
        exclude pairs.
      </p>
      {showPreview && (
        <div>
          {previews.map((preview, index) => (
            <div key={preview.slotNumber}>
              <strong>
                {preview.leaderName || `Leader ${preview.slotNumber}`} (
                {preview.weaknessType || "no weakness"})
              </strong>
              <p className="helper">
                Add:{" "}
                {preview.importantPairs
                  .filter(
                    (pair) =>
                      !leaders[index].importantPairs.some(
                        (p) => p.pairId === pair.pairId,
                      ),
                  )
                  .map(importantPairLabel)
                  .join(", ") || "None"}
              </p>
              <p className="helper">
                Remove:{" "}
                {leaders[index].importantPairs
                  .filter(
                    (pair) =>
                      !preview.importantPairs.some(
                        (p) => p.pairId === pair.pairId,
                      ),
                  )
                  .map(importantPairLabel)
                  .join(", ") || "None"}
              </p>
              <p className="helper">
                Result:{" "}
                {preview.importantPairs.map(importantPairLabel).join(", ") ||
                  "No picks"}
              </p>
            </div>
          ))}
          <button
            className="primary-button"
            type="button"
            onClick={() => {
              onApply(previews);
              setShowPreview(false);
            }}
          >
            Apply all picks to draft
          </button>
          <p className="helper">
            Save the challenge to persist. Individual leader filters are
            replaced with the preferences above.
          </p>
        </div>
      )}
    </section>
  );
}
