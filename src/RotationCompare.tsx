// Rotation window › Compare players: one rotation played with every player's investment, builds and gear (lib/rotation-compare.ts).
import { useEffect, useMemo, useState } from "react";
import type { BattleSession } from "@battleplanner/engine";
import type { ExportBattle, TicketRow } from "../shared/challenge-export.mjs";
import type { BattleKit } from "./lib/battle-engine";
import type { EnemySetupState } from "./lib/battle-engine-bridge";
import { formatDamage } from "./lib/damage-log";
import type { BuildAccess } from "./lib/member-builds-data";
import { shortLabel } from "./lib/pair-label";
import { missingPairs, NO_CHOICES, playerGear, playerTeam, recordedRun, rotationBattle, runPlayer, type BuildMode, type PlayerRun, type PlayerTeam, type Rotation, type SlotChoice } from "./lib/rotation-compare";
import { depthsBelow, levelText, variantFor, type Levels } from "./lib/rotation-variants";
import type { TeamTemplate, TicketCount } from "./lib/team-planning";
import { Built } from "./Built";
import { TeamPreview } from "./TeamPreview";
import type { VariantItem } from "./RotationVariants";
import type { ImportedMember, PairCatalog } from "./types";

interface Player { key: string; member: ImportedMember; tried: boolean; choices: readonly SlotChoice[] }
type Result = { team: PlayerTeam; run: PlayerRun } | { error: string };
const RECORDED = "recorded";
const MOST_COLUMNS = 3;

