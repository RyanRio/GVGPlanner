// Shared setup for the engine views (Damage check, new rotations): team, member roster, per-slot pair and saved build,
// circuit, tickets and the enemy state after setup.
import { nameWithGuest } from "../shared/guest-tag.mjs";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buildChallengeExport } from "../shared/challenge-export.mjs";
import { buildSummary, defaultBuildFor, hasGear, keepBuildChoices, type MemberBuild, type OpenBuild } from "./lib/battle-builds";
import { loadBattleKit, type DamageCheckSlot, type TeamGearInput } from "./lib/battle-engine";
import { DAMAGE_CHALLENGE_EXPORT, isDamageChallenge } from "./lib/damage-challenge";
import { setTeamGear } from "./lib/gear-sets-data";
import { LOWEST_STAT_RANK, MOST_REBUFF_RANKS, setupEffects, type SetupEffect } from "./lib/setup-effects";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { shortLabel } from "./lib/pair-label";
import { AddToRoster } from "./AddToRoster";
import { NO_PARAMETER, parameterChoices, parameterName, parameterOf, ruleWith } from "./lib/battle-parameters";
import { needsAffectedTarget } from "./lib/battle-engine-bridge";
import { gearChoiceText, gearMisfits, gearTypeId, gearTypeName, teamGearChoice, type GearSet } from "../shared/gear-sets.mjs";
import { fieldTeam, type TeamTemplate, type TicketCount } from "./lib/team-planning";
import type { BuildAccess } from "./lib/member-builds-data";
import { useDeveloperMode } from "./lib/settings";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

const ROSTER_ONLY = "";

export interface TeamSetupProps {
  challenge: GymChallenge;
  slot: number;
  /** Shared with Battle Plan's selected battle. */
  circuit: number;
  onCircuit: (circuit: number) => void;
  circuitCount: number;
  teams: TeamTemplate[];
  members: ImportedMember[];
  catalog: PairCatalog;
  access: BuildAccess;
  initialTeamId: string | null;
  initialMemberId?: string | null;
  /** Nobody's roster: every pair at full investment with a gym build, or one of a player's. */
  fullInvestment?: boolean;
  isAdmin: boolean;
  /** Opens the build window; absent for guests, who can't read builds. */
  onOpenBuild?: OpenBuild;
  typeCatalog: TypePairEntry[];
  /** Reload builds and gear after a change made here. */
  onBuildsChanged: () => Promise<void>;
  onRosterChanged: () => Promise<void>;
}

