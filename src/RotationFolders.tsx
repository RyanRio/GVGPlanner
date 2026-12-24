// The Rotations tab's folders: the form that makes or changes one, and the folders of an opened rotation.
import { useState } from "react";
import { folderCircuits, type OwnFolder } from "../shared/rotation-folders.mjs";
import { deleteRotationFolder, fileRotation, saveRotationFolder } from "./lib/rotation-folders-data";

const message = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e));

/** A new folder, or a change to `folder`. */
export function FolderForm({ folder = null, taken, circuitCount, onSaved, onDeleted, onClose }: {
  folder?: OwnFolder | null; /** Names in use, the types' too. */ taken: readonly string[]; circuitCount: number;
  onSaved: (id: string) => Promise<void>; onDeleted?: () => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(folder?.name ?? "");
  const [first, setFirst] = useState(folder?.firstCircuit ?? 0);
  const [last, setLast] = useState(folder?.lastCircuit ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const circuits = Array.from({ length: Math.max(circuitCount, folder?.lastCircuit ?? 0) }, (_, i) => i + 1);
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await work(); onClose(); } catch (e) { setError(message(e)); setBusy(false); }
  };
  return (
    <form className="rotation-folder-form" aria-label={folder ? "Edit folder" : "New folder"} onSubmit={(e) => {
      e.preventDefault();
      const wanted = name.trim(), same = (n: string) => n.toLowerCase() === wanted.toLowerCase();
      if (taken.some(same) && !(folder && same(folder.name))) { setError(`There is already a folder called "${wanted}".`); return; }
      void run(async () => onSaved(await saveRotationFolder({ name: wanted, firstCircuit: first || null, lastCircuit: first ? last : null }, folder?.id ?? null)));
    }}>
      <label className="field"><span>Folder name</span><input autoFocus required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Off-type, few tickets" /></label>
      <label className="field"><span>From circuit</span><select value={first} onChange={(e) => { const c = Number(e.target.value); setFirst(c); setLast(c ? Math.max(c, last) : 0); }}>
        <option value={0}>Any</option>{circuits.map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
      <label className="field"><span>To circuit</span><select value={last} disabled={!first} onChange={(e) => setLast(Number(e.target.value))}>
        {!first && <option value={0}>Any</option>}{circuits.filter((c) => c >= first).map((c) => <option key={c} value={c}>C{c}</option>)}</select></label>
      <div className="button-row">
        <button className="primary-button" type="submit" disabled={busy || !name.trim()}>{folder ? "Save folder" : "Create folder"}</button>
        <button className="ghost-button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        {folder && onDeleted && <button className="ghost-button danger" type="button" disabled={busy} onClick={() => {
          if (window.confirm(`Delete the folder "${folder.name}"? Its rotations stay.`)) void run(async () => { await deleteRotationFolder(folder.id); await onDeleted(); });
        }}>Delete folder</button>}
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
    </form>
  );
}

/** Which folders a rotation is in: always its type's, and any of the gym's, switched on and off here. */
export function RotationFolderPicker({ rotation, type, folders, taken, circuitCount, onChanged, onError }: {
  rotation: string; type: string; folders: readonly OwnFolder[]; taken: readonly string[]; circuitCount: number; onChanged: () => Promise<void>; onError: (text: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  async function toggle(folder: OwnFolder) {
    setBusy(folder.id); onError("");
    try { await fileRotation(folder.id, rotation, !folder.rotations.includes(rotation)); await onChanged(); } catch (e) { onError(message(e)); }
    setBusy(null);
  }
  return (
    <div className="rotation-folders">
      <div className="chip-row" role="group" aria-label="Folders">
        <span className="chip-label">Folders</span>
        <span className="badge" title="Every rotation is in the folder of its type">{type}</span>
        {[...folders].sort((a, b) => a.name.localeCompare(b.name)).map((f) => {
          const on = f.rotations.includes(rotation), circuits = folderCircuits(f);
          return <button key={f.id} type="button" className={`chip ${on ? "on" : ""}`} aria-pressed={on} disabled={busy !== null} onClick={() => void toggle(f)}>{on ? "✓ " : "+ "}{f.name}{circuits && ` · ${circuits}`}</button>;
        })}
        {!adding && <button type="button" className="chip" onClick={() => setAdding(true)}>New folder…</button>}
      </div>
      {adding && <FolderForm taken={taken} circuitCount={circuitCount} onClose={() => setAdding(false)} onSaved={async (id) => { try { await fileRotation(id, rotation, true); } finally { await onChanged(); } }} />}
    </div>
  );
}
