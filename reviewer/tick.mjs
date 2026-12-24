// The starter PR reviewer: one tick, run from a scheduler every few minutes. No model runs in this script. It asks
// GitHub which PRs need a review, picks a lane and a model for each, and starts at most `maxParallel` review runs.
//
//   node reviewer/tick.mjs [--config file]
//   node reviewer/tick.mjs --plan     read GitHub, print what it would start and why each PR is skipped, start nothing
//
// By default it is a dry run: a finished review is written to <dataDir>/runs/<run>/review.md and nothing is posted.
// Set "post": true in the config to post it as a plain PR comment.
import { takeLock, releaseLock } from "../core/tick-lock.mjs";
import { notionFor } from "../server/notion.mjs";
import { hint } from "../core/efficiency.mjs";
import { observeClaude, providerReset } from '../core/auto.mjs';
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { appendLog, gh, ghJson, hasFlag, killTree, loadConfig, now, paths, pidUp, prKey, readJson, readText, runName, slash, tailText, writeJsonAtomic } from "./common.mjs";
import { backoffMin, codexDecision, composeReview, eligibility, mapDecision, modelFor, MAX_RETRIES, parseRun, publishReview, reviewMode, splitVerdict, holdVerdict } from "./plan.mjs";
import { filesFromDiff, filterDiff, matcher, riskyFiles, triage } from "./triage.mjs";
import { assemble, readFixed, runHeader } from "./prompt.mjs";
import { compose, slim, syncNotes } from "./review-note.mjs";
import { reviewSteps } from "../server/review-steps.mjs";
import { readCodexWeek } from "./codexmeter.mjs";
import { spentThisWeek, startMap } from "./prmap.mjs";
import { routeNow, pacingState } from "../core/route.mjs"; // used only when the config has "router": true
import { loadRouteConfig } from "../core/config.mjs";
import { builderBusy } from "../core/usage-settings.mjs";
import { missingToolsPrompt } from "../core/providers.mjs";
import { activeLimit, clearLimit, hhmm, isLimitError, noteLimit } from "../core/ghlimit.mjs";
import { activeFocus, focusDecision, names, readFocus } from "../core/focus.mjs";
import { docsFirstConfig, docsHold, docsOutcome, docsWaitLine, MISSING } from "../core/docs-wait.mjs";
import { brokenNow as portsBroken, excuse as portsExcuse, readState as portsState } from "../core/docker-ports.mjs";
import { excusedNow as engineExcused, waitOver as dockerWaitOver } from "../core/docker-engine.mjs";

// A scheduler (cron) starts us with a minimal PATH. Add the usual folders so gh, git and claude are found.
if (process.platform !== "win32") {
  const extra = ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local/bin"), join(homedir(), ".npm-global/bin"), dirname(process.execPath)];
  const have = (process.env.PATH || "").split(delimiter);
  process.env.PATH = [...extra.filter((d) => !have.includes(d)), ...have].filter(Boolean).join(delimiter);
}

const PLAN = hasFlag("plan") || hasFlag("dry");
const cfg = loadConfig();
const P = paths(cfg);
const HERE = dirname(fileURLToPath(import.meta.url));
const DAY_MS = 24 * 3600_000;
const MAX_DIFF_CHARS = 400_000;
const log = (l) => appendLog(cfg, l, PLAN);
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 300);

if (!cfg.repos.length || !cfg.trustedAuthors.length) {
  console.error(`reviewer: set "repos" (owner/name list) and "trustedAuthors" (logins whose PRs may be reviewed) in ${cfg.configFile}.`);
  process.exit(1);
}

