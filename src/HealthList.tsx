// What each enemy has left: the average, and as an error bar what it is when every roll so far was high or low (lib/enemy-health.ts).
import { formatDamage } from "./lib/damage-log";
import type { EnemyHealth } from "./lib/enemy-health";

export function HealthFigure({ enemy }: { enemy: EnemyHealth }) {
  const { left, maxHp, down } = enemy;
  if (down) return <span className="hp-left"><strong>Down</strong></span>;
  if (!left || !maxHp) return <span className="hp-left"><strong>{formatDamage(enemy.dealt)}</strong> <small>dealt, HP unknown</small></span>;
  const [low, high] = [left.low < 1000 ? "0" : formatDamage(left.low), formatDamage(left.high)];
  return <span className="hp-left"><strong>{formatDamage(left.mean)}</strong>{low !== high && <small> {low}–{high}</small>}{enemy.gone > 0 && <small> · down {Math.min(99, Math.round(enemy.gone * 100))}%</small>}</span>;
}

export function HealthBar({ enemy: { left, maxHp } }: { enemy: EnemyHealth }) {
  if (!left || !maxHp) return null;
  const at = (n: number) => (n / maxHp) * 100;
  return (
    <span className="hp-track" aria-hidden="true">
      <span className="hp-fill" style={{ width: `${at(left.mean)}%` }} />
      {left.high > left.low && <span className="hp-range" style={{ left: `${at(left.low)}%`, width: `${at(left.high - left.low)}%` }} />}
    </span>
  );
}

export const HealthList = ({ health, title = "Health left" }: { health: readonly EnemyHealth[]; title?: string }) => (
  <div className="hp-list" role="group" aria-label={title}>
    <small className="hp-title">{title}</small>
    <ul>
      {health.map((e) => <li key={e.id} className={e.down ? "down" : ""}><span className="hp-name">{e.label}</span><HealthFigure enemy={e} /><HealthBar enemy={e} /></li>)}
    </ul>
  </div>
);
