import { useMemo, useState } from "react";
import type { GymChallenge } from "./types";
import type { BattleCell, BattlePlan, BattleReport } from "./lib/battle-plan";
import { applyBulk, battleRule, battleRuleKey, getCell } from "./lib/battle-plan";

/**
 * Copies the selected battle's rotation to later circuits of the same leader, optionally only
 * where the battle rule (parameter) matches. Workflow: plan C7, fill forward; plan C10 with an
 * extra attack, fill forward again from there. Preview first; nothing is saved until Save plan.
 */
export function FillForwardPanel({
  challenge,
  plan,
  reports,
  cell,
  busy,
  memberName,
  onApply,
}: {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  cell: BattleCell;
  busy: boolean;
  memberName: (id: string) => string;
  onApply: (plan: BattlePlan, message: string) => void;
}) {
  const slot = cell.leaderSlot;
  const first = cell.circuit + 1;
  const sourceRule = battleRuleKey(challenge, cell.circuit, slot);
  // Each rule (parameter) used by this leader's later circuits, with the circuits it covers.
  const laterRules = useMemo(() => {
    const out = new Map<string, number[]>();
    for (let c = first; c <= plan.circuitCount; c++) {
      const key = battleRuleKey(challenge, c, slot);
      out.set(key, [...(out.get(key) ?? []), c]);
    }
    return [...out.entries()];
  }, [challenge, slot, first, plan.circuitCount]);
  const [through, setThrough] = useState(plan.circuitCount);
  const [rules, setRules] = useState<string[]>(() =>
    sourceRule && laterRules.some(([k]) => k === sourceRule) ? [sourceRule] : [],
  );
  const [overwrite, setOverwrite] = useState(false);
  const [open, setOpen] = useState(false);

  const preview = useMemo(
    () =>
      open && first <= plan.circuitCount
        ? applyBulk(plan, reports, challenge, slot, {
            from: first,
            to: through,
            overwrite,
            source: cell,
            rules,
          })
        : null,
    [open, plan, reports, challenge, slot, first, through, overwrite, cell, rules],
  );

  if (first > plan.circuitCount) return null;
  const label = (rule: string, circuits: number[]) =>
    `${rule ? battleRule(challenge, circuits[0], slot) : "No rule"} (C${circuits.join(", C")})`;
  const toggleRule = (rule: string, on: boolean) =>
    setRules((old) => (on ? [...old, rule] : old.filter((r) => r !== rule)));

  return (
    <details className="subpanel fill-forward" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Fill later circuits from C{cell.circuit}</summary>
      <p className="helper">
        Copies this battle's {cell.attempts.length} attempt{cell.attempts.length === 1 ? "" : "s"} and notes to later circuits.
        Battles with reports are never touched. Fill again from a later circuit after adding an attack there.
      </p>
      <div className="battle-controls">
        <label className="field">
          <span>Through circuit</span>
          <select aria-label="Fill through circuit" value={through} onChange={(e) => setThrough(Number(e.target.value))}>
            {Array.from({ length: plan.circuitCount - first + 1 }, (_, i) => first + i).map((c) => (
              <option key={c} value={c}>C{c}</option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="fill-rules">
        <legend>Only circuits with these battle rules (none ticked = all)</legend>
        {laterRules.map(([rule, circuits]) => (
          <label key={rule || "none"} className="inline-check">
            <input type="checkbox" checked={rules.includes(rule)} onChange={(e) => toggleRule(rule, e.target.checked)} />{" "}
            {label(rule, circuits)}
            {rule && rule === sourceRule ? " · same as this battle" : ""}
          </label>
        ))}
      </fieldset>
      <label className="inline-check">
        <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> Also replace protected (hand-edited) battles
      </label>
      {preview && (
        <div className="bulk-preview">
          <p role="status">
            {preview.changed.length} circuit{preview.changed.length === 1 ? "" : "s"} to fill.
            {preview.protectedCircuits.length > 0 && ` Skipped with reports: C${preview.protectedCircuits.join(", C")}.`}
            {preview.overriddenCircuits.length > 0 && ` Skipped protected: C${preview.overriddenCircuits.join(", C")}.`}
          </p>
          {preview.changed.map((c) => (
            <p key={c}>
              <strong>C{c}</strong>: {getCell(plan, slot, c).attempts.length} attempts →{" "}
              {getCell(preview.plan, slot, c).attempts.map((a) => `${memberName(a.memberId)} ${a.purpose} ${a.tickets}t`).join(" → ") || "No attempts"}
            </p>
          ))}
          <button
            className="primary-button"
            type="button"
            disabled={busy || !preview.changed.length}
            onClick={() => {
              onApply(preview.plan, `Filled C${preview.changed.join(", C")} from C${cell.circuit}. Review, then Save plan.`);
              setOpen(false);
            }}
          >
            Fill {preview.changed.length} circuit{preview.changed.length === 1 ? "" : "s"}
          </button>
        </div>
      )}
    </details>
  );
}
