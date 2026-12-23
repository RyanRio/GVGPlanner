import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const botRoot = fileURLToPath(new URL("../", import.meta.url));
export function parseEnv(text) {
  return Object.fromEntries(
    text.split(/\r?\n/).flatMap((line) => {
      const match = line.match(
        /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/,
      );
      if (!match) return [];
      let value = match[2];
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      )
        value = value.slice(1, -1);
      return [[match[1], value]];
    }),
  );
}
async function readOptional(url) {
  try {
    return parseEnv(await readFile(url, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new Error("Could not read bot configuration file.");
  }
}
export async function loadConfig(
  env = process.env,
  { windowsToken = true } = {},
) {
  const values = {
    // RAMPARDOS_ENV_FILE: the updater's copy of the bot reads the original bot/.env.
    ...(await readOptional(env.RAMPARDOS_ENV_FILE || new URL("../.env", import.meta.url))),
    ...env,
  };
  let token = values.RAMPARDOS_TOKEN?.trim();
  if (!token && windowsToken && process.platform === "win32") {
    try {
      token = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Environment]::GetEnvironmentVariable('RAMPARDOS_TOKEN','User')",
        ],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          windowsHide: true,
        },
      ).trim();
    } catch {
      /* doctor reports presence, never contents */
    }
  }
  const seed =
    values.RAMPARDOS_USE_LOCAL_SUPABASE === "true"
      ? await readOptional(new URL("../../.env.seed.local", import.meta.url))
      : {};
  const list = (key) =>
    (values[key] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    token,
    applicationId: values.RAMPARDOS_APPLICATION_ID ?? "",
    guildId: values.RAMPARDOS_GUILD_ID ?? "",
    channelIds: list("RAMPARDOS_CHANNEL_IDS"),
    allowAllChannels: values.RAMPARDOS_ALLOW_ALL_CHANNELS === "true",
    officerRoleIds: list("RAMPARDOS_OFFICER_ROLE_IDS"),
    officerUserIds: list("RAMPARDOS_OFFICER_USER_IDS"),
    gymId: values.RAMPARDOS_GYM_ID ?? "",
    reportingProfileId: values.RAMPARDOS_REPORTING_PROFILE_ID ?? "",
    supabaseUrl: values.RAMPARDOS_SUPABASE_URL ?? seed.SUPABASE_URL ?? "",
    serviceKey:
      values.RAMPARDOS_SUPABASE_SERVICE_ROLE_KEY ||
      seed.SUPABASE_SERVICE_ROLE_KEY ||
      "",
    // Screenshot run reports: Python (Pillow + numpy) and Tesseract on the bot host.
    // Without them, /gvg run still accepts typed HP %.
    python: values.RAMPARDOS_PYTHON?.trim() || "",
    tesseract: values.RAMPARDOS_TESSERACT?.trim() || "",
    screenshotDir: values.RAMPARDOS_SCREENSHOT_DIR?.trim() || "",
    purposeDir: values.RAMPARDOS_PURPOSE_DIR?.trim() || "",
    // /gvg build grid checks: BattlePlanner's generated data (default public/battle-data, from npm.cmd run battle:data).
    battleDataDir: values.RAMPARDOS_BATTLE_DATA_DIR?.trim() || "",
    // "Open grid editor" on /gvg build cards: only once the Discord Activity is set up (docs/DISCORD-ACTIVITY.md).
    gridActivity: values.RAMPARDOS_GRID_ACTIVITY?.trim() === "1",
  };
}
const snowflake = /^[0-9]{17,20}$/;
export function configProblems(config, { discovery = false } = {}) {
  const problems = [];
  if (!config.token) problems.push("RAMPARDOS_TOKEN is not available.");
  if (discovery) return problems;
  if (!snowflake.test(config.guildId)) problems.push("Set RAMPARDOS_GUILD_ID.");
  if (
    (!config.allowAllChannels && !config.channelIds.length) ||
    config.channelIds.some((id) => !snowflake.test(id))
  )
    problems.push("Set explicit RAMPARDOS_CHANNEL_IDS.");
  if (
    [...config.officerRoleIds, ...config.officerUserIds].some(
      (id) => !snowflake.test(id),
    )
  )
    problems.push("Officer role/user IDs must be Discord IDs.");
  if (!config.gymId) problems.push("Set RAMPARDOS_GYM_ID.");
  if (!config.reportingProfileId)
    problems.push(
      "Set RAMPARDOS_REPORTING_PROFILE_ID to the delegated admin profile.",
    );
  if (!config.supabaseUrl) problems.push("Set RAMPARDOS_SUPABASE_URL.");
  if (!config.serviceKey)
    problems.push(
      "Set the backend service key or explicitly enable local Supabase configuration.",
    );
  return problems;
}
export function safeConfigSummary(config) {
  return {
    tokenPresent: Boolean(config.token),
    serviceKeyPresent: Boolean(config.serviceKey),
    applicationId: config.applicationId,
    guildId: config.guildId,
    channelIds: config.channelIds,
    allowAllChannels: Boolean(config.allowAllChannels),
    gymId: config.gymId,
    reportingProfileId: config.reportingProfileId,
  };
}
