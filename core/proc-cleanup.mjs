// PC cleanup: find and stop what slows the PC, safely (config "cleanup", off by default).
//
// Counting processes is the wrong signal: a build starts dozens of node processes for a minute and all of them are in
// use, while the real load is often a VM or a desktop app. So this measures CPU and memory by owner, and stops only what
// it can prove is a leftover. Every 5 minutes, in the server:
//
//   1. KEEP  Windows and system parts, Docker, browsers, editors, the Claude and Codex apps, this server.
//   2. KEEP  anything below a running builder job (the pids in the builder's state file).
//   3. KEEP  anything below a live app or session, judged by the NEAREST one (Claude, Codex, an editor, a terminal,
//            Explorer = started by you).
//   4. SAFE  a builder runner whose run folder has result.json and that no job holds, and what it started.
//   5. KEEP  anything running a Pitwall script, or with one of your `cleanup.protect` words in its command line.
//   6. SAFE  a helper (node, cmd, bash, python, npx...) whose Claude or Codex session has closed: a leftover MCP server or shell.
//   7. ASK   a heavy process that matched nothing, while the PC is busy: the router picks who judges it, the same way it
//            picks for every quick job (room, pace, cost, tier; a provider that fails is set aside for the next). A second
//            opinion from another provider when the first is unsure; it is stopped only on a clear "safe". Otherwise logged.
// A SAFE process must be seen on two passes in a row, 5 minutes apart, and be at least 20 minutes old; at most 5 stops a pass. A stop checks
// the process still has the same start time (never a reused id) and never stops the whole tree.
import { execFile, spawnSync, execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir, cpus, totalmem, freemem } from "node:os";
import { loadRouteConfig } from "./config.mjs";
import { providerInvocation } from "./providers.mjs";
import { route } from "./route.mjs";
import { familyOf, isLimit, runWithFallback } from "./job-policy.mjs";
import { withRules } from "./standing-rules.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const stateFile = () => process.env.PITWALL_PROC_CLEANUP_FILE || join(homedir(), ".claude", "control-panel", "proc-cleanup.json");
export const norm = (c) => String(c ?? "").toLowerCase().replace(/\//g, "\\").replace(/\s+/g, " ");
const base = (n) => String(n ?? "").toLowerCase().replace(/\.exe$/, "");

export const ALLOW = ["system", "idle", "registry", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "svchost", "dwm", "memory compression",
  "explorer", "searchindexer", "searchhost", "msmpeng", "mpdefendercoreservice", "nissrv", "securityhealth", "wmiprvse", "tiworker", "trustedinstaller",
  "audiodg", "sihost", "fontdrvhost", "ctfmon", "runtimebroker", "startmenuexperiencehost", "shellexperiencehost", "taskmgr", "onedrive", "tailscale",
  "com.docker", "docker", "vmmem", "vmcompute", "vmwp", "wsl", "chrome", "msedge", "firefox", "brave", "opera", "pen", "pencil",
  "init", "systemd", "launchd", "kernel_task", "windowserver", "dockerd", "containerd"];
export const SESSION_APPS = /^(claude|codex|chatgpt|code|cursor|windowsterminal|wt|explorer|opencode|gemini|qwen|terminal|iterm2|gnome-terminal-server|konsole)$/;
export const SESSION_LEFT = /^(claude|codex|chatgpt|code|cursor|opencode|gemini|qwen)$/;
export const HELPERS = /^(node|cmd|bash|sh|zsh|python3?|py|uv|uvx|npx|npm|pnpm|deno|bun|powershell|pwsh|conhost|git|gh|mcp-server.*)$/;

export function settings(cfg = {}) {
  const c = cfg.cleanup ?? {};
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d; };
  return { on: c.on === true, live: c.live !== false, askModel: c.askModel !== false, busyPercent: num(c.busyPercent, 75, 30, 100), heavyPercent: num(c.heavyPercent, 50, 10, 1200),
    heavyMB: num(c.heavyMB, 2048, 256, 65536), protect: Array.isArray(c.protect) ? c.protect.map(String).filter((s) => s.trim().length >= 3) : [],
    stateFiles: Array.isArray(c.stateFiles) ? c.stateFiles.map(String) : [], minAgeMin: 20, maxStops: 5, model: c.model ?? null, strongModel: c.strongModel ?? null };
}