// One tick at a time, and the lock comes before the state is read: a tick that read the state first and then waited
// behind the previous tick would save that old copy over the new one and drop what the previous tick did
// (core/tick-lock.mjs).
if (!PLAN) {
  mkdirSync(cfg.dataDir, { recursive: true });
  if (!takeLock(P.lock, { holdMs: 15 * 60_000 })) process.exit(0);
  process.on("exit", () => releaseLock(P.lock));
}
const state = readJson(P.state, {});
state.prs ??= {}; state.jobs ??= []; state.history ??= []; state.alerts ??= {}; state.starts ??= [];
const save = () => { if (!PLAN) { mkdirSync(cfg.dataDir, { recursive: true }); writeJsonAtomic(P.state, state); } };
const alert = (key, text) => { if (state.alerts[key]) return; state.alerts[key] = { at: now(), text }; log(`ALERT ${key}: ${text}`); };
const control = readJson(P.control, {});
// Undo of a skip from the panel (brain.mjs review-unskip): forget the skipped commit, so the PR is queued again.
const unskips = Array.isArray(control.unskip) ? control.unskip : [];
const stops = (control.stopPr ?? []).filter((x) => !unskips.includes(x)), first = control.reviewFirst ?? [];
for (const [key, st] of Object.entries(state.prs)) if (st?.skipHead && unskips.includes(`${key}@${st.skipHead}`)) delete st.skipHead;
// Run anyway: reviews a person let skip the daily allowance, one commit each ({ kind, target: "repo#n@head", provider?, at }).
// Used once: dropped when the review starts, when the PR moves to another commit or leaves the queue, or after 24 hours.
const anyway = (Array.isArray(control.runAnyway) ? control.runAnyway : []).filter((x) => x && x.kind === "review" && typeof x.target === "string" && Date.now() - Date.parse(x.at) < 24 * 3600_000);
const anywayFor = (repo, n, head) => anyway.find((x) => x.target === `${prKey(repo, n)}@${head}`) ?? null;
const usedAnyway = new Set();
const consumed = new Set(), completedRepos = new Set();
// Review focus (2.27.0, core/focus.mjs): only the chosen people's PRs start; picks made with Do next during the focus too.
const focus = activeFocus(readFocus(P.focus));
const pickedAt = (repo, n, head) => (control.reviewFirstAt ?? {})[`${prKey(repo, n)}@${head}`] ?? (cfg.repos.length === 1 ? (control.reviewFirstAt ?? {})[n] : null) ?? null;
if (!PLAN && (state.focusLogged ?? "") !== JSON.stringify(focus)) { log(focus ? `focus on ${names(focus.people)}${focus.until ? ` until ${focus.until}` : ""}: other reviews wait` : "focus ended: every PR can be reviewed again"); state.focusLogged = JSON.stringify(focus); }
const matches = (list, repo, n, head) => list.includes(`${prKey(repo,n)}@${head}`) ||
  (cfg.repos.length === 1 && list.includes(n));
const QUIET_MIN = cfg.caps.quietDeadMinutes; // a running review with no heartbeat for this long counts as dead

// A used-up GitHub limit ends the tick cleanly: note it (core/ghlimit.mjs), log one line, save, exit 0. Every GitHub
// call that can fail passes its error here (or rethrows it) so a limit is never swallowed as "post failed" or a skip.
function limitStop(e) {
  if (!isLimitError(e) || PLAN) return;
  const lim = noteLimit(e, "reviewer");
  if (state.ghLimitLogged !== lim.until) log(`GitHub limit (${lim.bucket}) used up: checks paused until ${hhmm(lim.until)}`);
  state.ghLimitLogged = lim.until;
  save(); process.exit(0);
}

// ---- one tick at a time -------------------------------------------------------------------------------------------
if (!PLAN) {
  mkdirSync(cfg.dataDir, { recursive: true });
}

// ---- 1. running jobs: still going, over the limit, or done ----------------------------------------------------------
// One docs PR, read from the configured docs repository (null when GitHub cannot show it: counts as still open).
// A 404 is MISSING (that number holds nothing); any other failure is thrown, so a hold is never posted on a guess.
const fetchDocsPr = (n) => { try { return ghJson(["api", `repos/${docsFirstConfig(cfg.docsFirst).repo}/pulls/${n}`]); } catch (e) { if (/HTTP 404|Not Found/i.test(String(e.stderr || e.message))) return MISSING; throw e; } };

