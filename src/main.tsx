import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./touch.css";
import "./phone.css";
import { applyStoredTheme } from "./ThemeToggle";

// Inside Discord the planner is only reachable through the Activity's proxy domain: if the Worker didn't route the
// launch to the Activity page (docs/DISCORD-ACTIVITY.md), switch to it here instead of showing the planner.
const inDiscordActivity = window.location.hostname.endsWith(".discordsays.com");
if (inDiscordActivity) {
  window.location.replace(`/activity${window.location.search}`);
} else {
  applyStoredTheme();
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