export function useTeamSetup({ challenge, slot, circuit, onCircuit, circuitCount, teams, members, catalog, access, initialTeamId, initialMemberId, fullInvestment = false, isAdmin, onOpenBuild, typeCatalog, onBuildsChanged, onRosterChanged }: TeamSetupProps) {
  const attackTeams = useMemo(() => teams.filter((t) => t.slots.length === 3), [teams]);
  const [teamId, setTeamId] = useState(initialTeamId && attackTeams.some((t) => t.id === initialTeamId) ? initialTeamId : attackTeams[0]?.id ?? "");
  const team = attackTeams.find((t) => t.id === teamId) ?? null;
  const fielders = useMemo(() => (team ? members.filter((m) => fieldTeam(team, m).status === "full") : []), [team, members]);
  const [memberSlug, setMemberSlug] = useState(fullInvestment ? "" : initialMemberId ?? access.mySlug ?? "");
  const member = members.find((m) => m.id === memberSlug) ?? null;
  const [unitPosition, setUnitPosition] = useState<"center" | "sides">("center");
  const [tickets, setTickets] = useState<TicketCount>(3);
  const [defRank, setDefRank] = useState(0);
  const [spDefRank, setSpDefRank] = useState(0);
  const [rebuff, setRebuff] = useState(0);
  const [affected, setAffected] = useState(false);
  const [cheer, setCheer] = useState(false);
  /** "" = the battle's own. */
  const [parameter, setParameter] = useState("");
  const setupTeams = useMemo(() => teams.filter((t) => t.purpose === "setup" && t.slots.length > 0), [teams]);
  const [setupTeamId, setSetupTeamId] = useState("");
  const [pairChoice, setPairChoice] = useState<string[]>([]);
  const [buildChoice, setBuildChoice] = useState<string[]>([]);

  // Default member: me if I'm on the roster, else the first member who can field the team.
  useEffect(() => {
    if (!team || fullInvestment) return;
    if (!members.some((m) => m.id === memberSlug)) setMemberSlug(fielders[0]?.id ?? members[0]?.id ?? "");
  }, [team, fielders, members, memberSlug]);

  // Per slot: the pair the member fields (primary or alternate), and that member's default build for it. Keyed by the
  // pairs, so reloading rosters or builds doesn't undo what was picked.
  const fielded = useMemo(() => {
    const fit = team && member ? fieldTeam(team, member) : null;
    return team ? team.slots.map((s, i) => fit?.slots[i]?.pairId ?? s.pairId) : [];
  }, [team, member]);
  const fieldedKey = fielded.join();
  useEffect(() => {
    if (!team) return;
    setPairChoice(fielded);
    setBuildChoice(fielded.map((p) => defaultBuildFor(access.builds, memberSlug || null, p)?.id ?? ROSTER_ONLY));
  }, [team?.id, memberSlug, fieldedKey]);
  const buildsBefore = useRef(access.builds);
  useEffect(() => {
    const before = buildsBefore.current;
    buildsBefore.current = access.builds;
    if (before !== access.builds) setBuildChoice((prev) => keepBuildChoices(prev, pairChoice, before, access.builds, memberSlug || null));
  }, [access.builds]);

  const doc = useMemo(() => {
    if (isDamageChallenge(challenge)) return DAMAGE_CHALLENGE_EXPORT;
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
      build: buildChoice[i] ? buildById.get(buildChoice[i]!) ?? null : null, owner: member?.displayName,
    }));
  }, [team, pairChoice, buildChoice, member, buildById, catalog]);
  const enemySetup = useMemo(() => ({ defenseRank: defRank, specialDefenseRank: spDefRank, rebuffRanks: rebuff, affected, ...(cheer ? { cheer } : {}), ...(parameter ? { parameter } : {}) }), [defRank, spDefRank, rebuff, affected, cheer, parameter]);
  const parameters = useMemo(() => parameterChoices(doc?.battles ?? []), [doc]);
  const rule = ruleWith(battle?.rule, parameter || undefined);
  // The member's gear for this team (Builds & Damage › Gear); "team's type" type gear takes the leader's weakness type.
  const weaknessType = challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "";
  const setupTeam = setupTeams.find((t) => t.id === setupTeamId) ?? null;
  const effects = useMemo(() => (setupTeam ? setupEffects(setupTeam, weaknessType, catalog.byId, typeCatalog) : null), [setupTeam, weaknessType, catalog, typeCatalog]);
  function chooseSetupTeam(id: string) {
    setSetupTeamId(id);
    const chosen = setupTeams.find((t) => t.id === id);
    const e = chosen ? setupEffects(chosen, weaknessType, catalog.byId, typeCatalog) : null;
    setDefRank(e?.defense.pairIds.length ? LOWEST_STAT_RANK : 0);
    setSpDefRank(e?.specialDefense.pairIds.length ? LOWEST_STAT_RANK : 0);
    setRebuff(e?.rebuff.pairIds.length ? MOST_REBUFF_RANKS : 0);
    setAffected(Boolean(e?.affected.pairIds.length));
  }
  const leaderType = challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? null;
  const manualNumbers = Boolean(slots?.some((s) => s.build && hasGear(s.build.gear)));
  const gear: TeamGearInput | undefined = useMemo(() => (team && memberSlug
    ? { choice: teamGearChoice({ team, sets: access.gearSets ?? [], choices: access.teamGear ?? [], memberSlug, manualNumbers, leaderTypeId: gearTypeId(leaderType),
        pairTypeId: (id) => gearTypeId(catalog.byId.get(id)?.type) }), attackTypeId: gearTypeId(leaderType) }
    : undefined), [team, memberSlug, access.gearSets, access.teamGear, leaderType, manualNumbers, catalog]);

  return {
    challenge, slot, circuitCount, members, access, fullInvestment, attackTeams, team, teamId, setTeamId, fielders, member, memberSlug, setMemberSlug,
    circuit, setCircuit: onCircuit, unitPosition, setUnitPosition, tickets, setTickets, defRank, setDefRank, spDefRank, setSpDefRank, rebuff, setRebuff, affected, setAffected, cheer, setCheer, parameter, setParameter, parameters, rule,
    pairChoice, setPairChoice, buildChoice, setBuildChoice, battle, unit, center, side, ticketTable, label, buildById, slots, enemySetup, gear, isAdmin, onOpenBuild, onBuildsChanged, onRosterChanged, catalog, weaknessType,
    setupTeams, setupTeam, effects, chooseSetupTeam,
  };
}
export type TeamSetup = ReturnType<typeof useTeamSetup>;

