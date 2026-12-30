// Notion kept in step with GitHub. Pure rules, no network and no files. It starts from the owner's GitHub issues: each
// one updates the request that names it, or plans a new request when none does. Anything not certain is listed, not written.
//   settings():  config.json "notion.sync"; off, and writing off, unless the file says so
//   stageOf():   how far one issue is, from its PRs
//   planSync():  the whole list: create, update, same, unsure, conflict
//   matchMerges(), planMerges(): "merge updates only": a merged PR of the owner's adds its links and moves the status forward;
//                with `starts` on, so does work that begins: an issue that names its request, a build, an open PR
// The reads and writes are plain HTTP and `gh` (core/notion-api.mjs, core/notion-sync-github.mjs), never an agent run.
import { hash, pageId, ids, similar } from "./notion.mjs";

export const DEFAULTS = {
  on: false, // the one switch: off reads nothing, shows nothing and writes nothing
  write: false, // off: the page shows what it would write, and nothing can be confirmed
  ask: true, // each write waits for the owner's yes; false lets repeat updates go without a card
  everyMin: 15, maxPages: 40, lookbackDays: 120,
  maxCalls: 300, leaveCalls: 2000, // GitHub requests a pass may make, and how many of the hour's it leaves to the builder and the reviewer
  tokenFile: "", tokenEnv: "PITWALL_NOTION_TOKEN", // the token itself never goes in config.json
  dataSource: "", // the requests table: collection://<id> or the id
  owner: { notionUser: "", github: "" }, // default: notion.owner
  repos: [], // the code repositories whose issues count
  docRepos: [], // document repositories
  linkNames: {}, // repository -> the word in a link, "[Word #12]"; default: the repository's name
  issuesSince: "", // closed issues count from this day on (YYYY-MM-DD); empty = the last `lookbackDays` days
  trunk: [], // the branches that count as merged; empty = the repository's default branch
  sources: "Sources", close: 0.5, // a topic this alike (shared words) may be the same request, so it is listed
  // The table's own names. status and assignee must be the properties that can be written.
  // owner: a property that is only read, such as a rollup of the assignee in another table. When it is named, a request is
  // the owner's only when it holds the owner and nobody else; empty or unreadable means nothing is written. With
  // ownerEmpty: "assignee", a request that is surely not in that other table yet is judged by the assignee property instead.
  // release: a property that is only read, the day a request ships (builder/work-source.mjs).
  fields: { owner: "", release: "", status: "Status", assignee: "Assignee", topic: "Topic", ref: "ID", type: "Type", issues: "GitHub issues", prs: "PRs" },
  values: { start: ["Untriaged"], planned: "Planned", progress: "In progress", review: "In review", done: "Done", bugType: "Existing issue", newType: "Feature request", bugLabels: ["bug"], featureLabels: ["enhancement"] },
  requestLine: "Notion request", // an issue belongs to a request when a line in it says "Notion request: <its number or link>"
  // Merge updates only: its own switch. starts: also while the work goes on, before the merge. since: nothing merged before this time is written. unattended: these updates go
  // without a card; "merges" lets only a request with a merged PR go without one. done: "live" waits for the branch in live, "merged" is
  // Done when nothing of the request is open any more. live: repository -> { branch }, the branch that holds what is live.
  mergeUpdates: { on: false, starts: false, unattended: false, done: "live", since: "", live: {}, writeReleaseDate: "" },
  ownerEmpty: "skip",
  leaveAlone: [],
  holdTitles: [], // words: an issue with one in its title never gets a new request, since its title would become the topic
};
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
const str = (v, d) => (typeof v === "string" && v.trim() ? v.trim() : d);
const lc = (v) => String(v ?? "").trim().toLowerCase();
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function settings(cfg) {
  const n = obj(cfg?.notion), o = obj(n.sync), d = DEFAULTS;
  const num = (k, lo, hi) => { const v = Number(o[k]); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d[k]; };
  const own = { ...obj(n.owner), ...obj(o.owner) }, f = obj(o.fields), v = obj(o.values), mu = obj(o.mergeUpdates);
  const since = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(mu.since) ? Date.parse(mu.since) || 0 : 0, merge = mu.on === true, on = o.on === true || merge;
  const s = {
    on, write: on && o.write === true, ask: o.ask !== false,
    merge, starts: merge && mu.starts === true, unattended: merge && (mu.unattended === true || mu.unattended === "merges"), mergesOnly: mu.unattended === "merges", doneMerged: mu.done === "merged", writeReleaseDate: /^\d{4}-\d{2}-\d{2}$/.test(mu.writeReleaseDate??"") ? mu.writeReleaseDate : "", byAssignee: o.ownerEmpty === "assignee", since, requestLine: str(o.requestLine, d.requestLine),
    live: Object.fromEntries(Object.entries(obj(mu.live)).map(([k, x]) => [lc(k), str(obj(x).branch, "")]).filter(([, b]) => /^(?!.*\.\.)[\w./-]{1,200}$/.test(b))),
    everyMin: num("everyMin", 5, 1440), maxPages: num("maxPages", 1, 200), lookbackDays: num("lookbackDays", 7, 365), maxCalls: num("maxCalls", 20, 2000), leaveCalls: num("leaveCalls", 0, 5000), close: num("close", 0.2, 1),
    tokenFile: str(o.tokenFile, ""), tokenEnv: str(o.tokenEnv, d.tokenEnv), dataSource: pageId(o.dataSource),
    me: { notion: ids(String(own.notionUser ?? ""))[0] ?? "", github: lc(own.github) },
    repos: list(o.repos ?? n.repos).map(lc), docRepos: list(o.docRepos).map(lc), issuesSince: /^\d{4}-\d\d-\d\d$/.test(o.issuesSince) ? o.issuesSince : "",
    linkNames: Object.fromEntries(Object.entries(obj(o.linkNames)).map(([k, x]) => [lc(k), String(x).replace(/[[\]]/g, "")])), trunk: list(o.trunk),
    sources: str(o.sources, d.sources), holdTitles: list(o.holdTitles).map(lc), leaveAlone: list(o.leaveAlone ?? n.leaveAlone).map(pageId).filter(Boolean),
    fields: Object.fromEntries(Object.entries(d.fields).map(([k, x]) => [k, str(f[k], x)])),
    requireStableFields:o.requireStableFields===true, fieldBindings: Object.hasOwn(o,"fieldBindings") ? o.fieldBindings : null, fieldBindingFingerprint: String(o.fieldBindingFingerprint??""),
    values: Object.fromEntries(Object.entries(d.values).map(([k, x]) => [k, Array.isArray(x) ? (list(v[k]).length ? list(v[k]) : x) : str(v[k], x)])),
  };
  s.missing = [!s.dataSource && "dataSource", !s.me.notion && "owner.notionUser", !s.me.github && "owner.github", !s.repos.length && "repos", merge && !since && "mergeUpdates.since", mu.writeReleaseDate && (!s.writeReleaseDate || !merge || !s.fields.owner || !s.fields.release) && "mergeUpdates.writeReleaseDate, fields.owner and fields.release"].filter(Boolean);
  return s;
}

