// Plain steps for the Review log window: reads a review's stream-json log and says, in everyday words, what the
// review did, what it is doing now, how long each step took and how that compares with the usual time.
// Kept apart from server.mjs (which starts a server when imported) so review-steps.selftest.mjs can test it.
//
// Steps use the stage names of the watcher's timings (setup, facts, models, app, screens, tests, post, agents,
// reading), so the usual time is the median of the same stage in timings.jsonl. Two more come from the commands
// themselves: "pr" (gh reads of the PR and its issues) and "docs" (the docs copy and design.md). A reviewer may also
// write its own step line, "step: <plain words>"; that opens a step with those words, and commands that fit no
// stage count towards it. Waiting (wait.mjs, sleep) is never a step: the "now" line says what it waits for.

export const LABELS = {
  start: "Getting started",
  setup: "Getting the PR's code ready",
  pr: "Reading the PR, its threads and linked issues",
  facts: "Collecting the PR's facts",
  docs: "Checking the docs and design.md",
  reading: "Reading the code changes",
  models: "Codex drafting the review",
  agents: "Getting a second opinion",
  tests: "Running the tests and typecheck",
  app: "Starting the app for this PR",
  screens: "Taking screenshots and comparing them with the designs",
  draft: "Writing up the review comments",
  post: "Posting the review",
};

const STARTS = /\b(ready|facts|ask|codex-draft|shoot|compare|post|record|held)\.mjs\b|stack\.mjs"? (up|release)|(^|[;&|(]|\n)\s*(\w+=\S*\s+)*(pnpm|npx|vitest|jest|tsc)\b/m;
const NO_USUAL = new Set(["models", "agents", "start"]);

