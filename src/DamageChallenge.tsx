// Builds & Damage › Damage Challenge: the rotations made for it, by type, most damage first. They are kept apart from those for a Gym
// Battle, which start with sync buffs and often after a setup (lib/damage-challenge.ts). One opens in the same window.
import { useEffect, useMemo, useState } from "react";
import type { OpenBuild } from "./lib/battle-builds";
import { DAMAGE_CHALLENGE, DAMAGE_CHALLENGE_EXPORT, DAMAGE_CHALLENGE_ID, DC_CIRCUIT, dcEntries, dcTeams, dcType } from "./lib/damage-challenge";
import { formatDamage } from "./lib/damage-log";
import { maxJobs, maxKey, useMaxRuns } from "./lib/max-runs";
import type { BuildAccess } from "./lib/member-builds-data";
import { draftLines, dropDraft, readDraft } from "./lib/rotation-drafts";
import { lineOf, type RotationEntry } from "./lib/rotation-list";
import { deleteSimulation, type SavedSimulation } from "./lib/simulations-data";
import type { TeamTemplate } from "./lib/team-planning";
import { linkedRotation } from "./lib/tool-link";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { DevNote } from "./DevNote";
import { GuestBadge } from "./GuestBadge";
import { count, isRun, runNotes, usedActions } from "./RotationNotes";
import { RotationWindow, type OpenRotation, type OtherModeSetup, type RotationWindowSetup } from "./RotationWindow";
import { TeamPreview } from "./TeamPreview";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

/** The type looked at last, which stays when another tab is opened in between. */
let lastType: number | "all" = "all";

