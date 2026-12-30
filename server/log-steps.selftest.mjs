// node server/log-steps.selftest.mjs: checks the plain view every log window shows, on trimmed lines shaped like real
// builder job logs (build, fix, merge, finish) and the text logs. No files, no network.
import { builderSteps, builderStageOf, stripHeredocs, textSummary, runKind, runPlain, runIsLive, GAP } from "./log-steps.mjs";
import { cutLine } from "../core/activity-line.mjs";

let bad = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) { bad++; console.error(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); } };
const T = (min) => new Date(Date.UTC(2026, 11, 22, 12, 0) + min * 60_000).toISOString();
const use = (min, id, name, input, extra = {}) => JSON.stringify({ type: "assistant", timestamp: T(min), ...extra, message: { content: [{ type: "tool_use", id, name, input }] } });
const sh = (min, id, command) => use(min, id, "Bash", { command });
const res = (min, id, error = false, extra = {}) => JSON.stringify({ type: "user", timestamp: T(min), ...extra, message: { content: [{ type: "tool_result", tool_use_id: id, is_error: error, content: "ok" }] } });
const note = (min, text, extra = {}) => JSON.stringify({ type: "assistant", timestamp: T(min), ...extra, message: { content: [{ type: "text", text }] } });
const result = (min, text = "done") => JSON.stringify({ type: "result", subtype: "success", is_error: false, timestamp: T(min), result: text });
const labels = (r) => r.steps.map((s) => [s.label, s.state, s.sec]);
const R = "C:/Users/me/work/autobuild-runs/build-3373-2026-12-22T12-23-50-546Z";

// What each real command shape counts as.
eq("stages", [
  builderStageOf("Bash", { command: `cd ${R} && ls; cat steer.md 2>/dev/null; gh issue view 3373 -R o/r --json title,body` }),
  builderStageOf("Bash", { command: "cd C:/w; node ~/.claude/bin/ready.mjs autobuild 3352 --force --no-stack > ready.log" }),
  builderStageOf("Bash", { command: "cd apps/marketplace; npx vitest run src/a.spec.ts > $R/spec.log 2>&1; tail -5 $R/spec.log" }),
  builderStageOf("Bash", { command: "cd C:/w/slot; git add a.tsx && git commit -qm 'Fix' && git push -q -u origin fix/3373" }),
  builderStageOf("Bash", { command: `R=${R}; cat > $R/body.md <<'EOF'\n## Summary\nThe tests fail without the fix; gh pr merge is not run here.\nEOF` }),
  builderStageOf("Bash", { command: `cd ${R} && cat > decisions.json <<'EOF'\n[{"kind":"technical"}]\nEOF` }),
  builderStageOf("Bash", { command: "cd replies && for f in *.md; do gh api graphql -f query='mutation{resolveReviewThread(input:{threadId:\"x\"}){thread{id}}}'; done" }),
  builderStageOf("Bash", { command: "cd slot; gh pr merge 3352 --squash --match-head-commit abc" }),
  builderStageOf("Bash", { command: "node ~/.claude/review-stack/stack.mjs up auto4 C:/w/slot > $R/stack.log 2>&1" }),
  builderStageOf("Bash", { command: "for i in $(seq 1 20); do sleep 20; grep -q done $R/eslint.log && break; done" }),
  builderStageOf("Bash", { command: "cat ../autobuild-runs/fix-3306-old/result.json | head" }),
  builderStageOf("Agent", { description: "Draft check PR 3379" }),
  builderStageOf("Read", { file_path: "C:/w/acme-docs-latest/design/design.md" }),
  builderStageOf("Read", { file_path: `${R}/shots/saved-1440.png` }),
  builderStageOf("Edit", { file_path: "C:/w/slot/apps/a.tsx" }),
  builderStageOf("Write", { file_path: `${R}/result.json` }),
  builderStageOf("mcp__pencil__execute", {}),
], ["issue", "setup", "tests", "push", "push", "notes", "answer", "merge", "app", "wait", "reading", "check", "docs", null, "writing", "notes", "screens"]);
eq("heredoc bodies are not read", stripHeredocs("cat > b.md <<'EOF'\ngit push here\nEOF\necho ok"), "cat > b.md <<'EOF'\necho ok");
eq("run kinds", ["build-3373-2026-12-22T12-23-50-546Z", "fix-3357-x", "merge-3352-x", "finish-3243-x", "repofix-acme-docs-1443-x", "pr-followup-3359-abc", "run-418"].map(runKind), ["build", "fix", "merge", "finish", "repofix", null, null]);

