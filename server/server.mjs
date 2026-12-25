import { parseSet } from "../core/issue-priority.mjs";
import {portfolio,reviewFile} from "./projects.mjs";
import {handlePick} from "./docs-picks.mjs";
import { makeNotion } from "./notion.mjs";
import { refusedKey as notionKey } from "../core/notion.mjs";
import { demoNotion, demoConfig } from "./notion-demo.mjs";
import { makeNotionSync, makeQueue } from "./notion-sync.mjs";
import { demoSync, syncConfig } from "./notion-sync-demo.mjs";
// Pitwall server. Plain node, no npm. 127.0.0.1 only (plus an optional Tailscale door).
// A "brain" command is the one source of truth: this server reads `<brain> --json` and runs whitelisted
// `<brain> <verb> ...` calls (contract: docs/state-schema.md). It never writes the brain's own files.
// `--demo` (or PITWALL_DEMO=1) serves a made-up state instead, writes no files and starts no door.
import http from "node:http";
import { reviewHistory, shortRepo } from "./review-history.mjs";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync as writeFileSyncReal, appendFileSync as appendFileSyncReal, existsSync, readdirSync, statSync, utimesSync, unlinkSync, openSync, readSync, closeSync, mkdirSync } from "node:fs";
import { join, basename, dirname, isAbsolute } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { homedir, tmpdir } from "node:os";
import { startDoor } from "./door.mjs";
import { projectFollowUp } from "./follow-up.mjs";
import { parseBuildLine, FAILED, NOT_RESULT } from "./buildlog.mjs";
import { cutLine } from "../core/activity-line.mjs";
import { reviewSteps, usualMinutes } from "./review-steps.mjs";
import { builderSteps, textSummary, runPlain, GAP } from "./log-steps.mjs";
import { loadRouteConfig } from "../core/config.mjs";
import { providersFor } from "../core/providers.mjs";
import { saveReading, savePrice } from "../core/seat-credits.mjs";
import { validateRoleSetting } from "../core/provider-settings.mjs";
import { liveness } from "./liveness.mjs";
import { makeKeepAlive } from "./keepalive.mjs";
import { lowerPass, normalSelf, raiseSelf, listOf } from "../core/background-priority.mjs";
import { settings as dockerPortsSettings, tick as dockerPortsTick } from "../core/docker-ports.mjs";
import { settings as dockerEngineSettings, tick as dockerEngineTick } from "../core/docker-engine.mjs";
import { settings as cleanupSettings, stopProc, tick as cleanupTick } from "../core/proc-cleanup.mjs";
import { settle as settleNeeds } from "../core/needs-you.mjs";
import { makePanelSettings, ownsKey } from "./panel-settings.mjs";

const DEMO = process.argv.includes("--demo") || process.env.PITWALL_DEMO === "1";
// The demo never touches disk: these stand-ins make every write below a no-op.
const writeFileSync = DEMO ? () => {} : writeFileSyncReal;
const appendFileSync = DEMO ? () => {} : appendFileSyncReal;

// Code lives in this repo; runtime data (port.txt, door.json, history) and config.json live in DATA.
const CODE = dirname(fileURLToPath(import.meta.url)); // import.meta.dirname needs Node 20.11, this works on every 20.x
const DATA = process.env.PITWALL_DATA || (DEMO ? join(tmpdir(), "pitwall-demo") : join(homedir(), ".claude", "control-panel"));
if (!DEMO) try { mkdirSync(DATA, { recursive: true }); } catch {} // first run: the folder does not exist yet
const readConfig = () => { try { return JSON.parse(readFileSync(join(DATA, "config.json"), "utf8")); } catch { return {}; } };
const CFG = readConfig();
const LOWER = CFG.priority?.lower ?? [], raised = () => CFG.priority?.raise !== false;
if (!DEMO && raised()) raiseSelf();
import { summary as efficiency, setMode } from "../core/efficiency.mjs";
import { updateStatus, applyUpdate, updateConfig } from "./update.mjs";
import * as te from "./tokeneconomizer.mjs";
import { spawn as spawnChild } from "node:child_process";
let demoMode="assist", efficiencyCache;
function efficiencyState() {
  if (DEMO) return {mode:demoMode,runs:12,assisted:6,metered:12,priced:12,tokens:120500,cache:80300,cost:1.24,at:Date.now(),
    groups:[{repo:"example/shop",kind:"review",runs:12,completed:11,calls:110,errors:5,loops:1,models:["example"],facts:["pnpm test"],unused:["NotebookEdit"]}]};
  if (!efficiencyCache || Date.now()-efficiencyCache.time>30000)
    efficiencyCache={time:Date.now(),value:efficiency(DATA)};
  return efficiencyCache.value;
}
const extraProjects=portfolio(DATA);
const C = join(homedir(), ".claude");
const P = CFG.paths ?? {};
// Log folders come from config.json "paths". Without them these point at an empty folder in DATA, so the log
// readers find nothing. One exception: no "brain" in config.json and the author's ~/.claude/autopilot/ap.mjs exists
// (the author's own setup), then its sibling folders are used as before.
const OWN_AP = join(C, "autopilot");
const LEGACY = !CFG.brain && existsSync(join(OWN_AP, "ap.mjs"));
const NONE = join(DATA, "no-logs");
const AP = P.autopilot ?? (LEGACY ? OWN_AP : join(NONE, "autopilot"));
const WATCHER = P.watcher ?? (LEGACY ? join(C, "pr-autoreview") : join(NONE, "watcher"));
const BUILDER = P.builder ?? (LEGACY ? join(C, "issue-builder") : join(NONE, "builder"));
const RUNS = P.buildRuns ?? (LEGACY ? join(homedir(), "work", "autobuild-runs") : join(NONE, "build-runs"));
const REVIEW_RUNS = P.reviewRuns ?? (LEGACY ? join(homedir(), "work", "autoreview-runs") : join(NONE, "review-runs"));
// Review run folders look like <repo>-<number>; group 1 is the repo name, group 2 the PR number.
const REVIEW_RUN_RE = (() => { try { return new RegExp(P.reviewRunPattern || "^(.+)-([0-9]+)$"); } catch { return /^(.+)-([0-9]+)$/; } })();
// Optional preload module (the author's helper that hides console windows of child processes on Windows).
// config.json "preload" can name another absolute path; it is imported only when the file exists.
const PRELOAD = typeof CFG.preload === "string" && isAbsolute(CFG.preload) ? CFG.preload : join(C, "bin", "hide-windows.mjs");
if (!DEMO && existsSync(PRELOAD)) await import(pathToFileURL(PRELOAD).href);
const node = process.execPath;
const argPort = (() => { const i = process.argv.indexOf("--port"); return i > 0 ? Number(process.argv[i + 1]) || null : null; })();
const BASE_PORT = argPort ?? (DEMO ? 47810 : CFG.port ?? 47800);
// The brain: a command that prints the state JSON with --json and accepts the whitelisted verbs.
// No "brain" in config.json: the author's own ap.mjs when it exists, else none, and the page shows Setup.
// Setup can switch the brain while the server runs (setBrain).
let BRAIN = null, BRAIN_DEFAULT = true;
function setBrain(b) {
  const own = join(AP, "ap.mjs");
  BRAIN_DEFAULT = !(Array.isArray(b) && b.length);
  BRAIN = !BRAIN_DEFAULT ? b.map(String) : existsSync(own) ? [node, own] : null;
  CFG.brain = BRAIN_DEFAULT ? undefined : BRAIN;
  brainFail = null; cache = { at: 0, data: null, error: null };
}
let brainFail = null; // why the brain could not start, while it has never given data
// What the page shows: title, links and time zone. Defaults are neutral; personal values go in config.json.
const UI = {
  title: "Pitwall",
  tzOffsetHours: 0, tzLabel: "UTC", tzName: "UTC",
  links: { pr: null, issue: null, defaultRepo: "" }, // "https://github.com/{owner}/{repo}/pull/{n}" style templates
  tokenHint: null, // optional command shown when a login has expired; {dir} {email} {key} are filled in
  ...(CFG.ui ?? {}),
};
UI.links = { pr: null, issue: null, defaultRepo: "", ...(CFG.ui?.links ?? {}) };
const demo = DEMO ? await import("./demo.mjs") : null;
// Notion beside GitHub (server/notion.mjs): off unless Settings or config.json "notion" turns it on. The demo uses a made-up Notion.
const notionQueue = makeQueue(); // every write to Notion, from either part, one at a time
const notionCfg = DEMO ? demoConfig() : CFG, syncCfg = DEMO ? syncConfig() : CFG;
const notion = makeNotion({ queue: notionQueue, cfg: notionCfg, dataDir: DATA, demo: DEMO ? demoNotion() : null, getState: () => cache.data, log: (m) => console.log(m) });
// Notion kept in step with GitHub (server/notion-sync.mjs): plain HTTP, off unless Settings or config.json "notion.sync" turns it on.
const notionSync = makeNotionSync({ queue: notionQueue, cfg: syncCfg, dataDir: DATA, demo: DEMO ? demoSync() : null, getState: () => cache.data, log: (m) => console.log(m) });
const syncNotion = () => notionSync.refresh().then(() => refresh(true)).catch((e) => console.log(`notion sync: ${e.message}`));
const setup = DEMO ? null : (await import("./setup.mjs")).makeSetup({ DATA, CODE, readConfig, onBrain: (b) => { setBrain(b); refresh().catch(() => {}); } });
if (DEMO) Object.assign(UI, demo.UI, CFG.ui ?? {});
// Keep-alive (23 Dec 2026): this server restarts the brain's watch when its heartbeat goes stale; the watch restarts this server.
const keepAlive = makeKeepAlive(DEMO ? {} : CFG, { log: (m) => console.log(m), isOn: () => cache.data?.background?.on !== false });
// Switches of this server on the Settings page (server/panel-settings.mjs), kept in config.json and used without a restart.
const kick = {}; // section -> run its background pass now (filled at the end of this file)
const panelCfg = DEMO ? demo.panelConfig() : CFG;
const panelSettings = makePanelSettings({ cfg: panelCfg, file: DEMO ? null : join(DATA, "config.json"), log: (m) => console.log(m), onChange: (section) => {
  if (section === "priority" && !DEMO) (raised() ? raiseSelf : normalSelf)();
  if (section === "notion") {
    if (DEMO) { notionCfg.notion.on = panelCfg.notion.on; syncCfg.notion.sync.on = panelCfg.notion.sync.on; }
    notion.reload(); notionSync.reload();
  }
  setTimeout(() => kick[section]?.()).unref();
} });
const KEEPER_TASK = DEMO ? null : CFG.keeperTask ?? null; // Windows scheduled task whose health shows as a chip
const fill = (tpl, v) => tpl ? tpl.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? "").replace(/[^\w.\/-]/g, "")) : null;

