// Notion kept in step with GitHub (23 Dec 2026). Pure rules, no network and no files: what a request's page should say
// (status, assignee, PR links) from the owner's GitHub issues and PRs, and which of that Pitwall may write.
//   settings():   config.json "notion.sync"; off, and writing off, unless the file says so
//   sources():    the issues and PRs a request names under its Sources heading
//   stageOf():    how far one issue is, from its PRs; rowStage(): how far a request with several issues is
//   whose():      whose a request is, from evidence on GitHub and in the documents, never from the name in Notion
//   planRow():    the changes for one request, and the differences left to a person
// The reads and writes are plain HTTP and `gh` (core/notion-api.mjs, core/notion-sync-github.mjs), never an agent run.
import { hash, pageId, ids } from "./notion.mjs";

export const DEFAULTS = {
  on: false, // the one switch: off reads nothing, shows nothing and writes nothing
  write: false, // off: the page shows what it would write, and nothing can be confirmed
  ask: true, // each write waits for the owner's yes; false lets checked repeat writes go without a card
  everyMin: 15, maxPages: 40, lookbackDays: 120,
  maxCalls: 300, leaveCalls: 2000, // GitHub requests a pass may make, and how many of the hour's it always leaves to the builder and the reviewer
  tokenFile: "", tokenEnv: "PITWALL_NOTION_TOKEN", // the token itself never goes in config.json
  dataSource: "", // the requests table: collection://<id> or the id
  owner: { notionUser: "", github: "" }, // default: notion.owner
  repos: [], // the code repositories whose issues count
  docRepos: [], // document repositories: their issues are matched too, but they are in no build
  issuesSince: "", // closed issues count from this day on (YYYY-MM-DD); empty = the last `lookbackDays` days
  owners: { file: "", start: "", end: "", aliases: {} }, // the document that says who owns which module
  trunk: [], // the branches that count as merged; empty = the repository's default branch
  live: { repo: "", ref: "", path: "", pattern: "" }, // the file that names the commit production runs
  sources: "Sources",
  fields: { status: "Status", assignee: "Assignee", topic: "Topic", ref: "ID" },
  values: { start: ["Untriaged", "Planned"], progress: "In progress", review: "In review", done: "Done" },
  leaveAlone: [],
};
export const MARK = "Pull requests (added by Pitwall):"; // the line Pitwall adds to a page starts with these words
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
const str = (v, d) => (typeof v === "string" && v.trim() ? v.trim() : d);
const lc = (v) => String(v ?? "").trim().toLowerCase();
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function settings(cfg) {
  const n = obj(cfg?.notion), o = obj(n.sync), d = DEFAULTS;
  const num = (k, lo, hi) => { const v = Number(o[k]); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d[k]; };
  const own = { ...obj(n.owner), ...obj(o.owner) }, f = obj(o.fields), v = obj(o.values), l = obj(o.live);
  const s = {
    on: o.on === true, write: o.on === true && o.write === true, ask: o.ask !== false,
    everyMin: num("everyMin", 5, 1440), maxPages: num("maxPages", 1, 200), lookbackDays: num("lookbackDays", 7, 365), maxCalls: num("maxCalls", 20, 2000), leaveCalls: num("leaveCalls", 0, 5000),
    tokenFile: str(o.tokenFile, ""), tokenEnv: str(o.tokenEnv, d.tokenEnv), dataSource: pageId(o.dataSource),
    me: { notion: ids(String(own.notionUser ?? ""))[0] ?? "", github: lc(own.github) },
    repos: list(o.repos ?? n.repos).map(lc), docRepos: list(o.docRepos).map(lc), issuesSince: /^\d{4}-\d\d-\d\d$/.test(o.issuesSince) ? o.issuesSince : "",
    owners: { file: str(obj(o.owners).file, ""), start: str(obj(o.owners).start, ""), end: str(obj(o.owners).end, ""), aliases: Object.fromEntries(Object.entries(obj(obj(o.owners).aliases)).map(([k, x]) => [lc(k), lc(x)])) }, trunk: list(o.trunk),
    live: { repo: lc(l.repo), ref: str(l.ref, ""), path: str(l.path, ""), pattern: str(l.pattern, "") },
    sources: str(o.sources, d.sources), leaveAlone: list(o.leaveAlone ?? n.leaveAlone).map(pageId).filter(Boolean),
    fields: Object.fromEntries(Object.entries(d.fields).map(([k, x]) => [k, str(f[k], x)])),
    values: { start: list(v.start).length ? list(v.start) : d.values.start, progress: str(v.progress, d.values.progress), review: str(v.review, d.values.review), done: str(v.done, d.values.done) },
  };
  s.missing = [!s.dataSource && "dataSource", !s.me.notion && "owner.notionUser", !s.me.github && "owner.github", !s.repos.length && "repos"].filter(Boolean);
  return s;
}