// Walk up the parents: live processes first, then ones remembered from earlier passes (`seen`). A parent younger than
// its child is a reused id and ends the walk. Nearest parent first; alive=false means it has exited.
export function chainOf(p, byPid, seen = {}) {
  const out = [];
  let cur = p;
  for (let i = 0; i < 40; i++) {
    const pp = cur.ppid;
    if (!pp || pp === cur.pid) break;
    const live = byPid.get(pp), old = seen[pp];
    const par = live && live.startMs <= cur.startMs + 1000 ? { ...live, alive: true } : old && old.startMs <= cur.startMs + 1000 && (old.last ?? 0) >= cur.startMs && !live ? { pid: pp, ...old, alive: false } : null;
    if (!par) break;
    out.push(par);
    cur = par;
  }
  return out;
}

export function ownerOf(p, chain = []) {
  const one = (x) => {
    const n = base(x.name), c = norm(x.cmd);
    if (/^(com\.docker|docker|vmmem|vmwp|vmcompute|wsl|dockerd|containerd)/.test(n)) return "Docker";
    if (/^msmpeng|^mpdefender|^nissrv/.test(n)) return "Windows Defender";
    if (/^(msedge|chrome|firefox|brave|opera)$/.test(n)) return "Browser";
    if (c.includes("\\builder\\") && c.includes(norm(ROOT))) return "Builder job";
    if (c.includes(norm(ROOT))) return "Pitwall";
    if (/^claude$/.test(n)) return "Claude";
    if (/^(codex|chatgpt)$/.test(n)) return "Codex";
    if (/^(code|cursor)$/.test(n)) return "Editor";
    return null;
  };
  for (const x of [p, ...chain]) { const o = one(x); if (o) return o; }
  return base(p.name) || "unknown";
}

