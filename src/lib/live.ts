import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { flattenPresence, type PresenceState, type Viewer } from "./collab";

export { initials, type PresenceState, type Viewer } from "./collab";

export type LiveChange = {
  table: "gym_battle_plans" | "gym_battle_reports" | "gym_battle_comments" | string;
  op: string;
  by: string | null;
  version?: number;
  leaderSlot?: number;
  circuit?: number;
};
export type LiveStatus = "connecting" | "live" | "offline";

const NAME_KEY = "gvg-display-name";
// Hosted Realtime allows five Presence calls per client in 30 seconds.
const PRESENCE_INTERVAL_MS = 8_000;
let lastPresenceAt = -Infinity;
export function readDisplayName(fallback: string) {
  try {
    return window.localStorage.getItem(NAME_KEY)?.trim() || fallback;
  } catch {
    return fallback;
  }
}
export function storeDisplayName(name: string) {
  try {
    if (name.trim()) window.localStorage.setItem(NAME_KEY, name.trim().slice(0, 40));
  } catch {
    /* ignore */
  }
}

/**
 * Subscribes to the challenge's private topic. `onChange` fires for every
 * broadcast (plan saves, reports, comments); presence tracks who is looking at what.
 */
export function useLiveChallenge(
  challengeId: string,
  presence: PresenceState,
  onChange: (change: LiveChange) => void,
  enabled = true,
) {
  const [status, setStatus] = useState<LiveStatus>(supabase ? "connecting" : "offline");
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const keyRef = useRef(crypto.randomUUID());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const presenceRef = useRef(presence);
  presenceRef.current = presence;

  useEffect(() => {
    const client = supabase;
    if (!client || !enabled) return;
    let disposed = false;
    let channel: RealtimeChannel | null = null;
    setStatus("connecting");
    void (async () => {
      await client.realtime.setAuth();
      if (disposed) return;
      channel = client.channel(`gvg:${challengeId}`, {
        config: { private: true, presence: { key: keyRef.current } },
      });
      channelRef.current = channel;
      channel
        .on("broadcast", { event: "change" }, ({ payload }) =>
          onChangeRef.current(payload as LiveChange),
        )
        .on("presence", { event: "sync" }, () => {
          if (!channel) return;
          setViewers(
            flattenPresence(
              channel.presenceState<PresenceState>() as Record<string, PresenceState[]>,
              keyRef.current,
            ),
          );
        })
        .subscribe((state) => {
          if (disposed) return;
          if (state === "SUBSCRIBED") {
            setStatus("live");
          } else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") {
            setStatus("offline");
          }
        });
    })().catch(() => !disposed && setStatus("offline"));
    return () => {
      disposed = true;
      channelRef.current = null;
      if (channel) void client.removeChannel(channel);
    };
  }, [challengeId, enabled]);

  // Share the latest state once at join, then coalesce quick changes.
  const presenceKey = JSON.stringify(presence);
  useEffect(() => {
    const channel = channelRef.current;
    if (status !== "live" || !channel) return;
    const delay = Math.max(0, lastPresenceAt + PRESENCE_INTERVAL_MS - performance.now());
    const timer = setTimeout(() => {
      lastPresenceAt = performance.now();
      void channel.track(presenceRef.current);
    }, delay);
    return () => clearTimeout(timer);
  }, [challengeId, presenceKey, status]);

  return { status, viewers };
}
