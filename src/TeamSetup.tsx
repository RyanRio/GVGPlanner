// Shared setup for the engine views (Damage check, Simulator): team, member roster, per-slot pair and saved build,
// circuit, tickets and the enemy state after setup.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buildChallengeExport } from "../shared/challenge-export.mjs";
import { buildSummary, defaultBuildFor, keepBuildChoices, type MemberBuild, type OpenBuild } from "./lib/battle-builds";
import type { DamageCheckSlot, TeamGearInput } from "./lib/battle-engine";
import { needsAffectedTarget } from "./lib/battle-engine-bridge";
import { gearChoiceFor, gearChoiceText, gearTypeId } from "../shared/gear-sets.mjs";
import { fieldTeam, type TeamTemplate, type TicketCount } from "./lib/team-planning";
import type { BuildAccess } from "./lib/member-builds-data";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

const ROSTER_ONLY = "";

export interface TeamSetupProps {
  challenge: GymChallenge;
  slot: number;
  circuitCount: number;
  teams: TeamTemplate[];
  members: ImportedMember[];
  catalog: PairCatalog;
  access: BuildAccess;
  initialTeamId: string | null;
  isAdmin: boolean;
  /** Opens the build window; absent for guests, who can't read builds. */
  onOpenBuild?: OpenBuild;
}

export function useTeamSetup({ challenge, slot, circuitCount, teams, members, catalog, access, initialTeamId, isAdmin, onOpenBuild }: TeamSetupProps) {
  const attackTeams = useMemo(() => teams.filter((t) => t.slots.length === 3), [teams]);
  const [teamId, setTeamId] = useState(initialTeamId && attackTeams.some((t) => t.id === initialTeamId) ? initialTeamId : attackTeams[0]?.id ?? "");
  const team = attackTeams.find((t) => t.id === teamId) ?? null;
  const fielders = useMemo(() => (team ? members.filter((m) => fieldTeam(team, m).status === "full") : []), [team, members]);
  const [memberSlug, setMemberSlug] = useState(access.mySlug ?? "");
  const member = members.find((m) => m.id === memberSlug) ?? null;
  const [circuit, setCircuit] = useState(1);
  const [unitPosition, setUnitPosition] = useState<"center" | "sides">("center");
  const [tickets, setTickets] = useState<TicketCount>(3);
  const [defRank, setDefRank] = useState(0);
  const [spDefRank, setSpDefRank] = useState(0);
  const [rebuff, setRebuff] = useState(0);
  const [affected, setAffected] = useState(false);
  const [pairChoice, setPairChoice] = useState<string[]>([]);
  const [buildChoice, setBuildChoice] = useState<string[]>([]);

  // Default member: me if I'm on the roster, else the first member who can field the team.
  useEffect(() => {
    if (!team) return;
    if (!members.some((m) => m.id === memberSlug)) setMemberSlug(fielders[0]?.id ?? members[0]?.id ?? "");
  }, [team, fielders, members, memberSlug]);

  // Per slot: the pair the member fields (primary or alternate), and that member's default build for it.
  useEffect(() => {
    if (!team) return;
    const fit = member ? fieldTeam(team, member) : null;
    const pairs = team.slots.map((s, i) => fit?.slots[i]?.pairId ?? s.pairId);
    setPairChoice(pairs);
    setBuildChoice(pairs.map((p) => defaultBuildFor(access.builds, memberSlug || null, p)?.id ?? ROSTER_ONLY));
    // Saving a build must not reset the other slots; see below.
  }, [team, member, memberSlug]);
  const buildsBefore = useRef(access.builds);
  useEffect(() => {
    const before = buildsBefore.current;
    buildsBefore.current = access.builds;
    if (before !== access.builds) setBuildChoice((prev) => keepBuildChoices(prev, pairChoice, before, access.builds, memberSlug || null));
  }, [access.builds]);

  const doc = useMemo(() => {
    try { return buildChallengeExport({ challenge, circuitCount, exportedAt: "", source: "local" }); } catch { return null; }
  }, [challenge, circuitCount]);
  const battle = doc?.battles.find((b) => b.circuit === circuit && b.slot === slot) ?? null;
  const unit = battle?.units.find((u) => u.position === unitPosition) ?? null;
  const center = battle?.units.find((u) => u.position === "center") ?? null;
  const side = battle?.units.find((u) => u.position === "sides") ?? null;
  const ticketTable = useMemo(() => doc?.tickets ?? [], [doc]);

  const label = (pairId: string) => catalog.byId.get(pairId)?.label ?? pairId;
  const buildById = useMemo(() => new Map(access.builds.map((b) => [b.id, b])), [access.builds]);
  const slots: DamageCheckSlot[] | null = useMemo(() => {
    if (!team || pairChoice.length !== 3) return null;
    return pairChoice.map((pairId, i) => ({
      pairId, label: catalog.byId.get(pairId)?.label ?? pairId,
      roster: member?.pairs.find((p) => p.pairId === pairId) ?? null,
      build: buildChoice[i] ? buildById.get(buildChoice[i]!) ?? null : null,
    }));
  }, [team, pairChoice, buildChoice, member, buildById, catalog]);
  const enemySetup = useMemo(() => ({ defenseRank: defRank, specialDefenseRank: spDefRank, rebuffRanks: rebuff, affected }), [defRank, spDefRank, rebuff, affected]);
  // The member's gear for this team (Teams › Gear); "team's type" type gear takes the leader's weakness type.
  const leaderType = challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? null;
  const gear: TeamGearInput | undefined = useMemo(() => (team && memberSlug
    ? { choice: gearChoiceFor({ sets: access.gearSets ?? [], choices: access.teamGear ?? [], memberSlug, teamId: team.id }), attackTypeId: gearTypeId(leaderType) }
    : undefined), [team, memberSlug, access.gearSets, access.teamGear, leaderType]);

  return {
    challenge, slot, circuitCount, members, access, attackTeams, team, teamId, setTeamId, fielders, member, memberSlug, setMemberSlug,
    circuit, setCircuit, unitPosition, setUnitPosition, tickets, setTickets, defRank, setDefRank, spDefRank, setSpDefRank, rebuff, setRebuff, affected, setAffected,
    pairChoice, setPairChoice, buildChoice, setBuildChoice, battle, unit, center, side, ticketTable, label, buildById, slots, enemySetup, gear, isAdmin, onOpenBuild,
  };
}
export type TeamSetup = ReturnType<typeof useTeamSetup>;

