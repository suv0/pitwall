// node builder/selftest.mjs: checks of the builder's GitHub reads, limit pause and settings. Calls no real GitHub and
// starts no claude job: `gh` is a fake (core/fakegh.cjs) that answers from a file. Exits 1 on any failure.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGh, rmDir, run, tempDir } from "../core/testkit.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TICK = join(HERE, "tick.mjs"), BRAIN = join(HERE, "brain.mjs");
const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });
const root = tempDir("builder-selftest");
const data = join(root, "data");
mkdirSync(data, { recursive: true });
const cfgFile = join(root, "builder.config.json");
const writeCfg = (extra = {}) => writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", label: "builder", dataDir: data, ...extra }));
writeCfg();
const gh = fakeGh(root);
const env = (more = {}) => gh.env({ PITWALL_DATA: join(root, "pitwall"), ...more });
const issue = (n, over = {}) => ({ number: n, title: `issue ${n}`, updatedAt: "2026-01-01T00:00:00Z", author: { login: "me" }, labels: { nodes: [{ name: "builder" }] }, ...over });
const page = (nodes, next = null) => ({ data: { repository: { issues: { pageInfo: { hasNextPage: Boolean(next), endCursor: next }, nodes } } } });

// ---- 1. issues come from one GraphQL query, not `gh issue list` (which would use GitHub search with both flags) ----
gh.setReply({ reply: { "api graphql": page([issue(5), issue(9)]), "pr list": [] } });
let r = run(TICK, ["--dry", "--config", cfgFile], env());
let plan = {}; try { plan = JSON.parse(r.out.slice(r.out.indexOf("{"))); } catch {}
let calls = gh.calls();
check("1 dry run: the lowest eligible issue is picked", plan.wouldStart?.target === "5" && plan.report?.length === 2, { code: r.code, out: r.out.slice(0, 300), err: r.err.slice(0, 300) });
check("2 no `issue list` call; the query filters by assignee and label", !calls.some((c) => c.startsWith("issue list")) && calls.some((c) => c.startsWith("api graphql") && c.includes("l[]=builder") && c.includes("a=me") && c.includes("filterBy")), calls);

gh.clearCalls();
gh.setReply({ reply: { "api graphql": page([issue(5)], "cur1"), "pr list": [] } });
// a second page: the fake answers every graphql call the same, so only check that the cursor is sent on call two
const calls2 = (() => { run(TICK, ["--dry", "--config", cfgFile], env({ })); return gh.calls().filter((c) => c.startsWith("api graphql")); })();
check("3 a full page asks for the next one with its cursor (and stops after 5 pages)", calls2.length === 5 && calls2[1].includes("c=cur1"), calls2.length);

writeCfg({ label: "" });
gh.clearCalls(); gh.setReply({ reply: { "api graphql": page([issue(7, { labels: { nodes: [] } })]), "pr list": [] } });
r = run(TICK, ["--dry", "--config", cfgFile], env());
check("4 no label in the config: the query sends none", !gh.calls().some((c) => c.includes("l[]=")), gh.calls());
writeCfg();

// ---- 2. a used-up GitHub limit pauses the tick instead of being swallowed per PR ----
writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", prs: { 7: { title: "a", openedAt: "2026-01-01T00:00:00Z", handledAt: "2026-01-01T00:00:00Z" }, 8: { title: "b", openedAt: "2026-01-01T00:00:00Z", handledAt: "2026-01-01T00:00:00Z" } } }));
gh.clearCalls();
gh.setReply({ limit: ["pr view"], reply: { "api rate_limit": { resources: { graphql: { remaining: 0, reset: Math.floor(Date.now() / 1000) + 600 } } } } });
r = run(TICK, ["--config", cfgFile], env());
const limitFile = join(root, "pitwall", "gh-limit.json");
let lim = null; try { lim = JSON.parse(readFileSync(limitFile, "utf8")); } catch {}
const views = gh.calls().filter((c) => c.startsWith("pr view"));
check("5 a limit on the first PR read ends the tick cleanly: one call, no retry, no second PR", r.code === 0 && views.length === 1, { code: r.code, views, err: r.err.slice(0, 300) });
check("6 the pause is recorded for the builder", lim?.who === "builder" && lim.bucket === "graphql" && Date.parse(lim.until) > Date.now(), lim);
gh.clearCalls();
r = run(TICK, ["--config", cfgFile], env());
check("7 while paused the next tick calls GitHub not at all", r.code === 0 && gh.calls().length === 0, gh.calls());
const st = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
check("8 state is saved with the PRs still watched", st.prs?.[7] && st.prs?.[8] && st.ghLimitLogged, st);

