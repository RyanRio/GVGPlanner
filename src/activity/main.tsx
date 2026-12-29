// Entry of activity.html: the sync grid editor as a Discord Activity (docs/DISCORD-ACTIVITY.md).
import React from "react";
import ReactDOM from "react-dom/client";
import ActivityApp from "./ActivityApp";
import "../styles.css";
import "../touch.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ActivityApp />
  </React.StrictMode>,
);
