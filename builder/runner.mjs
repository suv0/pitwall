// node runner.mjs <prompt file> <log file> <model> <checkout dir>
// Started detached by tick.mjs. Runs one headless `claude -p`, streams its output into the log, writes a heartbeat
// file next to it every 20 seconds, and appends a runner_exit line when claude ends. Then it asks for a new tick.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadConfig } from "./common.mjs";

const [promptFile, logFile, model, cwd] = process.argv.slice(2);
const c = loadConfig();
const args = ["-p", ...(model ? ["--model", model] : []), "--output-format", "stream-json", "--verbose", "--allowedTools", c.allowedTools.join(","), ...c.claudeArgs.map(String)];
const beat = () => { try { writeFileSync(join(dirname(logFile), "heartbeat.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); } catch {} };
beat();
const timer = setInterval(beat, 20_000);
// claude needs pipes (it can exit at once when its stdout is a plain file on Windows), so this parent holds them.
const child = spawn(c.claudeCommand, args, { cwd: cwd || process.cwd(), shell: process.platform === "win32", windowsHide: true, env: process.env });
child.on("error", (e) => appendFileSync(logFile, `${JSON.stringify({ type: "runner_error", message: String(e.message) })}\n`));
child.stdout.on("data", (d) => appendFileSync(logFile, d));
child.stderr.on("data", (d) => appendFileSync(logFile, d));
child.stdin.end(readFileSync(promptFile, "utf8"));
child.on("close", (code) => {
  clearInterval(timer);
  appendFileSync(logFile, `\n{"type":"runner_exit","code":${code}}\n`);
  // A new tick right away instead of waiting for the scheduler (tick.mjs has its own lock, so a double start just exits).
  try { spawn(process.execPath, [join(import.meta.dirname, "tick.mjs")], { detached: true, stdio: "ignore", windowsHide: true, env: process.env }).unref(); } catch {}
  setTimeout(() => process.exit(0), 500);
});