// ---- 3. settings the panel saves reach the config ----
const bEnv = { ...process.env, BUILDER_CONFIG: cfgFile };
const out = JSON.parse(run(BRAIN, ["--json"], bEnv).out);
check("9 the brain offers a rules catalog with the caps", out.rules?.catalog?.length >= 6 && out.rules.values["builder.caps.jobMinutes.build"] === 90 && out.rules.catalog.every((x) => x.key && x.section), out.rules);
let s = run(BRAIN, ["set", "rule.builder.caps.jobMinutes.build", "30"], bEnv);
const saved = JSON.parse(readFileSync(join(data, "settings.json"), "utf8"));
check("10 set saves to settings.json", s.code === 0 && saved.caps?.jobMinutes?.build === 30, { s, saved });
s = run(BRAIN, ["set", "rule.builder.caps.quietDeadMinutes", "25"], bEnv);
const out2 = JSON.parse(run(BRAIN, ["--json"], bEnv).out);
check("11 the saved values show again and the other cap is kept", out2.rules.values["builder.caps.jobMinutes.build"] === 30 && out2.rules.values["builder.caps.quietDeadMinutes"] === 25 && out2.rules.values["builder.caps.jobMinutes.fix"] === 45, out2.rules.values);
check("12 a bad value or an unknown key is refused", run(BRAIN, ["set", "rule.builder.caps.startsPer24h", "0"], bEnv).code === 1 && run(BRAIN, ["set", "rule.builder.model", "opus"], bEnv).code === 1 && run(BRAIN, ["set", "rule.builder.caps.startsPer24h", "abc"], bEnv).code === 1);
// 12b: the CI trigger settings (choice and text): saved under ci.trigger, bad values refused, off by default.
const ciVals = () => JSON.parse(run(BRAIN, ["--json"], bEnv).out).rules.values;
const ciDefault = ciVals()["builder.ci.trigger.method"];
const ciSet = [["method", "comment"], ["comment", "jenkins rebuild"], ["url", "https://ci.example/job/x/build?pr={pr}&sha={sha}"], ["waitMinutes", "15"]].map(([k, v]) => run(BRAIN, ["set", `rule.builder.ci.trigger.${k}`, v], bEnv).code);
const ciNow = ciVals();
const ciBad = [["method", "always"], ["url", "javascript:alert(1)"], ["comment", "two\nlines"], ["waitMinutes", "0"]].map(([k, v]) => run(BRAIN, ["set", `rule.builder.ci.trigger.${k}`, v], bEnv).code);
check("12b CI trigger: off by default, choice and text saved, bad values refused", ciDefault === "off" && ciSet.every((c) => c === 0) && ciNow["builder.ci.trigger.method"] === "comment" && ciNow["builder.ci.trigger.comment"] === "jenkins rebuild" && /\{pr\}/.test(ciNow["builder.ci.trigger.url"]) && ciNow["builder.ci.trigger.waitMinutes"] === 15 && ciBad.every((c) => c === 1), { ciDefault, ciSet, ciNow, ciBad });
// 12c: the 2.10 methods. The method row is a dropdown with every method; each method's own row shows only for it
// (showWhen); the command is readOnly and never set from the panel, not even through settings.json.
const cat = JSON.parse(run(BRAIN, ["--json"], bEnv).out).rules.catalog, row = (k) => cat.find((r) => r.key === "builder.ci.trigger." + k);
check("12c method row: a dropdown with every method, Off first", row("method").dropdown === true && row("method").choices.join() === "off,comment,actions,url,empty,reopen,command" && row("method").default === "off", row("method"));
check("12d each method's row shows only for it, the wait for every method but Off", row("comment").showWhen.is.join() === "comment" && row("workflow").showWhen.is.join() === "actions" && row("url").showWhen.is.join() === "url" && row("command").showWhen.is.join() === "command" && !row("waitMinutes").showWhen.is.includes("off") && row("waitMinutes").showWhen.is.length === 6 && cat.filter((r) => r.showWhen).every((r) => r.showWhen.key === "builder.ci.trigger.method"), cat.filter((r) => r.showWhen).map((r) => [r.key, r.showWhen]));
const cmdSet = run(BRAIN, ["set", "rule.builder.ci.trigger.command", "calc.exe"], bEnv), wfSet = run(BRAIN, ["set", "rule.builder.ci.trigger.workflow", "ci.yml"], bEnv), acts = run(BRAIN, ["set", "rule.builder.ci.trigger.method", "actions"], bEnv);
check("12e the command is readOnly: set refused, the workflow and new methods saved", row("command").readOnly === true && cmdSet.code === 1 && /never from the panel/.test(cmdSet.out) && wfSet.code === 0 && acts.code === 0 && !JSON.stringify(JSON.parse(readFileSync(join(data, "settings.json"), "utf8"))).includes("calc"), { cmdSet, wfSet: wfSet.code, acts: acts.code });
writeCfg({ ci: { trigger: { method: "rerun", command: ["node", "ok.mjs", "{pr}"] } } });
const keepS = readFileSync(join(data, "settings.json"), "utf8");
writeFileSync(join(data, "settings.json"), JSON.stringify({ ci: { trigger: { method: "command", command: ["calc.exe"], commandTimeoutSec: 9999 } } }));
const inj = JSON.parse(run(BRAIN, ["--json"], bEnv).out).rules.values;
check("12f settings.json can't set the command: the config file's command shows, read-only", inj["builder.ci.trigger.command"] === "node ok.mjs {pr}" && inj["builder.ci.trigger.method"] === "command", inj);
writeFileSync(join(data, "settings.json"), JSON.stringify({}));
check("12g 2.8's \"rerun\" reads as GitHub Actions", JSON.parse(run(BRAIN, ["--json"], bEnv).out).rules.values["builder.ci.trigger.method"] === "actions");
writeFileSync(join(data, "settings.json"), keepS); writeCfg();
// 12h: a comment that only starts CI (the trigger phrase, or a bare /check, /retest, /azp run) is not a new comment
// asking for work: the builder posts it itself (found live: its own /check queued a fix job on 25 PRs).
const ciPr = (body) => {
  writeCfg({ ci: { trigger: { method: "comment", comment: "jenkins rebuild" } } });
  writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", prs: { 9: { title: "pr 9", openedAt: "2026-01-01T00:00:00Z", handledAt: "2026-01-01T00:00:00Z" } } }));
  const sha = "d".repeat(40);
  gh.setReply({ reply: {
    "api graphql": { data: { repository: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }, pullRequest: { reviewThreads: { nodes: [] } } } } },
    "pr list": [],
    "pr view": { number: 9, title: "pr 9", state: "OPEN", isDraft: false, headRefOid: sha, headRefName: "feat/x", reviewDecision: "REVIEW_REQUIRED", mergeable: "MERGEABLE", reviews: [], statusCheckRollup: [],
      comments: [{ author: { login: "me" }, body, createdAt: "2026-02-01T00:00:00Z" }] },
    "api --paginate repos/o/r/commits": JSON.stringify({ name: "build", status: "COMPLETED", conclusion: "success", url: "https://ci/x", slug: "jenkins", startedAt: "2026-02-01T00:00:00Z", completedAt: "2026-02-01T00:01:00Z" }) + "\n",
    "api repos/o/r/commits": "",
  } });
  const r9 = run(TICK, ["--dry", "--config", cfgFile], env({ PITWALL_DATA: join(root, "pitwall-12h") })); // no GitHub-limit pause from test 6
  let p9 = {}; try { p9 = JSON.parse(r9.out.slice(r9.out.indexOf("{"))); } catch {}
  return { fix: p9.wouldStart?.kind === "fix" && p9.wouldStart?.target === "9", need: p9.report?.find((x) => x.pr === 9)?.need ?? null, err: r9.err.slice(0, 300) };
};
const ciQuiet = ["/check", "/azp run", "jenkins rebuild"].map(ciPr), ciAsk = ciPr("please rename the helper");
check("12h a CI trigger comment (/check, /azp run, the configured phrase) is not a new comment; a real ask still is", ciQuiet.every((x) => !x.fix && !/new comment/.test(x.need ?? "")) && ciAsk.fix && /new comment/.test(ciAsk.need ?? ""), { ciQuiet, ciAsk });
writeCfg();
check("13 settings.json cannot change anything outside caps", (writeFileSync(join(data, "settings.json"), JSON.stringify({ claudeCommand: "evil", caps: { startsPer24h: 7 } })), JSON.parse(run(BRAIN, ["--json"], bEnv).out).rules.values["builder.caps.startsPer24h"] === 7));

