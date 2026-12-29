// A bot message as Discord would show it (HTML close to the desktop and phone apps), and what Discord would refuse about it.
import { readFileSync } from "node:fs";

const json = (x) => x?.toJSON?.() ?? x;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Discord's limits a message breaks; [] when it can be sent. */
export function problems(message) {
  const out = [], over = (what, n, max) => { if (n > max) out.push(`${what}: ${n} of ${max}`); };
  const embeds = (message.embeds ?? []).map(json), rows = (message.components ?? []).map(json), ids = [];
  over("content", (message.content ?? "").length, 2000);
  over("embeds", embeds.length, 10);
  over("rows", rows.length, 5);
  let total = 0;
  for (const e of embeds) {
    over("embed title", (e.title ?? "").length, 256); over("embed text", (e.description ?? "").length, 4096); over("embed fields", (e.fields ?? []).length, 25);
    for (const f of e.fields ?? []) { over(`field "${f.name}"`, f.value.length, 1024); over("field name", f.name.length, 256); if (!f.name || !f.value) out.push("empty field"); }
    total += [e.title, e.description, e.footer?.text, ...(e.fields ?? []).flatMap((f) => [f.name, f.value])].reduce((n, s) => n + (s ?? "").length, 0);
    const picture = e.image?.url?.replace("attachment://", "");
    if (e.image?.url?.startsWith("attachment://") && !(message.files ?? []).some((f) => f.name === picture)) out.push(`picture ${picture} isn't attached`);
  }
  over("all embeds", total, 6000);
  for (const row of rows) {
    if (!row.components.length) out.push("empty row");
    over("buttons in a row", row.components.length, 5);
    for (const c of row.components) {
      if (c.custom_id) ids.push(c.custom_id);
      over("custom id", (c.custom_id ?? "").length, 100); over("label", (c.label ?? "").length, 80); over("placeholder", (c.placeholder ?? "").length, 150); over("options", (c.options ?? []).length, 25);
      const values = (c.options ?? []).map((o) => o.value);
      if (new Set(values).size !== values.length) out.push(`"${c.placeholder}" has the same option twice`);
    }
  }
  if (new Set(ids).size !== ids.length) out.push("the same custom id twice");
  if (!message.content && !embeds.length && !(message.files ?? []).length) out.push("empty message");
  return out;
}

