import { useEffect, useState } from "react";

type Theme = "system" | "light" | "dark";
const KEY = "gvg-theme";
const order: Theme[] = ["system", "light", "dark"];
const labels: Record<Theme, string> = { system: "Theme: auto", light: "Theme: light", dark: "Theme: dark" };

function readTheme(): Theme {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

/** Applies a saved theme before React renders, so there is no flash of the wrong palette. */
export function applyStoredTheme() {
  const theme = readTheme();
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    if (theme === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try {
      if (theme === "system") window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, theme);
    } catch {
      /* storage unavailable: theme still applies for this visit */
    }
  }, [theme]);
  return (
    <button
      type="button"
      className="ghost-button theme-toggle"
      title="Switch between automatic, light and dark themes"
      onClick={() => setTheme(order[(order.indexOf(theme) + 1) % order.length])}
    >
      {labels[theme]}
    </button>
  );
}
