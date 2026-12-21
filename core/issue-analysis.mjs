// Issue analysis, the parts with no GitHub and no model in them (2026-12-21). A brain's runner fetches the issues, asks a
// read-only model and answers the panel's analysis-list, analysis-get and analysis-redo with these shapes.
//
// 1. Screen: which open issues matter to you and why. No model. Ownership comes from your team table (a markdown table
//    "| Name | login | Owns |") and an optional label map ("payments -> `Payment Module`"), never from this file.
//    Each issue gets one group, by a fixed order, and keeps every reason for the "why it's shown" line:
//      direct  assigned to you or opened by you
//      action  it mentions you (a question, a review or a decision for you)
//      module  it carries a label or names an area you own, or depends on one in its text
//      aware   it links to or is linked from one of your open issues or PRs
// 2. Records: one JSON file per issue, keyed "<repo key>#<n>", with the latest analysis and the history of earlier ones.
// 3. The checks on a model's answer: a quote must stand in a file, and money, live data or migrations are never
//    "technical only". When unsure it escalates.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const GROUPS = ["direct", "action", "module", "aware"];
export const GROUP_NAMES = { direct: "Your responsibility", action: "Needs your action", module: "Touches your areas", aware: "For awareness" };
export const CLASSES = ["technical", "business", "product", "high-risk", "unclear"];
const H = 3600_000;
const clean = (v, n) => String(v ?? "").replace(/[\u2014\u2013]/g, ",").replace(/\s+/g, " ").replace(/ ,/g, ",").trim().slice(0, n);
export const stem = (w) => String(w).toLowerCase().replace(/(ies)$/, "y").replace(/([^s])s$/, "$1");
const words = (s) => String(s).toLowerCase().match(/[a-z0-9]+/g) ?? [];
const stemmed = (s) => ` ${words(s).map(stem).join(" ")} `;
// A phrase stands in a text when its stemmed words appear together, on word boundaries.
export const hasPhrase = (text, phrase) => { const p = words(phrase).map(stem).join(" "); return !!p && stemmed(text).includes(` ${p} `); };

// ---- ownership --------------------------------------------------------------------------------------------------
export function parseTeam(md) {
  const rows = [];
  for (const l of String(md).split(/\r?\n/)) {
    const c = l.split("|").map((x) => x.trim());
    if (c.length < 5 || !/^[A-Za-z0-9-]{1,39}$/.test(c[2]) || /^-+$/.test(c[2]) || c[2].toLowerCase() === "github") continue;
    rows.push({ name: c[1].replace(/\*/g, "").replace(/\(the user\)/i, "").trim(), login: c[2], owns: c[3] });
  }
  return rows;
}
// "payments -> `Payment Module`, login and sessions -> `Login Module`" (an arrow or "->").
export function parseLabelMap(md) {
  const m = {};
  for (const x of String(md).matchAll(/([a-z][a-z ]{1,40}?)\s*(?:\u2192|->)\s*`([^`]{2,40})`/gi)) m[x[2]] = x[1].trim().replace(/^(?:and|or)\s+/i, "");
  return m;
}
const STOP = /\b(with|from|shared|taking|gradually|too|assignee|everything|only|any|held|decisions?|see below|no longer|go to|backend issue)\b/i;
const TAIL = /\s+(app|frontend|integration|module|backend|pieces?)$/i;
// The areas a person's "Owns" cell names, and the ones it keeps out ("except the PayPal integration").
export function areasOf(owns) {
  const text = String(owns).replace(/\d{4}-\d{2}-\d{2}/g, " ");
  const except = [...text.matchAll(/\bexcept (?:the )?([A-Za-z][A-Za-z ]{1,40}?)(?=[,;.)]|\s+incl\b|$)/gi)].map((x) => x[1].replace(TAIL, "").trim().toLowerCase());
  const keys = new Set();
  // Inside brackets a cell explains its area ("marketplace app (buyer and dealer frontend)"): one word there is too broad.
  let depth = 0;
  for (const part of text.replace(/\bexcept (?:the )?[A-Za-z][A-Za-z ]{1,40}?(?=[,;.)]|\s+incl\b|$)/gi, " ").split(/([()])/)) {
    if (part === "(") { depth++; continue; } if (part === ")") { depth = Math.max(0, depth - 1); continue; }
    for (let p of part.split(/[,;]|\band\b|\bincl\.?|\bin \w+ only\b/i)) {
      p = p.trim().replace(/^(the|its|their|in)\s+/i, "").replace(TAIL, "").trim();
      if (!p || STOP.test(p) || p.length < 3 || words(p).length > 3 || (depth > 0 && words(p).length < 2)) continue;
      keys.add(p.toLowerCase());
    }
  }
  return { keys: [...keys], except };
}
// Which logins own a label: the label map's words (else the label minus " Module") equal one of the areas their Owns
// cell names. Only whole areas count, so "Frontend" or "Platform" never matches a word inside a longer phrase.
export function labelOwners(label, team, labelMap = {}) {
  const parts = String(labelMap[label] ?? String(label).replace(/\s+module$/i, "")).split(/\band\b/i).map((p) => words(p).map(stem).join(" ")).filter(Boolean);
  return team.filter((r) => areasOf(r.owns).keys.some((k) => parts.includes(words(k).map(stem).join(" ")))).map((r) => r.login);
}

// ---- references -------------------------------------------------------------------------------------------------
// "owner/repo#12", "repo#12", ".../owner/repo/issues/12" and a bare "#12" (same repo). Returns "owner/repo#n" keys.
export function refsIn(text, here, repos) {
  const out = new Set(), byName = Object.fromEntries(repos.map((r) => [r.split("/")[1].toLowerCase(), r]));
  for (const m of String(text ?? "").matchAll(/(?:github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/|([\w.-]+\/[\w.-]+)#|\b([\w.-]+)#|(?<![\w/&])#)(\d{1,6})\b/g)) {
    const full = m[1] ?? m[2] ?? (m[3] ? byName[m[3].toLowerCase()] : here);
    if (full && repos.some((r) => r.toLowerCase() === full.toLowerCase())) out.add(`${repos.find((r) => r.toLowerCase() === full.toLowerCase())}#${m[4]}`);
  }
  return [...out];
}

