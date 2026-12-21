import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { PairPortrait } from "./TeamPreview";
import type { ImportedMember, PairCatalog } from "./types";
import {
  adjustGridLink, investmentGap, isUnrated, levelLabel, NEW_ROSTER_VALUE, parseInvestment, rosterInvestment, withInvestment,
  type GauntletData, type Investment,
} from "./lib/gauntlet";
import { clearMark, deleteClear, saveClear, updateRosterPair, type ClearDraft, type ClearSlot, type GauntletClear, type GauntletMark } from "./lib/gauntlet-data";

type Entry = { kind: "clear"; clear: GauntletClear } | { kind: "mark"; mark: GauntletMark };
const MAX_TEAM = 3;
const blankSlot = (): ClearSlot => ({ pairId: "", grid: "", lucky: "", note: "" });
const labelOf = (catalog: PairCatalog, id: string) => catalog.byId.get(id)?.label ?? id;

function investmentTags(inv: Investment | null) {
  if (!inv) return ["not in roster"];
  return [levelLabel(inv.level), ...(inv.ex ? ["EX"] : []), ...(inv.role ? ["EX role"] : []), ...(inv.energy ? [`+${inv.energy}E`] : [])];
}

interface Props {
  data: GauntletData;
  catalog: PairCatalog;
  lgKey: string;
  /** Everyone's clears for this gauntlet. */
  clears: GauntletClear[];
  members: ImportedMember[];
  /** Quick "Cleared" marks (one pair, one boss); shown here until they're filled in as a clear. */
  marks: GauntletMark[];
  memberIds: Map<string, string>;
  member: ImportedMember;
  /** Row id of the member for writes; absent = read-only. */
  memberId: string | undefined;
  canEdit: boolean;
  /** Pairs already spoken for by another clear or a mark, keyed to where they were used. */
  usedElsewhere: Map<string, string>;
  displayNames: Map<string, string>;
  onChanged: () => Promise<void>;
  onRosterChanged: () => Promise<void>;
  onError: (message: string) => void;
}

