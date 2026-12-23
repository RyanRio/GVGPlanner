import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { PairPortrait } from "./TeamPreview";
import type { CatalogPair, ImportedMember, PairCatalog } from "./types";
import { levelLabel } from "./lib/gauntlet";
import { fetchLastImport, fetchRosterAccess, importMemberRoster, normalizeMemberSlug, saveRosterPairs, type RosterAccess } from "./lib/gvg-data";
import {
  editValue, filterPairs, importDiff, maxGrid, maxLevel, NEW_PAIR_VALUE, NO_FILTER, parseTrackerExport, readValue, rosterRow, rosterValues,
  setDraft, starOptions, trackerExport, type Ownership, type PairInvestment, type RosterDraft, type RosterFilter, type RosterSort, type RosterValues, type TrackerImport,
} from "./lib/roster-edit";

/** Unsaved edits; kept by the app so they survive switching tabs. */
export interface RosterEdits { memberSlug: string; draft: RosterDraft }
export const NO_ROSTER_EDITS: RosterEdits = { memberSlug: "", draft: new Map() };

const PAGE = 48;
const TRACKER_URL = "https://pomasters.github.io/SyncPairsTracker/";
const ROLES: Array<[string, string]> = [["strike", "Strike"], ["tech", "Tech"], ["support", "Support"], ["sprint", "Sprint"], ["field", "Field"], ["multi", "Multi"]];
const starLabel = (star: string) => (star === "EX" ? "EX" : `${star}★`);
const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? fallback);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

interface Props {
  members: ImportedMember[];
  catalog: PairCatalog;
  isAdmin: boolean;
  isGuest: boolean;
  edits: RosterEdits;
  onEdits: (update: (current: RosterEdits) => RosterEdits) => void;
  onRosterChanged: () => Promise<void>;
}

