// Records > Videos: players' battle videos, found by the type the enemies are weak to.
import { useEffect, useRef, useState } from "react";
import { UNKNOWN_PAIR } from "./lib/clear-records";
import { formatDamage } from "./lib/damage-log";
import { shortLabel } from "./lib/pair-label";
import {
  ANY_VIDEO, filterVideos, newVideo, parseTickets, ticketText, videoIssues, videoKinds, videoLink, youtubeId,
  type PlayerVideo, type VideoFilter, type VideoInput, type VideoKind,
} from "./lib/player-videos";
import { deletePlayerVideo, fetchPlayerVideos, lookUpVideo, savePlayerVideo } from "./lib/player-videos-data";
import { pokemonTypes } from "./lib/type-pair-catalog";
import { TeamPick } from "./TeamPick";
import { TeamPreview } from "./TeamPreview";
import type { PairCatalog } from "./types";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function VideoLibrary({ catalog, profileId, isAdmin, readOnly }: { catalog: PairCatalog; profileId: string; isAdmin: boolean; readOnly: boolean }) {
  /** undefined while loading; null where the database has no videos table. */
  const [videos, setVideos] = useState<PlayerVideo[] | null | undefined>(undefined);
  const [filter, setFilter] = useState<VideoFilter>(ANY_VIDEO);
  const [editing, setEditing] = useState<{ video: VideoInput; id: string | null } | null>(null);
  const [error, setError] = useState("");
  const reload = async () => { setVideos(await fetchPlayerVideos()); };
  useEffect(() => { reload().catch((e) => { setError(messageOf(e)); setVideos([]); }); }, []);

  if (videos === undefined) return <section className="panel"><p className="empty-state">Loading videos…</p></section>;
  if (videos === null) return <section className="panel"><h2>Videos</h2><p className="empty-state">This database doesn't store players' videos yet.</p></section>;

  const set = (patch: Partial<VideoFilter>) => setFilter((f) => ({ ...f, ...patch }));
  // Counted under the other filters, so a count is what choosing that type shows.
  const others = filterVideos(videos, { ...filter, type: "" });
  const shown = filterVideos(videos, filter);
  const players = [...new Set(videos.map((v) => v.player))].sort((a, b) => a.localeCompare(b));

  async function remove(video: PlayerVideo) {
    if (!window.confirm(`Delete "${video.title}" from the library?`)) return;
    setError("");
    try { await deletePlayerVideo(video.id); await reload(); } catch (e) { setError(messageOf(e)); }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <p className="section-kicker">From players</p>
          <h2>Videos</h2>
          <p className="helper">Battle videos by the type the enemies are weak to.</p>
        </div>
        {!readOnly && <button type="button" className="primary-button" onClick={() => setEditing({ video: newVideo(filter.type), id: null })}>Add a video</button>}
      </div>
      <div className="chip-row video-types" role="group" aria-label="Type">
        <button type="button" className={`chip ${filter.type ? "" : "on"}`} aria-pressed={!filter.type} onClick={() => set({ type: "" })}>All {others.length}</button>
        {pokemonTypes.map((type) => {
          const n = others.filter((v) => v.types.includes(type)).length;
          return (n > 0 || filter.type === type) && <button key={type} type="button" className={`chip ${filter.type === type ? "on" : ""}`} aria-pressed={filter.type === type} onClick={() => set({ type })}>{type} {n}</button>;
        })}
      </div>
      <div className="record-form three">
        <label className="field"><span>Mode</span>
          <select value={filter.kind} onChange={(e) => set({ kind: e.target.value as VideoFilter["kind"] })}>
            <option value="">Any</option>{Object.entries(videoKinds).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </select>
        </label>
        <label className="field"><span>Biggest run</span>
          <select value={filter.biggestRun ?? ""} onChange={(e) => set({ biggestRun: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Any</option><option value={1}>1 ticket</option><option value={2}>2 tickets</option><option value={3}>3 tickets</option>
          </select>
        </label>
        <label className="field"><span>Player</span>
          <select value={filter.player} onChange={(e) => set({ player: e.target.value })}><option value="">Anyone</option>{players.map((p) => <option key={p}>{p}</option>)}</select>
        </label>
      </div>
      {error && <p className="warning">{error}</p>}
      {shown.length ? (
        <div className="video-list">
          {shown.map((v) => <VideoCard key={v.id} video={v} catalog={catalog} onEdit={readOnly ? undefined : () => setEditing({ video: v, id: v.id })}
            onDelete={isAdmin || v.createdBy === profileId ? () => void remove(v) : undefined} />)}
        </div>
      ) : <p className="empty-state">{videos.length ? "No videos match." : "No videos yet."}</p>}
      {editing && <VideoDialog key={editing.id ?? "new"} {...editing} catalog={catalog} onClose={() => setEditing(null)}
        onSaved={async () => { setEditing(null); await reload().catch((e) => setError(messageOf(e))); }} />}
    </section>
  );
}

function VideoCard({ video: v, catalog, onEdit, onDelete }: { video: PlayerVideo; catalog: PairCatalog; onEdit?: () => void; onDelete?: () => void }) {
  const id = youtubeId(v.url);
  return (
    <article className="record-card video-card">
      <a href={v.url} target="_blank" rel="noreferrer">
        {id && <img src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`} alt="" loading="lazy" width={320} height={180} />}
        <h3>{v.title}</h3>
      </a>
      <p className="helper">{v.player}{v.publishedOn && ` · ${v.publishedOn}`}</p>
      <p className="video-facts"><strong>{v.types.join(", ")}</strong> · {[videoKinds[v.kind], v.tickets.length > 0 && ticketText(v.tickets), v.damage !== null && `${formatDamage(v.damage)} damage`].filter(Boolean).join(" · ")}</p>
      {v.team.length > 0 && <div className="video-team"><TeamPreview team={v.team} catalog={catalog} />
        <small>{v.team.map((p) => (p === UNKNOWN_PAIR ? "unknown pair" : shortLabel(catalog.byId.get(p), p))).join(" + ")}</small></div>}
      {v.note && <p className="helper">{v.note}</p>}
      <div className="button-row">
        {onEdit && <button type="button" className="ghost-button" aria-label={`Edit ${v.title}`} onClick={onEdit}>Edit</button>}
        {onDelete && <button type="button" className="ghost-button" aria-label={`Delete ${v.title}`} onClick={onDelete}>Delete</button>}
      </div>
    </article>
  );
}

function VideoDialog({ video: initial, id, catalog, onClose, onSaved }: {
  video: VideoInput; id: string | null; catalog: PairCatalog; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [video, setVideo] = useState(initial);
  const [tickets, setTickets] = useState(initial.tickets.join("-"));
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);
  useEffect(() => { ref.current?.showModal(); }, []);
  const set = (patch: Partial<VideoInput>) => setVideo((v) => ({ ...v, ...patch }));

  /** Fills in what YouTube knows, leaving anything already typed. */
  async function lookUp(link: string) {
    const video = youtubeId(link);
    const found = video && await lookUpVideo(video);
    if (found) setVideo((v) => (youtubeId(v.url) === video ? { ...v, title: v.title || found.title, player: v.player || found.player } : v));
  }
  async function save() {
    const runs = parseTickets(tickets), next = { ...video, url: videoLink(video.url), tickets: runs ?? [] };
    const found = [...videoIssues(next, (p) => catalog.byId.has(p)), ...(runs ? [] : ["Write tickets as the runs in order, like 1-2-3."])];
    setIssues(found);
    if (found.length) return;
    setBusy(true);
    try { await savePlayerVideo(next, id); await onSaved(); } catch (e) { setIssues([messageOf(e)]); setBusy(false); }
  }

  return (
    <dialog ref={ref} className="gauntlet-dialog record-dialog" aria-label={id ? "Edit video" : "Add a video"} onClose={onClose}>
      <h2>{id ? "Edit video" : "Add a video"}</h2>
      <div className="record-form">
        <label className="field span"><span>Link</span><input type="url" value={video.url} maxLength={300} placeholder="https://youtu.be/…" onChange={(e) => { set({ url: e.target.value }); void lookUp(e.target.value); }} /></label>
        <label className="field span"><span>Title</span><input value={video.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className="field"><span>Player</span><input value={video.player} maxLength={80} onChange={(e) => set({ player: e.target.value })} /></label>
        <label className="field"><span>Published</span><input type="date" value={video.publishedOn ?? ""} onChange={(e) => set({ publishedOn: e.target.value || null })} /></label>
      </div>
      <p className="section-kicker">Enemies weak to</p>
      <div className="chip-row" role="group" aria-label="Types">
        {pokemonTypes.map((t) => {
          const on = video.types.includes(t);
          return <button key={t} type="button" className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => set({ types: on ? video.types.filter((x) => x !== t) : [...video.types, t] })}>{t}</button>;
        })}
      </div>
      <div className="record-form">
        <label className="field"><span>Mode</span>
          <select value={video.kind} onChange={(e) => set({ kind: e.target.value as VideoKind })}>{Object.entries(videoKinds).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>
        </label>
        <label className="field"><span>Tickets of each run</span><input value={tickets} placeholder="1-2-3" onChange={(e) => setTickets(e.target.value)} /></label>
        <label className="field"><span>Damage of the main run</span><input inputMode="numeric" value={video.damage ?? ""} onChange={(e) => { const digits = e.target.value.replace(/\D/g, ""); set({ damage: digits ? Number(digits) : null }); }} /></label>
        <label className="field span"><span>Note</span><input value={video.note} maxLength={1000} onChange={(e) => set({ note: e.target.value })} /></label>
      </div>
      <TeamPick team={video.team} catalog={catalog} onChange={(team) => set({ team })} />
      {issues.map((text) => <p key={text} className="warning">{text}</p>)}
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save video"}</button>
        <button type="button" className="ghost-button" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </dialog>
  );
}