const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
// Reads only the last maxBytes of a file, so a log that grows for months costs the same as a new one.
const tailLines = (f, n, maxBytes = 400_000) => {
  let fd;
  try {
    const size = statSync(f).size, len = Math.min(size, maxBytes), buf = Buffer.alloc(len);
    fd = openSync(f, "r"); readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString("utf8").split("\n");
    if (len < size) lines.shift(); // first line is cut in the middle
    return lines.map((l) => l.replace(/\r$/, "")).filter(Boolean).slice(-n);
  } catch { return []; } finally { if (fd !== undefined) closeSync(fd); }
};

// ---- state: ap.mjs --json plus extras, refreshed in the background ---------------------------
let cache = { at: 0, data: null, error: null };
setBrain(CFG.brain);
let inflight = null, readingSince = null;
const sub = new Set();

function runAp(args, timeout = 90_000) {
  return new Promise((resolve) => {
    if (!BRAIN) return resolve({ ok: false, noBrain: true, output: "No brain is set. Open Setup on this PC." });
    // A plain execFile timeout ends only the brain's own process and leaves what it started alive, so the timer
    // kills the whole tree: taskkill /T on Windows, the process group elsewhere (the child is its own group leader).
    // The promise settles once, even if a grandchild keeps the output pipe open after the kill.
    let timer = null, grace = null, done = false, timedOut = false;
    const WIN = process.platform === "win32";
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(grace); resolve(r); };
    const slow = () => ({ ok: false, cantStart: false, timedOut: true, output: `the brain took longer than ${Math.round(timeout / 1000)} s and was stopped` });
    const child = execFile(BRAIN[0], [...BRAIN.slice(1), ...args], { encoding: "utf8", windowsHide: true, detached: !WIN, env: { ...process.env, AP_FROM: "panel" }, maxBuffer: 20_000_000 }, (err, stdout, stderr) => {
      // Killed by our own timer (taskkill exits the child with code 1): that is a slow brain, never "it can't start".
      // Mistaking it for one sent a busy PC's panel to Setup (2026-12-09).
      if (timedOut) return finish(slow());
      finish({ ok: !err, cantStart: err?.code === "ENOENT" || (err && !err.killed && typeof err.code === "number"), output: String(stdout || "").trim() || String(stderr || "").trim() || (err ? String(err.message) : "") });
    });
    if (raised() && child.pid) raiseSelf(child.pid);
    timer = setTimeout(() => {
      timedOut = true;
      try {
        if (WIN) execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
        else { try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } }
      } catch {}
      grace = setTimeout(() => finish(slow()), 3000);
    }, timeout);
  });
}

