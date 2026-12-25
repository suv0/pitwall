// Notion beside GitHub in the panel (2026-12-22). Reads Notion in the background (never inside the 10-second state
// read), keeps what it read in notion.json in the data folder, adds a "notion" part to the state, and turns each write
// it would make into a Needs you card with Confirm and Skip. Rules: core/notion.mjs. The agent call: core/notion-call.mjs.
// One writer per file: only this module writes notion.json. Jobs read it (jobContext) to get the linked page text.
import { execFile } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { settings, index, proposals, mergeCards, needCards, confirmWrite, skip, wouldTag, issueLinks, ids, pageId, ownerId } from "../core/notion.mjs";
import { dataDir } from "../core/config.mjs";
import { readViews, readPages, writeRun, spawnRun } from "../core/notion-call.mjs";

export const FILE = "notion.json";
const read = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const short = (k) => String(k).replace(/^[^/#]*\//, ""); // "owner/repo#12" -> "repo#12": the page's own key
const dayIn = (tz, at) => new Date(at + (Number(tz) || 0) * 3600_000).toISOString().slice(0, 10);
export const realGh = (args) => new Promise((ok) => execFile("gh", args, { windowsHide: true, timeout: 60_000, maxBuffer: 8e6 }, (e, out) => ok(e ? null : out)));

export function makeNotion({ cfg: CFG, dataDir, demo = null, run = spawnRun, gh = realGh, getState = () => ({}), log = () => {}, now = () => Date.now(), queue = (job) => job() }) {
  let cfg = settings(CFG), me = ownerId(cfg);
  const file = join(dataDir, FILE), tz = CFG?.ui?.tzOffsetHours ?? 0;
  let store = read(file, {}), busy = false;
  const save = () => { if (demo) return; try { writeFileSync(file + ".tmp", JSON.stringify(store)); renameSync(file + ".tmp", file); } catch (e) { log(`notion: save failed: ${e.message}`); } };
  const reload = () => { cfg = settings(CFG); me = ownerId(cfg); }; // Settings or a hand edit changed config.json
  const today = () => dayIn(tz, now());
  const dues = () => Object.fromEntries((getState()?.issuePriority?.items ?? []).filter((i) => i?.due).map((i) => [`${String(i.repo ?? getState()?.issuePriority?.repo ?? "").toLowerCase()}#${+i.n}`, i.due]));

  async function facts(idx) {
    const out = {}, due = dues();
    for (const [k, d] of Object.entries(due)) out[k] = { due: d };
    for (const p of idx.plan.filter((p) => p.assignees.includes(me) && p.issues[0])) {
      const k = p.issues[0], [repo, n] = k.split("#"); if (!demo && !cfg.repos.includes(repo) && cfg.repos.length) continue;
      const o = demo ? demo.facts?.[k] : JSON.parse((await gh(["issue", "view", n, "-R", repo, "--json", "state,closedAt"])) ?? "null");
      if (o?.closedAt || o?.doneAt) (out[k] ??= {}).doneAt = o.closedAt ?? o.doneAt;
    }
    return out;
  }
  async function newIssues() {
    if (!cfg.write) return [];
    store.writeSince ??= new Date(now()).toISOString(); // only issues opened after writes were turned on
    if (demo) return demo.newIssues ?? [];
    const since = Math.max(Date.parse(store.writeSince), now() - cfg.newIssueDays * 86400_000), out = [];
    for (const repo of cfg.repos) {
      const r = JSON.parse((await gh(["issue", "list", "-R", repo, "--author", "@me", "--state", "open", "--limit", "50", "--json", "number,title,url,labels,createdAt"])) ?? "[]");
      for (const i of r) if (Date.parse(i.createdAt) >= since) out.push({ key: `${repo}#${i.number}`, url: i.url, title: i.title, labels: (i.labels ?? []).map((l) => l.name) });
    }
    return out;
  }
  // One background pass: the three views, then the request pages that changed (a few per pass), then the cards.
  async function refresh() {
    if (!cfg.on || busy) return;
    busy = true; let err = null;
    try {
      const v = demo ? { ok: true, rows: demo.rows } : await readViews(cfg, run);
      if (!v.ok) { err = v.why; return; }
      const pages = store.pages ?? {}, upd = {};
      for (const q of v.rows.requests) upd[pageId(q.url)] = String(q[cfg.fields.updated] ?? "");
      if (demo) Object.assign(pages, demo.pages);
      const known = new Set(v.rows.requests.map((q) => pageId(q.url)));
      const linked = v.rows.plan.flatMap((p) => ids(p[cfg.fields.request]));
      const want = [...new Set([...linked.filter((i) => !known.has(i) && !pages[i]), // a linked page that is not in the table: deleted?
        ...v.rows.requests.filter((q) => ids(q[cfg.fields.assignee]).includes(me)).map((q) => pageId(q.url)), ...linked, ...v.rows.requests.map((q) => pageId(q.url))])]
        .filter((i) => i && (!pages[i] || (known.has(i) && !pages[i].gone && pages[i].updated !== upd[i]))).slice(0, cfg.maxBodies);
      if (!demo && want.length) { const r = await readPages(cfg, want, run); if (r.ok) for (const [i, p] of Object.entries(r.pages)) pages[i] = { text: p.text, gone: p.gone, updated: upd[i] ?? "" }; else err = r.why; }
      const idx = index({ ...v.rows, bodies: pages }, cfg);
      const f = await facts(idx), d = today();
      store = { ...store, at: new Date(now()).toISOString(), rows: v.rows, pages, facts: f, unread: idx.unread,
        byIssue: idx.byIssue, only: idx.only, releases: idx.releases, today: d };
      if (cfg.write) {
        store = mergeCards(store, proposals({ idx, newIssues: await newIssues(), today: d, facts: f, cfg }), now());
        if (cfg.writeWithoutAsking) for (const c of Object.values(store.cards)) if (c.status === "open") log(`notion: ${(await queue(() => confirmWrite(store, c.key, { auto: true }, cfg, { verify, write }))).output}`);
      }
    } catch (e) { err = `The Notion read stopped: ${e.message}`; }
    finally { busy = false; store.error = err; store.triedAt = new Date(now()).toISOString(); save(); }
  }
  // The check right before a write: the cached view is fresh, and the row itself still says what the card assumed.
  async function verify(c) {
    if (now() - Date.parse(store.at ?? 0) > 2 * cfg.everyMin * 60_000) return { ok: false, why: "What Pitwall read from Notion is old. It reads again first; confirm after that." };
    const idx = index({ ...store.rows, bodies: store.pages ?? {} }, cfg);
    if (c.payload.issue && idx.byIssue[c.payload.issue.key]) return { ok: false, gone: true, why: "Notion already links this issue." };
    if (c.payload.issue && !demo) {
      const [repo, n] = c.payload.issue.key.split("#"), o = JSON.parse((await gh(["issue", "view", n, "-R", repo, "--json", "state,author"])) ?? "null");
      if (!o || o.state !== "OPEN" || (cfg.owner.github && o.author?.login?.toLowerCase() !== cfg.owner.github.toLowerCase())) return { ok: false, gone: true, why: "The issue is closed or not yours any more." };
    }
    if (c.kind === "new") return { ok: true };
    if (demo) return { ok: true };
    const id = c.kind === "tag" ? c.payload.row.id : c.payload.request.id, r = await readPages(cfg, [id], run), p = r.pages?.[id];
    if (!r.ok || !p) return { ok: false, why: r.why ?? "The row could not be read." };
    if (p.gone) return { ok: false, gone: true, why: "The row is deleted." };
    if (c.kind === "link") return issueLinks(p.text).length ? { ok: false, gone: true, why: "The request links an issue now." } : { ok: true };
    const row = (store.rows?.plan ?? []).find((x) => pageId(x.url) === id);
    if (!row || ids(row[cfg.fields.release]).length) return { ok: false, gone: true, why: "The row has a release now." };
    if (p.props && (ids(p.props[cfg.fields.release]).length || ids(p.props[cfg.fields.assignee]).join() !== me)) return { ok: false, gone: true, why: "The row changed: it has a release now, or it is not yours alone." };
    return { ok: true };
  }
  async function write(c) {
    if (demo) return { ok: true, note: "Demo: nothing was written." };
    const w = await writeRun(cfg, c, run); if (!w.ok) return w;
    if (c.payload.issue) { // the other direction: the GitHub issue gets the Notion link
      const url = w.url ?? c.payload.request?.url, [repo, n] = c.payload.issue.key.split("#");
      const o = JSON.parse((await gh(["issue", "view", n, "-R", repo, "--json", "body"])) ?? "null");
      if (o && url && !String(o.body ?? "").includes(url)) { const ok = await gh(["issue", "edit", n, "-R", repo, "--body", `${String(o.body ?? "").trimEnd()}\n\nNotion request: ${url}\n`]); if (ok === null) return { ok: true, note: `${w.note} The GitHub issue could not be updated; add the link by hand: ${url}` }; }
    }
    return w;
  }
  // The "notion" part of the state: per issue (page key "repo#n"), only in Notion, the next release, and counts.
  function view(state) {
    if (!cfg.on) return null;
    const idx = { plan: index({ ...(store.rows ?? {}), bodies: store.pages ?? {} }, cfg).plan, releases: store.releases ?? [] };
    const issues = {};
    for (const [k, it] of Object.entries(store.byIssue ?? {})) issues[short(k)] = { ...it, would: wouldTag(it, idx, store.today ?? today(), store.facts ?? {}, cfg) };
    const prs = {};
    for (const p of state?.prs ?? []) {
      const repo = (p.repo ?? p.url?.match(/github\.com\/([^/]+\/[^/]+)\//)?.[1] ?? "").toLowerCase(), rs = repo.split("/").pop();
      const refs = [...issueLinks(`${p.title ?? ""} ${p.body ?? ""}`).map(short), ...[...String(p.title ?? "").matchAll(/(?:^|[^\w/.-])#(\d{1,7})\b/g)].map((m) => `${rs}#${+m[1]}`)].filter((k) => k !== `${rs}#${+p.n}` && issues[k]);
      if (refs[0]) prs[`${rs}#${+p.n}`] = refs[0];
    }
    const next = (store.releases ?? []).find((r) => r.date >= (store.today ?? today()) && r.status !== cfg.values.shipped) ?? null;
    return { on: true, at: store.at ?? null, error: store.error ?? null, write: cfg.write, auto: cfg.writeWithoutAsking, unread: store.unread ?? 0, next, issues, prs, only: store.only ?? [],
      open: Object.values(store.cards ?? {}).filter((c) => c.status === "open").length };
  }
  async function act(verb, args) {
    if (!cfg.on) return { code: 400, body: { ok: false, output: "Notion is off. Turn it on in Settings, Notion." } };
    const [key, h] = (args ?? []).flatMap((a) => String(a).split(",")).slice(0, 2); // the page sends a card button's arguments joined by commas
    if (!/^[0-9a-f]{12}$/.test(key ?? "")) return { code: 400, body: { ok: false, output: "Unknown card." } };
    if (verb === "notion-skip") { const r = skip(store, key); save(); return { code: r.ok ? 200 : 409, body: r }; }
    if (verb !== "notion-confirm" || !/^[0-9a-f]{12}$/.test(h ?? "")) return { code: 400, body: { ok: false, output: "not allowed" } };
    const r = await queue(() => confirmWrite(store, key, { confirm: true, hash: h }, cfg, { verify, write, now: now() }));
    save(); return { code: r.ok ? 200 : 409, body: r };
  }
  return { get settings() { return cfg; }, reload, refresh, view, needs: () => (cfg.on && cfg.write ? needCards(store) : []), act, store: () => store };
}

// The linked page text for a job (builder/tick.mjs, reviewer/tick.mjs): read from notion.json, never from Notion itself.
import { jobContext } from "../core/notion.mjs";
export { jobContext };
export const readCache = (dir) => read(join(dir, FILE), null);
// For a job's prompt: the linked page of the first of these issues that has one. "" when Notion is off or nothing links.
export function notionFor(repo, numbers, dir = dataDir()) {
  try { const c = readCache(dir); if (!c?.byIssue) return ""; for (const n of numbers) { const t = jobContext(c, `${String(repo).toLowerCase()}#${+n}`); if (t) return t; } } catch {}
  return "";
}
