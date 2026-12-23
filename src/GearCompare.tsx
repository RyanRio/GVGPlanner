// Compare two gear sets on a team (Builds & Damage › Gear and the Discord Activity's Gear tab): which one hits harder, per attack,
// with buddy moves shown on their own. The figures come from BattlePlanner's engine (src/lib/gear-compare.ts).
import { useEffect, useMemo, useState } from "react";
import type { EngineGearCatalog, EngineGearPiece, EngineGearSlot, EngineResolvedGear } from "@battleplanner/engine";
import {
  GEAR_SLOTS, GEAR_TYPE_NAMES, emptyGearSlots, gearSetLines, gearSetProblems, gearStatLabel, gearTypeId, gymGearSet, newGearSet, resolvedGearText, teamAttackTypeId,
  type GearSet, type GearSlots,
} from "../shared/gear-sets.mjs";
import { fieldTeam } from "../shared/team-fielding.mjs";
import { GearSlotEditor } from "./GearSlotEditor";
import type { GearTeam } from "./GearManager";
import { defaultBuildFor, type MemberBuild } from "./lib/battle-builds";
import type { BattleKit } from "./lib/battle-engine";
import {
  DEFAULT_SITUATION, GROUP_LABELS, MAXED_TEXT, TARGET_CONDITIONS, WEATHERS, compareGear, groundOptions, verdict, winnerOf,
  type GearCompareRow, type GearComparison, type GearSituation, type UserCondition,
} from "./lib/gear-compare";
import type { ImportedPair } from "./types";

const TYPE_GEAR = "type", NO_GEAR = "none", GYM_MOVES = "gym-moves", GYM_SYNC = "gym-sync", OWN_PAIRS = "";
const typeGear = (): GearSlots => ({ Bandana: { kind: "type", typeId: null }, Bracelet: { kind: "type", typeId: null }, Pin: { kind: "type", typeId: null } });

interface Side { source: string; slots: GearSlots; edited: boolean }
type SideKey = "a" | "b";
const SIDE_NAMES: Record<SideKey, string> = { a: "Gear A", b: "Gear B" };

interface Props {
  kit: BattleKit;
  gc: EngineGearCatalog;
  memberSlug: string;
  memberName: string;
  sets: GearSet[];
  /** Saved teams of three pairs. */
  teams: GearTeam[];
  roster: ImportedPair[];
  builds: MemberBuild[];
  label: (pairId: string) => string;
  leaderType: string | null;
  /** Null = this viewer can't save gear for the member. */
  onSave: ((set: GearSet) => Promise<void>) | null;
}