/** The battle's own parameter first, then those to choose from. */
export function ParameterOptions({ rule, choices }: { rule: string | null; choices: readonly string[] }) {
  const own = parameterOf(rule);
  return <><option value="">{own ? `As in the battle: ${parameterName(own)}` : "As in the battle: none known"}</option>
    {choices.map((p) => <option key={p} value={p}>{parameterName(p)}</option>)}{own && <option value={NO_PARAMETER}>{parameterName(NO_PARAMETER)}</option>}</>;
}

const rankOptions = [-6, -5, -4, -3, -2, -1, 0].map((r) => <option key={r} value={r}>{r === 0 ? "0" : `−${-r}`}</option>);

export function TeamSetupControls({ setup, showUnit = true, prepared = false, extra }: {
  setup: TeamSetup; showUnit?: boolean; /** Everything is prepared: no enemy state to enter, and players are picked from the ranking (PlayerRanking.tsx). */ prepared?: boolean; extra?: ReactNode;
}) {
  const s = setup;
  const developer = useDeveloperMode();
  const leader = s.challenge.leaders.find((l) => l.slotNumber === s.slot);
  return (
    <>
      <div className={`damage-controls ${prepared ? "prepared" : ""}`}>
        <label className="field"><span>Team</span>
          <select value={s.teamId} onChange={(e) => s.setTeamId(e.target.value)}>
            {s.attackTeams.map((t) => <option key={t.id} value={t.id}>{nameWithGuest(t)}{t.purpose !== "attack" ? ` (${t.purpose})` : ""}</option>)}
          </select></label>
        {!prepared && !s.fullInvestment && (
          <label className="field"><span>Member's roster</span>
            <select value={s.memberSlug} onChange={(e) => s.setMemberSlug(e.target.value)}>
              {s.members.map((m) => <option key={m.id} value={m.id}>{m.displayName}{s.fielders.includes(m) ? " ✓" : ""}{m.id === s.access.mySlug ? " (you)" : ""}</option>)}
            </select></label>
        )}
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
        <label className="field"><span>{prepared ? "Tickets (recorded runs)" : "Tickets"}</span>
          <select value={s.tickets} onChange={(e) => s.setTickets(Number(e.target.value) as TicketCount)}>
            {[1, 2, 3].map((t) => <option key={t} value={t}>{t}</option>)}
          </select></label>
        {!prepared && s.setupTeams.length > 0 && (
          <label className="field"><span>After setup team</span>
            <select value={s.setupTeam?.id ?? ""} onChange={(e) => s.chooseSetupTeam(e.target.value)}>
              <option value="">None</option>
              {s.setupTeams.map((t) => <option key={t.id} value={t.id}>{nameWithGuest(t)}</option>)}
            </select></label>
        )}
        {!prepared && (
          <>
            <label className="field parameter-field"><span>Parameter</span>
              <select value={s.parameter} onChange={(e) => s.setParameter(e.target.value)}><ParameterOptions rule={s.battle?.rule ?? null} choices={s.parameters} /></select></label>
            <label className="field"><span>Def rank</span>
              <select value={s.defRank} onChange={(e) => s.setDefRank(Number(e.target.value))}>{rankOptions}</select></label>
            <label className="field"><span>Sp. Def rank</span>
              <select value={s.spDefRank} onChange={(e) => s.setSpDefRank(Number(e.target.value))}>{rankOptions}</select></label>
            <label className="field"><span>{leader?.weaknessType ?? "Type"} rebuff</span>
              <select value={s.rebuff} onChange={(e) => s.setRebuff(Number(e.target.value))}>{[0, 1, 2, 3].map((r) => <option key={r} value={r}>{r ? `−${r}` : "none"}</option>)}</select></label>
            <label className="field"><span>Cheer</span>
              <select value={s.cheer ? "1" : "0"} onChange={(e) => s.setCheer(e.target.value === "1")}><option value="0">none</option><option value="1">+50% power</option></select></label>
          </>
        )}
        {!prepared && needsAffectedTarget(s.rule) && (
          <label className="field"><span>Status / interference</span>
            <select value={s.affected ? "1" : "0"} onChange={(e) => s.setAffected(e.target.value === "1")}>
              <option value="0">None</option><option value="1">Affected</option>
            </select></label>
        )}
        {extra}
      </div>
      {s.rule && !/^no rules?$/i.test(s.rule) && <p className="helper">Battle rule: {s.rule}.</p>}
      {!prepared && (s.setupTeam && s.effects ? <SetupNote setup={s} /> : developer && <p className="helper">Enemy ranks and rebuff are the state after setup, as you expect it; nothing is assumed.</p>)}
      {!prepared && <PlayerSetup setup={s} />}
    </>
  );
}

