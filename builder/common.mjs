// Shared helpers for tick.mjs, brain.mjs and runner.mjs: config, data folder, small file and gh helpers.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { ghRead } from "../core/ghcall.mjs";
import { settingsFrom } from "../core/issue-priority.mjs";
import { REPO_RE } from "../core/settings-rows.mjs";
import { sourceOf } from "../core/work-source.mjs";

export const HERE = dirname(fileURLToPath(import.meta.url)); // import.meta.dirname needs Node 20.11, so it is not used
const argv = process.argv;
export const flag = (name) => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : undefined; };
export const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return d; } };
export const now = () => new Date().toISOString();
export const slash = (p) => String(p).split(String.fromCharCode(92)).join("/");
// "~" means your home folder. A relative path is relative to the config file's folder, not to where the process started.
export const home = (p, base) => {
  if (typeof p !== "string" || !p) return "";
  const s = slash(p);
  return slash(/^~(\/|$)/.test(s) ? join(homedir(), s.slice(1)) : isAbsolute(p) ? p : resolve(base, p));
};

const DEFAULTS = {
  repo: "", assignee: "", label: "", checkout: "", branchPrefix: "issue-", model: "sonnet", claudeCommand: "claude",
  allowedTools: ["Bash", "Read", "Write", "Edit", "Glob", "Grep"], claudeArgs: [], trustedAuthors: [],
  blockedLabels: ["blocked"], botPattern: "\\[bot\\]$", dataDir: "", runsDir: "", lessonsDir: "", rulesFile: "",
  caps: { triesPerHead: 2, fixRoundsPer24h: 3, fixRoundsCeiling24h: 8, unfinishedFixRetries24h: 2, startsPer24h: 20, quietDeadMinutes: 10, jobMinutes: { build: 90, fix: 45, held: 30, later: 30 } },
  fix: { adoptOwnPrs: false },
  // stuck (jam.mjs, wake.mjs; README "PRs that stop moving"). unstick starts an unattended job, so it is off until this file or Settings says so.
  stuck: { blockersFirst: true, baseUpdate: true, hours: 2, peopleHours: 24, unstick: false, perPr: 2, perDay: 6 },
  // PR setup (pr-setup.mjs): assignee, labels and reviewers added to your PRs when missing. Off until you switch it on.
  prSetup: { on: false, assignee: "", reviewers: "", reviewersOnDrafts: false, skipHeads: "", areaLabels: "", moduleLabels: "", kindLabels: "fix=bug; feat=enhancement" },
  sizeLabels: { "size:words": "words", "size:light": "light", "size:screens": "screens", "size:critical": "critical" },
  // trigger: how to start CI that never ran on a PR commit (off | comment | actions | url | empty | reopen | command);
  // see builder/README.md. command is an argument list, read from this file only (never from settings.json).
  ci: { appSlug: "", detailsUrlPattern: "", ignoreNamePattern: "", trigger: { method: "off", comment: "/check", workflow: "", url: "", command: [], commandTimeoutSec: 120, waitMinutes: 10 } },
  // priority: which issue goes first and when a deadline warns (core/issue-priority.mjs). timeZone: IANA name, default this PC's.
  priority: { source: "auto", dueSoonDays: 3, urgentBeforeFixes: true, askedFixesFirst: true, timeZone: "" },
  // whenHeld: an approved, green PR that a change request still stops after a fix try (hold | ask | ai); see README "Merge".
  // laterCommits: an approval on an older commit (approval = wait for a new one | check = a job checks the commits since).
  // liftOnAnswer: hold labels (also in blockedLabels) that come off when your own answer is the newest comment. Empty: never.
  holds: { liftOnAnswer: [] },
  // parallel: jobs at once (maxJobs), one more clone per extra job (checkouts, this file only), CPU limit for an extra job,
  // fillSlots (off by default): one more check follows a start while a slot is still free,
  // and mergeLane { enabled, checkout }: a clone of its own for approved PRs (checkout: this file only).
  parallel: { maxJobs: 1, checkouts: [], cpuPct: 80, fillSlots: false },
  // decisions: briefs for held issues (builder/decisions.mjs). command, readDirs and askable come from this file only.
  decisions: { on: false, command: [], timeoutSec: 600, readDirs: [], askable: {} },
  merge: { enabled: false, method: "squash", whenHeld: "hold", foldStacked: true, whilePaused: false, laterCommits: "approval" },
  // docsFirst.repo "owner/docs": a PR whose body waits on an open PR there ("Waits for Docs PR 12") is not merged until it merges into docsFirst.base. Empty: off.
  docsFirst: { repo: "", base: "main" },
  // board: your rows on a GitHub Projects board follow the work (builder/board.mjs, core/project-board.mjs). The project is
  // named in this file only; the panel can switch the sync, turn the dry run off and change the pace.
  board: { on: false, dryRun: true, everyMin: 10, maxWrites: 40, owner: "", number: 0, me: "", ownerName: "" },
};