// ---- screen -----------------------------------------------------------------------------------------------------
// issues: [{ repo, number, title, body, labels: [name], assignees: [login], author, createdAt, updatedAt, url }]
// mine:   { items: Set("owner/repo#n") of your open issues and PRs, prRefs: Map("owner/repo#n" -> "PR owner/repo#m") }
// mentioned: Set("owner/repo#n") that mention you in the body or a comment
export function screen({ me, team, labelMap = {}, issues, mine = { items: new Set(), prRefs: new Map() }, mentioned = new Set(), repos, prefix = "" }) {
  const self = team.find((r) => r.login.toLowerCase() === me.toLowerCase());
  const { keys, except } = self ? areasOf(self.owns) : { keys: [], except: [] };
  const lc = me.toLowerCase(), out = [];
  for (const x of issues) {
    const id = `${x.repo}#${x.number}`, why = [], text = `${x.title}\n${x.body ?? ""}`;
    const excluded = except.find((e) => hasPhrase(text, e) || (x.labels ?? []).some((l) => hasPhrase(l, e)));
    let group = null;
    const at = (g, w) => { why.push(w); if (!group || GROUPS.indexOf(g) < GROUPS.indexOf(group)) group = g; };
    if ((x.assignees ?? []).some((a) => a.toLowerCase() === lc)) at("direct", "assigned to you");
    if (String(x.author ?? "").toLowerCase() === lc) at("direct", "you opened it");
    if (mentioned.has(id) || new RegExp(`@${me}(?![\\w-])`, "i").test(text)) at("action", "it mentions you");
    if (!excluded) {
      for (const l of x.labels ?? []) if (labelOwners(l, team, labelMap).some((o) => o.toLowerCase() === lc)) at("module", `labelled ${l}`);
      const inTitle = keys.find((k) => hasPhrase(x.title, k));
      if (inTitle) at("module", `the title names ${inTitle}`);
      else { const inBody = keys.find((k) => hasPhrase(x.body ?? "", k)); if (inBody) at("module", `depends on ${inBody} (named in the text)`); }
    } else if (why.length === 0) why.push(`about ${excluded}, which is not yours`);
    for (const r of refsIn(x.body, x.repo, repos)) if (mine.items.has(r) && r !== id) { at("aware", `links to your ${keyOf(r.split("#")[0], r.split("#")[1], prefix).replace("#", " ")}`); break; }
    const pr = mine.prRefs.get(id); if (pr) at("aware", `your ${pr} names it`);
    if (group) out.push({ id, key: keyOf(x.repo, x.number, prefix), repo: x.repo, n: x.number, title: clean(x.title, 160), url: x.url, group, why: [...new Set(why)], createdAt: x.createdAt, updatedAt: x.updatedAt, labels: x.labels ?? [], assignees: x.assignees ?? [], author: x.author ?? null });
  }
  return out.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}