let ladderCache = { at: 0, v: null };
let usageCache = { at: 0, v: null, none: null, busy: false };
// The watch keeper is a scheduled task; its last run and result say whether it is alive.
let keeperCache = { at: 0, v: null };
function keeper() {
  return new Promise((resolve) => {
    if (!KEEPER_TASK || process.platform !== "win32") return resolve(null);
    if (Date.now() - keeperCache.at < 60_000) return resolve(keeperCache.v);
    execFile("schtasks", ["/query", "/tn", KEEPER_TASK, "/fo", "csv", "/v"], { encoding: "utf8", timeout: 15_000, windowsHide: true }, (err, out) => {
      let v = { state: "unknown", note: "could not read the task" };
      if (!err) {
        const rows = out.trim().split(/\r?\n/).map((l) => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((x) => x.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"')));
        const h = rows[0] ?? [], r = rows[1] ?? [];
        const col = (name) => r[h.indexOf(name)];
        const last = Date.parse(String(col("Last Run Time") ?? "").replace(/(\d+)\/(\d+)\/(\d+),?/, "$3-$1-$2")) || null; // locale dependent, best effort
        v = { state: col("Status") ?? "?", lastResult: col("Last Result") ?? "?", lastRun: col("Last Run Time") ?? "?", lastMs: last, nextRun: col("Next Run Time") ?? "?" };
      }
      keeperCache = { at: Date.now(), v };
      resolve(v);
    });
  });
}

// Activity: autopilot events (alerts, actions, settings, meter), the watcher log and the builder log, newest first.
// days: how far back; the live payload carries 2 days, the Show older button asks /api/activity for more.
function activity(days = 2, max = 250) {
  const rows = [], big = days > 2 ? 10 : 1, since = Date.now() - days * 864e5;
  for (const l of tailLines(join(AP, "events.jsonl"), 400 * big * 4, 400_000 * big)) {
    try { const e = JSON.parse(l); if (["alert", "action", "set", "meter", "fail"].includes(e.kind)) rows.push({ t: e.t, src: ["action", "set"].includes(e.kind) ? "actions" : "autopilot", text: `${e.part}: ${e.msg}` }); } catch {}
  }
  for (const l of tailLines(join(WATCHER, "watcher.log"), 500 * big * 4, 400_000 * big)) {
    const m = /^(\S+Z) (.*)$/.exec(l);
    if (!m || /^base: fresh|^triage for/.test(m[2])) continue;
    rows.push({ t: m[1], src: "reviews", text: cutLine(m[2]) });
  }
  for (const l of tailLines(join(BUILDER, "builder.log"), 200 * big * 4, 400_000 * big)) {
    const m = /^(\S+Z) (.*)$/.exec(l);
    if (m) rows.push({ t: m[1], src: "builder", text: cutLine(m[2]) });
  }
  return rows.filter((r) => Date.parse(r.t) >= since).sort((a, b) => Date.parse(b.t) - Date.parse(a.t)).slice(0, max);
}


// ---- v2 extras: daily stats, usage history, first-seen times for Needs you --------------------
const HIST = join(DATA, "usage-history.jsonl");
const localDay = (ms) => new Date(ms + UI.tzOffsetHours * 3600e3).toISOString().slice(0, 10); // a day in the panel's time zone
const prUrl = (repo, n) => fill(UI.links.pr, { repo: shortRepo(repo, UI.links.stripPrefix), n });
let verdictCache = { at: 0, v: [] };
function allVerdicts() {
  if (Date.now() - verdictCache.at < 60_000) return verdictCache.v;
  const out = [];
  try {
    for (const d of readdirSync(REVIEW_RUNS)) {
      const m = REVIEW_RUN_RE.exec(d);
      if (!m) continue;
      const f = join(REVIEW_RUNS, d, `send-${m[2]}.json`);
      if (!existsSync(f)) continue;
      // A send payload is written before the GitHub request; it is not a posting receipt.
      const request = readJson(f, {}) ?? {};
      out.push({ repo: m[1], n: Number(m[2]), head: request.commit_id, event: "SAVED", verdict: request.event ?? "?", posted: false, publication: "unverified", t: new Date(statSync(f).mtimeMs).toISOString(), url: prUrl(m[1], m[2]) });
    }
  } catch {}
  const receipts = tailLines(join(WATCHER, "review-receipts.jsonl"), 10000, 3000000);
  verdictCache = { at: Date.now(), v: reviewHistory(out, receipts, prUrl) };
  return verdictCache.v;
}
function builds() {
  const out = [];
  for (const l of tailLines(join(BUILDER, "builder.log"), 3000, 2_000_000)) {
    const r = parseBuildLine(l);
    if (r) out.push(r);
  }
  return out.sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
}
// A finished job's run folder, so Recent jobs and Activity can open its log: the newest "<kind>-<target>-<start>"
// folder that started before the job ended. The folder list is read at most once a minute.
const runList = { at: 0, v: [] };
function withRunDirs(rows) {
  try {
    if (Date.now() - runList.at > 60_000) {
      runList.at = Date.now();
      runList.v = readdirSync(RUNS).map((d) => { const m = /^(build|fix|merge|finish)-(\d{1,6})-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/.exec(d); return m ? { d, kind: m[1], n: Number(m[2]), t: Date.parse(`${m[3]}:${m[4]}:${m[5]}.${m[6]}Z`) } : null; }).filter(Boolean);
    }
  } catch { runList.v = []; }
  return rows.map((b) => {
    if (b?.runDir || !b?.kind) return b;
    const end = Date.parse(b.t), hit = runList.v.filter((x) => x.kind === b.kind && x.n === Number(b.target) && x.t <= end + 60_000).sort((x, y) => y.t - x.t)[0];
    return hit ? { ...b, runDir: hit.d } : b;
  });
}
function stats(vs, bs) {
  const days = [];
  for (let i = 13; i >= 0; i--) days.push(localDay(Date.now() - i * 864e5));
  const row = Object.fromEntries(days.map((d) => [d, { approve: 0, changes: 0, comment: 0, ok: 0, failed: 0 }]));
  for (const v of vs) { if (v.posted === false || v.event === "SAVED") continue; const r = row[localDay(Date.parse(v.t))]; if (r) r[v.event === "APPROVE" ? "approve" : v.event === "REQUEST_CHANGES" ? "changes" : "comment"]++; }
  // failed, error, timeout and timed (timed out) count as failed; held, stopped, retry (and skipped, cancelled) are not results and are left out; the rest counts as ok.
  for (const b of bs) { const r = row[localDay(Date.parse(b.t))]; if (r && !NOT_RESULT.has(b.outcome)) r[FAILED.has(b.outcome) ? "failed" : "ok"]++; }
  return days.map((d) => ({ day: d, ...row[d] }));
}
let lastHist = (() => { const l = tailLines(HIST, 1)[0]; try { return JSON.parse(l).at; } catch { return null; } })();
function recordUsage(ap) {
  const at = ap?.usage?.at;
  if (!at || at === lastHist) return;
  const acc = Object.fromEntries((ap.accounts ?? []).map((a) => [a.key, a.usageError ? null : { week: a.week, five: a.fiveHour }]));
  const row = { at, primary: acc.primary ?? null, review: acc.review ?? null, codex: ap.usage.codex?.week ?? null };
  try {
    appendFileSync(HIST, JSON.stringify(row) + "\n"); lastHist = at;
    if (statSync(HIST).size > 600_000) { // about 90 days at one reading per 30 min: keep the last 90 days
      const keep = readFileSync(HIST, "utf8").split("\n").filter((l) => { try { return Date.parse(JSON.parse(l).at) > Date.now() - 90 * 864e5; } catch { return false; } });
      writeFileSync(HIST, keep.join("\n") + "\n");
    }
  } catch {}
}
const usageHistory = () => tailLines(HIST, 2000).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && Date.parse(r.at) > Date.now() - 8 * 864e5);
const SEEN = join(DATA, "needs-seen.json");
let seenMem = readJson(SEEN, {}), seenJson = JSON.stringify(seenMem); // kept in memory; the file is written only when it changes
function stampNeeds(list) {
  const now = new Date().toISOString(), keep = {};
  // A card's own key (2.28.0, e.g. the usage heads-up) wins, so changed words do not restart its "since" time.
  const out = (list ?? []).map((n) => { const k = (typeof n.key === "string" && n.key ? "key:" + n.key : "") || n.link || n.fix || n.text; keep[k] = seenMem[k] ?? now; return { ...n, since: keep[k] }; });
  const j = JSON.stringify(keep);
  if (j !== seenJson) { try { writeFileSync(SEEN, j); seenJson = j; } catch {} }
  seenMem = keep;
  return out;
}

async function build() {
  let ap = null, r = { output: "" };
  if (DEMO) ap = demo.state();
  else {
    readingSince = Date.now();
    r = await runAp(["--json"], 120_000); try { ap = JSON.parse(r.output); } catch { /* keep the last good one */ }
    readingSince = null;
    // Setup replaces the panel only when there is no brain, or one that has never given data fails to start.
    // A slow or failing brain that worked before keeps the last good panel with the "data is old" mark.
    brainFail = ap ? null : r.noBrain ? "none" : !cache.data && (r.cantStart || r.ok) ? "fails" : null;
    if (brainFail === "fails") brainFail = { reason: "fails", detail: r.output.slice(0, 400) };
    else if (brainFail === "none") brainFail = { reason: "none" };
  }
  if (ap) {
    const k = DEMO ? null : await keeper();
    if (!DEMO) recordUsage(ap);
    const own = ap.extra ?? {}; // a brain may send its own verdicts, builds, stats, activity and usage history
    const vs = own.verdicts ?? allVerdicts(), bs = own.builds ?? builds();
    const extra = { verdicts: vs.slice(0, 40), builds: withRunDirs(bs.slice(0, 40)), stats: own.stats ?? stats(vs, bs), usageHistory: own.usageHistory ?? usageHistory(), activity: own.activity ?? activity(), keeper: own.keeper ?? k, keepAlive: keepAlive.status(),
      at: new Date().toISOString(), port: PORT };
    if(!DEMO){
      ap.projects=extraProjects.view();
      const more=ap.projects.flatMap(x=>x.prs??[]);
      if(more.length)ap.prs=[...(ap.prs??[]),...more.filter(x=>!ap.prs?.some(p=>p.url===x.url))];
    }
    const needs = [...(ap.needsYou ?? []), ...notion.needs(), ...notionSync.needs()];
    // 2.33: every card, the brain's and ours, goes through the same rules: only what needs the owner, one card per item,
    // heads-ups as status lines (core/needs-you.mjs). The brain may have settled its own already; settle() is idempotent.
    const settled = settleNeeds(DEMO ? needs : stampNeeds(needs), { me: ap.authors?.me ?? null });
    cache = { at: Date.now(), data: { ...ap, rules: panelSettings.rules(ap.rules), notion: notion.view(ap), notionSync: notionSync.view(), prFollowUp: projectFollowUp(ap), needsYou: settled.cards, headsUp: [...(Array.isArray(ap.headsUp) ? ap.headsUp : []), ...settled.headsUp], extra }, error: null };
  }
  else cache = { ...cache, error: `the brain's --json gave no data: ${r.output.slice(0, 200)}` };
  push();
}
// One JSON string per tick, the same one for every page that listens. Nothing is sent when only the clock changed
// (servedAt and extra.at), except once a minute so the page's "Updated hh:mm" keeps moving; an action forces a push.
let lastBody = null, lastKey = null, lastPushAt = 0, forcePush = false;
function push() {
  const p = payload(), body = JSON.stringify(p), key = JSON.stringify({ ...p, servedAt: 0, extra: p.extra ? { ...p.extra, at: 0 } : p.extra });
  lastBody = body;
  if (!forcePush && key === lastKey && Date.now() - lastPushAt < 60_000) return;
  forcePush = false; lastKey = key; lastPushAt = Date.now();
  const msg = `data: ${body}\n\n`;
  for (const res of sub) { try { res.write(msg); } catch {} }
}
const payload = () => ({ ...(cache.data ?? {}), ui: UI, demo: DEMO, setup: DEMO ? null : brainFail, phone: DEMO ? (cache.data?.phone ?? phoneDoor) : phoneDoor, ...liveFlags(), servedAt: new Date().toISOString() });
function liveFlags() {
  const l = liveness({ hasData: !!cache.data, lastGoodAt: cache.at, error: cache.error, readingSince });
  return { stale: l.stale, brainSlow: l.slow };
}
setInterval(() => { if (Date.now() - lastPushAt >= 30_000) { forcePush = true; push(); } }, 15_000).unref();
function refresh(force = false) { if (force) forcePush = true; return (inflight ??= build().finally(() => { inflight = null; })); }
async function loop() { for (;;) { await refresh().catch(() => {}); await new Promise((r) => setTimeout(r, POLL_MS)); } } // actions still refresh at once
const POLL_MS = 10_000; // how often the brain's --json is read (docs/state-schema.md says the same)

// ---- actions ------------------------------------------------------------------------------------
const SET_KEYS = new Set(["review.slots", "review.model", "review.criticalModel", "builder.model", "builder.mergeModel",
  "route.primary.mode", "route.primary.weekCap", "route.primary.fiveCap", "route.review.mode", "route.review.weekCap", "route.review.fiveCap", "route.codex.weekCap",
  ...(Array.isArray(CFG.setKeys) ? CFG.setKeys.map(String).filter((k) => /^[\w.-]{1,48}$/.test(k)) : [])]); // a custom brain can allow more keys
// Switches that act in your name or run something on this PC (2.25.0): turning one on needs the page's confirm step,
// sent as a third argument "confirmed". A direct API call without it is refused; turning it off needs nothing.
// A brain can mark more with `confirm: { values: [...], text }` on a catalog entry, or `confirm: "sentence"` on a switch
// (then turning it on is the risky value).
const RISKY = { "reviewer.post": ["true"], "builder.merge.enabled": ["true"], "builder.stuck.unstick": ["true"], "builder.selfHeal.on": ["true"], "builder.merge.whenHeld": ["ai"], "builder.ci.trigger.method": ["command"] };
function riskyOn(key, value) {
  const k = String(key).replace(/^rule\./, ""), v = String(value);
  if (RISKY[k]?.includes(v)) return true;
  const r = /^rule\./.test(key) ? cache.data?.rules?.catalog?.find?.((x) => x?.key === k) : null, c = r?.confirm;
  if (typeof c === "string") return c.trim() !== "" && r.type === "bool" && v === "true";
  return Array.isArray(c?.values) && c.values.map(String).includes(v);
}
// Is this provider one the brain offered for Run anyway on this held review (reviews.paceHeld[].roomFor)?
function offeredProvider(target, id) {
  const m = /^(?:([\w.-]+\/[\w.-]+)#)?(\d+)(?:@([a-f0-9]{40}))?$/.exec(target);
  const held = Array.isArray(cache.data?.reviews?.paceHeld) ? cache.data.reviews.paceHeld : [];
  return !!m && held.some((h) => h && Number(h.n) === Number(m[2]) && (!m[1] || h.repo === m[1]) && (!m[3] || !h.head || h.head === m[3])
    && Array.isArray(h.roomFor) && h.roomFor.some((r) => r && r.id === id));
}
function argsFor(verb, args) {
  const raw = (Array.isArray(args) ? args : []).map(String);
  if (verb !== "set") return argsCheck(verb, raw);
  const confirmed = raw.length === 3 && raw[2] === "confirmed";
  if (raw.length === 3 && !confirmed) return null;
  const two = confirmed ? raw.slice(0, 2) : raw;
  if (two.length === 2 && riskyOn(two[0], two[1]) && !confirmed) return null;
  return argsCheck(verb, two);
}
function argsCheck(verb, a) {
  if (["pause", "resume"].includes(verb)) return a.length === 1 && ["reviews", "builder", "base", "docker", "all"].includes(a[0]) ? a : null;
  if (verb === "start-part") return a.length === 1 && /^[a-z][\w-]{0,30}$/.test(a[0]) ? a : null;
  if (verb === "stop") return a.length === 1 && ["reviews", "builder", "base", "all"].includes(a[0]) ? a : null;
  if (verb === "mode") return a.length === 3 && ["reviews", "builder"].includes(a[0]) && ["auto", "selective"].includes(a[1]) && ["keep", "empty"].includes(a[2]) ? a : null;
  if (verb === "pick") return a.length === 2 && a[0] === "builder" && /^[1-9]\d{0,5}$/.test(a[1]) ? a : null;
  if (verb === "unpick") return a.length === 2 && (a[0] === "builder" ? /^[1-9]\d{0,5}$/.test(a[1]) : a[0] === "reviews" && /^[A-Za-z0-9][\w.-]{0,99}\/[A-Za-z0-9][\w.-]{0,99}#[1-9]\d{0,8}$/.test(a[1])) ? a : null;
  if (verb === "picks-clear") return a.length === 2 && ["reviews", "builder"].includes(a[0]) && ["done", "all"].includes(a[1]) ? a : null;
  if (["review", "review-stop", "review-unskip"].includes(verb) && a.length === 1 && /^[\w.-]+\/[\w.-]+#[1-9]\d{0,8}@[a-f0-9]{40}$/.test(a[0])) return a;
  if (["review", "review-stop", "review-unskip", "build"].includes(verb)) return a.length === 1 && /^\d{1,6}$/.test(a[0]) ? a : null;
  // Run anyway: one held job skips the daily allowance once. A review is named by repo#n@commit (or a number), a build
  // by its issue number. An optional provider must be one the brain itself offered for that review (reviews.paceHeld
  // roomFor); the brain checks again. It only sets a flag the brain's next check reads: nothing runs on this PC.
  if (verb === "run-anyway" || verb === "run-anyway-cancel") {
    if (a[0] === "build") return verb === "run-anyway" && a.length === 2 && /^\d{1,6}$/.test(a[1]) ? a : null;
    if (a[0] !== "review" || !/^([\w.-]+\/[\w.-]+#[1-9]\d{0,8}@[a-f0-9]{40}|\d{1,6})$/.test(a[1] ?? "")) return null;
    if (a.length === 2) return a;
    if (verb !== "run-anyway" || a.length !== 3 || !/^[A-Za-z][\w-]{0,39}$/.test(a[2])) return null;
    return offeredProvider(a[1], a[2]) ? a : null;
  }
  // Held merges (2.12): the Merge and track and Hold buttons of a held-merge card take one PR number. The brain acts only
  // on the commit the card was raised for, and its tick re-checks approval, green checks and open threads first.
  // Options for a jammed PR: the PR number and which option. The brain refuses one that is no longer on the card.
  if (verb === "jam-pick") return a.length === 2 && /^\d{1,6}$/.test(a[0]) && /^[0-3]$/.test(a[1]) ? a : null;
  if (["hold-merge", "hold-keep"].includes(verb)) return a.length === 1 && /^\d{1,6}$/.test(a[0]) ? a : null;
  // Next in line (2026-12-07): okay takes Needs review off an issue, hide/unhide edit the builder's skip list,
  // tell saves an instruction for an issue's next build, close closes it with a one-line comment. The brain
  // re-checks each issue on GitHub and refuses what does not fit (closed, not assigned, a bot report).
  // Up next order (2026-12-07): reorder or drop the queued builds or reviews; the brain refuses numbers not queued.
  if (verb === "order") return a.length === 2 && ["build", "review"].includes(a[0]) && /^(none|\d{1,6}(,\d{1,6}){0,49})$/.test(a[1]) ? a : null;
  // focus <login,login,...|none> <hours>: review only these people's PRs (core/focus.mjs). Logins and a fixed timer only;
  // the brain also refuses a login that is not on its team list.
  if (verb === "focus") return a.length === 2 && /^(none|[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}(?:,[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}){0,9})$/.test(a[0]) && /^(0|1|2|4|8|24|72)$/.test(a[1]) && (a[0] !== "none" || a[1] === "0") ? a : null;
  // Priority and deadline (2.31): one issue named owner/repo#n and one level, or one day as YYYY-MM-DD (none clears it).
  // Nothing else of the issue can be changed this way; the brain checks the repository, the owner and the real date again.
  if (verb === "priority" || verb === "due") { if (a.length !== 2) return null; try { parseSet(verb, a[0], a[1]); return a; } catch { return null; } }
  // A decision on a held issue: the issue, the option and the id of the brief that was on screen. Only numbers reach the
  // brain; the words it posts or hands to the builder are its own, and it refuses an old brief.
  // Several at once, the states of what was sent, and taking one back. Saving is instant; the brain sends in the background.
  if (verb === "decide-all") return a.length === 1 && /^\d{1,6}:[0-3]:\d{1,15}(,\d{1,6}:[0-3]:\d{1,15}){0,39}$/.test(a[0]) ? a : null;
  if (verb === "decide-list") return a.length === 0 ? a : null;
  // Issue analysis (2.32): the list and one issue are read-only; Re-analyze only saves the click for the brain's background
  // worker. A key is "<repo name>#<number>"; the brain checks again that the issue is on its list.
  if (verb === "analysis-list") return a.length === 0 ? a : null;
  if (verb === "analysis-get" || verb === "analysis-redo") return a.length === 1 && /^[a-z0-9][\w.-]{0,60}#[1-9]\d{0,6}$/i.test(a[0]) ? a : null;
  if (verb === "decide-drop") return a.length === 1 && /^\d{1,6}$/.test(a[0]) ? a : null;
  if (verb === "decide") return a.length === 3 && /^\d{1,6}$/.test(a[0]) && /^[0-3]$/.test(a[1]) && /^\d{1,15}$/.test(a[2]) ? a : null;
  if (["okay", "hide", "unhide"].includes(verb)) return a.length === 1 && /^\d{1,6}$/.test(a[0]) ? a : null;
  if (["tell", "close"].includes(verb)) {
    if (a.length !== 2 || !/^\d{1,6}$/.test(a[0])) return null;
    const t = a[1].split("").map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("").replace(/\s+/g, " ").trim();
    return t && t.length <= 500 && !t.startsWith("-") ? [a[0], t] : null; // a leading "-" would read as an option
  }
  // PC guard and restart (2026-12-08): proc-stop and proc-ignore take one "<pid>-<startMs>" id from a runaway card (the brain checks it
  // against its own list and the start time before it kills anything); restart takes one word.
  if (verb === "proc-stop" || verb === "proc-ignore") return a.length === 1 && /^\d{1,9}-\d{10,14}$/.test(a[0]) ? a : null;
  if (verb === "restart") return a.length === 1 && ["idle", "2h", "tomorrow", "snooze", "now", "later", "cancel"].includes(a[0]) ? a : null;
  if (verb === "handoff") return a.length === 2 && /^[a-z][a-z0-9-]{0,19}$/.test(a[0]) && /^[a-f0-9]{12}$/.test(a[1]) ? a : null; // a target name the brain defines (any agent; "copy" copies) and a card key only: the brain derives the card, the pack and every path
  if (verb === "fix") return a.length === 1 && a[0] === "docker" ? a : null; // ap.mjs refuses while one runs
  if (verb === "note") { // one free-text argument: control characters become spaces, 1 to 500 characters
    if (a.length !== 1) return null;
    const t = a[0].split("").map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("").trim();
    return t && t.length <= 500 && !t.startsWith("-") ? [t] : null; // a leading "-" would read as an option
  }
  if (verb === "defaults") return a.length === 0 ? a : null; // every rule.* setting back to its default (the brain keeps a copy first)
  if (verb === "meter") return a.length === 0 ? a : null; // ap.mjs refuses a second read within 5 minutes
  // Issue sync (2026-12-07): sync starts the check of your open issues now (the brain refuses a second one while it
  // runs); sync-apply does one proposed comment, after the Okay step in the page.
  if (verb === "sync") return a.length === 0 ? a : null;
  if (verb === "sync-apply") return a.length === 1 && /^[\w.][\w.-]{0,39}:\d{1,6}$/.test(a[0]) ? a : null;
  // rule.* keys are the brain's rules catalog (Pitwall Settings > Rules); the brain checks each against its catalog.
  // A brain's own rule.* setting may hold a comment ("/check", "jenkins rebuild") or a web address with {placeholders}
  // (2026-12-10, CI trigger): one line, no leading "-", up to 400 characters. The brain checks it against its catalog;
  // execFile passes it as one argument with no shell, so spaces and & are safe.
  // A setting that runs something on this PC (a command line) is never set from the panel, which is reachable over
  // Tailscale: refuse any rule key the brain marks readOnly, and any whose last part names a command, whatever the
  // brain says (2026-12-10, CI trigger "Run a command"; the brain refuses it too).
  if (verb === "set" && a.length === 2 && /^route\.roles(?:\.|$)/.test(a[0])) {
    try {
      const builder = DEMO ? null : join(DATA, "builder.config.json");
      const managed = !DEMO && Array.isArray(BRAIN) && BRAIN.includes(builder);
      const file = managed ? JSON.parse(readFileSync(builder, "utf8")).setupRoute : undefined;
      validateRoleSetting(DEMO ? demo.routeConfig() : loadRouteConfig(file), a[0], a[1]);
      return a;
    }
    catch { return null; }
  }
  // Provider definitions and executable/path fields are local-only, even if a custom brain lists them in setKeys.
  if (verb === "set" && a.length === 2 && /(^|\.)(providers?|roles|otherBuilder|command|argv|args|executable|shell|cwd|configDir|paths?|meters?|tools|models|timeoutMs|timeoutSeconds|stdin|input|reviewMcpConfig|reviewAllowedTools|engine|capability|checkedBy|jobCost)(\.|$)/i.test(a[0])) return null;
  if (verb === "set" && a.length === 2 && /^rule\./.test(a[0]) && (/command$/i.test(a[0].split(".").at(-1)) || cache.data?.rules?.catalog?.find?.((r) => r?.key === a[0].slice(5))?.readOnly)) return null;
  // A row that still needs something in a local config file can only be turned off; the brain refuses it too.
  if (verb === "set" && a.length === 2 && /^rule\./.test(a[0]) && a[1] !== "false" && cache.data?.rules?.catalog?.find?.((r) => r?.key === a[0].slice(5))?.needs) return null;
  // A value set from the panel never reads this PC's environment: {env:NAME} (a CI token in a trigger URL) stays in the local config file.
  if (verb === "set" && a.length === 2 && /\{env:/i.test(String(a[1]))) return null;
  if (verb === "set") return a.length === 2 && (SET_KEYS.has(a[0]) ? /^[\w.][\w.\/:-]{0,79}$/.test(a[1]) : /^rule\.[\w.]{1,60}$/.test(a[0]) && /^(?!-)[^\x00-\x1f"<>`]{1,1000}$/.test(a[1])) ? a : null; // rule values up to 1000 (PR setup label lists); other keys up to 80 safe characters, so vendor/model:free passes; never a leading "-"
  return null;
}

// ---- logs: only from known folders ------------------------------------------------------------
function logFile(kind, id) {
  if(kind==="review" && reviewFile(cache.data?.watcher?.prs??[],id))return join(WATCHER,"runs",id);
  if (kind === "builder") return join(BUILDER, "builder.log");
  if (kind === "watcher") return join(WATCHER, "watcher.log");
  if (kind === "events") return join(AP, "events.jsonl");
  if (kind === "handoff" && /^[\w-]{1,40}(\.[a-z][a-z0-9-]{0,19})?\.(md|log)$/.test(id)) return join(AP, "handoffs", id);
  if (kind === "fix" && /^[\w.-]+\.log$/.test(id) && !id.includes("..")) return join(AP, "fixes", id);
  if (kind === "run" && /^[\w.-]+$/.test(id) && !id.includes("..")) return join(RUNS, id, "run.log");
  if (kind === "review" && /^\d{1,6}$/.test(id)) {
    const dir = join(WATCHER, "runs");
    const files = readdirSync(dir).filter((f) => new RegExp(`-[\\w.-]{1,40}-${id}\\.log$`).test(f)).sort();
    return files.length ? join(dir, files.at(-1)) : null;
  }
  return null;
}

// The Review log window's plain steps (review-steps.mjs), with what the watcher says happens next for this PR.
const usualCache = { at: 0, v: {} };
function reviewStepsFor(f) {
  try {
    if (Date.now() - usualCache.at > 10 * 60_000) {
      usualCache.at = Date.now();
      try { usualCache.v = usualMinutes(tailLines(join(WATCHER, "timings.jsonl"), 200, 1_000_000).map((l) => { try { return JSON.parse(l); } catch { return null; } })); } catch { usualCache.v = {}; }
    }
    const name = basename(f), n = Number(/-(\d{1,9})\.log$/.exec(name)?.[1]);
    const all = cache.data?.watcher?.prs, rows = (all ?? []).filter((p) => p.n === n);
    // before the first state read (just after a restart) a log written in the last 2 minutes counts as running
    const live = Array.isArray(all) ? rows.some((p) => p.status === "active" && p.progress?.logFile === name) : Date.now() - statSync(f).mtimeMs < 120_000;
    const r = reviewSteps(tailLines(f, 20_000, 3_000_000), { live, usual: usualCache.v });
    const row = rows.find((p) => p.status !== "active") ?? rows.find((p) => p.stalled);
    const next = r.finished && !r.failed ? null : row?.step ? String(row.step).slice(0, 300) : null; // the watcher's own words
    return { live, plain: { ...r, next } };
  } catch { return {}; }
}

// A builder job's plain steps (log-steps.mjs): live while the builder lists its run folder, with its result.json read
// for the outcome (the stream can say success while the job failed) and what the build queue says happens next.
function runStepsFor(f, id) {
  try {
    const dir = dirname(f);
    const jobs = (() => { const d = cache.data?.builderDetail; if (!d) return null; return [...(Array.isArray(d.jobs) ? d.jobs : []), d.job, cache.data?.builder?.job].filter((j) => j && typeof j === "object"); })();
    const live = jobs ? jobs.some((j) => String(j.runDir ?? "").split(/[\\/]/).pop() === id) : Date.now() - statSync(f).mtimeMs < 120_000;
    const json = (n) => { try { return JSON.parse(readFileSync(join(dir, n), "utf8")); } catch { return null; } };
    const r = runPlain(id, { lines: streamLines(f), result: json("result.json"), receipt: json("receipt.json"), live, queue: cache.data?.buildQueue });
    return r ? { live: live && r.finished !== true, plain: r } : { live };
  } catch { return {}; }
}
// A stream log for steps: whole up to 3 MB; a longer one (a long job passes 10 MB) as its first megabyte, a gap, and its
// last 3 MB, so the early steps and the start time are there too.
function streamLines(f) {
  return statSync(f).size > 4_000_000 ? [...headLines(f, 1_000_000), GAP, ...tailLines(f, 20_000, 3_000_000)] : tailLines(f, 40_000, 4_000_000);
}
const headLines = (f, maxBytes) => {
  let fd;
  try {
    const len = Math.min(statSync(f).size, maxBytes), buf = Buffer.alloc(len);
    fd = openSync(f, "r"); readSync(fd, buf, 0, len, 0);
    const lines = buf.toString("utf8").split("\n"); lines.pop(); // the last line is cut in the middle
    return lines.map((l) => l.replace(/\r$/, "")).filter(Boolean);
  } catch { return []; } finally { if (fd !== undefined) closeSync(fd); }
};
// Every log window gets its plain view from here: steps where the log has phases, a one-line summary where it has none.
function plainFor(kind, id, f, raw) {
  if (kind === "review") return reviewStepsFor(f);
  if (kind === "run") { const r = runStepsFor(f, id); return r.plain ? r : { ...r, plain: textSummary("run", raw) }; }
  // a self-heal or hand-off run is stream-json too: steps when it has them, else one line
  let live = false; try { live = Date.now() - statSync(f).mtimeMs < 120_000; } catch { return { plain: textSummary(kind, raw) }; }
  const steps = /\.log$/.test(f) && raw.some((l) => l.startsWith("{")) ? builderSteps(streamLines(f), { live }) : null;
  return steps ? { live: live && !steps.finished, plain: steps } : { plain: textSummary(/\.md$/.test(f) ? kind : kind === "handoff" ? "text" : kind, raw) };
}

// Review and build logs are Claude's stream-json: turn each event into one plain line.
function readableLog(lines) {
  const out = [];
  for (const l of lines) {
    let e; try { e = JSON.parse(l); } catch { out.push(l); continue; }
    if (e.type === "system") { if (e.subtype === "init") out.push(`▶ started (${e.model ?? "model ?"})`); continue; }
    if (e.type === "result") { out.push(`■ finished: ${e.subtype ?? ""}${e.duration_ms ? " after " + Math.round(e.duration_ms / 60000) + " min" : ""}`); if (e.result) out.push("  " + String(e.result).replace(/\s+/g, " ")); continue; }
    for (const c of e.message?.content ?? []) {
      if (c.type === "text" && c.text?.trim()) out.push((e.type === "assistant" ? "» " : "  ") + c.text.trim().replace(/\s+/g, " "));
      else if (c.type === "tool_use") { const i = c.input ?? {}; out.push(`  → ${c.name}: ${String(i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.prompt ?? JSON.stringify(i)).replace(/\s+/g, " ").slice(0, 200)}`); }
      else if (c.type === "tool_result" && c.is_error) out.push(`  ✗ ${String(typeof c.content === "string" ? c.content : JSON.stringify(c.content)).replace(/\s+/g, " ").slice(0, 240)}`);
    }
  }
  return out;
}

// ---- http -------------------------------------------------------------------------------------
let PORT = BASE_PORT;
const PAGE = join(CODE, "index.html");
const HELP = join(CODE, "..", "docs", "how-it-works.md"); // the How it works page shows this file (the desktop app bundles it next to server/)
// Phone access (optional, config.json "phone"): the panel also listens on this PC's Tailscale address and
// asks `tailscale whois` who the caller is. Only the owner's own (untagged) devices get in; anyone else on
// the tailnet gets 403. Traffic on the tailnet is already encrypted by WireGuard.
const PH = CFG.phone ?? {};
const TS_IP = DEMO ? null : PH.tailscaleIp ?? null; // no phone door without it, and never in the demo
const TS_NAMES = new Set([TS_IP, ...(PH.hostNames ?? [])].filter(Boolean));
const OWNER = String(PH.ownerLogin ?? "").toLowerCase();
// The tailscale command: the Windows install path there, plain "tailscale" on PATH elsewhere (on a Mac without the
// command line tool set phone.tailscaleExe to /Applications/Tailscale.app/Contents/MacOS/Tailscale).
const TS_EXE = PH.tailscaleExe ?? (process.platform === "win32" ? "C:\\Program Files\\Tailscale\\tailscale.exe" : "tailscale");
const whoCache = new Map(); // ip -> { ok, at }
const whoBusy = new Map(); // ip -> promise, so a burst of requests asks tailscale once
// Asks tailscale who the caller is without blocking the event loop. A yes is remembered 10 minutes,
// a no or a failure only 15 seconds (so a slow or restarting tailscale does not lock the phone out for long).
function ownerDevice(ip) {
  const hit = whoCache.get(ip);
  if (hit && Date.now() - hit.at < (hit.ok ? 10 * 60_000 : 15_000)) return Promise.resolve(hit.ok);
  if (whoBusy.has(ip)) return whoBusy.get(ip);
  const p = new Promise((resolve) => {
    execFile(TS_EXE, ["whois", "--json", ip], { encoding: "utf8", timeout: 5000, windowsHide: true }, (err, out) => {
      let ok = false;
      if (!err) try { const w = JSON.parse(out); ok = String(w?.UserProfile?.LoginName ?? "").toLowerCase() === OWNER && !(w?.Node?.Tags?.length); } catch {}
      whoCache.set(ip, { ok, at: Date.now() });
      whoBusy.delete(ip);
      resolve(ok);
    });
  });
  whoBusy.set(ip, p);
  return p;
}
const viaTailnet = (req) => req.socket.localAddress === TS_IP;
const hostOnly = (h) => String(h ?? "").replace(/:\d+$/, "");
// HTTPS through `tailscale serve` (scripts/phone-https.mjs): serve proxies from 127.0.0.1, so the socket looks local. Such a request
// has a Host ending in .ts.net or a Tailscale-User-Login header, and is let in only when that login is the owner's (else 403).
const viaServe = (req) => !viaTailnet(req) && (/\.ts\.net$/i.test(hostOnly(req.headers.host)) || req.headers["tailscale-user-login"] !== undefined);
const serveOwner = (req) => OWNER !== "" && String(req.headers["tailscale-user-login"] ?? "").toLowerCase() === OWNER && /\.ts\.net$/i.test(hostOnly(req.headers.host));
const hostOk = async (req) => viaTailnet(req)
  ? TS_NAMES.has(hostOnly(req.headers.host)) && await ownerDevice(String(req.socket.remoteAddress ?? "").replace(/^::ffff:/, ""))
  : viaServe(req) ? serveOwner(req) : req.headers.host === `127.0.0.1:${PORT}`;
const originOk = (req) => viaTailnet(req) ? req.headers.origin === `http://${req.headers.host}` : viaServe(req) ? req.headers.origin === `https://${req.headers.host}` : req.headers.origin === `http://127.0.0.1:${PORT}`;
// Nobody may put the panel in a frame (clickjacking): both headers go on every response, the page and the API.
// No script-src: the page has inline script.
const SECURITY = { "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'" };
const send = (res, code, body, type = "application/json") => { res.writeHead(code, { ...SECURITY, "content-type": type + "; charset=utf-8", "cache-control": "no-store" }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
// A file kept in memory and read again when its modified time changes, so live edits to index.html still show.
const fileCache = new Map();
function cachedFile(file, encoding) {
  const m = statSync(file).mtimeMs, hit = fileCache.get(file);
  if (hit && hit.m === m) return hit.v;
  const v = readFileSync(file, encoding); fileCache.set(file, { m, v }); return v;
}
// Home-screen app (PWA): the manifest and the icons (made by scripts/make-web-icons.mjs into server/static/).
const STATIC = {
  "/favicon.png": ["favicon.png", "image/png"], "/apple-touch-icon.png": ["apple-touch-icon.png", "image/png"],
  "/icon-192.png": ["icon-192.png", "image/png"], "/icon-512.png": ["icon-512.png", "image/png"], "/icon-maskable-512.png": ["icon-maskable-512.png", "image/png"],
};
const MANIFEST = JSON.stringify({
  name: "Pitwall", short_name: "Pitwall", description: "Steer your background AI coding agents", start_url: "/#overview", scope: "/", display: "standalone",
  background_color: "#16191d", theme_color: "#16191d", // the page's dark colour (index.html theme-color)
  icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }, { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
});
const sendAsset = (res, type, body) => { res.writeHead(200, { ...SECURITY, "content-type": type, "cache-control": "public, max-age=86400" }); res.end(body); };

const server = http.createServer(async (req, res) => {
  try {
    if (!(await hostOk(req))) return send(res, 403, { error: "bad host" });
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (req.method === "GET" && url.pathname === "/") return send(res, 200, cachedFile(PAGE, "utf8"), "text/html");
    if (req.method === "GET" && url.pathname === "/manifest.webmanifest") return sendAsset(res, "application/manifest+json; charset=utf-8", MANIFEST);
    if (req.method === "GET" && STATIC[url.pathname]) {
      let buf = null; try { buf = cachedFile(join(CODE, "static", STATIC[url.pathname][0])); } catch {}
      return buf ? sendAsset(res, STATIC[url.pathname][1], buf) : send(res, 404, { error: "icon not generated: run node scripts/make-web-icons.mjs" });
    }
    if (req.method === "GET" && url.pathname === "/api/help") { let md = null; try { md = cachedFile(HELP, "utf8"); } catch {} return send(res, 200, { md }); }
    if (req.method === "GET" && url.pathname === "/api/ping") return send(res, 200, { ok: true, port: PORT });
    if (url.pathname === "/api/efficiency") {
      if (req.method === "GET") return send(res,200,efficiencyState());
      if (req.method !== "POST") return send(res,405,{error:"Unsupported method"});
      if (!originOk(req)) return send(res,403,{error:"Invalid origin"});
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")) return send(res,415,{error:"JSON only"});
      let raw="";
      for await (const chunk of req) { raw+=chunk; if(raw.length>100) return send(res,413,{error:"Too large"}); }
      let body;
      try { body=JSON.parse(raw); } catch {}
      if (!setMode(body,DATA,DEMO)) return send(res,400,{error:"Choose Assist, Observe or Off"});
      if (DEMO) demoMode=body.mode;
      efficiencyCache=null;
      return send(res,200,efficiencyState());
    }
    if (req.method === "GET" && url.pathname === "/api/state") { if (!cache.data) await refresh(); return send(res, 200, payload()); }
    if (req.method === "GET" && url.pathname === "/api/events") {
      res.writeHead(200, { ...SECURITY, "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(`data: ${lastBody ?? JSON.stringify(payload())}\n\n`);
      sub.add(res);
      const ping = setInterval(() => { try { res.write(": keep\n\n"); } catch {} }, 25_000); // a comment line keeps proxies from closing a quiet connection
      req.on("close", () => { sub.delete(res); clearInterval(ping); });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/activity") {
      const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days")) || 7));
      if (DEMO) return send(res, 200, { days, rows: demo.activity(days) });
      const own = cache.data?.extra?.activityAll; // brain-supplied history, if any
      return send(res, 200, { days, rows: own ? own.filter((r) => Date.parse(r.t) >= Date.now() - days * 864e5) : activity(days, 3000) });
    }
    // Fallback ladder (2026-12-03): what the router would pick for each kind of job now. The brain's `ladder --json`, cached 30 s.
    if (req.method === "GET" && url.pathname === "/api/ladder") {
      if (DEMO) return send(res, 200, demo.ladder());
      if (Date.now() - ladderCache.at > 30_000) {
        const r = await runAp(["ladder", "--json"], 30_000);
        try { ladderCache = { at: Date.now(), v: JSON.parse(r.output) }; } catch { if (!ladderCache.v) return send(res, 200, { error: r.noBrain ? "No brain is set." : "The brain gave no ladder." }); }
      }
      return send(res, 200, ladderCache.v);
    }
    // Where it went (2026-12-09): which jobs used each account's windows. The brain's `usage --json`, asked only when the
    // Accounts page is open, at most once a minute; the brain keeps its own 5 minute cache. A brain without it: no section.
    if (req.method === "GET" && url.pathname === "/api/usage") {
      if (DEMO) return send(res, 200, demo.usage());
      if (Date.now() - usageCache.at > 60_000 && !usageCache.busy) {
        usageCache.busy = true;
        try {
          const r = await runAp(["usage", "--json"], 60_000);
          let v = null; try { v = JSON.parse(r.output)?.usageBreakdown ?? null; } catch {}
          if (v && Array.isArray(v.accounts)) usageCache.v = v;
          else if (!usageCache.v) usageCache.none = r.noBrain ? "No brain is set." : "The brain gives no usage breakdown.";
          usageCache.at = Date.now();
        } finally { usageCache.busy = false; }
      }
      return send(res, 200, usageCache.v ? { usageBreakdown: usageCache.v } : { error: usageCache.none ?? "Not read yet." });
    }
    if (req.method === "GET" && url.pathname === "/api/log") {
      const kind = url.searchParams.get("kind") ?? "", id = url.searchParams.get("id") ?? "";
      if (DEMO) return send(res, 200, demo.log(kind, id));
      let f = null; try { f = logFile(kind, id); } catch {}
      if (!f && !BRAIN_DEFAULT && /^[a-z][\w-]{0,19}$/i.test(kind) && /^[\w.-]{0,80}$/.test(id)) { // a custom brain may print its own logs
        const r = await runAp(["log", kind, id], 30_000);
        try { const j = JSON.parse(r.output), lines = (j.lines ?? []).map(String).slice(-400); return send(res, 200, { name: String(j.name ?? kind), lines, plain: textSummary(kind, lines) }); } catch {}
      }
      if (!f) return send(res, 404, { error: "no such log" });
      const day = kind === "builder" || kind === "watcher"; // their summary counts a whole day, so read enough lines for it
      const full = tailLines(f, kind === "run" || kind === "review" || kind === "handoff" ? 600 : day ? 5000 : 200, day ? 8_000_000 : 3_000_000); // a hand-off pack is read from the top: keep all of it
      const raw = day ? full.slice(-200) : full;
      const lines = (kind === "run" || kind === "review" ? readableLog(raw).slice(-250) : raw).map((l) => (l.length > 700 ? l.slice(0, 700) + " ..." : l));
      return send(res, 200, { name: basename(f), lines, ...plainFor(kind, id, f, full) });
    }
    // Fixed actions (2.26.0): the body may hold only the action name and the confirm flag; no path, command or URL.
    const fixedBody = async () => {
      if (!originOk(req)) return [403, { error: "bad origin" }];
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")) return [415, { error: "json only" }];
      let raw = ""; for await (const ch of req) { raw += ch; if (raw.length > 200) return [413, { error: "too big" }]; }
      let b; try { b = JSON.parse(raw); } catch { return [400, { error: "bad json" }]; }
      if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).some((k) => !["action", "confirm"].includes(k))) return [400, { error: "only action and confirm" }];
      return [0, b];
    };
    // Update this checkout from GitHub (Settings > Updates). Check = fetch and compare; apply needs the confirm step.
    if (url.pathname === "/api/update") {
      const root = join(CODE, "..");
      if (req.method === "GET") return send(res, 200, DEMO ? demo.update() : { ...(await updateStatus({ root, cfg: CFG })), restartsWith: updateConfig(CFG).restartTask ? "task" : "self" });
      if (req.method !== "POST") return send(res, 405, { error: "GET or POST" });
      const [code, b] = await fixedBody();
      if (code) return send(res, code, b);
      if (b.action === "check") return send(res, 200, DEMO ? demo.update() : await updateStatus({ root, cfg: CFG, fetch: true }));
      if (b.action !== "apply") return send(res, 400, { error: "check or apply" });
      if (b.confirm !== "confirmed") return send(res, 400, { ok: false, why: "Updating needs the confirm step in the panel." });
      if (DEMO) return send(res, 200, { ok: false, why: "The demo does not update itself." });
      const r = await applyUpdate({ root, cfg: CFG });
      if (r.updated) {
        r.restarting = true;
        const task = updateConfig(CFG).restartTask;
        try { spawnChild(process.execPath, [join(CODE, "restart.mjs"), String(process.pid), ...(task ? ["--task", task] : []), "--", ...process.argv.slice(2)], { detached: true, stdio: "ignore", windowsHide: true }).unref(); } catch { r.restarting = false; }
        if (r.restarting) setTimeout(() => process.exit(0), 800);
      }
      return send(res, 200, r);
    }
    // TokenEconomizer (optional plugin): what it learned, read-only; and the fixed Set up action with the confirm step.
    if (url.pathname === "/api/tokeneconomizer") {
      if (req.method === "GET") return send(res, 200, DEMO ? demo.tokenEconomizer() : te.cachedStatus({ cfg: CFG }) ?? { pending: true });
      if (req.method !== "POST") return send(res, 405, { error: "GET or POST" });
      const [code, b] = await fixedBody();
      if (code) return send(res, code, b);
      if (b.action !== "setup") return send(res, 400, { error: "setup only" });
      if (b.confirm !== "confirmed") return send(res, 400, { ok: false, why: "Setting up needs the confirm step in the panel." });
      if (DEMO) return send(res, 200, { ok: false, why: "The demo installs nothing." });
      if (viaTailnet(req) || viaServe(req)) return send(res, 403, { ok: false, why: "Set it up from the panel on this PC." });
      return send(res, 200, await te.setup({ cfg: CFG }));
    }
    // Setup: only on this PC (never through the phone door), never in the demo.
    if (url.pathname === "/api/setup") {
      if (DEMO || !setup) return send(res, 404, { error: "no setup in the demo" });
      if (viaTailnet(req) || viaServe(req) || !/^(::ffff:)?127.0.0.1$/.test(String(req.socket.remoteAddress ?? ""))) return send(res, 403, { error: "Setup works only on this PC. Open the panel at 127.0.0.1 there." });
      if (req.method === "GET") return send(res, 200, await setup.status(url.searchParams.get("fresh") === "1"));
      if (req.method !== "POST") return send(res, 405, { error: "GET or POST" });
      if (!originOk(req)) return send(res, 403, { error: "bad origin" });
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return send(res, 415, { error: "json only" });
      let raw = ""; for await (const ch of req) { raw += ch; if (raw.length > 4000) return send(res, 413, { error: "too big" }); }
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, { error: "bad json" }); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return send(res, 400, { error: "bad body" });
      const pick = {}; for (const k of ["repo", "assignee", "label", "checkout", "model", "branchPrefix", "trustedAuthors", "mode"]) if (typeof body[k] === "string") pick[k] = body[k].slice(0, 300);
      const r = await setup.handle(String(body.step ?? ""), pick);
      if(r.body?.ok && String(body.step).endsWith("Project"))void extraProjects.refresh();
      return send(res, r.code, r.body);
    }
    // Docs PR pick buttons (2026-12-21): a pick or typed answer on a decision the repository lane left; the okay hands the
    // exact words to the lane, which on its normal pass writes the decision and posts them once (server/docs-picks.mjs).
    if (req.method === "POST" && url.pathname === "/api/docs-pick") {
      if (!originOk(req)) return send(res, 403, { error: "bad origin" });
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return send(res, 415, { error: "json only" });
      let raw = ""; for await (const ch of req) { raw += ch; if (raw.length > 8000) return send(res, 413, { error: "too big" }); }
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, { error: "bad json" }); }
      if (DEMO) return send(res, 200, { ok: true, output: "Saved (demo): nothing is posted." });
      const r = handlePick(DATA, body, { checker: join(BUILDER, "check-text.mjs") });
      refresh(true).catch(() => {});
      return send(res, r.code, r.body);
    }
    if (req.method === "POST" && url.pathname === "/api/do") {
      if (!originOk(req)) return send(res, 403, { error: "bad origin" });
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return send(res, 415, { error: "json only" });
      let raw = ""; for await (const ch of req) { raw += ch; if (raw.length > 4000) return send(res, 413, { error: "too big" }); }
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, { error: "bad json" }); }
      // Seat credits: the number typed from the provider's console (core/seat-credits.mjs). The panel saves it itself,
      // into the seat's own stateFile, so it works the same with any brain; the demo writes no files.
      if (body.verb === "seat-credits") {
        const [id, v] = Array.isArray(body.args) ? body.args.map(String) : [];
        if (!/^[A-Za-z][\w-]{0,39}$/.test(id ?? "") || !/^\d{1,9}(\.\d{1,4})?$/.test(v ?? "")) return send(res, 400, { ok: false, output: "Type the remaining credits as a number." });
        if (DEMO) return send(res, 200, { ok: true, output: `Saved: ${Number(v).toLocaleString("en-US")} credits left. (demo)` });
        let seat = null; try { seat = providersFor(loadRouteConfig()).find((p) => p.id === id)?.seat?.credits ?? null; } catch {}
        if (!seat) return send(res, 400, { ok: false, output: `${id} has no credit allowance in the provider config.` });
        const r = saveReading(seat, v);
        if (r.ok) refresh(true).catch(() => {});
        return send(res, r.ok ? 200 : 400, r);
      }
      // Seat price: what the seat costs a cycle in dollars, saved the same way, so the credits card and the reviewer
      // trial can turn credits into money.
      if (body.verb === "seat-price") {
        const [id, v] = Array.isArray(body.args) ? body.args.map(String) : [];
        if (!/^[A-Za-z][\w-]{0,39}$/.test(id ?? "") || !/^\d{1,6}(\.\d{1,2})?$/.test(v ?? "")) return send(res, 400, { ok: false, output: "Type the seat price in US dollars, e.g. 200." });
        if (DEMO) return send(res, 200, { ok: true, output: `Saved: the seat costs $${Number(v).toLocaleString("en-US")} a cycle. (demo)` });
        let seat = null; try { seat = providersFor(loadRouteConfig()).find((p) => p.id === id)?.seat?.credits ?? null; } catch {}
        if (!seat) return send(res, 400, { ok: false, output: `${id} has no credit allowance in the provider config.` });
        const r = savePrice(seat, v);
        if (r.ok) refresh(true).catch(() => {});
        return send(res, r.ok ? 200 : 400, r);
      }
      // Notion write cards (server/notion.mjs): Confirm writes exactly the card's words after a fresh check; Skip writes nothing.
      if (body.verb === "notion-confirm" || body.verb === "notion-skip") {
        const r = await notion.act(String(body.verb), Array.isArray(body.args) ? body.args.slice(0, 2) : []);
        refresh(true).catch(() => {});
        return send(res, r.code, r.body);
      }
      if (/^notion-sync-/.test(String(body.verb))) {
        const r = await notionSync.act(String(body.verb), Array.isArray(body.args) ? body.args.slice(0, 2) : []);
        if (r.body.start) void syncNotion(); else refresh(true).catch(() => {});
        return send(res, r.code, r.body);
      }
      if (body.verb === "set" && notionKey(Array.isArray(body.args) ? body.args[0] : "")) return send(res, 400, { ok: false, output: "Notion's own keys are set only in the local config file. Its two switches are in Settings, Notion." });
      if (body.verb === "set" && ownsKey(Array.isArray(body.args) ? body.args[0] : "")) {
        const r = panelSettings.set(body.args);
        if (r.ok) refresh(true).catch(() => {});
        return send(res, r.ok ? 200 : 400, r);
      }
      // Start on the Autopilot health row: the panel starts the watch itself, since the brain's watch is what stopped.
      if (body.verb === "start-part" && Array.isArray(body.args) && body.args[0] === "autopilot") {
        if (DEMO) return send(res, 200, { ok: true, output: "Starting the autopilot. (demo)" });
        if (!keepAlive.settings.ready) return send(res, 400, { ok: false, output: "Keep-alive is not set up in config.json (keepAlive)." });
        const d = keepAlive.tick({ force: true });
        return send(res, 200, { ok: true, output: d.go ? "Starting the autopilot." : "The autopilot is already running." });
      }
      const args = argsFor(String(body.verb), body.args);
      const bare = Array.isArray(body.args) ? body.args.map(String) : [];
      if (!args) return send(res, 400, { ok: false, output: body.verb === "set" && bare.length === 2 && riskyOn(bare[0], bare[1]) ? "Turning this on needs the confirm step in the panel." : `not allowed: ${String(body.verb).slice(0, 20)}` });
      let r = DEMO ? demo.act(String(body.verb), args) : await runAp([String(body.verb), ...args], 330_000);
      if (body.verb === "defaults" && r.ok) { const own = panelSettings.defaults(); r = { ...r, ok: own.ok, output: [r.output, own.output].filter(Boolean).join(" ") }; }
      // Start after any in-flight read so a pre-action snapshot cannot confirm the switch.
      const fresh = inflight ? inflight.then(() => refresh(true)) : refresh(true);
      if (r.ok && ["resume", "pause", "stop"].includes(body.verb)) {
        await fresh;
        return send(res, 200, { ...r, state: payload() });
      }
      fresh.catch(() => {});
      return send(res, 200, r);
    }
    send(res, 404, { error: "not found" });
  } catch (e) { send(res, 500, { error: String(e.message ?? e).slice(0, 200) }); }
});

// One server only. Two guards, because a busy server can be slow to answer for many seconds (2026-12-08: slow pings made
// every spare start think nothing was running, and they piled up).
// 1) A lock file in DATA: pid plus a heartbeat (the file's modified time). A live pid with a fresh heartbeat means a copy is
//    running, so this one exits. A dead pid or an old heartbeat is stale and is taken over.
// 2) The port check: a port that accepts the connection but answers slowly is still a Pitwall; only a clear "not Pitwall" moves on.
const LOCK = join(DATA, "server.lock"), LOCK_FRESH_MS = 3 * 60_000;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
function takeLock() {
  if (DEMO) return;
  for (let i = 0; i < 2; i++) {
    try { writeFileSyncReal(LOCK, String(process.pid), { flag: "wx" }); break; } catch (e) {
      if (e.code !== "EEXIST") return; // cannot lock (read-only folder): carry on without
      let pid = 0, fresh = false;
      try { pid = Number(readFileSync(LOCK, "utf8").trim()) || 0; fresh = Date.now() - statSync(LOCK).mtimeMs < LOCK_FRESH_MS; } catch {}
      if (pid && pid !== process.pid && fresh && alive(pid)) { console.error(`another Pitwall (pid ${pid}) holds ${LOCK}: exiting`); process.exit(0); }
      try { writeFileSyncReal(LOCK, String(process.pid)); break; } catch { return; } // stale: take it over
    }
  }
  const beat = setInterval(() => { try { const t = new Date(); utimesSync(LOCK, t, t); } catch {} }, 30_000); beat.unref();
  process.on("exit", () => { try { if (readFileSync(LOCK, "utf8").trim() === String(process.pid)) unlinkSync(LOCK); } catch {} });
}
// "yes" a Pitwall answered, "busy" the port took the connection but gave no answer in time, "no" anything else.
async function pitwallAt(p, tries = 3, timeoutMs = 6000) {
  let busy = false;
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`http://127.0.0.1:${p}/api/ping`, { signal: AbortSignal.timeout(timeoutMs) }); if ((await r.json()).ok === true) return "yes"; busy = false; }
    catch (e) { busy = e?.name === "TimeoutError" || e?.name === "AbortError"; }
    if (i < tries - 1) await new Promise((r) => setTimeout(r, 500));
  }
  return busy ? "busy" : "no";
}
const isPitwall = async (p, tries, timeoutMs) => (await pitwallAt(p, tries, timeoutMs)) !== "no";
const savedPort = () => { try { return Number(readFileSync(join(DATA, "port.txt"), "utf8").trim()) || null; } catch { return null; } };
takeLock();
{ const p = !DEMO && savedPort(); if (p && await isPitwall(p)) process.exit(0); } // the port in port.txt already answers (or is just slow): nothing to do

function listen(port) {
  PORT = port;
  server.once("error", async (e) => {
    if (e.code !== "EADDRINUSE" || port >= BASE_PORT + 20) { console.error(e); process.exit(1); }
    // The configured port is taken: if that is a Pitwall (maybe just slow), this copy is a duplicate and exits.
    if (!DEMO && port === BASE_PORT && await isPitwall(port)) process.exit(0);
    listen(port + 1);
  });
  server.listen(port, "127.0.0.1", async () => {
    if (DEMO) console.log(`demo panel: http://127.0.0.1:${port}`);
    else {
      // Never overwrite port.txt while another live Pitwall is named in it.
      const other = savedPort();
      if (other && other !== port && await isPitwall(other, 2)) console.error(`another Pitwall answers on port ${other}: leaving port.txt alone`);
      else writeFileSync(join(DATA, "port.txt"), String(port));
    }
    loop(); if (!DEMO) listenTailnet();
  });
}
listen(BASE_PORT);
if(!DEMO){void extraProjects.refresh();setInterval(extraProjects.refresh,180000).unref()}
// Background passes. Each timer always runs and looks at its own switch first, so a switch in Settings works at once.
function every(ms, first, name, on, pass) {
  let busy = false;
  const go = () => { if (busy || !on()) return; busy = true; Promise.resolve().then(pass).catch((e) => console.log(`${name}: ${e.message}`)).finally(() => { busy = false; }); };
  setTimeout(go, first).unref(); if (ms) setInterval(go, ms).unref();
  return go;
}
const say = (m) => console.log(m);
let notionAt = 0, syncAt = 0;
const dueIn = (at, min) => Date.now() - at >= min * 60_000 - 5000;
const notionPass = every(DEMO ? 0 : 60_000, DEMO ? 500 : 30_000, "notion", () => notion.settings.on && dueIn(notionAt, notion.settings.everyMin), () => { notionAt = Date.now(); return notion.refresh().then(() => refresh(true)); });
const syncPass = every(DEMO ? 0 : 60_000, DEMO ? 500 : 45_000, "notion sync", () => notionSync.settings.on && dueIn(syncAt, notionSync.settings.everyMin), () => { syncAt = Date.now(); return syncNotion(); });
kick.notion = () => { notionPass(); syncPass(); };
if (!DEMO) {
  every(60_000, 120_000, "keep-alive", () => keepAlive.settings.on, () => keepAlive.tick());
  // A stop is asked again right before it happens, so turning cleanup or its stops off also ends a pass under way.
  const stop = (pid, startMs) => { const s = cleanupSettings(CFG); return s.on && s.live ? stopProc(pid, startMs) : { ok: false, why: "switched off" }; };
  kick.cleanup = every(5 * 60_000, 60_000, "cleanup", () => cleanupSettings(CFG).on, () => cleanupTick(CFG, { log: say, dataDir: DATA, stop }));
  kick.dockerPorts = every(60_000, 0, "docker ports", () => dockerPortsSettings(CFG).on, () => dockerPortsTick(CFG, { log: say }));
  // Docker's engine (core/docker-engine.mjs): its state for the queues, the recovery order, the doctor, and what closed it.
  kick.dockerEngine = every(60_000, 0, "docker engine", () => dockerEngineSettings(CFG).on, () => dockerEngineTick(CFG, { log: say }));
}
if (!DEMO && listOf(LOWER).length) { const lower = () => lowerPass(LOWER).then((done) => { for (const d of done) console.log(`priority: ${d.name} ${d.pid} set to idle${d.ok ? "" : " failed: " + d.error}`); }).catch(() => {}); void lower(); setInterval(lower, 5 * 60_000).unref(); }

// Phone door: same handler on the Tailscale address (door.mjs): port 80 (http://<name>), else 47800, back to 80 when it frees.
// The state goes into the payload, and into door.json so ap.mjs --json can raise a needsYou entry.
let phoneDoor = { state: TS_IP && !DEMO ? "starting" : "off", url: null, port: null, holder: null, why: TS_IP ? null : "no phone settings in config.json", at: new Date().toISOString() };
function saveDoor(d) { phoneDoor = d; try { writeFileSync(join(DATA, "door.json"), JSON.stringify(d)); } catch {} }
function listenTailnet() {
  if (!TS_IP || !OWNER) return saveDoor(phoneDoor);
  startDoor({ ip: TS_IP, name: PH.name ?? [...TS_NAMES].find((n) => !/^\d/.test(n)) ?? TS_IP, handler: server.listeners("request")[0], onChange: saveDoor });
  setInterval(() => saveDoor({ ...phoneDoor, at: new Date().toISOString() }), 5 * 60_000); // heartbeat: ap.mjs ignores an old file
}