// ---- what a page names -------------------------------------------------------------------------------------------
// One GitHub issue or PR address. A link into it (a comment, a review, a file) is a citation, not a tie.
export function ghRef(u) {
  const m = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/(\d{1,7})\/?(?:\?[^#]*)?$/i.exec(String(u ?? "").trim());
  return m ? { key: `${m[1]}/${m[2]}`.toLowerCase() + "#" + +m[4], kind: m[3].toLowerCase() === "pull" ? "pr" : "issue" } : null;
}
// blocks: [{ type, text, links: [url] }] in page order. Only what stands under the Sources heading counts, up to the
// next heading. Pitwall's own line does not count, or a link it added would become a tie.
export function sources(blocks, heading = DEFAULTS.sources) {
  const out = new Map(); let inside = false;
  for (const b of blocks ?? []) {
    if (/^heading_/.test(b.type)) { inside = lc(b.text).replace(/:$/, "") === lc(heading); continue; }
    if (!inside || b.text.startsWith(MARK)) continue;
    for (const l of b.links ?? []) { const r = ghRef(l); if (r) out.set(r.key, r); }
  }
  return [...out.values()];
}
export const pageLinks = (blocks) => new Set((blocks ?? []).flatMap((b) => (b.links ?? []).map((l) => ghRef(l)?.key).filter(Boolean)));
// The request numbers a GitHub issue names ("REQ-12"): those in its title, or the only one in its text. A text that
// mentions several is talking about them, so none of them is a tie.
export function requestRefs(issue, prefix) {
  if (!prefix) return [];
  const re = new RegExp(`(?<![\\w-])${esc(prefix)}-(\\d{1,7})(?!\\d)`, "gi");
  const find = (t) => [...new Set([...String(t ?? "").matchAll(re)].map((m) => +m[1]))];
  const title = find(issue?.title), body = find(issue?.body);
  return title.length ? title : body.length === 1 ? body : [];
}
// Does this PR say it is for that issue: a closing word with its number, or its number in the title.
export function prNames(pr, repo, n) {
  const full = esc(repo), own = lc(pr.repo) === lc(repo) ? `#${n}|` : "";
  const num = `(?:${own}${full}#${n}|https?://github\\.com/${full}/issues/${n})(?!\\d)`;
  return new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+${num}`, "i").test(pr.body ?? "") || new RegExp(`(?:^|[^\\w/.-])${num}`, "i").test(pr.title ?? "");
}

// ---- whose it is ----------------------------------------------------------------------------------------------------
// The ownership list of a document: "<login> owns <module> (<files>), <module> and <module>; <login> owns ...".
// Gives { <module, lowercase>: login }, or null when the text does not have that shape any more.
export function ownersFrom(text, o) {
  const i = o.start ? String(text ?? "").indexOf(o.start) : 0; if (i < 0 || !text) return null;
  const j = o.end ? text.indexOf(o.end, i) : -1; if (o.end && j < 0) return null;
  let part = text.slice(i, j < 0 ? undefined : j), was; do { was = part; part = part.replace(/\([^()]*\)/g, ""); } while (part !== was);
  const out = {};
  for (const m of part.matchAll(/(?:^|[;:]\s*(?:and\s+)?)([A-Za-z\d][A-Za-z\d-]*) owns ([^;.]+)/g)) for (const x of m[2].split(/,\s*as primary owner/)[0].split(/,\s*(?:and\s+)?|\s+and\s+/)) if (x.trim()) out[lc(x)] = lc(m[1]);
  return Object.keys(out).length ? out : null;
}
// The owners the documents give for an issue, from its module labels ("Payment Module") through the aliases.
export const docOwners = (labels, owners, aliases = {}) => [...new Set((labels ?? []).map((l) => { const k = lc(l).replace(/\s+module$/, ""), a = aliases[lc(l)] ?? aliases[k] ?? k; return owners?.[a]; }).filter(Boolean))];
// Points per kind of evidence, 100 in all. A kind that is missing gives nothing, so less evidence is less sure. The
// percentage is these points, a rule of thumb and not a measured chance; it never says more than 95.
export const WEIGHT = { assignee: 40, prs: 25, docs: 20, code: 15 };
export function whose(items, owners, s) {
  const live = items.filter((i) => stageOf(i).stage !== "dropped"), pts = {}, why = [], gaps = [];
  if (!live.length) return { who: null, sure: 0, why: ["no open or finished issue is named"], gaps };
  const kinds = { assignee: (i) => i.assignees ?? [], prs: (i) => (i.prs ?? []).filter((p) => p.state !== "closed").map((p) => p.author), docs: (i) => docOwners(i.labels, owners, s.owners.aliases), code: (i) => (i.prs ?? []).filter((p) => p.state !== "closed").flatMap((p) => p.coders ?? []) };
  const SAY = { assignee: "assigned on GitHub", prs: "opened the PRs", docs: "owns the module in the docs", code: "wrote the commits" };
  for (const [k, of] of Object.entries(kinds)) {
    const got = {}; let n = 0;
    for (const i of live) { const l = of(i).map(lc).filter(Boolean); if (!l.length) continue; n++; for (const x of l) got[x] = (got[x] ?? 0) + 1 / l.length; }
    if (!n) { gaps.push(k === "docs" && !owners ? "the ownership document could not be read" : { assignee: "nobody is assigned", prs: "no PR yet", docs: "no module label the docs list has", code: "no commits yet" }[k]); continue; }
    for (const [x, v] of Object.entries(got)) pts[x] = (pts[x] ?? 0) + (WEIGHT[k] * v) / live.length;
    why.push(`${SAY[k]}: ${Object.entries(got).sort((a, b) => b[1] - a[1]).map(([x]) => x).join(", ")}`);
  }
  const [a, b] = Object.entries(pts).sort((x, y) => y[1] - x[1]);
  const clear = a && a[1] >= 30 && a[1] - (b?.[1] ?? 0) >= 10;
  return { who: clear ? a[0] : null, sure: Math.min(95, Math.round(a?.[1] ?? 0)), why, gaps, ...(clear ? {} : { close: [a, b].filter(Boolean).map((x) => x[0]) }) };
}

// ---- how far the work is -----------------------------------------------------------------------------------------
// item: { key, kind, mine, assigned, state, reason, reopenedAt, working, prs: [{ key, url, state: open|merged|closed,
//   draft, mergedAt, parked, live }] }. parked: merged into another PR's branch that has not reached the trunk itself.
// live: true, false, or null when the live build could not be read.
export function stageOf(item) {
  const all = item.prs ?? [], open = all.filter((p) => p.state === "open"), num = (p) => p.key.split("#")[1];
  const merged = all.filter((p) => p.state === "merged" && !(item.reopenedAt && Date.parse(p.mergedAt) <= Date.parse(item.reopenedAt)));
  const parked = merged.filter((p) => p.parked), landed = merged.filter((p) => !p.parked), ready = open.find((p) => !p.draft);
  if (item.kind === "issue" && item.state === "closed" && item.reason && item.reason !== "completed") return { stage: "dropped", why: "closed as not planned" };
  if (ready) return { stage: "review", why: `PR ${num(ready)} is open` };
  if (parked.length) return { stage: "hold", why: `PR ${num(parked[0])} merged into another PR's branch` };
  if (landed.length) {
    if (open.length) return { stage: "review", why: `PR ${num(landed[0])} is merged and PR ${num(open[0])} is still a draft` };
    if (item.state !== "closed") return { stage: "review", why: `PR ${num(landed[0])} is merged, the issue is still open` };
    if (landed.every((p) => p.live === true)) return { stage: "done", why: `PR ${landed.map(num).join(", ")} is in the build production runs` };
    return { stage: "review", why: landed.some((p) => p.live === null) ? "merged; the live build could not be read" : `PR ${num(landed.find((p) => !p.live))} is merged, not in production yet` };
  }
  if (open.length) return { stage: "progress", why: `PR ${num(open[0])} is a draft` };
  if (item.kind === "issue" && item.state === "closed") return { stage: "unknown", why: "closed, with no PR Pitwall can tie to it" };
  if (item.working) return { stage: "progress", why: "the builder is working on it" };
  if (item.reopenedAt) return { stage: "progress", why: "the issue was reopened" };
  const shut = all.find((p) => p.state === "closed");
  if (shut) return { stage: "progress", why: `PR ${num(shut)} was closed without merging` };
  return { stage: "none", why: "not picked up yet" };
}
// items: the code issues and PRs a request names. sides: open issues it names in other repositories (documents): they
// are in no build, so they only keep the request from Done. Only the owner's own items can move a request forward.
export function rowStage(items, sides = []) {
  const st = items.map((i) => ({ i, ...stageOf(i) })).filter((x) => x.stage !== "dropped"), mine = st.filter((x) => x.i.mine);
  const tell = (x) => (x.i.kind === "pr" ? x.why : `issue ${x.i.key.split("#")[1]}: ${x.why}`);
  if (!mine.length) return { stage: "none", why: "nothing of yours is left on it" };
  const hold = st.find((x) => x.stage === "hold");
  if (hold) return { stage: "hold", why: tell(hold) };
  if (!mine.some((x) => ["progress", "review", "done"].includes(x.stage))) return { stage: "none", why: tell(mine[0]) };
  if (st.every((x) => x.stage === "done")) return sides.length ? { stage: "review", why: `live, but ${sides.map((k) => k.split("/").pop()).join(", ")} is still open` } : { stage: "done", why: st.map(tell).join("; ") };
  if (st.some((x) => ["none", "progress"].includes(x.stage))) return { stage: "progress", why: st.map(tell).join("; ") };
  return { stage: "review", why: st.filter((x) => x.stage !== "done").map(tell).join("; ") };
}

// ---- one request -------------------------------------------------------------------------------------------------
// w: whose() for the request. row: { id, status, assignees: [user id], links: Set of the issue and PR keys on the page }
// led: what Pitwall knows of this row: { status: { v, ours }, assignee: { ours }, links: [PR keys it added], ask }
//   v is the value the row had when Pitwall first wanted to change it, or the last one it wrote; ours says Pitwall wrote
//   it or GitHub agreed with it. A value that is not v belongs to a person and stays until the owner says otherwise.
// Gives { changes: [{ field, from, to, why }], diffs: [{ field, has, says, why }], led, stage }, or skip with a reason;
// conflict: true when the evidence and the name in Notion disagree. Nothing is ever written on such a request.
export function planRow(row, items, sides, led, s, w) {
  led = structuredClone(led ?? {});
  const me = s.me.notion, out = { changes: [], diffs: [], led }, V = s.values;
  if (s.leaveAlone.includes(row.id)) return { ...out, skip: "listed in leaveAlone" };
  const named = row.assignees.includes(me), also = row.assignees.some((a) => a !== me), code = items.filter((i) => !i.doc);
  out.whose = w;
  sides = [...sides, ...items.filter((i) => i.doc && i.state === "open").map((i) => i.key)];
  if (code.length) out.stage = rowStage(code, sides);
  if (!w?.who) return { ...out, skip: `whose it is could not be decided${w?.close?.length ? ` (${w.close.join(" or ")})` : ""}` };
  if (w.who === s.me.github && also && !named) return { ...out, conflict: true, skip: `the evidence says it is yours, Notion names ${row.names || "someone else"}` };
  if (w.who !== s.me.github) return { ...out, conflict: named, skip: named ? `the evidence says it is ${w.who}'s, Notion names you` : `it is ${w.who}'s` };
  if (also) return { ...out, skip: "someone else is on it in Notion too" };
  if (!items.some((i) => i.mine)) return { ...out, skip: "it names no issue or PR assigned to you" };
  const others = items.filter((i) => !i.mine && i.assigned);
  if (!row.assignees.length && others.length) return { ...out, skip: `it has no assignee and also names someone else's work (${others.map((i) => i.key.split("/").pop()).join(", ")})` };
  // Status
  const r = out.stage ?? { stage: "none", why: "it names only document issues, which are in no build" }, want = { progress: V.progress, review: V.review, done: V.done }[r.stage] ?? null, cur = row.status ?? "";
  const order = [...V.start, V.progress, V.review, V.done].map(lc), rank = (x) => order.indexOf(lc(x));
  out.stage = r;
  if (!want) { if (!led.status?.ours) led.status = { v: cur, ours: false }; }
  else if (lc(cur) === lc(want)) led.status = { v: cur, ours: true };
  else {
    led.status ??= { v: cur, ours: false };
    const diff = (why) => out.diffs.push({ field: "status", has: cur || "empty", says: want, why: `${why}. GitHub: ${r.why}` });
    if (lc(cur) !== lc(led.status.v)) diff("A person changed it");
    else if (!led.status.ours && cur && (rank(cur) < 0 || rank(want) < rank(cur))) diff("A person set it before Pitwall did");
    else out.changes.push({ field: "status", from: cur, to: want, why: r.why });
  }
  // Assignee: the owner's name, on a row that has none
  if (row.assignees.includes(me)) led.assignee = { ours: true };
  else if (led.assignee?.ours) out.diffs.push({ field: "assignee", has: "empty", says: "you", why: "A person took your name off" });
  else out.changes.push({ field: "assignee", from: "", to: me, why: `the evidence says it is yours (${w.sure}%)` });
  // PR links: only ever added, once each
  const prs = new Map(items.filter((i) => i.mine).flatMap((i) => i.prs ?? []).filter((p) => p.state !== "closed").map((p) => [p.key, p]));
  const name = (p) => `PR ${p.key.split("#")[1]}`, lost = [], add = [];
  for (const p of prs.values()) if (!row.links.has(p.key)) ((led.links ?? []).includes(p.key) ? lost : add).push(p);
  if (lost.length) out.diffs.push({ field: "links", has: "no link", says: lost.map(name).join(", "), why: "A person removed it" });
  if (add.length) out.changes.push({ field: "links", from: "", to: add.map((p) => ({ key: p.key, url: p.url })).sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true })), why: "" });
  return out;
}