const RISKY = { "merge.enabled": ["Merge approved PRs", true], "merge.whenHeld": ["When a merge is held: AI decides", "ai"], "merge.laterCommits": ["Commits after an approval: check them and merge", "check"],
  "stuck.unstick": ["Unstick jobs", true], "fix.adoptOwnPrs": ["Look after PRs I opened by hand", true], "prSetup.on": ["Set up my PRs on GitHub", true], "ci.trigger.method": ["When CI didn't run: run a command", "command"],
  "selfHeal.on": ["Pitwall fixes its own problems", true], "board.on": ["Keep my project board rows current", true], "parallel.mergeLane": ["Merge lane for approved PRs", true] };
const SINCE_CONFIRMED = ["merge.whenHeld", "merge.laterCommits", "ci.trigger.method"];
export const RISKY_KEYS = Object.keys(RISKY);
export function clearRisky(saved, repo) {
  const mine = String(saved.confirmedFor ?? "").toLowerCase(), gone = [];
  if (repo && mine === String(repo).toLowerCase()) return gone;
  for (const [key, [label, value]] of Object.entries(RISKY)) {
    if (repo && !mine && SINCE_CONFIRMED.includes(key)) continue;
    const parts = key.split("."), last = parts.pop(), o = parts.reduce((x, k) => (x && typeof x === "object" ? x[k] : undefined), saved);
    if (o && typeof o === "object" && o[last] === value) { delete o[last]; gone.push(label); }
  }
  delete saved.confirmedFor;
  return gone;
}
export function forgetRisky(dataDir) {
  const file = join(dataDir, "settings.json"), saved = readJson(file, {}), gone = clearRisky(saved);
  if (gone.length) writeJsonAtomic(file, saved);
  return gone;
}

