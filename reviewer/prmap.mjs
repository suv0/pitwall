// The optional PR map: a cheap model reads the diff and writes a short orientation note (what changed, where to read
// first). It is a worker the tick starts in the background and never waits for. The reviewer reads the map only if it
// is already there when it begins, and never quotes it.
//
// Safe by construction: the worker runs in an empty folder, so it sees no checkout; its environment holds only PATH
// and the one API key; the model gets only the diff text, with no tools. Cost is read from the provider's answer and
// added up in prmap-spend.jsonl; at the weekly dollar cap no new map is made.
//
// The endpoint is any OpenAI-compatible chat completions URL (prmap.endpoint); there is no built-in provider.
//
//   node reviewer/prmap.mjs run <diffFile> <outFile> <spendFile> <model> <keyEnv> <maxChars> <endpoint>     (started by tick.mjs)
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withRules } from "../core/standing-rules.mjs";


export function spentThisWeek(spendFile, nowMs = Date.now()) {
  let total = 0;
  try {
    for (const l of readFileSync(spendFile, "utf8").split("\n")) {
      if (!l.trim()) continue;
      try { const r = JSON.parse(l); if (nowMs - Date.parse(r.at) < 7 * 864e5) total += Number(r.usd) || 0; } catch {}
    }
  } catch {}
  return total;
}

export const mapPrompt = (diff, cut) => withRules([
  "You are given a code change as a diff. Write a short map of it for a reviewer who will read it next. Use only what the diff shows.",
  "Markdown, at most 40 lines: 1) What it changes, 2 to 4 plain sentences. 2) Files, one line each: what changed, in under 15 words. 3) Read first: up to 5 files or functions where the main logic is, and why. 4) Touches: routes, database changes, settings, UI.",
  "If something is unclear, write 'unclear'. Do not give a verdict and do not list bugs.",
  cut ? "The diff was cut: say which files you could not see." : "",
  "```diff", diff, "```",
].filter(Boolean).join("\n\n"));

async function work([diffFile, outFile, spendFile, model, keyEnv, maxChars, endpoint]) {
  const key = process.env[keyEnv];
  if (!key || !/^https:\/\//.test(endpoint ?? "")) return;
  const raw = readFileSync(diffFile, "utf8");
  const max = Number(maxChars) || 60000;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: mapPrompt(raw.slice(0, max), raw.length > max) }], max_tokens: 1200, usage: { include: true } }),
    signal: AbortSignal.timeout(240_000),
  });
  if (!res.ok) throw new Error(`provider answered ${res.status}`);
  const j = await res.json();
  const text = String(j.choices?.[0]?.message?.content ?? "").trim();
  const usd = Number(j.usage?.cost) || 0;
  mkdirSync(dirname(spendFile), { recursive: true });
  appendFileSync(spendFile, `${JSON.stringify({ at: new Date().toISOString(), model, usd })}\n`);
  if (text.length > 40) { writeFileSync(`${outFile}.tmp`, `<!-- PR map by a cheap model: orientation only, check everything -->\n${text}\n`); renameSync(`${outFile}.tmp`, outFile); }
}

// Called by tick.mjs: starts the worker detached, in an empty folder, with a minimal environment. Never waits.
export function startMap({ runDir, inputDir, diffFile, spendFile, prmap }) {
  const work = join(runDir, "map-work");
  mkdirSync(work, { recursive: true });
  const env = { PATH: process.env.PATH ?? "", [prmap.keyEnv]: process.env[prmap.keyEnv] ?? "" };
  if (process.platform === "win32") env.SystemRoot = process.env.SystemRoot ?? "";
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "run", diffFile, join(inputDir, "map.md"), spendFile, prmap.model, prmap.keyEnv, String(prmap.maxDiffChars), prmap.endpoint], { cwd: work, env, detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  return child.pid;
}

if (process.argv[2] === "run" && /prmap\.mjs$/.test(process.argv[1] ?? "")) {
  try { await work(process.argv.slice(3)); } catch (e) { try { writeFileSync(join(dirname(process.argv[4]), "map-failed.txt"), String(e?.message ?? e).slice(0, 300)); } catch {} }
  process.exit(0);
}
