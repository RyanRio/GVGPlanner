// A calculated damage figure: the average of the damage rolls, expandable to the range and the 25th/50th/75th
// percentiles (src/lib/damage-distribution.ts).
import type { DamageStats } from "./lib/damage-distribution";

export function DamageFigure({ stats, format, suffix = "" }: { stats: DamageStats; format: (n: number) => string; suffix?: string }) {
  const method = stats.method === "exact" ? "exact over every roll combination" : "from 4,000 seeded random roll combinations";
  return (
    <details className="damage-figure">
      <summary title="Average of the 11 damage rolls. Open for the range and quartiles.">
        {format(stats.mean)}{suffix}<small className="damage-figure-tag">avg</small>
      </summary>
      <dl className="damage-quartiles" title={`Percentiles ${method}; every hit rolls independently.`}>
        <div><dt>Range</dt><dd>{format(stats.min)}–{format(stats.max)}</dd></div>
        <div><dt>25th</dt><dd>{format(stats.p25)}</dd></div>
        <div><dt>Median</dt><dd>{format(stats.p50)}</dd></div>
        <div><dt>75th</dt><dd>{format(stats.p75)}</dd></div>
      </dl>
    </details>
  );
}