// A build: the draft check's own lines (parent_tool_use_id) count towards its Agent call, never as steps or "now".
const child = { parent_tool_use_id: "ag" };
const build = [
  JSON.stringify({ type: "docs_preflight", exit: 0, out: "docs 144df38" }),
  sh(0, "a", `cd ${R} && ls; gh issue view 3373 --json title,body`), res(1, "a"),
  use(1, "b", "Read", { file_path: "C:/w/slot/apps/account-pages.tsx" }), res(3, "b"),
  use(3, "c", "Edit", { file_path: "C:/w/slot/apps/account-pages.tsx" }), res(5, "c"),
  sh(5, "d", "cd apps/marketplace; npx vitest run account-pages.spec.ts"), res(9, "d"),
  sh(9, "e", "git add a && git commit -qm x && git push -q -u origin fix/3373; gh pr create --draft --body-file body.md"), res(10, "e"),
  use(10, "ag", "Agent", { description: "Draft check PR 3379", prompt: "check" }),
  use(11, "x", "Bash", { command: "gh pr view 3379 --json body" }, child), res(11, "x", false, child),
  note(12, "Draft check: no must-fix findings.", child),
  res(20, "ag"),
];
const live = builderSteps(build.slice(0, -1), { live: true, now: Date.parse(T(15)) });
eq("live build: the Agent call is one running step", labels(live), [["Reading the issue, the PR and its comments", "done", 60], ["Reading the code", "done", 120], ["Writing the change", "done", 120], ["Running tests, lint and typecheck", "done", 240], ["Committing, pushing and updating the PR", "done", 60], ["Fresh check of the draft", "running", 300]]);
eq("a sub-agent's words are not now", live.now, "Fresh check of the draft.");

// The stream says success while result.json says failed (build 3373): the window says failed, why, and what next.
const failed = builderSteps([...build, note(21, "Lane released."), use(21, "w", "Write", { file_path: `${R}/result.json` }), res(21, "w"), result(22, "**The fix is built** but the PR is still a draft."), JSON.stringify({ type: "runner_exit", code: 0 })],
  { result: { outcome: "failed", note: "Decisions: 1 from the docs. Draft PR 3379 is built.", retry: "design tool not reachable: every pencil execute call times out after 60s, no try used, retry in 15 min", lessons: [{ slug: "missed-x", title: "Fixture rows need their status fields" }] } });
eq("failed outcome", [failed.finished, failed.failed, failed.now, failed.next, failed.lessons], [true, true, "Design tool not reachable.", "Nothing for you. Pitwall tries again by itself (this did not use up a try).", ["Fixture rows need their status fields"]]);
eq("the result write is its own last step", failed.steps.at(-1).label, "Writing up the result");

// A fix that answered review threads and pushed.
const fix = builderSteps([
  sh(0, "a", "node ~/.claude/bin/ready.mjs autobuild fix/3274 --force --no-stack"), res(1, "a"),
  sh(1, "b", "gh pr view 3306 --json reviews,comments"), res(2, "b"),
  sh(2, "c", "npx vitest run src/team-pages.spec.tsx"), res(4, "c"),
  sh(4, "d", "echo CLAIM_WHO=$CLAIM_WHO; git push origin fix/3274"), res(5, "d"),
  sh(5, "e", "cd $R/replies && for f in *.md; do gh api graphql -f query='mutation{addPullRequestReviewThreadReply(input:{body:\"x\"}){comment{id}}}'; done"), res(7, "e"),
  result(8), JSON.stringify({ type: "runner_exit", code: 0 }),
], { result: { outcome: "fixed", note: "PR 3306 can merge again. I merged development into it." } });
eq("fix steps", labels(fix).map((s) => s[0]), ["Getting the branch ready", "Reading the issue, the PR and its comments", "Running tests, lint and typecheck", "Committing, pushing and updating the PR", "Answering review points"]);
eq("fix outcome", [fix.failed, fix.now], [false, "Finished: pushed the fixes. PR 3306 can merge again."]);

// Nothing to do.
const nothing = builderSteps([sh(0, "a", "gh pr view 3357 --json reviews"), res(1, "a"), result(1)], { result: { outcome: "nothing to do", note: "The new comment is an approval." } });
eq("nothing to do", [nothing.failed, nothing.now], [false, "Finished: nothing needed doing. The new comment is an approval."]);

