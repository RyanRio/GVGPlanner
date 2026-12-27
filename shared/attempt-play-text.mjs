// How a planned attempt is played (src/lib/attempt-play.ts), in words a gym member can act on. Shared by the site, the Rampardos bot and
// the posted plans. Pure: no I/O.

const damageText = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));
const rank = (n) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;

/** What an attempt leaves on the enemies: "Def −6, Fairy rebuff −3, confused, 2.0M damage to the center"; "" for nothing. */
export function leavesText(ends, leaderType) {
  const { defenseRank, specialDefenseRank, rebuffRanks, conditions = [], breaks = [], damage, hp } = ends ?? {};
  return [
    ...(defenseRank ? [`Def ${rank(defenseRank)}`] : []), ...(specialDefenseRank ? [`Sp. Def ${rank(specialDefenseRank)}`] : []),
    ...(rebuffRanks ? [`${leaderType} rebuff −${rebuffRanks}`] : []), ...conditions.map((c) => c.toLowerCase()),
    ...breaks.map((b) => (b === "special" ? "Special Break" : "Physical Break")),
    ...(damage?.center ? [`${damageText(damage.center)} damage to the center`] : []), ...(damage?.side ? [`${damageText(damage.side)} damage to each side`] : []),
    ...(hp ? [`HP ${[hp.center, hp.left, hp.right].map(damageText).join(" · ")}`] : []),
  ].join(", ");
}

/**
 * What to do in an attempt, without a period; "" when only the team and tickets are planned. `nameOf`: rotation key → its name, or
 * null for one that isn't saved any more.
 */
export function playText(play, leaderType, nameOf = () => "") {
  if (!play) return "";
  const cheer = play.cheer ? ", with a cheer" : "";
  if (play.ends) {
    const leaves = leavesText(play.ends, leaderType);
    return leaves ? `Goal: leave the enemies with ${leaves}` : "";
  }
  if (play.rotation) {
    const name = nameOf(play.rotation);
    if (name === null && !play.own) return "Its rotation was deleted, ask an officer what to play";
    return `Play ${name ? `“${name}”` : "the saved rotation"}${play.own ? " as changed for this battle" : ""}${cheer}`;
  }
  return play.own ? `Play the moves made for this battle${cheer}` : "";
}
