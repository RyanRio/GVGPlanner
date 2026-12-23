// Client for the Worker's /api/activity/* (worker/activity-api.ts). Relative URLs only (Discord proxy / CSP).
import type { SharedBuild } from "../../shared/member-builds.mjs";
import { normalizeGearSlots, type GearSet, type TeamGearChoice } from "../../shared/gear-sets.mjs";
import type { GearStore, GearTeam } from "../GearManager";

export interface ActivityRosterPair { pairId: string; label: string; syncLevel: number; isEx: boolean; rawValue: string }
export interface ActivitySession {
  user: { id: string; username: string; globalName: string | null };
  actor: { memberId: string | null; officer: boolean };
  members: Array<{ id: string; name: string; active: boolean }>;
  /** The roster player shown (yours by default). */
  member: string | null;
  builds: SharedBuild[];
  roster: ActivityRosterPair[];
  labels: Record<string, string>;
}
export interface ActivityGear { gearSets: GearSet[]; teamGear: TeamGearChoice[]; teams: GearTeam[] }
export interface ActivityApi {
  session(member?: string | null): Promise<ActivitySession>;
  saveBuild(build: SharedBuild): Promise<SharedBuild>;
  gear(): Promise<ActivityGear>;
  gearStore: GearStore;
}

export function createActivityApi({ accessToken, guildId, channelId }: { accessToken: string; guildId: string | null; channelId: string | null }): ActivityApi {
  const headers: Record<string, string> = { authorization: `Bearer ${accessToken}` };
  if (guildId) headers["x-discord-guild"] = guildId;
  if (channelId) headers["x-discord-channel"] = channelId;
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`/api/activity${path}`, { ...init, headers: { ...headers, ...(init.body ? { "content-type": "application/json" } : {}) } });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
    return body as T;
  }
  const changeGear = (body: object) => call<unknown>("/gear", { method: "POST", body: JSON.stringify(body) });
  return {
    session: (member) => call<ActivitySession>(`/session${member ? `?member=${encodeURIComponent(member)}` : ""}`),
    saveBuild: (build) => call<SharedBuild>("/builds", { method: "POST", body: JSON.stringify({ build }) }),
    gear: async () => {
      const gear = await call<ActivityGear>("/gear");
      return { ...gear, gearSets: gear.gearSets.map((s) => ({ ...s, slots: normalizeGearSlots(s.slots) })) };
    },
    gearStore: {
      save: (set) => changeGear({ action: "save", set }),
      setDefault: (id, isDefault) => changeGear({ action: "default", id, isDefault }),
      remove: (id) => changeGear({ action: "delete", id }),
      setTeam: (member, teamId, choice) => changeGear({ action: "team", member, teamId, choice }),
    },
  };
}
