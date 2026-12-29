// The invented gym of a rehearsal (docs/REHEARSAL.md).
export const GUILD = '900000000000000001', CHANNEL = '900000000000000002', OFFICER = '900000000000000100';
/** Strongest roster first. */
export const PLAYERS = ['Ash Tree', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Ginkgo', 'Hazel', 'Ironwood', 'Juniper', 'Katsura', 'Larch', 'Maple', 'Nutmeg', 'Oak', 'Pine', 'Quince', 'Rowan', 'Spruce', 'Teak'];
export const GUESTS = ['Visitor Moss', 'Visitor Fern'];
export const PASSWORD = 'Rehearsal123!';
/** Their Discord ids: players from …101, guests from …201. */
export function discordId(name) {
  const at = (list) => list.findIndex((n) => n.toLowerCase() === name.toLowerCase()) + 1, player = at(PLAYERS), guest = at(GUESTS);
  if (!player && !guest) throw new Error(`Nobody is called ${name}. Players: ${PLAYERS.join(', ')}. Guests: ${GUESTS.join(', ')}.`);
  return player ? `9000000000000001${String(player).padStart(2, '0')}` : `9000000000000002${String(guest).padStart(2, '0')}`;
}
export const slugOf = (name) => name.toLowerCase().replace(/\W+/g, '-');
export const emailOf = (name) => `${slugOf(name)}@rehearsal.local`;