// Killed mid-test: no result, the program ended with a code, the running step is the one that failed.
const killed = builderSteps([sh(0, "a", "gh issue view 9"), res(1, "a"), sh(1, "b", "pnpm vitest run"), JSON.stringify({ type: "runner_exit", code: 1 })], { live: true, now: Date.parse(T(30)) });
eq("killed mid-test", [killed.failed, killed.steps.at(-1).label, killed.steps.at(-1).state, killed.now], [true, "Running tests, lint and typecheck", "failed", 'Stopped before it finished during "Running tests, lint and typecheck".']);
eq("start time from the receipt when the head was not read", builderSteps([sh(10, "a", "gh issue view 9"), res(11, "a"), result(12)], { startedAt: Date.parse(T(0)) }).elapsedSec, 720);
// A log read as head, gap, tail: a call opened before the gap and never seen to end closes at the last time before it.
const gapped = builderSteps([sh(0, "a", "gh issue view 9"), res(1, "a"), use(1, "b", "Read", { file_path: "src/a.ts" }), note(2, "reading"), GAP, sh(50, "c", "git push origin x"), res(51, "c"), result(52)], { result: { outcome: "pr" } });
eq("gap closes open calls", [labels(gapped), Boolean(gapped.note)], [[["Reading the issue, the PR and its comments", "done", 60], ["Reading the code", "done", 60], ["Committing, pushing and updating the PR", "done", 60]], true]);
eq("no stream lines: no steps", builderSteps(["plain text", JSON.stringify({ type: "docs_preflight" }), ""]), null);

// runPlain adds where a failed job stands in the build queue.
const rp = runPlain("build-3373-2026-12-22T12-23-50-546Z", { lines: [sh(0, "a", "gh issue view 3373"), res(1, "a"), result(2)], result: { outcome: "failed", pr: 3379, retry: "design tool not reachable, no try used" }, receipt: { target: "3373" }, queue: [{ n: 3373, pr: 3379, kind: "finish", pos: 11 }] });
eq("queue place", [rp.kind, rp.next], ["build", "Nothing for you. Pitwall tries again by itself (this did not use up a try). It is number 11 in the build queue as a finish job."]);

// Text logs get one line.
const now = Date.parse(T(60));
eq("builder.log summary", textSummary("builder", [`${T(0)} fix 3356 ended: failed (PR 3356): y [retryable: Docker not reachable, no try used, retry in 15 min]`, `${T(1)} build 3373 ended: failed (PR 3379): x after 63 min`, `${T(2)} fix 3357 ended: nothing to do (PR 3357): ok`, `${T(3)} parallel: fix 3356 starts`], { now }).now,
  "Last 24 hours: 3 jobs ended, 1 failed, 1 will retry by itself. Latest: parallel: fix 3356 starts");
eq("watcher.log summary", textSummary("watcher", [`${T(1)} review finished for PR 7 with code 0`, `${T(2)} review finished for docs 9 with code 1, crashed`], { now }).now, "Last 24 hours: 2 reviews finished, 1 with an error. Latest: review finished for docs 9 with code 1, crashed");
eq("hand-off pack", textSummary("handoff", ["# Pitwall hand-off", "", "text"]).now, "A hand-off pack: Pitwall hand-off (2 lines). It is what the agent was given to start from.");
eq("other text", textSummary("fix", ["10:01 clone 10%", "10:03 clone 64%"]).now, "2 lines. Latest: clone 64%");
eq("empty", textSummary("fix", []).now, "Nothing in this log yet.");

// Activity lines keep their retry marker when cut, so the page can tell a retry from a failure.
const long = "build 3373 ended: failed (PR 3379): " + "word ".repeat(80) + "[retryable: design tool not reachable: reading the frames, no try used, retry in 15 min] after 63 min";
const cut = cutLine(long);
eq("cut keeps the marker", [cut.length <= 260, /\[retryable: design tool not reachable: reading the frames, no try used, retry in 15 min\]$/.test(cut)], [true, true]);
eq("short lines are kept", cutLine("fix 1 ended: fixed"), "fix 1 ended: fixed");

eq("repo PR job is live even without builder activity", runIsLive("repofix-docs-12", {builderDetail:{jobs:[]},myPrs:{jobs:[{runDir:"C:/runs/repofix-docs-12"}]}}, false), true);
eq("different id not live", runIsLive("repofix-docs-1", {myPrs:{jobs:[{runDir:"C:/runs/repofix-docs-12"}]}}, true), false);
eq("no snapshot fallback",runIsLive("a",{},true),true);
eq("docs readiness", builderStageOf("Bash",{command:"node docs-ready.mjs --pr 12"}),"tests");
eq("docs precheck", builderStageOf("Bash",{command:"node precheck.mjs --pr 12"}),"check");
const collision=builderSteps([note(0,"PR 1660 opened in the meantime and took the same numbers. I'll move to the next free pair, repeat the pre-push checks, and look at the held numbers again right before pushing.")],{live:true,now:Date.parse(T(1)),docsJob:true});
eq("plain version collision",collision.now,"PR #1660 used the same document version numbers. Choosing unused numbers, then checking them again before pushing.");
if (bad) { console.error(`log-steps selftest: ${bad} failed`); process.exit(1); }
console.log("log-steps selftest: all passed");