const rankOptions = [-6, -5, -4, -3, -2, -1, 0].map((r) => <option key={r} value={r}>{r === 0 ? "0" : `−${-r}`}</option>);

export function TeamSetupControls({ setup, showUnit = true, extra }: { setup: TeamSetup; showUnit?: boolean; extra?: ReactNode }) {
  const s = setup;
  const leader = s.challenge.leaders.find((l) => l.slotNumber === s.slot);
  return (
    <>
      <div className="damage-controls">
        <label className="field"><span>Team</span>
          <select value={s.teamId} onChange={(e) => s.setTeamId(e.target.value)}>
            {s.attackTeams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.purpose !== "attack" ? ` (${t.purpose})` : ""}</option>)}
          </select></label>
        <label className="field"><span>Member's roster</span>
          <select value={s.memberSlug} onChange={(e) => s.setMemberSlug(e.target.value)}>
            {s.members.map((m) => <option key={m.id} value={m.id}>{m.displayName}{s.fielders.includes(m) ? " ✓" : ""}{m.id === s.access.mySlug ? " (you)" : ""}</option>)}
          </select></label>
        <label className="field"><span>Circuit</span>
          <select value={s.circuit} onChange={(e) => s.setCircuit(Number(e.target.value))}>
            {Array.from({ length: s.circuitCount }, (_, i) => i + 1).map((c) => <option key={c} value={c}>C{c}</option>)}
          </select></label>
        {showUnit && (
          <label className="field"><span>Enemy</span>
            <select value={s.unitPosition} onChange={(e) => s.setUnitPosition(e.target.value as "center" | "sides")}>
              <option value="center">Center</option><option value="sides">Side</option>
            </select></label>
        )}
        <label className="field"><span>Tickets</span>
          <select value={s.tickets} onChange={(e) => s.setTickets(Number(e.target.value) as TicketCount)}>
            {[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}
          </select></label>
        <label className="field"><span>Def rank</span>
          <select value={s.defRank} onChange={(e) => s.setDefRank(Number(e.target.value))}>{rankOptions}</select></label>
        <label className="field"><span>Sp. Def rank</span>
          <select value={s.spDefRank} onChange={(e) => s.setSpDefRank(Number(e.target.value))}>{rankOptions}</select></label>
        <label className="field"><span>{leader?.weaknessType ?? "Type"} rebuff</span>
          <select value={s.rebuff} onChange={(e) => s.setRebuff(Number(e.target.value))}>{[0, 1, 2, 3].map((r) => <option key={r} value={r}>{r ? `−${r}` : "none"}</option>)}</select></label>
        {needsAffectedTarget(s.battle?.rule) && (
          <label className="field"><span>Status / interference</span>
            <select value={s.affected ? "1" : "0"} onChange={(e) => s.setAffected(e.target.value === "1")}>
              <option value="0">None</option><option value="1">Affected</option>
            </select></label>
        )}
        {extra}
      </div>
      {s.battle?.rule && <p className="helper">Battle rule: {s.battle.rule}.</p>}
      <p className="helper">Enemy ranks and rebuff are the state after setup, as you expect it; nothing is assumed.</p>
      {s.gear && <p className="helper">Gear: {gearChoiceText(s.gear.choice)}. Choose a member's gear per team in the Gear tab.</p>}
      <SlotPickers setup={s} />
    </>
  );
}

