export function guestTag(guestName: string): string;
export function nameWithGuest(named: { name: string; guestName?: string | null }): string;
export function sameGuest(a: string | null | undefined, b: string | null | undefined): boolean;