function finish(j, done) {
  const key = prKey(j.repo, j.number);
  const st = (state.prs[key] ??= {});
  const minutes = Math.round((Date.now() - Date.parse(j.startedAt)) / 60_000);
  const advice = readJson(join(j.runDir, "guidance.json"), null);
  if (advice && ["received","skipped","failed","timeout","oversize"].includes(advice.state))
    log("Guidance for " + (j.target ?? j.number) + " from " + oneLine(String(advice.provider)) + " " + oneLine(String(advice.model)) + " " + advice.state);
  const output = tailText(join(j.runDir, "run.log"), 400_000);
  if (cfg.router && j.provider === "claude") {
    try { observeClaude(loadRouteConfig(), j.provider, output); } catch {}
  }
  const parsed = parseRun(output);
  const primary = done.primary ?? done.claude;
  const ok = primary?.reason === "ok" && parsed.result && !parsed.error;
  if (ok) {
    let { verdict, body } = splitVerdict(parsed.result);
    let second = null;
    if (done.codex?.reason === "ok") { const t = readText(join(j.runDir, "codex.md")).trim(); if (t && !/^nothing further\.?$/i.test(t)) second = t; }
    else if (j.codex) log(`${key}: the Codex second look did not finish (${done.codex?.reason ?? "not run"}); the review stands without it`);
    // Docs first: a PR that waits on an open docs PR is held, and reviewed again once that docs PR is merged or closed.
    let hold = { docs: [], holding: [], open: [], closed: [], unknown: [] };
    if (docsFirstConfig(cfg.docsFirst).repo) {
      try { hold = docsHold({ body: ghJson(["pr", "view", String(j.number), "-R", j.repo, "--json", "body"]).body, repo: j.repo, cfg: cfg.docsFirst, fetchPr: fetchDocsPr }); }
      catch (e) {
        if (isLimitError(e)) { noteLimit(e, "reviewer"); log(`review ${key} is finished but GitHub's limit is used up: the docs check and the post wait until it refills`); return "defer"; }
        return failed(j, st, "could not read its docs PRs", oneLine(e.message), minutes);
      }
    }
    verdict = holdVerdict(verdict, hold.holding);
    const waitOn = [...hold.open, ...hold.closed];
    if (waitOn.length) st.docsWait = waitOn; else delete st.docsWait;
    const text = composeReview({ head: j.head, mode: j.mode, lane: j.lane, model: j.model, body, second, hold: docsWaitLine(hold, cfg.docsFirst) });
    const file = join(j.runDir, "review.md");
    writeFileSync(file, text);
    let pub;
    try { pub = publishReview({ cfg, repo: j.repo, number: j.number, head: j.head, file, ghFn: gh, since: st.docsBackAt ?? null }); }
    catch (e) {
      if (isLimitError(e)) { noteLimit(e, "reviewer"); log(`review ${key} is finished but GitHub's limit is used up: posting waits until it refills`); return "defer"; }
      return failed(j, st, "post failed", oneLine(e.message), minutes);
    }
    st.lastHead = j.head;
    delete st.docsBackAt;
    st.lastReview = { at: now(), verdict, lane: j.lane, mode: j.mode, model: j.model, provider: j.provider ?? null, builder: j.builder ?? "claude", file, posted: pub.posted, second: Boolean(second), minutes };
    delete st.retry;
    state.history = [{ at: now(), repo: j.repo, number: j.number, title: j.title, verdict, lane: j.lane, mode: j.mode, model: j.model, provider: j.provider ?? null, builder: j.builder ?? "claude", posted: pub.posted, file, minutes }, ...state.history].slice(0, 50);
    log(`review ${key} ended: ${verdict} (${j.lane} lane, ${j.mode}, ${j.model})${pub.posted ? "" : ` [not posted: ${pub.why}]`} after ${minutes} min`);
    return;
  }
  const providerKey = j.provider || (cfg.router ? null : "@standalone");
  const reset = providerKey && primary?.reason !== "stopped" && providerReset(output);
  if (reset) {
    const prior = Date.parse(state.providerPauses?.[providerKey]) || 0;
    const until = new Date(Math.max(prior,reset)).toISOString();
    (state.providerPauses ??= {})[providerKey] = until;
    log('Review ' + key + ' queued. ' + providerKey + ' limited until ' + until);
    return;
  }
  const why = parsed.limit ? "provider usage or API limit" : primary?.reason === "timeout" ? "hard time limit" : primary?.reason === "silence" ? `silent for ${cfg.caps.silenceMinutes} minutes` : primary?.reason === "stopped" ? "stopped" : parsed.error ? "provider error" : "no review came back";
  failed(j, st, why, "", minutes);
}
function failed(j, st, why, extra, minutes) {
  const key = prKey(j.repo, j.number);
  if (why === "stopped") { st.skipHead = j.head; log(`review ${key} ended: stopped after ${minutes} min`); return; }
  const excusedN = st.portsExcused?.head === j.head ? st.portsExcused.n : 0;
  if (portsExcuse(portsState(), { startedAt: Date.parse(j.startedAt) || Date.now(), text: extra, infra: /^(hard time limit|silent for|no review came back)/.test(why), count: excusedN })) {
    st.portsExcused = { head: j.head, n: excusedN + 1 };
    st.retry = { head: j.head, n: st.retry?.head === j.head ? st.retry.n : 0, until: new Date(Date.now() + 2 * 60_000).toISOString(), reason: "Docker port proxy broken" };
    log(`review ${key} ended while Docker's port proxy was broken: it runs again after the heal, not counted as a try`);
    return;
  }
  // Docker's engine was down during the run (core/docker-engine.mjs): it waits for Docker, no try used, no timer.
  const dockerN = st.dockerExcused?.head === j.head ? st.dockerExcused.n : 0;
  if (engineExcused({ startedAt: Date.parse(j.startedAt) || Date.now(), text: `${why} ${extra}`, infra: /^(hard time limit|silent for|no review came back)/.test(why), count: dockerN })) {
    st.dockerExcused = { head: j.head, n: dockerN + 1 };
    st.retry = { head: j.head, n: st.retry?.head === j.head ? st.retry.n : 0, docker: true, since: Date.now(), until: new Date(Date.now() + 12 * 3600_000).toISOString(), reason: "waiting for Docker" };
    log(`review ${key} ended while Docker's engine was down: it waits for Docker and runs again once it is back, not counted as a try`);
    return;
  }
  const n = (st.retry?.head === j.head ? st.retry.n : 0) + 1;
  st.retry = { head: j.head, n, until: new Date(Date.now() + backoffMin(n) * 60_000).toISOString(), reason: why };
  log(`review ${key} ended: failed (${why}${extra ? `: ${extra}` : ""}) after ${minutes} min, retry ${n} of ${MAX_RETRIES} in ${backoffMin(n)} min`);
  if (n >= MAX_RETRIES) alert(`${key}-${String(j.head).slice(0, 7)}`, `The review of ${key} failed ${n} times on its latest push (${why}). It waits for a new push.`);
}

