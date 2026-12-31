// The variants of an open rotation (rotation window and ChainWindow.tsx): to go to another one, to make one for other levels, and to
// put rotations together that were saved apart. What makes one a variant: lib/rotation-variants.ts.
import { useState } from "react";
import type { Levels } from "./lib/rotation-variants";
import { shortLabel } from "./lib/pair-label";
import { DevNote } from "./DevNote";
import { message } from "./RotationNotes";
import { TeamPreview } from "./TeamPreview";
import type { PairCatalog } from "./types";

export interface VariantItem { id: string; label: string; name: string; levels: ReadonlyMap<string, number | null>; open: () => void }
export interface VariantSet {
  /** What a new one is filed under. */ key: string;
  /** All of them, also the open one; one when there are no others. */ list: readonly VariantItem[];
  /** Saved apart, but maybe the same rotation. */ others: readonly { id: string; name: string }[];
  /** null: not theirs to change. */ onPut: ((id: string) => Promise<void>) | null; onTakeOut: (() => Promise<void>) | null;
}

export function VariantBar({ id, set, newLabel, pairs, catalog, busy, go, onMake, onError }: {
  /** The open one's; null for one that isn't saved yet. */ id: string | null; set: VariantSet; /** Of the one that isn't saved yet. */ newLabel: string;
  pairs: readonly { id: string; level: number | null }[]; catalog: PairCatalog; busy: boolean; /** Leaves what is open first. */ go: (then: () => void) => void;
  /** null: can't be made here. */ onMake: ((levels: Levels) => void) | null; onError: (text: string) => void;
}) {
  const [form, setForm] = useState<"make" | "put" | null>(null), [working, setWorking] = useState(false);
  const change = async (what: () => Promise<void>) => { setWorking(true); onError(""); try { await what(); setForm(null); } catch (e) { onError(message(e)); } finally { setWorking(false); } };
  const several = set.list.length > 1 || id === null, off = busy || working;
  if (!several && !onMake) return null;
  return (
    <section className="rotation-variants" aria-label="Variants">
      <div className="chip-row">
        <span className="chip-label">Variants</span>
        {several && set.list.map((v) => <button key={v.id} type="button" className={`chip ${v.id === id ? "on" : ""}`} aria-pressed={v.id === id} title={v.name} disabled={off} onClick={() => { if (v.id !== id) go(v.open); }}>{v.label}</button>)}
        {id === null && <button type="button" className="chip on" aria-pressed>{newLabel}, not saved</button>}
        {onMake && <button type="button" className="chip" aria-expanded={form === "make"} disabled={off} onClick={() => setForm(form === "make" ? null : "make")}>+ Variant</button>}
        {id !== null && set.onPut && set.others.length > 0 && <button type="button" className="chip" aria-expanded={form === "put"} disabled={off} onClick={() => setForm(form === "put" ? null : "put")}>Add a saved one…</button>}
        {id !== null && set.onTakeOut && set.list.length > 1 && <button type="button" className="link-button" disabled={off} onClick={() => void change(set.onTakeOut!)}>List this one apart</button>}
      </div>
      {form === "make" && onMake && <LevelForm pairs={pairs} catalog={catalog} onMake={(levels) => { setForm(null); onMake(levels); }} />}
      {form === "put" && set.onPut && <ul className="variant-others">{set.others.map((o) => <li key={o.id}><span>{o.name}</span><button type="button" className="ghost-button" disabled={off} onClick={() => void change(() => set.onPut!(o.id))}>Add</button></li>)}</ul>}
    </section>
  );
}

function LevelForm({ pairs, catalog, onMake }: { pairs: readonly { id: string; level: number | null }[]; catalog: PairCatalog; onMake: (levels: Levels) => void }) {
  const [levels, setLevels] = useState<Levels>(() => Object.fromEntries(pairs.map((p) => [p.id, 3])));
  return (
    <form className="variant-form" onSubmit={(e) => { e.preventDefault(); onMake(levels); }}>
      {pairs.map(({ id }) => (
        <label key={id} className="field"><span><TeamPreview team={[id]} catalog={catalog} />{shortLabel(catalog.byId.get(id), id)}</span>
          <select value={levels[id]} onChange={(e) => setLevels({ ...levels, [id]: Number(e.target.value) })}>
            {Array.from({ length: catalog.byId.get(id)?.superawakening === false ? 5 : 10 }, (_, n) => n + 1).map((n) => <option key={n} value={n}>{n}/5</option>)}
          </select></label>
      ))}
      <button className="primary-button" type="submit">Make variant</button>
      <DevNote>The same moves with each grid cut to its level. EX and EX role are taken as given. It is saved as a rotation of its own, so the others stay as they are.</DevNote>
    </form>
  );
}
