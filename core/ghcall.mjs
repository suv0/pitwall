// One way to call gh (2026-12-23). Under heavy load (one process start took 164 s, about 800 processes running), gh
// calls ran out of time, each read was retried past the caller's own time limit, and the log said only "Command failed"
// or "spawnSync gh ETIMEDOUT", so the cause stayed hidden.
// Each try gets a time limit, only a passing problem (no answer, network, a 5xx, a cut-off answer) is tried again, with a
// growing pause, and never past the caller's deadline (opts.deadline or GH_CALL_DEADLINE). A login problem, a missing gh,
// a used-up limit or a 404 fails at once with its own plain line. A write (isWrite) gets one try only: a retried POST
// could post twice.
import { execFileSync, execFile } from "node:child_process";
import { isLimitError } from "./ghlimit.mjs";

const RETRY = new Set(["timeout", "network", "server", "parse"]);
const sleepSync = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const firstLine = (s) => String(s ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0] ?? "";

// What went wrong, as a kind and one plain line.
export function describeGhError(e, timeoutMs) {
  const stderr = String(e?.stderr ?? ""), text = `${e?.message ?? e} ${stderr}`, said = (firstLine(stderr) || firstLine(e?.message)).slice(0, 200);
  if (e?.code === "ENOENT") return { kind: "missing", line: "gh is not installed or not on PATH" };
  if (isLimitError(e)) return { kind: "limit", line: `GitHub rate limit used up: ${said}` };
  if (/gh auth login|HTTP 401|Bad credentials|not logged in|authentication (failed|required)|token .*(expired|revoked|invalid)/i.test(text)) return { kind: "auth", line: `GitHub login failed (run gh auth status): ${said}` };
  if (e instanceof SyntaxError) return { kind: "parse", line: `GitHub sent a cut-off answer: ${String(e.message).slice(0, 120)}` };
  if (/dial tcp|connectex|no such host|connection (reset|refused)|i\/o timeout|TLS handshake|stream error|unexpected EOF|EOF$/im.test(text)) return { kind: "network", line: `GitHub could not be reached: ${said}` };
  if (e?.noTime) return { kind: "timeout", line: "the time for this check ran out before GitHub answered" };
  if (e?.code === "ETIMEDOUT" || e?.killed || e?.signal === "SIGTERM") return { kind: "timeout", line: `GitHub did not answer within ${Math.round((timeoutMs ?? 0) / 1000)} s` };
  if (/HTTP 5\d\d|Bad Gateway|Service Unavailable|Gateway Time-?out|something went wrong/i.test(text)) return { kind: "server", line: `GitHub server error: ${said}` };
  if (/HTTP 404|Could not resolve to a|Not Found/i.test(text)) return { kind: "notfound", line: `not found on GitHub: ${said}` };
  return { kind: "other", line: said || "gh failed" };
}

// A call that changes something on GitHub. It gets one try only: tried again after a timeout it may post twice.
const WRITE_CMDS = new Set(["create", "comment", "edit", "merge", "close", "reopen", "review", "ready", "delete", "lock", "unlock", "transfer", "pin", "unpin", "add", "remove", "set"]);
export function isWrite(args) {
  const a = args.map(String), m = a.findIndex((x) => x === "-X" || x === "--method"), eq = a.find((x) => x.startsWith("--method="));
  if (a[0] === "api") {
    if (a[1] === "graphql") return a.some((x) => /^query=\s*mutation\b/.test(x));
    if (m >= 0) return !/^GET$/i.test(a[m + 1] ?? "");
    if (eq) return !/=GET$/i.test(eq);
    return a.some((x) => /^(-f|-F|--field|--raw-field|--input)$/.test(x));
  }
  return a[0] === "label" || WRITE_CMDS.has(a[1]);
}

