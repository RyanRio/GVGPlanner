// Add a pair a member is missing to their roster, from a team slot. Everything else stays in the Roster page's editor.
import { useState } from "react";
import { levelLabel } from "./lib/gauntlet";
import { saveRosterPairs } from "./lib/gvg-data";
import { editValue, maxLevel, NEW_PAIR_VALUE, rosterRow, starOptions } from "./lib/roster-edit";
import type { CatalogPair, ImportedMember } from "./types";

export function AddToRoster({ pair, member, memberId, onAdded }: { pair: CatalogPair; member: ImportedMember; memberId: string | undefined; onAdded: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState(1);
  const canEx = starOptions(pair).includes("EX");
  const [ex, setEx] = useState(false);
  const [role, setRole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!memberId) return null;
  if (!open) return <div className="button-row"><button type="button" className="ghost-button" onClick={() => setOpen(true)}>Add to {member.displayName}'s roster</button></div>;

  async function save() {
    setBusy(true);
    try {
      const value = editValue(pair, NEW_PAIR_VALUE, { level, ...(ex ? { star: "EX", role } : {}) });
      await saveRosterPairs(memberId!, [rosterRow(pair, value)]);
      await onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? "Couldn't save the roster.");
      setBusy(false);
    }
  }
  return (
    <div className="add-to-roster">
      <label className="field"><span>Level</span>
        <select value={level} onChange={(e) => setLevel(Number(e.target.value))}>
          {Array.from({ length: maxLevel(pair) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{levelLabel(n)}</option>)}
        </select></label>
      {canEx && <label className="inline-check"><input type="checkbox" checked={ex} onChange={(e) => { setEx(e.target.checked); if (!e.target.checked) setRole(false); }} />EX</label>}
      {canEx && pair.exRoleLabel && <label className="inline-check"><input type="checkbox" checked={role} disabled={!ex} onChange={(e) => setRole(e.target.checked)} />EX role</label>}
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy} onClick={() => void save()}>{busy ? "Adding…" : "Add"}</button>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
    </div>
  );
}
