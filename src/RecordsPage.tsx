// The Records tab: the cheapest clears of each battle, and players' videos by type.
import { useState } from "react";
import ClearRecords from "./ClearRecords";
import type { PairCatalog } from "./types";
import { VideoLibrary } from "./VideoLibrary";

export default function RecordsPage(props: { catalog: PairCatalog; startWith: string | null; profileId: string; isAdmin: boolean; /** Linked guests look, and change nothing. */ readOnly: boolean }) {
  const [view, setView] = useState<"clears" | "videos">("clears");
  return (
    <>
      <div className="tab-row record-views">
        <button type="button" className={`tab-button ${view === "clears" ? "active" : ""}`} aria-pressed={view === "clears"} onClick={() => setView("clears")}>Best clears</button>
        <button type="button" className={`tab-button ${view === "videos" ? "active" : ""}`} aria-pressed={view === "videos"} onClick={() => setView("videos")}>Videos</button>
      </div>
      {view === "clears" ? <ClearRecords {...props} /> : <VideoLibrary {...props} />}
    </>
  );
}