// ---- cards, and what is remembered after a write ------------------------------------------------------------------
export const prName = (p) => `${p.key.split("#")[0].split("/")[1]} PR ${p.key.split("#")[1]}`;
export const linkLine = (prs) => `${MARK} ${prs.map(prName).join(", ")}`;
// The words of one change, old value and new value, as the card and the log show them.
export function line(c, s) {
  if (c.field === "links") return `Page text: no link to ${c.to.map(prName).join(", ")} → one line at the end of the page, "${linkLine(c.to)}"`;
  return `${s.fields[c.field]}: ${c.from || "empty"} → ${c.field === "assignee" ? "you" : c.to}`;
}
// The same change is the same card, however often GitHub says it: the key is the page and the exact changes.
export const cardHash = (id, changes) => hash({ id, changes: changes.map(({ field, from, to }) => ({ field, from, to })) });
// Without a card only when the owner turned asking off, and never over a value Pitwall has not written or agreed with.
export const mayAuto = (plan, s) => !s.ask && !plan.led.ask && !plan.changes.some((c) => c.field === "assignee" || (c.field === "status" && !plan.led.status?.ours));
export function wrote(led, changes) {
  const l = structuredClone(led ?? {});
  for (const c of changes) {
    if (c.field === "status") l.status = { v: c.to, ours: true };
    if (c.field === "assignee") l.assignee = { ours: true };
    if (c.field === "links") l.links = [...new Set([...(l.links ?? []), ...c.to.map((p) => p.key)])];
  }
  return l;
}
export function undone(led, changes) {
  const l = structuredClone(led ?? {});
  l.ask = true; // after an undo this row always asks
  for (const c of changes) {
    if (c.field === "status") l.status = { v: c.from, ours: false };
    if (c.field === "assignee") delete l.assignee;
    if (c.field === "links") l.links = (l.links ?? []).filter((k) => !c.to.some((p) => p.key === k));
  }
  return l;
}
