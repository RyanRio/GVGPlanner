// The name a guest typed, kept in this browser. The guest login is shared, so this is all that tells guests apart. Every guest write asks
// for it (requireGuestName), and GuestName.tsx shows the question.
import { useSyncExternalStore } from "react";

const KEY = "gvg-guest-name";
export const GUEST_NAME_LENGTH = 30;
/** As the database stores it (clean_guest_name). */
export const cleanGuestName = (text: string) => text.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, GUEST_NAME_LENGTH).trim();

const listeners = new Set<() => void>();
let current: string | null = null;
let waiting: ((name: string | null) => void)[] = [];
let asking = false;
const emit = () => listeners.forEach((l) => l());

export function guestName(): string {
  if (current === null) {
    try { current = cleanGuestName(window.localStorage.getItem(KEY) ?? ""); } catch { current = ""; }
  }
  return current;
}
/** Opens the question; the answer goes to everyone waiting for a name. */
export function askGuestName() { asking = true; emit(); }
/** null: closed without a name. */
export function answerGuestName(text: string | null) {
  const name = text === null ? null : cleanGuestName(text);
  if (name === "") return;
  if (name !== null) {
    current = name;
    try { window.localStorage.setItem(KEY, name); } catch { /* storage unavailable: kept for this visit */ }
  }
  asking = false;
  const answered = waiting;
  waiting = [];
  answered.forEach((resolve) => resolve(name));
  emit();
}
/** The guest's name, asked for when there is none yet. */
export async function requireGuestName(): Promise<string> {
  const name = guestName() || await new Promise<string | null>((resolve) => { waiting.push(resolve); askGuestName(); });
  if (!name) throw new Error("Not saved: enter a name first, so the gym knows who made it.");
  return name;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const useGuestName = () => useSyncExternalStore(subscribe, guestName);
export const useAskingGuestName = () => useSyncExternalStore(subscribe, () => asking);
