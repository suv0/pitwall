// TokenEconomizer (Microsoft, MIT, https://github.com/microsoft/TokenEconomizer): an optional plugin for Claude Code,
// Codex and other agents that learns per repository (folds sessions, injects short facts, proposes unused tools to
// prune, nudges a looping turn). Pitwall never bundles it. This module only:
//   status(): detects it (plugin switches in the agents' own config, its state folder ~/.tokeneconomizer) and reads what
//             it learned through its own `status --json`, run as an argument list with a timeout, cached.
//   setup():  the fixed "Set up TokenEconomizer" action: clone or fast-forward the pinned repository, register the
//             plugin with each agent CLI found, point TE_PYTHON at a Python 3.10+ when none is on PATH, and write safe
//             defaults to its config without replacing keys you set. Nothing here comes from the browser.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

export const TE_URL = "https://github.com/microsoft/TokenEconomizer";
export const TE_ID = "tokeneconomizer@tokeneconomizer";
export const TESTED = { claude: ["2.1.300", "2.1.329"], codex: ["0.153.1", "0.171.0"] };
export const TE_DEFAULTS = { toolprune: "propose", history_import: true };
export const MANUAL_STEP = "Codex asks once to approve the plugin's hooks: on your next interactive codex start, pick \"Hooks need review\" and then \"Trust all and continue\".";
export const TURN_OFF = "To pause it set TE_DISABLE=1 in your environment; to remove it run claude plugin uninstall tokeneconomizer@tokeneconomizer (and codex plugin remove tokeneconomizer@tokeneconomizer).";

const readText = (f) => { try { return readFileSync(f, "utf8"); } catch { return null; } };
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const slash = (p) => String(p ?? "").replace(/\\/g, "/");

export const realRun = (file, args, { cwd, timeout = 60_000, env } = {}) => new Promise((resolve) => {
  execFile(file, args, { cwd, timeout, windowsHide: true, maxBuffer: 8 << 20, env: env ?? process.env },
    (e, out, err) => resolve({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, out: String(out ?? "").trim(), err: String(err ?? "").trim() }));
});

// An agent CLI as [file, ...prefix]: a native program, or node plus the script behind an npm .cmd shim (a .cmd would need
// a shell). null when it is not installed.
export function resolveCli(name, { env = process.env, platform = process.platform, exists = existsSync } = {}) {
  const dirs = String(env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : delimiter).filter(Boolean);
  for (const d of dirs) {
    if (platform !== "win32") { if (exists(join(d, name))) return [join(d, name)]; continue; }
    if (exists(join(d, name + ".exe"))) return [join(d, name + ".exe")];
    if (exists(join(d, name + ".cmd"))) {
      const js = { codex: join(d, "node_modules", "@openai", "codex", "bin", "codex.js"), claude: join(d, "node_modules", "@anthropic-ai", "claude-code", "cli.js") }[name];
      if (js && exists(js)) return [process.execPath, js];
    }
  }
  return null;
}
const vnum = (v) => String(v ?? "").split(".").map((x) => parseInt(x, 10) || 0);
const vcmp = (a, b) => { const x = vnum(a), y = vnum(b); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };
export function versionNote(host, version) {
  const [lo, hi] = TESTED[host] ?? [];
  if (!version || !lo) return null;
  return vcmp(version, lo) < 0 || vcmp(version, hi) > 0 ? `${host === "claude" ? "Claude Code" : "Codex"} ${version} is outside the range TokenEconomizer was tested with (${lo} to ${hi}); it may still work.` : null;
}

