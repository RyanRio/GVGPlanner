import { useState } from "react";

export type Theme = "system" | "light" | "dark";
const KEY = "gvg-theme";
const options: [Theme, string][] = [["system", "Automatic"], ["light", "Light"], ["dark", "Dark"]];

function readTheme(): Theme {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}
function applyTheme(theme: Theme) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  // The color phones give the strip around the clock: the page's own, also when the theme differs from the phone's.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    meta.content = theme === "dark" || (theme === "system" && meta.media.includes("dark")) ? "#1f1e1d" : "#f5f4ed";
  });
}

/** Applies a saved theme before React renders, so there is no flash of the wrong palette. */
export const applyStoredTheme = () => applyTheme(readTheme());

export function ThemeChoice() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const choose = (next: Theme) => {
    setTheme(next);
    applyTheme(next);
    try {
      if (next === "system") window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, next);
    } catch {
      /* storage unavailable: theme still applies for this visit */
    }
  };
  return (
    <label className="field"><span>Theme</span>
      <select value={theme} onChange={(e) => choose(e.target.value as Theme)}>
        {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
  );
}
