// Passive skill names + descriptions for the sync grid editor's detail panel. BattleKit keeps only passive names,
// so this re-reads mechanics.json at the same versioned URL loadBattleKit uses (served from the HTTP cache).
import type { BattleKit } from "./battle-engine";

export type PassiveTexts = Map<number, { name: string; description: string }>;
let textsPromise: Promise<PassiveTexts> | null = null;

export function loadPassiveTexts(kit: BattleKit): Promise<PassiveTexts> {
  textsPromise ??= (async () => {
    const url = `${import.meta.env.BASE_URL}battle-data/mechanics.json?v=${kit.manifest.dataVersion}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Battle data mechanics.json is missing (${response.status}).`);
    const raw = (await response.json()) as { passives: Array<{ id: number; name: string; description: string }> };
    return new Map(raw.passives.map((p) => [p.id, { name: p.name, description: p.description }]));
  })();
  textsPromise.catch(() => { textsPromise = null; });
  return textsPromise;
}
