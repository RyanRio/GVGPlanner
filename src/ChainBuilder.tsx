// Builds & Damage › Chains: attacks in a row against one battle, to see whether they clear it. Everyone can build and test them, without
// touching the battle plan; members and linked guests can also save theirs. An admin can put one in the plan.
import { shortRuleLabel } from "../shared/battle-rule.mjs";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChallengeExport } from "../shared/challenge-export.mjs";
import { AttemptEditor } from "./BattleAttemptEditor";
import { AttemptMoves, ChainBadge, ChainResult, chainSources, useChain, type ChainSetup } from "./ChainResult";
import { GuestBadge } from "./GuestBadge";
import { fieldIn } from "./lib/attack-chain";
import { chainKey, deleteAttackChain, fetchAttackChains, keepOpenChain, readOpenChain, saveAttackChain, type AttackChain, type ChainPick, type OpenChain } from "./lib/attack-chains-data";
import { attemptPattern } from "./lib/attempt-play";
import type { OpenBuild } from "./lib/battle-builds";
import { battleRule, battleRuleKey, newAttempt, type BattleAttempt } from "./lib/battle-plan";
import { knownDamage, type ChainReality } from "./lib/chain-reality";
import type { ClearChecker } from "./lib/clear-check";
import { useChainResults, worthPlaying, type ChainJob } from "./lib/chain-results";
import type { BuildAccess } from "./lib/member-builds-data";
import type { SavedSimulation } from "./lib/simulations-data";
import { damageProfile, teamFitsBattle, teamsForLeader, type TeamTemplate } from "./lib/team-planning";
import { rotationLink, takeLinkedChain } from "./lib/tool-link";
import type { TypePairEntry } from "./lib/type-pair-catalog";
import { message } from "./RotationNotes";
import type { OwnFolder } from "../shared/rotation-folders.mjs";
import { RotationFolderPicker } from "./RotationFolders";
import type { RotationWindowSetup } from "./RotationWindow";
import type { GymChallenge, ImportedMember, PairCatalog } from "./types";

/** Puts attempts in the plan; says why when it can't. */
export type PlanChain = (slot: number, circuit: number, attempts: BattleAttempt[]) => string | null;

