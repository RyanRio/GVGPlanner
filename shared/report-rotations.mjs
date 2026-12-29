// Which saved rotation a reported run was: the planned one if the planned team was used, else one that somebody picked, else every one
// with the same three pairs and tickets. Shared by the site's list of reported rotations and the Rampardos bot. Pure: no I/O.

/** The same pairs in any order. */
export const samePairs = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
export const pairsKey = (pairIds) => [...pairIds].sort().join(",");
/** A team somebody named in full. */
export const isTeam = (team) => Array.isArray(team) && new Set(team).size === 3;

/** Whether a run was cheered. The bot writes "Cheer: <name>" in the notes when a screenshot shows a cheer by somebody it can't match. */
export const wasCheered = ({ cheerMemberId = null, cheerPairId = null, notes = "" }) => Boolean(cheerMemberId || cheerPairId) || /(^|\n| · )Cheer: \S/.test(notes ?? "");

/**
 * The rotations a run can have been, the likeliest first. `rotations`: [{ key, pairIds, tickets, ids }] with every version's id.
 * `planned`: the attempt it was reported for, if any.
 */
export function rotationsOfRun({ team, tickets, rotationSimulationId = null }, planned, rotations) {
  if (!isTeam(team)) return [];
  const same = rotations.filter((r) => samePairs(r.pairIds, team)), picked = rotationSimulationId ? same.find((r) => r.ids.includes(rotationSimulationId)) : null;
  // A planned rotation can be played with other tickets than it is made for; any other one only counts with its own.
  const meant = planned?.play?.rotation ? same.find((r) => r.key === planned.play.rotation && r.tickets === tickets) : null;
  return [...new Set([picked, meant, ...same.filter((r) => r.tickets === tickets)])].filter(Boolean);
}
