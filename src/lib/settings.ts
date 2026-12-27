// Settings of this browser (the gear in the page header, src/SettingsDialog.tsx). Kept in localStorage, never on the server.
// To add one: a default here and a row in the dialog.
import { useSyncExternalStore } from "react";

export interface Settings {
  /** Show how numbers were worked out: assumptions, calculation steps, the notes in DevNote, data versions, imports and exports. */
  developerMode: boolean;
  /** Admins only: the site as someone with the guest login sees it. */
  viewAsGuest: boolean;
}
export const DEFAULT_SETTINGS: Settings = { developerMode: false, viewAsGuest: false };
const KEY = "gvg-settings";

/** Stored text as settings; anything missing or of the wrong type takes its default. */
export function parseSettings(text: string | null): Settings {
  try {
    const raw = JSON.parse(text ?? "null") as Record<string, unknown> | null;
    return Object.fromEntries(Object.entries(DEFAULT_SETTINGS).map(([key, value]) => [key, typeof raw?.[key] === typeof value ? raw![key] : value])) as unknown as Settings;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const listeners = new Set<() => void>();
let current: Settings | null = null;
function read(): Settings {
  if (!current) {
    try { current = parseSettings(window.localStorage.getItem(KEY)); } catch { current = DEFAULT_SETTINGS; }
  }
  return current;
}
export function updateSettings(patch: Partial<Settings>) {
  current = { ...read(), ...patch };
  try { window.localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage unavailable: kept for this visit */ }
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  // Another tab changed them.
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) { current = null; listener(); } };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

export const useSettings = () => useSyncExternalStore(subscribe, read);
export const useDeveloperMode = () => useSettings().developerMode;