// Config file: --config <file>, else $BUILDER_CONFIG, else builder.config.json next to this file.
// --repo and --assignee override the file (handy for a dry run). What Settings changes is saved in
// <dataDir>/settings.json and wins over the file; only the keys read by name below count.
export function loadConfig() {
  const file = resolve(flag("config") || process.env.BUILDER_CONFIG || join(HERE, "builder.config.json"));
  const raw = readJson(file, {});
  const c = {
    ...DEFAULTS, ...raw,
    caps: { ...DEFAULTS.caps, ...raw.caps, jobMinutes: { ...DEFAULTS.caps.jobMinutes, ...raw.caps?.jobMinutes } },
    fix: { ...DEFAULTS.fix, ...raw.fix }, stuck: { ...DEFAULTS.stuck, ...raw.stuck }, ci: { ...DEFAULTS.ci, ...raw.ci, trigger: { ...DEFAULTS.ci.trigger, ...raw.ci?.trigger } }, merge: { ...DEFAULTS.merge, ...raw.merge }, holds: { ...DEFAULTS.holds, ...raw.holds }, decisions: { ...DEFAULTS.decisions, ...raw.decisions }, parallel: { ...DEFAULTS.parallel, ...raw.parallel }, board: { ...DEFAULTS.board, ...raw.board }, priority: { ...DEFAULTS.priority, ...raw.priority }, prSetup: { ...DEFAULTS.prSetup, ...raw.prSetup },
  };
  c.repo = flag("repo") || c.repo;
  c.assignee = flag("assignee") || c.assignee;
  c.configFile = file;
  if (c.router && c.setupRoute) {
    process.env.PITWALL_ROUTE_CONFIG = resolve(c.setupRoute);
    process.env.PITWALL_DATA = dirname(file);
  }
  const base = dirname(file);
  c.dataDir = home(c.dataDir, base) || slash(join(HERE, "data"));
  c.runsDir = home(c.runsDir, base) || `${c.dataDir}/runs`;
  c.lessonsDir = home(c.lessonsDir, base) || `${c.dataDir}/lessons`;
  c.rulesFile = home(c.rulesFile, base);
  const saved = readJson(join(c.dataDir, "settings.json"), {});
  clearRisky(saved, c.repo);
  c.caps = { ...c.caps, ...saved.caps, jobMinutes: { ...c.caps.jobMinutes, ...saved.caps?.jobMinutes } };
  // settings.json is written by the panel, so it never sets what runs on this PC: command and its timeout come from
  // the config file only (2026-12-10, "Run a command").
  const { command: _c, commandTimeoutSec: _t, ...panelTrigger } = saved.ci?.trigger ?? {};
  c.ci.trigger = { ...c.ci.trigger, ...panelTrigger };
  // Where new builds come from (core/work-source.mjs): "issues" or "notion".
  c.workFrom = sourceOf(saved.workFrom ?? c.workFrom);
  // The panel may change only these; where priorities are kept stays in the config file.
  for (const k of ["dueSoonDays", "urgentBeforeFixes", "askedFixesFirst"]) if (saved.priority?.[k] !== undefined) c.priority[k] = saved.priority[k];
  c.priority = { ...settingsFrom(c.priority), timeZone: c.priority.timeZone || undefined };
  // Merging can be switched on in Settings, except where the repository's name says it holds docs: there only this file can.
  const bool = (v, d) => (typeof v === "boolean" ? v : d);
  c.mergeNeeds = c.merge.enabled !== true && /(^|[-_.])(docs?|documentation)([-_.]|$)/i.test(String(c.repo).split("/").pop()) ? "merge.enabled set in the builder's config file: the name says this repository holds docs" : null;
  c.merge = { ...c.merge, enabled: bool(saved.merge?.enabled, c.merge.enabled === true) && !c.mergeNeeds };
  if (["squash", "merge", "rebase"].includes(saved.merge?.method)) c.merge.method = saved.merge.method;
  if (["hold", "ask", "ai"].includes(saved.merge?.whenHeld)) c.merge = { ...c.merge, whenHeld: saved.merge.whenHeld };
  if (typeof saved.merge?.foldStacked === "boolean") c.merge.foldStacked = saved.merge.foldStacked;
  if (["approval", "check"].includes(saved.merge?.laterCommits)) c.merge.laterCommits = saved.merge.laterCommits;
  if (typeof saved.merge?.whilePaused === "boolean") c.merge.whilePaused = saved.merge.whilePaused;
  // The panel may change when the alarm rings and the daily cap, and switch the unstick jobs and the care for your own PRs.
  for (const k of ["hours", "perDay"]) if (Number.isInteger(saved.stuck?.[k])) c.stuck[k] = saved.stuck[k];
  c.stuck.unstick = bool(saved.stuck?.unstick, c.stuck.unstick);
  c.fix.adoptOwnPrs = bool(saved.fix?.adoptOwnPrs, c.fix.adoptOwnPrs);
  // The other plain switches. What they run, read or name (commands, folders, people, labels) stays in this file.
  c.decisions.on = bool(saved.decisions?.on, c.decisions.on);
  if (typeof saved.preCheck?.enabled === "boolean") c.preCheck = { ...c.preCheck, enabled: saved.preCheck.enabled };
  for (const k of ["on", "reviewersOnDrafts"]) c.prSetup[k] = bool(saved.prSetup?.[k], c.prSetup[k]);
  if (saved.docsFirst?.repo === "" || REPO_RE.test(saved.docsFirst?.repo ?? "")) c.docsFirst = { ...DEFAULTS.docsFirst, ...c.docsFirst, repo: saved.docsFirst.repo };
  if (!c.setupRoute) c.router = bool(saved.router, c.router);
  // Self-heal (core/self-heal.mjs): its agent command only from this file; the panel switches it once there is one.
  c.selfHealConfigured = Array.isArray(c.selfHeal?.command) && c.selfHeal.command.length > 0;
  if (c.selfHealConfigured) c.selfHeal = { ...c.selfHeal, on: bool(saved.selfHeal?.on, c.selfHeal.on === true) };
  // Project board: the project only from this file. The panel switches it once the project is named, and changes the rest.
  if (saved.board?.owner && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(saved.board.owner) && Number.isInteger(saved.board.number) && saved.board.number > 0) {
    c.board.owner = saved.board.owner; c.board.number = saved.board.number;
  }
  c.board.status = {...c.board.status};
  for(const k of ["todo","progress","ready"])if(typeof saved.board?.status?.[k]==="string")c.board.status[k]=saved.board.status[k];
  if (typeof saved.board?.readyBranch === "string") c.board.readyBranch = saved.board.readyBranch;
  if (typeof saved.board?.releaseDate === "string") c.board.releaseDate = saved.board.releaseDate;
  if (typeof saved.board?.requireRelease === "boolean") c.board.requireRelease = saved.board.requireRelease;
  c.board.me ||= c.assignee;
  c.board.on = bool(saved.board?.on, c.board.on === true);
  if (typeof saved.board?.dryRun === "boolean") c.board.dryRun = saved.board.dryRun;
  for (const k of ["everyMin", "maxWrites"]) if (Number.isInteger(saved.board?.[k])) c.board[k] = saved.board[k];
  c.checkout = home(c.checkout, base);
  for (const k of ["maxJobs", "cpuPct"]) if (Number.isInteger(saved.parallel?.[k])) c.parallel[k] = saved.parallel[k];
  if (typeof saved.parallel?.fillSlots === "boolean") c.parallel.fillSlots = saved.parallel.fillSlots;
  // Merge lane: its clone is named in this file only; the panel switches it (settings.json parallel.mergeLane).
  c.mergeLaneConfigured = !!String(c.parallel?.mergeLane?.checkout ?? "").trim();
  if (c.mergeLaneConfigured) c.parallel = { ...c.parallel, mergeLane: { ...c.parallel.mergeLane, checkout: home(c.parallel.mergeLane.checkout, base), enabled: bool(saved.parallel?.mergeLane, c.parallel.mergeLane.enabled === true) } };
  c.parallel.checkouts = (Array.isArray(c.parallel.checkouts) ? c.parallel.checkouts : []).map((d) => home(d, base)).filter((d, i, all) => d && d.toLowerCase() !== String(c.checkout).toLowerCase() && all.indexOf(d) === i);
  c.decisions.readDirs = (Array.isArray(c.decisions.readDirs) ? c.decisions.readDirs : []).map((d) => home(d, base)).filter(Boolean);
  c.decisions.askable = c.decisions.askable && typeof c.decisions.askable === "object" && !Array.isArray(c.decisions.askable) ? c.decisions.askable : {};
  c.holds.liftOnAnswer = (Array.isArray(c.holds.liftOnAnswer) ? c.holds.liftOnAnswer : []).map((x) => String(x).trim()).filter(Boolean);
  c.trustedAuthors = (Array.isArray(c.trustedAuthors) ? c.trustedAuthors : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  return c;
}

// Whose words the builder may act on: the owner (assignee) and trustedAuthors. Anyone else's issue or comment is only data.
export const trustedLogins = (c) => [...new Set([String(c.assignee).toLowerCase(), ...c.trustedAuthors])].filter(Boolean);
export const isTrusted = (c, login) => !!login && trustedLogins(c).includes(String(login).toLowerCase());

export const paths = (c) => ({
  state: join(c.dataDir, "state.json"), log: join(c.dataDir, "builder.log"),
  control: join(c.dataDir, "control.json"), lock: join(c.dataDir, "tick.lock"), settings: join(c.dataDir, "settings.json"),
});

// State belongs to one repo. If the config now names another repo, the old PR and issue numbers mean nothing: start empty.
export const loadState = (c) => { const s = readJson(paths(c).state, {}); return s.repo && s.repo !== c.repo ? {} : s; };

export function appendLog(c, line, dry = false) {
  if (dry) return console.log(`log: ${line}`);
  const p = paths(c).log;
  try {
    mkdirSync(c.dataDir, { recursive: true });
    if (existsSync(p) && statSync(p).size > 2_000_000) { // keep builder.log.1 (newest) to builder.log.3
      try { unlinkSync(p + ".3"); } catch {}
      for (const i of [2, 1]) try { renameSync(`${p}.${i}`, `${p}.${i + 1}`); } catch {}
      renameSync(p, p + ".1");
    }
    appendFileSync(p, `${now()} ${line}\n`);
  } catch {}
}

export function writeJsonAtomic(p, v) { writeFileSync(p + ".tmp", JSON.stringify(v, null, 2)); renameSync(p + ".tmp", p); }

// Through core/ghcall.mjs: a read that got no answer, hit a network or server error or came back cut off is tried again
// (3 tries, 3 s then 10 s apart); a write, a rate limit, a login problem or a missing gh is not, and the error names the
// cause. A limit error is thrown at once, so each tick can pause (core/ghlimit.mjs) instead of swallowing it per item.
export const gh = (args) => ghRead(args, { timeoutMs: 90_000, tries: 3, backoffMs: [3_000, 10_000] });
export const ghJson = (args) => JSON.parse(gh(args));

// The last maxBytes of a file as text, read from the end (a log can be megabytes and the panel polls it often).
// When that cuts into the middle of a line, the partial first line is dropped. "" when the file is missing.
export function tailText(file, maxBytes = 65_536) {
  let fd;
  try {
    fd = openSync(file, "r");
    const size = statSync(file).size, len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const text = buf.toString("utf8");
    if (size <= maxBytes) return text;
    const nl = text.indexOf("\n");
    return nl >= 0 ? text.slice(nl + 1) : text;
  } catch { return ""; } finally { if (fd !== undefined) try { closeSync(fd); } catch {} }
}

export const pidUp = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// Ends a process and everything it started. Windows: taskkill /T. macOS and Linux: tick.mjs starts the runner detached,
// so it leads its own process group and a negative pid reaches claude and its children too (else just the pid).
export function killTree(pid) {
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else { try { process.kill(-pid, "SIGKILL"); } catch { process.kill(pid, "SIGKILL"); } }
  } catch {}
}

