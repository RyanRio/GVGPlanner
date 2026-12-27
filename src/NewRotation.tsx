// The rotation window before there is a rotation: which team, on which battle, after which setup.
import { useState } from "react";
import { startAtMax, maxSlot } from "./lib/max-rotation";
import { loadBattleKit } from "./lib/battle-engine";
import type { RotationWork } from "./RotationWindow";
import { message } from "./RotationNotes";
import { TeamSetupControls, useTeamSetup, type TeamSetupProps } from "./TeamSetup";

/** Starts with everyone at full investment, like every saved rotation; whose roster can do it is what Compare players shows. */
export function NewRotation({ onLeader, onStart, onImport, ...props }: Omit<TeamSetupProps, "fullInvestment"> & {
  onLeader: (slot: number) => void; onStart: (work: RotationWork) => void; /** Opens a battle file; left out: not offered. */ onImport?: (file: File, name: string) => void;
}) {
  const setup = useTeamSetup({ ...props, fullInvestment: true }), { challenge, catalog, access } = props;
  const [opponents, setOpponents] = useState<1 | 2 | 3>(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function start() {
    const { slots, center, battle, circuit, team, tickets, enemySetup } = setup;
    if (!slots || !team || !center || !battle) return;
    setBusy(true); setError("");
    try {
      const kit = await loadBattleKit();
      const full = await Promise.all(slots.map((s) => maxSlot(kit, s.pairId, s.label, { builds: s.build ? [{ ...s.build, memberSlug: null, isDefault: true }] : [] })));
      const { session, setup: _setup, gear: _gear, gearChoice: _choice, defaultGear: _default, attackTypeId: _type, ...details } = await startAtMax(kit, full, team, enemySetup, tickets,
        { battles: [battle], slot: props.slot, circuit, ticketTable: setup.ticketTable, leaderType: setup.weaknessType, access, catalog, cheer: false }, opponents);
      onStart({ kit, attacks: [{ session, plan: [], tickets, teamId: team.id, enemySetup, details, rows: null }], at: 0, circuit, name: `${team.name} · C${circuit}`.slice(0, 80), asNew: true, shared: null, found: false, imported: false });
    } catch (e) { setError(message(e)); setBusy(false); }
  }
  return (
    <section className="step-body">
      {error && <p className="warning" role="alert">{error}</p>}
      <label className="field new-rotation-leader"><span>Leader</span>
        <select value={props.slot} onChange={(e) => onLeader(Number(e.target.value))}>{challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}</select></label>
      {!setup.attackTeams.length ? <p className="empty-state">Save a three-pair team for this leader first. Rotations start from a saved team.</p> : (
        <>
          <TeamSetupControls setup={setup} showUnit={false} extra={
            <label className="field"><span>Enemies</span>
              <select value={opponents} onChange={(e) => setOpponents(Number(e.target.value) as 1 | 2 | 3)}>
                <option value={3}>Center + 2 sides</option><option value={2}>Center + 1 side</option><option value={1}>Center only</option>
              </select></label>} />
          <p className="helper">Every pair is at 5/5 EX with EX role and full superawakening. Compare players shows what each member would do with the rotation.</p>
          {!setup.center && <p className="warning">C{setup.circuit} has no enemy stats for this leader yet.</p>}
        </>
      )}
      <div className="button-row">
        {setup.attackTeams.length > 0 && <button className="primary-button" type="button" disabled={busy || !setup.slots || !setup.center} onClick={() => void start()}>{busy ? "Loading…" : "Start rotation"}</button>}
        {onImport && <label className="ghost-button">Import battle file<input type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImport(f, f.name.replace(/\.json$/i, "").slice(0, 80)); e.target.value = ""; }} /></label>}
      </div>
    </section>
  );
}
