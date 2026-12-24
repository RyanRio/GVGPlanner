// The game's icons for an effect: SyncPairsTracker's images (loaded from there, like the pair icons), and for what it lacks copies in
// public/effect-icons, taken from Pomatools. A circle has one per kind. Supereffective Up Next has only its words, in Pomatools too.
import { GEAR_TYPE_NAMES } from "../../shared/gear-sets.mjs";
import type { Effect } from "./rotation-rows";

const STATUS: Readonly<Record<string, string>> = {
  paralyzed: "status_paralysis", burned: "status_burn", poisoned: "status_poison", "badly poisoned": "status_badpoison", asleep: "status_sleep", frozen: "status_freeze",
  flinching: "interference_flinch", confused: "interference_confusion", trapped: "interference_trap",
};
const STAT: Partial<Record<Effect["icon"], string>> = { attack: "attack", "special-attack": "spatk", defense: "defense", "special-defense": "spdef", speed: "speed", crit: "crit" };
const PLAIN: Partial<Record<Effect["icon"], string>> = { "break-special": "break_special", "break-physical": "break_physical" };
const GROUND: Readonly<Record<string, string>> = {
  "electric terrain": "terrain_electric", "grassy terrain": "terrain_grassy", "psychic terrain": "terrain_psychic", sunny: "weather_sun", sun: "weather_sun", rainy: "weather_rain", rain: "weather_rain",
  sandstorm: "weather_sand", hail: "weather_hail", hailstorm: "weather_hail",
};

const OWN: Partial<Record<Effect["icon"], string>> = { smun: "boost_special", pmun: "boost_physical", syncmun: "boost_sync" };
const REDUCTION: readonly [RegExp, string][] = [[/physical (dr|damage reduction)/, "reduction_physical"], [/special (dr|damage reduction)/, "reduction_special"], [/gauge acceleration/, "gauge_acceleration"]];
const own = (file: string) => `${import.meta.env?.BASE_URL ?? "/"}effect-icons/${file}.png`;
/** Where the pair and effect icons are loaded from. */
export const TRACKER_ICONS = "https://pomasters.github.io/SyncPairsTracker/";

/** Addresses of its icons; none when the game's icon isn't known. */
export function effectIcons(effect: Effect): string[] {
  if (effect.kinds) return effect.kinds.map((kind) => own(`circle_${kind.toLowerCase()}`));
  const mine = OWN[effect.icon] ?? (effect.icon === "reduction" ? REDUCTION.find(([name]) => name.test(effect.label.toLowerCase()))?.[1] : undefined);
  if (mine) return [own(mine)];
  const tracker = trackerIcon(effect);
  return tracker ? [TRACKER_ICONS + tracker] : [];
}

function trackerIcon(effect: Effect): string | null {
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