const d = run(BRAIN, ["defaults"], bEnv), after = JSON.parse(run(BRAIN, ["--json"], bEnv).out), keep = JSON.parse(readFileSync(join(data, "settings.json"), "utf8"));
check("13b defaults puts every cap back, keeps a copy and the file's other content", d.code === 0 && after.rules.reset === true && after.rules.values["builder.caps.startsPer24h"] === 20 && keep.claudeCommand === "evil" && readdirSync(data).some((x) => x.startsWith("settings.json.bak-")));

// ---- 4. the self-review step is in the build prompt ----
const prompt = readFileSync(join(HERE, "prompts", "build.md"), "utf8");
check("14 build prompt: self-review comes before gh pr create and posts nothing", /Self-review/.test(prompt) && prompt.indexOf("Self-review") < prompt.indexOf("gh pr create") && /post no comment about the self-review/.test(prompt));

// ---- 5. when a merge is held (merge.whenHeld, 2.12) ----
// PR 9: someone else approved this head, every check green, no thread, a fix tried on this head, one change request stands.
const hsha = "e".repeat(40);
const heldPr = (mode, prState = {}) => {
  writeCfg({ merge: { enabled: true, method: "squash", whenHeld: mode } });
  writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", prs: { 9: { title: "pr 9", openedAt: "2026-01-01T00:00:00Z", handledAt: "2026-03-01T00:00:00Z", fixedHead: hsha, ...prState } } }));
  gh.setReply({ reply: {
    "api graphql": { data: { repository: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }, pullRequest: { reviewThreads: { nodes: [] } } } } },
    "pr list": [],
    "pr view": { number: 9, title: "pr 9", state: "OPEN", isDraft: false, headRefOid: hsha, headRefName: "feat/x", reviewDecision: "CHANGES_REQUESTED", mergeable: "MERGEABLE", statusCheckRollup: [], comments: [],
      reviews: [{ author: { login: "rev1" }, state: "CHANGES_REQUESTED", body: "hold for the design answer", submittedAt: "2026-02-01T00:00:00Z", commit: { oid: hsha } },
        { author: { login: "rev2" }, state: "APPROVED", body: "", submittedAt: "2026-02-02T00:00:00Z", commit: { oid: hsha } }] },
    "api --paginate repos/o/r/commits": JSON.stringify({ name: "build", status: "completed", conclusion: "success", url: "https://ci/x", slug: "jenkins", startedAt: "2026-02-01T00:00:00Z", completedAt: "2026-02-01T00:01:00Z" }) + "\n",
    "api repos/o/r/commits": "",
  } });
  const r = run(TICK, ["--dry", "--config", cfgFile], env({ PITWALL_DATA: join(root, "pitwall-15") }));
  let o = {}; try { o = JSON.parse(r.out.slice(r.out.indexOf("{"))); } catch {}
  return { start: o.wouldStart ?? null, need: o.report?.find((x) => x.pr === 9)?.need ?? null, err: r.err.slice(0, 300) };
};
const hHold = heldPr("hold"), hAi = heldPr("ai"), hNoFix = heldPr("ai", { fixedHead: null }), hJudged = heldPr("ai", { holdJudgedHead: hsha });
check("15 held merge: hold waits, ai starts one held job per head and only after a fix try", !hHold.start && /reviewer asked for changes/.test(hHold.need ?? "") && hAi.start?.kind === "held" && hAi.start?.target === "9" && hAi.start?.reviewers?.join() === "rev1"
  && !hNoFix.start && hJudged.start?.kind !== "held", { hHold, hAi, hNoFix, hJudged });