export function RosterEditor({ members, catalog, isAdmin, isGuest, edits, onEdits, onRosterChanged }: Props) {
  const [access, setAccess] = useState<RosterAccess | null>(null);
  const [filter, setFilter] = useState<RosterFilter>(NO_FILTER);
  const [shown, setShown] = useState(PAGE);
  const [panel, setPanel] = useState<"" | "import" | "export" | "member">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadAccess = useCallback(async () => {
    try { setAccess(await fetchRosterAccess()); } catch (e) {
      setAccess({ memberIds: new Map(), mySlug: null });
      setError(message(e, "Couldn't check which roster is yours."));
    }
  }, []);
  useEffect(() => { void loadAccess(); }, [loadAccess]);

  const sorted = useMemo(() => [...members].sort((a, b) => a.displayName.localeCompare(b.displayName)), [members]);
  // Start on the signed-in person's own roster, once it is known whose that is.
  const member = sorted.find((m) => m.id === edits.memberSlug) ?? (access ? sorted.find((m) => m.id === access.mySlug) ?? sorted[0] : undefined) ?? null;
  const memberSlug = member?.id ?? "";
  const memberId = access?.memberIds.get(memberSlug);
  const canEdit = Boolean(!isGuest && memberId && (isAdmin || access?.mySlug === memberSlug));
  const draft = edits.memberSlug === memberSlug ? edits.draft : NO_ROSTER_EDITS.draft;

  const saved = useMemo(() => rosterValues(member?.pairs ?? [], catalog.byId), [member, catalog]);
  const values = useMemo(() => {
    const next = new Map(saved);
    for (const [id, value] of draft) if (value === null) next.delete(id); else next.set(id, value);
    return next;
  }, [saved, draft]);

  const setPair = useCallback((pairId: string, value: string | null) => {
    setNotice("");
    onEdits((current) => ({ memberSlug, draft: setDraft(current.memberSlug === memberSlug ? current.draft : new Map(), saved, pairId, value) }));
  }, [memberSlug, onEdits, saved]);

  useEffect(() => {
    if (!draft.size) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft.size]);

  const types = useMemo(() => [...new Set([...catalog.byId.values()].map((p) => p.type))].filter(Boolean).sort(), [catalog]);
  const scouts = useMemo(() => [...new Set([...catalog.byId.values()].map((p) => p.acquisition))].filter(Boolean).sort(), [catalog]);
  const matches = useMemo(() => filterPairs(catalog.byId.values(), filter, values, draft), [catalog, filter, values, draft]);
  const ownedMatches = matches.filter((p) => values.has(p.pairId));
  const counts: Record<Ownership, number> = { all: catalog.byId.size, owned: values.size, missing: catalog.byId.size - values.size, changed: draft.size };

  function change(patch: Partial<RosterFilter>) { setFilter((f) => ({ ...f, ...patch })); setShown(PAGE); }

  function changeMany(patch: Partial<PairInvestment>) {
    setNotice("");
    onEdits(() => ({
      memberSlug,
      draft: ownedMatches.reduce<RosterDraft>((next, pair) => {
        if (patch.star && !starOptions(pair).includes(patch.star)) return next;
        const allowed = patch.role && !pair.exRoleLabel ? { ...patch, role: undefined } : patch;
        const clean = Object.fromEntries(Object.entries(allowed).filter(([, v]) => v !== undefined));
        return setDraft(next, saved, pair.pairId, editValue(pair, values.get(pair.pairId)!, clean));
      }, draft),
    }));
  }

  async function run(action: () => Promise<string>, fallback: string) {
    setBusy(true); setError(""); setNotice("");
    try { setNotice(await action()); return true; } catch (e) { setError(message(e, fallback)); return false; } finally { setBusy(false); }
  }

  const save = () => run(async () => {
    const rows = [...draft].flatMap(([id, value]) => { const pair = catalog.byId.get(id); return pair ? [rosterRow(pair, value)] : []; });
    await saveRosterPairs(memberId!, rows);
    onEdits(() => ({ memberSlug, draft: new Map() }));
    if (filter.ownership === "changed") change({ ownership: "all" });
    await onRosterChanged();
    return `Saved ${plural(rows.length, "change")} to ${member!.displayName}'s roster.`;
  }, "Couldn't save the roster.");

  return (
    <section className="panel roster-editor">
      <div className="panel-header">
        <div>
          <p className="section-kicker">Roster</p>
          <h2>{member ? `${member.displayName}'s pairs` : "Pairs"}</h2>
          {member && <p className="helper">{canEdit ? "Set what you own and how far it's built, then save. The planner, Gauntlet and Discord bot all use it." : "Read-only: only this member or an admin can change it."}</p>}
        </div>
        <div className="roster-actions">
          <label className="field"><span>Member</span>
            <select value={memberSlug} disabled={draft.size > 0 || busy} title={draft.size ? "Save or discard your changes first" : undefined}
              onChange={(e) => { onEdits(() => ({ memberSlug: e.target.value, draft: new Map() })); setPanel(""); setNotice(""); setError(""); }}>
              {!member && <option value="">No rosters yet</option>}
              {sorted.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.id === access?.mySlug ? " (you)" : ""}</option>)}
            </select>
          </label>
          {canEdit && <button type="button" className="ghost-button" aria-expanded={panel === "import"} onClick={() => setPanel(panel === "import" ? "" : "import")}>Import</button>}
          {!isGuest && member && <button type="button" className="ghost-button" aria-expanded={panel === "export"} onClick={() => setPanel(panel === "export" ? "" : "export")}>Export</button>}
          {isAdmin && <button type="button" className="ghost-button" aria-expanded={panel === "member"} onClick={() => setPanel(panel === "member" ? "" : "member")}>Add member</button>}
        </div>
      </div>

      {panel === "import" && canEdit && member && (draft.size
        ? <p className="warning">Save or discard your changes before importing.</p>
        : <ImportPanel key={memberSlug} member={member} saved={saved} catalog={catalog} busy={busy} onClose={() => setPanel("")}
          onImport={async (data, next) => {
            const ok = await run(async () => {
              await importMemberRoster(member, [...next].map(([id, value]) => rosterRow(catalog.byId.get(id)!, value)), data.payload, data.unknown);
              await onRosterChanged();
              return `Imported ${plural(data.values.size, "pair")} into ${member.displayName}'s roster.`;
            }, "Couldn't import the roster.");
            if (ok) setPanel("");
          }} />)}
      {panel === "export" && member && memberId && <ExportPanel key={memberSlug} member={member} memberId={memberId} saved={saved} unsaved={draft.size} />}
      {panel === "member" && isAdmin && access && <AddMember access={access} busy={busy} onAdd={async (name, slug) => {
        const ok = await run(async () => {
          await importMemberRoster({ id: slug, displayName: name }, [], {}, []);
          await Promise.all([onRosterChanged(), loadAccess()]);
          if (!draft.size) onEdits(() => ({ memberSlug: slug, draft: new Map() }));
          return `Added ${name}. Import their roster or add pairs below.`;
        }, "Couldn't add the member.");
        if (ok) setPanel("");
      }} />}

      {member && <>
        <div className="roster-filters">
          <label className="field roster-search"><span>Search</span>
            <input type="search" value={filter.query} placeholder="Trainer, Pokémon, outfit, type, role…" onChange={(e) => change({ query: e.target.value })} />
          </label>
          <label className="field"><span>Type</span><select value={filter.type} onChange={(e) => change({ type: e.target.value })}><option value="">Any</option>{types.map((t) => <option key={t}>{t}</option>)}</select></label>
          <label className="field"><span>Role or EX role</span><select value={filter.role} onChange={(e) => change({ role: e.target.value })}><option value="">Any</option>{ROLES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field"><span>Scout</span><select value={filter.scout} onChange={(e) => change({ scout: e.target.value })}><option value="">Any</option>{scouts.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label className="field"><span>Sort by</span><select value={filter.sort} onChange={(e) => change({ sort: e.target.value as RosterSort })}>
            <option value="name">Name</option><option value="newest">Newest</option><option value="highest">Highest level</option><option value="lowest">Lowest level</option>
          </select></label>
        </div>
        <div className="chip-row">
          {([["all", "All"], ["owned", "Owned"], ["missing", "Not owned"], ...(draft.size || filter.ownership === "changed" ? [["changed", "Unsaved"]] : [])] as Array<[Ownership, string]>).map(([key, label]) => (
            <button key={key} type="button" className={`chip ${filter.ownership === key ? "on" : ""}`} aria-pressed={filter.ownership === key} onClick={() => change({ ownership: key })}>{label} · {counts[key]}</button>
          ))}
          <span className="helper" aria-live="polite">{matches.length} {matches.length === 1 ? "match" : "matches"}</span>
        </div>
        {canEdit && ownedMatches.length > 0 && (
          <details className="roster-bulk">
            <summary>Change many at once</summary>
            <div className="chip-row">
              <span className="helper">For the {plural(ownedMatches.length, "owned pair")} matching your search:</span>
              <button type="button" className="ghost-button" onClick={() => changeMany({ star: "EX" })}>Set to EX</button>
              <button type="button" className="ghost-button" onClick={() => changeMany({ star: "EX", role: true })}>Set to EX with EX role</button>
            </div>
            <p className="helper">Nothing is saved until you press Save. Pairs without an EX form or EX role skip that part.</p>
          </details>
        )}
        {matches.length ? (
          <ul className="roster-grid">
            {matches.slice(0, shown).map((pair) => (
              <PairCard key={pair.pairId} pair={pair} value={values.get(pair.pairId)} changed={draft.has(pair.pairId)} canEdit={canEdit && !busy} onChange={setPair} />
            ))}
          </ul>
        ) : <div className="empty-state">No pairs match. {(filter.query || filter.type || filter.role || filter.scout || filter.ownership !== "all") && <button type="button" className="ghost-button" onClick={() => change(NO_FILTER)}>Clear search and filters</button>}</div>}
        {matches.length > shown && (
          <div className="roster-more">
            <button type="button" className="ghost-button" onClick={() => setShown(shown + PAGE)}>Show more</button>
            <button type="button" className="ghost-button" onClick={() => setShown(matches.length)}>Show all {matches.length}</button>
          </div>
        )}
      </>}
      {(draft.size > 0 || error || notice) && (
        <div className={`roster-savebar ${draft.size ? "sticky" : ""}`}>
          {error ? <p className="warning" role="alert">{error}</p> : <p role="status">{draft.size ? plural(draft.size, "unsaved change") : notice}</p>}
          {draft.size > 0 && <div>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => { onEdits(() => ({ memberSlug, draft: new Map() })); setError(""); if (filter.ownership === "changed") change({ ownership: "all" }); }}>Discard</button>
            <button type="button" className="primary-button" disabled={busy || !canEdit} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
          </div>}
        </div>
      )}
    </section>
  );
}