const stillRunning = [];
for (const j of state.jobs) {
  let done = readJson(join(j.runDir, "done.json"), null);
  const key = prKey(j.repo, j.number);
  if (!PLAN && matches(stops, j.repo, j.number, j.head)) {
    if (!done && pidUp(j.pid)) killTree(j.pid);
    (state.prs[key] ??= {}).skipHead = j.head;
    consumed.add(`${key}@${j.head}`);
    consumed.add(j.number);
    continue;
  }
  if (!done) {
    const quiet = (Date.now() - Date.parse(readJson(join(j.runDir, "heartbeat.json"), null)?.at ?? j.startedAt)) / 60_000;
    const over = (Date.now() - Date.parse(j.startedAt)) / 60_000 > j.minutes + (j.codex ? cfg.codex.minutes : 0) + 5;

    const stopAll = Date.parse(control.stoppedAt ?? 0) > Date.parse(j.startedAt);
    if (PLAN) { stillRunning.push(j); continue; }
    if (pidUp(j.pid) && quiet <= QUIET_MIN && !over && !stopAll) { stillRunning.push(j); continue; }
    if (pidUp(j.pid)) killTree(j.pid);
    done = { primary: { code: null, reason: stopAll ? "stopped" : over ? "timeout" : quiet > QUIET_MIN ? "silence" : "error" } };
    if (!pidUp(j.pid) && !stopAll && !over && quiet <= QUIET_MIN) done.primary.reason = "error";
  }
  if (PLAN) continue;
  // A finished review that must be posted waits while GitHub's limit is used up (nothing is lost: done.json stays).
  if (cfg.post && (done.primary ?? done.claude)?.reason === "ok" && activeLimit()) { stillRunning.push(j); continue; }
  if (finish(j, done) === "defer") stillRunning.push(j);
}
if (!PLAN) state.jobs = stillRunning;

// A used-up GitHub limit pauses new checks until it refills, logged once (core/ghlimit.mjs). Running reviews were
// already finished or kept above.
{
  const lim = activeLimit();
  if (lim) {
    if (state.ghLimitLogged !== lim.until) { log(`GitHub limit (${lim.bucket}) used up: checks paused until ${hhmm(lim.until)}`); state.ghLimitLogged = lim.until; }
    save(); process.exit(0);
  }
}

// ---- 2. which PRs need a review -----------------------------------------------------------------------------------------
const report = [];
const candidates = [];
for (const repo of cfg.repos) {
  let prs;
  try { prs = ghJson(["pr", "list", "-R", repo, "--state", "open", "--limit", "10000", "--json", "number,title,author,isDraft,headRefOid,updatedAt,labels,url"]); }
  catch (e) {
    limitStop(e);
    log(`could not list PRs of ${repo}: ${oneLine(e.message)}`); report.push({ repo, error: oneLine(e.message) }); continue;
  }
  if (!PLAN) { const was = clearLimit(); if (was) log(`GitHub limit over: checks running again (paused since ${hhmm(was.since)})`); }
  if (prs.length < 10000) completedRepos.add(repo);
  else report.push({ repo, error: "Showing first 10,000 open PRs. Some work may be hidden." });
  for (const pr of prs) {
    const key = prKey(repo, pr.number);
    const st = state.prs[key];
    if (state.jobs.some((j) => j.repo === repo && j.number === pr.number)) { report.push({ key, head: pr.headRefOid, title: oneLine(pr.title), author: String(pr.author?.login ?? ""), why: "a review is running" }); continue; }
    if (matches(stops, repo, pr.number, pr.headRefOid) && !PLAN) { (state.prs[key] ??= {}).skipHead = pr.headRefOid; report.push({ key, why: "skipped from the panel until the next push" }); continue; }
    // Docs first: a review held for a docs PR runs again at the same head once every docs PR it waited on is merged or closed.
    let docsBack = false;
    if (st?.docsWait?.length && st.lastHead === pr.headRefOid) {
      let out = "open";
      try { out = docsOutcome(st.docsWait, cfg.docsFirst, fetchDocsPr); } catch (e) { limitStop(e); }
      if (out === "closed" && !matches(first, repo, pr.number, pr.headRefOid) && !anywayFor(repo, pr.number, pr.headRefOid)) { report.push({ key, head: pr.headRefOid, title: oneLine(pr.title), author: String(pr.author?.login ?? ""), ok: false, why: `docs PR ${st.docsWait.join(", ")} was closed without merging: the review stays held; waits for you` }); continue; }
      docsBack = out === "merged" || out === "closed";
    }
    // The time the wait ended stays the same across retries of the re-review, so a post that reached GitHub on an earlier
    // try is still found (publishReview since) and never sent twice; a review held before that time does not count.
    if (docsBack && !PLAN) { log(`${key}: the docs PR it waited on is merged or picked anyway; reviewed again`); st.lastHead = null; delete st.docsWait; st.docsBackAt = now(); }
    if (st?.retry?.docker && dockerWaitOver({ since: st.retry.since })) delete st.retry; // Docker is back: the review that waited for it may start
    const e = eligibility(pr, docsBack ? { ...st, lastHead: null } : st, cfg, Date.now(), { picked: matches(first, repo, pr.number, pr.headRefOid) }); // Do next beats a retry wait
    const author = String(pr.author?.login ?? pr.author ?? "");
    const fd = e.ok ? focusDecision({ focus, author, pickedAt: pickedAt(repo, pr.number, pr.headRefOid) }) : { ok: true };
    report.push({ key, head: pr.headRefOid, title: oneLine(pr.title), author, ok: e.ok && fd.ok, why: fd.ok ? e.why : fd.why, ...(fd.ok ? {} : { paused: "focus" }) });
    if (e.ok && fd.ok) candidates.push({ repo, pr, st });
  }
}
const picked = c => matches(first, c.repo, c.pr.number, c.pr.headRefOid);
const rank = c => anywayFor(c.repo, c.pr.number, c.pr.headRefOid) ? 2 : picked(c) ? 1 : 0;
candidates.sort((a, b) => rank(b) - rank(a) || Date.parse(a.pr.updatedAt) - Date.parse(b.pr.updatedAt));