export const countsOf = (rows) => Object.fromEntries(GROUPS.map((g) => [g, rows.filter((r) => r.group === g).length]));

// ---- records ----------------------------------------------------------------------------------------------------
// "<repo name>#<n>"; a shared start of your repository names ("acme-") can be left out with prefix.
export const keyOf = (repo, n, prefix = "") => { const name = String(repo).split("/")[1]; return `${prefix && name.startsWith(prefix) && name.length > prefix.length ? name.slice(prefix.length) : name}#${n}`; };
export const validKey = (k) => typeof k === "string" && /^[a-z0-9][\w.-]{0,60}#[1-9]\d{0,6}$/i.test(k);
const fileOf = (dir, key) => join(dir, `${key.replace("#", "-")}.json`);
export function readRecord(dir, key) { try { return JSON.parse(readFileSync(fileOf(dir, key), "utf8")); } catch { return null; } }
export function allRecords(dir) {
  try { return readdirSync(dir).filter((f) => /^[\w.-]+-\d+\.json$/.test(f)).map((f) => { try { return JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { return null; } }).filter((r) => r?.key); } catch { return []; }
}
// A new analysis goes on top; the one it replaces moves into history with the reason it was redone. History keeps 20.
export function saveAnalysis(dir, row, analysis, reason) {
  mkdirSync(dir, { recursive: true });
  const old = readRecord(dir, row.key);
  const hist = old?.current ? [{ at: old.current.at, reason: old.current.reason ?? null, class: old.current.class, summary: old.current.summary, actions: old.current.actions, blockers: old.current.blockers, inputs: old.current.inputs, by: old.current.by }, ...(old.history ?? [])].slice(0, 20) : (old?.history ?? []);
  const rec = { key: row.key, repo: row.repo, n: row.n, title: row.title, url: row.url, group: row.group, why: row.why, current: { ...analysis, reason }, history: hist };
  const f = fileOf(dir, row.key); writeFileSync(f + ".tmp", JSON.stringify(rec, null, 1)); renameSync(f + ".tmp", f);
  return rec;
}
// Why an issue should be analysed (again), or null. Docs or code moving on their own never re-runs it (they move many
// times a day); only the issue, what it links, a quoted file changing, or your Re-analyze click does.
export function needsRun(rec, now, { quotedChanged = false, asked = false } = {}) {
  if (asked) return "you asked for it";
  if (!rec?.current) return "never analysed";
  const c = rec.current.inputs ?? {};
  if (now.issueUpdatedAt && c.issueUpdatedAt !== now.issueUpdatedAt) return "the issue changed";
  if (now.linked != null && c.linked != null && c.linked !== now.linked) return "something it links changed";
  if (quotedChanged) return "a file it quoted changed";
  return null;
}

// ---- the model's answer -----------------------------------------------------------------------------------------
// Never "technical only": money, live data, secrets, migrations, legal. Pitwall's own copy of the builder's LIVE list.
export const RISKY = /\b(production|prod|live (?:site|data|database|checkout)|secrets?|api keys?|tokens?|passwords?|refunds?|charges?|payouts?|fees?|commissions?|tax(?:es)?|pric(?:e|es|ing)|invoices?|legal|compliance|migrations?|drop (?:the )?(?:table|column)|delete (?:the )?(?:data|rows|users))\b/i;
export function shapeAnalysis(a, { stands = () => false } = {}) {
  if (!a || typeof a !== "object" || !clean(a.summary, 400)) return null;
  const list = (v, n, k = 6) => (Array.isArray(v) ? v : []).map((x) => (typeof x === "string" ? { text: x } : x)).filter((x) => clean(x?.text, n)).slice(0, k);
  const sources = (Array.isArray(a.sources) ? a.sources : []).slice(0, 8).map((e) => ({ quote: clean(e?.quote, 240), file: clean(e?.file, 160), ok: !!stands(e) }));
  const proven = sources.filter((s) => s.ok);
  const findings = list(a.findings, 300).map((f) => ({ text: clean(f.text, 300) }));
  const actions = list(a.actions, 300).map((f) => ({ text: clean(f.text, 300), who: clean(f.who, 40) || null }));
  const blockers = list(a.blockers, 300, 4).map((f) => ({ text: clean(f.text, 300), who: clean(f.who, 40) || null }));
  let cls = CLASSES.includes(a.class) ? a.class : "unclear", classWhy = clean(a.classWhy, 300);
  const all = [a.summary, ...findings.map((f) => f.text), ...actions.map((f) => f.text)].join(" ");
  if (cls === "technical" && RISKY.test(all)) { cls = "high-risk"; classWhy = `Touches ${all.match(RISKY)[0].toLowerCase()}, so it is never technical only. ${classWhy}`.slice(0, 300); }
  else if (cls === "technical" && !proven.length) { cls = "unclear"; classWhy = `No quoted line could be found in the docs or code, so it is not proven technical. ${classWhy}`.slice(0, 300); }
  const still = ["yes", "no", "partly"].includes(a.still) ? a.still : "unknown";
  return { summary: clean(a.summary, 400), still, findings, actions, blockers, class: cls, classWhy, sources };
}
// One line for the list: what to do next, or the blocker.
export const nextLine = (c) => clean(c?.blockers?.[0] ? `Blocked: ${c.blockers[0].text}` : c?.actions?.[0]?.text ?? "", 160);

// ---- queue ------------------------------------------------------------------------------------------------------
// Backfill order: your action first, then blocked issues, your own, your areas, then awareness only; newest first within.
const RANK = { action: 0, direct: 2, module: 3, aware: 4 };
export const rankOf = (r) => (r.group !== "action" && (r.labels ?? []).some((l) => /^(blocked|blocker)$/i.test(l)) ? 1 : RANK[r.group] ?? 5);
// What to analyse this pass, in order: your Re-analyze clicks, new issues (opened after `since`), changed ones that
// already have a record, then the backfill of older issues in rankOf order, `batch` a pass. backfill false = none;
// cap = most older issues in all, 0 = no limit.
export function queueOf({ rows, records, asked = [], since, backfill = true, cap = 0, batch = 10, backfilled = 0, quotedChanged = new Set(), newMax = 10 }) {
  const rec = new Map(records.map((r) => [r.key, r])), seen = new Set(), out = [];
  const add = (row, reason) => { if (!seen.has(row.key)) { seen.add(row.key); out.push({ ...row, reason }); } };
  for (const k of asked) { const row = rows.find((r) => r.key === k) ?? (rec.get(k) && { key: k, repo: rec.get(k).repo, n: rec.get(k).n, title: rec.get(k).title, url: rec.get(k).url, group: rec.get(k).group, why: rec.get(k).why }); if (row) add(row, "you asked for it"); }
  let fresh = 0;
  for (const r of rows) if (!rec.has(r.key) && since && Date.parse(r.createdAt) > Date.parse(since) && fresh < newMax) { add(r, "a new issue"); fresh++; }
  for (const r of rows) { const x = rec.get(r.key); if (!x) continue; const why = needsRun(x, { issueUpdatedAt: r.updatedAt, linked: r.linked ?? null }, { quotedChanged: quotedChanged.has(r.key) }); if (why) add(r, why); }
  let room = !backfill ? 0 : Math.max(0, Math.min(batch, cap > 0 ? cap - backfilled : batch));
  const order = [...rows].sort((a, b) => rankOf(a) - rankOf(b) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  for (const r of order) { if (room <= 0) break; if (!rec.has(r.key) && !seen.has(r.key)) { add(r, "backfill"); room--; } }
  return out;
}
export const backfillCount = (records) => records.filter((r) => [r.current, ...(r.history ?? [])].some((c) => c?.reason === "backfill")).length;
export const isFresh = (at, hours, now = Date.now()) => !!at && now - Date.parse(at) < hours * H;

