// Shared helpers for tick.mjs, brain.mjs and runner.mjs: config, data folder, small file and gh helpers.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

export const HERE = import.meta.dirname;
const argv = process.argv;
export const flag = (name) => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : undefined; };
export const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return d; } };
export const now = () => new Date().toISOString();
export const slash = (p) => String(p).split(String.fromCharCode(92)).join("/");
const home = (p) => (typeof p === "string" && p ? slash(/^~(\/|$)/.test(slash(p)) ? join(homedir(), slash(p).slice(1)) : p) : "");

const DEFAULTS = {
  repo: "", assignee: "", label: "", checkout: "", branchPrefix: "issue-", model: "sonnet", claudeCommand: "claude",
  allowedTools: ["Bash", "Read", "Write", "Edit", "Glob", "Grep"], claudeArgs: [],
  blockedLabels: ["blocked"], botPattern: "\\[bot\\]$", dataDir: "", runsDir: "", lessonsDir: "", rulesFile: "",
  caps: { triesPerHead: 2, fixRoundsPer24h: 3, startsPer24h: 20, jobMinutes: { build: 90, fix: 45 } },
  fix: { adoptOwnPrs: false },
  ci: { appSlug: "", detailsUrlPattern: "", ignoreNamePattern: "" },
  merge: { enabled: false, method: "squash" },
};

// Config file: --config <file>, else $BUILDER_CONFIG, else builder.config.json next to this file.
// --repo and --assignee override the file (handy for a dry run).
export function loadConfig() {
  const file = resolve(flag("config") || process.env.BUILDER_CONFIG || join(HERE, "builder.config.json"));
  const raw = readJson(file, {});
  const c = {
    ...DEFAULTS, ...raw,
    caps: { ...DEFAULTS.caps, ...raw.caps, jobMinutes: { ...DEFAULTS.caps.jobMinutes, ...raw.caps?.jobMinutes } },
    fix: { ...DEFAULTS.fix, ...raw.fix }, ci: { ...DEFAULTS.ci, ...raw.ci }, merge: { ...DEFAULTS.merge, ...raw.merge },
  };
  c.repo = flag("repo") || c.repo;
  c.assignee = flag("assignee") || c.assignee;
  c.configFile = file;
  c.dataDir = home(c.dataDir) || join(HERE, "data");
  c.runsDir = home(c.runsDir) || join(c.dataDir, "runs");
  c.lessonsDir = home(c.lessonsDir) || join(c.dataDir, "lessons");
  c.rulesFile = home(c.rulesFile);
  c.checkout = home(c.checkout);
  return c;
}

export const paths = (c) => ({
  state: join(c.dataDir, "state.json"), log: join(c.dataDir, "builder.log"),
  control: join(c.dataDir, "control.json"), lock: join(c.dataDir, "tick.lock"),
});

export function appendLog(c, line, dry = false) {
  if (dry) return console.log(`log: ${line}`);
  const p = paths(c).log;
  try {
    mkdirSync(c.dataDir, { recursive: true });
    if (existsSync(p) && statSync(p).size > 2_000_000) renameSync(p, p + ".old");
    appendFileSync(p, `${now()} ${line}\n`);
  } catch {}
}

export function writeJsonAtomic(p, v) { writeFileSync(p + ".tmp", JSON.stringify(v, null, 2)); renameSync(p + ".tmp", p); }

// Reads only. One retry rides out a slow GitHub answer.
export function gh(args) {
  for (let i = 0; ; i++) {
    try { return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 << 20, timeout: 90_000, windowsHide: true }); }
    catch (e) { if (i >= 1) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3_000); }
  }
}
export const ghJson = (args) => JSON.parse(gh(args));

export const pidUp = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
export function killTree(pid) {
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    else { try { process.kill(-pid, "SIGTERM"); } catch { process.kill(pid, "SIGTERM"); } }
  } catch {}
}

// A running job is judged by the runner's heartbeat file, not by the pid alone: process numbers get reused.
export const QUIET_DEAD_MIN = 10;
export function jobState(j) {
  let tail = "", logAgeMin = Infinity;
  try { tail = readFileSync(j.log, "utf8").slice(-4000); logAgeMin = (Date.now() - statSync(j.log).mtimeMs) / 60_000; } catch {}
  const hb = readJson(join(j.runDir, "heartbeat.json"), null);
  const quietMin = (Date.now() - Date.parse(hb?.at ?? j.startedAt)) / 60_000;
  if (tail.includes('"type":"runner_exit"')) return { alive: false, why: "exited", quietMin };
  if (!pidUp(j.pid)) return { alive: false, why: "runner gone", quietMin };
  if (quietMin > QUIET_DEAD_MIN) return { alive: false, stale: true, why: `no heartbeat for ${Math.round(quietMin)} minutes`, quietMin };
  // A run that wrote its result line but never exits (a leftover background wait) is closed after 3 quiet minutes.
  if (tail.includes('"type":"result"') && logAgeMin > 3) return { alive: true, hung: true, why: "wrote its result but did not exit", quietMin };
  return { alive: true, quietMin };
}
