// The gear in the page header: settings of this browser (src/lib/settings.ts) and the theme.
import { useRef } from "react";
import { updateSettings, useSettings } from "./lib/settings";
import { ThemeChoice } from "./ThemeToggle";

export function SettingsButton({ canViewAsGuest = false, guestViewBlocked = false }: {
  /** Admins can look at the site as a guest. */ canViewAsGuest?: boolean; /** Something isn't saved, which switching would lose. */ guestViewBlocked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const settings = useSettings();
  return (
    <>
      <button type="button" className="ghost-button settings-button" aria-label="Settings" title="Settings" onClick={() => ref.current?.showModal()}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-2.8-1.17l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0-1.17-2.8H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.17-2.8l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 2.8-1.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.8 1.17l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0 1.17 2.8H21a2 2 0 1 1 0 4h-.09A1.65 1.65 0 0 0 19.4 15z" />
        </svg>
      </button>
      <dialog ref={ref} className="settings-dialog" aria-labelledby="settings-title" onMouseDown={(e) => { if (e.target === ref.current) ref.current.close(); }}>
        <div className="settings-body">
          <header>
            <h2 id="settings-title">Settings</h2>
            <button type="button" className="ghost-button" onClick={() => ref.current?.close()}>Close</button>
          </header>
          <ThemeChoice />
          <label className="settings-row">
            <input type="checkbox" checked={settings.developerMode} onChange={(e) => updateSettings({ developerMode: e.target.checked })} />
            <span><strong>Developer mode</strong><small>Show how numbers are worked out: assumptions, calculation steps, rules behind suggestions, data versions and file import and export.</small></span>
          </label>
          {canViewAsGuest && (
            <label className="settings-row">
              <input type="checkbox" checked={settings.viewAsGuest} disabled={guestViewBlocked} onChange={(e) => { ref.current?.close(); updateSettings({ viewAsGuest: e.target.checked }); }} />
              <span><strong>View as guest</strong><small>{guestViewBlocked ? "Save or discard your changes first." : "See the site as someone with the shared guest login does: read-only, without names. Guests linked in Discord see what members see."}</small></span>
            </label>
          )}
          <small>Saved in this browser only.</small>
        </div>
      </dialog>
    </>
  );
}