// Where things are. home = your home folder (tests pass a temporary one).
export function locate({ home = homedir(), cfg = {} } = {}) {
  const te = cfg.tokenEconomizer ?? {};
  const state = typeof te.home === "string" && te.home ? te.home : join(home, ".tokeneconomizer");
  const known = readJson(join(home, ".claude", "plugins", "known_marketplaces.json"))?.tokeneconomizer;
  const codexToml = readText(join(home, ".codex", "config.toml")) ?? "";
  const codexSrc = /\[marketplaces\.tokeneconomizer\][^[]*?source\s*=\s*'([^']+)'/.exec(codexToml)?.[1]?.replace(/^\\\\\?\\/, "");
  const dir = [te.dir, known?.installLocation, known?.source?.path, codexSrc, join(home, "tools", "TokenEconomizer")]
    .find((d) => typeof d === "string" && d && existsSync(join(d, "plugin", "scripts", "te_bootstrap.py"))) ?? (typeof te.dir === "string" && te.dir ? te.dir : join(home, "tools", "TokenEconomizer"));
  return { state, dir, codexToml };
}
export function hosts({ home = homedir(), codexToml } = {}) {
  const claude = readJson(join(home, ".claude", "settings.json"))?.enabledPlugins?.[TE_ID] === true;
  const toml = codexToml ?? readText(join(home, ".codex", "config.toml")) ?? "";
  const codex = /\[plugins\."tokeneconomizer@tokeneconomizer"\]\s*\r?\n\s*enabled\s*=\s*true/.test(toml);
  const codexHooksTrusted = toml.includes(`[hooks.state."${TE_ID}:`);
  // opencode (experimental in TokenEconomizer) loads it from a link in its plugins folder.
  const opencode = existsSync(join(home, ".config", "opencode", "plugins", "tokeneconomizer.ts"));
  return { claude, codex, codexHooksTrusted, opencode };
}

// Whether TokenEconomizer runs inside a job on this agent: installed for it and not paused with TE_DISABLE. null: not an
// agent it knows. A job started with only project settings does not load user plugins; that brain passes its own answer.
export function teActive(agent, { home = homedir(), env = process.env } = {}) {
  if (!["claude", "codex", "opencode"].includes(agent)) return null;
  if (env.TE_DISABLE === "1") return false;
  try { return hosts({ home })[agent] === true; } catch { return null; }
}
// Whether it really handled a Claude job: it fails open, so being installed is not proof. Its state folder holds a
// record per session it saw; the session id comes from the job's stream-json log. Other agents: teActive.
export function teRan(logFile, agent, { home = homedir(), env = process.env } = {}) {
  if (agent !== "claude") return teActive(agent, { home, env });
  try {
    const id = /"session_id":"([\w-]{8,64})"/.exec(readFileSync(logFile, "utf8").slice(0, 400_000))?.[1];
    return id ? existsSync(join(home, ".tokeneconomizer", "sessions", "claude", `${id}.json`)) : null;
  } catch { return null; }
}
// A Python 3.10+ for TokenEconomizer: TE_PYTHON when set, else python3 or python on PATH (not the Microsoft Store alias).
export function findPython({ env = process.env, platform = process.platform, exists = existsSync } = {}) {
  if (env.TE_PYTHON && exists(env.TE_PYTHON)) return { path: env.TE_PYTHON, fromEnv: true };
  const dirs = String(env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : delimiter).filter(Boolean);
  for (const name of platform === "win32" ? ["python3.exe", "python.exe"] : ["python3", "python"])
    for (const d of dirs) if (!/WindowsApps/i.test(d) && exists(join(d, name))) return { path: join(d, name), onPath: true };
  if (platform === "win32") for (const d of dirs) if (/WindowsApps/i.test(d) && exists(join(d, "python.exe"))) return { path: join(d, "python.exe"), storeAlias: true };
  return null;
}
// Windows: the user's saved TE_PYTHON (the panel may have started before it was set).
async function savedTePython(run, platform) {
  if (platform !== "win32") return null;
  const r = await run("reg", ["query", "HKCU\\Environment", "/v", "TE_PYTHON"], { timeout: 10_000 });
  return /TE_PYTHON\s+REG_\w+\s+(.+)$/m.exec(r.out)?.[1]?.trim() || null;
}