export default function ChainBuilder({ challenge, exported, slot, circuit, circuitCount, onSelectBattle, templates, typeCatalog, simulations, members, catalog, access, isAdmin, readOnly, guestId, profileId, pick, onPicked, checker, onPlanChain, onChanged, folders, onFoldersChanged, windowSetup, onOpenBuild }: {
  challenge: GymChallenge; exported: ChallengeExport | null; slot: number; circuit: number; circuitCount: number; onSelectBattle: (slot: number, circuit: number) => void;
  templates: TeamTemplate[]; typeCatalog: TypePairEntry[]; simulations: SavedSimulation[]; /** With linked guests. */ members: ImportedMember[]; catalog: PairCatalog; access: BuildAccess;
  isAdmin: boolean; /** The shared guest login: nothing can be saved. */ readOnly: boolean; guestId: string | null; /** Whoever looks at it. */ profileId: string;
  /** To open instead of what was open last. */ pick: ChainPick | null; onPicked: () => void;
  /** What teams without a rotation are expected to do; null until it is loaded. */ checker: ClearChecker | null;
  /** null: not theirs to change. */ onPlanChain: PlanChain | null;
  /** The gym's rotation folders; null when they aren't theirs to fill. */ folders: OwnFolder[] | null; onFoldersChanged: () => Promise<void>;
  /** After a rotation was saved. */ onChanged: () => Promise<void>; windowSetup: RotationWindowSetup; onOpenBuild?: OpenBuild;
}) {
  const [saved, setSaved] = useState<AttackChain[] | null | undefined>(undefined);
  const [chain, setChain] = useState<OpenChain>(() => {
    const kept = readOpenChain(challenge.id);
    return kept?.attempts.length ? kept : { id: null, name: "", slot, circuit, attempts: [], changed: false };
  });
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const latest = useRef(chain);
  latest.current = chain;
  const put = (patch: Partial<OpenChain>, changed = true) => { setChain((c) => ({ ...c, ...patch, changed: changed || c.changed })); setNotice(""); setError(""); };
  const show = (next: OpenChain) => { setChain(next); setNotice(""); setError(""); };
  useEffect(() => keepOpenChain(challenge.id, chain.attempts.length || chain.id ? chain : null), [challenge.id, chain]);
  // The battle is the one picked for the whole page.
  useEffect(() => { if (chain.slot !== slot || chain.circuit !== circuit) onSelectBattle(chain.slot, chain.circuit); }, [chain.slot, chain.circuit]);
  const run = async (what: () => Promise<void>) => { setBusy(true); setError(""); try { await what(); } catch (e) { setError(message(e)); } finally { setBusy(false); } };
  useEffect(() => {
    let live = true;
    const linked = pick ? null : takeLinkedChain();
    fetchAttackChains(challenge.id).then((all) => {
      if (!live) return;
      setSaved(all);
      if (!linked) return;
      const found = all?.find((c) => c.id === linked);
      if (!found) setError("The linked chain was deleted."); else if (mayLeave.current()) open(found);
    }, (e) => { if (live) { setSaved([]); setError(message(e)); } });
    return () => { live = false; };
  }, [challenge.id]);

  const leader = challenge.leaders.find((l) => l.slotNumber === chain.slot) ?? challenge.leaders[0]!;
  const base = useMemo(() => (exported ? { exported, challenge, templates, access, catalog, members, simulations } : null), [exported, challenge, templates, access, catalog, members, simulations]);
  /** One per leader, made when it is needed. */
  const sources = useMemo(() => new Map<number, ReturnType<typeof chainSources>>(), [base]);
  const sourcesOf = (s: number) => { if (!base) return null; if (!sources.has(s)) sources.set(s, chainSources(s, base)); return sources.get(s)!; };
  /** A team without a rotation counts with what it did before. */
  const realityOf = (s: number, c: number, attempts: readonly BattleAttempt[]): ChainReality => ({ known: checker ? knownDamage(checker.project(s, c, [...attempts]).runs) : {}, reported: [] });
  const reality = useMemo(() => realityOf(chain.slot, chain.circuit, chain.attempts), [checker, chain.slot, chain.circuit, chain.attempts]);
  const setup: ChainSetup = {
    reality,
    attempts: chain.attempts, slot: chain.slot, circuit: chain.circuit, sources: exported && fieldIn(exported, chain.slot, chain.circuit) ? sourcesOf(chain.slot) : null, typeCatalog,
    onAttempt: (next) => put({ attempts: latest.current.attempts.map((a) => (a.id === next.id ? next : a)) }),
  };
  const view = useChain(setup);
  const listJobs = useMemo((): ChainJob[] => (exported ? (saved ?? []).flatMap((c) => (worthPlaying(c.attempts) && fieldIn(exported, c.slot, c.circuit)
    ? [{ key: c.id, attempts: c.attempts, sources: sourcesOf(c.slot)!, slot: c.slot, circuit: c.circuit, players: true, brief: true, reality: realityOf(c.slot, c.circuit, c.attempts) }] : [])) : []), [saved, sources, exported, checker]);
  const { answers } = useChainResults(listJobs);
  const teams = useMemo(() => {
    const all = teamsForLeader(templates, challenge, chain.slot), rule = battleRuleKey(challenge, chain.circuit, chain.slot);
    return { attack: all.filter((t) => t.purpose === "attack" && teamFitsBattle(t, damageProfile(t, typeCatalog, catalog.byId), rule, leader.weaknessType)), setup: all };
  }, [templates, challenge, chain.slot, chain.circuit, typeCatalog, catalog, leader.weaknessType]);

  const own = saved?.find((c) => c.id === chain.id) ?? null, mine = (c: AttackChain) => !readOnly && (isAdmin || c.createdBy === profileId), nameOf = (c: OpenChain) => c.name.trim() || `${leader.leaderName} C${c.circuit}`;
  const mayLeave = useRef<() => boolean>(() => true);
  mayLeave.current = () => !chain.changed || !chain.attempts.length || window.confirm(`"${nameOf(chain)}" has changes that aren't saved. Lose them?`);
  // From the battle plan or a rotation.
  useEffect(() => { if (!pick) return; if (mayLeave.current()) show({ ...pick, id: pick.id ?? null, changed: !pick.id && pick.attempts.length > 0 }); onPicked(); }, [pick]);
  function open(c: AttackChain) { show({ id: c.id, name: c.name, slot: c.slot, circuit: c.circuit, attempts: structuredClone(c.attempts), changed: false }); }
  const save = (copy: boolean) => run(async () => {
    const into = !copy && own && mine(own) ? own.id : null, name = nameOf(chain);
    const stored = await saveAttackChain(challenge.id, { ...chain, name: copy && own && name === own.name ? `${name.slice(0, 73)} (copy)` : name }, into);
    setSaved((all) => [stored, ...(all ?? []).filter((c) => c.id !== stored.id)]);
    open(stored); setNotice(`Saved as "${stored.name}".`);
  });
  const remove = (c: AttackChain) => { if (window.confirm(`Delete the chain "${c.name}"? This can't be undone.`)) void run(async () => { await deleteAttackChain(c.id); setSaved((all) => all?.filter((x) => x.id !== c.id)); if (chain.id === c.id) setChain((x) => ({ ...x, id: null, changed: true })); }); };
  const [copied, setCopied] = useState(false);
  const canKeep = !readOnly && saved !== null;
  const rule = shortRuleLabel(battleRuleKey(challenge, chain.circuit, chain.slot)) && battleRule(challenge, chain.circuit, chain.slot);
  return (
    <div className="step-body chain-builder">
      <p className="helper">Add attempts in the order they are played. Each starts from what the one before left.</p>
      {error && <p className="warning" role="alert">{error}</p>}
      {notice && <p className="helper" role="status">{notice}</p>}
      <section className="chain-open" aria-label="The open chain">
        <div className="damage-controls">
          <label className="field"><span>Name</span><input value={chain.name} maxLength={80} placeholder={`${leader.leaderName} C${chain.circuit}`} onChange={(e) => put({ name: e.target.value })} /></label>
          <label className="field"><span>Leader</span><select value={chain.slot} onChange={(e) => put({ slot: Number(e.target.value) })}>{challenge.leaders.map((l) => <option key={l.slotNumber} value={l.slotNumber}>{l.leaderName} · {l.weaknessType} weak</option>)}</select></label>
          <label className="field"><span>Circuit</span><select value={chain.circuit} onChange={(e) => put({ circuit: Number(e.target.value) })}>{Array.from({ length: Math.max(circuitCount, chain.circuit) }, (_, i) => <option key={i + 1} value={i + 1}>C{i + 1}</option>)}</select></label>
        </div>
        {rule && <p className="helper">{rule}</p>}
        {!setup.sources && <p className="warning">C{chain.circuit} has no enemy stats for this leader yet, so nothing can be worked out.</p>}
        {chain.attempts.length > 0 && <AttemptEditor attempts={chain.attempts} members={members} catalog={catalog} readOnly={false} withDays={false} teamOptions={teams} chain={setup.sources ? view.editing : undefined} onChange={(attempts) => put({ attempts })} />}
        <div className="button-row">
          <button className="ghost-button" type="button" disabled={chain.attempts.length >= 30} onClick={() => put({ attempts: [...chain.attempts, newAttempt("setup")] })}>+ Setup attempt</button>
          <button className={chain.attempts.length ? "ghost-button" : "primary-button"} type="button" disabled={chain.attempts.length >= 30} onClick={() => put({ attempts: [...chain.attempts, { ...newAttempt(), tickets: 1 }] })}>+ Attack attempt</button>
        </div>
        {chain.attempts.length > 0 && <ChainResult view={view} sources={setup.sources} slot={chain.slot} circuit={chain.circuit}>
          {onPlanChain && <button className="ghost-button" type="button" onClick={() => {
            if (!window.confirm(`Replace the planned attempts of ${leader.leaderName} C${chain.circuit} with this chain? The plan is only saved once you press Save plan.`)) return;
            const why = onPlanChain(chain.slot, chain.circuit, chain.attempts);
            if (why) setError(why);
          }}>Put in the battle plan</button>}
        </ChainResult>}
        <div className="button-row">
          {canKeep && chain.attempts.length > 0 && (!own || mine(own)) && (chain.changed || !own) && <button className="primary-button" type="button" disabled={busy} onClick={() => void save(false)}>Save chain</button>}
          {canKeep && own && <button className={mine(own) || !chain.changed ? "ghost-button" : "primary-button"} type="button" disabled={busy} onClick={() => void save(true)}>Save as copy</button>}
          {own && chain.changed && <button className="ghost-button" type="button" onClick={() => { if (mayLeave.current()) open(own); }}>Discard changes</button>}
          {own && !chain.changed && <button className="ghost-button" type="button" onClick={() => void run(async () => { await navigator.clipboard.writeText(rotationLink(null, { plan: challenge.id, tool: "chains", chain: own.id })); setCopied(true); window.setTimeout(() => setCopied(false), 2000); })}>{copied ? "Link copied" : "Copy link"}</button>}
          {(chain.attempts.length > 0 || own) && <button className="ghost-button" type="button" onClick={() => { if (mayLeave.current()) show({ id: null, name: "", slot: chain.slot, circuit: chain.circuit, attempts: [], changed: false }); }}>New chain</button>}
        </div>
        {own && folders && <RotationFolderPicker rotation={chainKey(own.id)} type={null} folders={folders} taken={[...challenge.leaders.map((l) => l.weaknessType), ...folders.map((f) => f.name)]} circuitCount={circuitCount} onChanged={onFoldersChanged} onError={setError} />}
        {readOnly && <p className="helper">With the shared guest login chains can't be saved. This one stays in this browser.</p>}
        {!readOnly && saved === null && <p className="helper">Chains can't be saved yet, because the database hasn't been updated for them. This one stays in this browser.</p>}
      </section>
      {(saved?.length ?? 0) > 0 && (
        <section className="saved-chains" aria-label="Saved chains">
          <h3>Saved chains</h3>
          <ul className="rotation-list">
            {saved!.map((c) => (
              <li key={c.id} className={mine(c) ? "deletable" : ""}>
                <button type="button" className="rotation-row" aria-current={c.id === chain.id ? "true" : undefined} onClick={() => { if (c.id !== chain.id && mayLeave.current()) open(c); }}>
                  <span><strong>{c.name}</strong> <GuestBadge name={c.guestName} /><small>{challenge.leaders.find((l) => l.slotNumber === c.slot)?.leaderName} C{c.circuit} · {attemptPattern(c.attempts)}</small></span>
                  <ChainBadge answer={answers.get(c.id)} />
                </button>
                {mine(c) && <button type="button" className="ghost-button danger rotation-delete" disabled={busy} aria-label={`Delete ${c.name}`} onClick={() => remove(c)}>Delete</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {setup.sources && <AttemptMoves view={view} chain={setup} challenge={challenge} exported={exported} templates={templates} typeCatalog={typeCatalog} simulations={simulations} circuitCount={circuitCount}
        members={members} catalog={catalog} access={access} isAdmin={isAdmin} readOnly={readOnly} guestId={guestId} setup={windowSetup} onOpenBuild={onOpenBuild} onSaved={onChanged} />}
    </div>
  );
}
