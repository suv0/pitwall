// Project board sync for the starter builder: keeps your rows on a GitHub Projects board current from what this
// builder knows (core/project-board.mjs has the rules). Switched on, and the board named, in the builder config file
// ("board"); the panel can pause it and turn the dry run on and off. Each write is a line in builder.log, so Activity
// shows it.
//
//   node builder/board.mjs [--config <file>]              one pass (the tick starts it every board.everyMin minutes)
//   node builder/board.mjs --dry-run [--config <file>]    print every change it would make now, write nothing
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appendLog, loadConfig, loadState, now, pidUp, readJson, writeJsonAtomic } from "./common.mjs";
import { boardSettings, boardValues, changeLine, configured, planBoard, prStates, readBoard, remember, usableChanges, writeChanges } from "../core/project-board.mjs";
import { activeLimit, clearLimit, isLimitError, noteLimit } from "../core/ghlimit.mjs";

export const boardPaths = (cfg) => ({ state: join(cfg.dataDir, "board-state.json"), cache: join(cfg.dataDir, "board-cache.json"), plan: join(cfg.dataDir, "board-plan.json"), lock: join(cfg.dataDir, "board.lock") });
// The board's values for the build order: only while the sync is on and the copy is less than a day old.
export function boardCache(cfg) {
  if (!cfg.board?.on || !configured(boardSettings(cfg.board))) return {};
  const c = readJson(boardPaths(cfg).cache, null);
  return c && Date.now() - c.at < 864e5 ? c.items ?? {} : {};
}
// Due for a pass: on, configured, and board.everyMin minutes since the last start.
export const boardDue = (cfg, state, nowMs = Date.now()) => { const s = boardSettings(cfg.board); return s.on && configured(s) && nowMs - (Date.parse(state.boardAt ?? "") || 0) >= s.everyMin * 60_000; };

// What this builder knows about a row, as core/project-board.mjs facts. info: { [pr]: { open, draft } } for PRs the
// builder tracks that the row does not list (null: not looked up yet, such PRs count with draft unknown).
export function factsFrom(state, cfg, info = null) {
  const jobs = [state.job, ...(state.more ?? [])].filter((j) => j?.pid && pidUp(j.pid));
  const report = state.lastReport ?? [], byIssue = new Map(report.filter((r) => r.issue).map((r) => [Number(r.issue), r])), byPr = new Map(report.filter((r) => r.pr && !r.issue).map((r) => [Number(r.pr), r]));
  const extra = (n) => (info ? (info[n]?.open ? { n, draft: info[n].draft } : null) : { n, draft: null });
  const prWait = (n, draft) => /^(merge|fold):/.test(String(byPr.get(n)?.need ?? "")) ? { wait: { kind: "merging", pr: n } } : draft ? { wait: { kind: "draft", pr: n } } : {};
  return (row) => {
    if (row.repo !== cfg.repo) return {};
    if (row.type === "pr") return row.state === "open" ? prWait(row.n, row.draft) : {};
    const prs = [...(row.prs ?? [])];
    for (const [k, p] of Object.entries(state.prs ?? {})) {
      if (Number(p.issue) !== row.n || p.mergedAt || p.closedAt || prs.some((q) => q.n === Number(k))) continue;
      const e = extra(Number(k)); if (e) prs.push(e);
    }
    if (jobs.some((j) => j.kind === "build" && Number(j.target) === row.n)) return { prs, working: true, wait: { kind: "building" } };
    const open = prs.find((p) => !p.draft) ?? prs[0];
    if (open) return { prs, ...prWait(open.n, open.draft) };
    // Its PR merged but the issue is still open (merged into another branch, or not linked to close it): closing is a person's call.
    const merged = Object.entries(state.prs ?? {}).find(([, p]) => Number(p.issue) === row.n && p.mergedAt);
    if (merged) return { prs, wait: { kind: "mergedOpen", pr: Number(merged[0]) } };
    return byIssue.get(row.n)?.pick ? { prs, wait: { kind: "queued" } } : { prs };
  };
}

const ghIn = (args, input) => execFileSync("gh", args, { encoding: "utf8", input, timeout: 90_000, maxBuffer: 64 << 20, windowsHide: true });

