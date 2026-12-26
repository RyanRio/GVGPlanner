// Editor for one gear slot, shared by the gear set form (GearManager) and the comparison (GearCompare).
import { useMemo, useState } from "react";
import type { EngineGearCatalog, EngineGearPiece } from "@battleplanner/engine";
import { GEAR_TYPE_NAMES, gearStatLabel, type GearPieceData, type GearSlotName, type SkillGearPieceData } from "../shared/gear-sets.mjs";
import type { BattleKit } from "./lib/battle-engine";

const familyLabel: Record<string, string> = { moveDamage: "Moves", syncMoveDamage: "Sync moves", damageReduction: "Damage reduction (not modelled)" };

/** One piece of a gear set: empty, type gear, or skill gear (feather, themes, stats, effects). */
export function GearSlotEditor({ slot, piece, kit, gc, onChange }: {
  slot: GearSlotName; piece: GearPieceData | null; kit: BattleKit; gc: EngineGearCatalog; onChange: (p: GearPieceData | null) => void;
}) {
  const [themeQuery, setThemeQuery] = useState("");
  const [effectQuery, setEffectQuery] = useState("");
  const [family, setFamily] = useState("");
  const kind = piece?.kind ?? "";
  const skill = piece?.kind === "skill" ? piece : null;
  const pool = useMemo(() => kit.engine.skillStatPool(gc, slot, skill?.featherId), [kit, gc, slot, skill?.featherId]);
  const themes = useMemo(() => kit.engine.allowedThemeIds(gc, skill?.featherId), [kit, gc, skill?.featherId]);
  const effects = useMemo(() => kit.engine.allowedEffectIds(gc, skill?.featherId), [kit, gc, skill?.featherId]);
  const problems = kit.engine.gearPieceProblems(gc, slot, piece as EngineGearPiece | null);
  const update = (patch: Partial<SkillGearPieceData>) => skill && onChange({ ...skill, ...patch });

  function pickFeather(id: string) {
    if (!skill) return;
    const feather = gc.skillGear.feathers.find((f) => f.itemId === id);
    if (feather?.kind === "special") {
      // Special feathers roll fixed themes and effects, and fixed stats.
      const statPool = kit.engine.skillStatPool(gc, slot, id);
      onChange({ kind: "skill", featherId: id, themeIds: kit.engine.allowedThemeIds(gc, id), effectIds: kit.engine.allowedEffectIds(gc, id),
        stats: statPool.map((p) => ({ stat: p.stat, value: p.max })) });
    } else update({ featherId: id || null });
  }

  const themeMatches = themes.map((id) => gc.skillGear.themes[id]!).filter((t) => t && !skill?.themeIds.includes(t.themeId)
    && t.name.toLowerCase().includes(themeQuery.trim().toLowerCase()));
  const tokens = effectQuery.toLowerCase().split(/\s+/).filter(Boolean);
  // A piece can roll the same effect more than once, so one that is picked can be picked again.
  const effectMatches = effects.map((id) => gc.skillGear.effects[id]!).filter((e) => e
    && (!family || e.family === family) && tokens.every((q) => `${e.name} ${e.description}`.toLowerCase().includes(q)));

  return (
    <fieldset className="gear-slot">
      <legend>{slot}</legend>
      <label className="field"><span>Gear</span>
        <select value={kind} onChange={(e) => onChange(e.target.value === "type" ? { kind: "type", typeId: null }
          : e.target.value === "skill" ? { kind: "skill", featherId: null, themeIds: [], stats: [], effectIds: [] } : null)}>
          <option value="">Empty</option><option value="type">Type gear (3★ Lv 15)</option><option value="skill">Skill gear</option>
        </select></label>
      {piece?.kind === "type" && (
        <label className="field"><span>Type</span>
          <select value={piece.typeId ?? ""} onChange={(e) => onChange({ kind: "type", typeId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">The team's attack type</option>
            {GEAR_TYPE_NAMES.map((t, i) => <option key={t} value={i + 1}>{t}</option>)}
          </select></label>
      )}
      {skill && (
        <>
          <label className="field"><span>Feather (optional)</span>
            <select value={skill.featherId ?? ""} onChange={(e) => pickFeather(e.target.value)}>
              <option value="">Not stated (any feather)</option>
              <optgroup label="Standard">{gc.skillGear.feathers.filter((f) => f.kind === "standard").map((f) => <option key={f.itemId} value={f.itemId}>{f.name}</option>)}</optgroup>
              <optgroup label="Special (fixed themes and effects)">{gc.skillGear.feathers.filter((f) => f.kind === "special").map((f) => <option key={f.itemId} value={f.itemId}>{f.name}</option>)}</optgroup>
            </select></label>
          <div className="gear-picker">
            <span className="gear-picker-label">Themes ({skill.themeIds.length}/3)</span>
            <div className="chip-row">{skill.themeIds.map((id) => (
              <button key={id} type="button" className="chip" onClick={() => update({ themeIds: skill.themeIds.filter((x) => x !== id) })}>{gc.skillGear.themes[id]?.name ?? id} ×</button>
            ))}</div>
            {skill.themeIds.length < 3 && (
              <>
                <input aria-label={`${slot} theme search`} placeholder="Search themes (type, region, group)" value={themeQuery} onChange={(e) => setThemeQuery(e.target.value)} />
                <div className="chip-row options">{themeMatches.slice(0, 40).map((t) => (
                  <button key={t.themeId} type="button" className="chip option" onClick={() => { update({ themeIds: [...skill.themeIds, t.themeId] }); setThemeQuery(""); }}>{t.name}</button>
                ))}</div>
              </>
            )}
          </div>
          <div className="gear-picker">
            <span className="gear-picker-label">Stats ({skill.stats.length}/3)</span>
            {skill.stats.map((st, i) => {
              const entry = pool.find((p) => p.stat === st.stat);
              const values = entry ? Array.from({ length: (entry.max - entry.min) / entry.coefficient + 1 }, (_, k) => entry.min + k * entry.coefficient) : [st.value];
              return (
                <div key={i} className="gear-stat-row">
                  <select aria-label={`${slot} stat ${i + 1}`} value={st.stat} onChange={(e) => {
                    const next = pool.find((p) => p.stat === e.target.value)!;
                    update({ stats: skill.stats.map((x, j) => (j === i ? { stat: next.stat, value: next.min } : x)) });
                  }}>
                    {pool.filter((p) => p.stat === st.stat || !skill.stats.some((x) => x.stat === p.stat)).map((p) => <option key={p.stat} value={p.stat}>{gearStatLabel(p.stat)}{p.engineUses ? "" : " (not used for damage)"}</option>)}
                    {!entry && <option value={st.stat}>{gearStatLabel(st.stat)}</option>}
                  </select>
                  <select aria-label={`${slot} stat ${i + 1} value`} value={st.value} onChange={(e) => update({ stats: skill.stats.map((x, j) => (j === i ? { ...x, value: Number(e.target.value) } : x)) })}>
                    {values.map((v) => <option key={v} value={v}>+{v}</option>)}
                  </select>
                  <button type="button" className="link-button" onClick={() => update({ stats: skill.stats.filter((_, j) => j !== i) })}>Remove</button>
                </div>
              );
            })}
            {skill.stats.length < 3 && pool.some((p) => !skill.stats.some((x) => x.stat === p.stat)) && (
              <button type="button" className="ghost-button" onClick={() => {
                // Damage stats (Atk / Sp. Atk) first.
                const free = pool.filter((p) => !skill.stats.some((x) => x.stat === p.stat));
                const next = free.find((p) => p.engineUses) ?? free[0]!;
                update({ stats: [...skill.stats, { stat: next.stat, value: next.max }] });
              }}>Add stat</button>
            )}
          </div>
          <div className="gear-picker">
            <span className="gear-picker-label">Effects ({skill.effectIds.length}/3, the same one can count twice)</span>
            <div className="chip-row">{skill.effectIds.map((id, i) => (
              <button key={i} type="button" className="chip" title={gc.skillGear.effects[id]?.description}
                onClick={() => update({ effectIds: skill.effectIds.filter((_, j) => j !== i) })}>{gc.skillGear.effects[id]?.name ?? id} ×</button>
            ))}</div>
            {skill.effectIds.length < 3 && (
              <>
                <div className="gear-stat-row">
                  <input aria-label={`${slot} effect search`} placeholder="Search effects, e.g. physical 3, burn, rain" value={effectQuery} onChange={(e) => setEffectQuery(e.target.value)} />
                  <select aria-label={`${slot} effect kind`} value={family} onChange={(e) => setFamily(e.target.value)}>
                    <option value="">All kinds</option>{Object.entries(familyLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                <div className="chip-row options">
                  {effectMatches.slice(0, 30).map((e) => (
                    <button key={e.passiveSkillId} type="button" className="chip option" title={e.description}
                      onClick={() => { update({ effectIds: [...skill.effectIds, e.passiveSkillId] }); setEffectQuery(""); }}>{e.name}</button>
                  ))}
                  {effectMatches.length > 30 && <small className="muted-text">{effectMatches.length - 30} more: narrow the search</small>}
                </div>
              </>
            )}
          </div>
        </>
      )}
      {problems.length > 0 && <small className="warning">{problems.join(" ")}</small>}
    </fieldset>
  );
}
