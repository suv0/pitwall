#!/usr/bin/env node
// Says one old card again in plain words (core/plain.mjs), in its own process, so the panel never waits for a model.
//   node core/plain-rewrite.mjs <job.json> <answer.json>
// job.json: { source, names, command, dataDir }. command (config.json "plainCards.command", never from the page) gets the
// prompt on stdin and prints the answer; it is run with no shell. Without one the router picks the cheapest model with room
// for a quick job with no tools, and a provider that fails or gives a refused answer is set aside for the next one.
// answer.json: { ok, plain, by } or { ok: false, room: false when nobody had room, why }.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadRouteConfig } from "./config.mjs";
import { familyOf, isLimit, runWithFallback } from "./job-policy.mjs";
import { acceptRewrite, rewritePrompt } from "./plain.mjs";
import { providerInvocation } from "./providers.mjs";
import { route } from "./route.mjs";

const SECONDS = 150, TRIES = 3;
const ENV_KEEP = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ComSpec", "PATHEXT"];
const bareEnv = () => Object.fromEntries(ENV_KEEP.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]]));
const outcome = (x) => {
  const said = `${x.stderr ?? ""} ${x.stdout ?? ""}`;
  if (x.error || x.status !== 0) { const error = String(x.error?.message ?? `exit ${x.status}: ${said.trim().split(/\r?\n/).at(-1) ?? ""}`).slice(0, 200); return { ok: false, error, refused: isLimit(said) || isLimit(error) }; }
  let out = x.stdout; try { const j = JSON.parse(x.stdout); if (j && typeof j === "object" && "result" in j) { if (j.is_error) return { ok: false, error: String(j.result).slice(0, 200), refused: isLimit(j.result) }; out = String(j.result ?? ""); } } catch {}
  return { ok: true, out };
};
export function runText(rcfg, plan, prompt, dir) {
  if (plan.builder === "cli") {
    const promptFile = join(dir, "prompt.md"); writeFileSync(promptFile, prompt);
    const inv = providerInvocation(rcfg, plan, { promptFile, runDir: dir, cwd: dir });
    return outcome(spawnSync(inv.file, inv.args, { cwd: dir, shell: false, windowsHide: true, encoding: "utf8", ...(inv.stdin ? { input: prompt } : {}), timeout: Math.min(SECONDS * 1000, inv.timeoutMs), maxBuffer: 8 << 20 }));
  }
  const env = bareEnv(); if (plan.configDir) env.CLAUDE_CONFIG_DIR = plan.configDir;
  if (plan.tokenEnv && process.env[plan.tokenEnv]) env.CLAUDE_CODE_OAUTH_TOKEN = process.env[plan.tokenEnv];
  return outcome(spawnSync(process.platform === "win32" ? "claude.exe" : "claude", ["-p", "--model", plan.model, "--output-format", "json", "--no-session-persistence", "--strict-mcp-config", "--tools", "", "--permission-mode", "dontAsk"], { cwd: dir, env, shell: false, input: prompt, encoding: "utf8", timeout: SECONDS * 1000, windowsHide: true, maxBuffer: 8 << 20 }));
}
// ask(prompt) -> { ok, out } | { ok: false, error, refused }. A refused answer is asked for again, twice at most, with what was wrong.
export function sayPlain(source, names, ask) {
  const prompt = rewritePrompt(source, names);
  let last = null;
  for (let i = 0; i < TRIES; i++) {
    const r = ask(last ? `${prompt}\n\nYour last answer was refused: ${last}. Fix only that and answer again with the whole JSON object.` : prompt);
    if (!r.ok) return r;
    const got = acceptRewrite(r.out, source, names);
    if (got.plain) return { ok: true, plain: got.plain };
    last = got.error;
  }
  return { ok: false, error: `the rewrite was refused: ${last}`, refused: false };
}
// Each run has its own folder, so two at once never read each other's prompt.
export function rewrite(job, opts = {}) {
  const base = join(job.dataDir, "plain-cards"); mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "run-"));
  try { return inDir(job, dir, opts); } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
}
function inDir(job, dir, { routeFn = route, run = runText, rcfg = null }) {
  if (Array.isArray(job.command) && job.command.length) {
    const [cmd, ...args] = job.command.map(String);
    const r = sayPlain(job.source, job.names, (prompt) => outcome(spawnSync(cmd, args, { cwd: dir, shell: false, windowsHide: true, encoding: "utf8", input: prompt, timeout: 2 * SECONDS * 1000, maxBuffer: 8 << 20 })));
    return r.ok ? { ok: true, plain: r.plain, by: basename(args[0] ?? cmd) } : { ok: false, room: !r.refused, why: r.error };
  }
  const rc = rcfg ?? loadRouteConfig(), f = familyOf("plain-card");
  const r = runWithFallback({ role: f.role, kind: "brief", size: "small", needs: f.needs }, { route: (j) => routeFn(j, { config: rc }), run: (plan) => sayPlain(job.source, job.names, (prompt) => run(rc, plan, prompt, dir)), maxTries: 3 });
  return r.ok ? { ok: true, plain: r.plain, by: `${r.plan.provider} ${r.plan.model ?? ""}`.trim() } : { ok: false, room: !(r.hold || r.capacity), why: String(r.tried.at(-1)?.error ?? r.why ?? "no answer").slice(0, 200) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [jobFile, outFile] = process.argv.slice(2);
  let r; try { r = rewrite(JSON.parse(readFileSync(jobFile, "utf8"))); } catch (e) { r = { ok: false, room: true, why: String(e?.message ?? e).slice(0, 200) }; }
  writeFileSync(`${outFile}.tmp`, JSON.stringify(r)); renameSync(`${outFile}.tmp`, outFile);
}
