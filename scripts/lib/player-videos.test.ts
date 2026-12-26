import assert from "node:assert/strict";
import test from "node:test";
import { ANY_VIDEO, filterVideos, newVideo, parseTickets, ticketText, videoIssues, videoLink, youtubeId } from "../../src/lib/player-videos";

test("every spelling of a YouTube link is one video", () => {
  for (const link of ["https://www.youtube.com/watch?v=g_ydCBXa6zU&t=15s", "https://youtu.be/g_ydCBXa6zU?si=abc", "https://m.youtube.com/watch?app=x&v=g_ydCBXa6zU", " https://youtube.com/shorts/g_ydCBXa6zU "])
    assert.equal(videoLink(link), "https://youtu.be/g_ydCBXa6zU");
  assert.equal(videoLink("https://www.bilibili.com/video/BV1x"), "https://www.bilibili.com/video/BV1x");
  assert.equal(youtubeId("https://notyoutube.com/watch?v=g_ydCBXa6zU"), null);
  assert.equal(youtubeId("https://www.youtube.com/@TYJordan23"), null);
  assert.equal(youtubeId("nonsense"), null);
});

test("tickets are read the way players write them", () => {
  assert.deepEqual(parseTickets("1-2-3"), [1, 2, 3]);
  assert.deepEqual(parseTickets("0-3"), [3]);
  assert.deepEqual(parseTickets("1 + 3 + 3"), [1, 3, 3]);
  assert.deepEqual(parseTickets(""), []);
  for (const bad of ["0", "4", "1--2", "two"]) assert.equal(parseTickets(bad), null, bad);
  assert.equal(ticketText([1]), "1 ticket");
  assert.equal(ticketText([1, 1]), "1-1 tickets");
});

test("filters by type, mode, player and biggest run, newest first", () => {
  const v = (title: string, patch: object) => ({ ...newVideo("Fairy"), title, player: "A", ...patch });
  const list = [
    v("old", { publishedOn: "2026-08-01", tickets: [1, 1] }), v("undated", { tickets: [1, 2] }),
    v("new", { publishedOn: "2026-12-01", types: ["Rock", "Fairy"], player: "B" }), v("challenge", { publishedOn: "2026-09-01", types: ["Rock"], kind: "damage-challenge" }),
  ];
  const titles = (f: object) => filterVideos(list, { ...ANY_VIDEO, ...f }).map((x) => x.title);
  assert.deepEqual(titles({}), ["new", "challenge", "old", "undated"]);
  assert.deepEqual(titles({ type: "Fairy" }), ["new", "old", "undated"]);
  assert.deepEqual(titles({ type: "Rock", kind: "damage-challenge" }), ["challenge"]);
  assert.deepEqual(titles({ player: "B" }), ["new"]);
  assert.deepEqual(titles({ biggestRun: 1 }), ["old"]);
});

test("names what is missing", () => {
  const good = { ...newVideo("Fairy"), url: "https://youtu.be/g_ydCBXa6zU", title: "T", player: "P", team: ["a", "?"] };
  assert.deepEqual(videoIssues(good, () => true), []);
  assert.deepEqual(videoIssues(good, () => false), ["The team has an unknown pair."]);
  assert.equal(videoIssues(newVideo(), () => true).length, 4);
  assert.equal(videoIssues({ ...good, url: "javascript:x", types: ["Sound"] }, () => true).length, 2);
});