// One pass of the rules (pure). procs: [{pid, ppid, name, cmd, startMs, memMB}]; ctx.cores: Map pid -> cores used lately.
export function classify(procs, ctx) {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const allow = [...ALLOW, ...(ctx.allow ?? [])].map((a) => String(a).toLowerCase().replace(/\.exe$/, "").trim()).filter(Boolean);
  const protect = [norm(ROOT), ...(ctx.protect ?? [])].map(norm).filter(Boolean);
  const tracked = new Set((ctx.tracked ?? []).map(Number).filter(Boolean));
  const liveDirs = new Set((ctx.liveRunDirs ?? []).map(norm));
  const cfg = { heavyPercent: 50, heavyMB: 2048, minAgeMin: 20, ...(ctx.cfg ?? {}) };
  const minAge = cfg.minAgeMin * 60_000;
  // Listening on a port = a server someone may use (a dev server, a watcher): never stopped by a rule. null = unknown = keep.
  const listening = ctx.listening ? new Set(ctx.listening.map(Number)) : null;
  const kids = new Map();
  for (const p of procs) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
  const descendants = (p) => { const out = [], stack = [p]; while (stack.length && out.length < 200) { const q = stack.pop(); for (const k of kids.get(q.pid) ?? []) if (k.startMs >= q.startMs - 1000) { out.push(k); stack.push(k); } } return out; };
  const serves = (p) => listening ? [p, ...descendants(p)].some((q) => listening.has(q.pid)) : true;
  // Quiet = it and everything it started used (almost) no CPU over the last check; unknown CPU is not quiet.
  const quiet = (p) => [p, ...descendants(p)].every((q) => { const c = ctx.cores?.get(q.pid); return c != null && c < 0.05; });
  // A runner whose claude still has a tool running (bash, node, docker...) is working, not hung.
  const runsTool = (runner) => descendants(runner).some((q) => !/^(claude|cmd|conhost)$/.test(base(q.name)));
  const finishedRunner = new Map();
  for (const p of procs) {
    // Matched on the command line as written (case and slashes kept), so the folder check works on every system.
    const m = String(p.cmd ?? "").match(/[\\/](?:issue-)?builder[\\/]runner\.mjs"?\s+"?[^"\s]*?prompt\.md"?\s+"?((?:[A-Za-z]:)?[\\/][^"\s]*)/i);
    if (!m) continue;
    const dir = m[1].replace(/[\\/]run\.log$/i, "").replace(/[\\/]+$/, "");
    if (!liveDirs.has(norm(dir)) && !tracked.has(p.pid) && ctx.finished?.(dir)) finishedRunner.set(p.pid, dir);
  }
  for (const [pid] of [...finishedRunner]) if (runsTool(byPid.get(pid))) finishedRunner.delete(pid);
  const out = [];
  for (const p of procs) {
    if (!p.pid || p.pid <= 4) continue;
    const n = base(p.name), c = norm(p.cmd), chain = chainOf(p, byPid, ctx.seen);
    const age = ctx.now - p.startMs, cores = ctx.cores?.get(p.pid) ?? null;
    const heavy = (cores != null && cores * 100 >= cfg.heavyPercent) || (p.memMB ?? 0) >= cfg.heavyMB;
    const row = { pid: p.pid, startMs: p.startMs, name: p.name, cmd: String(p.cmd ?? "").slice(0, 300), owner: ownerOf(p, chain), cores, memMB: p.memMB ?? null, heavy, ageMin: Math.round(age / 60_000) };
    const keep = (why) => out.push({ ...row, verdict: "keep", why });
    const safe = (why, rule, extra = {}) => out.push({ ...row, ...extra, verdict: age >= minAge ? "safe" : "keep", rule, why: age >= minAge ? why : `${why}, but younger than ${cfg.minAgeMin} min` });
    if (p.pid === ctx.selfPid) { keep("this server"); continue; }
    // A finished job's runner, and what it started up to the first other app: a hung `claude -p` of a finished job is the usual load.
    const frIdx = chain.findIndex((x) => x.alive && finishedRunner.has(x.pid));
    const fromRunner = frIdx >= 0 && !chain.slice(0, frIdx).some((x) => SESSION_APPS.test(base(x.name)) && !/^claude$/.test(base(x.name)));
    const isProtected = protect.some((w) => c.includes(w));
    if (SESSION_APPS.test(n) && !(fromRunner && /^claude$/.test(n)) || allow.some((a) => n.startsWith(a))) { keep("a system, Docker, browser or app process"); continue; }
    if (tracked.has(p.pid) || chain.some((x) => x.alive && tracked.has(x.pid))) { keep("part of a running job"); continue; }
    if (finishedRunner.has(p.pid) || (fromRunner && !isProtected)) {
      if (serves(p)) { keep("from a finished job, but it serves a port (or ports cannot be checked)"); continue; }
      safe(finishedRunner.has(p.pid) ? `builder runner of a finished job (${finishedRunner.get(p.pid)})` : `started by the runner of a finished job (${finishedRunner.get(chain[frIdx].pid)})`, "finished-runner", { dir: finishedRunner.get(finishedRunner.has(p.pid) ? p.pid : chain[frIdx].pid) }); continue;
    }
    const nearApp = chain.find((x) => SESSION_APPS.test(base(x.name)));
    if (nearApp?.alive) { keep(`started by ${base(nearApp.name) === "explorer" ? "you (Explorer)" : `an open ${base(nearApp.name)} app or session`}`); continue; }
    if (isProtected) { keep("a Pitwall script or a protected command line"); continue; }
    if (nearApp && SESSION_LEFT.test(base(nearApp.name)) && HELPERS.test(n)) {
      if (serves(p)) { keep(listening ? "its session closed, but it (or what it started) serves a port: maybe a dev server" : "its session closed, but its ports cannot be checked"); continue; }
      if (descendants(p).some((q) => protect.some((w) => norm(q.cmd).includes(w)))) { keep("its session closed, but what it started is protected"); continue; }
      if (descendants(p).some((q) => !HELPERS.test(base(q.name)))) { keep("its session closed, but it runs a program (maybe a watcher or a build)"); continue; }
      if (!quiet(p) && !heavy) { keep("its session closed, but it is still doing something"); continue; }
      if (quiet(p)) {
        if (ctx.now - (nearApp.last ?? ctx.now) < minAge) { keep(`its ${base(nearApp.name)} session closed less than ${cfg.minAgeMin} min ago`); continue; }
        safe(`left over: the ${base(nearApp.name)} session that started it has closed`, "closed-session"); continue;
      }
      // Busy and heavy: not a rule's call; the model step below judges it.
    }
    if (!heavy) continue;
    const old = age >= minAge;
    out.push({ ...row, verdict: ctx.busy && old ? "ask" : "keep", why: !old ? `heavy and on no list, but younger than ${cfg.minAgeMin} min` : ctx.busy ? "heavy and on no list" : "heavy and on no list, but the PC is not busy", chain: chain.slice(0, 6).map((x) => ({ pid: x.pid, name: x.name, alive: x.alive, cmd: String(x.cmd ?? "").slice(0, 200) })) });
  }
  return out;
}