// ---- status ---------------------------------------------------------------------------------------------------------
let cache = { at: 0, value: null, busy: null };
export async function status({ home = homedir(), cfg = {}, run = realRun, env = process.env, platform = process.platform, maxRepos = 4, now = Date.now() } = {}) {
  const loc = locate({ home, cfg }), h = hosts({ home, codexToml: loc.codexToml });
  const cloned = existsSync(join(loc.dir, "plugin", "scripts", "te_bootstrap.py"));
  const config = readJson(join(loc.state, "config.json"));
  const out = { installed: h.claude || h.codex, cloned, dir: slash(loc.dir), stateDir: slash(loc.state), hosts: h, config, versions: {}, notes: [], repos: [], at: new Date(now).toISOString() };
  for (const name of ["claude", "codex"]) {
    const cli = resolveCli(name, { env, platform });
    if (!cli) continue;
    const r = await run(cli[0], [...cli.slice(1), "--version"], { timeout: 20_000 });
    const v = /(\d+\.\d+\.\d+)/.exec(r.out)?.[1] ?? null;
    out.versions[name] = v;
    if (h[name]) { const n = versionNote(name, v); if (n) out.notes.push(n); }
  }
  if (h.codex && !h.codexHooksTrusted) out.notes.push(MANUAL_STEP);
  const py = env.TE_PYTHON ? { path: env.TE_PYTHON } : ((p) => p ? { path: p } : findPython({ env, platform }))(await savedTePython(run, platform));
  const index = readJson(join(loc.state, "index.json"));
  const checkouts = Object.entries(index?.checkouts ?? {}).filter(([path]) => existsSync(path)).slice(0, maxRepos);
  for (const [path, { key }] of checkouts) {
    const label = readJson(join(loc.state, "repos", key, "repo.json"))?.label ?? key;
    let hostDirs = []; try { hostDirs = readdirSync(join(loc.state, "repos", key)).filter((d) => statSync(join(loc.state, "repos", key, d)).isDirectory()); } catch {}
    for (const host of hostDirs.filter((d) => /^[a-z]{2,12}$/.test(d)).slice(0, 4)) {
      let s = null;
      if (cloned && py) {
        const r = await run(py.path, [join(loc.dir, "plugin", "scripts", "te_bootstrap.py"), "cli", "--cwd", path, "--host", host, "status", "--json"], { timeout: 20_000, env: { ...env, PYTHONUTF8: "1" } });
        try { s = JSON.parse(r.out); } catch {}
      }
      const L = s?.ledger ?? ledgerOf(join(loc.state, "repos", key, host, "ledger.jsonl"));
      out.repos.push({ repo: label, host, sessions: L.sessions ?? 0, effectiveTokens: Math.round(L.effective_tokens ?? 0), overheadPct: +(((L.overhead_frac ?? 0) * 100).toFixed(1)), redirects: L.nudges ?? 0,
        facts: s?.microskills?.injected_lines ?? null, microskills: s?.config?.microskills ?? null, prune: s?.toolprune ? { mode: s.toolprune.mode, proposal: s.toolprune.proposal ?? [], applied: s.toolprune.applied ?? [] } : null,
        loopguard: s?.loopguard?.mode ?? null, source: s ? "status" : "files" });
    }
  }
  return out;
}
// The fallback when its CLI cannot run: totals from the ledger it writes (one JSON line per folded session).
function ledgerOf(file) {
  const L = { sessions: 0, effective_tokens: 0, overhead: 0, nudges: 0 };
  for (const line of (readText(file) ?? "").split("\n")) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e?.kind !== "session") continue;
    L.sessions++; L.effective_tokens += Number(e.effective_tokens) || 0; L.nudges += Number(e.nudges) || 0;
    L.overhead += Object.values(e.overhead ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
  }
  L.overhead_frac = L.effective_tokens ? L.overhead / L.effective_tokens : 0;
  return L;
}
// Cached for the page: at most one read at a time, a fresh one every 10 minutes (each read runs Python per repository).
export function cachedStatus(opts = {}, maxAgeMs = 10 * 60_000) {
  if (!cache.busy && Date.now() - cache.at > maxAgeMs) cache.busy = status(opts).then((v) => { cache = { at: Date.now(), value: v, busy: null }; }, () => { cache.busy = null; cache.at = Date.now(); });
  return cache.value;
}
export const clearCache = () => { cache = { at: 0, value: null, busy: null }; };