// ---- 3. prepare and start ---------------------------------------------------------------------------------------------
// Everything a run needs, decided here: the diff (full, or only what changed since the last reviewed head), the lane,
// the model, whether Codex and the PR map take part.
async function prepare({ repo, pr, st }) {
  const files = ghJson(["pr", "view", String(pr.number), "-R", repo, "--json", "files"]).files.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions }));
  let { mode, since } = reviewMode(st, pr.headRefOid, true);
  let diff = "", deltaFiles = null;
  if (mode === "delta") {
    try { diff = gh(["api", "-H", "Accept: application/vnd.github.diff", `repos/${repo}/compare/${since}...${pr.headRefOid}`]); } catch (e) { if (isLimitError(e)) throw e; ({ mode, since } = reviewMode(st, pr.headRefOid, false)); }
    if (mode === "delta" && !diff.trim()) return { skip: "nothing changed since the last reviewed head", markReviewed: true };
  }
  if (mode === "full") {
    try { diff = gh(["pr", "diff", String(pr.number), "-R", repo]); }
    catch (e) { if (isLimitError(e)) throw e; return { skip: `GitHub could not give the diff (${oneLine(e.message)})` }; }
  }
  if (mode === "delta") deltaFiles = filesFromDiff(diff);
  const t = triage(files, cfg.triage, mode === "delta" ? { lines: triage(deltaFiles, cfg.triage).lines } : {});
  let risky = t.riskyFiles;
  if (t.huge && mode === "delta") risky = riskyFiles(deltaFiles.filter((f) => !matcher(cfg.triage.ignorePaths)(f.path)), cfg.triage);
  let useDiff = t.huge ? filterDiff(diff, risky) : diff;
  if (useDiff.length > MAX_DIFF_CHARS) useDiff = `${useDiff.slice(0, MAX_DIFF_CHARS)}\n\n[the diff was cut here at ${MAX_DIFF_CHARS} characters]\n`;
  const ra = anywayFor(repo, pr.number, pr.headRefOid);
  const route = cfg.router ? await routeNow({ kind: "review", size: t.lane, ...(ra ? { runAnyway: ra.provider || true } : {}) }, { running: state.jobs.length, providerPauses: state.providerPauses }).catch((e) => ({ hold: true, why: `provider routing failed: ${oneLine(e.message)}`, waitUntil: null })) : null;
  const model = route?.model || modelFor(cfg, t.lane);
  const week = cfg.codex.enabled ? readCodexWeek() : null;
  const pl = cfg.codex.enabled ? pacingState() : null, cxw = pl?.windows.find((w) => w.key === "codex");
  const cx = codexDecision({ lane: t.lane, cfg, weekUsedPct: week?.weekUsedPct ?? null, primaryBuilder: route?.builder ?? "claude", pace: cxw ? { ...cxw, on: pl.allowance?.on !== false } : null });
  // An explicitly configured second look keeps its own spend policy.
  if (route?.advisor?.provider === "codex" && cfg.codex.enabled) delete route.advisor;
  if (cx.use && Date.parse(state.providerPauses?.codex) > Date.now()) {
    cx.use = false;
    cx.why = "Codex is waiting for its quota reset";
  }
  const mp = mapDecision({ cfg, spentUsd: spentThisWeek(P.spend), hasKey: Boolean(cfg.prmap.keyEnv && process.env[cfg.prmap.keyEnv]) });
  return { repo, pr, st, files, mode, since, tri: { ...t, riskyFiles: risky }, diff: useDiff, route, model, codex: cx, map: mp };
}

