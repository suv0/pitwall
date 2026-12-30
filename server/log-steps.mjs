// One reader for every log window: turns any log Pitwall opens into the plain view on top of the window ("plain"),
// so a change here reaches every log button at once. Review logs and builder job logs (build, fix, merge, finish,
// repofix) are Claude stream-json and get steps; logs with no phases (builder.log, watcher.log, fix logs, hand-off
// packs, events) get a one-line summary instead. Kept apart from server.mjs (which starts a server when imported) so
// log-steps.selftest.mjs can test it.
import { reviewSteps } from "./review-steps.mjs";
import { parseBuildLine, FAILED } from "./buildlog.mjs";

export const BUILD_LABELS = {
  start: "Getting started",
  setup: "Getting the branch ready",
  issue: "Reading the issue, the PR and its comments",
  docs: "Reading the docs",
  reading: "Reading the code",
  writing: "Writing the change",
  tests: "Running tests, lint and typecheck",
  check: "Fresh check of the draft",
  app: "Starting the app and trying the change",
  screens: "Taking screenshots and comparing them with the designs",
  push: "Committing, pushing and updating the PR",
  answer: "Answering review points",
  merge: "Merging the PR",
  notes: "Writing up the result",
};

// What a job kind is called in the window title and the plain lines. The id is the run folder's name.
export const JOB_KINDS = { build: "Build", fix: "Fix", merge: "Merge", finish: "Finish", repofix: "Docs PR fix" };
export function runKind(id) { return /^(build|fix|merge|finish|repofix)-/.exec(String(id ?? ""))?.[1] ?? null; }