// ---- setup ----------------------------------------------------------------------------------------------------------
export async function setup({ home = homedir(), cfg = {}, run = realRun, env = process.env, platform = process.platform, exists = existsSync } = {}) {
  const loc = locate({ home, cfg }), steps = [], fail = (text) => ({ ok: false, steps, why: text, manual: MANUAL_STEP, turnOff: TURN_OFF });
  const say = (ok, text) => steps.push({ ok, text });
  const git = resolveCli("git", { env, platform, exists });
  if (!exists(join(loc.dir, ".git"))) {
    if (!git) return fail("git is not installed, so TokenEconomizer can't be downloaded.");
    mkdirSync(dirname(loc.dir), { recursive: true });
    const r = await run(git[0], ["clone", "--depth", "1", TE_URL, loc.dir], { timeout: 180_000 });
    if (r.code !== 0) return fail(`Could not clone ${TE_URL}: ${(r.err || r.out).split("\n").at(-1)}`);
    say(true, `Downloaded TokenEconomizer to ${slash(loc.dir)}.`);
  } else if (git) {
    const o = await run(git[0], ["-C", loc.dir, "remote", "get-url", "origin"], { timeout: 20_000 });
    if (!/github\.com[/:]microsoft\/TokenEconomizer(\.git)?$/i.test(o.out)) return fail(`${slash(loc.dir)} is not a clone of ${TE_URL}; nothing was changed.`);
    const p = await run(git[0], ["-C", loc.dir, "pull", "--ff-only", "--quiet"], { timeout: 180_000 });
    say(p.code === 0, p.code === 0 ? `Updated the clone in ${slash(loc.dir)}.` : `Could not update the clone (${(p.err || p.out).split("\n").at(-1)}); the copy there is used as it is.`);
  }
  const h = hosts({ home });
  const clis = { claude: resolveCli("claude", { env, platform, exists }), codex: resolveCli("codex", { env, platform, exists }) };
  if (!clis.claude && !clis.codex) return fail("Neither Claude Code nor Codex is installed on this PC.");
  const cmds = { claude: [["plugin", "marketplace", "add", loc.dir], ["plugin", "install", TE_ID]], codex: [["plugin", "marketplace", "add", loc.dir], ["plugin", "add", TE_ID]] };
  for (const host of ["claude", "codex"]) {
    const cli = clis[host];
    if (!cli) { say(true, `${host === "claude" ? "Claude Code" : "Codex"} is not installed: skipped.`); continue; }
    if (h[host]) { say(true, `${host === "claude" ? "Claude Code" : "Codex"}: already installed.`); continue; }
    for (const a of cmds[host]) {
      const r = await run(cli[0], [...cli.slice(1), ...a], { timeout: 180_000 });
      const okish = r.code === 0 || /already/i.test(r.err + r.out);
      say(okish, `${host} ${a.slice(0, 3).join(" ")}: ${okish ? "done" : (r.err || r.out).split("\n").at(-1).slice(0, 200)}`);
      if (!okish) break;
    }
  }
  // opencode (experimental): a link to the clone's plugin file in its plugins folder, when opencode is installed.
  const oc = resolveCli("opencode", { env, platform, exists }), link = join(home, ".config", "opencode", "plugins", "tokeneconomizer.ts");
  if (oc && !h.opencode) {
    try { mkdirSync(dirname(link), { recursive: true }); symlinkSync(join(loc.dir, "plugin", "opencode", "tokeneconomizer.ts"), link, "file"); say(true, "opencode: linked the plugin (experimental)."); }
    catch { say(false, `opencode: could not create the link (Windows needs Developer Mode for links). Link ${slash(join(loc.dir, "plugin", "opencode", "tokeneconomizer.ts"))} into ${slash(dirname(link))} by hand.`); }
  }
  const py = findPython({ env, platform, exists });
  if (!py) say(false, "No Python 3.10 or newer was found. Install Python, then run this again.");
  else if (py.onPath || py.fromEnv) say(true, `Python: ${slash(py.path)}.`);
  else {
    const t = await run(py.path, ["-c", "import sys; print(sys.version_info >= (3, 10))"], { timeout: 15_000 });
    if (t.out !== "True") say(false, `${slash(py.path)} is not a working Python 3.10 or newer. Install Python, then run this again.`);
    else if (platform === "win32") { const r = await run("setx", ["TE_PYTHON", py.path], { timeout: 20_000 }); say(r.code === 0, r.code === 0 ? `Set TE_PYTHON to ${slash(py.path)} for your account (new terminals see it).` : "Could not set TE_PYTHON."); }
    else say(false, `Set TE_PYTHON=${py.path} in your shell profile.`);
  }
  const file = join(loc.state, "config.json");
  const raw = readText(file);
  let saved = {}; try { saved = raw ? JSON.parse(raw) : {}; } catch { return fail(`${slash(file)} is not valid JSON; fix or remove it, then run this again.`); }
  const missing = Object.entries(TE_DEFAULTS).filter(([k]) => !(k in saved));
  if (missing.length) { mkdirSync(loc.state, { recursive: true }); writeFileSync(file, JSON.stringify({ ...saved, ...Object.fromEntries(missing) }, null, 2) + "\n"); say(true, `Saved safe defaults (${missing.map(([k, v]) => `${k}=${v}`).join(", ")}).`); }
  else say(true, "Its settings were already there; kept as they are.");
  clearCache();
  return { ok: steps.every((s) => s.ok), steps, why: steps.map((s) => s.text).join(" "), manual: clis.codex ? MANUAL_STEP : null, turnOff: TURN_OFF };
}