function startJob(p) {
  const { repo, pr, tri } = p;
  const key = prKey(repo, pr.number);
  const co = cfg.checkouts[repo] || "";
  if (co) { // a throwaway clone: put it on the PR head
    execFileSync("git", ["-C", co, "fetch", "--quiet", "origin", `pull/${pr.number}/head`], { timeout: 180_000, windowsHide: true });
    execFileSync("git", ["-C", co, "checkout", "--quiet", "--force", "--detach", "FETCH_HEAD"], { timeout: 60_000, windowsHide: true });
  }
  let runDir = join(cfg.runsDir, runName(repo, pr.number, pr.headRefOid));
  for (let i = 2; existsSync(runDir); i++) runDir = join(cfg.runsDir, `${runName(repo, pr.number, pr.headRefOid)}-${i}`);
  runDir = slash(runDir);
  const inputDir = `${runDir}/input`;
  mkdirSync(inputDir, { recursive: true });
  writeFileSync(`${inputDir}/diff.patch`, p.diff);
  writeFileSync(`${runDir}/settings.json`, JSON.stringify({ disableAllHooks: true })); // headless runs never run your hooks
  let header = runHeader({ repo, number: pr.number, head: pr.headRefOid, lane: tri.lane, mode: p.mode, since: p.since, diffFile: `${inputDir}/diff.patch`, diffLines: tri.lines, huge: tri.huge, riskyFiles: tri.riskyFiles ?? [], fileCount: p.files.length, checkout: Boolean(co), mapFile: p.map.use ? `${inputDir}/map.md` : "", title: pr.title, files: p.files });
  const fixed = readFixed("review.md");
  if (p.route?.provider) header += `\n\n${missingToolsPrompt(loadRouteConfig(), p.route, `${fixed}\n${header}`)}`;
  if (p.route?.builder === "cli") header += `\n\nReturn the final review as plain text beginning with VERDICT: on stdout. If the local command captures a final-answer file, its path is ${runDir}/primary.md. Progress messages do not count as a review.`;
  const tip = hint(repo, "review");
  header += tip;
  // The Notion page of an issue this PR names (title or body), from the panel's Notion read: data in the prompt, not a connector.
  header += notionFor(repo, [...`${pr.title ?? ""} ${pr.body ?? ""}`.matchAll(new RegExp(`(?:(?:^|[^\\w/.-])#|github\\.com/${String(repo).replace(/[.]/g, "\\.")}/issues/)(\\d{1,7})\\b`, "gi"))].map((m) => m[1]).filter((x) => +x !== +pr.number));
  const prompt = assemble(fixed, header);
  writeFileSync(`${runDir}/prompt.md`, prompt.text);
  if (p.codex.use) writeFileSync(`${runDir}/codex-prompt.md`, assemble(readFixed("second-look.md"), header).text);
  const job = { repo, assisted: !!tip, advisor: p.codex.use ? null : p.route?.advisor ?? null, model: p.model, provider: p.route?.provider ?? null, builder: p.route?.builder ?? "claude", kind: "review", size: tri.lane, cwd: co || inputDir, addDir: co ? inputDir : "", claudeCommand: cfg.claudeCommand, minutes: cfg.caps.minutes[tri.lane] ?? 20, silenceMinutes: cfg.caps.silenceMinutes, codex: p.codex.use ? { command: cfg.codex.command, model: cfg.codex.model, effort: cfg.codex.effort, minutes: cfg.codex.minutes } : null };
  writeJsonAtomic(`${runDir}/job.json`, job);
  writeJsonAtomic(`${runDir}/receipt.json`, { at: now(), pr: key, head: pr.headRefOid, lane: tri.lane, advisor: job.advisor, reasons: tri.reasons, mode: p.mode, since: p.since, model: p.model, provider: job.provider, builder: job.builder, account: p.route?.account ?? null, fixedChars: prompt.fixedChars, fixedSha1: createHash("sha1").update(fixed.trimEnd()).digest("hex").slice(0, 12), headerChars: header.length, diffChars: p.diff.length, codex: p.codex.why, map: p.map.why });
  if (p.map.use) { try { startMap({ runDir, inputDir, diffFile: `${inputDir}/diff.patch`, spendFile: P.spend, prmap: cfg.prmap }); } catch (e) { log(`${key}: could not start the PR map: ${oneLine(e.message)}`); } }
  const env = { ...process.env };
  if (env.PITWALL_ROUTE_CONFIG) env.PITWALL_ROUTE_CONFIG = resolve(env.PITWALL_ROUTE_CONFIG);
  if (p.route?.configDir) env.CLAUDE_CONFIG_DIR = p.route.configDir;
  if ((cfg.cacheShortLanes ?? []).includes(tri.lane)) { env.CLAUDE_CODE_PROMPT_CACHE_TTL = "5m"; env.CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL = "5m"; }
  if (p.route?.tokenEnv && process.env[p.route.tokenEnv]) env.CLAUDE_CODE_OAUTH_TOKEN = process.env[p.route.tokenEnv];
  const child = spawn(process.execPath, [join(HERE, "runner.mjs"), runDir], { detached: true, stdio: "ignore", windowsHide: true, env });
  child.unref();
  state.jobs.push({ repo, number: pr.number, title: pr.title, author: String(pr.author?.login ?? ""), head: pr.headRefOid, lane: tri.lane, mode: p.mode, model: p.model, provider: job.provider, builder: job.builder, account: p.route?.account ?? null, runDir, pid: child.pid, startedAt: now(), minutes: job.minutes, codex: Boolean(job.codex), checkout: Boolean(co), log: `${runDir}/run.log` });
  state.starts.push(now());
  if (cfg.post && cfg.startReaction) { // beside the review, never in its way (looking.mjs)
    try { const l = spawn(process.execPath, [join(HERE, "looking.mjs"), repo, String(pr.number), String(pr.author?.login ?? "")], { detached: true, stdio: "ignore", windowsHide: true, env: process.env }); l.on("error", () => {}); l.unref(); } catch {}
  }
  log(`started review ${key} (${p.mode}, ${tri.lane} lane: ${tri.reasons.join("; ")}) with ${p.model}${p.route?.account ? ` on ${p.route.account}` : ""}; Codex: ${p.codex.why}; map: ${p.map.why} -> ${runDir}`);
}

