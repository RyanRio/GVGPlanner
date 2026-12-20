import { useCallback, useEffect, useMemo, useState } from "react";
import { PairPortrait } from "./TeamPreview";
import type { CatalogPair, ImportedMember, PairCatalog } from "./types";
import {
  buildEdges, DEFAULT_PREFS, needsDeluxeCookie, skillKey, DIFFICULTY_ICONS, difficultyIcons, pairEffects, planRounds, rosterView, summarisePlan,
  type BossIntel, type GauntletData, type PairEffect, type PlanAssignment, type PlanEdge, type PlanOptions, type SoloPrefs,
} from "./lib/gauntlet";
import { clearMark, fetchClears, fetchGauntletData, fetchMarkAccess, setMark, type GauntletClear, type MarkAccess } from "./lib/gauntlet-data";
import { ClearDialog, GauntletClears } from "./GauntletClears";

type Tab = "plan" | "bosses" | "clears" | "upgrades" | "effects";
type Mode = "roster" | "sheet";
const TABS: Array<[Tab, string]> = [["plan", "Plan"], ["bosses", "Bosses"], ["clears", "Clears"], ["upgrades", "Upgrades & gaps"], ["effects", "Debuffs & status"]];
const EFFORT: Array<[string, number]> = [["Lowest investment", 0.4], ["Balanced", 1], ["Easiest solos", 2.5]];

const labelOf = (catalog: PairCatalog, id: string) => catalog.byId.get(id)?.label ?? id;
const mitigationClass = (value: string) => {
  if (/immune/i.test(value)) return "danger";
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  return n >= 8 ? "danger" : n >= 4 ? "warn" : "ok";
};

const UNRATED_HINT = "Nobody has rated this solo's difficulty in the sheet, so it could be hard, long or reset heavy. Check the video.";
function DifficultyIcons({ text }: { text: string }) {
  const icons = difficultyIcons(text);
  if (!icons.length) return <span className="tag warn" title={UNRATED_HINT}>unrated</span>;
  return <span className="gauntlet-icons">{icons.map((i) => <span key={i.icon} title={i.label} aria-label={i.label}>{i.icon}</span>)}</span>;
}

