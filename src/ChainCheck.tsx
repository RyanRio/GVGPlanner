// Under "The stage falls": the same attacks played by one of the players, and the gear % they need (ChainGear.tsx). Without a player,
// everybody is at full investment, as in the attacks themselves.
import { useEffect, useMemo, useState } from "react";
import { damageOfAttack, leftText, luckNote, outcomeOf, outcomeText, type ChainAttack, type ChainField } from "./lib/attack-chain";
import type { BattleKit } from "./lib/battle-engine";
import { canPlay, playedBy, type PlayedChain } from "./lib/chain-player";
import { formatDamage } from "./lib/damage-log";
import { healthAtEnd } from "./lib/enemy-health";
import type { BuildAccess } from "./lib/member-builds-data";
import type { TeamTemplate } from "./lib/team-planning";
import type { ImportedMember, PairCatalog } from "./types";
import { ChainGear } from "./ChainGear";

/** `attacks` must keep its identity while nothing changed. */
export function ChainCheck({ kit, attacks, field, delaySync, leaderType, teams, members, access, catalog }: {
  kit: BattleKit; attacks: readonly ChainAttack[]; field: ChainField; /** How the attacks were played (ChainGearQuery). */ delaySync: boolean; leaderType: string; teams: readonly TeamTemplate[]; members: readonly ImportedMember[]; access: BuildAccess; catalog: PairCatalog;
}) {
  const [memberId, setMemberId] = useState("");
  const [played, setPlayed] = useState<{ member: ImportedMember; attacks: readonly ChainAttack[]; result: PlayedChain | string } | null>(null);
  const able = useMemo(() => members.filter((m) => canPlay(attacks, m)), [members, attacks]);
  const member = able.find((m) => m.id === memberId) ?? null;
  useEffect(() => {
    if (!member) return;
    let stale = false;
    const done = (result: PlayedChain | string) => { if (!stale) setPlayed({ member, attacks, result }); };
    playedBy(member, attacks, { kit, field, leaderType, teams, access, catalog }).then(done, (e) => done(e instanceof Error ? e.message : String(e)));
    return () => { stale = true; };
  }, [member, attacks, kit, field, leaderType, teams, access, catalog]);
  const own = member && played?.member === member && played.attacks === attacks ? played.result : null;
  const lacking = members.length - able.length;
  return (
    <div className="chain-check">
      {members.length > 0 && (
        <label className="field"><span>Played by</span>
          <select value={member?.id ?? ""} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">Full investment</option>
            {able.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.id === access.mySlug ? " (you)" : ""}</option>)}
          </select>
          {lacking > 0 && <small>{lacking} {lacking === 1 ? "player doesn't" : "players don't"} have every pair.</small>}
        </label>
      )}
      {!member ? <ChainGear kit={kit} attacks={attacks} field={field} delaySync={delaySync} leaderType={leaderType} teams={teams} catalog={catalog} />
        : own === null ? <p>Working it out…</p>
        : typeof own === "string" ? <p className="warning">{own}</p>
        : <>
          <PlayerOutcome kit={kit} field={field} member={member} played={own} />
          <ChainGear kit={kit} attacks={own.attacks} field={field} delaySync leaderType={leaderType} teams={teams} catalog={catalog} />
        </>}
    </div>
  );
}

function PlayerOutcome({ kit, field, member, played: { attacks, notes } }: { kit: BattleKit; field: ChainField; member: ImportedMember; played: PlayedChain }) {
  const health = healthAtEnd(attacks.at(-1)!.session), { outcome } = useMemo(() => outcomeOf(kit, attacks, field), [kit, attacks, field]);
  const text = outcomeText(outcome, attacks.length);
  return (
    <div className={`player-outcome ${outcome.kind}`} role="status">
      <strong>With {member.displayName}: {text[0]!.toLowerCase() + text.slice(1)}</strong>
      {[
        attacks.map((a, i) => `${attacks.length > 1 ? `Attack ${i + 1}: ` : "Damage: "}${formatDamage(damageOfAttack(a.session))}`).join(", "),
        outcome.kind === "stands" ? leftText(health) : "", luckNote(outcome), ...notes,
      ].filter(Boolean).map((t) => <small key={t}>{t}.</small>)}
    </div>
  );
}