// ---- what a page names -------------------------------------------------------------------------------------------
// One GitHub issue or PR address. A link into it (a comment, a review, a file) is a citation, not a tie.
export function ghRef(u) {
  const m = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/(\d{1,7})\/?(?:\?[^#]*)?$/i.exec(String(u ?? "").trim());
  return m ? { key: `${m[1]}/${m[2]}`.toLowerCase() + "#" + +m[4], kind: m[3].toLowerCase() === "pull" ? "pr" : "issue" } : null;
}
export const keysOf = (urls) => [...new Set((urls ?? []).map((u) => ghRef(u)?.key).filter(Boolean))];
// Everything a link property says, however it is written: a link into the issue or PR (its files, a comment), a bare address,
// "owner/repo#12", or the link words with no link. bare: numbers that do not say which repository they mean.
export function fieldRefs(rich, s) {
  const refs = new Map(), bare = new Set(), add = (repo, n, kind) => refs.set(`${lc(repo)}#${+n}`, { key: `${lc(repo)}#${+n}`, kind });
  const words = new Map([...s.repos, ...s.docRepos].map((r) => [lc(s.linkNames[r] ?? r.split("/")[1]), r])), name = [...words.keys()].sort((a, b) => b.length - a.length).map(esc).join("|");
  const from = (t) => String(t ?? "").replace(/(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/(\d{1,7})(?!\d)[^\s]*/gi, (_, repo, kind, n) => { add(repo, n, lc(kind) === "pull" ? "pr" : "issue"); return " "; });
  let text = "";
  for (const x of rich ?? []) { const url = x.href ?? x.text?.link?.url; if (url) { from(url); text += "\n"; } else text += x.type === "text" ? x.text?.content ?? x.plain_text ?? "" : "\n"; }
  text = from(text).replace(/([\w-][\w.-]*\/[\w.-]+)#(\d{1,7})(?!\d)/g, (_, repo, n) => { add(repo, n, "issue"); return " "; });
  if (name) text = text.replace(new RegExp(`(?<![\\w-])(${name})(\\s+PR)?\\s*#(\\d{1,7})(?!\\d)`, "gi"), (_, w, pr, n) => { add(words.get(lc(w)), n, pr ? "pr" : "issue"); return " "; });
  for (const m of text.matchAll(/#(\d{1,7})(?!\d)/g)) bare.add(+m[1]);
  return { refs: [...refs.values()], bare: [...bare] };
}
// Does this PR take back that one: "Reverts #12" in its text, or "Revert" and its number in its title.
export function prReverts(pr, repo, n) {
  const ref = `(?:${lc(pr.repo) === lc(repo) ? "#|" : ""}${esc(repo)}#|https?://github\\.com/${esc(repo)}/(?:pull|issues)/)${n}(?!\\d)`;
  return new RegExp(`\\breverts?:?\\s+(?:PR\\s+)?${ref}`, "i").test(pr.body ?? "") || (/^\s*(\[[^\]]*\]\s*)*revert\b/i.test(pr.title ?? "") && new RegExp(`(?:^|[^\\w/.-])${ref}`, "i").test(pr.title));
}
// blocks: [{ type, text, links: [url] }] in page order. sources: what stands under the Sources heading, up to the next
// heading. all: every issue or PR the page links anywhere.
export function pageRefs(blocks, heading = DEFAULTS.sources) {
  const src = [], all = []; let inside = false;
  for (const b of blocks ?? []) {
    if (/^heading_/.test(b.type)) { inside = lc(b.text).replace(/:$/, "") === lc(heading); continue; }
    all.push(...(b.links ?? [])); if (inside) src.push(...(b.links ?? []));
  }
  return { sources: keysOf(src), all: keysOf(all) };
}
// The request numbers a GitHub issue names ("REQ-12"): those in its title, or the only one in its text.
export function requestRefs(issue, prefix) {
  if (!prefix) return [];
  const re = new RegExp(`(?<![\\w-])${esc(prefix)}-(\\d{1,7})(?!\\d)`, "gi");
  const find = (t) => [...new Set([...String(t ?? "").matchAll(re)].map((m) => +m[1]))];
  const title = find(issue?.title), body = find(issue?.body);
  return title.length ? title : body.length === 1 ? body : [];
}
// An issue's or PR's text without what is not said in it: hidden comments (a template's example) and code blocks.
const shown = (body) => String(body ?? "").replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/(^|\n) {0,3}(`{3,}|~{3,})[\s\S]*?(?:\n {0,3}\2|$)/g, "\n");
const LINE = "^[ \\t]*(?:#{1,6}[ \\t]+|[*+-][ \\t]+)?(?:\\[[ xX]\\][ \\t]+)?[*_]*"; // a heading, a list item or a task box may stand before the words; a quote may not
// The requests an issue says it belongs to, on a line of its own: "Notion request: [REQ-12](link)". A number anywhere else
// in the text is only a mention. Gives { refs: ["req-12"], pages: [id] }, or null.
export function requestLine(body, words = DEFAULTS.requestLine) {
  const refs = new Set(), pages = new Set();
  for (const m of shown(body).matchAll(new RegExp(`${LINE}${esc(words)}[*_]*[ \\t]*:(.*)$`, "gim"))) {
    const t = m[1].replace(/#[^)\s]*/g, "").replace(/([?&])v=[^&)\s]*/g, "$1"); // a view's id is not a page
    if (!/^[\s*_]*(?:[[(<]|https?:|[A-Z][A-Z0-9-]*-\d)/i.test(t)) continue; // "not REQ-12", "none"
    for (const u of t.matchAll(/[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}(?![0-9a-f])/gi)) pages.add(pageId(u[0]));
    for (const u of t.matchAll(/(?<![\w-])[A-Z][A-Z0-9-]*-\d{1,7}(?![\w-])/gi)) refs.add(lc(u[0]));
  }
  return refs.size || pages.size ? { refs: [...refs], pages: [...pages] } : null;
}
// An explicitly scoped release only permits the current rollup's sole verified owner, never an old assignee.
export function withinWriteScope(r,s){
 return !s.writeReleaseDate || !!r && r.release===s.writeReleaseDate && Array.isArray(r.owners) && r.owners.length===1 && r.owners[0]===s.me.notion;
}
// Exact request declarations can be used for links; a mention elsewhere in free-form text is not a write tie.
export function prRequestBinding(pr,s){
 const a=requestLine(pr.body,s.requestLine);
 const m=String(pr.title??"").match(/(?:\(|\[)([A-Z][A-Z0-9-]*-\d{1,7})(?:\)|\])\s*$/i);
 if(!a&&!m)return null;
 return {pages:[...(a?.pages??[])],refs:[...new Set([...(a?.refs??[]),...(m?[lc(m[1])]:[])])]};
}
// Whose request this is: null when it is the owner's to write, or { kind, why }.
export function notMine(r, s, what) {
  const me = s.me.notion, free = s.byAssignee && r.ownerless === true, read = !!s.fields.owner && !free, l = read ? r.owners : r.assignees;
  if (free && !!s.fields.owner && !l.length) return { kind: "unsure", why: `"${s.fields.owner}" and "${s.fields.assignee}" are both empty, so nothing is written` };
  if (read && !l?.length) return { kind: "unsure", why: `"${s.fields.owner}" is empty or could not be read, so nothing is written` };
  if (!l.some((a) => a !== me)) return null;
  return l.includes(me) ? { kind: "unsure", why: "someone else is on it in Notion too" } : { kind: "conflict", why: `your ${what}, but Notion names ${(read ? r.ownerNames : r.names) || "someone else"}` };
}
// Does this PR say it is for that issue: a closing word with its number, or its number in the title (not as a follow-up).
export function prNames(pr, repo, n) {
  const full = esc(repo), own = lc(pr.repo) === lc(repo) ? `#${n}|` : "";
  const num = `(?:${own}${full}#${n}|https?://github\\.com/${full}/issues/${n})(?!\\d)`;
  const title = /^\s*(\[[^\]]*\]\s*)*revert\b/i.test(pr.title ?? "") ? "" : String(pr.title ?? "").replace(/\b(?:follow[- ]?up (?:to|of|on)|after|see|like|from)\s+\S*#\d+/gi, "");
  return new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+${num}`, "i").test(pr.body ?? "") || new RegExp(`(?:^|[^\\w/.-])${num}`, "i").test(title);
}
// Every issue in these repositories that the PR says it is for, by prNames().
export function namedIssues(pr, repos) {
  const text = `${pr.title ?? ""}\n${pr.body ?? ""}`, out = new Set();
  for (const m of text.matchAll(/(?:https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)(\d{1,7})(?!\d)/gi)) {
    const repo = lc(m[1] ?? m[2] ?? pr.repo); if (repos.includes(repo) && prNames(pr, repo, +m[3])) out.add(`${repo}#${+m[3]}`);
  }
  return [...out];
}

// The issues an open PR is one part of: a line of its text that starts with "Part of #12".
export function partOf(pr, repos) {
  const out = new Set();
  for (const m of shown(pr.body).matchAll(new RegExp(`${LINE}part of[*_]*:?[*_]*[ \\t]+\\[?(?:https?://github\\.com/([\\w.-]+/[\\w.-]+)/issues/|([\\w.-]+/[\\w.-]+)?#)(\\d{1,7})(?!\\d)`, "gim"))) {
    const repo = lc(m[1] ?? m[2] ?? pr.repo); if (repos.includes(repo)) out.add(`${repo}#${+m[3]}`);
  }
  return [...out];
}

// A numbered part of the work, with no closing word for the issue: it shows the work going on and never finishes it.
export const isPart = (pr) => /\bpart\s+\d+\b/i.test(pr.title ?? "") && !/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+\S*#\d+/i.test(pr.body ?? "");

// ---- how far one issue is ----------------------------------------------------------------------------------------
// item: { key, state, reason, reopenedAt, working, prs: [{ key, url, state: open|merged|closed, mergedAt, parked }] }
// parked: merged into another PR's branch that has not reached the trunk itself. Merged is Done, live or not.
export function stageOf(item) {
  const all = item.prs ?? [], open = all.filter((p) => p.state === "open"), num = (p) => p.key.split("#")[1];
  const merged = all.filter((p) => p.state === "merged" && !(item.reopenedAt && Date.parse(p.mergedAt) <= Date.parse(item.reopenedAt)));
  if (item.state === "closed" && item.reason && item.reason !== "completed") return { stage: "dropped", why: "closed as not planned" };
  if (open.length) return { stage: "progress", why: `PR ${num(open[0])} is open` };
  if (item.working) return { stage: "progress", why: "the builder is working on it" };
  const parked = merged.find((p) => p.parked), landed = merged.filter((p) => !p.parked && (!p.side || (p.part && item.state === "closed"))); // side: a documents PR on a code issue, or one numbered part
  if (parked) return { stage: "progress", why: `PR ${num(parked)} merged into another PR's branch` };
  if (landed.length) return { stage: "done", why: `PR ${landed.map(num).join(", ")} is merged${item.state === "closed" ? "" : ", the issue is still open"}` };
  const part = merged.find((p) => p.part);
  if (part) return { stage: "progress", why: `PR ${num(part)} is merged, one part of the work` };
  if (item.state === "closed") return { stage: "unknown", why: "closed, with no PR Pitwall can tie to it" };
  if (item.reopenedAt) return { stage: "progress", why: "the issue was reopened" };
  const shut = all.find((p) => p.state === "closed");
  if (shut) return { stage: "progress", why: `PR ${num(shut)} was closed without merging` };
  return { stage: "none", why: "not picked up yet" };
}
// The request's status from all its issues. others: issues it names that are still open and not the owner's.
export function statusOf(items, others, values) {
  const st = items.map((i) => ({ i, ...stageOf(i) })).filter((x) => x.stage !== "dropped");
  const why = st.map((x) => `issue ${x.i.key.split("#")[1]}: ${x.why}`).join("; "), known = st.filter((x) => x.stage !== "unknown");
  if (!known.length) return { want: null, why: why || "closed as not planned" };
  if (known.some((x) => x.stage === "progress")) return { want: values.progress, why };
  if (known.every((x) => x.stage === "none")) return { want: values.planned, why };
  if (known.some((x) => x.stage === "none")) return { want: values.progress, why };
  if (others.length) return { want: values.progress, why: `${why}; still open for someone else: ${others.map((k) => k.split("/").pop()).join(", ")}` };
  return known.length === st.length ? { want: values.done, why } : { want: null, why };
}

// ---- links -------------------------------------------------------------------------------------------------------
export const linkName = (s, key, pr) => { const [repo, n] = key.split("#"); return `${s.linkNames[repo] ?? repo.split("/")[1]}${pr ? " PR" : ""} #${n}`; };
const links = (s, items, pr) => [...new Map(items.map((x) => [x.key, { key: x.key, url: x.url, name: linkName(s, x.key, pr) }])).values()].sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }));
const prsOf = (items) => items.flatMap((i) => i.prs ?? []).filter((p) => p.state !== "closed");
export const topicOf = (title) => String(title ?? "").replace(/^\s*(\[[^\]]*\]\s*)+/, "").replace(/(\s*\((?:[^()]*#\d+|PR\s*\d+)[^()]*\))+\s*$/i, "").trim();
const typeOf = (i, s) => { const has = (l) => (i.labels ?? []).some((x) => l.map(lc).includes(lc(x))); return has(s.values.featureLabels) ? s.values.newType : has(s.values.bugLabels) || i.doc ? s.values.bugType : s.values.newType; };

// ---- the parts of a plan both kinds share ---------------------------------------------------------------------------
const order = (s) => [...s.values.start, s.values.planned, s.values.progress, s.values.review, s.values.done].map(lc);
// strict: never moved back, not even when the owner gave the request back to Pitwall.
function statusStep(base, cur, want, why, was, s, strict = false) {
  const rank = (x) => order(s).indexOf(lc(x)), back = cur && (rank(cur) < 0 || rank(want) < rank(cur)), diff = (w, extra) => base.diffs.push({ field: "status", has: cur || "empty", says: want, why: w, ...extra });
  if (!want) return;
  if (lc(cur) === lc(want)) { base.agreed = cur; return; }
  if (strict && back) diff(`A status is never moved back. GitHub: ${why}`, { byHand: true });
  else if (!was.take && was.status && lc(cur) !== lc(was.status)) diff(`A person changed it. GitHub: ${why}`);
  else if (!was.take && back) diff(`A status is never moved back. GitHub: ${why}`);
  else base.changes.push({ field: "status", from: cur, to: want, why });
}
function linkStep(base, field, have, all, was, bare = []) {
  const add = [], lost = [];
  for (const l of all) if (!have.includes(l.key)) (!was.take && was.links?.includes(l.key) ? lost : add).push(l);
  if (lost.length) base.diffs.push({ field, has: "no link", says: lost.map((l) => l.name).join(", "), why: "A person removed it" });
  const doubt = add.filter((l) => bare.includes(+l.key.split("#")[1])), sure = add.filter((l) => !doubt.includes(l));
  if (doubt.length) base.diffs.push({ field, has: doubt.map((l) => `#${l.key.split("#")[1]}`).join(", ") + ", with no repository", says: doubt.map((l) => l.name).join(", "), why: "It may be the same one, so add it by hand", byHand: true });
  if (sure.length) base.changes.push({ field, from: "", to: sure, why: "" });
}
const listId = (key, about) => hash(key) + hash([key, about]) + hash([key, "request"]).slice(0, 8);

// ---- the whole list ----------------------------------------------------------------------------------------------
// issues: the owner's issues with their PRs, and `body`. An issue with `unread: true` holds its request back.
// rows: { id, url, ref, n, title, status, assignees, issueKeys, prKeys, page: pageRefs() or null when not read }
// open: the keys of open issues that are not the owner's. led: { rows: { id: {...} }, made: { issue key: page id } }
// Gives [{ id, kind: create|update|same|unsure|conflict, title, url, ref, issues, changes, diffs, why }].
export function planSync({ issues, rows, open = new Set(), led = {}, prefix = "" }, s) {
  const out = [], byRow = new Map(), me = s.me.notion, unread = rows.some((r) => !r.page);
  const named = (r) => r.ref || `"${r.title}"`, several = (l) => l.map(named).join(", ");
  const side = (kind, i, why, extra = {}) => out.push({ id: listId(i.key, "new"), kind, title: i.title, url: i.url, ref: "", issues: [i.key], changes: [], diffs: [], why, ...extra });
  const put = (r, i) => byRow.set(r.id, [...(byRow.get(r.id) ?? []), i]);
  for (const i of [...issues].sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }))) {
    if (i.unread) { for (const r of rows) if (r.issueKeys.includes(i.key) || r.page?.sources.includes(i.key)) put(r, i); continue; }
    const dropped = stageOf(i).stage === "dropped";
    let hit = rows.filter((r) => r.issueKeys.includes(i.key));
    if (!hit.length) hit = rows.filter((r) => r.page?.sources.includes(i.key));
    if (!hit.length) { const nos = requestRefs(i, prefix); hit = rows.filter((r) => nos.includes(r.n)); }
    if (hit.length === 1) { put(hit[0], i); continue; }
    if (hit.length > 1) { if (!dropped) side("unsure", i, `more than one request names it: ${several(hit)}`); continue; }
    if (dropped) continue;
    const made = led.made?.[i.key];
    const mention = rows.filter((r) => r.page?.all.includes(i.key)), close = rows.filter((r) => similar(r.title, topicOf(i.title)) >= s.close);
    const st = statusOf([i], [], s.values);
    const create = { topic: topicOf(i.title), type: typeOf(i, s), status: st.want, assignee: me, issues: links(s, [i]), prs: links(s, prsOf([i]), true) };
    if (s.holdTitles.some((w) => lc(i.title).includes(w))) side("unsure", i, "its title has a word you hold back");
    else if (made !== undefined) side("unsure", i, made ? "Pitwall made a request for it, and that request no longer names it" : "a request may already have been made for it; the answer was lost");
    else if (mention.length) side("unsure", i, `${several(mention)} mentions it outside ${s.sources}, so it may belong there`);
    else if (close.length) side("unsure", i, `${several(close.slice(0, 3))} has a close topic, so it may be the same thing`);
    else if (unread) side("unsure", i, "not every request page has been read yet", { waiting: true });
    else if (!st.want) side("unsure", i, st.why);
    else side("create", i, st.why, { changes: [{ field: "create", from: "", to: create, why: st.why }] });
  }
  for (const r of rows) {
    const items = byRow.get(r.id); if (!items || s.leaveAlone.includes(r.id) || items.some((i) => i.unread)) continue;
    const base = { id: r.id, title: r.title || "(no topic)", url: r.url, ref: r.ref, issues: items.map((i) => i.key), changes: [], diffs: [] };
    if (!r.page) { out.push({ ...base, kind: "unsure", why: "its page has not been read, so what it names is not all known" }); continue; }
    const mine = r.assignees.includes(me), no = notMine(r, s, "issue") ?? notMine(r, { ...s, fields: { ...s.fields, owner: "" } }, "issue"); // this one can also set the assignee, so that must be free too
    if (no) { out.push({ ...base, ...no }); continue; }
    const others = [...new Set([...r.issueKeys, ...(r.page?.sources ?? [])])].filter((k) => open.has(k) && !base.issues.includes(k));
    const { want, why } = statusOf(items, others, s.values), was = led.rows?.[r.id] ?? {}, cur = r.status ?? "";
    const diff = (field, has, says, w) => base.diffs.push({ field, has, says, why: w });
    statusStep(base, cur, want, why, was, s);
    if (!mine) {
      if (was.assignee && !was.take) diff("assignee", "empty", "you", "A person took your name off");
      else base.changes.push({ field: "assignee", from: "", to: me, why: "the issue is assigned to you" });
    }
    linkStep(base, "issues", r.issueKeys, links(s, items), was);
    linkStep(base, "prs", r.prKeys, links(s, prsOf(items), true), was);
    out.push({ ...base, why, kind: base.changes.length ? "update" : "same" });
  }
  return out;
}

// ---- merge updates only -------------------------------------------------------------------------------------------
// It starts from the owner's merged PRs, and ties by the two link properties alone: no page text, request number or topic.
// prs: [{ key, url, title, mine, mergedAt, issues: [{ key, url, title, mine }] }], the issues each PR closes or names in its
// title. The requests named by the PR and by each of these issues are counted together: exactly one is updated. With none, or
// more than one, nothing is written and the PR is listed, unless they all name it in the same way (see below). Somebody else's issue counts for the doubt, never for the tie.
// With `starts` on: a PR with `open: true` counts too, and so does each of `begun`, the owner's open issues ({ key, url, title,
// mine, asks: requestLine(), working }): one the builder works on, or one that names its request and is not linked there yet.
// part: the PR is only "Part of" its issues, and one of them may be a large issue over many requests, so an issue's own link
// goes only to a request that this issue itself names or stands in.
export function matchMerges(prs, rows, s, begun = []) {
  const hits = new Map(), listed = new Map(), names = (r, k) => (r.said ?? [...r.issueKeys, ...r.prKeys]).includes(k), named = (l) => l.map((r) => r.ref || `"${r.title}"`).join(", ");
  const list = (p, why) => listed.set(p.key, { id: listId(p.key, "merge"), kind: "unsure", title: p.title, url: p.url, ref: "", issues: [], changes: [], diffs: [], why });
  const said = (r, i) => { const a = i.asks ?? requestLine(i.body, s.requestLine); return !!a && (a.pages.includes(r.id) || (!!r.ref && a.refs.includes(lc(r.ref)))); };
  const linked = (xs) => rows.filter((r) => xs.some((x) => names(r, x.key))), asked = (xs) => (s.starts ? rows.filter((r) => xs.some((x) => x.mine && said(r, x))) : []);
  const hit = (r) => { if (!hits.has(r.id)) hits.set(r.id, { prs: [], issues: [], also: [], begun: [], going: [], merged: false }); return hits.get(r.id); };
  for (const p of [...prs].sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }))) {
    if (!p.mine || !(p.open ? s.starts : s.since && Date.parse(p.mergedAt) >= s.since)) continue;
    const own = p.issues.filter((i) => i.mine), by = linked([p, ...p.issues]), more = [...new Set([...asked(own), ...rows.filter(r=>said(r,p))])], all = [...new Set([...by, ...more])], r = all[0];
    // One PR for several requests is no doubt when all of them say so in the same way: each links this very PR, or the request line
    // of an issue it is for names them all. When a link and a line disagree, or only an issue ties them, it is listed.
    // An issue of the owner's that the PR is for and none of them names: no link of it is written, but its state counts (also).
    const alike = all.every((x) => names(x, p.key)) || own.some((i) => { const l = asked([i]); return all.every((x) => l.includes(x)); });
    if (all.length > 1 && alike) for (const x of all) { const h = hit(x); h.prs.push(p); h.also.push(...own.filter((i) => !all.some((y) => names(y, i.key) || said(y, i)))); h.issues.push(...own.filter((i) => names(x, i.key) || said(x, i))); if (p.open) h.going.push(`PR ${p.key.split("#")[1]} is open`); else h.merged = true; }
    else if (all.length > 1) list(p, `more than one request names this PR or an issue it closes: ${named(all)}`);
    else if (!r || (![p, ...own].some((x) => names(r, x.key)) && !more.includes(r))) { if (!p.open) list(p, "merged, and no request names it or an issue of yours it closes"); }
    else { const h = hit(r); h.prs.push(p); h.issues.push(...(p.part ? own.filter((i) => names(r, i.key) || said(r, i)) : own)); if (p.open) h.going.push(`PR ${p.key.split("#")[1]} is open`); else h.merged = true; }
  }
  for (const i of s.starts ? begun : []) {
    const by = linked([i]); if (!i.mine || (!i.working && by.length && asked([i]).every((x) => by.includes(x)))) continue;
    const all = [...new Set([...by, ...asked([i])])]; if (!all.length) continue;
    const line = asked([i]);
    if (all.length > 1 && !all.every((x) => line.includes(x))) { list(i, `more than one request names this issue: ${named(all)}`); continue; }
    for (const x of all) { const h = hit(x); h.issues.push(i); h.begun.push(i.key); if (i.working) h.going.push(`the builder is working on issue ${i.key.split("#")[1]}`); }
  }
  return { hits, listed: [...listed.values()] };
}
// How far a request's work is. work: { issues: [{ key, state, reason, prs }], prs: [{ key, state, parked, live }] }, everything
// the request names and the PRs of its issues, whoever's they are. live: true, false, or null when its repository has no rule.
export function mergeStage(work, s) {
  const num = (l) => l.map((x) => x.key.split("#")[1]).join(", "), V = s.values;
  const issues = work.issues.filter((i) => !(i.state === "closed" && i.reason && i.reason !== "completed")), openI = issues.filter((i) => i.state === "open");
  const openP = work.prs.filter((p) => p.state === "open" || (p.state === "merged" && p.parked)), merged = work.prs.filter((p) => p.state === "merged");
  const back = [...work.issues, ...work.prs].filter((x) => x.revertedBy).map((x) => `PR ${x.revertedBy.split("#")[1]} takes back work of ${x.key.split("#")[1]}`);
  if (back.length) return { want: null, doubt: `${[...new Set(back)].join("; ")}, so look at it yourself` };
  if (openI.length || openP.length) return { want: V.progress, why: [openI.length && `issue ${num(openI)} is open`, openP.length && `PR ${num(openP)} is not on the main branch yet`].filter(Boolean).join("; ") };
  if (!merged.length) return { want: null, why: "nothing is merged" };
  if (s.doneMerged) {
    const unproved=issues.filter(i=>i.state!=="closed"||i.reason!=="completed"||!(i.prs??[]).some(p=>p.state==="merged"&&!p.parked&&!p.side&&!p.part));
    if (issues.length&&!unproved.length) return { want: V.done, why: `PR ${num(merged)} is merged and issue ${num(issues)} is closed` };
    return { want: V.review, why: `PR ${num(merged)} is merged, but ${unproved.length?"issue "+num(unproved)+" lacks completed, landed implementation evidence":"no closed issue says that this was all of it"}` };
  }
  const noRule = [...new Set(merged.filter((p) => p.live === null).map((p) => p.key.split("#")[0]))], wait = merged.filter((p) => p.live === false), untied = issues.filter((i) => !(i.prs ?? []).some((p) => p.state === "merged"));
  if (!noRule.length && !wait.length && !untied.length) return { want: V.done, why: `PR ${num(merged)} is live` };
  return { want: V.review, noRule, why: [`PR ${num(merged)} is merged`, wait.length && `PR ${num(wait)} is not live yet`, untied.length && `issue ${num(untied)} is closed with no PR Pitwall can tie to it`, noRule.length && `no live rule for ${noRule.join(", ")}`].filter(Boolean).join("; ") };
}
// Before any merge: In progress once a build or an open PR is there. Never for an open issue alone, and never back.
function startStage(h, cur, s) {
  const rank = (x) => order(s).indexOf(lc(x)), why = h.going.join("; ") || "an issue of yours says it belongs to this request";
  return { want: h.going.length && !(cur && (rank(cur) < 0 || rank(cur) > rank(s.values.progress))) ? s.values.progress : null, why };
}
// match: matchMerges(). work: request id -> its work; a request whose work could not be read is left out.
export function planMerges({ match, rows, work, led = {} }, s) {
  const out = [...match.listed];
  for (const r of rows) {
    const h = match.hits.get(r.id); if (!h || s.leaveAlone.includes(r.id) || !withinWriteScope(r,s)) continue;
    const base = { id: r.id, title: r.title || "(no topic)", url: r.url, ref: r.ref, issues: [...new Set(h.issues.map((i) => i.key))], via: h.prs.map((p) => p.key), begun: h.begun, merged: h.merged, changes: [], diffs: [] }, was = led.rows?.[r.id] ?? {}, have = r.said ?? [...r.issueKeys, ...r.prKeys], cur = r.status ?? "";
    const no = notMine(r, s, h.prs.length ? "PR" : "issue"); if (no) { out.push({ ...base, ...no }); continue; }
    const w = work.get(r.id); if (h.merged && !w) continue;
    const st = lc(cur) === lc(s.values.done) ? { want: cur, why: "Done in Notion" } : h.merged ? mergeStage(w, s) : startStage(h, cur, s);
    const odd = r.bare ?? []; // "#12" with no repository: nobody can say whether it is closed
    if (s.doneMerged && h.merged && odd.length && lc(st.want) === lc(s.values.done) && lc(cur) !== lc(s.values.done)) st.doubt = `it names #${odd.join(", #")} without a repository, so it is not sure that all of it is done`;
    if (st.doubt) { out.push({ ...base, kind: "unsure", why: st.doubt }); continue; }
    linkStep(base, "issues", have, links(s, h.issues), was, r.bare);
    linkStep(base, "prs", have, links(s, h.prs, true), was, r.bare);
    statusStep(base, cur, st.want, st.why, was, s, true);
    out.push({ ...base, why: st.why, kind: base.changes.length ? "update" : "same" });
    if (st.noRule?.length) out.push({ ...base, id: listId(r.id, "live"), kind: "unsure", changes: [], diffs: [], why: `all merged, and it stays ${s.values.review}: no live rule for ${st.noRule.join(", ")}` });
  }
  return out;
}