export function loadSummary(procs, cores, nCpu, byOwner = (p) => ownerOf(p)) {
  const own = new Map();
  let total = 0;
  for (const p of procs) {
    if (!p.pid || p.pid <= 4) continue;
    const c = cores.get(p.pid) ?? 0, o = byOwner(p);
    total += c;
    const e = own.get(o) ?? { owner: o, cores: 0, memMB: 0, n: 0 };
    e.cores += c; e.memMB += p.memMB ?? 0; e.n++;
    own.set(o, e);
  }
  const list = [...own.values()].map((e) => ({ owner: e.owner, cpuPct: Math.round((e.cores / nCpu) * 1000) / 10, memMB: Math.round(e.memMB), n: e.n }));
  return { cpuPct: Math.min(100, Math.round((total / nCpu) * 1000) / 10), byCpu: [...list].sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 6), byMem: [...list].sort((a, b) => b.memMB - a.memMB).slice(0, 6) };
}

export const signature = (r) => `${base(r.name)}|${norm(r.cmd).replace(/[0-9a-f]{8,}/g, "#").replace(/\d+/g, "#").slice(0, 240)}`;
export function parseVerdict(text) {
  const m = String(text ?? "").match(/\{[\s\S]*?\}/);
  if (!m) return null;
  try { const j = JSON.parse(m[0]); return ["safe", "keep", "unsure"].includes(j.verdict) ? { verdict: j.verdict, why: String(j.why ?? "").slice(0, 300) } : null; } catch { return null; }
}
export function judgePrompt(r, load, jobs) {
  return withRules([
    "You decide whether one process can be stopped to speed up a developer's PC. Stopping the wrong one loses work, so answer safe only when you are sure nothing needs it.",
    "Never safe: anything the person may be using (an editor, a design file, a browser), a database, Docker, a service, a job that is still producing output, anything whose purpose you cannot tell.",
    "Safe examples: a test runner or compiler whose job is over, a leftover MCP server or shell of a closed chat session, a duplicate copy of a background tool.",
    `PC load now: ${load.cpuPct}% CPU. Busiest: ${(load.byCpu ?? []).map((o) => `${o.owner} ${o.cpuPct}%`).join(", ")}.`,
    `Automation jobs running now: ${jobs || "none"}.`,
    `The process: ${r.name} (pid ${r.pid}), running ${r.ageMin} min, ${r.cores != null ? Math.round(r.cores * 100) + "% of one core" : "CPU unknown"}, ${r.memMB} MB. Command: ${r.cmd || "(none)"}`,
    `Its parents, nearest first (alive=false means it has exited): ${JSON.stringify(r.chain ?? [])}`,
    'Answer with one line of JSON only: {"verdict":"safe"|"keep"|"unsure","why":"<one short sentence>"}',
  ].join("\n"));
}
// One routed provider answers the prompt: a CLI provider through its configured command, a Claude account through the
// claude command with no tools. Returns { ok, out } or { ok: false, error, refused }.
const ENV_KEEP = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ComSpec", "PATHEXT"];
function runJudgePlan(rcfg, plan, prompt, dataDir) {
  const dir = join(dataDir, "proc-judge"); mkdirSync(dir, { recursive: true });
  let x;
  if (plan.builder === "cli") {
    const promptFile = join(dir, "prompt.md"); writeFileSync(promptFile, prompt);
    const inv = providerInvocation(rcfg, plan, { promptFile, runDir: dir, cwd: dir });
    x = spawnSync(inv.file, inv.args, { cwd: dir, shell: false, windowsHide: true, encoding: "utf8", ...(inv.stdin ? { input: prompt } : {}), timeout: Math.min(180_000, inv.timeoutMs), maxBuffer: 8 << 20 });
  } else {
    const env = Object.fromEntries(ENV_KEEP.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]]));
    if (plan.configDir) env.CLAUDE_CONFIG_DIR = plan.configDir;
    x = spawnSync(process.platform === "win32" ? "claude.exe" : "claude", ["-p", "--model", plan.model, "--output-format", "json", "--no-session-persistence", "--strict-mcp-config", "--tools", "", "--permission-mode", "dontAsk"], { cwd: dir, env, input: prompt, encoding: "utf8", timeout: 180_000, windowsHide: true, maxBuffer: 8 << 20 });
  }
  const text = `${x.stderr ?? ""} ${x.stdout ?? ""}`;
  if (x.error || x.status !== 0) { const error = String(x.error?.message ?? `exit ${x.status}: ${String(x.stderr || x.stdout).trim().split(/\r?\n/).at(-1) ?? ""}`).slice(0, 200); return { ok: false, error, refused: isLimit(text) }; }
  let out = x.stdout; try { const j = JSON.parse(x.stdout); if (j && typeof j === "object" && "result" in j) out = j.is_error ? "" : String(j.result ?? ""); } catch {}
  // A CLI may echo the prompt, and the process's own command line is in it: read only the LAST verdict line of the output.
  const last = String(out).trim().split(/\r?\n/).reverse().find((l) => /"verdict"\s*:/.test(l));
  return last && parseVerdict(last) ? { ok: true, out: last } : { ok: false, error: "no verdict in the answer" };
}
// ask(prompt, step, { avoid }) on the routed path: step "first" = a small quick job, "second" = a large one that skips the
// provider of the first look. Returns { text, who, provider } or null (no provider, all failed): "unsure", never a stop.
export function routedAsk(prompt, step = "first", { avoid = [] } = {}, { routeFn = route, run = runJudgePlan, rcfg = null, dataDir = join(homedir(), ".claude", "control-panel") } = {}) {
  let rc; try { rc = rcfg ?? loadRouteConfig(); } catch { return null; }
  const f = familyOf(step === "second" ? "proc-judge-second" : "proc-judge");
  const r = runWithFallback({ role: f.role, kind: "brief", size: step === "second" ? "large" : "small", needs: f.needs }, {
    route: (job) => routeFn({ ...job, exclude: [...new Set([...avoid, ...(job.exclude ?? [])])] }, { config: rc }),
    run: (plan) => run(rc, plan, prompt, dataDir),
    maxTries: 3,
  });
  return r.ok ? { text: r.out, who: `${r.plan.provider} ${r.plan.model ?? ""}`.trim(), provider: r.plan.provider } : null;
}
// The Claude CLI with no tools, for models pinned in config.json (cleanup.model, cleanup.strongModel). Text or null.
export function claudeAsk(prompt, model) {
  const x = spawnSync(process.platform === "win32" ? "claude.exe" : "claude", ["-p", "--model", model, "--output-format", "json", "--no-session-persistence", "--strict-mcp-config", "--tools", "", "--permission-mode", "dontAsk"], { input: prompt, encoding: "utf8", windowsHide: true, timeout: 120_000, maxBuffer: 4 << 20 });
  if (x.status !== 0) return null;
  try { const j = JSON.parse(x.stdout); return j.is_error ? null : j.result; } catch { return null; }
}
// A first look; unless it says keep, a second opinion from another provider. A stop needs both to say safe (the cheapest
// qualified provider may be a weak one); keep from the second keeps; anything else is "unsure", never a stop.
// ask(prompt, step, opts) returns text or { text, who, provider }; the provider of the first look is avoided for the second.
export async function judge(r, { load, jobs, ask = routedAsk, cache = {}, now = Date.now() } = {}) {
  // A saved answer is reused only for keep; a stop always needs a fresh "safe" for this process and its parents.
  const sig = `${signature(r)}<${(r.chain ?? []).map((x) => `${base(x.name)}:${x.alive ? 1 : 0}`).join(">")}`, hit = cache[sig];
  if (hit && hit.verdict === "keep" && now - hit.at < 24 * 3600_000) return { ...hit, cached: true };
  const prompt = judgePrompt(r, load, jobs);
  const one = async (step, opts) => { const a = await ask(prompt, step, opts); const o = a && typeof a === "object"; return { v: parseVerdict(o ? a.text : a), who: (o && a.who) || (step === "second" ? "second opinion" : "first look"), provider: o ? a.provider ?? null : null }; };
  const first = await one("first", {});
  let v = first.v, used = first.who;
  if (!v || v.verdict !== "keep") {
    const b = await one("second", { avoid: first.provider ? [first.provider] : [] });
    // Two opinions = two known, different providers; an answer whose provider is unknown (a pinned model) never counts.
    const two = !!first.provider && !!b.provider && first.provider !== b.provider;
    if (v?.verdict === "safe" && b.v?.verdict === "safe" && two) { used = `${first.who} + ${b.who}`; v = { verdict: "safe", why: `${v.why} / ${b.v.why}` }; }
    else if (b.v?.verdict === "keep") { v = b.v; used = b.who; }
    else v = { verdict: "unsure", why: b.v ? (v?.verdict === "safe" || b.v.verdict === "safe" ? "only one provider said safe" : b.v.why) : v?.why ?? "no answer" };
  }
  const res = v ? { verdict: v.verdict, why: v.why, model: used, at: now } : { verdict: "unsure", why: "the model gave no answer", model: null, at: now };
  if (v && v.verdict === "keep") cache[sig] = res;
  return res;
}

