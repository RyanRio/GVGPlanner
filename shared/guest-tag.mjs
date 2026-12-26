// What guests made carries their name (guest_name). Shown wherever a team or rotation is named: as a badge on the site, and in front of
// the name in lists, menus and the bot, where a long name can't cut it off.
export const guestTag = (guestName) => `Guest ${guestName}`;
export const nameWithGuest = ({ name, guestName }) => (guestName ? `[${guestTag(guestName)}] ${name}` : name);
