// The lucky skill of one pair's build: the pair's own cookies (Gym Battle, named, Tower) before the ones every pair can get, with
// what the chosen one does.
import type { ReactNode } from "react";
import type { BattleKit, EnginePair } from "./lib/battle-engine";

const COOKIES = { "gym-battle": "Gym Battle Lucky Cookie", own: "This pair's own cookie", tower: "Tower Lucky Cookie" } as const;

/** `kit` and `pair` are null until loaded; the list is empty then, and the chosen skill stays chosen. */
export function LuckySkillField({ kit, pair, value, onChange, noneAllowed = true }: {
  kit: BattleKit | null; pair: EnginePair | null; value: number | null; onChange: (id: number | null) => void; noneAllowed?: boolean;
}) {
  const skills = kit && pair ? kit.engine.luckySkillsFor(pair) : [];
  const group = (label: string, cookie?: keyof typeof COOKIES): ReactNode => {
    const list = skills.filter((s) => s.cookie === cookie);
    return list.length > 0 && <optgroup key={label} label={label}>{list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>;
  };
  const text = value === null ? "" : kit?.passiveTexts.get(value)?.description ?? "";
  return (
    <label className="field"><span>Lucky skill</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        {(noneAllowed || value === null) && <option value="">None</option>}
        {(Object.keys(COOKIES) as (keyof typeof COOKIES)[]).map((cookie) => group(COOKIES[cookie], cookie))}
        {group("Any pair")}
        {value !== null && !skills.some((s) => s.id === value) && <option value={value}>{kit?.passiveNames.get(value) ?? `Lucky skill ${value}`}</option>}
      </select>
      {text && <small className="muted-text">{text}</small>}</label>
  );
}