export function GauntletClears(props: Props) {
  const { data, catalog, lgKey, clears, members, marks, memberIds, member, memberId, canEdit, displayNames, onChanged, onError } = props;
  const [scope, setScope] = useState<string>(member.id);
  const [editing, setEditing] = useState<{ id?: string; draft: ClearDraft; replaceMarks?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const bossOrder = new Map(data.bosses.map((b, i) => [b.name, i]));
  const visible = clears
    .filter((c) => scope === "gym" || c.memberSlug === scope)
    .sort((a, b) => (bossOrder.get(a.boss) ?? 99) - (bossOrder.get(b.boss) ?? 99) || a.memberSlug.localeCompare(b.memberSlug));
  const clearedPairs = new Set(clears.flatMap((c) => c.team.map((t) => `${c.memberSlug}|${t.pairId}`)));
  const quick = marks
    .filter((m) => m.mark === "used" && m.boss && (scope === "gym" || m.memberSlug === scope) && !clearedPairs.has(`${m.memberSlug}|${m.pairId}`))
    .sort((a, b) => (bossOrder.get(a.boss!) ?? 99) - (bossOrder.get(b.boss!) ?? 99) || a.memberSlug.localeCompare(b.memberSlug));
  const rosterOf = (slug: string) => (slug === member.id ? member : members.find((m) => m.id === slug) ?? null);
  // One bubble per person with something recorded (plus the member being planned), with how many clears they have.
  const counts = new Map<string, number>();
  for (const c of clears) counts.set(c.memberSlug, (counts.get(c.memberSlug) ?? 0) + 1);
  for (const m of marks) if (m.mark === "used" && m.boss && !clearedPairs.has(`${m.memberSlug}|${m.pairId}`)) counts.set(m.memberSlug, (counts.get(m.memberSlug) ?? 0) + 1);
  const people = [...new Set([member.id, ...counts.keys()])]
    .map((slug) => ({ slug, name: displayNames.get(slug) ?? slug, count: counts.get(slug) ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));

  async function run(action: () => Promise<void>) {
    setBusy(true); onError("");
    try { await action(); await onChanged(); } catch (e) { onError(e instanceof Error ? e.message : "Couldn't save."); } finally { setBusy(false); }
  }

  const startNew = () => setEditing({ draft: { boss: data.bosses.find((b) => b.inCurrentLG)?.name ?? data.bosses[0]?.name ?? "", team: [blankSlot()], note: "", video: "" } });

  const columnSet = new Set([...data.bosses.flatMap((b, i) => (b.inCurrentLG ? [i] : [])).map((i) => data.bosses[i]!.name), ...visible.map((c) => c.boss), ...quick.map((m) => m.boss!)]);
  const columns = data.bosses.map((b) => b.name).filter((name) => columnSet.has(name));
  // One row per round: row N holds a person's Nth clear of each boss, so every boss appears once before any repeats.
  // With the whole gym shown, each person gets their own set of rows.
  const owners = [...new Set([...visible.map((c) => c.memberSlug), ...quick.map((m) => m.memberSlug)])]
    .sort((a, b) => (displayNames.get(a) ?? a).localeCompare(displayNames.get(b) ?? b));
  const rows = owners.flatMap((owner) => {
    const mine = new Map<string, Entry[]>();
    for (const c of visible) if (c.memberSlug === owner) mine.set(c.boss, [...(mine.get(c.boss) ?? []), { kind: "clear", clear: c }]);
    for (const m of quick) if (m.memberSlug === owner) mine.set(m.boss!, [...(mine.get(m.boss!) ?? []), { kind: "mark", mark: m }]);
    const count = Math.max(0, ...[...mine.values()].map((list) => list.length));
    return Array.from({ length: count }, (_, r) => ({ key: `${owner}-${r}`, label: `${scope === "gym" ? `${displayNames.get(owner) ?? owner} · ` : ""}Round ${r + 1}`, cells: columns.map((b) => mine.get(b)?.[r]) }));
  });
  const bossTotals = new Map<string, number>();
  for (const row of rows) row.cells.forEach((cell, i) => { if (cell) bossTotals.set(columns[i]!, (bossTotals.get(columns[i]!) ?? 0) + 1); });

  const renderMark = (m: GauntletMark) => {
    const pair = catalog.byId.get(m.pairId);
    const mine = m.memberSlug === member.id;
    const entry = rosterOf(m.memberSlug)?.pairs.find((p) => p.pairId === m.pairId);
    const ownerId = memberIds.get(m.memberSlug);
    return (
      <article className="gauntlet-clear-card quick" key={`mark-${m.memberSlug}-${m.pairId}`}>
        <header>
          <span className="board-boss">{m.boss}</span>
          <span className="muted">{scope === "gym" ? `${displayNames.get(m.memberSlug) ?? m.memberSlug} · ` : ""}marked cleared</span>
        </header>
        <ul className="gauntlet-clear-team">
          <li>
            {pair ? <PairPortrait pair={pair} /> : <span className="pair-portrait-fallback">?</span>}
            <div>
              <strong>{labelOf(catalog, m.pairId)}</strong>
              <div className="gauntlet-tags detail-2">{rosterOf(m.memberSlug) && investmentTags(entry ? rosterInvestment(entry) : null).map((t) => <span className="tag" key={t}>{t}</span>)}</div>
            </div>
          </li>
        </ul>
        <p className="helper detail">Quick mark, no team details yet.</p>
        {canEdit && mine && ownerId && (
          <div className="gauntlet-actions">
            <button type="button" className="ghost-button" disabled={busy} onClick={() => setEditing({ draft: { boss: m.boss!, team: [{ ...blankSlot(), pairId: m.pairId }], note: "", video: "" }, replaceMarks: [m.pairId] })}>Add details</button>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => void run(() => clearMark(ownerId, lgKey, m.pairId))}>Undo</button>
          </div>
        )}
      </article>
    );
  };

  const renderClear = (clear: GauntletClear) => {
    const roster = rosterOf(clear.memberSlug);
    const mine = clear.memberSlug === member.id;
    return (
      <article className="gauntlet-clear-card" key={clear.id}>
        <header>
          <span className="board-boss">{clear.boss}</span>
          {scope === "gym" && <span className="muted">{displayNames.get(clear.memberSlug) ?? clear.memberSlug}</span>}
        </header>
        <ul className="gauntlet-clear-team">
          {clear.team.map((slot, i) => {
            const pair = catalog.byId.get(slot.pairId);
            const entry = roster?.pairs.find((p) => p.pairId === slot.pairId);
            return (
              <li key={`${slot.pairId}-${i}`}>
                {pair ? <PairPortrait pair={pair} /> : <span className="pair-portrait-fallback">?</span>}
                <div>
                  <strong>{labelOf(catalog, slot.pairId)}</strong>
                  <div className="gauntlet-tags">
                    {roster && <span className="gauntlet-tags detail-2">{investmentTags(entry ? rosterInvestment(entry) : null).map((t) => <span className="tag" key={t}>{t}</span>)}</span>}
                    {slot.lucky && <span className="tag muted detail" title="Lucky skill">{slot.lucky}</span>}
                    {slot.grid && <a className="tag detail" href={slot.grid} target="_blank" rel="noreferrer">Sync grid</a>}
                  </div>
                  {slot.note && <p className="helper detail">{slot.note}</p>}
                </div>
              </li>
            );
          })}
        </ul>
        {clear.note && <p className="gauntlet-summary detail">{clear.note}</p>}
        {clear.video && <p className="helper detail"><a href={clear.video} target="_blank" rel="noreferrer">Video</a></p>}
        {canEdit && mine && (
          <div className="gauntlet-actions">
            <button type="button" className="ghost-button" disabled={busy} onClick={() => setEditing({ id: clear.id, draft: { boss: clear.boss, team: clear.team.map((s) => ({ ...s })), note: clear.note, video: clear.video } })}>Edit</button>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => void run(() => deleteClear(clear.id))}>Delete</button>
          </div>
        )}
      </article>
    );
  };


  return (
    <div className="gauntlet-clears">
      <div className="gauntlet-toolbar">
        <p className="helper">Record the team you used on a boss: up to {MAX_TEAM} pairs. Every pair in a clear counts as used for {lgKey}, so the planner won't suggest it again. Everyone in the gym can see these.</p>
        <div className="chip-row">
          <button type="button" className={`chip ${scope === "gym" ? "on" : ""}`} aria-pressed={scope === "gym"} onClick={() => setScope("gym")}>Whole gym · {[...counts.values()].reduce((n, c) => n + c, 0)}</button>
          {people.map((p) => <button key={p.slug} type="button" className={`chip ${scope === p.slug ? "on" : ""}`} aria-pressed={scope === p.slug} onClick={() => setScope(p.slug)}>{p.name}{p.slug === member.id ? " (selected)" : ""} · {p.count}</button>)}
          {canEdit && !editing && <button type="button" className="primary-button" onClick={startNew}>Add a clear</button>}
        </div>
      </div>

      {editing && memberId && (
        <ClearEditor
          {...props}
          memberId={memberId}
          usedElsewhere={new Map([...props.usedElsewhere].filter(([id]) => !editing.replaceMarks?.includes(id)))}
          initial={editing.draft}
          editingId={editing.id}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(draft) => run(async () => { await saveClear(memberId, lgKey, draft, editing.id); for (const pairId of editing.replaceMarks ?? []) await clearMark(memberId, lgKey, pairId); setEditing(null); })}
        />
      )}

      {rows.length === 0 ? (
        <div className="empty-state">{scope === "gym" ? `Nobody has recorded a ${lgKey} clear yet.` : `${displayNames.get(scope) ?? scope} hasn't recorded any ${lgKey} clears yet.`}</div>
      ) : (
        <div className="gauntlet-board" style={{ "--cols": columns.length } as React.CSSProperties}>
          <div className="gauntlet-board-grid">
            {columns.map((b) => <h3 className="gauntlet-board-head" key={`h-${b}`}>{b}<span className="muted"> · {bossTotals.get(b) ?? 0}</span></h3>)}
            {rows.map((row) => (
              <Fragment key={row.key}>
                <p className="gauntlet-board-round">{row.label}</p>
                {row.cells.map((entry, ci) => entry
                  ? (entry.kind === "clear" ? renderClear(entry.clear) : renderMark(entry.mark))
                  : <div className="gauntlet-clear-card empty" key={`${row.key}-${ci}`} aria-hidden="true">—</div>)}
              </Fragment>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A modal for recording a clear straight from the plan: the boss and first pair are filled in, add the others used. */
export function ClearDialog({ data, catalog, lgKey, member, memberId, usedElsewhere, boss, pairId, onSaved, onClose, onRosterChanged }: Pick<Props, "data" | "catalog" | "lgKey" | "member" | "usedElsewhere" | "onRosterChanged"> & {
  memberId: string; boss: string; pairId: string; onSaved: () => Promise<void>; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { ref.current?.showModal(); }, []);
  async function save(draft: ClearDraft) {
    setBusy(true); setError("");
    try { await saveClear(memberId, lgKey, draft); await onSaved(); onClose(); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't save."); } finally { setBusy(false); }
  }
  return (
    <dialog ref={ref} className="gauntlet-dialog" aria-label="Record a clear" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <p className="helper">Record the team that cleared {boss}. Every pair you add counts as used for {lgKey}.</p>
      {error && <p className="warning">{error}</p>}
      <ClearEditor
        data={data} catalog={catalog} member={member} memberId={memberId} usedElsewhere={usedElsewhere}
        initial={{ boss, team: [{ ...blankSlot(), pairId }], note: "", video: "" }} busy={busy}
        onCancel={onClose} onSave={(draft) => void save(draft)} onRosterChanged={onRosterChanged} onError={setError}
      />
    </dialog>
  );
}

function ClearEditor({ data, catalog, member, memberId, usedElsewhere, initial, editingId, busy, onCancel, onSave, onRosterChanged, onError }: Pick<Props, "data" | "catalog" | "member" | "usedElsewhere" | "onRosterChanged" | "onError"> & {
  memberId: string; initial: ClearDraft; editingId?: string; busy: boolean; onCancel: () => void; onSave: (draft: ClearDraft) => void;
}) {
  const [draft, setDraft] = useState<ClearDraft>(initial);
  const bossIndex = data.bosses.findIndex((b) => b.name === draft.boss);
  const patchSlot = (i: number, patch: Partial<ClearSlot>) => setDraft({ ...draft, team: draft.team.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const chosen = draft.team.map((s) => s.pairId).filter(Boolean);
  const duplicate = chosen.length !== new Set(chosen).size;
  const valid = draft.boss && chosen.length > 0 && !duplicate && draft.team.every((s) => s.pairId);

  return (
    <section className="panel-subsection gauntlet-clear-editor">
      <h3>{editingId ? "Edit clear" : "New clear"}</h3>
      <label className="field">
        <span>Boss</span>
        <select aria-label="Clear boss" value={draft.boss} onChange={(e) => setDraft({ ...draft, boss: e.target.value })}>
          {data.bosses.map((b) => <option key={b.name} value={b.name}>{b.name}{b.inCurrentLG ? " ★" : ""}</option>)}
        </select>
      </label>
      {draft.team.map((slot, i) => (
        <SlotEditor
          key={i} index={i} slot={slot} data={data} catalog={catalog} member={member} memberId={memberId} bossIndex={bossIndex}
          usedElsewhere={usedElsewhere} taken={chosen.filter((_, k) => k !== i)}
          onChange={(patch) => patchSlot(i, patch)}
          onRemove={draft.team.length > 1 ? () => setDraft({ ...draft, team: draft.team.filter((_, k) => k !== i) }) : undefined}
          onRosterChanged={onRosterChanged} onError={onError}
        />
      ))}
      {draft.team.length < MAX_TEAM && <button type="button" className="ghost-button" onClick={() => setDraft({ ...draft, team: [...draft.team, blankSlot()] })}>Add another pair</button>}
      <label className="field"><span>Notes (optional)</span><textarea rows={2} maxLength={500} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></label>
      <label className="field"><span>Video link (optional)</span><input type="url" maxLength={300} value={draft.video} onChange={(e) => setDraft({ ...draft, video: e.target.value })} placeholder="https://" /></label>
      {duplicate && <p className="warning">The same pair is in this team twice.</p>}
      <div className="gauntlet-actions">
        <button type="button" className="primary-button" disabled={busy || !valid} onClick={() => onSave({ ...draft, team: draft.team.filter((s) => s.pairId) })}>Save clear</button>
        <button type="button" className="ghost-button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}

function SlotEditor({ index, slot, data, catalog, member, memberId, bossIndex, usedElsewhere, taken, onChange, onRemove, onRosterChanged, onError }: {
  index: number; slot: ClearSlot; data: GauntletData; catalog: PairCatalog; member: ImportedMember; memberId: string; bossIndex: number;
  usedElsewhere: Map<string, string>; taken: string[];
  onChange: (patch: Partial<ClearSlot>) => void; onRemove?: () => void; onRosterChanged: () => Promise<void>; onError: (m: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [onlyOwned, setOnlyOwned] = useState(true);
  const [editRoster, setEditRoster] = useState(false);
  const entry = member.pairs.find((p) => p.pairId === slot.pairId);
  const have = entry ? rosterInvestment(entry) : null;

  const options = useMemo(() => {
    const ids = onlyOwned ? member.pairs.map((p) => p.pairId) : [...catalog.byId.keys()];
    const f = filter.trim().toLowerCase();
    return ids.flatMap((id) => { const p = catalog.byId.get(id); return p && (!f || p.label.toLowerCase().includes(f)) && !taken.includes(id) ? [p] : []; })
      .sort((a, b) => a.label.localeCompare(b.label)).slice(0, 80);
  }, [onlyOwned, member, catalog, filter, taken]);

  const examples = useMemo(
    () => (slot.pairId ? data.solos.map((s, i) => ({ s, i })).filter(({ s }) => s.p === slot.pairId && s.b === bossIndex) : []),
    [data, slot.pairId, bossIndex],
  );
  const otherBoss = useMemo(() => (slot.pairId ? new Set(data.solos.filter((s) => s.p === slot.pairId).map((s) => data.bosses[s.b]?.name)).size : 0), [data, slot.pairId]);

  function applyExample(solo: GauntletData["solos"][number]) {
    onChange({ grid: adjustGridLink(solo.grid, have), lucky: solo.lucky || slot.lucky });
  }
  const conflict = slot.pairId ? usedElsewhere.get(slot.pairId) : undefined;

  return (
    <div className="gauntlet-slot-editor">
      <h4>Pair {index + 1}</h4>
      {!slot.pairId ? (
        <div className="gauntlet-picker">
          <input type="search" placeholder="Search pairs…" aria-label={`Search pair ${index + 1}`} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <label className="check"><input type="checkbox" checked={onlyOwned} onChange={(e) => setOnlyOwned(e.target.checked)} /> only pairs in the roster</label>
          <select aria-label={`Pair ${index + 1}`} size={6} value="" onChange={(e) => e.target.value && onChange({ pairId: e.target.value })}>
            {/* A placeholder keeps the first real pair unselected, otherwise clicking it fires no change event. */}
            <option value="" disabled>{options.length ? "Choose a pair…" : "No pairs match"}</option>
            {options.map((p) => <option key={p.pairId} value={p.pairId}>{p.label}</option>)}
          </select>
          {onRemove && <button type="button" className="ghost-button" onClick={onRemove}>Remove</button>}
        </div>
      ) : (
        <>
          <div className="gauntlet-line">
            {catalog.byId.get(slot.pairId) ? <PairPortrait pair={catalog.byId.get(slot.pairId)!} /> : <span className="pair-portrait-fallback">?</span>}
            <div className="gauntlet-line-main">
              <strong>{labelOf(catalog, slot.pairId)}</strong>
              <div className="gauntlet-tags">
                {investmentTags(have).map((t) => <span className={`tag ${have ? "" : "warn"}`} key={t}>{t}</span>)}
              </div>
              {conflict && <p className="warning">Already used in {conflict}; a pair can only be used once per gauntlet.</p>}
            </div>
            <div className="gauntlet-actions">
              <button type="button" className="ghost-button" onClick={() => setEditRoster(!editRoster)}>{have ? "Update roster" : "Add to roster"}</button>
              <button type="button" className="ghost-button" onClick={() => onChange({ pairId: "", grid: "", lucky: "" })}>Change pair</button>
              {onRemove && <button type="button" className="ghost-button" onClick={onRemove}>Remove</button>}
            </div>
          </div>
          {editRoster && (
            <RosterEditor
              key={slot.pairId} pairId={slot.pairId} memberId={memberId} entryRaw={entry?.rawValue} have={have} imagePaths={catalog.byId.get(slot.pairId)?.imagePaths ?? []}
              onDone={async () => { setEditRoster(false); await onRosterChanged(); }} onError={onError}
            />
          )}
          <div className="gauntlet-example">
            {examples.length > 0 ? (
              <label className="field">
                <span>Start from a sheet example (uses your move level; the rest of the grid is theirs)</span>
                <select aria-label="Sheet example" value="" onChange={(e) => { const hit = examples.find((x) => String(x.i) === e.target.value); if (hit) applyExample(hit.s); }}>
                  <option value="">Choose an example…</option>
                  {examples.map(({ s, i }) => {
                    const gap = investmentGap(have, parseInvestment(s.ml));
                    return <option key={i} value={i}>{s.ml} · {s.src || "unknown"}{s.lucky ? ` · ${s.lucky}` : ""}{isUnrated(s.diff) ? " · unrated (difficulty unknown)" : ` · ${s.diff}`}{gap.missing.length ? ` · you lack: ${gap.missing.join(", ")}` : " · you meet this"}</option>;
                  })}
                </select>
              </label>
            ) : (
              <p className="helper">{otherBoss ? `The sheet has no ${data.bosses[bossIndex]?.name ?? "this boss"} solo for this pair (it has ${otherBoss} other boss${otherBoss === 1 ? "" : "es"}).` : "The sheet has no solo for this pair."} Enter your own grid and lucky skill.</p>
            )}
            <label className="field"><span>Lucky skill</span><input value={slot.lucky} maxLength={80} onChange={(e) => onChange({ lucky: e.target.value })} /></label>
            <label className="field"><span>Sync grid link (PoMa Tools)</span><input type="url" value={slot.grid} maxLength={600} onChange={(e) => onChange({ grid: e.target.value })} placeholder="https://pomatools.github.io/#/pairs/…" /></label>
            <label className="field"><span>Notes for this pair (optional)</span><input value={slot.note} maxLength={200} onChange={(e) => onChange({ note: e.target.value })} /></label>
          </div>
        </>
      )}
    </div>
  );
}

function RosterEditor({ pairId, memberId, entryRaw, have, imagePaths, onDone, onError }: {
  pairId: string; memberId: string; entryRaw: string | undefined; have: Investment | null; imagePaths: string[];
  onDone: () => Promise<void>; onError: (m: string) => void;
}) {
  const [level, setLevel] = useState(have?.level ?? 1);
  const [ex, setEx] = useState(have?.ex ?? false);
  const [role, setRole] = useState(have?.role ?? false);
  const [energy, setEnergy] = useState(have?.energy ?? 0);
  const [saving, setSaving] = useState(false);
  const noExImage = ex && imagePaths.length > 0 && !imagePaths.some((p) => p.includes("_EX"));

  async function save() {
    setSaving(true); onError("");
    try {
      const next = withInvestment(entryRaw ?? NEW_ROSTER_VALUE, { level, ex, role, energy }, imagePaths);
      await updateRosterPair(memberId, pairId, next);
      await onDone();
    } catch (e) { onError(e instanceof Error ? e.message : "Couldn't update the roster."); } finally { setSaving(false); }
  }

  return (
    <div className="gauntlet-roster-editor">
      <p className="helper">This updates {have ? "your" : "the"} roster entry, which the GVG planner reads too. A full re-import later replaces it.</p>
      <label className="field"><span>Move level</span>
        <select value={level} onChange={(e) => setLevel(Number(e.target.value))}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{levelLabel(n)}</option>)}
        </select>
      </label>
      <label className="field"><span>Grid energy</span>
        <select value={energy} onChange={(e) => setEnergy(Number(e.target.value))}>
          {[0, 2, 4, 6, 8, 10].map((n) => <option key={n} value={n}>{n === 0 ? "Base (60)" : `+${n}`}</option>)}
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={ex} onChange={(e) => setEx(e.target.checked)} /> EX</label>
      <label className="check"><input type="checkbox" checked={role} onChange={(e) => setRole(e.target.checked)} /> EX role unlocked</label>
      {noExImage && <p className="warning">This pair has no EX form in the catalog; EX won't be saved.</p>}
      <button type="button" className="primary-button" disabled={saving} onClick={() => void save()}>Save to roster</button>
    </div>
  );
}
