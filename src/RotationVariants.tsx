// The variants of a rotation: those of the same team against a leader, or every full clear of a leader. The overview by circuit and investment that the list and
// an open rotation show, and the bar of an open one (rotation window and ChainWindow.tsx) to go to another, to make one for other
// levels, and to put one elsewhere. What belongs together: lib/rotation-variants.ts.
import { useState, type ReactNode } from "react";
import { columnOf, FULL_COLUMN, levelText, type Levels } from "./lib/rotation-variants";
import { shortLabel } from "./lib/pair-label";
import { DevNote } from "./DevNote";
import { count, message } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { PairCatalog } from "./types";

export interface VariantItem {
  id: string; label: string; name: string; levels: ReadonlyMap<string, number | null>; open: () => void;
  /** "1-3-2" for one with several attacks, else its tickets. */ tickets: string; several: boolean; /** null: any. */ circuit: number | null;
}
export interface VariantSet {
  /** What a new one is put with. */ base: string;
  /** All of them, also the open one; one when there are no others. */ list: readonly VariantItem[];
  /** Listed apart, but maybe the same rotation. */ others: readonly { id: string; name: string }[];
  /** null: not theirs to change. */ onPut: ((id: string) => Promise<void>) | null; onTakeOut: (() => Promise<void>) | null; /** Only for what was listed apart. */ onPutBack: (() => Promise<void>) | null;
  /** Opens one to make it for the levels of another column. */ onEmpty: ((from: VariantItem, column: number) => void) | null; /** The column it was opened to make one for. */ making: number | null;
}
/** Those for the same circuit: what a variant is an alternative to. */
export const alike = (list: readonly VariantItem[], id: string): VariantItem[] => { const own = list.find((v) => v.id === id); return own ? list.filter((v) => v.circuit === own.circuit) : []; };

export const ticketsIn = (v: VariantItem) => v.tickets.split("-").reduce((sum, t) => sum + Number(t), 0);
/** What everyone at the most there is is called. */
export const fullName = (pairs: Iterable<string>, catalog: PairCatalog) => ([...pairs].some((id) => mostOf(catalog)(id) > 5) ? "Full" : "5/5");
export const mostOf = (catalog: PairCatalog) => (id: string) => (catalog.byId.get(id)?.superawakening === false ? 5 : 10);

/** Every variant by circuit and investment. */
export function VariantGrid({ list, on, catalog, info, disabled = false, onOpen = (v) => v.open(), onEmpty }: {
  list: readonly VariantItem[]; /** The open one, or those of the open folder. */ on: ReadonlySet<string>; catalog: PairCatalog; /** Said under its tickets. */ info?: (v: VariantItem) => ReactNode;
  disabled?: boolean; onOpen?: (v: VariantItem) => void; /** Left out: none can be made from here. */ onEmpty?: ((from: VariantItem, column: number) => void) | null;
}) {
  const most = mostOf(catalog), columnFor = new Map(list.map((v) => [v.id, columnOf(v.levels, most)])), full = fullName(list.flatMap((v) => [...v.levels.keys()]), catalog);
  const columns = [...new Set([...columnFor.values(), ...(onEmpty ? [3, FULL_COLUMN] : [])])].sort((a, b) => a - b), nameOf = (c: number) => (c === FULL_COLUMN ? full : `${c}/5`);
  return (
    <div className="variant-grid">
      <table style={{ "--columns": columns.length } as React.CSSProperties}>
        <thead><tr><td />{columns.map((c) => <th key={c} scope="col">{nameOf(c)}</th>)}</tr></thead>
        <tbody>{[...new Set(list.map((v) => v.circuit))].sort((a, b) => (a ?? 0) - (b ?? 0)).map((circuit) => {
          const inRow = list.filter((v) => v.circuit === circuit), place = circuit === null ? "Any" : `C${circuit}`;
          return <tr key={place}><th scope="row">{place}</th>{columns.map((column) => {
            const cell = inRow.filter((v) => columnFor.get(v.id) === column).sort((a, b) => ticketsIn(a) - ticketsIn(b));
            // From more investment if there is one: its grid only has to be cut.
            const from = inRow.find((v) => columnFor.get(v.id)! > column) ?? inRow[0]!;
            return <td key={column}>{cell.map((v) => (
              <button key={v.id} type="button" className={on.has(v.id) ? "on" : ""} aria-pressed={on.has(v.id)} title={v.name} disabled={disabled} onClick={() => onOpen(v)}>
                <strong>{v.several ? v.tickets : count(Number(v.tickets), "ticket")}</strong>
                {!v.several && new Set([...v.levels.values()].map((l) => l ?? 0)).size > 1 && <small>{levelText([...v.levels.values()])}</small>}
                {info && <small>{info(v)}</small>}
                {cell.filter((x) => x.tickets === v.tickets).length > 1 && <small>{v.name}</small>}
              </button>
            ))}{!cell.length && onEmpty && <button type="button" className="empty" aria-label={`Make one for ${place} at ${nameOf(column)}`} disabled={disabled} onClick={() => onEmpty(from, column)}>+</button>}</td>;
          })}</tr>;
        })}</tbody>
      </table>
    </div>
  );
}