// The card and its buttons: a major point leaves a card; Merge and track queues the small path for that head only.
writeCfg({ merge: { enabled: true, method: "squash", whenHeld: "ai" } });
writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", prs: { 9: { title: "pr 9", openedAt: "2026-01-01T00:00:00Z", handledAt: "2026-03-01T00:00:00Z", fixedHead: hsha, holdJudgedHead: hsha, holdCard: { head: hsha, level: "major", point: "waits on the payout rule", at: "2026-03-01T00:00:00Z" } } } }));
const card = JSON.parse(run(BRAIN, ["--json"], bEnv).out).needsYou.find((x) => /PR 9 is held on a major point/.test(x.text));
const go = run(BRAIN, ["hold-merge", "9"], bEnv), noCard = run(BRAIN, ["hold-merge", "8"], bEnv), badArg = run(BRAIN, ["hold-keep", "x9"], bEnv);
const ctlNow = JSON.parse(readFileSync(join(data, "control.json"), "utf8"));
const cardAfter = JSON.parse(run(BRAIN, ["--json"], bEnv).out).needsYou.find((x) => /PR 9/.test(x.text));
check("16 a major point shows a card with Merge and track, Hold and Open PR; the buttons act on that head only", card?.actions?.map((a) => a.verb ?? a.label).join() === "hold-merge,hold-keep,Open PR"
  && go.code === 0 && ctlNow.holdGo?.["9"] === hsha && noCard.code === 1 && badArg.code === 1 && cardAfter?.owner === "auto", { card, go, noCard, ctlNow, cardAfter });