// ---- the process list with CPU time and memory -----------------------------------------------------------------
const WIN_PS = "$ErrorActionPreference='SilentlyContinue'; $l = $null; try { $l = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique) } catch {}; $p = @(Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { $c = $_.CommandLine; if ($c -and $c.Length -gt 400) { $c = $c.Substring(0,400) }; [pscustomobject]@{ p=[int]$_.ProcessId; pp=[int]$_.ParentProcessId; n=$_.Name; c=$c; s=([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(); k=([double]$_.KernelModeTime + [double]$_.UserModeTime); m=[int64]$_.WorkingSetSize } } }); @{ procs = $p; listen = $l } | ConvertTo-Json -Compress -Depth 4";
export function cpuTime(t) { const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(String(t).trim()); return m ? (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + +m[3] * 60 + +m[4] : 0; }
// `ps -eo pid=,ppid=,lstart=,time=,rss=,args=` (Linux and macOS). lstart is the absolute start ("Mon Dec 21 10:00:00 2026"), so
// the same process keeps the same start time between passes.
export function parsePs(text) {
  return String(text).split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{2}:\d{2}:\d{2})\s+(\d{4})\s+(\S+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], startMs: Date.parse(`${m[3]} ${m[4]}, ${m[6]} ${m[5]}`), cpuSec: cpuTime(m[7]), memMB: Math.round(+m[8] / 1024), name: m[9].trim().split(/\s+/)[0].split("/").pop(), cmd: m[9].trim() }))
    .filter((p) => Number.isFinite(p.startMs));
}
// Process ids that listen on a TCP port, or null when that cannot be read.
export function parseListen(text, platform = process.platform) {
  const out = new Set();
  if (platform === "darwin") { for (const l of String(text).split("\n")) if (/^p\d+$/.test(l.trim())) out.add(+l.trim().slice(1)); }
  else for (const m of String(text).matchAll(/pid=(\d+)/g)) out.add(+m[1]);
  return [...out];
}
function listListening(timeout = 30_000) {
  return new Promise((resolve) => {
    const [cmd, args] = process.platform === "darwin" ? ["lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fp"]] : ["ss", ["-ltnpH"]];
    execFile(cmd, args, { encoding: "utf8", timeout, windowsHide: true }, (err, out) => resolve(err ? null : parseListen(out)));
  });
}
export function listProcs(timeout = 90_000) {
  return new Promise((resolve) => {
    const win = process.platform === "win32";
    const [cmd, args] = win ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_PS]] : ["ps", ["-eo", "pid=,ppid=,lstart=,time=,rss=,args="]];
    execFile(cmd, args, { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 50_000_000, env: { ...process.env, LC_ALL: "C" } }, async (err, out) => {
      if (err) return resolve(null);
      if (!win) { const procs = parsePs(out); procs.listening = await listListening(); return resolve(procs); }
      try {
        const d = JSON.parse(out), list = Array.isArray(d.procs) ? d.procs : d.procs ? [d.procs] : [];
        const procs = list.map((x) => ({ pid: x.p, ppid: x.pp, name: x.n, cmd: x.c, startMs: x.s, cpuSec: x.k / 1e7, memMB: Math.round((x.m || 0) / 1048576) }));
        procs.listening = d.listen == null ? null : (Array.isArray(d.listen) ? d.listen : [d.listen]).map(Number);
        resolve(procs);
      } catch { resolve(null); }
    });
  });
}
function startOf(pid) {
  try {
    if (process.platform !== "win32") return null;
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}"; if($p -and $p.CreationDate){([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds()}`], { encoding: "utf8", timeout: 30_000, windowsHide: true }).trim();
    return /^\d+$/.test(out) ? Number(out) : null;
  } catch { return null; }
}
// Stop one process only when it still has the same start time. On other systems the start time comes from a fresh list.
export async function stopProc(pid, startMs, { list = listProcs, kill = (p) => (process.platform === "win32" ? execFileSync("taskkill", ["/PID", String(p), "/F"], { stdio: "ignore", timeout: 30_000, windowsHide: true }) : process.kill(p, "SIGTERM")) } = {}) {
  pid = Number(pid);
  if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid) return { ok: false, why: "not a process this can stop" };
  const now = process.platform === "win32" ? startOf(pid) : (await list())?.find((p) => p.pid === pid)?.startMs ?? null;
  if (now == null) return { ok: false, why: "it is not running any more" };
  if (Math.abs(now - Number(startMs)) > 2000) return { ok: false, why: "that process id belongs to a different program now" };
  try { kill(pid); return { ok: true }; } catch (e) { return { ok: false, why: String(e.message).split("\n")[0] }; }
}