export function VariantBar({ id, set, newLabel, pairs, catalog, busy, go, onMake, onError }: {
  /** The open one's; null for one that isn't saved yet. */ id: string | null; set: VariantSet; /** Of the one that isn't saved yet. */ newLabel: string;
  pairs: readonly { id: string; level: number | null }[]; catalog: PairCatalog; busy: boolean; /** Leaves what is open first. */ go: (then: () => void) => void;
  /** null: can't be made here. */ onMake: ((levels: Levels) => void) | null; onError: (text: string) => void;
}) {
  const [form, setForm] = useState<"make" | "put" | null>(set.making === null ? null : "make"), [all, setAll] = useState(false), [working, setWorking] = useState(false);
  const change = async (what: () => Promise<void>) => { setWorking(true); onError(""); try { await what(); setForm(null); } catch (e) { onError(message(e)); } finally { setWorking(false); } };
  const near = alike(set.list, id ?? set.base), several = set.list.length > 1 || id === null, off = busy || working;
  const open = (v: VariantItem) => { if (v.id !== id) go(v.open); };
  if (!several && !onMake) return null;
  return (
    <section className="rotation-variants" aria-label="Variants">
      <div className="chip-row">
        <span className="chip-label">Variants</span>
        {several && near.map((v) => <button key={v.id} type="button" className={`chip ${v.id === id ? "on" : ""}`} aria-pressed={v.id === id} title={v.name} disabled={off} onClick={() => open(v)}>{v.label}</button>)}
        {id === null && <button type="button" className="chip on" aria-pressed>{newLabel}, not saved</button>}
        {set.list.length > near.length && <button type="button" className="chip" aria-expanded={all} onClick={() => setAll(!all)}>All {set.list.length} {set.list[0]!.several ? "full clears" : "of this team"}</button>}
        {onMake && <button type="button" className="chip" aria-expanded={form === "make"} disabled={off} onClick={() => setForm(form === "make" ? null : "make")}>+ Variant</button>}
        {id !== null && set.onPut && set.others.length > 0 && <button type="button" className="chip" aria-expanded={form === "put"} disabled={off} onClick={() => setForm(form === "put" ? null : "put")}>Add a saved one…</button>}
        {id !== null && set.onTakeOut && set.list.length > 1 && <button type="button" className="link-button" disabled={off} onClick={() => void change(set.onTakeOut!)}>List this one apart</button>}
        {id !== null && set.onPutBack && <button type="button" className="link-button" disabled={off} onClick={() => void change(set.onPutBack!)}>Put back with the others</button>}
      </div>
      {all && <VariantGrid list={set.list} on={new Set(id === null ? [] : [id])} catalog={catalog} disabled={off} onOpen={open} />}
      {form === "make" && onMake && <LevelForm level={set.making ?? 3} pairs={pairs} catalog={catalog} onMake={(levels) => { setForm(null); onMake(levels); }} />}
      {form === "put" && set.onPut && <ul className="variant-others">{set.others.map((o) => <li key={o.id}><span>{o.name}</span><button type="button" className="ghost-button" disabled={off} onClick={() => void change(() => set.onPut!(o.id))}>Add</button></li>)}</ul>}
    </section>
  );
}

function LevelForm({ level, pairs, catalog, onMake }: { /** The column it starts with. */ level: number; pairs: readonly { id: string; level: number | null }[]; catalog: PairCatalog; onMake: (levels: Levels) => void }) {
  const [levels, setLevels] = useState<Levels>(() => Object.fromEntries(pairs.map((p) => [p.id, level === FULL_COLUMN ? mostOf(catalog)(p.id) : level])));
  return (
    <form className="variant-form" onSubmit={(e) => { e.preventDefault(); onMake(levels); }}>
      {pairs.map(({ id }) => (
        <label key={id} className="field"><span><TeamPreview team={[id]} catalog={catalog} />{shortLabel(catalog.byId.get(id), id)}</span>
          <select value={levels[id]} onChange={(e) => setLevels({ ...levels, [id]: Number(e.target.value) })}>
            {Array.from({ length: mostOf(catalog)(id) }, (_, n) => n + 1).map((n) => <option key={n} value={n}>{n}/5</option>)}
          </select></label>
      ))}
      <button className="primary-button" type="submit">Make variant</button>
      <DevNote>The same moves with each grid cut to its level. EX and EX role are taken as given. It is saved as a rotation of its own, so the others stay as they are.</DevNote>
    </form>
  );
}