// ---- cards, and what is remembered after a write ------------------------------------------------------------------
// The words of one change, old value and new value, as the card, the log and the list show them.
export function line(c, s) {
  const F = s.fields, names = (l) => l.map((x) => x.name).join(", ");
  if (c.field === "create") return `New request "${c.to.topic}" (${c.to.type}): ${F.status} ${c.to.status}, ${F.assignee} you, ${F.issues} ${names(c.to.issues)}${c.to.prs.length ? `, ${F.prs} ${names(c.to.prs)}` : ""}`;
  if (c.field === "issues" || c.field === "prs") return `${F[c.field]}: add ${names(c.to)}`;
  return `${F[c.field]}: ${c.from || "empty"} → ${c.field === "assignee" ? "you" : c.to}`;
}
// The same change is the same card, however often GitHub says it.
export const cardHash = (id, changes) => hash({ id, changes: changes.map(({ field, from, to }) => ({ field, from, to })) });
// Without a card only when the owner turned asking off, and only for a request whose status Pitwall has written before. In
// "merge updates only": when `unattended` is on ("merges": and a PR of the request is merged), and only links and the status; `ask` has no say there, nor it here.
// What that mode wrote (byMerge) is no yes to the full comparison: the next write of that one asks first.
const MERGE_FIELDS = ["status", "issues", "prs"];
export const onlyMerge = (changes) => changes.every((c) => MERGE_FIELDS.includes(c.field));
export const mayAuto = (entry, was, s) => s.merge ? s.unattended && (!s.mergesOnly || entry.merged === true) && !was?.ask && onlyMerge(entry.changes) && !(s.writeReleaseDate&&entry.changes.some(c=>c.field==="status"&&lc(c.to)===lc(s.values.done))) : !s.ask && !!was?.status && !was.byMerge && !was.ask && !entry.changes.some((c) => c.field === "create" || c.field === "assignee");
export function wrote(was, changes, merge = false) {
  const l = structuredClone(was ?? {}); delete l.take;
  if (merge) l.byMerge = true; else if (changes.some((c) => c.field === "status")) delete l.byMerge;
  for (const c of changes) {
    if (c.field === "status") l.status = c.to;
    if (c.field === "assignee") l.assignee = true;
    if (c.field === "issues" || c.field === "prs") l.links = [...new Set([...(l.links ?? []), ...c.to.map((p) => p.key)])];
  }
  return l;
}
export function undone(was, changes) {
  const l = structuredClone(was ?? {});
  l.ask = true; // after an undo this request always asks
  for (const c of changes) {
    if (c.field === "status") delete l.status;
    if (c.field === "assignee") delete l.assignee;
    if (c.field === "issues" || c.field === "prs") l.links = (l.links ?? []).filter((k) => !c.to.some((p) => p.key === k));
  }
  return l;
}

