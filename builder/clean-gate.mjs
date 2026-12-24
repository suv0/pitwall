// The hard clean check behind "Build all". A brief's "sure: high" is a model's word plus one quote; Build all also needs
// checks that do not trust the model:
//   GitHub (read by the worker, cached): the issue is open, has no Blocked label, no open PR already names it, and no
//                                        linked issue or PR in decisions.docsRepo is still open.
//   Files:                               the doc line that says what to build stands in the first read folder; a named
//                                        backend file exists in the code folder; a named frame id is in decisions.designFile.
//   The brief's own checks:              no other owner's part, backend not missing, drawing not missing.
// Anything failing or unknown keeps the issue out of Build all. Its own row can still be built: that is the owner's call.
// Config (all optional): decisions.me (default: config.assignee), decisions.docsRepo, decisions.designFile, decisions.codeDir.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson } from "./common.mjs";

const SELF = fileURLToPath(import.meta.url), FRESH = 30 * 60_000;
const squash = (s) => String(s ?? "").replace(/[`*_>|]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const inside = (root, p) => { if (!root) return null; const r = resolve(root), f = resolve(r, String(p ?? "").replace(/:\d+.*$/, "").trim()); return f.startsWith(r + sep) ? f : null; };
// Each file is squashed once, not once per quote: the status call runs often, and re-squashing a large doc for every
// brief cost several CPU seconds a call. A changed file (time or size) is read again.
const squashed = new Map();
const textOf = (f) => { const st = statSync(f), at = `${st.mtimeMs}:${st.size}`; let c = squashed.get(f); if (c?.at !== at) squashed.set(f, c = { at, text: squash(readFileSync(f, "utf8")) }); return c.text; };
const standsIn = (root, q) => { const s = squash(q?.quote); if (s.length < 12) return false; const f = inside(root, q?.file); try { return !!f && textOf(f).includes(s); } catch { return false; } };
const gateDir = (cfg) => join(cfg.dataDir, "decisions", "gate");
export const meOf = (cfg) => cfg.decisions?.me ?? cfg.assignee ?? "";
export const rootsOf = (cfg) => { const r = (cfg.decisions?.readDirs?.length ? cfg.decisions.readDirs : [cfg.checkout]).filter(Boolean).map((d) => resolve(d));
  return { docs: r[0], code: cfg.decisions?.codeDir ? resolve(cfg.decisions.codeDir) : r[1] ?? r[0], design: cfg.decisions?.designFile ? resolve(cfg.decisions.designFile) : null }; };

// A PR names the issue when its title or body says #N or a link ending in N (a search hit alone is not enough).
export const names = (n, p) => new RegExp(`(?<![\\d.])#?${n}(?![\\d])`).test(`${p.title}\n${p.body}`);
export function linkedRefs(text, docsRepo) {
  if (!docsRepo) return [];
  const name = docsRepo.split("/").pop().replace(/[^\w-]/g, "");
  return [...new Set([...String(text).matchAll(new RegExp(`(?:${name}(?:#|\\/(?:issues|pull)\\/)|\\bDocs (?:PR |issue )?#?)(\\d{1,6})\\b`, "gi"))].map((m) => m[1]))];
}
export function githubPoints(n, iss, prs, linked) {
  const miss = [];
  if (iss.state !== "OPEN") miss.push("the issue is closed");
  if ((iss.labels ?? []).some((l) => /^blocked$/i.test(l.name))) miss.push("labelled Blocked");
  const naming = prs.filter((p) => names(n, p));
  if (naming.length) miss.push(`open PR ${naming.map((p) => p.number).join(", ")} already covers it`);
  const open = Object.entries(linked).filter(([, s]) => s !== "closed").map(([d]) => d);
  if (open.length) miss.push(`waits on ${open.map((d) => `docs ${d}`).join(", ")} (still open)`);
  return miss;
}
export function briefPoints(cfg, b, roots = rootsOf(cfg)) {
  const miss = [], c = b?.checks;
  if (!c) return ["not checked yet (a new brief is on its way)"];
  if (!c.docLine || !standsIn(roots.docs, c.docLine)) miss.push("no doc line that says what to build");
  if (c.owner && c.owner.toLowerCase() !== String(meOf(cfg)).toLowerCase()) miss.push(`part of it is ${c.owner}'s`);
  if (c.backend === "missing") miss.push("a backend route it needs is missing");
  else if (c.backend === "exists" && !(c.backendFile && existsSync(inside(roots.code, c.backendFile) ?? ""))) miss.push("the backend file it names is not there");
  else if (!["exists", "none"].includes(c.backend)) miss.push("backend not checked");
  if (c.frame === "missing") miss.push("the screen is not drawn");
  else if (c.frame === "drawn") { if (!roots.design) miss.push("no design file set (decisions.designFile), so the drawing can't be checked"); else { let ok = false; try { ok = !!c.frameId && readFileSync(roots.design, "utf8").includes(c.frameId); } catch {} if (!ok) miss.push("the drawn frame it names is not in the design file"); } }
  else if (c.frame !== "none") miss.push("drawing not checked");
  return miss;
}
export function gateFor(cfg, n, updatedAt, brief) {
  const g = readJson(join(gateDir(cfg), `${n}.json`), null);
  if (!g || g.updatedAt !== updatedAt || !(Date.now() - Date.parse(g.at) <= 2 * FRESH)) return null; // a reading over an hour old proves nothing
  const missing = [...g.github, ...briefPoints(cfg, brief)];
  return { clean: missing.length === 0, missing, at: g.at };
}
const ghJson = (a) => JSON.parse(execFileSync("gh", a, { encoding: "utf8", windowsHide: true, timeout: 90_000, maxBuffer: 32 << 20 }));
export function checkOne(cfg, n, read = ghJson) {
  const iss = read(["issue", "view", String(n), "-R", cfg.repo, "--json", "state,labels,body,comments,updatedAt"]);
  const prs = read(["pr", "list", "-R", cfg.repo, "--state", "open", "--search", String(n), "--limit", "30", "--json", "number,title,body"]);
  const docsRepo = cfg.decisions?.docsRepo;
  const text = [iss.body, ...(iss.comments ?? []).map((c) => c.body), ...prs.filter((p) => names(n, p)).map((p) => `${p.title}\n${p.body}`)].join("\n");
  const linked = {};
  for (const d of linkedRefs(text, docsRepo).slice(0, 15)) { try { linked[d] = read(["api", `repos/${docsRepo}/issues/${d}`]).state; } catch { linked[d] = "unknown"; } }
  const github = githubPoints(n, iss, prs, linked);
  mkdirSync(gateDir(cfg), { recursive: true });
  const f = join(gateDir(cfg), `${n}.json`); writeFileSync(f + ".tmp", JSON.stringify({ n, updatedAt: iss.updatedAt, at: new Date().toISOString(), github })); renameSync(f + ".tmp", f);
  return github;
}
export function kickGates(cfg, rows, { start = true } = {}) {
  const dir = gateDir(cfg), lock = join(dir, ".running");
  const todo = rows.filter((x) => { const g = readJson(join(dir, `${x.issue}.json`), null); return !g || g.updatedAt !== x.updatedAt || Date.now() - Date.parse(g.at) > FRESH; }).map((x) => Number(x.issue));
  if (!todo.length || !start) return todo;
  if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs < 10 * 60_000) return [];
  mkdirSync(dir, { recursive: true }); writeFileSync(lock, new Date().toISOString());
  try { spawn(process.execPath, [SELF, "run", "--config", cfg.configFile, todo.join(",")], { detached: true, stdio: "ignore", windowsHide: true }).unref(); } catch { rmSync(lock, { force: true }); }
  return todo;
}
if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === SELF.toLowerCase() && process.argv[2] === "run") {
  const { loadConfig } = await import("./common.mjs");
  let cfg; try { cfg = loadConfig(); } catch { process.exit(1); }
  const lock = join(gateDir(cfg), ".running");
  try { for (const n of String(process.argv.at(-1)).split(",").map(Number).filter(Boolean)) { writeFileSync(lock, new Date().toISOString()); try { checkOne(cfg, n); } catch {} } }
  finally { rmSync(lock, { force: true }); }
}