state.starts = state.starts.filter((t) => Date.now() - Date.parse(t) < DAY_MS);
const paused = (control.state ?? "on") !== "on";
state.waiting = null;
state.reviewCapacity = null;
const limits = Object.entries(state.providerPauses ?? {}).filter(([key, t]) =>
  (cfg.router ? key !== "@standalone" : key === "@standalone") && Date.parse(t) > Date.now());
if (limits.length) state.reviewCapacity = {count: limits.length, blocked: !cfg.router,
  until: new Date(Math.min(...limits.map(([, t]) => Date.parse(t)))).toISOString()};
let slots = cfg.maxParallel - state.jobs.length;
// Builds before reviews (Settings > Usage and pacing): while the builder runs a job, one review at a time.
let buildsFirst = true; try { buildsFirst = loadRouteConfig().buildsFirst !== false; } catch {}
const busy = buildsFirst ? builderBusy() : null;
if (busy && slots > 1 - state.jobs.length) slots = Math.max(0, 1 - state.jobs.length);
// A row's hold, for the panel (docs/state-schema.md "hold"): the reason as fields, so the page words it and offers Run anyway.
const holdOf = (h) => ({ reason: "pace", why: h.why, until: h.until ?? null, brakes: h.brakes ?? [], picked: !!h.picked, actions: (h.roomFor ?? []).length ? ["run-anyway"] : [], roomFor: h.roomFor ?? [] });
const paceHeld = {}; let heldAll = null; // reviews the daily allowance holds this tick: shown in the panel with the reason, never as failures
const plans = [];
if (paused && !PLAN) state.waiting = control.state === "stopped" ? "stopped from the panel" : "paused from the panel";
else if (portsBroken()) state.waiting = "Docker's port proxy is broken: reviews wait for the heal";
else for (const c of candidates) {
  if (slots <= 0) { report.find((r) => r.key === prKey(c.repo, c.pr.number)).wait = busy ? `waits: builds go first (the builder runs ${busy.kind} ${busy.target})` : "waits for a free slot"; continue; }
  if (state.reviewCapacity?.blocked) { state.waiting = "Reviewer usage limit"; break; }
  if (state.starts.length >= cfg.caps.startsPer24h) { state.waiting = `${cfg.caps.startsPer24h} reviews started in 24 hours: waits`; break; }
  if (cfg.checkouts[c.repo] && state.jobs.some((j) => j.repo === c.repo && j.checkout)) { report.find((r) => r.key === prKey(c.repo, c.pr.number)).wait = "the checkout is busy with another review"; continue; }
  if (heldAll && !anywayFor(c.repo, c.pr.number, c.pr.headRefOid)) { const key = prKey(c.repo, c.pr.number), row = report.find((r) => r.key === key); row.wait = `waiting for the allowance (${heldAll.why})`; paceHeld[key] = { ...heldAll, head: c.pr.headRefOid, picked: picked(c) }; row.hold = holdOf(paceHeld[key]); continue; }
  let p;
  try { p = await prepare(c); } catch (e) { limitStop(e); log(`${prKey(c.repo, c.pr.number)}: could not prepare (${oneLine(e.message)})`); continue; }
  const row = report.find((r) => r.key === prKey(c.repo, c.pr.number));
  if (p.skip) {
    row.why = p.skip;
    if (p.markReviewed && !PLAN) (state.prs[prKey(c.repo, c.pr.number)] ??= {}).lastHead = c.pr.headRefOid;
    continue;
  }
  if (p.route?.paceHold) {
    const key = prKey(c.repo, c.pr.number);
    row.wait = `waiting for the allowance (${p.route.why})`;
    paceHeld[key] = { head: c.pr.headRefOid, why: p.route.why, until: p.route.waitUntil, brakes: p.route.brakes ?? [], roomFor: p.route.roomFor ?? [], picked: picked(c) };
    row.hold = holdOf(paceHeld[key]);
    heldAll = { why: p.route.why, until: p.route.waitUntil, brakes: p.route.brakes ?? [], roomFor: p.route.roomFor ?? [] }; // every review waits on the same allowance: no diff fetch for the rest
    if (state.paceHeld?.[key]?.why !== p.route.why) log(`${key} waits for the daily allowance: ${p.route.why}`);
    continue;
  }
  if (p.route?.hold) {
    state.waiting = p.route.why;
    if (state.reviewCapacity && limits.some(([,t]) => Date.parse(t) === Date.parse(p.route.waitUntil))) {
      state.reviewCapacity.blocked = true;
      state.reviewCapacity.until = p.route.waitUntil;
    }
    row.hold = { reason: "capacity", text: p.route.why, until: p.route.waitUntil ?? null, ...(anywayFor(c.repo, c.pr.number, c.pr.headRefOid) ? { runAnyway: true } : {}) };
    if (state.holdLoggedFor !== p.route.waitUntil) { log(`${state.waiting} (${p.route.why})`); state.holdLoggedFor = p.route.waitUntil; }
    break;
  }
  Object.assign(row, { lane: p.tri.lane, mode: p.mode, model: p.model, provider: p.route?.provider ?? null, builder: p.route?.builder ?? "claude", lines: p.tri.lines, huge: p.tri.huge, codex: p.codex.why, map: p.map.why });
  if (PLAN) { plans.push(row); slots--; continue; }
  const ra = anywayFor(c.repo, c.pr.number, c.pr.headRefOid);
  try { startJob(p); slots--; if (ra) { usedAnyway.add(ra.target); log(`${prKey(c.repo, c.pr.number)}: run anyway, the daily allowance was skipped for this review (asked from the panel at ${ra.at})`); } }
  catch (e) { log(`${prKey(c.repo, c.pr.number)}: could not start (${oneLine(e.message)})`); }
}