// One pass. dry: plan and print, write nothing.
export function pass(cfg, { dry = false, print = false, gh = ghIn } = {}) {
  const s = boardSettings(cfg.board), P = boardPaths(cfg);
  if (!configured(s)) return "board: name the project in the config file (board.owner, board.number)";
  const lim = activeLimit();
  if (lim) return `board: GitHub limit pause until ${lim.until}`;
  mkdirSync(cfg.dataDir, { recursive: true });
  const keep = readJson(P.state, { ledger: {} });
  let board, info;
  const state = loadState(cfg), first = factsFrom(state, cfg), unknown = new Set();
  try {
    board = readBoard(gh, s);
    writeJsonAtomic(P.cache, { at: Date.now(), items: boardValues(board.rows) });
    for (const r of board.rows) for (const p of first(r).prs ?? []) if (p.draft === null) unknown.add(p.n);
    info = prStates(gh, cfg.repo, [...unknown]);
    clearLimit();
  } catch (e) { if (isLimitError(e)) noteLimit(e, "board"); writeJsonAtomic(P.state, { ...keep, error: String(e.message).split("\n")[0].slice(0, 200), errorAt: now() }); throw e; }
  const planned = planBoard(board.rows, factsFrom(state, cfg, info), keep.ledger ?? {}, s), use = usableChanges(board.project, planned.changes), plan = { ...planned, changes: use.ok };
  if (!dry && use.dropped.length && keep.dropped !== use.dropped.join("; ")) appendLog(cfg, `Board: left out what the project can't take (${use.dropped.join("; ")})`);
  keep.dropped = use.dropped.join("; ");
  const name = (c) => `${c.type === "pr" ? "PR" : "issue"} ${c.repo === cfg.repo ? "" : `${c.repo}#`}${c.n}`;
  const willWrite = !dry && !s.dryRun;
  writeJsonAtomic(P.plan, { at: now(), dryRun: !willWrite, rows: board.rows.length, changes: plan.changes.map((c) => ({ ...c, line: changeLine(c, name) })) });
  if (print) { for (const c of plan.changes) console.log(changeLine(c, name)); console.log(`${plan.changes.length} change(s) on ${board.rows.length} row(s).`); }
  if (!willWrite) {
    if (!dry && keep.lastDryCount !== plan.changes.length) appendLog(cfg, `Board dry run: ${plan.changes.length} change(s) would be written on ${board.rows.length} of your rows`);
    if (!dry) writeJsonAtomic(P.state, { ...keep, ledger: plan.ledger, lastDryCount: plan.changes.length, lastRun: now(), error: null });
    return `board: ${plan.changes.length} change(s) planned, none written (dry run)`;
  }
  let ledger = plan.ledger, written = [], error = null;
  try { written = writeChanges(gh, board.project, plan.changes.slice(0, s.maxWrites), { batch: 10, pause: () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500) }); }
  catch (e) { written = e.written ?? []; if (isLimitError(e)) noteLimit(e, "board"); error = String(e.message).split("\n")[0].slice(0, 200); }
  for (const c of written) { ledger = remember(ledger, c); appendLog(cfg, changeLine(c, name)); }
  writeJsonAtomic(P.state, { ledger, lastRun: now(), lastWrites: written.length, left: plan.changes.length - written.length, error, lastDryCount: null, dropped: keep.dropped });
  return `board: ${written.length} write(s), ${plan.changes.length - written.length} left for the next pass${error ? ` (stopped: ${error})` : ""}`;
}

const norm = (p) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
if (process.argv[1] && norm(process.argv[1]) === norm(fileURLToPath(import.meta.url))) {
  const cfg = loadConfig(), dry = process.argv.includes("--dry-run"), P = boardPaths(cfg);
  if (!dry && !cfg.board?.on) { console.log("board: off (board.on in the builder config file)"); process.exit(0); }
  mkdirSync(cfg.dataDir, { recursive: true });
  let fd;
  try { if (Date.now() - statSync(P.lock).mtimeMs > 15 * 60_000) rmSync(P.lock, { force: true }); } catch {}
  try { fd = openSync(P.lock, "wx"); } catch { console.log("board: another pass is running"); process.exit(0); }
  try { console.log(pass(cfg, { dry, print: dry })); }
  catch (e) { console.error(`board: ${String(e.message).split("\n")[0]}`); process.exitCode = 1; }
  finally { closeSync(fd); rmSync(P.lock, { force: true }); }
}
