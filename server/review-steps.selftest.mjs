// node server/review-steps.selftest.mjs: checks the Review log window's plain steps on made-up log lines. No files, no network.
import { reviewSteps, usualMinutes, stageOf, stepLimitSec, watchdogAction } from "./review-steps.mjs";

let bad = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) { bad++; console.error(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); } };
const T = (min) => new Date(Date.UTC(2026, 0, 1, 10, 0) + min * 60_000).toISOString();
const tool = (min, id, command, extra = {}) => JSON.stringify({ type: "assistant", timestamp: T(min), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command, ...extra } }] } });
const use = (min, id, name, input) => JSON.stringify({ type: "assistant", timestamp: T(min), message: { content: [{ type: "tool_use", id, name, input }] } });
const res = (min, id, error = false) => JSON.stringify({ type: "user", timestamp: T(min), message: { content: [{ type: "tool_result", tool_use_id: id, is_error: error, content: "ok" }] } });
const note = (min, text) => JSON.stringify({ type: "assistant", timestamp: T(min), message: { content: [{ type: "text", text }] } });
const done = (min, id, status = "completed") => JSON.stringify({ type: "system", subtype: "task_notification", tool_use_id: id, status, written_at: T(min) });
const result = (min, ok = true) => JSON.stringify({ type: "result", subtype: ok ? "success" : "error_max_turns", is_error: !ok, timestamp: T(min), result: ok ? "posted" : "ran out of turns" });
const view = (r) => r.steps.map((s) => [s.label, s.state, s.sec]);

eq("stage of", [stageOf("Bash", { command: "node ~/x/ready.mjs auto1 7" }), stageOf("Bash", { command: "gh pr view 7" }), stageOf("Read", { file_path: "/w/docs-copy/design/design.md" }), stageOf("Read", { file_path: "src/a.ts" }), stageOf("Bash", { command: "ls" }), stageOf("mcp__pencil__execute", {})],
  ["setup", "pr", "docs", "reading", null, "screens"]);

const base = [
  "not json",
  tool(0, "a", "node ready.mjs auto1 7"), done(2, "a"), res(2, "a"),
  tool(2, "b", "gh pr view 7 --json title"), res(3, "b"),
  tool(3, "c", "ls $R"), res(3, "c"),
  tool(4, "d", "node ask.mjs --prompt-file brief.md > codex.log 2>&1 &"), res(4, "d"),
  use(4, "e", "Read", { file_path: "src/cart.ts" }), res(6, "e"),
  note(6, "The cart is cleared in two places."),
];
const live = reviewSteps(base, { live: true, now: Date.parse(T(10)), usual: { setup: 1, models: 15 } });
eq("live steps", view(live), [["Getting the PR's code ready", "done", 120], ["Reading the PR, its threads and linked issues", "done", 60], ["Codex drafting the review", "background", 360], ["Reading the code changes", "done", 120]]);
eq("usual time, none for background work", live.steps.map((s) => s.usualSec), [60, null, null, null]);
eq("now is the newest note", live.now, "The cart is cleared in two places.");
eq("elapsed", live.elapsedSec, 600);

const waiting = reviewSteps([...base, tool(7, "w", "node wait.mjs codex.log")], { live: true, now: Date.parse(T(9)) });
eq("waiting names what it waits for", waiting.now, "Waiting for: codex drafting the review.");
const after = reviewSteps([...base, tool(7, "w", "node wait.mjs codex.log"), done(20, "w"), res(20, "w"), tool(21, "p", "node post.mjs 7 --post"), res(22, "p"), result(23)], { live: false, now: Date.parse(T(30)) });
eq("a wait ends the background step; finished", [after.steps.find((s) => s.key === "models").sec, after.steps.at(-1).label, after.finished, after.failed, after.now], [960, "Posting the review", true, false, "Finished."]);

const marker = reviewSteps([note(0, "step: Checking the refund rules"), tool(1, "x", "grep -n refund src/a.ts"), res(3, "x")], { live: true, now: Date.parse(T(4)) });
eq("own step line", view(marker), [["Checking the refund rules", "done", 120]]);
const fresh = reviewSteps([...base, note(7, "step: Comparing the screenshots with the drawn frames")], { live: true, now: Date.parse(T(9)) });
eq("a fresh step line shows as running and as now", [fresh.steps.at(-1).label, fresh.steps.at(-1).state, fresh.steps.at(-1).sec, fresh.now], ["Comparing the screenshots with the drawn frames", "running", 120, "Comparing the screenshots with the drawn frames."]);
const moved = reviewSteps([...base, note(7, "step: Comparing the screenshots"), tool(8, "s", "node shoot.mjs 7"), res(9, "s")], { live: false, now: Date.parse(T(9)) });
eq("an empty step line is left out once real work follows", moved.steps.some((s) => s.label === "Comparing the screenshots"), false);

const stopped = reviewSteps([...base, tool(7, "t", "pnpm vitest run cart.spec.ts")], { live: false, now: Date.parse(T(40)) });
eq("stopped mid-step fails that step", [stopped.failed, stopped.steps.at(-1).label, stopped.steps.at(-1).state, stopped.now], [true, "Running the tests and typecheck", "failed", 'Stopped before it finished during "Running the tests and typecheck".']);
const ended = reviewSteps([...base, result(8, false)], { live: false });
eq("result error", [ended.failed, ended.now], [true, 'Ended without finishing during "Reading the code changes": ran out of turns.']);
eq("background command never seen to end", ended.steps.find((s) => s.key === "models").sec, null);