// A command inside the runner shares the runner's process group. End its descendants without ending the runner,
// so it can write runner_exit and wake the next tick. No shell and no detached child left behind on timeout.
export function killCommandTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") return killTree(pid);
  try {
    const rows = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8", timeout: 5000 }).trim().split(/\n/).map((s) => s.trim().split(/\s+/).map(Number));
    const descendants = (parent, seen = new Set()) => {
      if (seen.has(parent)) return [];
      seen.add(parent);
      return rows.filter(([, p]) => p === parent).flatMap(([child]) => [...descendants(child, seen), child]);
    };
    for (const child of descendants(pid)) try { process.kill(child, "SIGKILL"); } catch {}
  } catch {}
  try { process.kill(pid, "SIGKILL"); } catch {}
}

// A running job is judged by the runner's heartbeat file, not by the pid alone: process numbers get reused.
export const QUIET_DEAD_MIN = 10; // the default; caps.quietDeadMinutes in the config (or the panel's Settings) wins
export function jobState(j, quietDeadMin = QUIET_DEAD_MIN) {
  let tail = "", logAgeMin = Infinity;
  try { tail = tailText(j.log, 4000); logAgeMin = (Date.now() - statSync(j.log).mtimeMs) / 60_000; } catch {}
  const hb = readJson(join(j.runDir, "heartbeat.json"), null);
  const quietMin = (Date.now() - Date.parse(hb?.at ?? j.startedAt)) / 60_000;
  if (tail.includes('"type":"runner_exit"')) return { alive: false, why: "exited", quietMin };
  if (!pidUp(j.pid)) return { alive: false, why: "runner gone", quietMin };
  // A run that wrote its result line but never exits (a leftover background wait) is closed after 3 quiet minutes.
  // Checked before the heartbeat: such a run did its work, and its result counts (it is not a silent death).
  // Only a recent result counts: after 30 quiet minutes the pid may belong to another program now.
  if (tail.includes('"type":"result"') && logAgeMin > 3 && logAgeMin <= 30) return { alive: true, hung: true, why: "wrote its result but did not exit", quietMin };
  // stale: the pid is still up but the runner stopped beating. The caller must kill it before starting another job.
  if (quietMin > quietDeadMin) return { alive: false, stale: true, why: `no heartbeat for ${Math.round(quietMin)} minutes`, quietMin };
  return { alive: true, quietMin };
}
