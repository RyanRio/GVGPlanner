// Each page's address: ?page=teams and so on, next to ?plan=. Battle Plan is the plain address, and Builds & Damage is
// also known by its ?tool= (tool-link.ts), so links shared earlier keep working.
import type { BattleView } from "../BattlePlanner";
import { toolFromUrl } from "./tool-link";

export type AppView = "roster" | "gauntlet" | "records" | "challenge-admin" | "type-catalog" | BattleView;

export const PAGE_NAMES: Record<AppView, string> = {
  "battle-plan": "Battle Plan", teams: "Teams", tools: "Builds & Damage", "player-tickets": "Players & Tickets",
  "battle-progress": "Battle Progress", outlook: "Outlook", "damage-log": "Damage Log", records: "Records",
  roster: "Roster", gauntlet: "Gauntlet", "challenge-admin": "Challenge Admin", "type-catalog": "Pair Catalog",
};
const slugs: Record<AppView, string | null> = {
  "battle-plan": null, teams: "teams", tools: "builds", "player-tickets": "tickets", "battle-progress": "progress", outlook: "outlook",
  "damage-log": "damage-log", records: "records", roster: "roster", gauntlet: "gauntlet", "challenge-admin": "admin", "type-catalog": "catalog",
};

/** The page an address opens, else Battle Plan. */
export function pageFromUrl(search = window.location.search): AppView {
  if (toolFromUrl(search)) return "tools";
  const slug = new URLSearchParams(search).get("page");
  return (Object.keys(slugs) as AppView[]).find((v) => slug !== null && slugs[v] === slug) ?? "battle-plan";
}

const PLAN_PAGES: readonly AppView[] = ["battle-plan", "player-tickets", "battle-progress", "outlook", "damage-log"];

/** Whether an account has a page. `planPrivate`: a guest, while the gym keeps its plan to itself. */
export function mayOpen(view: AppView, role: "admin" | "member" | "guest", planPrivate = false): boolean {
  if (planPrivate && PLAN_PAGES.includes(view)) return false;
  if (view === "challenge-admin" || view === "type-catalog") return role === "admin";
  return view !== "records" || role !== "guest";
}

/** The page shown for one that was asked for: itself, or the first one the account does have. */
export const pageShown = (view: AppView, role: "admin" | "member" | "guest", planPrivate = false): AppView =>
  mayOpen(view, role, planPrivate) ? view : planPrivate ? "tools" : "battle-plan";

/** The address of a page. What belongs to one open tool, rotation or attack chain is left behind. */
export function pageUrl(view: AppView, href = window.location.href): string {
  const url = new URL(href);
  for (const key of ["page", "tool", "rotation", "chain"]) url.searchParams.delete(key);
  if (slugs[view]) url.searchParams.set("page", slugs[view]!);
  return url.toString();
}