export function RotationCompare({ kit, rotation, recordedName = "This rotation", battle, opponentCount, enemySetup, after = null, tickets, ticketTable, team, leaderType, members, access, catalog, developer, variants = [], onVariant = null }: {
  /** The other variants of the rotation. */ variants?: readonly VariantItem[]; /** Makes one for these levels; null: can't be made here. */ onVariant?: ((levels: Levels) => void) | null;
  kit: BattleKit; rotation: Rotation; /** What the row the others are compared with is called. */ recordedName?: string; battle: ExportBattle; opponentCount: 1 | 2 | 3; enemySetup: EnemySetupState | null; /** The attack before it in a chain, which everybody goes on from. */ after?: BattleSession | null; tickets: TicketCount; ticketTable: readonly TicketRow[];
  team: TeamTemplate | null; leaderType: string | null; members: ImportedMember[]; access: BuildAccess; catalog: PairCatalog; developer: boolean;
}) {
  const [mode, setMode] = useState<BuildMode>("own");
  const [tried, setTried] = useState<Player[]>([]);
  const [results, setResults] = useState<ReadonlyMap<string, Result>>(new Map());
  const [shown, setShown] = useState<string[] | null>(null);
  const [error, setError] = useState("");

  const able = useMemo(() => members.filter((m) => !missingPairs(rotation, m).length), [members, rotation]);
  const players = useMemo((): Player[] => [...able.map((member) => ({ key: member.id, member, tried: false, choices: NO_CHOICES })), ...tried], [able, tried]);
  const recorded = useMemo(() => recordedRun(kit, rotation), [kit, rotation]);

  useEffect(() => {
    let stale = false;
    setResults(new Map());
    void (async () => {
      try {
        const center = battle.units.find((u) => u.position === "center"), side = battle.units.find((u) => u.position === "sides") ?? null;
        if (!center) throw new Error("This battle has no enemy stats yet.");
        const { battle: start } = rotationBattle(kit, rotation, { center, side, battle, opponentCount, tickets, ticketTable, after }, enemySetup);
        const done = new Map<string, Result>();
        for (const p of players) {
          // Let the page draw between players.
          await new Promise((resolve) => setTimeout(resolve));
          if (stale) return;
          try {
            const own = playerTeam(rotation, p.member, mode, access.builds, p.choices);
            done.set(p.key, { team: own, run: await runPlayer({ kit, rotation, battle: start, team: own, gear: mode === "same" ? "same" : playerGear(p.member, team, own, leaderType, access, catalog), baseline: recorded.replay }) });
          } catch (e) {
            done.set(p.key, { error: e instanceof Error ? e.message : String(e) });
          }
          if (!stale) setResults(new Map(done));
        }
        setError("");
      } catch (e) {
        if (!stale) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { stale = true; };
  }, [kit, rotation, battle, opponentCount, enemySetup, after, tickets, ticketTable, team, leaderType, access, catalog, players, mode, recorded]);

  const rows = players.map((p) => ({ p, result: results.get(p.key) }))
    .sort((a, b) => (b.result && "run" in b.result ? b.result.run.total : -1) - (a.result && "run" in a.result ? a.result.run.total : -1));
  const runOf = (key: string): PlayerRun | null => { if (key === RECORDED) return recorded.run; const r = results.get(key); return r && "run" in r ? r.run : null; };
  const most = Math.max(1, recorded.run.total, ...rows.map((r) => (r.result && "run" in r.result ? r.result.run.total : 0)));
  const mine = access.mySlug && able.some((m) => m.id === access.mySlug) ? access.mySlug : rows[0]?.p.key;
  const columns = (shown ?? (mine ? [mine] : [])).filter((key) => players.some((p) => p.key === key));
  const toggle = (key: string) => setShown(columns.includes(key) ? columns.filter((k) => k !== key) : [...columns, key].slice(-MOST_COLUMNS));
  const nameOf = (key: string) => { const p = players.find((x) => x.key === key); return p ? `${p.member.displayName}${p.tried ? " (tried)" : ""}` : recordedName; };
  const short = (id: string) => shortLabel(catalog.byId.get(id), id);
  const lacking = members.length - able.length;
  /** Whom their levels keep from doing it as it is, by depth of investment, once everybody is worked out. */
  const depths = useMemo(() => (results.size < players.length ? [] : depthsBelow(players.flatMap((p) => { const r = results.get(p.key); return r && "run" in r ? [{ name: p.member.displayName, levels: r.team.levels, total: r.run.total, skipped: skippedIn(r.run) }] : []; }),
    rotation.session.builds.map((b) => b.moveLevel + (b.superawakeningLevel ?? 0)), recorded.run.total)), [results, players, rotation, recorded]);

  return (
    <div className="rot-compare">
      <div className="rot-compare-bar">
        <label className="field"><span>Gear</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as BuildMode)}>
            <option value="own">Each player's own</option>
            <option value="same">This rotation's</option>
          </select></label>
        <div className="rot-legend" aria-hidden="true"><span className="center">Center</span>{opponentCount > 1 && <span className="sides">Sides</span>}</div>
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
      <ul className={`rot-rows ${tried.length ? "has-tried" : ""}`}>
        <Row name={recordedName} run={recorded.run} most={most} recorded={recorded.run} pairIds={rotation.pairIds} catalog={catalog}
          investment={rotation.session.builds.map((b) => `${b.moveLevel + (b.superawakeningLevel ?? 0)}${b.isEx ? "EX" : ""}${b.exRoleUnlocked ? "R" : ""}`)} />
        {rows.map(({ p, result }) => (
          <Row key={p.key} name={nameOf(p.key)} most={most} recorded={recorded.run} pairIds={rotation.pairIds} catalog={catalog} selected={columns.includes(p.key)} onSelect={() => toggle(p.key)}
            onRemove={p.tried ? () => setTried(tried.filter((t) => t.key !== p.key)) : undefined}
            error={result && "error" in result ? result.error : undefined} run={result && "run" in result ? result.run : null}
            investment={result && "team" in result ? result.team.investment : undefined} noBuild={result && "team" in result ? result.team.slots.filter((s) => !s.build).map((s) => short(s.pairId)) : []} />
        ))}
      </ul>
      {!able.length && <p className="empty-state">Nobody has all three pairs yet. Try a player below to see what they would do.</p>}
      {able.length > 0 && lacking > 0 && <p className="helper">{lacking} other {lacking === 1 ? "player doesn't" : "players don't"} have all three pairs.</p>}

      {depths.length > 0 && (onVariant || variants.length > 0) && (
        <section className="variant-depths">
          <h3 className="rot-heading">Variants for less investment</h3>
          <ul>
            {depths.map((d) => {
              const levels: Levels = Object.fromEntries(rotation.pairIds.map((id, i) => [id, d.levels[i]!])), made = variantFor(variants, levels), exact = made && rotation.pairIds.every((id) => made.levels.get(id) === levels[id]);
              return (
                <li key={d.levels.join()}>
                  <span className="rot-row-levels">{rotation.pairIds.map((id, i) => <span key={id}><TeamPreview team={[id]} catalog={catalog} /><small>{d.levels[i]}</small></span>)}</span>
                  <span><strong>{d.names.join(", ")}</strong><small>{d.names.length > 1 ? "About " : ""}{Math.round(d.share * 100)}% of the damage{d.skipped > 0 && ` · ${d.names.length > 1 ? "up to " : ""}${d.skipped} step${d.skipped > 1 ? "s" : ""} not possible`}</small></span>
                  <span className="button-row">
                    {made && <button type="button" className="ghost-button" title={made.name} onClick={made.open}>Open {made.label}</button>}
                    {onVariant && !exact && <button type="button" className="ghost-button" onClick={() => onVariant(levels)}>Make a {levelText(d.levels)} variant</button>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <TryBuild rotation={rotation} members={members} access={access} catalog={catalog} onAdd={(member, choices) => {
        const key = crypto.randomUUID();
        setTried([...tried, { key, member, tried: true, choices }]);
        setShown([...columns, key].slice(-MOST_COLUMNS));
      }} />

      <section>
        <h3 className="rot-heading">Step by step</h3>
        <p className="helper rot-hint">Pick up to {MOST_COLUMNS} players above.</p>
        <div className="catalog-table-wrap">
          <table className="data-table compact rot-table">
            <thead><tr><th className="rot-table-head">Step</th>{[RECORDED, ...columns].map((key) => <th key={key} className="num">{nameOf(key)}</th>)}</tr></thead>
            <tbody>
              {rotation.steps.map((step, i) => (
                <tr key={i}>
                  <th scope="row"><span className="rot-table-step">{i + 1}. {step.label}</span></th>
                  {[RECORDED, ...columns].map((key) => {
                    const cell = runOf(key)?.steps[i];
                    const base = recorded.run.steps[i]!.damage;
                    const change = cell && base > 0 && key !== RECORDED ? Math.round((cell.damage / base - 1) * 100) : 0;
                    return (
                      <td key={key} className="num">
                        {!cell ? "…" : cell.over ? "–" : cell.status === "skipped" ? <span className="rot-bad">Not possible</span> : cell.damage > 0 ? formatDamage(cell.damage) : "–"}
                        {change !== 0 && cell?.status === "done" && <small className={change < 0 ? "rot-bad" : "rot-good"}>{change > 0 ? "+" : "−"}{Math.abs(change)}%</small>}
                        {cell?.notes.map((n, j) => <small key={j} className="rot-note">{n}</small>)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {developer && columns.map((key) => {
        const r = results.get(key);
        return r && "run" in r ? (
          <details key={key} className="rot-more"><summary>{nameOf(key)}: builds used</summary>
            <ul>{r.team.slots.map((s, i) => <li key={s.pairId}>{s.label}: {r.team.investment[i]}, {r.team.buildNames[i]}</li>)}{r.run.notes.map((n, i) => <li key={`n${i}`}>{n}</li>)}</ul></details>
        ) : null;
      })}
    </div>
  );
}

const skippedIn = (run: PlayerRun) => run.steps.filter((s) => s.status === "skipped" && !s.over).length;

function Row({ name, run, most, recorded, investment, noBuild = [], pairIds, catalog, selected, onSelect, onRemove, error }: {
  name: string; run: PlayerRun | null; most: number; recorded: PlayerRun; investment?: string[]; noBuild?: string[]; pairIds: string[]; catalog: PairCatalog;
  selected?: boolean; onSelect?: () => void; onRemove?: () => void; error?: string;
}) {
  const skipped = run ? skippedIn(run) : 0;
  const flags = [
    skipped ? `${skipped} step${skipped > 1 ? "s" : ""} not possible` : "",
    run && run.waited > recorded.waited ? `waits for ${run.waited - recorded.waited} more gauge` : "",
    noBuild.length ? `no build for ${noBuild.join(", ")}` : "",
  ].filter(Boolean);
  const share = run && onSelect && recorded.total > 0 ? Math.round((run.total / recorded.total) * 100) : null;
  const width = (n: number) => ({ width: `${(n / most) * 100}%` });
  const body = (
    <>
      <span className="rot-row-name"><strong>{name}</strong>{flags.length > 0 && <small>{flags.join(" · ")}</small>}</span>
      <span className="rot-row-levels">{investment && pairIds.map((id, i) => <span key={id}><TeamPreview team={[id]} catalog={catalog} /><small><Built build={investment[i]!} pairId={id} catalog={catalog} /></small></span>)}</span>
      {error ? <span className="rot-row-error">{error}</span> : (
        <span className="rot-row-bar" title={run ? run.enemies.map((e) => `${e.label}: ${formatDamage(e.mean)}${e.maxHp ? ` of ${formatDamage(e.maxHp)}` : ""}`).join("\n") : ""}>
          {run && <><span className="center" style={width(run.center)} />{run.sides > 0 && <span className="sides" style={width(run.sides)} />}</>}
        </span>
      )}
      <span className="rot-row-total">{run ? <><strong>{formatDamage(run.total)}</strong>{share !== null && <small>{share}%</small>}</> : error ? "" : "…"}</span>
    </>
  );
  return (
    <li className={`rot-row ${selected ? "selected" : ""}`}>
      {onSelect ? <button type="button" className="rot-row-main" aria-pressed={selected} onClick={onSelect}>{body}</button> : <div className="rot-row-main">{body}</div>}
      {onRemove && <button type="button" className="link-button" aria-label={`Remove ${name}`} onClick={onRemove}>Remove</button>}
    </li>
  );
}

/** Another investment or build for one player, added as its own row. */
function TryBuild({ rotation, members, access, catalog, onAdd }: {
  rotation: Rotation; members: ImportedMember[]; access: BuildAccess; catalog: PairCatalog; onAdd: (member: ImportedMember, choices: SlotChoice[]) => void;
}) {
  const [memberId, setMemberId] = useState(access.mySlug ?? "");
  const [choices, setChoices] = useState<SlotChoice[]>([...NO_CHOICES]);
  const member = members.find((m) => m.id === memberId) ?? null;
  const set = (i: number, patch: Partial<SlotChoice>) => setChoices(choices.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const nameOf = (slug: string | null) => (slug === null ? "Gym" : members.find((m) => m.id === slug)?.displayName ?? slug);
  const missing = member ? missingPairs(rotation, member) : [];
  const ready = member && missing.every((id) => choices[rotation.pairIds.indexOf(id)]!.level !== null);
  return (
    <details className="rot-try">
      <summary>Try another investment or build</summary>
      <div className="rot-try-body">
        <label className="field"><span>Player</span>
          <select value={memberId} onChange={(e) => { setMemberId(e.target.value); setChoices([...NO_CHOICES]); }}>
            <option value="">Choose…</option>{members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select></label>
        {member && rotation.pairIds.map((id, i) => {
          const owned = member.pairs.some((p) => p.pairId === id);
          return (
            <fieldset key={id}>
              <legend><TeamPreview team={[id]} catalog={catalog} />{shortLabel(catalog.byId.get(id), id)}</legend>
              <label className="field"><span>Level</span>
                <select value={choices[i]!.level ?? ""} onChange={(e) => set(i, { level: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">{owned ? "From the roster" : "Not on the roster: choose"}</option>
                  {Array.from({ length: catalog.byId.get(id)?.superawakening === false ? 5 : 10 }, (_, n) => n + 1).map((n) => <option key={n} value={n}>{n}/5</option>)}
                </select></label>
              <label className="field"><span>Build</span>
                <select value={choices[i]!.buildId === null ? "auto" : choices[i]!.buildId || "none"} onChange={(e) => set(i, { buildId: e.target.value === "auto" ? null : e.target.value === "none" ? "" : e.target.value })}>
                  <option value="auto">This rotation's</option><option value="none">No grid</option>
                  {access.builds.filter((b) => b.pairId === id).map((b) => <option key={b.id} value={b.id}>{nameOf(b.memberSlug)}: {b.name}</option>)}
                </select></label>
            </fieldset>
          );
        })}
        <button className="primary-button" type="button" disabled={!ready} onClick={() => { if (member) onAdd(member, choices); }}>Add to the comparison</button>
      </div>
    </details>
  );
}
