export type TicketRelease = "all" | "daily";
export interface TicketRules {
  release: TicketRelease;
  /** Most attacks (setup runs included) a player is given on one day; null = no limit. */
  attacksPerDay: number | null;
  /** Players with their own limit, by member id. */
  playerAttacksPerDay: Record<string, number>;
}
export const EVENT_TICKETS: number;
export const EVENT_DAYS: number;
export const DEFAULT_ATTACKS_PER_DAY: number;
export const MAX_ATTACKS_PER_DAY: number;
export function ticketRules(
  strategy: { ticketRelease?: string | null; attacksPerDay?: number | null; playerAttacksPerDay?: Record<string, number> } | null | undefined,
  startAt: string | null | undefined,
): TicketRules;
export function attackLimit(rules: TicketRules, memberId: string): number | null;
export function ticketsReleased(day: number, release: TicketRelease): number;
export function dayAffording(total: number, release: TicketRelease): number | null;
export function describeRelease(release: TicketRelease): string;
