// node runner.mjs <prompt file> <log file> <model> <checkout dir>
// Started detached by tick.mjs. Runs one headless `claude -p`, streams its output into the log, writes a heartbeat
// file next to it every 20 seconds, and appends a runner_exit line when claude ends. Then it asks for a new tick.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join } from "node:path";
import { HERE, loadConfig } from "./common.mjs";

const [promptFile, logFile, model, cwd] = process.argv.slice(2);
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
  const opts = { cwd: cwd || process.cwd(), windowsHide: true, env: process.env };
  if (process.platform !== "win32") return spawn(c.claudeCommand, args, opts);
  const file = findOnWindows(c.claudeCommand);
  if (!file || /\.(exe|com)$/i.test(file)) return spawn(file ?? c.claudeCommand, args, opts);
  // .cmd or .bat shim: it needs cmd.exe, with every argument quoted by us.
  return spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${[file, ...args].map(quote).join(" ")}"`], { ...opts, windowsVerbatimArguments: true });
}

let finished = false;
function finish(code) {
  if (finished) return;
  finished = true;
  clearInterval(timer);
  logLine({ type: "runner_exit", code });
  // A new tick right away instead of waiting for the scheduler (tick.mjs has its own lock, so a double start just exits).
  try { spawn(process.execPath, [join(HERE, "tick.mjs")], { detached: true, stdio: "ignore", windowsHide: true, env: process.env }).unref(); } catch {}
  setTimeout(() => process.exit(0), 500);
}

// claude needs pipes (it can exit at once when its stdout is a plain file on Windows), so this parent holds them.
const child = launch();
child.on("error", (e) => { logLine({ type: "runner_error", message: String(e.message) }); finish(127); });
child.stdout?.on("data", (d) => appendFileSync(logFile, d));
child.stderr?.on("data", (d) => appendFileSync(logFile, d));
// If claude exits before it reads the prompt, writing to its stdin fails with EPIPE; that must not crash this runner.
child.stdin?.on("error", (e) => logLine({ type: "runner_error", message: `stdin: ${e.message}` }));
try { child.stdin?.end(readFileSync(promptFile, "utf8")); } catch (e) { logLine({ type: "runner_error", message: `prompt: ${e.message}` }); }
child.on("close", (code) => finish(code));
