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
    if (!client) return;
    let disposed = false;
    let channel: RealtimeChannel | null = null;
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
            void channel?.track(presenceRef.current);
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
  }, [challengeId]);

  // Re-announce when what we're looking at changes.
  const presenceKey = JSON.stringify(presence);
  useEffect(() => {
    if (status === "live") void channelRef.current?.track(presenceRef.current);
  }, [presenceKey, status]);

  return { status, viewers };
}
