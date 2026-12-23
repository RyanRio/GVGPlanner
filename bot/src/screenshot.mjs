// Reads a Gym Battle results screenshot on the bot host: downloads the Discord attachment,
// keeps a copy under bot/state/screenshots (gitignored), and runs bot/screenshot_reader.py
// (colour detection + Tesseract OCR, no AI) to read the screen into fields.
// shared/run-result.mjs turns those fields into a circuit, HP and damage.
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STATE_DIR } from "./state-dir.mjs";

const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const DEFAULT_SCREENSHOT_DIR = path.join(STATE_DIR, "screenshots");
export const READER_SCRIPT = fileURLToPath(new URL("../screenshot_reader.py", import.meta.url));

/** Download a Discord attachment, checking host, type and size. gif: also accept GIFs. */
export async function downloadAttachment(url, fetchImpl = fetch, { gif = false } = {}) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("That attachment link isn't valid."); }
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname))
    throw new Error("Only Discord attachments can be read.");
  const response = await fetchImpl(parsed, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Couldn't download the image (${response.status}).`);
  const type = String(response.headers.get("content-type") ?? "").split(";")[0].trim();
  const ext = TYPES[type] ?? (gif && type === "image/gif" ? "gif" : null);
  if (!ext) throw new Error(gif ? "Send a PNG, JPEG, WebP or GIF image." : "Send a PNG, JPEG or WebP screenshot.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error("The image is larger than 10 MB.");
  return { bytes, type, ext };
}

/** Save a copy as <dir>/<challenge>/<yyyy-mm-dd>/<uuid>.<ext>; returns the path relative to dir. */
export async function saveScreenshot(dir, challengeId, image, now = new Date()) {
  const folder = /^[0-9a-f-]{36}$/i.test(String(challengeId)) ? challengeId : "unassigned";
  const relative = path.join(folder, now.toISOString().slice(0, 10), `${randomUUID()}.${image.ext}`);
  await mkdir(path.join(dir, path.dirname(relative)), { recursive: true });
  await writeFile(path.join(dir, relative), image.bytes);
  return relative.split(path.sep).join("/");
}

/** Run bot/screenshot_reader.py (Pillow + numpy + Tesseract) on a saved screenshot. */
export function readWithPython(file, { python, tesseract, script = READER_SCRIPT }, run = execFile) {
  const args = [script, file];
  if (tesseract) args.push("--tesseract", tesseract);
  return new Promise((resolve, reject) => {
    run(python, args, { timeout: 60000, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      let body = null;
      try { body = JSON.parse(String(stdout || "").trim().split("\n").pop()); } catch {}
      if (body && !body.error) return resolve(body);
      if (error?.code === "ENOENT")
        return reject(new Error("Screenshot reading isn't set up on the bot (Python not found). Use /gvg run hp:41/23/33 instead."));
      reject(new Error(`Couldn't read the screenshot${body?.error ? `: ${body.error}` : ""}. Use /gvg run hp:41/23/33 instead.`));
    });
  });
}

/** Download → save locally → read with Python. Used by the handler as backend.readScreenshot. */
export function createScreenshotReader(config, fetchImpl = fetch, run = execFile) {
  const dir = config.screenshotDir || DEFAULT_SCREENSHOT_DIR;
  const python = config.python || (process.platform === "win32" ? "python" : "python3");
  return async (url, challengeId) => {
    const image = await downloadAttachment(url, fetchImpl);
    const file = await saveScreenshot(dir, challengeId, image);
    const extraction = await readWithPython(path.join(dir, file), { python, tesseract: config.tesseract }, run);
    return { extraction, file };
  };
}
