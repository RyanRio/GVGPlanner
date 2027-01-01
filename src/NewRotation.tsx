// The rotation window before there is a rotation: which team, on which battle, after which setup.
import { useState } from "react";
import { startAtMax, maxSlot } from "./lib/max-rotation";
import { nameWithGuest } from "../shared/guest-tag.mjs";
import { loadBattleKit } from "./lib/battle-engine";
import { dcShared, DC_TICKETS, isDamageChallenge } from "./lib/damage-challenge";
import type { RotationWork } from "./RotationWindow";
import { message } from "./RotationNotes";
import { PlayerSetup, TeamSetupControls, useTeamSetup, type TeamSetupProps } from "./TeamSetup";

/** Starts with everyone at full investment, like every saved rotation; whose roster can do it is what Compare players shows. */
export function NewRotation({ onLeader, onStart, onImport, ...props }: Omit<TeamSetupProps, "fullInvestment"> & {
  onLeader: (slot: number) => void; onStart: (work: RotationWork) => void; /** Opens a battle file; left out: not offered. */ onImport?: (file: File, name: string) => void;
}) {
  const setup = useTeamSetup({ ...props, fullInvestment: true }), { challenge, catalog, access } = props, dc = isDamageChallenge(challenge);
  const [opponents, setOpponents] = useState<1 | 2 | 3>(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function start() {
    const { slots, center, battle, circuit, team } = setup, tickets = dc ? DC_TICKETS : setup.tickets, enemySetup = dc ? {} : setup.enemySetup;
    if (!slots || !team || !center || !battle) return;
    setBusy(true); setError("");
    try {
      const kit = await loadBattleKit();
      const full = await Promise.all(slots.map((s) => maxSlot(kit, s.pairId, s.label, { builds: s.build ? [{ ...s.build, memberSlug: null, isDefault: true }] : [] })));
      const { session, setup: _setup, gear: _gear, gearChoice: _choice, defaultGear: _default, attackTypeId: _type, ...details } = await startAtMax(kit, full, team, enemySetup, tickets,
        { battles: [battle], slot: props.slot, circuit, ticketTable: setup.ticketTable, leaderType: setup.weaknessType, access, catalog, cheer: false }, opponents);
      onStart({ kit, attacks: [{ session, plan: [], tickets, teamId: team.id, enemySetup, details, rows: null }], at: 0, circuit, name: `${team.name} · ${dc ? "DC" : `C${circuit}`}`.slice(0, 80), asNew: true, shared: dc ? dcShared(team.name, setup.weaknessType) : null, found: false, imported: false });
    } catch (e) { setError(message(e)); setBusy(false); }
  }
  return (
    <section className="step-body">
      {error && <p className="warning" role="alert">{error}</p>}
      <label className="field new-rotation-leader"><span>{dc ? "Type" : "Leader"}</span>
        <select value={props.slot} onChange={(e) => onLeader(Number(e.target.value))}>{challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{dc ? l.weaknessType : `${l.leaderName} · ${l.weaknessType} weak`}</option>)}</select></label>
      {!setup.attackTeams.length ? <p className="empty-state">Save a three-pair team for this {dc ? "type" : "leader"} first. Rotations start from a saved team.</p> : (
        <>
          {dc ? <><div className="damage-controls"><label className="field"><span>Team</span>
            <select value={setup.teamId} onChange={(e) => setup.setTeamId(e.target.value)}>{setup.attackTeams.map((t) => <option key={t.id} value={t.id}>{nameWithGuest(t)}</option>)}</select></label></div><PlayerSetup setup={setup} /></>
            : <TeamSetupControls setup={setup} showUnit={false} extra={
            <label className="field"><span>Enemies</span>
              <select value={opponents} onChange={(e) => setOpponents(Number(e.target.value) as 1 | 2 | 3)}>
                <option value={3}>Center + 2 sides</option><option value={2}>Center + 1 side</option><option value={1}>Center only</option>
              </select></label>} />}
          <p className="helper">Starts at full investment. Compare players shows what each member would do with it.</p>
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
