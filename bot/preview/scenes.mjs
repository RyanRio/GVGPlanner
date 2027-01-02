// What `npm run preview` shows, and what test/preview.test.mjs keeps within Discord's limits: every answer a member meets.
import { find } from "./world.mjs";

const command = (name, options, over = {}) => ({ run: (w) => w.command(name, options), ...over });
/** Follow buttons, menus and forms from a command's answer: ["Report", { center: "41" }] presses a button, then fills its form. */
const follow = (name, options, steps, over = {}) => ({ ...over, async run(w) {
  let at = await w.command(name, options);
  for (const step of steps) at = typeof step === "string" ? await w.press(find(at.last, step).custom_id, find(at.last, step).label)
    : Array.isArray(step) ? await w.pick(find(at.last, step[0]).custom_id, step[1] ?? find(at.last, step[0]).options[0].value) : await w.submit(at.form, step);
  return at;
} });
const HP = { center: "41", left: "0", right: "33.5", note: "Sides first, he heals" };

/** One of the starter rotations, as Copy link gives it. */
const LINK = `https://example.com/?tool=rotations&rotation=50000000-0000-4000-8000-000000000000`;
const SHOT = new Map([["1", { url: "https://cdn.discordapp.com/x.png", contentType: "image/png" }]]);

export const SCENES = {
  "status": command("gvg status"), "status stranger": command("gvg status", {}, { as: "stranger" }), "status guest": command("gvg status", {}, { as: "guest" }),
  "help": command("help"), "help officer": command("help", {}, { as: "officer" }), "help plan": follow("help", {}, ["Today's plan"]), "help online": follow("help", {}, ["Who's on"]), "help rotations": follow("help", {}, ["Rotations"]), "help report": follow("help", {}, ["Report a run"]),
  "next": command("gvg next"), "next before": command("gvg next", {}, { stage: "before" }), "next stranger": command("gvg next", {}, { as: "stranger" }), "next guest": command("gvg next", {}, { as: "guest" }),
  "next moves": follow("gvg next", {}, ["Moves"], { all: true }), "next open build": follow("gvg next", {}, [["Open or change"]]), "next runs": follow("gvg next", {}, ["My reported runs"]),
  "run ask": command("gvg run"), "run form": follow("gvg next", {}, ["Report"]), "run check": follow("gvg next", {}, ["Report", HP]), "run saved": follow("gvg next", {}, ["Report", HP, "Confirm"]), "run shared": follow("gvg next", {}, ["Report", HP, "Confirm", "Share"]),
  "shot form": follow("gvg run", {}, ["Report with a screenshot"]), "shot sent": follow("gvg run", {}, ["Report with a screenshot", { shot: SHOT, note: "Missed one crit" }]), "shot wrong": follow("gvg run", {}, ["Report with a screenshot", { shot: new Map([["1", { url: "https://cdn.discordapp.com/x.pdf", contentType: "application/pdf" }]]) }]),
  "run screenshot": command("gvg run", { screenshot: { url: "https://cdn.discordapp.com/x.png", contentType: "image/png", size: 1 } }), "run cleared": follow("gvg next", {}, ["Report", { ...HP, center: "0", right: "0" }, "Confirm"]),
  "run open": follow("gvg next", {}, ["My reported runs", ["Open a run"]]), "run remove": follow("gvg next", {}, ["My reported runs", ["Open a run"], "Remove"]),
  "tickets": command("gvg tickets"), "plan": command("gvg plan"), "plan leader": command("gvg plan", { leader: "1", from: 1, to: 17 }), "plan everything": command("gvg plan", { from: 1, to: 17 }), "plan next page": follow("gvg plan", { from: 1, to: 17 }, ["Next"]), "plan posted": command("gvg plan", { post: true, ping: true }, { as: "officer", all: true }), "plan guest": command("gvg plan", {}, { as: "guest" }),
  "online": command("gvg online"), "schedule": command("gvg schedule"), "schedule form": follow("gvg schedule", {}, ["I can play"]), "schedule added": follow("gvg schedule", {}, ["I can play", { days: "weekends", times: "noon-6pm" }]), "schedule removed": follow("gvg schedule", {}, [["Remove a time"]]), "timezone form": follow("gvg schedule", {}, ["Change timezone"]), "timezone": command("gvg timezone", { zone: "EST" }), "free": command("gvg free", { days: "weekdays", from: "6pm-11pm" }), "free wrong": command("gvg free", { from: "late" }),
  "build": command("gvg build", { pair: "084|0025|2" }), "build own": command("gvg build", { pair: "067|0642" }), "build share": follow("gvg build", { pair: "067|0642" }, ["Share"]),
  "team list": command("gvg team"), "team": command("gvg team", { team: "Electric conga" }), "team officer": command("gvg team", { team: "Electric conga" }, { as: "officer" }), "gear": command("gvg gear"),
  "rotation": command("rotation"), "rotation folder": follow("rotation", {}, [["Pick a folder"]]), "rotation shown": follow("rotation", {}, [["Pick a folder"], ["Pick a rotation"]]), "rotation posted": follow("rotation", {}, [["Pick a folder"], ["Pick a rotation"], "Post"], { all: true }),
  "rotation pictures": follow("rotation", {}, [["Pick a folder"], ["Pick a rotation"], "Timeline & grids"], { all: true }), "rotation link": command("rotation", { link: LINK }, { all: true }), "rotation link posted": command("rotation", { link: LINK, post: true }, { all: true }), "rotation link pinged": command("rotation", { link: LINK, ping: "300000000000000002" }, { all: true }), "rotation link wrong": command("rotation", { link: "https://example.com" }),
  "compare": command("compare", { pair1: "201|0984", pair2: "084|0025|2" }), "datamine when": command("datamine when"), "datamine events": command("datamine events"),
};