/** The chosen player's gear, pairs and builds. */
export function PlayerSetup({ setup: s }: { setup: TeamSetup }) {
  const developer = useDeveloperMode();
  return (
    <>
      {s.gear && <p className="helper">{developer || s.gear.choice.kind !== "set" ? `Gear: ${gearChoiceText(s.gear.choice)}.` : `Gear: ${s.gear.choice.set.name}${s.gear.choice.via === "gym" ? " (gym default)" : ""}`}</p>}
      <GearWarning setup={s} />
      <SlotPickers setup={s} />
    </>
  );
}

/** What the chosen setup team filled in, and what that rests on. */
function SetupNote({ setup: { setupTeam, effects, catalog, weaknessType, rule } }: { setup: TeamSetup }) {
  const developer = useDeveloperMode();
  if (!setupTeam || !effects) return null;
  const names = (e: SetupEffect) => e.pairIds.map((id) => shortLabel(catalog.byId.get(id), id)).join(", ");
  const part = (what: string, e: SetupEffect, stat = false) => (e.pairIds.length ? [`${what} (${names(e)}${stat && !e.allOpponents ? ", one opponent at a time" : ""})`] : []);
  const parts = [
    ...part(`Def ${LOWEST_STAT_RANK}`.replace("-", "−"), effects.defense, true), ...part(`Sp. Def ${LOWEST_STAT_RANK}`.replace("-", "−"), effects.specialDefense, true),
    ...part(`${weaknessType} rebuff −${MOST_REBUFF_RANKS}`, effects.rebuff), ...(needsAffectedTarget(rule) ? part("status or interference", effects.affected) : []),
  ];
  return (
    <p className="helper">
      {parts.length && !developer ? <>Filled in the most {setupTeam.name} can do. Change the values if your setup leaves less.</>
        : parts.length ? <>Filled in the lowest ranks for what {setupTeam.name} can cause: {parts.join("; ")}. A real run may leave less, so change the values to match what your setup leaves.</>
        : <>{setupTeam.name}'s pairs have no tags for lowering Def, Sp. Def or {weaknessType} rebuff, so nothing was filled in.</>}
    </p>
  );
}

/** Warns when the member's gear set doesn't suit the team, and offers their sets that do. */
function GearWarning({ setup: s }: { setup: TeamSetup }) {
  const [loaded, setLoaded] = useState<{ key: string; pairs: { typeId: number; themeIds?: number[] }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choice = s.gear?.choice;
  const set = choice?.kind === "set" ? choice.set : null;
  const own = (s.access.gearSets ?? []).filter((g) => g.memberSlug === s.memberSlug);
  const key = s.pairChoice.join();
  useEffect(() => {
    if (!set || !key) return;
    let stale = false;
    loadBattleKit().then((kit) => {
      const walk = kit.crosswalk(key.split(","));
      const pairs = key.split(",").map((id) => kit.index.find((p) => p.id === walk.byGvgId.get(id)));
      if (!stale && pairs.every((p) => p !== undefined)) setLoaded({ key, pairs });
    }).catch(() => { /* the damage check itself reports missing battle data */ });
    return () => { stale = true; };
  }, [set, key]);
  if (!set || !s.team || loaded?.key !== key) return null;
  const misfits = (g: GearSet) => gearMisfits(g, loaded.pairs);
  const problems = misfits(set);
  if (!problems.length) return null;
  // One reason per type or missing theme, naming every piece it applies to.
  const pieces = (match: (p: (typeof problems)[number]) => boolean) => problems.filter(match).map((p) => p.slot).join(" and ");
  const reasons = [
    ...[...new Set(problems.flatMap((p) => p.typeId ?? []))].map((id) => `no pair here is ${gearTypeName(id)} type, so its type gear (${pieces((p) => p.typeId === id)}) gives only half its stats`),
    ...problems.filter((p) => p.reason === "theme").map((p) => `no pair here has the ${p.slot}'s themes, so it does nothing`),
  ];
  const better = own.filter((g) => g.id !== set.id && misfits(g).length === 0);
  const canWrite = s.isAdmin || s.memberSlug === s.access.mySlug;
  const use = async (g: GearSet) => {
    setBusy(true);
    try { await setTeamGear(s.memberSlug, s.team!.id, g.id, s.access.memberIds); await s.onBuildsChanged(); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e)); } finally { setBusy(false); }
  };
  return (
    <div className="gear-warning">
      <p className="warning">
        "{set.name}" doesn't fully suit this team: {reasons.join("; ")}.
        {!better.length && ` ${s.member?.displayName ?? "This member"} has no other set that suits it better.`}
      </p>
      {canWrite && better.length > 0 && (
        <div className="button-row">{better.map((g) => <button key={g.id} type="button" className="ghost-button" disabled={busy} onClick={() => void use(g)}>Use "{g.name}" for this team</button>)}</div>
      )}
      {error && <p className="warning" role="alert">{error}</p>}
    </div>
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
        // The gym's first. A player's build works for everyone here: at full investment only its grid, lucky skill and gear count.
        const options = s.access.builds.filter((b) => b.pairId === pairId).sort((a, b) => Number(a.memberSlug !== null) - Number(b.memberSlug !== null));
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
            {!s.fullInvestment && <small className={owned ? "" : "warning"}>{owned ? `Roster: move level ${owned.syncLevel}${owned.isEx ? " EX" : ""}` : `Not on ${s.member?.displayName ?? "this member"}'s roster`}</small>}
            {!owned && s.member && s.onOpenBuild && (s.isAdmin || s.member.id === s.access.mySlug) && s.catalog.byId.has(pairId) && (
              <AddToRoster key={`${s.member.id}:${pairId}`} pair={s.catalog.byId.get(pairId)!} member={s.member} memberId={s.access.memberIds.get(s.member.id)} onAdded={s.onRosterChanged} />
            )}
            <label className="field"><span>Build</span>
              <select value={s.buildChoice[i] ?? ROSTER_ONLY} onChange={(e) => { const next = [...s.buildChoice]; next[i] = e.target.value; s.setBuildChoice(next); }}>
                <option value={ROSTER_ONLY}>{s.fullInvestment ? "No grid" : "Roster only (no saved build)"}</option>
                {options.map((b) => <option key={b.id} value={b.id}>{memberName(b.memberSlug)}: {b.name}{b.isDefault ? " ★" : ""}</option>)}
              </select></label>
            {chosen && !s.fullInvestment && <small>{buildSummary(chosen)}</small>}
            {s.onOpenBuild ? <SlotBuildButtons setup={s} pairId={pairId} chosen={chosen} builds={options} onSaved={(b) => {
              s.setBuildChoice((prev) => prev.map((id, j) => (j === i ? b.id : id)));
            }} /> : !s.fullInvestment && <small className="muted-text">Guests only see the gym's builds</small>}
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
  const developer = useDeveloperMode();
  if (!protections.length) return null;
  return (
    <details className="protection-list" open={developer}>
      <summary>Enemy passives and battle rules ({protections.length})</summary>
      <ul>
        {protections.map((p) => (
          <li key={p.text}>
            {p.text}: {p.modelled}
            {p.protection && <> — {p.bypassedBy.length ? <span className="ok-text">bypassed by {p.bypassedBy.join(", ")}</span> : <span className="muted-text">no pair on this team bypasses it</span>}</>}
          </li>
        ))}
      </ul>
    </details>
  );
}
