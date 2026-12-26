import { guestTag } from "../shared/guest-tag.mjs";

/** On what a guest made: someone linked to the gym's Discord bot who isn't a member. */
export const GuestBadge = ({ name }: { name: string | null | undefined }) => (name ? <span className="badge guest-badge" title="Made by a guest, not a gym member">{guestTag(name)}</span> : null);