// Read-only badges derived from explicit, typed GitHub references. Never infer from number alone.
export function requestTags(rows,s) {
  const maps={issues:{},prs:{},byRef:{}},seen=new Map(),ambiguous=new Set(),refIds=new Map();
  for(const r of rows??[]) {
    if(r.gone||!r.ref)continue;
    const tag={ref:r.ref,title:r.title,status:r.status,url:r.url,mine:s.fields.owner ? !notMine(r,s,"request") : (r.assignees??[]).includes(s.me.notion),releaseDate:/^\d{4}-\d{2}-\d{2}$/.test(r.release??"")?r.release:""};
    const id=r.ref.toUpperCase();
    if(refIds.has(id)&&refIds.get(id)!==r.id){delete maps.byRef[id];refIds.set(id,null)}
    else if(!refIds.has(id)){refIds.set(id,r.id);maps.byRef[id]=tag;}
    for(const ref of r.refs??[]) {
      if(!/^[\w.-]+\/[\w.-]+#\d+$/.test(ref.key)||!["pr","issue"].includes(ref.kind))continue;
      const bucket=ref.kind==="pr"?"prs":"issues",key=ref.key.toLowerCase(),id=bucket+":"+key;
      if(seen.has(id)&&seen.get(id)!==r.id)ambiguous.add(id);
      if(!ambiguous.has(id)){seen.set(id,r.id);maps[bucket][key]=tag;}
      else delete maps[bucket][key];
    }
  }
  return maps;
}

// A PR can name a Notion request before the request links back. Only exact, unique
// known request IDs count, never similar titles or bare numbers.
export function tagNamedPRs(tags,prs) {
  for(const p of prs??[]) {
    if(!/^[\w.-]+\/[\w.-]+$/.test(p.repo??"")||!Number.isSafeInteger(p.number))continue;
    const k=p.repo.toLowerCase()+"#"+p.number;
    if(tags.prs[k])continue;
    const txt=String(p.title??"")+"\n"+String(p.body??"");
    const refs=[...new Set([...txt.matchAll(/(?<![\w-])[A-Z][A-Z0-9-]*-\d+(?![\w-])/gi)].map(m=>m[0].toUpperCase()).filter(m=>tags.byRef[m]))];
    if(refs.length===1)tags.prs[k]=tags.byRef[refs[0]];
  }
  return tags;
}
