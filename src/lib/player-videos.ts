// Players' battle videos by weakness type. Pure functions (no Supabase).
import { UNKNOWN_PAIR } from "./clear-records";
import { pokemonTypes } from "./type-pair-catalog";

export type VideoKind = "gym-battle" | "damage-challenge";
export const videoKinds: Record<VideoKind, string> = { "gym-battle": "Gym Battle", "damage-challenge": "Damage challenge" };

export interface VideoInput {
  url: string;
  title: string;
  player: string;
  /** "2026-08-13" */
  publishedOn: string | null;
  /** The enemies' weakness types. */
  types: string[];
  kind: VideoKind;
  /** Tickets of each run on the battle, in play order. Empty: not known. */
  tickets: number[];
  /** Of the video's main run, all enemies together. */
  damage: number | null;
  /** Of the main run. */
  team: string[];
  note: string;
}
export interface PlayerVideo extends VideoInput {
  id: string;
  createdBy: string | null;
}

export const newVideo = (type?: string): VideoInput => ({
  url: "", title: "", player: "", publishedOn: null, types: type ? [type] : [], kind: "gym-battle", tickets: [], damage: null, team: [], note: "",
});

/** The id in any kind of YouTube link; null for other links. */
export function youtubeId(link: string): string | null {
  let url: URL;
  try { url = new URL(link.trim()); } catch { return null; }
  const host = url.hostname.replace(/^(www|m)\./, ""), parts = url.pathname.split("/");
  const id = host === "youtu.be" ? parts[1] : host !== "youtube.com" ? null
    : ["shorts", "live", "embed"].includes(parts[1] ?? "") ? parts[2] : url.searchParams.get("v");
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}
/** One spelling per video, so it can't be added twice. */
export function videoLink(link: string) {
  const id = youtubeId(link);
  return id ? `https://youtu.be/${id}` : link.trim();
}

/** "1-2-3" → [1, 2, 3]. Players write "0-3" for one 3-ticket run without a setup. null: not readable. */
export function parseTickets(text: string): number[] | null {
  if (!text.trim()) return [];
  const runs = text.trim().split(/\s*[-+,]\s*/).map((n) => (/^[0-3]$/.test(n) ? Number(n) : NaN)).filter((n) => n !== 0);
  return runs.length && runs.every((n) => n >= 1) ? runs : null;
}
export const ticketText = (tickets: readonly number[]) => (tickets.length === 1 ? `${tickets[0]} ticket${tickets[0] === 1 ? "" : "s"}` : `${tickets.join("-")} tickets`);

export interface VideoFilter {
  type: string;
  kind: VideoKind | "";
  player: string;
  /** Tickets of the battle's biggest run: 1 finds battles fought with 1-ticket runs alone. */
  biggestRun: number | null;
}
export const ANY_VIDEO: VideoFilter = { type: "", kind: "", player: "", biggestRun: null };

/** Newest first; videos without a date last. */
export function filterVideos<T extends VideoInput>(videos: readonly T[], f: VideoFilter): T[] {
  return videos.filter((v) => (!f.type || v.types.includes(f.type)) && (!f.kind || v.kind === f.kind) && (!f.player || v.player === f.player)
    && (f.biggestRun === null || (v.tickets.length > 0 && Math.max(...v.tickets) === f.biggestRun)))
    .sort((a, b) => (b.publishedOn ?? "").localeCompare(a.publishedOn ?? "") || a.title.localeCompare(b.title));
}

/** What stops a video from being saved, in words. */
export function videoIssues(v: VideoInput, knowsPair: (id: string) => boolean): string[] {
  const issues: string[] = [];
  if (!/^https:\/\/\S+$/.test(v.url)) issues.push("The link must start with https://.");
  if (v.url.length > 300) issues.push("The link is too long.");
  if (!v.title.trim()) issues.push("Give the video's title.");
  if (v.title.trim().length > 200) issues.push("The title can have 200 characters.");
  if (!v.player.trim()) issues.push("Name the player.");
  if (v.player.trim().length > 80) issues.push("The player's name can have 80 characters.");
  if (!v.types.length || !v.types.every((t) => (pokemonTypes as readonly string[]).includes(t))) issues.push("Choose at least one type.");
  if (v.damage !== null && !(Number.isSafeInteger(v.damage) && v.damage > 0)) issues.push("Damage is a whole number above 0.");
  if (v.note.length > 1000) issues.push("The note can have 1,000 characters.");
  if (v.team.some((id) => id !== UNKNOWN_PAIR && !knowsPair(id))) issues.push("The team has an unknown pair.");
  return issues;
}