// A PR fix can run in a separate repository lane, outside the Builder list.
export function runIsLive(id, data, fallback=false) {
  const d=data?.builderDetail,m=data?.myPrs;
  if(!d&&!m)return fallback;
  const jobs=[...(Array.isArray(d?.jobs)?d.jobs:[]),d?.job,data?.builder?.job,...(Array.isArray(m?.jobs)?m.jobs:[])];
  return jobs.some(j=>String(j?.runDir??"").split(/[\\/]/).pop()===id);
}
const RUN_DIR = /autobuild-runs|build-runs|[\\/]runs?[\\/]/;
const DOCS = /-docs(?:-[\w.]+)?[\\/]|design\.md|[\\/]docs[\\/]|\bdocs\//;
// A command that starts real work, so a sleep or wait in the same command does not make it a wait.
const WORK = /\b(vitest|jest|tsc|eslint|prettier|pytest|playwright|stack\.mjs|shoot\.mjs|verify\.mjs|git push|gh pr (create|merge))\b/;
// Most consequential first: a command that pushes and also greps is a push.
const BASH = [
  ["merge", /\bgh pr merge\b|\bmerge-async\b/],
  ["push", /\bgit push\b|\bgh pr (create|ready|edit)\b|\bgit commit\b|\bbody[\w-]*\.md\b/],
  ["answer", /resolveReviewThread|addPullRequestReviewThreadReply|\/replies\b|\breplies[\\/]|\bgh pr (comment|review)\b|\bin_reply_to\b/],
  ["app", /stack\.mjs"? (up|release)|\bverify\.mjs\b|\bdocker (exec|logs|ps|compose)\b/],
  ["screens", /\bshoot\.mjs\b|\bcompare\.mjs\b|login-shoot\.mjs|pen-ready\.mjs/],
  ["check", /\bprecheck\.mjs\b|codex-check|other-models\/ask\.mjs|\bcodex exec\b/],
  ["tests", /\bdocs-ready\.mjs\b|\bdoccheck\b|\bvitest\b|\bjest\b|\btsc\b|typecheck|\beslint\b|\bprettier\b|\blint\b|\bpytest\b|\b(npm|pnpm|yarn) (run )?test\b|\bcargo test\b|\bgo test\b|playwright test/],
  ["setup", /\bready\.mjs\b|\bclaim\.mjs\b|\bgit (fetch|checkout|switch|worktree|reset|rebase|pull|submodule|stash)\b|\bgit merge (?!-base)|\b(pnpm|npm|yarn) (install|i)\b/],
  ["notes", /(>|\btee)\s*\S*(result\.json|decisions\.json|need\.md)\b|\blessons?[\\/]/],
  ["writing", /\bsed -i\b|\bperl -pi\b|\bgit apply\b|\bpython3? -\s*<</],
  ["issue", /\bgh (issue|pr|api|search|run)\b/],
  ["docs", /-docs(?:-[\w.]+)?[\\/]|(?:\bcd|-C)\s+\S*-docs\b|design\.md|\bgraphify\b/],
  ["reading", /\bgit (diff|show|log|status|blame|ls-files|grep)\b|(^|[;&|(]\s*|\n\s*)(grep|rg|sed -n|cat|head|tail|ls|wc|find)\b/m],
];

// Heredoc bodies hold free text (a PR body, a reply): only the line that opens one says what the command does.
export function stripHeredocs(cmd) {
  return String(cmd ?? "").replace(/(<<-?\s*['"]?(\w+)['"]?[^\n]*)\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, "$1");
}

export function builderStageOf(name, input) {
  if (name === "Agent" || name === "Task") return "check";
  if (String(name).startsWith("mcp__pencil")) return "screens";
  const path = String(input?.file_path ?? input?.path ?? input?.notebook_path ?? "");
  if (["Read", "Grep", "Glob"].includes(name)) return RUN_DIR.test(path) ? null : DOCS.test(path) ? "docs" : "reading";
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(name)) {
    if (!RUN_DIR.test(path)) return "writing";
    if (/[\\/]replies[\\/]/.test(path)) return "answer";
    if (/body[\w-]*\.md$/.test(path)) return "push";
    return /(result|decisions)\.json$|need\.md$/.test(path) ? "notes" : null;
  }
  if (name !== "Bash" && name !== "PowerShell") return null;
  const cmd = stripHeredocs(input?.command).replace(/[\w.$\/\\-]*\.log\b/g, "LOGFILE"); // a log named after a tool (eslint.log) is not that tool
  if ((/\bwait\.mjs\b|^\s*sleep\b|\bdo sleep\b|\bStart-Sleep\b/m.test(cmd)) && !WORK.test(cmd)) return "wait";
  return BASH.find(([, re]) => re.test(cmd))?.[0] ?? null;
}

const OUTCOME_WORD = { pr: "opened the PR", fixed: "pushed the fixes", merged: "merged the PR", nothing: "nothing needed doing", "nothing to do": "nothing needed doing", held: "held for a person", answered: "answered", skipped: "skipped", folded: "folded into another PR" };
const firstSentence = (s, n = 220) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); const m = /^(.{20,}?[.!?])\s/.exec(t); return (m ? m[1] : t).slice(0, n); };

// lines: a job's run.log (stream-json, with the runner's own lines). opts: now, live, result ({ outcome, note } from
// the run folder's result.json), startedAt (ms, from receipt.json, for a log read only from its tail).
// Returns the same shape as reviewSteps, or null when the log has nothing to read steps from.
// GAP joins the head and the tail of a log too big to read whole: a call opened before it whose result is not seen after
// it is closed at the last time before the gap, so it does not run on to the job's end or take the unread middle.
export const GAP = "\u0000gap";
export function builderSteps(lines, { now = Date.now(), live = false, result = null, startedAt = null, docsJob = false } = {}) {
  const keep = [];
  let exit = null, firstT = null, lastT = null, any = false, gapAt = -1;
  const open = new Set(), seen = new Set();
  for (const l of lines) {
    if (l === GAP) { gapAt = keep.length; continue; }
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (!e || typeof e !== "object") continue;
    for (const c of e.message?.content ?? []) {
      if (c?.type === "tool_use" && gapAt < 0) open.add(c.id);
      if (c?.type === "tool_result") { if (gapAt < 0) open.delete(c.tool_use_id); else seen.add(c.tool_use_id); }
    }
    if (e.type === "runner_exit") { exit = Number(e.code); continue; }
    if (e.parent_tool_use_id) continue; // a sub-agent's own lines: its Agent call is the step, its words are not "now"
    const t = Date.parse(e.timestamp ?? e.written_at ?? "");
    if (Number.isFinite(t)) { firstT ??= t; lastT = t; }
    if (e.type === "assistant" && (e.message?.content ?? []).some((c) => c.type === "tool_use" || c.type === "text")) any = true;
    keep.push(l);
  }
  if (!any) return null;
  if (gapAt >= 0) {
    const after = keep.slice(0, gapAt).map((l) => { try { return Date.parse(JSON.parse(l).timestamp ?? ""); } catch { return NaN; } }).filter(Number.isFinite).at(-1);
    const close = [...open].filter((id) => !seen.has(id));
    if (Number.isFinite(after) && close.length) keep.splice(gapAt, 0, JSON.stringify({ type: "user", timestamp: new Date(after).toISOString(), message: { content: close.map((id) => ({ type: "tool_result", tool_use_id: id, content: "" })) } }));
  }
  const going = live && exit === null;
  const r = reviewSteps(keep, { now, live: going, stageOf: (name,input)=>{const stage=builderStageOf(name,input); return docsJob&&stage==="reading"?"docs":stage}, labels: docsJob?{...BUILD_LABELS,docs:"Reading relevant documentation",tests:"Validating changed documentation",check:"Independent pre-check"}:BUILD_LABELS, noUsual: new Set(Object.keys(BUILD_LABELS)) });
  // Make the reported version collision understandable, without inventing a completed step.
  const collision=docsJob&&/\bPR\s+#?(\d+)\s+opened in the meantime and took the same numbers\b/i.exec(r.now??"");
  if(collision&&going&&!r.finished)r.now="PR #"+collision[1]+" used the same document version numbers. Choosing unused numbers, then checking them again before pushing.";
  if (gapAt >= 0) r.note = "This log is too long to read whole, so steps from its middle are left out.";
  if (Number.isFinite(startedAt) && firstT !== null && startedAt < firstT) r.elapsedSec = Math.round((((r.finished || !going) ? lastT : now) - startedAt) / 1000);
  const outcome = result?.outcome ? String(result.outcome) : null;
  if (outcome && !going) {
    r.finished = true;
    if (FAILED.has(outcome)) {
      r.failed = true;
      const retry = result.retry ? String(result.retry).replace(/\s+/g, " ").trim() : "";
      r.now = retry ? retry.split(/[:;]/)[0].replace(/^./, (c) => c.toUpperCase()) + "." : `Ended as ${outcome}: ${firstSentence(result.note, 400) || "no reason given."}`;
      if (retry) r.why = retry.slice(0, 400);
      r.next = result.alert ? "It waits for you: " + firstSentence(result.alert, 300) : retry ? "Nothing for you. Pitwall tries again by itself" + (/no try used/i.test(retry) ? " (this did not use up a try)." : ".") : null;
    }
    else { r.failed = false; for (const s of r.steps) if (s.state === "failed" || s.state === "stopped") s.state = "done"; r.now = `Finished: ${OUTCOME_WORD[outcome] ?? outcome}.${result.note ? " " + firstSentence(result.note) : ""}`; }
  }
  if (outcome && !going && !FAILED.has(outcome) && result.alert) r.next = "It waits for you: " + firstSentence(result.alert, 300);
  if (Array.isArray(result?.lessons) && result.lessons.length) r.lessons = result.lessons.map((l) => String(l?.title ?? l?.slug ?? l).slice(0, 160)).slice(0, 5);
  if (!outcome && !going && exit !== null && exit !== 0 && !r.failed) { r.failed = true; r.now = `The job's program ended with code ${exit} before it finished.`; }
  return r;
}

// Logs with no phases: one plain line on top. lines are the raw lines; kind names the log.
const ISO = /^(\d{4}-\d\d-\d\dT\S+Z) (.*)$/;
export function textSummary(kind, lines, { now = Date.now() } = {}) {
  const rows = lines.map((l) => String(l ?? "")).filter((l) => l.trim());
  if (!rows.length) return { summaryOnly: true, steps: [], now: "Nothing in this log yet.", finished: false, failed: false, elapsedSec: 0 };
  const stamped = rows.map((l) => ISO.exec(l)).filter(Boolean).map((m) => ({ t: Date.parse(m[1]), at: m[1], text: m[2] }));
  const day = stamped.filter((r) => now - r.t <= 864e5);
  const last = stamped.at(-1);
  const out = (now, extra = {}) => ({ summaryOnly: true, steps: [], now, finished: false, failed: false, elapsedSec: 0, ...(last ? { at: last.at } : {}), ...extra });
  const cut = (s, n = 240) => (s.length > n ? s.slice(0, n) + " ..." : s);
  if (kind === "builder") {
    const ends = day.map((r) => parseBuildLine(`${r.at} ${r.text}`)).filter(Boolean);
    const retry = ends.filter((e) => FAILED.has(e.outcome) && /\[retryable[:\]]/.test(e.note)).length, bad = ends.filter((e) => FAILED.has(e.outcome)).length - retry;
    return out(`Last 24 hours: ${ends.length} job${ends.length === 1 ? "" : "s"} ended${bad ? `, ${bad} failed` : ""}${retry ? `, ${retry} will retry by itself` : ""}.${last ? ` Latest: ${cut(last.text)}` : ""}`, { failed: false });
  }
  if (kind === "watcher") {
    const fin = day.map((r) => /^review finished for .+? with code (\d+)/.exec(r.text)).filter(Boolean);
    const bad = fin.filter((m) => m[1] !== "0").length;
    return out(`Last 24 hours: ${fin.length} review${fin.length === 1 ? "" : "s"} finished${bad ? `, ${bad} with an error` : ""}.${last ? ` Latest: ${cut(last.text)}` : ""}`);
  }
  if (kind === "handoff") {
    const h = rows.find((l) => /^#{1,3} /.test(l));
    return out(`A hand-off pack${h ? `: ${cut(h.replace(/^#+\s*/, ""), 160)}` : ""} (${rows.length} lines). It is what the agent was given to start from.`);
  }
  if (kind === "events") {
    let e = null; for (const l of rows.slice().reverse()) { try { e = JSON.parse(l); break; } catch {} }
    return e ? out(`Latest event: ${cut(`${e.part ?? ""}${e.part ? ": " : ""}${e.msg ?? e.kind ?? ""}`)}`, { at: e.t ?? undefined }) : out(`Latest line: ${cut(rows.at(-1))}`);
  }
  const lastLine = last ? last.text : rows.at(-1).replace(/^\d\d:\d\d\s+/, "");
  return out(`${rows.length} line${rows.length === 1 ? "" : "s"}. Latest: ${cut(lastLine)}`);
}

// A builder job's window from what its run folder holds: run.log lines, result.json, receipt.json, plus the build
// queue (state buildQueue) for where a failed job stands now. The server only reads the files.
export function runPlain(id, { lines, result = null, receipt = null, live = false, queue = [], now = Date.now() } = {}) {
  const r = builderSteps(lines, { live, result, startedAt: Date.parse(receipt?.at ?? ""), docsJob: runKind(id)==="repofix" && /(?:-docs-|\/docs$|[-/]docs$)/i.test(id+" "+(receipt?.repo??"")), now });
  if (!r) return null;
  const target = Number(receipt?.target ?? /^[a-z]+-(?:[\w.-]+?-)?(\d{1,6})-/.exec(id)?.[1]);
  const nums = [target, Number(result?.pr)].filter((n) => Number.isFinite(n) && n > 0);
  const q = (Array.isArray(queue) ? queue : []).find((x) => x && nums.some((n) => Number(x.n) === n || Number(x.pr) === n));
  if (q && r.failed && !live) r.next = `${r.next ? r.next + " " : ""}It is number ${q.pos ?? "?"} in the build queue as a ${q.kind ?? "build"} job.`;
  return { ...r, kind: runKind(id) };
}