// When gh runs out of time, starting a program is timed (at most once a minute): over 3 s, this computer is too busy, not GitHub.
let slowAt = 0, slowSec = 0;
export function startSec(run = () => execFileSync(process.execPath, ["-e", "0"], { stdio: "ignore", windowsHide: true, timeout: 20_000 }), now = Date.now) {
  if (slowAt && now() - slowAt < 60_000) return slowSec;
  const t = now(); try { run(); } catch {}
  slowAt = now(); return (slowSec = (slowAt - t) / 1000);
}
export const busyLine = (line, sec) => (sec > 3 ? `this computer is too busy (starting a program takes ${Math.round(sec)} s): ${line}` : line);
function wrap(e, args, timeoutMs, tryNo, tries, probe = false) {
  const d = describeGhError(e, timeoutMs);
  if (probe && d.kind === "timeout" && !e?.noTime && tryNo >= tries) d.line = busyLine(d.line, startSec());
  const err = new Error(`${d.line} (gh ${args.slice(0, 2).join(" ")}, try ${tryNo} of ${tries})`);
  Object.assign(err, { ghKind: d.kind, ghLine: d.line, cause: e, stderr: e?.stderr, code: e?.code, killed: e?.killed, signal: e?.signal });
  return err;
}

// opts: timeoutMs per try, tries, backoffMs (pause before try 2, 3, ...), deadline (epoch ms; default GH_CALL_DEADLINE),
// json (parse inside the loop, so a cut-off answer is tried again), exec/sleep (tests), and execFile options.
function plan(opts) {
  const { timeoutMs = 60_000, tries = 3, backoffMs = [5_000, 15_000], deadline = Number(process.env.GH_CALL_DEADLINE) || Infinity, json = false, exec, sleep, now = Date.now, ...rest } = opts;
  return { timeoutMs, tries, backoffMs, deadline, json, exec, sleep, now, rest };
}
const pause = (p, i) => p.backoffMs[Math.min(i - 1, p.backoffMs.length - 1)] ?? 0;
const MIN_TRY_MS = 3_000;

export function ghRead(args, opts = {}) {
  const p = plan(opts), exec = p.exec ?? execFileSync, sleep = p.sleep ?? sleepSync;
  if (isWrite(args)) p.tries = 1;
  for (let i = 1; ; i++) {
    const left = p.deadline - p.now(), t = Math.min(p.timeoutMs, left);
    try {
      if (t < MIN_TRY_MS) throw Object.assign(new Error("no time left"), { code: "ETIMEDOUT", noTime: true });
      const out = exec("gh", args, { encoding: "utf8", maxBuffer: 64 << 20, windowsHide: true, ...p.rest, timeout: t });
      return p.json ? JSON.parse(out) : out;
    } catch (e) {
      const err = wrap(e, args, t, i, p.tries, !p.exec), wait = pause(p, i);
      if (i >= p.tries || !RETRY.has(err.ghKind) || p.deadline - p.now() - wait < MIN_TRY_MS) throw err;
      sleep(wait);
    }
  }
}
export const ghReadJson = (args, opts = {}) => ghRead(args, { ...opts, json: true });

export async function ghReadAsync(args, opts = {}) {
  const p = plan(opts);
  const exec = p.exec ?? ((f, a, o) => new Promise((res, rej) => execFile(f, a, o, (e, stdout, stderr) => (e ? rej(Object.assign(e, { stderr })) : res(stdout)))));
  const sleep = p.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  if (isWrite(args)) p.tries = 1;
  for (let i = 1; ; i++) {
    const t = Math.min(p.timeoutMs, p.deadline - p.now());
    try {
      if (t < MIN_TRY_MS) throw Object.assign(new Error("no time left"), { code: "ETIMEDOUT", noTime: true });
      const out = await exec("gh", args, { encoding: "utf8", maxBuffer: 64 << 20, windowsHide: true, ...p.rest, timeout: t });
      return p.json ? JSON.parse(out) : out;
    } catch (e) {
      const err = wrap(e, args, t, i, p.tries, !p.exec), wait = pause(p, i);
      if (i >= p.tries || !RETRY.has(err.ghKind) || p.deadline - p.now() - wait < MIN_TRY_MS) throw err;
      await sleep(wait);
    }
  }
}
export const ghReadJsonAsync = (args, opts = {}) => ghReadAsync(args, { ...opts, json: true });
