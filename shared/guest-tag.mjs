// What guests made carries the name they typed (guest_name). Shown wherever a team or rotation is named: as a badge on the site, and in
// front of the name in lists, menus and the bot, where a long name can't cut it off.
export const guestTag = (guestName) => `Guest ${guestName}`;
export const nameWithGuest = ({ name, guestName }) => (guestName ? `[${guestTag(guestName)}] ${name}` : name);
/** The same guest, as far as a typed name can tell. The database compares them the same way. */
export const sameGuest = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();
