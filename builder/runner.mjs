// node runner.mjs <prompt file> <log file> <model> <checkout dir> [claude|other] [kind] [size]
// Started detached by tick.mjs. Streams one local tool's output, writes a heartbeat every 20 seconds,
// and appends the shared runner_exit line when it ends. Then it asks for a new tick.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join } from "node:path";
import { HERE, killCommandTree, loadConfig } from "./common.mjs";
import { loadRouteConfig } from "../core/config.mjs";
import { otherInvocation } from "../core/other-builder.mjs";

const [promptFile, logFile, model, cwd, builder = "claude", kind, size] = process.argv.slice(2);
const c = loadConfig();
const args = ["-p", ...(model ? ["--model", model] : []), "--output-format", "stream-json", "--verbose", "--allowedTools", c.allowedTools.join(","), ...c.claudeArgs.map(String)];
const logLine = (o) => { try { appendFileSync(logFile, `\n${JSON.stringify(o)}\n`); } catch {} };
const beat = () => { try { writeFileSync(join(dirname(logFile), "heartbeat.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); } catch {} };
beat();
const timer = setInterval(beat, 20_000);

// Windows: find the real file behind "claude" (claude.exe, or an npm .cmd shim) so no shell sees unquoted arguments.
function findOnWindows(cmd) {
  const exts = ["", ...(process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";").filter(Boolean)];
  const hasExt = !!extname(cmd);
  const dirs = /[\/]/.test(cmd) || isAbsolute(cmd) ? [""] : (process.env.PATH || "").split(delimiter).filter(Boolean);
  // .exe wins over a shim in the same folder
  for (const ext of [...(hasExt ? [""] : []), ".exe", ...exts])
    for (const d of dirs) { const f = join(d, cmd + ext); try { if (statSync(f).isFile()) return f; } catch {} }
  return null;
}
const quote = (a) => (/^[\w@+=:,./\-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""')}"`);
function launch() {
  const opts = { cwd: cwd || process.cwd(), windowsHide: true, env: process.env, shell: false };
  if (builder === "other") {
    const config = loadRouteConfig().otherBuilder;
    if (config.tool !== model) throw new Error("the other builder changed since routing; route the job again");
    const invocation = otherInvocation(config, { kind, size }, { promptFile, runDir: dirname(logFile), cwd: opts.cwd });
    const file = process.platform === "win32" ? findOnWindows(invocation.file) ?? invocation.file : invocation.file;
    if (/\.(cmd|bat)$/i.test(file)) throw new Error("other builder batch shims require a shell; configure node and the CLI's script or a native executable");
    return { child: spawn(file, invocation.args, opts), stdin: invocation.stdin, timeoutMs: Math.min(invocation.timeoutMs, (c.caps.jobMinutes[kind] ?? 60) * 60_000) };
  }
  if (process.platform !== "win32") return { child: spawn(c.claudeCommand, args, opts), stdin: true };
  const file = findOnWindows(c.claudeCommand);
  if (!file || /\.(exe|com)$/i.test(file)) return { child: spawn(file ?? c.claudeCommand, args, opts), stdin: true };
  // .cmd or .bat shim: it needs cmd.exe, with every argument quoted by us.
  return { child: spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${[file, ...args].map(quote).join(" ")}"`], { ...opts, windowsVerbatimArguments: true }), stdin: true };
}

let finished = false, commandTimer;
function finish(code) {
  if (finished) return;
  finished = true;
  clearInterval(timer);
  clearTimeout(commandTimer);
  // The parser recognizes a terminal turn even when this tool doesn't emit Claude stream-json.
  // result.json remains authoritative; a clean exit with no file counts as a final failed turn.
  if (builder === "other") logLine({ type: "result", is_error: code !== 0 });
  logLine({ type: "runner_exit", code });
  // A new tick right away instead of waiting for the scheduler (tick.mjs has its own lock, so a double start just exits).
  try { spawn(process.execPath, [join(HERE, "tick.mjs")], { detached: true, stdio: "ignore", windowsHide: true, env: process.env }).unref(); } catch {}
  setTimeout(() => process.exit(0), 500);
}

// claude needs pipes (it can exit at once when its stdout is a plain file on Windows), so this parent holds them.
let launched;
try { launched = launch(); } catch (e) { logLine({ type: "runner_error", message: String(e.message) }); finish(127); }
if (launched) {
  const { child } = launched;
  if (launched.timeoutMs) commandTimer = setTimeout(() => { killCommandTree(child.pid); finish("timeout"); }, launched.timeoutMs);
  child.on("error", (e) => { logLine({ type: "runner_error", message: String(e.message) }); finish(127); });
  child.stdout?.on("data", (d) => appendFileSync(logFile, d));
  child.stderr?.on("data", (d) => appendFileSync(logFile, d));
  // If a tool exits before it reads the prompt, EPIPE must not crash this runner.
  child.stdin?.on("error", (e) => logLine({ type: "runner_error", message: `stdin: ${e.message}` }));
  try { child.stdin?.end(launched.stdin ? readFileSync(promptFile, "utf8") : undefined); } catch (e) { logLine({ type: "runner_error", message: `prompt: ${e.message}` }); }
  child.on("close", (code) => finish(code));
}