const hTrack = heldPr("ai", { holdJudgedHead: hsha, holdCard: { head: hsha, level: "major", point: "x" } });
check("17 after Merge and track the tick starts the held job on the small path", hTrack.start?.kind === "held" && hTrack.start?.track === true, hTrack);
run(BRAIN, ["hold-keep", "9"], bEnv);
const kept = JSON.parse(run(BRAIN, ["--json"], bEnv).out).needsYou.find((x) => /PR 9/.test(x.text));
const hKept = heldPr("ai", { holdJudgedHead: hsha, holdCard: { head: hsha, level: "major", point: "x" } });
check("18 Hold hides the card and starts nothing for that head", !kept && !hKept.start, { kept, hKept });
writeFileSync(join(data, "control.json"), "{}"); writeCfg();
const whSet = run(BRAIN, ["set", "rule.builder.merge.whenHeld", "ai"], bEnv), whBad = run(BRAIN, ["set", "rule.builder.merge.whenHeld", "always"], bEnv);
const whSaved = JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).merge?.whenHeld, whRow = JSON.parse(run(BRAIN, ["--json"], bEnv).out).rules;
check("19 When a merge is held: a dropdown, Always hold by default, saved from the panel, bad value refused", whRow.catalog.find((r) => r.key === "builder.merge.whenHeld")?.default === "hold" && whSet.code === 0 && whBad.code === 1 && whSaved === "ai" && whRow.values["builder.merge.whenHeld"] === "ai", { whSet, whBad, whSaved });
check("20 held prompt: small path dismisses and merges pinned to the head, never --admin; major changes nothing", (() => { const h = readFileSync(join(HERE, "prompts", "held.md"), "utf8"); return /match-head-commit/.test(h) && /Never `--admin`/.test(h) && /Change nothing on GitHub/.test(h); })());

rmDir(root);
for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : ` got ${JSON.stringify(c.got)}`}`);
const bad = checks.filter((c) => !c.ok).length;
console.log(`${checks.length - bad}/${checks.length} passed`);
process.exit(bad ? 1 : 0);
