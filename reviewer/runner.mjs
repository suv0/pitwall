// node runner.mjs <run folder>
// Started detached by tick.mjs. Reads <run folder>/job.json and runs, in order:
//   1. one headless `claude -p` review (read-only tools, hooks off), log in run.log
//   2. optionally one `codex exec` second look (read-only sandbox), answer in codex.md, log in codex.log
// Each step has a hard time limit and is killed after `silenceMinutes` without any output. A heartbeat file is
// written every 20 seconds. At the end it writes done.json; the next tick reads it.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { delimiter, extname, isAbsolute, join } from "node:path";
import { killTree } from "../builder/common.mjs";

const runDir = process.argv[2];
const job = JSON.parse(readFileSync(join(runDir, "job.json"), "utf8"));
const beat = () => { try { writeFileSync(join(runDir, "heartbeat.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); } catch {} };
beat();
const hb = setInterval(beat, 20_000);
const note = (file, o) => { try { appendFileSync(file, `\n${JSON.stringify(o)}\n`); } catch {} };

// Windows: find the real file behind "claude" (an .exe or an npm .cmd shim) so no shell sees unquoted arguments.
function findOnWindows(cmd) {
  const exts = ["", ...(process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";").filter(Boolean)];
  const dirs = /[\/\\]/.test(cmd) || isAbsolute(cmd) ? [""] : (process.env.PATH || "").split(delimiter).filter(Boolean);
  for (const ext of [...(extname(cmd) ? [""] : []), ".exe", ...exts])
    for (const d of dirs) { const f = join(d, cmd + ext); try { if (statSync(f).isFile()) return f; } catch {} }
  return null;
}
const quote = (a) => (/^[\w@+=:,./\\-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""')}"`);
function launch(command, args, opts) {
  if (process.platform !== "win32") return spawn(command, args, opts); // same process group as the runner, so one group kill from the tick reaches it
  const file = findOnWindows(command);
  if (!file || /\.(exe|com)$/i.test(file)) return spawn(file ?? command, args, opts);
  return spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${[file, ...args].map(quote).join(" ")}"`], { ...opts, windowsVerbatimArguments: true });
}

// One step: stdin text in, output appended to logFile. Resolves { code, reason } where reason is ok, timeout, silence or error.
function step({ name, command, args, stdin, logFile, minutes, silenceMinutes }) {
  return new Promise((resolve) => {
    let reason = null, child, last = Date.now();
    try { child = launch(command, args, { cwd: job.cwd, windowsHide: true, env: process.env }); }
    catch (e) { note(logFile, { type: "runner_error", step: name, message: String(e.message) }); return resolve({ code: 127, reason: "error" }); }
    const stop = (why) => { if (reason) return; reason = why; note(logFile, { type: "runner_kill", step: name, reason: why }); if (child.pid) killTree(child.pid); };
    const limit = setTimeout(() => stop("timeout"), minutes * 60_000);
    const watch = setInterval(() => { if (Date.now() - last > silenceMinutes * 60_000) stop("silence"); }, 30_000);
    const out = (d) => { last = Date.now(); try { appendFileSync(logFile, d); } catch {} };
    child.stdout?.on("data", out); child.stderr?.on("data", out);
    child.stdin?.on("error", () => {});
    child.on("error", (e) => { note(logFile, { type: "runner_error", step: name, message: String(e.message) }); stop("error"); });
    child.on("close", (code) => { clearTimeout(limit); clearInterval(watch); resolve({ code, reason: reason ?? (code === 0 ? "ok" : "error") }); });
    try { child.stdin?.end(stdin); } catch {}
  });
}

const result = { startedAt: new Date().toISOString() };
const claude = await step({
  name: "claude", command: job.claudeCommand, logFile: join(runDir, "run.log"), minutes: job.minutes, silenceMinutes: job.silenceMinutes,
  stdin: readFileSync(join(runDir, "prompt.md"), "utf8"),
  args: ["-p", "--model", job.model, "--output-format", "stream-json", "--verbose", "--settings", join(runDir, "settings.json"),
    "--strict-mcp-config", "--no-session-persistence", ...(job.addDir ? ["--add-dir", job.addDir] : []), "--allowedTools", "Read,Grep,Glob"],
});
result.claude = claude;
if (claude.reason === "ok" && job.codex) {
  const c = job.codex;
  const args = ["exec", ...(c.model ? ["-m", c.model] : []), ...(c.effort ? ["-c", `model_reasoning_effort=${c.effort}`] : []), "-s", "read-only", "-C", job.cwd, "--skip-git-repo-check", "-o", join(runDir, "codex.md"), "-"];
  result.codex = await step({ name: "codex", command: c.command, args, logFile: join(runDir, "codex.log"), minutes: c.minutes, silenceMinutes: job.silenceMinutes, stdin: readFileSync(join(runDir, "codex-prompt.md"), "utf8") });
}
clearInterval(hb);
result.endedAt = new Date().toISOString();
note(join(runDir, "run.log"), { type: "runner_exit", code: claude.code });
writeFileSync(join(runDir, "done.json"), JSON.stringify(result));
setTimeout(() => process.exit(0), 300);