const time = (s, style) => {
  const at = new Date(Number(s) * 1000), hours = Math.round((at - Date.now()) / 3_600_000);
  if (style === "R") return new Intl.RelativeTimeFormat("en").format(Math.abs(hours) < 24 ? hours : Math.round(hours / 24), Math.abs(hours) < 24 ? "hour" : "day");
  return at.toLocaleString("en-US", { timeZone: "America/New_York", ...(style === "t" ? { timeStyle: "short" } : style === "d" ? { dateStyle: "short" } : style === "D" ? { dateStyle: "long" } : { dateStyle: "long", timeStyle: "short" }) });
};
function inline(raw) {
  const kept = [], keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
  return esc(raw.replace(/\\([^\w\s])/g, (_, c) => keep(esc(c))).replace(/`([^`]+)`/g, (_, c) => keep(`<code>${esc(c)}</code>`)).replace(/<t:(\d+)(?::(\w))?>/g, (_, s, f) => keep(`<span class=time>${time(s, f)}</span>`))
    .replace(/<(@|#)(\d+)>/g, (_, k, id) => keep(`<span class=mention>${k}${k === "@" ? "member" : "channel"}-${id.slice(-1)}</span>`)).replace(/\[([^\]]+)\]\(<?(https?:[^)>]+)>?\)/g, (_, t, u) => keep(`<a href="${esc(u)}">${esc(t)}</a>`)).replace(/<?(https?:[^\s>]+)>?/g, (_, u) => keep(`<a>${esc(u)}</a>`)))
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/__(.+?)__/g, "<u>$1</u>").replace(/(^|\W)_(.+?)_(?=\W|$)/g, "$1<i>$2</i>").replace(/\*(.+?)\*/g, "<i>$1</i>")
    .replace(/\u0000(\d+)\u0000/g, (_, n) => kept[n]).replace(/\u0000(\d+)\u0000/g, (_, n) => kept[n]);
}
const markdown = (text) => String(text).split("\n").map((l) => (l.startsWith("-# ") ? `<div class=small>${inline(l.slice(3))}</div>` : l.startsWith("> ") ? `<div class=quote>${inline(l.slice(2))}</div>` : l.startsWith("- ") ? `<div class=item>${inline(l.slice(2))}</div>` : `<div>${inline(l) || "&nbsp;"}</div>`)).join("");
const picture = (f, kind) => (f ? `<img class="${kind}" src="data:image/png;base64,${Buffer.from(f.attachment).toString("base64")}">` : "");

function embedHtml(e, files) {
  const named = (url) => files.find((f) => f.name === url?.replace("attachment://", ""));
  return `<div class=embed style="border-color:#${(e.color ?? 0x4e5058).toString(16).padStart(6, "0")}">${e.thumbnail ? picture(named(e.thumbnail.url), "thumb") : ""}${e.title ? `<div class=title>${inline(e.title)}</div>` : ""}${e.description ? `<div class=text>${markdown(e.description)}</div>` : ""}
    <div class=fields>${(e.fields ?? []).map((f) => `<div class="field${f.inline ? " inline" : ""}"><b>${inline(f.name)}</b>${markdown(f.value)}</div>`).join("")}</div>${e.image ? picture(named(e.image.url), "picture") : ""}${e.footer ? `<div class=small>${esc(e.footer.text)}</div>` : ""}</div>`;
}
function rowHtml(row) {
  return `<div class=row>${row.components.map((c) => (c.options || c.type !== 2 ? `<div class=select>${esc(c.options?.find((o) => o.default)?.label ?? c.placeholder ?? "Pick")}<span>⌄</span></div>` : `<div class="button s${c.style}${c.disabled ? " off" : ""}">${c.emoji ? `${c.emoji.name} ` : ""}${esc(c.label ?? "")}${c.style === 5 ? " ↗" : ""}</div>`)).join("")}</div>`;
}
export function messageHtml(message) {
  const embeds = (message.embeds ?? []).map(json), files = message.files ?? [];
  const inEmbeds = new Set(embeds.flatMap((e) => [e.image?.url, e.thumbnail?.url]).filter(Boolean).map((u) => u.replace("attachment://", "")));
  return `<div class=message><div class=avatar>R</div><div class=body><div class=who>Rampardos <em>APP</em></div>${message.content ? `<div class=text>${markdown(message.content)}</div>` : ""}${files.filter((f) => !inEmbeds.has(f.name)).map((f) => picture(f, "attachment")).join("")}
    ${embeds.map((e) => embedHtml(e, files)).join("")}${(message.components ?? []).map(json).map(rowHtml).join("")}</div></div>`;
}
export function formHtml(form) {
  const field = (c, label, description) => `<div class=input><b>${esc(label)}${c.required === false ? "" : " <i>*</i>"}</b>${description ? `<div class=small>${esc(description)}</div>` : ""}<div class="box${c.style === 2 ? " long" : ""}${c.value ? "" : " empty"}">${esc(c.type === 19 ? "⬆ Drop a file here or browse" : c.value ?? c.options?.find((o) => o.default)?.label ?? c.placeholder ?? "")}</div></div>`;
  return `<div class=form><h3>${esc(form.title)}</h3>${form.components.map((r) => (r.component ? field(r.component, r.label, r.description) : r.content ? `<div class=text>${markdown(r.content)}</div>` : r.components.map((c) => field(c, c.label)).join(""))).join("")}<div class=row><div class="button s2">Cancel</div><div class="button s1">Submit</div></div></div>`;
}

const FONT = `data:font/otf;base64,${readFileSync(new URL("../assets/fonts/Inter-Regular.otf", import.meta.url)).toString("base64")}`;
/** Widths are the apps' own: pictures shrink to 550×350 on a computer (400×300 in a card) and to the message's width on a phone. */
export const page = (blocks, { phone = false } = {}) => `<!doctype html><meta charset=utf-8><style>
@font-face{font-family:gg;src:url(${FONT})}*{box-sizing:border-box}body{margin:0;background:#313338;color:#dbdee1;font:16px/1.375 gg,"Noto Color Emoji",sans-serif;width:${phone ? 390 : 760}px;padding:${phone ? "12px 12px" : "16px"}}
h2{font-size:13px;color:#949ba4;margin:22px 0 8px;font-weight:600;border-top:1px solid #3f4147;padding-top:10px}.message{display:flex;gap:${phone ? 12 : 16}px;margin-bottom:14px}.avatar{flex:none;width:40px;height:40px;border-radius:50%;background:#5865f2;display:grid;place-items:center;font-weight:700}
.body{min-width:0;flex:1}.who{font-weight:600}.who em{font:600 10px gg;background:#5865f2;border-radius:3px;padding:1px 4px;vertical-align:2px}.text{overflow-wrap:anywhere}.small{font-size:13px;color:#949ba4}.quote{border-left:4px solid #4e5058;padding-left:10px}.item{padding-left:18px;text-indent:-12px}.item:before{content:"• "}
code{background:#2b2d31;border-radius:3px;padding:1px 4px;font-size:85%}.time{background:#3f4147;border-radius:3px;padding:0 2px}.mention{background:#3c4270;color:#c9cdfb;border-radius:3px;padding:0 2px}a{color:#00a8fc}
.embed{background:#2b2d31;border-left:4px solid;border-radius:4px;padding:${phone ? "8px 12px 12px 10px" : "8px 16px 16px 12px"};margin-top:6px;max-width:${phone ? "100%" : "516px"};width:fit-content;font-size:14px;line-height:1.3}.title{font-weight:700;font-size:16px;margin:4px 0}.embed .text{white-space:normal}.fields{display:flex;flex-wrap:wrap}.field{width:100%;margin-top:8px}.field.inline{width:auto;flex:1 0 30%}
.thumb{float:right;max-width:80px;max-height:80px;border-radius:4px;margin-left:12px}.picture{display:block;max-width:${phone ? "100%" : "400px"};max-height:300px;border-radius:4px;margin-top:12px}.attachment{display:block;max-width:${phone ? "100%" : "550px"};max-height:350px;border-radius:8px;margin-top:4px}
.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.button{border-radius:8px;padding:${phone ? "8px 14px" : "6px 16px"};font-size:14px;font-weight:500;color:#fff;background:#4e5058}.s1{background:#5865f2}.s3{background:#248046}.s4{background:#da373c}.off{opacity:.5}.select{background:#1e1f22;border-radius:8px;padding:9px 12px;width:${phone ? "100%" : "400px"};color:#b5bac1;display:flex;justify-content:space-between;font-size:14px}
.form{background:#242429;border-radius:10px;padding:16px;max-width:440px}.form h3{margin:0 0 12px}.input{margin-bottom:14px;font-size:14px}.input i{color:#fa777c}.box{background:#1e1f22;border:1px solid #111;border-radius:6px;padding:9px;margin-top:6px}.box.long{min-height:64px}.box.empty{color:#87898c}
</style>${blocks.map(({ title, html }) => `<section id="${title.replace(/\W+/g, "-")}"><h2>${esc(title)}</h2>${html}</section>`).join("")}`;