export default function DamageChallenge({ simulations, templates, challenges, typeCatalog, members, catalog, access, isAdmin, readOnly, guestId, pick, onPicked, onChanged, windowSetup, otherMode, onOpenBuild }: {
  /** Only those for the Damage Challenge. */ simulations: readonly SavedSimulation[];
  templates: TeamTemplate[]; /** To know which type a team for a leader is for. */ challenges: readonly GymChallenge[];
  typeCatalog: TypePairEntry[]; members: ImportedMember[]; catalog: PairCatalog; access: BuildAccess; isAdmin: boolean;
  /** The shared guest login: nothing can be saved. */ readOnly: boolean; /** The linked guest looking at it. */ guestId: string | null;
  /** Opened from a Gym Battle's rotation. */ pick: OpenRotation | null; onPicked: () => void; /** After a rotation was saved or deleted. */ onChanged: () => Promise<void>;
  windowSetup: RotationWindowSetup; otherMode: OtherModeSetup; onOpenBuild?: OpenBuild;
}) {
  const [type, setType] = useState<number | "all">(lastType);
  useEffect(() => { lastType = type; }, [type]);
  const teams = useMemo(() => dcTeams(templates, challenges), [templates, challenges]);
  const entries = useMemo(() => dcEntries(simulations, teams), [simulations, teams]);
  const [open, setOpen] = useState<OpenRotation | null>(pick);
  const [error, setError] = useState("");
  const [linked] = useState(linkedRotation);
  useEffect(() => {
    if (pick) { onPicked(); return; }
    const sim = linked && simulations.find((s) => s.id === linked), entry = sim && entries.find((e) => e.id === lineOf(sim));
    if (entry) setOpen({ line: entry.id, slot: entry.slot }); else if (linked) setError("The linked rotation was deleted.");
  }, []);
  const [unsaved, setUnsaved] = useState<ReadonlySet<string | null>>(new Set());
  useEffect(() => setUnsaved(draftLines(DAMAGE_CHALLENGE_ID)), [open]);

  const openEntry = open?.line ? entries.find((e) => e.id === open.line) ?? null : null;
  const shown = useMemo(() => (openEntry ? [openEntry] : entries.filter((e) => type === "all" || e.slot === type)), [openEntry, entries, type]);
  const results = useMaxRuns(useMemo(() => maxJobs(shown, { exported: DAMAGE_CHALLENGE_EXPORT, challenge: DAMAGE_CHALLENGE, circuit: DC_CIRCUIT, access, catalog, cheer: false }), [shown, access, catalog]));
  const resultOf = (e: RotationEntry) => results.get(maxKey(e, e.runs[0]!));
  const ranked = shown.map((entry) => { const result = resultOf(entry); return { entry, result, damage: isRun(result) ? result.total : result ? null : undefined }; }).sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1));
  const most = Math.max(1, ...ranked.map((r) => r.damage ?? 0));
  const draft = useMemo(() => (unsaved.has(null) ? readDraft(DAMAGE_CHALLENGE_ID, null) : null), [unsaved]);
  const slotNow = type === "all" ? entries[0]?.slot ?? 1 : type;

  async function deleteVersions(versions: readonly SavedSimulation[]) {
    // Oldest first: were it to stop halfway, the newest version is still the one shown.
    try { for (const sim of [...versions].reverse()) await deleteSimulation(sim.id); } finally { await onChanged(); }
  }
  const close = () => { setOpen(null); setError(""); };
  return (
    <div className="step-body rotations">
      {error && <p className="warning" role="alert">{error}</p>}
      {open && (open.line === null || openEntry) && (
        <RotationWindow open={open} entry={openEntry} otherMode={otherMode} base={() => (openEntry ? resultOf(openEntry) : undefined)} startWithoutSetup={false} exported={DAMAGE_CHALLENGE_EXPORT} circuit={DC_CIRCUIT} circuitCount={DC_CIRCUIT}
          onSelectBattle={(s) => setOpen((o) => (o?.line === null && o.slot !== s ? { ...o, slot: s, teamId: null } : o))}
          challenge={DAMAGE_CHALLENGE} templates={teams} typeCatalog={typeCatalog} simulations={simulations} members={members} catalog={catalog} access={access} isAdmin={isAdmin} readOnly={readOnly} guestId={guestId} onOpenBuild={onOpenBuild} setup={windowSetup} folders={null} reports={null}
          onLine={() => {}} onSaved={async (line) => { await onChanged(); setOpen({ line, slot: open.slot }); }} onDelete={async (versions, whole) => { try { await deleteVersions(versions); } finally { if (whole) close(); } }} onClose={close} />
      )}
      <div className="button-row">
        {!readOnly && <button className="primary-button" type="button" onClick={() => setOpen({ line: null, slot: slotNow, teamId: null })}>New rotation</button>}
      </div>
      {draft && (
        <div className="unsaved-rotation">
          <p><strong>{draft.name}</strong> <small>New rotation, not saved yet · {dcType(draft.slot)}</small></p>
          <div className="button-row">
            <button className="ghost-button" type="button" onClick={() => setOpen({ line: null, slot: draft.slot, teamId: null, resume: true })}>Continue</button>
            <button className="ghost-button danger" type="button" onClick={() => { if (window.confirm(`Discard "${draft.name}"? It was never saved.`)) { dropDraft(DAMAGE_CHALLENGE_ID, null); setUnsaved(draftLines(DAMAGE_CHALLENGE_ID)); } }}>Discard</button>
          </div>
        </div>
      )}
      <div className="damage-controls">
        <label className="field"><span>Type</span>
          <select value={type} onChange={(e) => setType(e.target.value === "all" ? "all" : Number(e.target.value))}>
            <option value="all">All types</option>{DAMAGE_CHALLENGE.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.weaknessType}</option>)}
          </select></label>
      </div>
      <div className="rotation-bar">
        <p className="helper">Average damage of the whole run, at full investment: 180 seconds, no setup, no sync buffs at the start.</p>
        <div className="rot-legend" aria-hidden="true"><span className="center">Center</span><span className="sides">Sides</span></div>
      </div>
      <DevNote>The enemies have 83 in every stat, Trained Body 5 and Trained Mind 5, no HP limit, and take nothing from attacks that aren't supereffective, as in the Grass stage of August 2026.</DevNote>
      {!ranked.length ? <p className="empty-state">No rotations for the Damage Challenge{type === "all" ? "" : ` of ${dcType(type)}`} yet.</p> : (
        <ul className="rotation-list">
          {ranked.map(({ entry, result, damage }) => {
            const run = entry.runs[0]!, sides = isRun(result) ? result.total - result.center : 0, notes = isRun(result) ? runNotes(result, dcType(entry.slot), false) : null;
            return (
              <li key={entry.id}>
                <button type="button" className="rotation-row" onClick={() => setOpen({ line: entry.id, slot: entry.slot })}>
                  <span className="rotation-title"><strong>{entry.name}</strong>{unsaved.has(entry.id) && <span className="badge unsaved">Unsaved changes</span>}<GuestBadge name={run.guestName} /><small>{dcType(entry.slot)} weak</small></span>
                  <span className="rotation-total"><strong>{damage === undefined ? "…" : damage === null ? "?" : formatDamage(damage)}</strong><small>in all</small></span>
                  <span className="rotation-run">
                    <span className="rotation-team"><TeamPreview team={[...run.pairIds]} catalog={catalog} /></span>
                    {result && "error" in result ? <span className="rot-row-error">{result.error}</span> : (
                      <span className="rotation-figures">
                        <span className="rot-row-bar">{isRun(result) && <><span className="center" style={{ width: `${(result.center / most) * 100}%` }} /><span className="sides" style={{ width: `${(sides / most) * 100}%` }} /></>}</span>
                        {isRun(result) && <small>{formatDamage(result.center)} center · {formatDamage(sides)} on the sides · {count(usedActions(result), "action")}</small>}
                        {notes?.luck && <small>{notes.luck}</small>}
                        {notes !== null && notes.skipped > 0 && <small className="rot-bad">{count(notes.skipped, "step")} not possible here</small>}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