const PairCard = memo(function PairCard({ pair, value, changed, canEdit, onChange }: {
  pair: CatalogPair; value: string | undefined; changed: boolean; canEdit: boolean; onChange: (pairId: string, value: string | null) => void;
}) {
  const inv = value === undefined ? null : readValue(pair, value);
  const edit = (patch: Partial<PairInvestment>) => onChange(pair.pairId, editValue(pair, value!, patch));
  const stars = starOptions(pair);
  return (
    <li className={`roster-pair ${inv ? "owned" : ""} ${changed ? "changed" : ""}`}>
      <div className="roster-pair-head">
        <PairPortrait pair={pair} />
        <div>
          <strong>{pair.label}</strong>
          <p className="helper">{[pair.type, pair.exRoleLabel ? `${pair.roleLabel} / EX ${pair.exRoleLabel}` : pair.roleLabel].join(" · ")}</p>
        </div>
        {canEdit && <button type="button" className="ghost-button" aria-label={`${inv ? "Remove" : "Add"} ${pair.label}`} onClick={() => onChange(pair.pairId, inv ? null : NEW_PAIR_VALUE)}>{inv ? "Remove" : "Add"}</button>}
      </div>
      {inv && (canEdit ? (
        <div className="roster-pair-controls">
          <label><span>Level</span><select aria-label={`Move level of ${pair.label}`} value={inv.level} onChange={(e) => edit({ level: Number(e.target.value) })}>
            {Array.from({ length: Math.max(maxLevel(pair), inv.level) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{levelLabel(n)}</option>)}
          </select></label>
          <label><span>Stars</span><select aria-label={`Stars of ${pair.label}`} value={inv.star} onChange={(e) => edit({ star: e.target.value })}>
            {(stars.includes(inv.star) ? stars : [...stars, inv.star]).map((s) => <option key={s} value={s}>{starLabel(s)}</option>)}
          </select></label>
          <label><span>Energy</span><select aria-label={`Grid energy of ${pair.label}`} value={inv.grid} onChange={(e) => edit({ grid: Number(e.target.value) })}>
            {Array.from({ length: Math.max(maxGrid(inv.level), inv.grid) + 1 }, (_, n) => <option key={n} value={n}>{60 + n * 2}</option>)}
          </select></label>
          {pair.exRoleLabel && <label className="roster-role" title={inv.star === "EX" ? undefined : "Needs EX"}>
            <input type="checkbox" checked={inv.role} disabled={inv.star !== "EX" && !inv.role} aria-label={`EX role of ${pair.label}`} onChange={(e) => edit({ role: e.target.checked })} /> EX role
          </label>}
        </div>
      ) : (
        <p className="roster-pair-tags">{[levelLabel(inv.level), starLabel(inv.star), ...(inv.role ? ["EX role"] : []), ...(inv.grid ? [`${60 + inv.grid * 2} energy`] : [])].map((t) => <span className="tag" key={t}>{t}</span>)}</p>
      ))}
    </li>
  );
});

function PairNames({ title, ids, catalog }: { title: string; ids: string[]; catalog: PairCatalog }) {
  if (!ids.length) return null;
  return <details><summary>{title}</summary><p className="helper">{ids.map((id) => catalog.byId.get(id)?.label ?? id).sort((a, b) => a.localeCompare(b)).join(", ")}</p></details>;
}

function ImportPanel({ member, saved, catalog, busy, onClose, onImport }: {
  member: ImportedMember; saved: RosterValues; catalog: PairCatalog; busy: boolean; onClose: () => void;
  onImport: (data: TrackerImport, values: RosterValues) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [keep, setKeep] = useState(true);
  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    try { return { data: parseTrackerExport(text, catalog.byId) }; } catch (e) { return { error: message(e, "Couldn't read that.") }; }
  }, [text, catalog]);
  const data = parsed?.data;
  const diff = useMemo(() => (data ? importDiff(saved, data.values) : null), [data, saved]);

  return (
    <div className="panel-subsection roster-transfer">
      <h3>Import from SyncPairsTracker</h3>
      <p className="helper">In <a href={TRACKER_URL} target="_blank" rel="noreferrer">SyncPairsTracker</a>, open Backup and press Export code. Paste the code here, or choose a saved file. You'll see what changes before anything is saved.</p>
      <textarea rows={3} aria-label="SyncPairsTracker code" spellCheck={false} value={text} placeholder={'{"001|0025":"0|1|0|000|0|0"…'} onChange={(e) => setText(e.target.value)} />
      <input type="file" aria-label="SyncPairsTracker file" accept="application/json,.json,.txt" onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then(setText); }} />
      {parsed?.error && <p className="warning" role="alert">{parsed.error}</p>}
      {data && diff && <>
        <p><strong>{diff.added.length} new, {diff.changed.length} changed, {diff.same.length} the same.</strong></p>
        <PairNames title={`New (${diff.added.length})`} ids={diff.added} catalog={catalog} />
        <PairNames title={`Changed (${diff.changed.length})`} ids={diff.changed} catalog={catalog} />
        {diff.missing.length > 0 && <>
          <PairNames title={`In ${member.displayName}'s roster but not in this code (${diff.missing.length})`} ids={diff.missing} catalog={catalog} />
          <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep {diff.missing.length === 1 ? "that pair" : `those ${diff.missing.length} pairs`} (a code exported with a search or filter on leaves pairs out, and SyncPairsTracker may not list the newest pairs yet)</label>
          {!keep && <p className="warning">{plural(diff.missing.length, "pair")} will be removed from the roster.</p>}
        </>}
        <PairNames title={`Not in this site's pair list yet, so not shown (${data.unknown.length})`} ids={data.unknown} catalog={catalog} />
        {data.unreadable.length > 0 && <PairNames title={`Couldn't be read, so skipped (${data.unreadable.length})`} ids={data.unreadable} catalog={catalog} />}
      </>}
      <div className="roster-actions">
        <button type="button" className="primary-button" disabled={!data || busy} onClick={() => {
          const next = new Map(data!.values);
          for (const id of diff!.missing) if (keep || data!.unreadable.includes(id)) next.set(id, saved.get(id)!);
          void onImport(data!, next);
        }}>{busy ? "Importing…" : "Import"}</button>
        <button type="button" className="ghost-button" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function ExportPanel({ member, memberId, saved, unsaved }: { member: ImportedMember; memberId: string; saved: RosterValues; unsaved: number }) {
  const [last, setLast] = useState<Record<string, unknown> | null>(null);
  const [status, setStatus] = useState("");
  // Pairs an import couldn't place are only in the import itself.
  const lost = useMemo(() => member.unmatchedKeys.filter((id) => !saved.has(id)), [member, saved]);
  useEffect(() => {
    if (!lost.length) { setLast({}); return; }
    let stale = false;
    fetchLastImport(memberId).then((payload) => { if (!stale) setLast(payload); }, () => {
      if (!stale) { setLast({}); setStatus(`Couldn't load ${plural(lost.length, "pair")} this site doesn't list, so the code leaves ${lost.length === 1 ? "it" : "them"} out.`); }
    });
    return () => { stale = true; };
  }, [lost, memberId]);
  const code = last ? trackerExport(saved, lost, last) : "";

  function download() {
    const url = URL.createObjectURL(new Blob([code], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = `${member.displayName}.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="panel-subsection roster-transfer">
      <h3>Export to SyncPairsTracker</h3>
      <p className="helper">In <a href={TRACKER_URL} target="_blank" rel="noreferrer">SyncPairsTracker</a>, open Backup, paste this code and press Import code. That replaces everything selected there, so export a backup from it first. It skips pairs it doesn't list yet.</p>
      {unsaved > 0 && <p className="warning">Your {plural(unsaved, "unsaved change")} {unsaved === 1 ? "isn't" : "aren't"} in this code. Save first to include {unsaved === 1 ? "it" : "them"}.</p>}
      <textarea rows={3} readOnly aria-label="Roster code" value={code} onFocus={(e) => e.target.select()} />
      <div className="roster-actions">
        <button type="button" className="primary-button" disabled={!code} onClick={() => navigator.clipboard.writeText(code).then(() => setStatus("Copied."), () => setStatus("Couldn't copy. Select the code and copy it yourself."))}>Copy code</button>
        <button type="button" className="ghost-button" disabled={!code} onClick={download}>Download file</button>
        <span className="helper" role="status">{status}</span>
      </div>
    </div>
  );
}

function AddMember({ access, busy, onAdd }: { access: RosterAccess; busy: boolean; onAdd: (name: string, slug: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const slug = normalizeMemberSlug(name.trim());
  // Adding goes through the roster import, which would empty an existing member's roster.
  const taken = access.memberIds.has(slug);
  return (
    <form className="panel-subsection roster-transfer" onSubmit={(e) => { e.preventDefault(); if (slug && !taken) void onAdd(name.trim(), slug); }}>
      <h3>Add a roster member</h3>
      <label className="field"><span>Name</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
      {taken && <p className="warning">There is already a member with this name.</p>}
      {name.trim() && !slug && <p className="warning">Use at least one letter (A to Z) or number.</p>}
      <div className="roster-actions"><button type="submit" className="primary-button" disabled={busy || !slug || taken}>Add member</button></div>
    </form>
  );
}
