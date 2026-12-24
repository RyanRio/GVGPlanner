// The game's icon for an effect, among SyncPairsTracker's images (loaded from there, like the pair icons). It has none for the "Up
// Next" boosts, so those wear the icon of the attacks they boost; Supereffective Up Next and circles have only their words.
import { GEAR_TYPE_NAMES } from "../../shared/gear-sets.mjs";
import type { Effect } from "./rotation-rows";

const STATUS: Readonly<Record<string, string>> = {
  paralyzed: "status_paralysis", burned: "status_burn", poisoned: "status_poison", "badly poisoned": "status_badpoison", asleep: "status_sleep", frozen: "status_freeze",
  flinching: "interference_flinch", confused: "interference_confusion", trapped: "interference_trap",
};
const STAT: Partial<Record<Effect["icon"], string>> = { attack: "attack", "special-attack": "spatk", defense: "defense", "special-defense": "spdef", speed: "speed", crit: "crit" };
const PLAIN: Partial<Record<Effect["icon"], string>> = { smun: "category_special", pmun: "category_physical", "break-special": "break_special", "break-physical": "break_physical" };
const GROUND: Readonly<Record<string, string>> = {
  "electric terrain": "terrain_electric", "grassy terrain": "terrain_grassy", "psychic terrain": "terrain_psychic", sunny: "weather_sun", sun: "weather_sun", rainy: "weather_rain", rain: "weather_rain",
  sandstorm: "weather_sand", hail: "weather_hail", hailstorm: "weather_hail",
};

export function effectIcon(effect: Effect): string | null {
  const name = effect.label.toLowerCase();
  const stat = STAT[effect.icon];
  if (stat) return `images/stats/${(effect.value ?? 0) < 0 ? "lower" : "raise"}_${stat}.png`;
  if (effect.icon === "rebuff") return effect.typeId ? `images/field/rebuffd_${GEAR_TYPE_NAMES[effect.typeId - 1]!.toLowerCase()}.png` : null;
  if (effect.icon === "status") return STATUS[name] ? `images/${STATUS[name]}.png` : null;
  if (effect.icon === "field") {
    const ground = name.replace(/^ex /, ""), zone = ground.match(/^(\w+) zone$/)?.[1];
    const file = zone ? `zone_${zone}` : GROUND[ground];
    return file ? `images/field/${file}.png` : null;
  }
  return PLAIN[effect.icon] ? `images/${PLAIN[effect.icon]}.png` : null;
}
