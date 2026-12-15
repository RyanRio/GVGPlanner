// Discord Activity sign-in (Embedded App SDK): ready -> authorize (code) -> Worker exchanges it -> authenticate.
// All requests use relative URLs so they stay inside Discord's proxy (https://<app id>.discordsays.com).
import type { ActivityApi } from "./api";
import { createActivityApi } from "./api";

/** Scopes: identify (who you are) + guilds.members.read (your roles in the gym server, for officer checks). */
export const ACTIVITY_SCOPES = ["identify", "guilds.members.read"] as const;

export interface DiscordConnection {
  api: ActivityApi;
  user: { id: string; username: string; globalName: string | null };
  guildId: string | null;
  channelId: string | null;
  /** Set when Discord launched the activity with a custom id (e.g. "build:<uuid>"). */
  customId: string | null;
  platform: string;
}

/** True when the page runs inside Discord's activity iframe (Discord adds these query parameters). */
export function inDiscord(search = window.location.search): boolean {
  const q = new URLSearchParams(search);
  return q.has("frame_id") && q.has("instance_id");
}

async function errorText(response: Response): Promise<string> {
  try { return ((await response.json()) as { error?: string }).error ?? `Request failed (${response.status}).`; }
  catch { return `Request failed (${response.status}).`; }
}

export async function connectDiscord(onStep: (step: string) => void = () => {}): Promise<DiscordConnection> {
  onStep("Loading…");
  const configResponse = await fetch("/api/activity/config");
  if (!configResponse.ok) throw new Error(await errorText(configResponse));
  const { clientId } = (await configResponse.json()) as { clientId: string };
  const { DiscordSDK } = await import("@discord/embedded-app-sdk");
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();
  onStep("Signing in with Discord…");
  const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: "code", state: "", prompt: "none", scope: [...ACTIVITY_SCOPES] });
  const tokenResponse = await fetch("/api/activity/token", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }),
  });
  if (!tokenResponse.ok) throw new Error(await errorText(tokenResponse));
  const { access_token } = (await tokenResponse.json()) as { access_token: string };
  const auth = await sdk.commands.authenticate({ access_token });
  if (!auth?.user) throw new Error("Discord sign-in failed.");
  return {
    api: createActivityApi({ accessToken: access_token, guildId: sdk.guildId, channelId: sdk.channelId }),
    user: { id: auth.user.id, username: auth.user.username, globalName: auth.user.global_name ?? null },
    guildId: sdk.guildId, channelId: sdk.channelId, customId: sdk.customId, platform: String(sdk.platform),
  };
}
