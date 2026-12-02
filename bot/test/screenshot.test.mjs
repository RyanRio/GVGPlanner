import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createScreenshotReader, downloadAttachment, readWithPython } from "../src/screenshot.mjs";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const imageResponse = (type = "image/png", bytes = png) => new Response(bytes, { status: 200, headers: { "content-type": type } });
const fixtures = fileURLToPath(new URL("./fixtures/screenshots/", import.meta.url));

test("only Discord-hosted images are downloaded", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return imageResponse(); };
  await assert.rejects(downloadAttachment("https://example.com/a.png", fetchImpl), /Only Discord/);
  await assert.rejects(downloadAttachment("http://cdn.discordapp.com/a.png", fetchImpl), /Only Discord/);
  assert.equal(calls, 0);
  await assert.rejects(downloadAttachment("https://cdn.discordapp.com/a.txt", async () => imageResponse("text/plain")), /PNG, JPEG or WebP/);
  await assert.rejects(downloadAttachment("https://cdn.discordapp.com/a.png", async () => imageResponse("image/png", Buffer.alloc(11 * 1024 * 1024))), /10 MB/);
});

test("downloads, saves locally, and runs the Python reader on the saved file", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "shots-"));
  const calls = [];
  const run = (cmd, args, opts, cb) => { calls.push({ cmd, args }); cb(null, JSON.stringify({ isResultScreen: true, leaderName: "Falkner", tickets: 3 }) + "\n"); };
  const read = createScreenshotReader({ screenshotDir: dir, python: "py", tesseract: "C:/tess.exe" }, async () => imageResponse(), run);
  const challenge = "11111111-1111-4111-8111-111111111111";
  const result = await read("https://cdn.discordapp.com/attachments/1/2/shot.png", challenge);
  assert.equal(result.extraction.leaderName, "Falkner");
  assert.match(result.file, new RegExp(`^${challenge}/\\d{4}-\\d{2}-\\d{2}/[0-9a-f-]+\\.png$`));
  assert.deepEqual(await readFile(path.join(dir, result.file)), png);
  assert.equal(calls[0].cmd, "py");
  assert.match(calls[0].args[0], /screenshot_reader\.py$/);
  assert.equal(calls[0].args[1], path.join(dir, result.file));
  assert.deepEqual(calls[0].args.slice(2), ["--tesseract", "C:/tess.exe"]);
});

test("missing Python or a reader error points players to the typed fallback", async () => {
  const missing = (c, a, o, cb) => cb(Object.assign(new Error("spawn"), { code: "ENOENT" }), "");
  await assert.rejects(readWithPython("x.png", { python: "python" }, missing), /Python not found.*hp:41\/23\/33/);
  const failed = (c, a, o, cb) => cb(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify({ error: "tesseract failed" }));
  await assert.rejects(readWithPython("x.png", { python: "python" }, failed), /tesseract failed.*hp:/);
});

const python = process.platform === "win32" ? "python" : "python3";
const hasReader = (() => {
  if (!existsSync(path.join(fixtures, "falkner.png"))) return false;
  try { execFileSync(python, ["-c", "import PIL, numpy"], { stdio: "ignore" }); execFileSync("tesseract", ["--version"], { stdio: "ignore" }); return true; }
  catch { return false; }
})();

test("end to end: the real reader reads the Falkner screenshot", { skip: !hasReader && "needs Python, Pillow, numpy, tesseract and fixtures" }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "shots-"));
  const bytes = await readFile(path.join(fixtures, "falkner.png"));
  const read = createScreenshotReader({ screenshotDir: dir, python }, async () => imageResponse("image/png", bytes));
  const { extraction } = await read("https://cdn.discordapp.com/a.png", "c");
  assert.equal(extraction.leaderName, "Falkner");
  assert.equal(extraction.tickets, 3);
  assert.equal(extraction.baseScore, 450000);
  assert.equal(extraction.score, 138953);
  assert.deepEqual(extraction.units.map((u) => u.hpPercent), [41, 23, 33]);
});
