// gym_player_videos: players' battle videos by type. Guests don't read them.
import { guestSnapshot } from "./guest";
import { videoLink, type PlayerVideo, type VideoInput } from "./player-videos";
import { supabase } from "./supabase";

const need = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };
type Row = {
  id: string; url: string; title: string; player: string; published_on: string | null; types: string[]; kind: PlayerVideo["kind"];
  tickets: number[]; damage: number | null; team: string[]; note: string; created_by: string | null;
};
const PAGE = 1000;

/** null: this database has no videos table yet. */
export async function fetchPlayerVideos(): Promise<PlayerVideo[] | null> {
  if (guestSnapshot()) return [];
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await need().from("gym_player_videos").select("id, url, title, player, published_on, types, kind, tickets, damage, team, note, created_by")
      .order("id").range(from, from + PAGE - 1);
    if (error?.code === "PGRST205") return null;
    if (error) throw new Error(error.message);
    rows.push(...(data as Row[]));
    if (data.length < PAGE) break;
  }
  return rows.map(({ published_on, created_by, ...r }) => ({ ...r, publishedOn: published_on, createdBy: created_by }));
}

/** Adds a video, or changes the one with this id. */
export async function savePlayerVideo(v: VideoInput, id: string | null) {
  const row = {
    url: videoLink(v.url), title: v.title.trim(), player: v.player.trim(), published_on: v.publishedOn, types: v.types, kind: v.kind,
    tickets: v.tickets, damage: v.damage, team: v.team, note: v.note.trim(),
  };
  const table = need().from("gym_player_videos");
  const { error } = await (id ? table.update(row).eq("id", id) : table.insert(row)).select("id").single();
  if (error) throw new Error(error.code === "23505" ? "This video is already in the library." : error.message);
}

export async function deletePlayerVideo(id: string) {
  const { data, error } = await need().from("gym_player_videos").delete().eq("id", id).select("id");
  if (error) throw new Error(error.message);
  if (!data.length) throw new Error("Only an admin or whoever added the video can delete it.");
}

/** Title and channel of a YouTube video, or null when YouTube doesn't say (private, deleted, offline). */
export async function lookUpVideo(youtubeId: string): Promise<{ title: string; player: string } | null> {
  try {
    const answer = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${youtubeId}`)}`);
    if (!answer.ok) return null;
    const { title, author_name } = await answer.json() as { title?: unknown; author_name?: unknown };
    return typeof title === "string" && typeof author_name === "string" ? { title: title.trim().slice(0, 200), player: author_name.trim().slice(0, 80) } : null;
  } catch { return null; }
}