const STAGES = [
  ["wait", /\bwait\.mjs\b|^\s*sleep\b/m],
  ["setup", /\bready\.mjs\b/],
  ["facts", /\bfacts\.mjs\b/],
  ["models", /other-models\/ask\.mjs|\bask\.mjs"? |codex-draft\.mjs/],
  ["app", /stack\.mjs"? (up|release)/],
  ["screens", /\bshoot\.mjs\b|\bcompare\.mjs\b|login-shoot\.mjs/],
  ["tests", /\bvitest\b|\bjest\b|\btsc\b|typecheck/],

  ["pr", /\bgh (pr|issue|api|search)\b/],
  ["docs", /-docs(?:-[\w.]+)?[\\/]|(?:\bcd|-C)\s+\S*-docs\b|design\.md|\bdocs\//],
  ["reading", /\bgit (diff|show|log)\b/],
];

export function stageOf(name, input) {
  if (name === "Agent" || name === "Task") return "agents";
  if (String(name).startsWith("mcp__pencil")) return "screens";
  if (["Write","Edit"].includes(name)&&/(?:^|[\\/])review-\d+\.json$/i.test(String(input?.file_path??input?.path??"")))return "draft";
  if (["Read", "Grep", "Glob"].includes(name)) return /-docs(?:-[\w.]+)?[\\/]|design\.md|[\\/]docs[\\/]/.test(String(input?.file_path ?? input?.path ?? "")) ? "docs" : "reading";
  if (name !== "Bash") return null;
  const cmd = String(input?.command ?? "");
  // post.mjs without --post is a read-only payload check, not publication.
  // A review bundled that check with an explicit screenshot poll: the screenshot
  // wait must not inherit the short posting watchdog.
  const postCalls=[...cmd.matchAll(/\bnode(?:\.exe)?\s+["']?[^\s"';&|\n]*\bpost\.mjs["']?[^;|&\n]*/gi)].map(m=>m[0]);
  const publishing=postCalls.some(x=>/(?:^|\s)--post(?:\s|$)/.test(x))||/\bnode(?:\.exe)?\s+["']?[^\s"';&|\n]*\b(?:record|held)\.mjs\b/i.test(cmd);
  const screenPoll=postCalls.length&&!publishing&&/\bsleep\b/i.test(cmd)&&/(?:\bshots[/\\]|screenshot|screenshot\.mjs|\bsheet\.py\b)/i.test(cmd);
  if(screenPoll)return "screens";
  if(!/\bpost\.mjs\b/.test(cmd)&&/(?:>|tee\s+)[^\n;|&]*review-\d+\.json\b/i.test(cmd))return "draft";
  const stage = STAGES.find(([key, re]) => key !== "wait" && re.test(cmd))?.[0] ?? null;
  // a wait names the logs it waits on (tsc.log, codex.log): it is a wait unless the same command also starts real work
  if (STAGES[0][1].test(cmd) && !STARTS.test(cmd)) return "wait";
  if(publishing&&(!stage||stage==="pr"||stage==="docs"||stage==="reading"))return "post";
  if(postCalls.length&&!publishing&&(!stage||stage==="pr"||stage==="docs"||stage==="reading"))return "draft";
  return stage;
}

const at = (e) => { const t = Date.parse(e.timestamp ?? e.written_at ?? ""); return Number.isFinite(t) ? t : null; };
const oneLine = (s, n = 160) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// lines: the raw log lines (stream-json). opts.now: ms; opts.live: whether the watcher still runs this review;
// opts.usual: { stage: minutes }. Returns { steps, now, finished, failed, startedAt, elapsedSec }.
// opts.stageOf, opts.labels and opts.noUsual let another log (builder-steps.mjs) reuse this reader with its own stages.
export function reviewSteps(lines, { now = Date.now(), live = false, usual = {}, stageOf: classify = stageOf, labels = LABELS, noUsual = NO_USUAL } = {}) {
  const steps = new Map(); // key -> { key, label, firstAt, calls: [{ start, end, failed }] }
  const calls = new Map(); // tool_use id -> call
  const detached = []; // commands left running with a shell "&": they end when a later wait.mjs ends
  let current = "start", t0 = null, lastT = null, result = null, narration = null, waiting = null;
  const waitEnded = (c, t) => { waiting = null; for (const d of detached) if (d.end === null && d.start <= c.start) d.end = t; };
  const step = (key, label, t) => {
    if (!steps.has(key)) steps.set(key, { key, label: label ?? labels[key] ?? key, firstAt: t, calls: [] });
    return steps.get(key);
  };
  for (const l of lines) {
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (!e || typeof e !== "object") continue;
    const t = at(e);
    if (t !== null) { t0 ??= t; lastT = t; }
    if (e.type === "result") { result = { ok: e.subtype === "success" && !e.is_error, text: oneLine(e.result, 300), t: t ?? lastT }; continue; }
    if (e.type === "system" && e.tool_use_id && calls.has(e.tool_use_id)) {
      const c = calls.get(e.tool_use_id);
      if (e.subtype === "task_notification" && !c.detached) { c.end = t ?? lastT; if (e.status && e.status !== "completed") c.failed = true; if (c.waitOnly) waitEnded(c, c.end); }
      continue;
    }
    if (e.type === "user") {
      for (const c of e.message?.content ?? []) {
        if (c.type !== "tool_result" || !calls.has(c.tool_use_id)) continue;
        const call = calls.get(c.tool_use_id);
        if (call.background || call.detached) continue; // ends at its task notification or a later wait, not at "started"
        call.end ??= t ?? lastT;
        if (c.is_error) call.failed = true;
        if (call.waitOnly) waitEnded(call, call.end);
      }
      continue;
    }
    if (e.type !== "assistant") continue;
    for (const c of e.message?.content ?? []) {
      if (c.type === "text" && String(c.text ?? "").trim()) {
        const m = /^[ \t]*(?:»[ \t]*)?step:[ \t]*(\S.{0,100})$/m.exec(c.text);
        if (m) { const label = oneLine(m[1], 80); current = "m:" + label.toLowerCase(); step(current, label, t ?? lastT); narration = { text: label + ".", t: t ?? lastT }; }
        else narration = { text: oneLine(c.text, 200), t: t ?? lastT };
        continue;
      }
      if (c.type !== "tool_use" || (t ?? lastT) === null) continue; // a call with no time can't be timed
      const key = classify(c.name, c.input);
      const background = c.input?.run_in_background === true;
      if (key === "wait") { calls.set(c.id, { start: t ?? lastT, waitOnly: true }); waiting = { t: t ?? lastT }; continue; }
      const k = key ?? current;
      if (key && !background) current = key;
      const call = { id:c.id,start: t ?? lastT, end: null, failed: false, background, detached: c.name === "Bash" && /(^|[^&])&\s*$/m.test(String(c.input?.command ?? "")) };
      step(k, null, t ?? lastT).calls.push(call);
      if (call.detached) detached.push(call);
      calls.set(c.id, call);
    }
  }
  const finished = Boolean(result);
  const stoppedAt = result?.t ?? (live ? null : lastT);
  const end = (c) => c.end ?? stoppedAt ?? now;
  const out = [];
  for (const s of steps.values()) {
    if (!s.calls.length) {
      if (s.key === current && live && !finished && s.firstAt) out.push({ key: s.key, label: s.label, state: "running", someFailed: false, sec: Math.max(0, Math.round((now - s.firstAt) / 1000)), startedSec: t0 ? Math.round((s.firstAt - t0) / 1000) : 0, lastSec: t0 ? Math.round((s.firstAt - t0) / 1000) : 0, fg: true, usualSec: null });
      continue;
    }
    const fg = s.calls.filter((c) => !c.detached && !c.background), bg = s.calls.filter((c) => c.detached || c.background);
    const active=fg.filter(c=>c.end===null).sort((a,b)=>b.start-a.start)[0];
    const fgOpen = !!active, bgOpen = bg.filter((c) => c.end === null);
    const going = live && !finished;
    let ms = fg.reduce((a, c) => a + Math.max(0, end(c) - c.start), 0) + bg.filter((c) => c.end !== null).reduce((a, c) => a + Math.max(0, c.end - c.start), 0);
    if (going && bgOpen.length) ms += Math.max(0, now - Math.min(...bgOpen.map((c) => c.start)));
    const known = fg.length > 0 || bgOpen.length < bg.length || going;
    out.push({ key: s.key, label: s.label,
      state: fgOpen && going ? "running" : bgOpen.length && going ? "background" : fgOpen && !finished ? "stopped" : "done",
      activeId:going?active?.id??null:null,activeSec:going&&active?Math.max(0,Math.round((now-active.start)/1000)):null,
      someFailed: s.calls.some((c) => c.failed), endUnseen: going && !fgOpen && bgOpen.length > 0 && bgOpen.every((c) => c.detached), sinceSec: bgOpen.length ? Math.max(0, Math.round((now - Math.min(...bgOpen.map((c) => c.start))) / 1000)) : null, sec: known ? Math.round(ms / 1000) : null,
      startedSec: s.firstAt && t0 ? Math.round((s.firstAt - t0) / 1000) : 0, lastSec: t0 && s.calls.length ? Math.round((Math.max(...s.calls.map((c) => c.start)) - t0) / 1000) : 0,
      // timings.jsonl counts foreground tool time only, so a step with background work has no fair usual time
      fg: fg.length > 0, usualSec: !bg.length && !noUsual.has(s.key) && Number.isFinite(usual[s.key]) ? Math.round(usual[s.key] * 60) : null });
  }
  out.sort((a, b) => a.startedSec - b.startedSec);
  const failed = finished ? !result.ok : !live && out.length > 0;
  let failedAt = null;
  if (failed) {
    failedAt = [...out].reverse().find((s) => s.state === "stopped") ?? [...out].sort((a, b) => b.fg - a.fg || b.lastSec - a.lastSec)[0] ?? null;
    if (failedAt) failedAt.state = "failed";
  }
  const running = out.filter((s) => s.state === "running" || s.state === "background");
  let doing;
  const during = failedAt ? ` during "${failedAt.label}"` : "";
  if (finished) doing = result.ok ? "Finished." : `Ended without finishing${during}` + (result.text ? `: ${result.text.replace(/[.\s]*$/, ".")}` : ".");
  else if (!live) doing = out.length ? `Stopped before it finished${during}.` : "Nothing in the log yet.";
  else if (waiting) doing = running.length ? `Waiting for: ${running.map((s) => s.label.toLowerCase()).join(", ")}.` : "Waiting for background work to finish.";
  else if (narration && narration.t >= (lastToolAt(steps) ?? 0)) doing = narration.text;
  else if (running.some((s) => s.state === "running")) doing = running.filter((s) => s.state === "running").at(-1).label + ".";
  else doing = "Thinking about what it read" + (narration ? ` (last note: ${narration.text})` : ".");
  return { steps: out, now: doing, finished, failed, elapsedSec: t0 ? Math.round(((stoppedAt ?? now) - t0) / 1000) : 0, quietSec: lastT ? Math.max(0, Math.round((now - lastT) / 1000)) : null };
}

function lastToolAt(steps) {
  let best = null;
  for (const s of steps.values()) for (const c of s.calls) if (best === null || c.start > best) best = c.start;
  return best;
}

// Median minutes per stage over the last reviews in timings.jsonl (rows of { ok, stagesMin }).
export function usualMinutes(rows, last = 30) {
  const ok = rows.filter((r) => r && r.ok && r.stagesMin && typeof r.stagesMin === "object").slice(-last);
  const keys = new Set(ok.flatMap((r) => Object.keys(r.stagesMin)));
  const out = {};
  for (const k of keys) {
    const xs = ok.map((r) => r.stagesMin[k]).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
    if (xs.length >= 3) out[k] = xs[Math.floor(xs.length / 2)];
  }
  return out;
}

// Step watchdog (2026-12-22): the PR watcher reads the same steps and usual times as the Review log window, so the time
// it acts on is the time Shuvo sees. A running step past max(factor x usual, usual + plusMin) gets one heal and restart
// ("heal"); past twice that, the tests step is skipped (CI runs them) and any other step stops the review so it is
// requeued ("requeue"). A tests step still running past three times the limit after the skip is requeued too.
// level: what the watcher already did for this step (0 nothing, 1 healed, 2 skipped).
export function stepLimitSec(usualSec, { factor = 3, plusMin = 8 } = {}) {
  return Math.max(usualSec * factor, usualSec + plusMin * 60);
}
export function watchdogAction(step, level = 0, opts = {}) {
  const elapsed=step?.activeSec??step?.sec;
  if (!step || step.state !== "running" || !Number.isFinite(step.usualSec) || !Number.isFinite(elapsed)) return "none";
  const lim = stepLimitSec(step.usualSec, opts);
  if (level === 0) return elapsed > lim ? "heal" : "none";
  if (level === 1 && elapsed > lim * 2) return step.key === "tests" ? "skip" : "requeue";
  if (level >= 2 && elapsed > lim * 3) return "requeue";
  return "none";
}