export default function GearCompare({ kit, gc, memberSlug, memberName, sets, teams, roster, builds, label, leaderType, onSave }: Props) {
  const slotsOf = (source: string): GearSlots => (source === GYM_MOVES || source === GYM_SYNC
    ? structuredClone(gymGearSet(attackTypeId, source === GYM_SYNC ? "sync" : "moves")?.slots ?? emptyGearSlots())
    : source === TYPE_GEAR ? typeGear() : source === NO_GEAR ? emptyGearSlots()
    : structuredClone({ ...emptyGearSlots(), ...sets.find((s) => s.id === source)?.slots }));
  const pick = (source: string): Side => ({ source, slots: slotsOf(source), edited: false });
  const [sides, setSides] = useState<Record<SideKey, Side>>(() => {
    const first = sets.find((s) => s.isDefault) ?? sets[0];
    const second = sets.find((s) => s.id !== first?.id);
    // One saved set: compare it with maxed type gear. None: type gear on both sides, ready to edit B.
    return first ? { a: pick(second ? first.id : TYPE_GEAR), b: pick(second?.id ?? first.id) } : { a: pick(TYPE_GEAR), b: pick(TYPE_GEAR) };
  });
  const [teamId, setTeamId] = useState(() => (teams.find((t) => leaderType && t.types.includes(leaderType)) ?? teams[0])?.id ?? OWN_PAIRS);
  const team = teams.find((t) => t.id === teamId) ?? null;
  const [ownPairs, setOwnPairs] = useState<string[]>(["", "", ""]);
  const [situation, setSituation] = useState<GearSituation>(DEFAULT_SITUATION);
  const change = (patch: Partial<GearSituation>) => setSituation((s) => ({ ...s, ...patch }));

  const pairIds = useMemo(() => {
    if (!team) return ownPairs;
    const fit = fieldTeam(team, { pairs: roster });
    return team.slots.map((s, i) => fit.slots[i]?.pairId ?? s.pairId);
  }, [team, ownPairs, roster]);
  const slots = useMemo(() => pairIds.map((pairId) => ({
    pairId, label: label(pairId), roster: roster.find((p) => p.pairId === pairId) ?? null, build: defaultBuildFor(builds, memberSlug || null, pairId),
  })), [pairIds, roster, builds, memberSlug]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstPairType = useMemo(() => {
    const id = kit.crosswalk([pairIds[0] ?? ""]).byGvgId.get(pairIds[0] ?? "");
    return kit.index.find((p) => p.id === id)?.typeId ?? null;
  }, [kit, pairIds]);
  const attackTypeId = situation.attackTypeId ?? teamAttackTypeId(team) ?? (team ? gearTypeId(leaderType) : null) ?? firstPairType;

  // An unedited gym default follows the type the team attacks with.
  useEffect(() => {
    setSides((prev) => {
      const follow = (s: Side) => (!s.edited && (s.source === GYM_MOVES || s.source === GYM_SYNC) ? pick(s.source) : s);
      return { a: follow(prev.a), b: follow(prev.b) };
    });
  }, [attackTypeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const setProblems = (s: Side) => [...gearSetProblems({ ...newGearSet(memberSlug), slots: s.slots }),
    ...kit.engine.teamGearSetProblems(gc, s.slots as Record<EngineGearSlot, EngineGearPiece | null>)].filter((t, i, all) => all.indexOf(t) === i);
  const problems = { a: setProblems(sides.a), b: setProblems(sides.b) };
  const ready = pairIds.every(Boolean) && new Set(pairIds).size === 3 && !problems.a.length && !problems.b.length;

  const [result, setResult] = useState<GearComparison | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!ready) return;
    let stale = false;
    compareGear({ slots, a: sides.a.slots, b: sides.b.slots, situation: { ...situation, attackTypeId }, kit })
      .then((r) => { if (!stale) { setResult(r); setError(""); } })
      .catch((e) => { if (!stale) { setResult(null); setError(e instanceof Error ? e.message : String(e)); } });
    return () => { stale = true; };
  }, [ready, slots, sides, situation, attackTypeId, kit]);

  const pairOptions = useMemo(() => [...roster].sort((x, y) => x.label.localeCompare(y.label)), [roster]);
  const updateSide = (key: SideKey, next: Side) => setSides((prev) => ({ ...prev, [key]: next }));

  return (
    <section className="gear-compare">
      <h3>Compare gear</h3>
      <p className="helper">
        Damage of every attack with each set, from {memberName}'s roster, builds and grids. Change a piece on either side to try a roll before you use it; nothing is saved until you press Save.
      </p>
      <div className="gear-compare-controls">
        <label className="field wide"><span>Team</span>
          <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            <option value={OWN_PAIRS}>Pick three pairs…</option>
          </select></label>
        <label className="field"><span>Weak to</span>
          <select value={attackTypeId ?? ""} onChange={(e) => change({ attackTypeId: Number(e.target.value) || null })}>
            {attackTypeId === null && <option value="">Choose a type</option>}
            {GEAR_TYPE_NAMES.map((t, i) => <option key={t} value={i + 1}>{t}</option>)}
          </select></label>
        <label className="field"><span>Moment</span>
          <select value={situation.maxed ? "max" : "start"} title={`Everything maxed: ${MAXED_TEXT}`} onChange={(e) => change({ maxed: e.target.value === "max" })}>
            <option value="max">Everything maxed</option><option value="start">Battle start</option>
          </select></label>
        <label className="field"><span>Critical hits</span>
          <select value={situation.critical ? "1" : "0"} onChange={(e) => change({ critical: e.target.value === "1" })}><option value="1">Yes</option><option value="0">No</option></select></label>
        <label className="field"><span>Opponent is</span>
          <select value={situation.targetCondition} onChange={(e) => change({ targetCondition: e.target.value })}>
            <option value="">Not affected</option>{TARGET_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></label>
        <label className="field"><span>Weather</span>
          <select value={situation.weather} onChange={(e) => change({ weather: e.target.value })}>
            <option value="">As the team starts</option>{WEATHERS.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select></label>
        <label className="field"><span>Terrain or zone</span>
          <select value={situation.ground} onChange={(e) => change({ ground: e.target.value })}>
            <option value="">As the team starts</option>{groundOptions(kit, GEAR_TYPE_NAMES).map((g) => <option key={g} value={g}>{g}</option>)}
          </select></label>
        <label className="field"><span>Your pairs</span>
          <select value={situation.user} onChange={(e) => change({ user: e.target.value as UserCondition })}>
            <option value="full">Full HP</option><option value="half">Half HP</option><option value="pinch">In a pinch</option><option value="status">Status condition</option>
          </select></label>
      </div>
      {!team && (
        <div className="gear-compare-controls">
          {ownPairs.map((id, i) => (
            <label key={i} className="field"><span>Pair {i + 1}</span>
              <select value={id} onChange={(e) => setOwnPairs((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}>
                <option value="">Choose a pair</option>
                {pairOptions.map((p) => <option key={p.pairId} value={p.pairId} disabled={ownPairs.some((o, j) => j !== i && o === p.pairId)}>{p.label}</option>)}
              </select></label>
          ))}
        </div>
      )}

      <div className="gear-compare-sides">
        {(["a", "b"] as const).map((key) => (
          <SidePanel key={key} name={SIDE_NAMES[key]} side={sides[key]} sets={sets} kit={kit} gc={gc} problems={problems[key]} memberSlug={memberSlug}
            onPick={(source) => updateSide(key, pick(source))}
            onEdit={(next) => updateSide(key, { ...sides[key], slots: next, edited: true })}
            onSave={onSave && (async (set) => { await onSave(set); updateSide(key, { source: set.id, slots: set.slots, edited: false }); })} />
        ))}
      </div>

      {error && <p className="warning" role="alert">{error}</p>}
      {!pairIds.every(Boolean) && <p className="empty-state">Choose three pairs to see the comparison.</p>}
      {ready && !result && !error && <p className="helper">Calculating…</p>}
      {ready && result && <Results result={result} kit={kit} />}
    </section>
  );
}

function SidePanel({ name, side, sets, kit, gc, problems, memberSlug, onPick, onEdit, onSave }: {
  name: string; side: Side; sets: GearSet[]; kit: BattleKit; gc: EngineGearCatalog; problems: string[]; memberSlug: string;
  onPick: (source: string) => void; onEdit: (slots: GearSlots) => void; onSave: ((set: GearSet) => Promise<void>) | null;
}) {
  const saved = sets.find((s) => s.id === side.source);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(set: GearSet) {
    if (!onSave) return;
    setBusy(true);
    try { await onSave(set); setNewName(""); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <div className="gear-side">
      <label className="field"><span>{name}</span>
        <select value={side.source} onChange={(e) => onPick(e.target.value)}>
          {sets.map((s) => <option key={s.id} value={s.id}>{s.isDefault ? "★ " : ""}{s.name}</option>)}
          <option value={GYM_MOVES}>Gym default: moves ↑ 30%</option>
          <option value={GYM_SYNC}>Gym default: sync moves ↑ 30%</option>
          <option value={TYPE_GEAR}>3★ type gear of the team's type</option>
          <option value={NO_GEAR}>No gear</option>
        </select></label>
      <ul className="gear-lines">{gearSetLines({ slots: side.slots }, gc).map((line) => <li key={line}>{line}</li>)}</ul>
      <details>
        <summary>Change pieces{side.edited ? " (changed, not saved)" : ""}</summary>
        <div className="gear-slots">
          {GEAR_SLOTS.map((slot) => <GearSlotEditor key={`${side.source}-${slot}`} slot={slot} piece={side.slots[slot]} kit={kit} gc={gc} onChange={(p) => onEdit({ ...side.slots, [slot]: p })} />)}
        </div>
      </details>
      {problems.length > 0 && <p className="warning">{problems.join(" ")}</p>}
      {onSave && side.edited && (
        <div className="gear-side-save">
          {saved && <button type="button" className="ghost-button" disabled={busy || problems.length > 0} onClick={() => void save({ ...saved, slots: side.slots })}>Save to {saved.name}</button>}
          <input aria-label={`New set name for ${name}`} placeholder="New set name" maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button type="button" className="ghost-button" disabled={busy || !newName.trim() || problems.length > 0}
            onClick={() => void save({ ...newGearSet(memberSlug, newName.trim()), isDefault: sets.length === 0, slots: side.slots })}>Save as new set</button>
        </div>
      )}
      {error && <p className="warning" role="alert">{error}</p>}
    </div>
  );
}

const whole = (n: number) => Math.round(n).toLocaleString();
const OTHER_STATS = ["hp", "defense", "specialDefense", "speed"] as const;
function changeText(row: GearCompareRow): string {
  const winner = winnerOf(row.change);
  // The winner's lead over the other set, as in the sheet ("Gear A moves are 3% more powerful than B").
  if (winner === "equal") return "equal";
  return winner === "b" ? `B +${row.change.toFixed(1)}%` : `A +${((100 / (100 + row.change) - 1) * 100).toFixed(1)}%`;
}

function Results({ result, kit }: { result: GearComparison; kit: BattleKit }) {
  const gearLine = (g: EngineResolvedGear) => resolvedGearText(g, kit.engine.gearConditionText);
  const other = (g: EngineResolvedGear) => [...OTHER_STATS.filter((k) => g.stats[k]).map((k) => `${gearStatLabel(k)} +${g.stats[k]}`), ...g.storedOnly].join(", ") || "none";
  return (
    <>
      <p className="gear-verdict" role="status">{verdict(result.rows)}</p>
      <div className="gear-compare-results">
        {result.pairs.map((p, i) => {
          const rows = result.rows.filter((r) => r.pairIndex === i);
          return (
            <article key={p.pair} className="gear-compare-pair">
              <h4>{p.pair}</h4>
              {rows.length === 0 ? <p className="helper">No attacks.</p> : (
                <table className="gear-compare-table">
                  <thead><tr><th>Attack</th><th className="num">Gear A</th><th className="num">Gear B</th><th className="num">Better</th></tr></thead>
                  <tbody>
                    {rows.map((r, j) => {
                      const winner = winnerOf(r.change);
                      return (
                        <tr key={j}>
                          <td>{r.action}<small>{GROUP_LABELS[r.group].replace(/s$/, "")} · {r.category}{r.exact ? "" : " · damage approximate"}</small></td>
                          <td className={`num ${winner === "a" ? "win" : ""}`}>{whole(r.a.damage)}<small>{r.a.percent ? `gear +${r.a.percent}%` : ""}</small></td>
                          <td className={`num ${winner === "b" ? "win" : ""}`}>{whole(r.b.damage)}<small>{r.b.percent ? `gear +${r.b.percent}%` : ""}</small></td>
                          <td className={`num change ${winner}`}>{changeText(r)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {p.perFive !== null && <small className="muted-text">+5 of its attacking stat is worth about {p.perFive.toFixed(1)}% damage.</small>}
              <details>
                <summary>What this pair gets</summary>
                <ul className="gear-lines">
                  <li>A: {gearLine(p.a)}</li><li>B: {gearLine(p.b)}</li>
                  <li>Not used for damage: A {other(p.a)}; B {other(p.b)}</li>
                </ul>
              </details>
            </article>
          );
        })}
      </div>
      <details>
        <summary>How this is calculated</summary>
        <ul className="gear-lines">{result.assumptions.map((t, i) => <li key={i}>{t}</li>)}</ul>
      </details>
    </>
  );
}