function SlotPickers({ setup: s }: { setup: TeamSetup }) {
  if (!s.team) return null;
  const memberName = (slug: string | null) => (slug ? s.members.find((m) => m.id === slug)?.displayName ?? slug : "Gym");
  return (
    <div className="damage-slots">
      {s.team.slots.map((slot, i) => {
        const pairId = s.pairChoice[i] ?? slot.pairId;
        const owned = s.member?.pairs.find((p) => p.pairId === pairId);
        const options = s.access.builds.filter((b) => b.pairId === pairId);
        const chosen = s.buildChoice[i] ? s.buildById.get(s.buildChoice[i]!) : undefined;
        return (
          <div key={i} className="damage-slot">
            {slot.alternates.length > 0 && (
              <label className="field"><span>Pair {i + 1}</span>
                <select value={pairId} onChange={(e) => {
                  const next = [...s.pairChoice]; next[i] = e.target.value; s.setPairChoice(next);
                  const nb = [...s.buildChoice]; nb[i] = defaultBuildFor(s.access.builds, s.memberSlug || null, e.target.value)?.id ?? ROSTER_ONLY; s.setBuildChoice(nb);
                }}>
                  {[slot.pairId, ...slot.alternates].map((p) => <option key={p} value={p}>{s.label(p)}</option>)}
                </select></label>
            )}
            <strong>{s.label(pairId)}</strong>
            <small className={owned ? "" : "warning"}>{owned ? `Roster: move level ${owned.syncLevel}${owned.isEx ? " EX" : ""}` : `Not on ${s.member?.displayName ?? "this member"}'s roster`}</small>
            <label className="field"><span>Build</span>
              <select value={s.buildChoice[i] ?? ROSTER_ONLY} onChange={(e) => { const next = [...s.buildChoice]; next[i] = e.target.value; s.setBuildChoice(next); }}>
                <option value={ROSTER_ONLY}>Roster only (no saved build)</option>
                {options.map((b) => <option key={b.id} value={b.id}>{memberName(b.memberSlug)}: {b.name}{b.isDefault ? " ★" : ""}</option>)}
              </select></label>
            {chosen && <small>{buildSummary(chosen)}</small>}
            {s.onOpenBuild ? <SlotBuildButtons setup={s} pairId={pairId} chosen={chosen} builds={options} onSaved={(b) => {
              s.setBuildChoice((prev) => prev.map((id, j) => (j === i ? b.id : id)));
            }} /> : <small className="muted-text">Guests can't see saved builds</small>}
          </div>
        );
      })}
    </div>
  );
}

/** Add or change the slot's build without leaving the setup; a saved build is picked for the slot. */
function SlotBuildButtons({ setup: { access, isAdmin, onOpenBuild }, pairId, chosen, builds, onSaved }: {
  setup: TeamSetup; pairId: string; chosen: MemberBuild | undefined; builds: MemberBuild[]; onSaved: (build: MemberBuild) => void;
}) {
  const open = (start: "list" | "gym" | "mine" | MemberBuild) => onOpenBuild!({ pairId, start, onSaved });
  const canEdit = chosen && (isAdmin || (chosen.memberSlug !== null && chosen.memberSlug === access.mySlug));
  if (!builds.length && !isAdmin && !access.mySlug) return <small className="muted-text">No saved builds yet</small>;
  return (
    <div className="button-row">
      {canEdit && <button className="ghost-button" type="button" onClick={() => open(chosen)}>Edit build</button>}
      {isAdmin && <button className="ghost-button" type="button" onClick={() => open("gym")}>New gym build</button>}
      {!isAdmin && access.mySlug && <button className="ghost-button" type="button" onClick={() => open("mine")}>New build</button>}
      {builds.length > 0 && <button className="ghost-button" type="button" onClick={() => open("list")}>All builds ({builds.length})</button>}
    </div>
  );
}

/** Modelled enemy protections and which of the team's pairs get past each. */
export function ProtectionList({ protections }: { protections: Array<{ text: string; modelled: string; protection?: string; bypassedBy: string[] }> }) {
  if (!protections.length) return null;
  return (
    <div className="protection-list">
      <strong>Enemy passives and battle rules modelled</strong>
      <ul>
        {protections.map((p) => (
          <li key={p.text}>
            {p.text}: {p.modelled}
            {p.protection && <> — {p.bypassedBy.length ? <span className="ok-text">bypassed by {p.bypassedBy.join(", ")}</span> : <span className="muted-text">no pair on this team bypasses it</span>}</>}
          </li>
        ))}
      </ul>
    </div>
  );
}