const bgRun = reviewSteps([tool(0, "v", "pnpm vitest run", { run_in_background: true }), res(0, "v"), tool(1, "p", "node post.mjs 7 --post"), res(2, "p")], { live: true, now: Date.parse(T(5)) });
eq("run_in_background is background, not running", [bgRun.steps[0].state, bgRun.now], ["background", "Thinking about what it read."]);
const bgEnd = reviewSteps([tool(0, "v", "pnpm vitest run", { run_in_background: true }), res(0, "v"), tool(1, "p", "node post.mjs 7 --post"), res(2, "p"), result(3)], { live: false });
eq("finished review: an unseen background end is not a stop", [bgEnd.steps.map((s) => s.state), bgEnd.failed], [["done", "done"], false]);
const noTime = reviewSteps([JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "q", name: "Bash", input: { command: "gh pr view 1" } }] } })], { live: false });
eq("a call with no time is skipped", noTime.steps, []);
eq("a Step: line inside a note is not a step", reviewSteps([note(0, "Finding 2. Step: the test misses a case\nmore text")], { live: true }).steps, []);
eq("a wait on a tsc log is a wait", stageOf("Bash", { command: "node wait.mjs $R/tsc-operator.log" }), "wait");
eq("waits on logs named after tools are waits", ["$R/vitest.log", "$R/jest-out.log", "$R/pnpm-install.log"].map((f) => stageOf("Bash", { command: `node wait.mjs ${f}` })), ["wait", "wait", "wait"]);
eq("running vitest then waiting is tests", stageOf("Bash", { command: "cd app && pnpm vitest run > $R/t.log; node wait.mjs $R/t.log" }), "tests");
eq("starting facts then waiting is facts", stageOf("Bash", { command: "mkdir -p $R\nnode facts.mjs 7 > $R/facts.md &\nnode wait.mjs $R/x.log" }), "facts");
eq("reading codex output is not Codex drafting", stageOf("Bash", { command: "cat $R/codex.log" }), null);

eq("usual minutes", usualMinutes([{ ok: true, stagesMin: { setup: 1 } }, { ok: true, stagesMin: { setup: 3 } }, { ok: true, stagesMin: { setup: 2, tests: 4 } }, { ok: false, stagesMin: { setup: 50 } }]), { setup: 2 });
eq("empty log", reviewSteps([], { live: true }).steps, []);

// Step watchdog: the limit is max(3x usual, usual + 8 min); heal once, then skip tests or requeue the rest.
eq("watchdog limit", [stepLimitSec(120), stepLimitSec(600), stepLimitSec(60, { factor: 2, plusMin: 1 })], [600, 1800, 120]);
const run = (key, sec, usualSec = 120) => ({ key, state: "running", sec, usualSec });
eq("watchdog actions", [
  watchdogAction(run("screens", 500), 0), watchdogAction(run("screens", 700), 0), watchdogAction(run("screens", 900), 1), watchdogAction(run("screens", 1300), 1),
  watchdogAction(run("tests", 1300), 1), watchdogAction(run("tests", 1500), 2), watchdogAction(run("tests", 1900), 2),
  watchdogAction({ ...run("screens", 5000), state: "background" }, 0), watchdogAction(run("models", 5000, null), 0),
], ["none", "heal", "none", "requeue", "skip", "none", "requeue", "none", "none"]);


const mixed123 = "cd C:/Users/example/work/autoreview-runs/example-platform-123; O=C:/Users/example/AppData/Local/Temp/claude/tasks/sample.output\nnode C:/Users/example/.claude/pr-autoreview/post.mjs 123 2>&1 | tail -40\nfor i in $(seq 1 110); do [ $(grep -c \"sample\" $O) -ge 2 ] && break; sleep 2; done; cat $O; tail -2 stack-up3.log | cut -c1-200\nls shots/intro-visitor-1440.png && python sheet.py sheet-intro.png 1800 shots/intro-visitor-1440.png shots/intro-visitor-768.png shots/intro-visitor-390.png";
eq("actual #123 dry post then screenshot poll",stageOf("Bash",{command:mixed123}),"screens");
eq("dry validation is draft, not posting",stageOf("Bash",{command:"node ~/.claude/pr-autoreview/post.mjs 123 | tail -4"}),"draft");
eq("a real post stays post",stageOf("Bash",{command:"node ~/.claude/pr-autoreview/post.mjs 123 --post | tail -4"}),"post");
eq("reading post implementation does not mean posting",stageOf("Bash",{command:"sed -n '1,15p' ~/.claude/pr-autoreview/post.mjs"}),null);
const multiple = reviewSteps([tool(0,"p1","node post.mjs 7 --post"),res(8,"p1"),tool(8,"p2","node post.mjs 7 --post")],{live:true,now:Date.parse(T(10)),usual:{post:1}});
const active = multiple.steps.find(x=>x.key==="post");
eq("aggregate time is not active command time",[active.sec,active.activeSec,active.activeId],[600,120,"p2"]);
eq("a brief current command doesn't get killed because earlier work was long",watchdogAction(active),"none");
if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log("review-steps selftest: all passed");
