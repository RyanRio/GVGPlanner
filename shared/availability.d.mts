export type AvailabilityKind = "free" | "busy" | "tentative";
export interface ScheduleEntry {
  id: string | null;
  memberId: string;
  kind: AvailabilityKind;
  days: number[] | null;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  startAt: string | null;
  endAt: string | null;
  note: string | null;
  source: string | null;
}
export interface MemberProfile {
  memberId: string;
  timezone: string | null;
  note?: string | null;
}
export interface GymAvailability {
  profiles: MemberProfile[];
  entries: ScheduleEntry[];
}
/** Only what the web app uses; the bot and CLI import the rest untyped. */
export function normalizeEntry(row: Record<string, unknown>): ScheduleEntry;
export function eventAvailability(
  availability: GymAvailability,
  startAt: string | null | undefined,
  now?: number,
  dayCount?: number,
): Map<string, number[]>;