export function GauntletPlanner({ members, catalog, isAdmin, onRosterChanged }: { members: ImportedMember[]; catalog: PairCatalog; isAdmin: boolean; onRosterChanged: () => Promise<void> }) {
  const [data, setData] = useState<GauntletData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [access, setAccess] = useState<MarkAccess | null>(null);
  const [clears, setClears] = useState<GauntletClear[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("plan");
  const [memberSlug, setMemberSlug] = useState("");
  const [mode, setMode] = useState<Mode>("roster");
  const [bossSel, setBossSel] = useState<number[] | null>(null);
  const [prefs, setPrefs] = useState<SoloPrefs>(DEFAULT_PREFS);
  const [targetOverride, setTargetOverride] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [teamClear, setTeamClear] = useState<{ boss: string; pairId: string } | null>(null);

  useEffect(() => { fetchGauntletData().then(setData, (e) => setLoadError(e instanceof Error ? e.message : "Couldn't load the gauntlet data.")); }, []);
  const lgKey = data?.source.lgName ?? "";
  const reloadMarks = useCallback(async () => {
    if (!lgKey) return;
    try { const [next, nextClears] = await Promise.all([fetchMarkAccess(lgKey), fetchClears(lgKey)]); setAccess(next); setClears(nextClears); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't load your gauntlet progress."); }
  }, [lgKey]);
  useEffect(() => { void reloadMarks(); }, [reloadMarks]);

  const sorted = useMemo(() => [...members].sort((a, b) => a.displayName.localeCompare(b.displayName)), [members]);
  useEffect(() => {
    if (!memberSlug && sorted.length) setMemberSlug(access?.mySlug && sorted.some((m) => m.id === access.mySlug) ? access.mySlug : sorted[0]!.id);
  }, [access?.mySlug, memberSlug, sorted]);
  const member = sorted.find((m) => m.id === memberSlug) ?? null;
  const canEdit = Boolean(member && access && (isAdmin || access.mySlug === member.id) && access.memberIds.has(member.id));

  const bosses = data?.bosses ?? [];
  const currentBosses = useMemo(() => bosses.flatMap((b, i) => (b.inCurrentLG ? [i] : [])), [bosses]);
  const selected = bossSel ?? (currentBosses.length ? currentBosses : bosses.map((_, i) => i));

  const roster = useMemo(() => (member ? rosterView(member.pairs.map((p) => ({ pairId: p.pairId, syncLevel: p.syncLevel, isEx: p.isEx, rawValue: p.rawValue }))) : null), [member]);
  const memberMarks = useMemo(() => (access && member ? access.marks.filter((m) => m.memberSlug === member.id) : []), [access, member]);
  const bossIndex = useMemo(() => new Map(bosses.map((b, i) => [b.name, i])), [bosses]);
  const used = useMemo(() => memberMarks.filter((m) => m.mark === "used"), [memberMarks]);
  const reserved = useMemo(() => memberMarks.filter((m) => m.mark === "reserved"), [memberMarks]);
  const memberClears = useMemo(() => (member ? clears.filter((c) => c.memberSlug === member.id) : []), [clears, member]);
  const clearedPairs = useMemo(() => new Set(memberClears.flatMap((c) => c.team.map((s) => s.pairId))), [memberClears]);
  const blocked = useMemo(() => new Set([...memberMarks.map((m) => m.pairId), ...clearedPairs]), [memberMarks, clearedPairs]);
  const done = useMemo(() => {
    const counts = new Map<number, number>();
    const add = (name: string | null) => { const b = name === null ? undefined : bossIndex.get(name); if (b !== undefined) counts.set(b, (counts.get(b) ?? 0) + 1); };
    for (const m of used) add(m.boss);
    for (const c of memberClears) add(c.boss);
    return counts;
  }, [used, memberClears, bossIndex]);
  const usedElsewhere = useMemo(() => {
    const where = new Map<string, string>();
    for (const m of memberMarks) where.set(m.pairId, m.mark === "used" ? `a ${m.boss ?? ""} mark` : "your reserved list");
    return where;
  }, [memberMarks]);
  const displayNames = useMemo(() => new Map(members.map((m) => [m.id, m.displayName])), [members]);

  const planMode: Mode = roster ? mode : "sheet";
  const edges = useMemo(() => (data ? buildEdges(data, selected, planMode === "roster" ? roster : null, prefs, { ownedOnly: planMode === "roster" }) : []), [data, selected, planMode, roster, prefs]);
  const options: PlanOptions = useMemo(() => ({ bosses: selected, edges, blocked, done }), [selected, edges, blocked, done]);
  const summary = useMemo(() => summarisePlan(options), [options]);
  const clearedFloor = selected.length ? Math.min(...selected.map((b) => done.get(b) ?? 0)) : 0;
  const defaultTarget = Math.min(summary.possibleRounds, Math.max(summary.readyRounds, clearedFloor + 1));
  const target = Math.max(0, Math.min(targetOverride ?? defaultTarget, summary.possibleRounds));
  const plan = useMemo(() => (target > 0 ? planRounds(options, target) : null), [options, target]);

  const deluxeSkills = useMemo(() => {
    const counts = new Map<string, [string, number]>();
    for (const s of data?.solos ?? []) {
      if (!needsDeluxeCookie(s, [])) continue;
      const key = skillKey(s.lucky);
      const prior = counts.get(key);
      counts.set(key, [prior?.[0] ?? s.lucky.replace(/\(.*\)/, "").trim(), (prior?.[1] ?? 0) + 1]);
    }
    return [...counts].map(([key, [name, count]]) => [key, name, count] as const).sort((a, b) => b[2] - a[2]).slice(0, 24);
  }, [data]);

  const soloPairs = useMemo(() => {
    const byBoss = new Map<number, Set<string>>();
    for (const s of data?.solos ?? []) (byBoss.get(s.b) ?? byBoss.set(s.b, new Set()).get(s.b)!).add(s.p);
    return byBoss;
  }, [data]);

  const missing = useMemo(() => {
    if (!data || planMode !== "roster") return [];
    const owned = new Set(member?.pairs.map((p) => p.pairId));
    const byPair = new Map<string, Set<number>>();
    for (const e of buildEdges(data, selected, null, prefs)) if (!owned.has(e.pairId)) (byPair.get(e.pairId) ?? byPair.set(e.pairId, new Set()).get(e.pairId)!).add(e.boss);
    return [...byPair].map(([id, set]) => ({ id, bosses: [...set].sort((a, b) => a - b) })).sort((a, b) => b.bosses.length - a.bosses.length || labelOf(catalog, a.id).localeCompare(labelOf(catalog, b.id))).slice(0, 24);
  }, [data, planMode, selected, prefs, member, catalog]);
  const pool: CatalogPair[] = useMemo(() => {
    const ids = planMode === "roster" && member ? member.pairs.map((p) => p.pairId) : [...catalog.byId.keys()];
    return ids.filter((id) => !blocked.has(id)).flatMap((id) => { const p = catalog.byId.get(id); return p ? [p] : []; });
  }, [planMode, member, catalog, blocked]);

  async function write(action: () => Promise<void>) {
    setBusy(true); setError("");
    try { await action(); await reloadMarks(); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't save."); } finally { setBusy(false); }
  }
  const memberId = member ? access?.memberIds.get(member.id) : undefined;
  const markUsed = (pairId: string, boss: number) => memberId && write(() => setMark(memberId, lgKey, pairId, "used", bosses[boss]!.name));
  const markReserved = (pairId: string) => memberId && write(() => setMark(memberId, lgKey, pairId, "reserved", null));
  const unmark = (pairId: string) => memberId && write(() => clearMark(memberId, lgKey, pairId));

  if (loadError) return <section className="panel"><h2>Legendary Gauntlet</h2><p className="warning">{loadError}</p></section>;
  if (!data) return <section className="panel"><h2>Legendary Gauntlet</h2><p className="helper">Loading the solo data…</p></section>;

  const d = data;
  const soloLine = (edge: PlanEdge, actions?: React.ReactNode) => {
    const solo = d.solos[edge.solo]!;
    const pair = catalog.byId.get(edge.pairId);
    return (
      <div className={`gauntlet-line ${edge.ready ? "" : "needs-upgrade"}`} key={`${edge.pairId}-${edge.boss}`}>
        {pair ? <PairPortrait pair={pair} /> : <span className="pair-portrait-fallback">?</span>}
        <div className="gauntlet-line-main">
          <strong>{labelOf(catalog, edge.pairId)}</strong>
          <div className="gauntlet-tags">
            <span className="tag">{solo.ml}</span>
            {planMode === "roster" && (edge.ready ? <span className="tag ok">ready</span> : edge.gap.missing.map((m) => <span key={m} className="tag warn">{m}</span>))}
            <DifficultyIcons text={solo.diff} />
            {solo.lucky && (needsDeluxeCookie(solo, prefs.avoidDeluxe ? prefs.deluxeOff : []) && prefs.avoidDeluxe ? <span className="tag warn" title="Lucky skill from a Deluxe Lucky Cookie">🍪 {solo.lucky}</span> : <span className="tag muted" title="Lucky skill used in the run">{solo.lucky}</span>)}
          </div>
          {(solo.note || solo.src) && (
            <details className="gauntlet-details">
              <summary>Run details</summary>
              {solo.note && <p>{solo.note}</p>}
              <p className="helper">
                {solo.src && <>Run by {solo.src}{solo.lv ? ` · pair level ${solo.lv}` : ""} · </>}
                {solo.vid && <a href={solo.vid} target="_blank" rel="noreferrer">Video</a>}
                {solo.grid && <> · <a href={solo.grid} target="_blank" rel="noreferrer">Sync grid in PoMa Tools</a></>}
              </p>
            </details>
          )}
        </div>
        {actions && <div className="gauntlet-actions">{actions}</div>}
      </div>
    );
  };

  const lineActions = (edge: PlanEdge) => canEdit ? (
    <>
      <button className="ghost-button" type="button" disabled={busy} onClick={() => void markUsed(edge.pairId, edge.boss)}>Cleared</button>
      <button className="ghost-button" type="button" disabled={busy} onClick={() => setTeamClear({ boss: bosses[edge.boss]!.name, pairId: edge.pairId })} title="Cleared with a team that includes other pairs">With others…</button>
      <button className="ghost-button" type="button" disabled={busy} onClick={() => void markReserved(edge.pairId)} title="Keep this pair out of the plan">Reserve</button>
    </>
  ) : null;

  // --- Plan -------------------------------------------------------------------------------------------------------
  const rounds = new Map<number, PlanAssignment[]>();
  for (const a of plan?.assignments ?? []) rounds.set(a.round, [...(rounds.get(a.round) ?? []), a]);
  const upgradeCount = plan?.assignments.filter((a) => !a.edge.ready).length ?? 0;

  const planView = (
    <>
      <div className="gauntlet-tiles">
        <div className="tile"><strong>{summary.readyRounds}</strong><span>rounds ready now</span></div>
        <div className="tile"><strong>{summary.possibleRounds}</strong><span>rounds possible with upgrades</span></div>
        <div className="tile"><strong>{used.length + clearedPairs.size}</strong><span>pairs cleared so far</span></div>
        <div className="tile"><strong>{reserved.length}</strong><span>pairs reserved</span></div>
      </div>
      {summary.bottleneck && summary.possibleRounds < Math.max(...summary.pools.values()) && (
        <p className="helper">Most limiting boss: <strong>{bosses[summary.bottleneck.boss]!.name}</strong> has only {summary.bottleneck.pool} unused pair{summary.bottleneck.pool === 1 ? "" : "s"} with an allowed solo.</p>
      )}
      <div className="gauntlet-toolbar">
        <label className="field">
          <span>Rounds to plan (total, counting clears so far)</span>
          <span className="stepper-inline">
            <button className="ghost-button" type="button" disabled={target <= 0} onClick={() => setTargetOverride(Math.max(0, target - 1))} aria-label="Fewer rounds">−</button>
            <strong aria-live="polite">{target}</strong>
            <button className="ghost-button" type="button" disabled={target >= summary.possibleRounds} onClick={() => setTargetOverride(Math.min(summary.possibleRounds, target + 1))} aria-label="More rounds">+</button>
            <button className="ghost-button" type="button" onClick={() => setTargetOverride(summary.readyRounds)} disabled={target === summary.readyRounds}>Ready only</button>
            <button className="ghost-button" type="button" onClick={() => setTargetOverride(summary.possibleRounds)} disabled={target === summary.possibleRounds}>Most possible</button>
          </span>
        </label>
        {plan && <p className="helper">{plan.assignments.length} solos planned{upgradeCount ? ` · ${upgradeCount} need an upgrade first` : " · all doable with the current roster"}.</p>}
      </div>
      {!plan || !plan.assignments.length ? (
        <div className="empty-state">{summary.possibleRounds === 0
          ? "No complete round is possible yet: at least one boss has no unused pair with an allowed solo. Open Upgrades & gaps for what would change that."
          : "Everything up to this many rounds is already cleared. Raise the round target to plan more."}</div>
      ) : (
        <div className="gauntlet-rounds">
          {[...rounds].sort(([a], [b]) => a - b).map(([round, list]) => (
            <article className="gauntlet-round" key={round}>
              <header><h3>Round {round}</h3><span className="muted">{list.filter((a) => !a.edge.ready).length ? `${list.filter((a) => !a.edge.ready).length} to upgrade` : "ready"}</span></header>
              {list.map((a) => (
                <div key={`${a.boss}-${a.edge.pairId}`} className="gauntlet-slot">
                  <span className="gauntlet-boss">{bosses[a.boss]!.name}</span>
                  {soloLine(a.edge, lineActions(a.edge))}
                </div>
              ))}
            </article>
          ))}
        </div>
      )}
      {(used.length > 0 || reserved.length > 0) && (
        <div className="gauntlet-marks">
          {used.length > 0 && <>
            <h3>Cleared</h3>
            <ul className="gauntlet-mark-list">{used.map((m) => <li key={m.pairId}><span className="pair-cell"><PairChip catalog={catalog} id={m.pairId} /> {labelOf(catalog, m.pairId)}</span><span className="muted">{m.boss}</span>{canEdit && <button className="ghost-button" type="button" disabled={busy} onClick={() => void unmark(m.pairId)}>Undo</button>}</li>)}</ul>
          </>}
          {reserved.length > 0 && <>
            <h3>Reserved</h3>
            <ul className="gauntlet-mark-list">{reserved.map((m) => <li key={m.pairId}><span className="pair-cell"><PairChip catalog={catalog} id={m.pairId} /> {labelOf(catalog, m.pairId)}</span>{canEdit && <button className="ghost-button" type="button" disabled={busy} onClick={() => void unmark(m.pairId)}>Release</button>}</li>)}</ul>
          </>}
        </div>
      )}
    </>
  );

  // --- Bosses -----------------------------------------------------------------------------------------------------
  const bossView = (
    <div className="gauntlet-bosses">
      {selected.map((b) => {
        const boss = bosses[b]!;
        const candidates = edges.filter((e) => e.boss === b && !blocked.has(e.pairId)).sort((x, y) => Number(y.ready) - Number(x.ready) || x.cost - y.cost);
        const readyCount = candidates.filter((c) => c.ready).length;
        return (
          <article className="gauntlet-boss-card" key={b}>
            <header>
              <h3>{boss.name}</h3>
              <span className="muted">{candidates.length} unused pair{candidates.length === 1 ? "" : "s"}{planMode === "roster" ? ` · ${readyCount} ready` : ""} · {boss.soloCount} solos in the sheet</span>
            </header>
            {boss.intel && <BossIntelView intel={boss.intel} />}
            <BossCandidates candidates={candidates} line={(e) => soloLine(e, lineActions(e))} />
          </article>
        );
      })}
    </div>
  );

  // --- Upgrades & gaps --------------------------------------------------------------------------------------------
  const upgradeRows = planMode === "roster"
    ? edges.filter((e) => !e.ready && !blocked.has(e.pairId)).sort((a, b) => a.gap.cost - b.gap.cost).slice(0, 30)
    : [];
  const upgradeView = planMode !== "roster" ? <div className="empty-state">Switch to a roster to see what to upgrade.</div> : (
    <>
      <section className="panel-subsection">
        <h3>Cheapest upgrades that open a solo</h3>
        <p className="helper">Owned pairs with an allowed solo they can't do yet, cheapest first. Cost is a rough scale (a 20/20 build ≈ 1, EX ≈ 1.5, EX role ≈ 2).</p>
        {upgradeRows.length ? (
          <div className="catalog-table-wrap"><table className="data-table compact">
            <thead><tr><th>Pair</th><th>Boss</th><th>Solo needs</th><th>Missing</th><th className="num">Cost</th></tr></thead>
            <tbody>{upgradeRows.map((e) => (
              <tr key={`${e.pairId}-${e.boss}`}>
                <td><span className="pair-cell"><PairChip catalog={catalog} id={e.pairId} />{labelOf(catalog, e.pairId)}</span></td>
                <td>{bosses[e.boss]!.name}</td><td>{d.solos[e.solo]!.ml}</td><td>{e.gap.missing.join(", ")}</td><td className="num">{e.gap.cost.toFixed(1)}</td>
              </tr>))}</tbody>
          </table></div>
        ) : <div className="empty-state">Nothing to upgrade: every unused pair with a solo is ready.</div>}
      </section>
      <section className="panel-subsection">
        <h3>Pairs worth getting</h3>
        <p className="helper">Pairs {member?.displayName ?? "this member"} doesn't own that have allowed solos for the selected bosses.</p>
        {missing.length ? (
          <div className="catalog-table-wrap"><table className="data-table compact">
            <thead><tr><th>Pair</th><th className="num">Bosses</th><th>Which</th><th>Acquired from</th></tr></thead>
            <tbody>{missing.map((m) => (
              <tr key={m.id}>
                <td><span className="pair-cell"><PairChip catalog={catalog} id={m.id} />{labelOf(catalog, m.id)}</span></td>
                <td className="num">{m.bosses.length}</td><td>{m.bosses.map((b) => bosses[b]!.name).join(", ")}</td><td>{catalog.byId.get(m.id)?.acquisition ?? ""}</td>
              </tr>))}</tbody>
          </table></div>
        ) : <div className="empty-state">They own every pair the sheet has solos for.</div>}
      </section>
      {d.unmatched.length > 0 && isAdmin && (
        <details className="gauntlet-details"><summary>{d.unmatched.length} sheet entries aren't tied to a pair yet</summary>
          <p className="helper">{d.unmatched.map((u) => `${u.label} (${u.solos})`).join(" · ")}. Add them to scripts/lib/gauntlet-overrides.json and run <code>npm run gauntlet:sync</code>.</p>
        </details>
      )}
    </>
  );

  // --- Debuffs & status -------------------------------------------------------------------------------------------
  const effectsView = (
    <div className="gauntlet-bosses">
      <p className="helper">Pairs that can lower a stat or inflict a status the boss doesn't shrug off, from the pairs' move tags and the boss's mitigation in the sheet. Pairs outlined in green already have a sheet solo for that boss; the rest are ideas to test, not proven runs. Immune effects are left out.</p>
      {selected.map((b) => {
        const boss = bosses[b]!;
        if (!boss.intel) return <article className="gauntlet-boss-card" key={b}><h3>{boss.name}</h3><p className="helper">No boss info in the sheet.</p></article>;
        const byEffect = new Map<string, { effect: PairEffect; pairs: CatalogPair[]; mitigation: string }>();
        for (const pair of pool) for (const effect of pairEffects(pair.tags)) {
          const key = `${effect.kind}:${effect.key}`;
          const entry = byEffect.get(key) ?? { effect, pairs: [], mitigation: mitigationText(boss.intel, effect) };
          entry.pairs.push(pair); byEffect.set(key, entry);
        }
        const rows = [...byEffect.values()].filter((r) => r.mitigation !== "" && r.mitigation !== "Immune").sort((x, y) => mitigationRank(x.mitigation) - mitigationRank(y.mitigation) || y.pairs.length - x.pairs.length);
        return (
          <article className="gauntlet-boss-card" key={b}>
            <header><h3>{boss.name}</h3><span className="muted">weak to {boss.intel.weakness.filter((w, i, all) => w && all.indexOf(w) === i).join(", ") || "—"}</span></header>
            <div className="catalog-table-wrap"><table className="data-table compact">
              <thead><tr><th>Effect</th><th>Boss mitigation</th><th className="num">Pairs</th><th>Pairs (untested first)</th></tr></thead>
              <tbody>{rows.map((r) => {
                const proven = soloPairs.get(b) ?? new Set<string>();
                const ordered = [...r.pairs].sort((x, y) => Number(proven.has(x.pairId)) - Number(proven.has(y.pairId)) || x.label.localeCompare(y.label));
                return (
                  <tr key={`${r.effect.kind}${r.effect.key}`}>
                    <td>{r.effect.label}{r.effect.kind === "interference" ? " (interference)" : ""}</td>
                    <td><span className={`tag ${mitigationClass(r.mitigation)}`}>{r.mitigation}</span></td>
                    <td className="num">{r.pairs.length}</td>
                    <td><span className="battle-team-strip">{ordered.slice(0, 12).map((p) => <span key={p.pairId} className={proven.has(p.pairId) ? "has-solo" : ""}><PairPortrait pair={p} /></span>)}</span>{ordered.length > 12 && <small>+{ordered.length - 12} more</small>}</td>
                  </tr>);
              })}</tbody>
            </table></div>
          </article>
        );
      })}
    </div>
  );

  return (
    <section className="panel gauntlet">
      <div className="panel-header">
        <div>
          <p className="section-kicker">Legendary Gauntlet · {data.source.lgName}</p>
          <h2>Gauntlet planner</h2>
        </div>
        <span className="muted gauntlet-source">Solo data from the <a href={data.source.url} target="_blank" rel="noreferrer">community sheet</a>, cached {new Date(data.source.fetchedAt).toLocaleDateString()}</span>
      </div>
      <p className="helper">One round clears every boss, each with a different sync pair, and a pair is used once per gauntlet. The planner picks the pairs that give the most rounds for the least investment, using the roster in the database.</p>
      {error && <p className="warning">{error}</p>}

      <div className="gauntlet-controls">
        <label className="field">
          <span>Member</span>
          <select aria-label="Gauntlet member" value={memberSlug} onChange={(e) => { setMemberSlug(e.target.value); setTargetOverride(null); }}>
            {sorted.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.id === access?.mySlug ? " (you)" : ""} · {m.pairs.length} pairs</option>)}
          </select>
        </label>
        <label className="field">
          <span>Plan with</span>
          <select aria-label="Plan with" value={planMode} onChange={(e) => { setMode(e.target.value as Mode); setTargetOverride(null); }} disabled={!roster}>
            <option value="roster">Their roster (what they own and have built)</option>
            <option value="sheet">Every pair, fully built (what the sheet supports)</option>
          </select>
        </label>
        <label className="field">
          <span>Prefer</span>
          <select aria-label="Solo preference" value={prefs.difficultyWeight} onChange={(e) => { setPrefs({ ...prefs, difficultyWeight: Number(e.target.value) }); setTargetOverride(null); }}>
            {EFFORT.map(([label, weight]) => <option key={label} value={weight}>{label}</option>)}
          </select>
        </label>
      </div>
      <div className="gauntlet-chips-row">
        <span className="chip-label">Bosses</span>
        <div className="chip-row">
          {bosses.map((boss, i) => (
            <button key={boss.name} type="button" className={`chip ${selected.includes(i) ? "on" : ""}`} aria-pressed={selected.includes(i)}
              onClick={() => { setBossSel(selected.includes(i) ? selected.filter((x) => x !== i) : [...selected, i].sort((a, b) => a - b)); setTargetOverride(null); }}>{boss.name}{boss.inCurrentLG ? " ★" : ""}</button>
          ))}
          <button className="ghost-button" type="button" onClick={() => { setBossSel(null); setTargetOverride(null); }}>Current LG</button>
          <button className="ghost-button" type="button" onClick={() => { setBossSel(bosses.map((_, i) => i)); setTargetOverride(null); }}>All</button>
        </div>
      </div>
      <label className="check gauntlet-cookie">
        <input type="checkbox" checked={prefs.avoidDeluxe} onChange={(e) => { setPrefs({ ...prefs, avoidDeluxe: e.target.checked }); setTargetOverride(null); }} />
        {" "}Avoid solos that need a Deluxe Lucky Cookie skill (Fast Track 2, Critical Strike 2, Stoic 2…); used only when the alternatives are worse
      </label>
      {prefs.avoidDeluxe && (
        <details className="gauntlet-details">
          <summary>Which skills count as deluxe?</summary>
          <p className="helper">Level 2-3 lucky skills in the sheet. Highlighted ones count as hard to get; click one that's easy for your gym to turn it off.</p>
          <div className="chip-row">
            {deluxeSkills.map(([key, name, count]) => {
              const on = !prefs.deluxeOff.includes(key);
              return <button key={key} type="button" className={`chip ${on ? "on" : ""}`} aria-pressed={on} title={`${count} solos`}
                onClick={() => { setPrefs({ ...prefs, deluxeOff: on ? [...prefs.deluxeOff, key] : prefs.deluxeOff.filter((k) => k !== key) }); setTargetOverride(null); }}>{name} · {count}</button>;
            })}
          </div>
        </details>
      )}
      <label className="check gauntlet-cookie">
        <input type="checkbox" checked={prefs.avoidCookies} onChange={(e) => { setPrefs({ ...prefs, avoidCookies: e.target.checked }); setTargetOverride(null); }} />
        {" "}Avoid solos that need a personal Event, Tower or Gym cookie (🥠); used only if nothing else fills the round
      </label>
      <details className="gauntlet-details">
        <summary>Skip solos marked with…</summary>
        <div className="chip-row">
          {DIFFICULTY_ICONS.map((d) => {
            const on = prefs.excludeIcons.includes(d.icon);
            return <button key={d.icon} type="button" className={`chip ${on ? "on" : ""}`} aria-pressed={on} title={d.label}
              onClick={() => { setPrefs({ ...prefs, excludeIcons: on ? prefs.excludeIcons.filter((i) => i !== d.icon) : [...prefs.excludeIcons, d.icon] }); setTargetOverride(null); }}>{d.icon} {d.label.split(":")[0]}</button>;
          })}
        </div>
      </details>
      {member && member.pairs.length === 0 && planMode === "roster" && <p className="warning">{member.displayName} has no imported roster, so nothing is ready. Import one on the Roster tab or plan with every pair.</p>}
      {!canEdit && member && <p className="helper">{isAdmin ? "This member isn't linked to a roster entry for saving." : `Progress for ${member.displayName} is read-only; you can save marks for your own roster entry.`}</p>}

      <div className="tab-row gauntlet-tabs" role="tablist">
        {TABS.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={`tab-button ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}</button>)}
      </div>
      {teamClear && member && memberId && (
        <ClearDialog data={data} catalog={catalog} lgKey={lgKey} member={member} memberId={memberId} usedElsewhere={usedElsewhere}
          boss={teamClear.boss} pairId={teamClear.pairId} onSaved={reloadMarks} onClose={() => setTeamClear(null)} onRosterChanged={onRosterChanged} />
      )}
      {tab === "clears" && member ? (
        <GauntletClears key={member.id} members={members} data={data} catalog={catalog} lgKey={lgKey} clears={clears} marks={access?.marks ?? []} memberIds={access?.memberIds ?? new Map()} member={member} memberId={memberId} canEdit={canEdit} usedElsewhere={usedElsewhere} displayNames={displayNames} onChanged={reloadMarks} onRosterChanged={onRosterChanged} onError={setError} />
      ) : !selected.length ? <div className="empty-state">Pick at least one boss.</div> : tab === "plan" ? planView : tab === "bosses" ? bossView : tab === "upgrades" ? upgradeView : effectsView}
    </section>
  );
}

function PairChip({ catalog, id }: { catalog: PairCatalog; id: string }) {
  const pair = catalog.byId.get(id);
  return pair ? <PairPortrait pair={pair} /> : <span className="pair-portrait-fallback">?</span>;
}

function mitigationText(intel: BossIntel, effect: PairEffect) {
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z]/g, "");
  const key = norm(effect.key);
  const row = effect.kind === "drop" ? intel.stats.find((r) => norm(r.stat) === key) : intel.statuses.find((r) => norm(r.status) === key || (key === "poison" && norm(r.status) === "badpoison"));
  const value = row?.mitigation.trim() ?? "";
  return value === "-" ? "" : /immune/i.test(value) ? "Immune" : value;
}
const mitigationRank = (value: string) => (/immune/i.test(value) ? 99 : Number(value));

function BossCandidates({ candidates, line }: { candidates: PlanEdge[]; line: (e: PlanEdge) => React.ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? candidates : candidates.slice(0, 8);
  return (
    <div className="gauntlet-candidates">
      {shown.length ? shown.map(line) : <div className="empty-state">No unused pair has an allowed solo for this boss.</div>}
      {candidates.length > 8 && <button className="ghost-button" type="button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${candidates.length}`}</button>}
    </div>
  );
}

function BossIntelView({ intel }: { intel: BossIntel }) {
  const weak = intel.weakness.filter((w, i, all) => w && all.indexOf(w) === i);
  return (
    <details className="gauntlet-details gauntlet-intel">
      <summary>Boss info{weak.length ? ` · weak to ${weak.join(", ")}` : ""}</summary>
      <div className="gauntlet-intel-grid">
        <div className="catalog-table-wrap"><table className="data-table compact">
          <thead><tr><th>Stat</th>{intel.bars.map((_, i) => <th key={i} className="num">Bar {i + 1}</th>)}<th className="num">Mitigation</th></tr></thead>
          <tbody>{intel.stats.map((s) => <tr key={s.stat}><td>{s.stat}</td>{intel.bars.map((_, i) => <td key={i} className="num">{s.bars[i] ?? ""}</td>)}<td className="num"><span className={`tag ${mitigationClass(s.mitigation)}`}>{s.mitigation}</span></td></tr>)}</tbody>
        </table></div>
        <div>
          <p className="helper">Status mitigation (higher resists more)</p>
          <div className="gauntlet-tags">{intel.statuses.map((s) => <span key={s.status} className={`tag ${mitigationClass(s.mitigation)}`}>{s.status} {s.mitigation}</span>)}</div>
          {intel.syncMove && <p className="helper">Sync move: {intel.syncMove.type} · {intel.syncMove.power} · {intel.syncMove.category}</p>}
          {intel.special && <p className="helper">{intel.special}</p>}
        </div>
      </div>
      {intel.bars.map((bar, i) => (
        <div className="gauntlet-bar" key={i}>
          <h4>Bar {i + 1}</h4>
          {bar.summary && <p className="gauntlet-summary">{bar.summary}</p>}
          {bar.skills.length > 0 && <ul>{bar.skills.map((s) => <li key={s}>{s}</li>)}</ul>}
          {(bar.start.length > 0 || bar.half.length > 0) && <p className="helper">
            {bar.start.length > 0 && <>Bar start: {bar.start.join("; ")}{bar.startMoves ? ` (${bar.startMoves})` : ""}. </>}
            {bar.half.length > 0 && <>Half bar: {bar.half.join("; ")}{bar.halfMoves ? ` (${bar.halfMoves})` : ""}.</>}
          </p>}
        </div>
      ))}
    </details>
  );
}