if (!PLAN) { for (const k of Object.keys(state.paceHeld ?? {})) if (!paceHeld[k] && state.jobs.some((j) => prKey(j.repo, j.number) === k)) log(`${k}: allowance has room again, review started`); state.paceHeld = paceHeld; }
state.checkedAt = now();
state.lastReport = report;
save();
// The one comment that says where a review is (review-note.mjs). After everything else, so it can't hold up a review.
if (!PLAN && cfg.post && cfg.statusComment && !activeLimit()) {
  try {
    state.notes ??= {};
    await syncNotes({
      store: state.notes, me: gh(["api", "user", "--jq", ".login"]).trim(), save, log,
      live: state.jobs.map((j) => ({ repo: j.repo, number: j.number, head: j.head, author: j.author, run: j.startedAt, text: () => compose(reviewSteps(readText(join(j.runDir, "run.log")).split("\n").map(slim).filter(Boolean), { live: true }).steps) })),
      posted: (n) => { const st = state.prs[prKey(n.repo, n.number)]; return st?.lastHead === n.head && st?.lastReview?.posted === true; },
    });
  } catch (e) { log(`review comments: ${oneLine(e.message)}`); }
}
// Acknowledge only after persisting the skip and only for repositories we could read.
if (!PLAN && (stops.length || first.length || unskips.length || anyway.length || (control.runAnyway ?? []).length)) {
  const latest = readJson(P.control, {});
  // Run anyway entries: keep only the ones still waiting for this exact commit (a newer click is kept as it is).
  latest.runAnyway = (Array.isArray(latest.runAnyway) ? latest.runAnyway : []).filter((x) => {
    if (!x || typeof x.target !== "string" || !(Date.now() - Date.parse(x.at) < 24 * 3600_000) || usedAnyway.has(x.target)) return false;
    if (!completedRepos.has(x.target.split("#")[0])) return true;
    return candidates.some((c) => `${prKey(c.repo, c.pr.number)}@${c.pr.headRefOid}` === x.target);
  });
  const scanned = x => completedRepos.has(typeof x === "string" ? x.split("#")[0] : cfg.repos[0]);
  latest.stopPr = (latest.stopPr ?? []).filter(x => !stops.includes(x) || (!consumed.has(x) && !scanned(x)));
  latest.unskip = (Array.isArray(latest.unskip) ? latest.unskip : []).filter(x => !unskips.includes(x));
  latest.reviewFirst = (latest.reviewFirst ?? []).filter(x => !first.includes(x) || !scanned(x) ||
    (candidates.some(c => matches([x], c.repo, c.pr.number, c.pr.headRefOid)) &&
      !state.jobs.some(j => matches([x], j.repo, j.number, j.head))));
  if (latest.reviewFirstAt) latest.reviewFirstAt = Object.fromEntries(Object.entries(latest.reviewFirstAt).filter(([k]) => latest.reviewFirst.some((x) => String(x) === k)));
  writeJsonAtomic(P.control, latest);
}
if (PLAN) console.log(JSON.stringify({ post: cfg.post, wouldStart: plans, report, waiting: state.waiting }, null, 2));