// ---- one pass (the server runs it every 5 minutes) -----------------------------------------------------------------
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
// A run is over when result.json exists AND run.log has been quiet for 15 minutes (a runner whose model still talks is not).
export const QUIET_MS = 15 * 60_000;
export function finishedDir(dir, now = Date.now()) {
  try { if (!existsSync(join(dir, "result.json"))) return false; const f = existsSync(join(dir, "run.log")) ? join(dir, "run.log") : join(dir, "result.json"); return now - statSync(f).mtimeMs >= QUIET_MS; } catch { return false; }
}
export function jobsFrom(files) {
  const pids = [], dirs = [], names = [];
  for (const f of files) {
    const s = readJson(f, null);
    if (!s || typeof s !== "object") continue;
    const entries = Object.entries(s).flatMap(([k, v]) => Array.isArray(v) ? v.map((x, i) => [`${k}${i + 1}`, x]) : [[k, v]]); // parallel jobs sit in arrays
    for (const [k, v] of entries) if (v && typeof v === "object" && !Array.isArray(v) && (Number.isInteger(v.pid) || typeof v.runDir === "string")) {
      if (Number.isInteger(v.pid)) pids.push(v.pid);
      if (v.runDir) dirs.push(v.runDir);
      names.push(`${k} ${v.kind ?? ""} ${v.target ?? ""}`.trim());
    }
  }
  return { pids, dirs, names };
}
export const SIGHT_GAP_MS = 4.5 * 60_000;
export async function tick(cfg, { log = () => {}, list = listProcs, ask = null, stop = stopProc, now = Date.now(), file = stateFile(), dataDir = join(homedir(), ".claude", "control-panel") } = {}) {
  const s = settings(cfg);
  if (!s.on) return null;
  const st = readJson(file, {}), since = now - Date.parse(st.at ?? "");
  if (since >= 0 && since < SIGHT_GAP_MS) return null;
  const procs = await list();
  if (!procs?.length) return null;
  const key = (p) => `${p.pid}-${p.startMs}`;
  const cores = new Map();
  for (const p of procs) { const prev = st.samples?.[key(p)]; cores.set(p.pid, prev && now - prev.t >= 2 * 60_000 && p.cpuSec != null ? Math.max(0, (p.cpuSec - prev.cpu) / ((now - prev.t) / 1000)) : null); }
  const seen = {};
  for (const [pid, v] of Object.entries(st.seen ?? {})) if (now - (v.last ?? 0) < 24 * 3600_000) seen[pid] = v;
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const load = loadSummary(procs, cores, cpus().length || 1, (p) => ownerOf(p, chainOf(p, byPid, seen)));
  load.memUsedPct = Math.round((1 - freemem() / totalmem()) * 1000) / 10;
  const jobs = jobsFrom([join(dataDir, "state.json"), ...s.stateFiles]); // (the stop step re-reads them)
  const busy = load.cpuPct >= s.busyPercent;
  const rows = classify(procs, { now, selfPid: process.pid, tracked: jobs.pids, liveRunDirs: jobs.dirs, finished: (d) => finishedDir(d), busy, cfg: s, protect: s.protect, seen, cores, listening: procs.listening ?? null });
  // Pending keys carry their verdict: SAFE (or ASK) on two passes in a row, never ask then safe.
  const vkey = (r) => `${r.verdict === "ask" ? "a" : "s"}:${key(r)}`, before = new Set(st.pending ?? []);
  const judged = [], stopped = [];
  const files = [join(dataDir, "state.json"), ...s.stateFiles];
  // Re-checked right before each stop: a job may have taken the run folder since the list was read.
  const stillSafe = (r) => { const j = jobsFrom(files); if (r.rule === "finished-runner") return !j.dirs.map(norm).includes(norm(r.dir ?? "")) && finishedDir(r.dir ?? ""); return !j.pids.includes(r.pid) && !(r.chain ?? []).some((x) => x.alive && j.pids.includes(x.pid)); };
  const stopOne = async (r) => {
    const res = !stillSafe(r) ? { ok: false, why: "no longer safe at stop time" } : s.live ? await stop(r.pid, r.startMs) : { ok: false, why: "dry run" };
    const e = { at: new Date(now).toISOString(), pid: r.pid, name: r.name, owner: r.owner, rule: r.rule, by: r.by, why: r.why, cmd: r.cmd.slice(0, 200), done: !!res.ok, ...(res.ok ? {} : { notDone: res.why }) };
    stopped.push(e);
    log(`cleanup: ${s.live ? (res.ok ? "stopped" : "could not stop") : "would stop"} ${r.name} ${r.pid} (${r.owner}): ${r.why}${res.ok || !s.live ? "" : ` (${res.why})`}`);
  };
  // Rule stops first (before any slow model call), newest first: children before the runner that started them.
  for (const r of rows.filter((x) => x.verdict === "safe" && before.has(vkey(x))).sort((a, b) => b.startMs - a.startMs).slice(0, s.maxStops)) await stopOne({ ...r, by: "rule" });
  if (s.askModel) {
    st.cache ??= {};
    for (const r of rows.filter((x) => x.verdict === "ask" && before.has(vkey(x))).slice(0, 3)) {
      // A model pinned in config.json (cleanup.model / strongModel) keeps the claude command; otherwise the router picks.
      const pinned = s.model ? (p, step) => claudeAsk(p, step === "second" ? s.strongModel ?? s.model : s.model) : null;
      const v = await judge(r, { load, jobs: jobs.names.join(", "), ask: ask ?? pinned ?? ((p, step, o) => routedAsk(p, step, o, { dataDir })), cache: st.cache, now });
      judged.push({ pid: r.pid, name: r.name, verdict: v.verdict, why: v.why, model: v.model });
      if (v.verdict === "safe" && stopped.length < s.maxStops) await stopOne({ ...r, by: v.model, rule: "model", why: `${v.model} judged it safe: ${v.why}` });
      else log(`cleanup: ${r.name} ${r.pid} is busy and on no list; ${v.verdict === "keep" ? "kept" : "not sure, left alone"} (${v.why})`);
    }
  }
  const samples = {};
  for (const p of procs) if (p.cpuSec != null) samples[key(p)] = st.samples?.[key(p)] && now - st.samples[key(p)].t < 2 * 60_000 ? st.samples[key(p)] : { t: now, cpu: p.cpuSec };
  for (const p of procs) seen[p.pid] = { ppid: p.ppid, name: p.name, startMs: p.startMs, cmd: String(p.cmd ?? "").slice(0, 160), last: now };
  const out = { at: new Date(now).toISOString(), live: s.live, load, busy, judged, wouldStop: rows.filter((r) => r.verdict === "safe").map((r) => ({ pid: r.pid, name: r.name, owner: r.owner, why: r.why })),
    stopped: [...stopped.filter((e) => e.done), ...(st.stopped ?? [])].slice(0, 50), samples, seen, cache: st.cache ?? {}, pending: rows.filter((r) => r.verdict === "safe" || r.verdict === "ask").map(vkey) };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(out));
  if (stopped.some((e) => e.done)) try { appendFileSync(file.replace(/\.json$/, ".jsonl"), stopped.filter((e) => e.done).map((e) => JSON.stringify(e)).join("\n") + "\n"); } catch {}
  return out;
}
