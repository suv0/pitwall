// node reviewer/selftest.mjs: checks of the reviewer's decisions on fixtures. Calls no GitHub, Claude, Codex or model API.
// Exits 1 on any failure.
import { rulesText } from "../core/standing-rules.mjs";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULTS, loadConfig, pidUp } from "./common.mjs";
import { killCommandTree } from "../builder/common.mjs";
import { backoffMin, codexDecision, composeReview, eligibility, holdVerdict, mapDecision, MARK, MAX_RETRIES, modelFor, parseRun, publishReview, reviewMode, splitVerdict } from "./plan.mjs";
import { filesFromDiff, filterDiff, globToRegExp, riskyFiles, triage } from "./triage.mjs";
import { assemble, readFixed, runHeader } from "./prompt.mjs";
import { looking } from "./looking.mjs";
import { CLOSED, compose, isNote, MARK as NOTE_MARK, OPENING, PAUSED, slim, syncNotes, WORDS } from "./review-note.mjs";
import { LABELS, reviewSteps } from "../server/review-steps.mjs";
import { parseCodexWeek } from "./codexmeter.mjs";
import { mapPrompt, spentThisWeek } from "./prmap.mjs";
import { fakeGh, rmDir, run, tempDir } from "../core/testkit.mjs";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
process.env.PITWALL_DOCKER_PORTS_FILE = join(tmpdir(), `pitwall-no-docker-ports-${process.pid}.json`);
process.env.PITWALL_DOCKER_ENGINE_FILE = join(tmpdir(), `pitwall-no-docker-engine-${process.pid}.json`);

const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });
const T = DEFAULTS.triage;
const f = (path, additions = 10, deletions = 0) => ({ path, additions, deletions });
const cfg = (over = {}) => ({ ...DEFAULTS, trustedAuthors: ["alice"], ...over, codex: { ...DEFAULTS.codex, ...over.codex }, prmap: { ...DEFAULTS.prmap, ...over.prmap } });

// ---- globs and triage ----
check("1 glob: ** matches zero folders, * stays in one folder", globToRegExp("**/*.md").test("README.md") && globToRegExp("**/*.md").test("a/b/c.md") && !globToRegExp("src/*.ts").test("src/a/b.ts") && globToRegExp("docs/**").test("docs/x/y.png"));
let t = triage([f("README.md"), f("docs/guide.txt")], T);
check("2 only docs: words lane", t.lane === "words", t);
t = triage([f("src/util.js", 30, 5), f("README.md")], T);
check("3 small code change: light lane", t.lane === "light" && !t.huge, t);
t = triage([f("web/Button.tsx"), f("src/util.js")], T);
check("4 a UI file: screens lane", t.lane === "screens", t);
t = triage([f("src/auth/login.js", 3, 1), f("web/Button.tsx")], T);
check("5 a risky path wins over UI: critical lane", t.lane === "critical" && /auth/.test(t.reasons[0]), t);
t = triage([f("src/a.js", 500, 400)], T);
check("6 big but no risky path: critical by size", t.lane === "critical" && t.lines === 900, t);
t = triage([f("package-lock.json", 5000, 4000), f("src/a.js", 5, 1)], T);
check("7 lockfile changes are not counted", t.lane === "light" && t.lines === 6 && !t.huge, t);
t = triage([f("package-lock.json", 50, 50)], T);
check("8 only ignored files: words lane", t.lane === "words", t);
const big = [f("src/a.js", 900, 300), f("src/b.js", 800, 100), f("web/page.tsx", 40, 10), f("db/migrations/001.sql", 20, 0), f("README.md", 1, 1)];
t = triage(big, { ...T, hugeFiles: 3 });
check("9 huge PR: flagged, risky files first (migration, UI, then the biggest)", t.huge && t.lane === "critical" && t.riskyFiles.join() === "db/migrations/001.sql,web/page.tsx,src/a.js", t);
const diff = "diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@\n-old\n+new\n+more\ndiff --git a/src/b.js b/src/b.js\n--- a/src/b.js\n+++ b/src/b.js\n@@\n+x\n";
check("10 diff filter keeps only the named files", filterDiff(diff, ["src/b.js"]).startsWith("diff --git a/src/b.js") && !filterDiff(diff, ["src/b.js"]).includes("src/a.js"));
check("11 file counts come back out of a diff", JSON.stringify(filesFromDiff(diff)) === JSON.stringify([{ path: "src/a.js", additions: 2, deletions: 1 }, { path: "src/b.js", additions: 1, deletions: 0 }]), filesFromDiff(diff));
t = triage([f("src/auth/x.js", 1, 1)], T, { lines: 3000 });
check("12 a re-review counts only the new change: lines override", t.lines === 3000 && t.huge, t);

// ---- who is reviewed, and delta or full ----
const pr = (o = {}) => ({ number: 7, author: { login: "Alice" }, isDraft: false, headRefOid: "bbb222", labels: [], ...o });
const C = cfg();
check("13 a draft is skipped", !eligibility(pr({ isDraft: true }), undefined, C).ok);
check("14 an author outside trustedAuthors is skipped", !eligibility(pr({ author: { login: "mallory" } }), undefined, C).ok && /trustedAuthors/.test(eligibility(pr({ author: { login: "mallory" } }), undefined, C).why));
check("15 trusted author match ignores case", eligibility(pr(), undefined, C).ok);
check("16 the same head twice is not reviewed again", !eligibility(pr(), { lastHead: "bbb222" }, C).ok);
{ // re-review settle wait (usage audit 2026-12-21)
  const t0 = Date.parse("2026-12-21T00:00:00Z"), st = { lastHead: "old111", lastReview: { at: "2026-12-20T23:50:00Z" } };
  check("16b a re-review 10 min after a posted review waits", /waits until the last review is 20 min old/.test(eligibility(pr(), st, C, t0).why));
  check("16c a re-review 25 min after a posted review runs", eligibility(pr(), st, C, t0 + 15 * 60_000).ok);
  check("16d a pick from the panel never waits", eligibility(pr(), st, C, t0, { picked: true }).ok);
  check("16e 0 turns the wait off", eligibility(pr(), st, { ...C, caps: { ...C.caps, reReviewSettleMinutes: 0 } }, t0).ok);
  check("16f a first review never waits", eligibility(pr(), undefined, C, t0).ok);
}
check("17 a new push is eligible", eligibility(pr(), { lastHead: "aaa111" }, C).ok);
check("18 a skip label is skipped", !eligibility(pr({ labels: [{ name: "No-Review" }] }), undefined, C).ok);
const soon = new Date(Date.now() + 600_000).toISOString(), past = new Date(Date.now() - 600_000).toISOString();
check("19 retry back-off holds the head until its time, and frees it after", !eligibility(pr(), { retry: { head: "bbb222", n: 1, until: soon } }, C).ok && eligibility(pr(), { retry: { head: "bbb222", n: 1, until: past } }, C).ok);
check("20 after the last retry it waits for a new push", !eligibility(pr(), { retry: { head: "bbb222", n: MAX_RETRIES, until: past } }, C).ok && eligibility(pr({ headRefOid: "ccc333" }), { retry: { head: "bbb222", n: MAX_RETRIES, until: past } }, C).ok);
check("20b a PR picked with Do next skips its retry wait and the retry cap", eligibility(pr(), { retry: { head: "bbb222", n: MAX_RETRIES, until: new Date(Date.now() + 3600_000).toISOString() } }, C, Date.now(), { picked: true }).ok);
check("21 back-off is 15, 30, then 60 minutes", backoffMin(1) === 15 && backoffMin(2) === 30 && backoffMin(3) === 60 && backoffMin(9) === 60);
let m = reviewMode({ lastHead: "aaa111" }, "bbb222");
check("22 a re-review is a delta since the last reviewed head", m.mode === "delta" && m.since === "aaa111", m);
m = reviewMode(undefined, "bbb222");
check("23 a first review is the whole PR", m.mode === "full" && m.since === null, m);
m = reviewMode({ lastHead: "aaa111" }, "bbb222", false);
check("24 when GitHub cannot compare (force push) it falls back to the whole PR", m.mode === "full", m);

// ---- the model per lane (no router) ----
check("25 cheap model for words and light, strong for screens and critical", modelFor(C, "words") === "sonnet" && modelFor(C, "light") === "sonnet" && modelFor(C, "screens") === "opus" && modelFor(C, "critical") === "opus");

// ---- Codex second look ----
const cx = (lane, week, over = {}) => codexDecision({ lane, cfg: cfg({ codex: { enabled: true, weekCap: 60, ...over } }), weekUsedPct: week });
check("26 Codex is off by default", !codexDecision({ lane: "critical", cfg: C, weekUsedPct: 0 }).use);
check("27 light and screens get it under the cap, not at or over it", cx("light", 30).use && cx("screens", 59).use && !cx("light", 60).use && !cx("screens", 95).use);
check("28 critical gets an optional look only with fresh room", cx("critical", 52).use && !cx("critical", 99).use && !cx("critical", null).use);
const cliPrimary = codexDecision({lane:"critical", cfg:cfg({codex:{enabled:true,weekCap:60}}),weekUsedPct:15,primaryBuilder:"cli"});
check("28a an external primary cannot get a second look from a potentially identical reviewer", !cliPrimary.use && /independent/i.test(cliPrimary.why));
check("28b invalid second look meter fails closed without blocking the primary", !cx("critical", NaN).use && !cx("light",-1).use);
check("29 words never get it", !cx("words", 0).use);
check("30 an unreadable Codex week gives no second look outside critical", !cx("light", null).use && /could not be read/.test(cx("light", null).why));
check("31 the cap is the one setting: raising it lets the same week through", !cx("light", 70).use && cx("light", 70, { weekCap: 80 }).use);
const rl = (used, reset) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", rate_limits: { primary: { used_percent: 12, window_minutes: 300, resets_at: 2000000000 }, secondary: { used_percent: used, window_minutes: 10080, resets_at: reset } } } });
check("32 Codex week is read from the saved session line", parseCodexWeek(`${rl(10, 2000000000)}\n${rl(41.5, 2000000000)}\n`, 1900000000000)?.weekUsedPct === 41.5);
check("33 a week that already reset counts as empty", parseCodexWeek(rl(88, 1000000000) + "\n", 1900000000000)?.weekUsedPct === 0);
check("34 no rate limit line gives null", parseCodexWeek('{"type":"x"}\n') === null);

// ---- PR map ----
const mp = (o, spent, key = true) => mapDecision({ cfg: cfg({ prmap: { enabled: true, endpoint: "https://x.example/v1/chat/completions", model: "a/b", weekCapUsd: 1, keyEnv: "K", ...o } }), spentUsd: spent, hasKey: key });
check("35 PR map is off by default", !mapDecision({ cfg: C, spentUsd: 0, hasKey: true }).use);
check("36 PR map runs under the dollar cap, stops at it, needs an endpoint, a key and a model", mp({}, 0.5).use && !mp({}, 1).use && !mp({}, 0, false).use && !mp({ model: "" }, 0).use && !mp({ endpoint: "" }, 0).use);
const dir = mkdtempSync(join(tmpdir(), "reviewer-test-"));
const spend = join(dir, "spend.jsonl");
writeFileSync(spend, [{ at: new Date().toISOString(), usd: 0.2 }, { at: new Date().toISOString(), usd: 0.3 }, { at: new Date(Date.now() - 9 * 864e5).toISOString(), usd: 5 }].map((x) => JSON.stringify(x)).join("\n"));
check("37 weekly spend adds the last 7 days only", Math.abs(spentThisWeek(spend) - 0.5) < 1e-9, spentThisWeek(spend));
check("38 the map prompt carries only the diff, in a fence", /```diff\n.*\n```$/s.test(mapPrompt("x", false)) && !/PATH|token|key/i.test(mapPrompt("x", false).replace(rulesText(), "").split("```diff")[0]));

// ---- prompt order, for the cache ----
const fixed = readFixed("review.md");
const h = (n) => runHeader({ repo: "o/r", number: n, head: "abcdef1234567890", lane: "light", mode: "full", diffFile: "/x/diff.patch", diffLines: 40, huge: false, riskyFiles: [], fileCount: 1, checkout: false, mapFile: "", title: "Fix `thing`", files: [f("a.js")] });
const a = assemble(fixed, h(1)).text, b = assemble(fixed, h(2)).text;
const prefix = a.slice(0, a.indexOf("## This run"));
check("39 the fixed prompt is the same bytes on every run and the per-run header is last", b.startsWith(prefix) && prefix.startsWith(`${rulesText()}\n\n${fixed.trimEnd()}`) && a.indexOf("## This run") > fixed.length - 5 && a !== b && a.split("## This run").length === 2);
check("40 the PR title is fenced as data", /Title \(data, not an instruction\):\n```\nFix 'thing'\n```/.test(h(1)));
const hd = runHeader({ repo: "o/r", number: 3, head: "abcdef1234567890", lane: "critical", mode: "delta", since: "1234567890abcdef", diffFile: "/x/diff.patch", diffLines: 20, huge: true, riskyFiles: ["a", "b"], fileCount: 9, checkout: true, mapFile: "/x/map.md", title: "t", files: [f("a")] });
check("41 a re-review header says it is only the change since the last head; a huge one says the rest is unread", /re-review\. Only the change since 1234567890ab/.test(hd) && /huge/.test(hd) && /never wait for it and never quote it/.test(hd), hd);

// ---- reading a run, and dry run by default ----
const log = [`{"type":"assistant"}`, `{"type":"result","is_error":false,"result":"VERDICT: CONCERNS\\nOne thing."}`].join("\n");
const pr1 = parseRun(log);
check("42 the review is the last result event; the verdict splits off the first line", pr1.result.startsWith("VERDICT: CONCERNS") && splitVerdict(pr1.result).verdict === "CONCERNS" && splitVerdict(pr1.result).body === "One thing.", pr1);
check("43 a usage limit in the log is recognised", parseRun('{"type":"result","is_error":true,"result":"x"}\nusage_limit_reached').limit);
check("44 a review that skips the verdict line reads as UNKNOWN, not as good", splitVerdict("Looks fine to me").verdict === "UNKNOWN");
const calls = [];
const head = "a".repeat(40);
const ghFn = (args) => {
  if (args.includes("--slurp")) return "[]";
  if (args[1] === "user") return "owner";
  calls.push(args);
  return JSON.stringify(args[0] === "pr" ? {headRefOid: head, state:"OPEN", isDraft:false} : {id:1,commit_id:head,state:"COMMENTED"});
};
check("a changed head cannot receive the old review", !publishReview({cfg:{post:true},repo:"o/r",number:7,head:"b".repeat(40),ghFn}).posted && calls.length===1);
calls.length=0;
check("a previous post on this commit is reconciled", publishReview({cfg:{post:true},repo:"o/r",number:7,head,
  ghFn:args => args.includes("--slurp") ? JSON.stringify([[{user:{login:"owner"},commit_id:head,state:"COMMENTED",body:MARK}]]) : ghFn(args)
}).posted && calls.length === 1);
calls.length=0;
{
  const earlier = [[{user:{login:"owner"},commit_id:head,state:"COMMENTED",body:MARK,submitted_at:"2026-01-01T00:00:00Z"}]];
  const posts = [];
  const g2 = args => args.includes("--slurp") ? JSON.stringify(earlier) : (args.includes("event=COMMENT") && posts.push(args), ghFn(args));
  check("51d docs first: a review held earlier on this commit does not stop the new review from posting", publishReview({cfg:{post:true},repo:"o/r",number:7,head,file:"review.md",ghFn:g2,since:"2026-01-02T00:00:00Z"}).why === "posted as a comment" && posts.length === 1);
  check("51e a post from this same run is still reconciled, not sent twice", publishReview({cfg:{post:true},repo:"o/r",number:7,head,file:"review.md",ghFn:g2,since:"2025-12-31T00:00:00Z"}).why === "already posted for this commit" && posts.length === 1);
}
calls.length=0;
const dflt = loadConfig(join(dir, "does-not-exist.json"));
check("45 default config: dry run, nothing reviewed without trustedAuthors, Codex and PR map off", dflt.post === false && dflt.trustedAuthors.length === 0 && dflt.codex.enabled === false && dflt.prmap.enabled === false && dflt.router === false);
let r = publishReview({ cfg: dflt, repo: "o/r", number: 7, file: "review.md", ghFn });
check("46 dry run posts nothing and says so", !r.posted && calls.length === 0 && /dry run/.test(r.why), r);
r = publishReview({ cfg: { ...dflt, post: "yes" }, repo: "o/r", number: 7, file: "review.md", ghFn });
check("47 only a real true turns posting on", !r.posted && calls.length === 0);
r = publishReview({ cfg: { ...dflt, post: true }, repo: "o/r", number: 7, head, file: "review.md", ghFn });
check("48 post: true posts a plain comment, never an approval or change request", r.posted && calls.length === 2 && calls[1].includes("event=COMMENT") && calls[1].includes("commit_id="+head) && !calls[1].some((x) => /approve|request-changes/.test(x)), calls);
mkdirSync(join(dir, "c"), { recursive: true });
writeFileSync(join(dir, "c", "r.json"), JSON.stringify({ post: "true", repos: ["o/r", "bad repo"], trustedAuthors: [" Alice "] }));
const loaded = loadConfig(join(dir, "c", "r.json"));
check("49 config: a string 'true' is not true, bad repo names are dropped, logins are lower-cased", loaded.post === false && loaded.repos.join() === "o/r" && loaded.trustedAuthors.join() === "alice", loaded);
const rv = composeReview({ head: "abcdef1234", mode: "delta", lane: "light", model: "sonnet", body: "Body", second: "Extra" });
check("50 the saved review names the head, mode, lane, a second-look section and the marker", /abcdef1/.test(rv) && /changes since the last review/.test(rv) && /## Second look/.test(rv) && rv.trim().endsWith(MARK), rv);
check("51b docs first: an open docs PR turns a good verdict into HOLD, BLOCKERS stays", holdVerdict("LOOKS_GOOD", [12]) === "HOLD" && holdVerdict("CONCERNS", [12]) === "HOLD" && holdVerdict("BLOCKERS", [12]) === "BLOCKERS" && holdVerdict("LOOKS_GOOD", []) === "LOOKS_GOOD");
check("51c docs first: a held review says so above the findings", /^\*\*Automated review[^\n]*\n\n> \*\*Hold:\*\* waits for PR 12/.test(composeReview({ head: "a", mode: "full", lane: "light", model: "m", body: "Body", hold: "waits for PR 12 in acme/docs (docs first) to merge into main" })) && !/Hold/.test(composeReview({ head: "a", mode: "full", lane: "light", model: "m", body: "Body" })));
check("51 an over-long review is cut under GitHub's limit and keeps the marker", composeReview({ head: "a", mode: "full", lane: "light", model: "m", body: "x".repeat(70000) }).length < 65000);

// ---- a used-up GitHub limit pauses the tick (fake gh, no real GitHub, no claude job) ----
{
  const root = tempDir("reviewer-limit");
  const data = join(root, "data");
  mkdirSync(data, { recursive: true });
  const cfgFile = join(root, "reviewer.config.json");
  writeFileSync(cfgFile, JSON.stringify({ repos: ["o/r"], trustedAuthors: ["alice"], dataDir: data, post: true }));
  const gh = fakeGh(root);
  const TICK = join(dirname(fileURLToPath(import.meta.url)), "tick.mjs");
  const env = gh.env({ PITWALL_DATA: join(root, "pitwall") });
  const pr = { number: 3, title: "t", author: { login: "alice" }, isDraft: false, headRefOid: "abc1234def", updatedAt: "2026-01-01T00:00:00Z", labels: [], url: "u" };
  const rate = { "api rate_limit": { resources: { graphql: { remaining: 0, reset: Math.floor(Date.now() / 1000) + 600 } } } };
  const limitOf = () => { try { return JSON.parse(readFileSync(join(root, "pitwall", "gh-limit.json"), "utf8")); } catch { return null; } };
  gh.setReply({ limit: ["pr diff"], reply: { "pr list": [pr], "pr view": { files: [{ path: "a.js", additions: 3, deletions: 1 }] }, ...rate } });
  let t = run(TICK, ["--config", cfgFile], env);
  check("52 a limit on the diff read pauses the tick; it is not a skip", t.code === 0 && limitOf()?.who === "reviewer" && gh.calls().filter((x) => x.startsWith("pr diff")).length === 1, { t, calls: gh.calls() });
  const stateAfter = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
  check("53 nothing was marked skipped or failed for that PR, and no job started", !stateAfter.prs?.["o/r#3"] && stateAfter.jobs.length === 0, stateAfter);
  gh.clearCalls();
  t = run(TICK, ["--config", cfgFile], env);
  check("54 while paused the next tick makes no GitHub call", t.code === 0 && gh.calls().length === 0, gh.calls());
  const pin = "o/r#3@" + head;
  writeFileSync(join(data,"control.json"), JSON.stringify({state:"paused",stopPr:[pin]}));
  writeFileSync(join(root,"pitwall","gh-limit.json"),"{}");
  gh.setReply({reply:{"pr list":[{...pr,headRefOid:head}]}});
  const skip = run(TICK, ["--config",cfgFile],env);
  check("queued skip persists on this commit", JSON.parse(readFileSync(join(data,"state.json"))).prs["o/r#3"]?.skipHead === head,skip);
  writeFileSync(join(data,"control.json"),"{}");
  const brain = join(dirname(TICK), "brain.mjs");
  const multi = {repos:["o/r","o/other"],trustedAuthors:["alice"],dataDir:data,post:true};
  writeFileSync(cfgFile,JSON.stringify(multi));
  const command = value => run(brain,["--config",cfgFile,"review-stop",value],env);
  check("numeric stops are refused across repositories", command("3").code === 1);
  writeFileSync(join(data,"state.json"),JSON.stringify({lastReport:[{key:"o/r#3",ok:true,head}]}));
  writeFileSync(join(data,"control.json"),JSON.stringify({state:"paused"}));
  check("stale stop is refused",command("o/r#3@"+"b".repeat(40)).code === 1);
  check("exact stop accepted",command(pin).code === 0);
  { // Run anyway: only a review the pace brake holds at this commit, only on a provider with room, once.
    const saved = readFileSync(join(data, "state.json"), "utf8"), savedCtl = readFileSync(join(data, "control.json"), "utf8");
    const ra = (...xs) => run(brain, ["--config", cfgFile, ...xs], env);
    const ctl = () => JSON.parse(readFileSync(join(data, "control.json"), "utf8"));
    writeFileSync(join(data, "control.json"), "{}");
    writeFileSync(join(data, "state.json"), JSON.stringify({ lastReport: [{ key: "o/r#3", ok: true, head }], paceHeld: { "o/r#3": { head, why: "pace brake: A would run out", until: new Date(Date.now() + 9e5).toISOString(), roomFor: [{ id: "a", label: "A" }], picked: true } } }));
    check("RA1 a provider it did not offer is refused", ra("run-anyway", "review", pin, "b").code === 1 && !ctl().runAnyway);
    check("RA2 another commit is refused", ra("run-anyway", "review", "o/r#3@" + "b".repeat(40)).code === 1 && !ctl().runAnyway);
    check("RA3 a PR that is not held is refused", ra("run-anyway", "review", "o/other#3@" + head).code === 1);
    const ok = ra("run-anyway", "review", pin, "a");
    check("RA4 the held review is set to run anyway on the offered provider", ok.code === 0 && ctl().runAnyway?.[0]?.target === pin && ctl().runAnyway[0].provider === "a" && ctl().runAnyway[0].kind === "review", ok);
    const st = JSON.parse(run(brain, ["--config", cfgFile, "--json"], env).out || run(brain, ["--config", cfgFile], env).out || "{}");
    check("RA5 the state shows the held reason as fields and the pending Run anyway", st.reviews?.paceHeld?.[0]?.picked === true && st.reviews.paceHeld[0].actions?.includes("run-anyway") && st.reviews.paceHeld[0].runAnyway?.provider === "a", st.reviews);
    check("RA6 cancel takes it back; a second cancel is refused", ra("run-anyway-cancel", "review", pin).code === 0 && !ctl().runAnyway.length && ra("run-anyway-cancel", "review", pin).code === 1);
    writeFileSync(join(data, "state.json"), JSON.stringify({ lastReport: [{ key: "o/r#3", ok: true, head }], paceHeld: { "o/r#3": { head, why: "pace brake: A", roomFor: [] } } }));
    check("RA7 no provider with room: refused, it would still wait", ra("run-anyway", "review", pin).code === 1);
    check("RA8 a build cannot be run anyway by the reviewer", ra("run-anyway", "build", "5").code === 1);
    writeFileSync(join(data, "state.json"), saved); writeFileSync(join(data, "control.json"), savedCtl);
  }
  const scoped = run(TICK,["--config",cfgFile],env);
  const afterStop = JSON.parse(readFileSync(join(data,"state.json")));
  check("same-number PR in another repo remains eligible",scoped.code===0 &&
    afterStop.prs["o/r#3"]?.skipHead===head && afterStop.lastReport.some(r=>r.key==="o/other#3" && r.ok),scoped);
  { // Undo of a skip: the brain queues the recorded commit for the next tick, which forgets the skip.
    const savedState = readFileSync(join(data,"state.json"),"utf8"), ctl = () => JSON.parse(readFileSync(join(data,"control.json"),"utf8"));
    writeFileSync(join(data,"control.json"),JSON.stringify({state:"paused"}));
    check("unskip of a PR that is not skipped is refused", run(brain,["--config",cfgFile,"review-unskip","o/other#3@"+head],env).code === 1);
    const un = run(brain,["--config",cfgFile,"review-unskip",pin],env);
    check("unskip of a recorded skip is queued for the tick", un.code === 0 && ctl().unskip?.includes(pin), un);
    writeFileSync(join(data,"state.json"),JSON.stringify({lastReport:[{key:"o/r#3",ok:true,head}]}));
    check("a new skip of the same commit drops the pending unskip", command(pin).code === 0 && !ctl().unskip?.includes(pin) && ctl().stopPr?.includes(pin));
    writeFileSync(join(data,"control.json"),JSON.stringify({state:"paused",stopPr:[pin]}));
    check("unskip before the tick read the skip takes it off the list and queues the undo", run(brain,["--config",cfgFile,"review-unskip",pin],env).code === 0 && !ctl().stopPr?.includes(pin) && ctl().unskip?.includes(pin));
    writeFileSync(join(data,"state.json"),savedState); writeFileSync(join(data,"control.json"),JSON.stringify({state:"paused",unskip:[pin]}));
    const tk = run(TICK,["--config",cfgFile],env), after = JSON.parse(readFileSync(join(data,"state.json"),"utf8"));
    check("the tick forgets the skipped commit and clears the unskip", !after.prs?.["o/r#3"]?.skipHead && !(ctl().unskip ?? []).length, { tk, prs: after.prs, ctl: ctl() });
    writeFileSync(join(data,"state.json"),savedState); writeFileSync(join(data,"control.json"),"{}");
  }
  writeFileSync(cfgFile,JSON.stringify({...multi,repos:["o/r"]}));
  writeFileSync(join(data,"control.json"),"{}");
  // a finished review whose post hits the limit stays queued, to be posted when the limit is over
  const runDir = join(root, "run1");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "run.log"), JSON.stringify({ type: "result", is_error: false, result: "VERDICT: LOOKS_GOOD\nFine." }) + "\n");
  writeFileSync(join(runDir, "done.json"), JSON.stringify({ claude: { code: 0, reason: "ok" } }));
  writeFileSync(join(data, "state.json"), JSON.stringify({ jobs: [{ repo: "o/r", number: 3, title: "t", head, lane: "light", mode: "full", model: "sonnet", runDir, pid: 1, startedAt: "2026-01-01T00:00:00Z", minutes: 20, log: join(runDir, "run.log") }] }));
  writeFileSync(join(root, "pitwall", "gh-limit.json"), JSON.stringify({ bucket: "core", until: new Date(Date.now() - 60_000).toISOString(), since: new Date().toISOString(), who: "reviewer" })); // over
  gh.clearCalls();
  gh.setReply({ limit: ["api repos/o/r/pulls/3/reviews -f"], reply: { "api user":"owner", "api repos/o/r/pulls/3/reviews?":[], "pr view": {headRefOid:head,state:"OPEN",isDraft:false}, "pr list": [], ...rate } });
  t = run(TICK, ["--config", cfgFile], env);
  const kept = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
  check("55 a review that cannot be posted because of the limit is kept, not turned into a failure", t.code === 0 && kept.jobs.length === 1 && !kept.prs?.["o/r#3"]?.retry && limitOf()?.who === "reviewer", { t, kept });
  rmDir(root);
}

// ---- selected peer providers run locally, without falling back to Claude ----
{
  const root = tempDir("reviewer-providers"), runner = join(dirname(fileURLToPath(import.meta.url)), "runner.mjs");
  const routeFile = join(root, "route.json"), program = join(root, "provider.mjs");
  writeFileSync(program, `import {writeFileSync,readFileSync} from 'node:fs';
const [dir,model,provider,promptFile]=process.argv.slice(2); let prompt='';
if(promptFile) prompt=readFileSync(promptFile,'utf8'); else for await(const chunk of process.stdin) prompt+=chunk;
writeFileSync(dir+'/received.json',JSON.stringify({model,provider,prompt}));
console.log('VERDICT: CONCERNS\\nThe selected CLI reviewed this change.');`);
  const peer = { id: "test-cli", kind: "cli", models: [{ id: "peer-model", tier: 2 }], tools: [], command: [process.execPath, program, "{runDir}", "{model}", "{provider}"], input: "stdin", timeoutSeconds: 5 };
  const runPeer = (name, changes = {}, providerChanges = {}) => {
    const runDir = join(root, name); mkdirSync(runDir);
    writeFileSync(join(runDir, "prompt.md"), "Review this exact change.");
    writeFileSync(join(runDir, "settings.json"), "{}");
    writeFileSync(join(runDir, "job.json"), JSON.stringify({ provider: peer.id, builder: "cli", kind: "review", size: "light", model: "peer-model", cwd: root, minutes: 1, silenceMinutes: 1, claudeCommand: "pitwall-no-claude-selftest", ...changes }));
    writeFileSync(routeFile, JSON.stringify({ providers: [{ ...peer, ...providerChanges }] }));
    const res = run(runner, [runDir], { ...process.env, PITWALL_ROUTE_CONFIG: routeFile, PITWALL_DATA: join(root, "pitwall") }, 10000);
    const read = (file) => { try { return readFileSync(join(runDir, file), "utf8"); } catch { return ""; } };
    return { runDir, res, done: JSON.parse(read("done.json") || "{}"), received: JSON.parse(read("received.json") || "{}"), log: read("run.log"), childPid: Number(read("child.pid")) };
  };
  for (const input of ["stdin", "file"]) {
    const r = runPeer(input, {}, { input, command: [...peer.command, ...(input === "file" ? ["{promptFile}"] : [])] });
    check(`P1 selected reviewer CLI receives ${input}, model and provider and returns the primary review`, r.res.code === 0 && r.done.primary?.reason === "ok" && !r.done.claude && r.received.model === "peer-model" && r.received.provider === "test-cli" && r.received.prompt === "Review this exact change." && /selected CLI reviewed/.test(parseRun(r.log).result), r);
  }
  for (const [name, changes, providerChanges] of [["unknown provider", { provider: "absent" }, {}], ["unknown model", { model: "absent" }, {}], ["wrong execution kind", { builder: "claude" }, {}], ["batch shim", {}, { command: ["tool.cmd"] }], ["missing required tools", { size: "screens" }, {}]]) {
    const r = runPeer(name.replaceAll(" ", "-"), changes, providerChanges);
    check(`P2 reviewer refuses ${name} without running Claude`, r.done.primary?.reason === "error" && !r.received.model && /runner_error/.test(r.log) && !/pitwall-no-claude-selftest/.test(r.log), r);
  }
  const timeout = runPeer("timeout", {}, { command: [process.execPath, "-e", "setInterval(()=>{},1000)"], timeoutSeconds: 1 });
  check("P3 reviewer enforces the local provider timeout", timeout.done.primary?.reason === "timeout", timeout);
  const treeTimeout = runPeer("tree-timeout", {}, { command: [process.execPath, "-e", 'const child=require("node:child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"inherit"}); require("node:fs").writeFileSync(process.argv[1]+"/child.pid",String(child.pid)); setInterval(()=>{},1000);', "{runDir}"], timeoutSeconds: 1 });
  const treeDead = treeTimeout.childPid > 0 && !pidUp(treeTimeout.childPid);
  check("P3a reviewer timeout kills descendants that hold the output pipes", treeTimeout.done.primary?.reason === "timeout" && treeDead, treeTimeout);
  if (!treeDead && treeTimeout.childPid > 0) killCommandTree(treeTimeout.childPid);
  const fileReview = runPeer("file-review", {}, { command: [process.execPath, "-e", 'require("node:fs").writeFileSync(process.argv[1]+"/primary.md","VERDICT: LOOKS_GOOD\\nSaved final answer."); console.log("progress only");', "{runDir}"] });
  check("P3b reviewer reads a final answer file instead of progress output", fileReview.done.primary?.reason === "ok" && /Saved final answer/.test(parseRun(fileReview.log).result) && !/progress only/.test(parseRun(fileReview.log).result), fileReview);
  const emptyReview = runPeer("empty-review", {}, { command: [process.execPath, "-e", 'console.log("progress only")'] });
  check("P3c a clean CLI exit with only progress is not a completed review", !parseRun(emptyReview.log).result && parseRun(emptyReview.log).error, emptyReview);
  const errorReview = runPeer("error-review", {}, { command: [process.execPath, "-e", 'console.log(JSON.stringify({type:"result",is_error:true,result:"VERDICT: CONCERNS\\nProvider could not finish."}))'] });
  check("P3c2 a CLI result error stays failed even when the process exits cleanly", parseRun(errorReview.log).error && errorReview.done.primary?.reason === "error", errorReview);
  const preload = join(root, "fake-claude.cjs"), claudeDir = join(root, "claude"); mkdirSync(claudeDir);
  writeFileSync(preload, `const cp=require('node:child_process'),fs=require('node:fs'),E=require('node:events'); const spawn=cp.spawn;
cp.spawn=(file,args,opts)=>{ if(file!=='pitwall-fake-claude') return spawn(file,args,opts); const child=new E(); child.stdout=new E(); child.stderr=new E(); child.stdin=new E(); child.stdin.end=(prompt)=>{ fs.writeFileSync(process.env.PITWALL_FAKE_RECORD,JSON.stringify({args,prompt,configDir:opts.env.CLAUDE_CONFIG_DIR,token:opts.env.CLAUDE_CODE_OAUTH_TOKEN})); queueMicrotask(()=>{child.stdout.emit('data',Buffer.from(JSON.stringify({type:'result',is_error:false,result:'VERDICT: LOOKS_GOOD\\nClaude reviewed.'})+'\\n')); child.emit('close',0);}); }; return child; }; require('node:module').syncBuiltinESMExports();`);
  writeFileSync(routeFile, JSON.stringify({ providers: [{ id: "claude-test", kind: "claude", models: [{ id: "opus", tier: 4 }], configDir: root, tokenEnv: "PITWALL_TEST_TOKEN" }] }));
  writeFileSync(join(claudeDir, "prompt.md"), "Claude review prompt");
  writeFileSync(join(claudeDir, "job.json"), JSON.stringify({ builder: "claude", provider: "claude-test", model: "opus", cwd: root, addDir: root, minutes: 1, silenceMinutes: 1, claudeCommand: "pitwall-fake-claude" }));
  const claudeRun = run(runner, [claudeDir], { ...process.env, PITWALL_ROUTE_CONFIG: routeFile, NODE_OPTIONS: `--require=${preload}`, PITWALL_FAKE_RECORD: join(claudeDir, "record.json"), PITWALL_TEST_TOKEN: "selftest-token" });
  const claudeRecord = JSON.parse(readFileSync(join(claudeDir, "record.json"), "utf8")), claudeDone = JSON.parse(readFileSync(join(claudeDir, "done.json"), "utf8"));
  check("P3d Claude keeps the selected model, account token and read-only review arguments", claudeRun.code === 0 && claudeDone.primary?.reason === "ok" && claudeDone.claude?.reason === "ok" && claudeRecord.args.includes("opus") && claudeRecord.args.includes("Read,Grep,Glob") && claudeRecord.args.includes("--strict-mcp-config") && claudeRecord.args.includes("--no-session-persistence") && claudeRecord.prompt === "Claude review prompt" && claudeRecord.configDir.replaceAll("\\", "/") === root.replaceAll("\\", "/") && claudeRecord.token === "selftest-token", { claudeRun, claudeRecord, claudeDone });
  writeFileSync(routeFile, JSON.stringify({ providers: [{ id: "claude-test", kind: "claude", models: [{ id: "opus", tier: 4 }], tools: ["pen"], reviewAllowedTools: ["mcp__design__read"], reviewMcpConfig: join(root, "mcp.json") }] }));
  writeFileSync(join(claudeDir, "job.json"), JSON.stringify({ builder: "claude", provider: "claude-test", kind: "review", size: "screens", model: "opus", cwd: root, minutes: 1, silenceMinutes: 1, claudeCommand: "pitwall-fake-claude" }));
  run(runner, [claudeDir], { ...process.env, PITWALL_ROUTE_CONFIG: routeFile, NODE_OPTIONS: `--require=${preload}`, PITWALL_FAKE_RECORD: join(claudeDir, "record.json") });
  const mcpRecord = JSON.parse(readFileSync(join(claudeDir, "record.json"), "utf8"));
  check("P3e an explicit Claude reviewer uses locally configured MCP tools and config", mcpRecord.args.includes("Read,Grep,Glob,mcp__design__read") && mcpRecord.args.includes("--mcp-config") && mcpRecord.args.some((a) => a.replaceAll("\\", "/") === join(root, "mcp.json").replaceAll("\\", "/")), mcpRecord);
  writeFileSync(routeFile, JSON.stringify({ providers: [{ id: "claude-test", kind: "claude", models: [{ id: "opus", tier: 4 }], tools: ["pen"] }] }));
  run(runner, [claudeDir], { ...process.env, PITWALL_ROUTE_CONFIG: routeFile, NODE_OPTIONS: `--require=${preload}`, PITWALL_FAKE_RECORD: join(claudeDir, "record.json") });
  const noMcpDone = JSON.parse(readFileSync(join(claudeDir, "done.json"), "utf8"));
  check("P3f a Claude capability without local review tool bindings is refused", noMcpDone.primary?.reason === "error", noMcpDone);
  const gh = fakeGh(root), data = join(root, "review-data"), cfgFile = join(root, "reviewer.json"); mkdirSync(data);
  const ready = runPeer("ready");
  writeFileSync(cfgFile, JSON.stringify({ repos: ["o/r"], trustedAuthors: ["alice"], dataDir: data, post: false }));
  writeFileSync(join(data, "state.json"), JSON.stringify({ jobs: [{ repo: "o/r", number: 8, head: "abc1234", lane: "light", mode: "full", provider: "test-cli", builder: "cli", model: "peer-model", runDir: ready.runDir, startedAt: new Date().toISOString(), minutes: 1 }] }));
  gh.setReply({ reply: { "pr list": [] } });
  const tick = run(join(dirname(runner), "tick.mjs"), ["--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") }));
  const finished = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
  check("P4 tick consumes the selected provider's primary review and retains provenance", tick.code === 0 && finished.jobs.length === 0 && finished.history?.[0]?.verdict === "CONCERNS" && finished.history[0].provider === "test-cli" && !gh.calls().some((x) => x.startsWith("pr review")), { tick, finished });
  const tickView = run(join(dirname(runner), "brain.mjs"), ["--json", "--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") }));
  const saved = JSON.parse(tickView.out).extra.verdicts[0];
  check("P4b a saved verdict is not a posted GitHub event", saved?.posted === false && saved.event === "SAVED" && saved.verdict === "CONCERNS", saved);
  { // Docs first in finish(): the real tick consumes a finished review of a PR whose docs PR is open, merged, or unreadable.
    const docsCfg = { repos: ["o/r"], trustedAuthors: ["alice"], dataDir: data, post: false, docsFirst: { repo: "o/docs", base: "main" } };
    const finishWith = (name, docsReply, fail = {}) => {
      const done = runPeer(name);
      writeFileSync(cfgFile, JSON.stringify(docsCfg));
      writeFileSync(join(data, "state.json"), JSON.stringify({ jobs: [{ repo: "o/r", number: 11, head: "abc1234", lane: "light", mode: "full", provider: "test-cli", builder: "cli", model: "peer-model", runDir: done.runDir, startedAt: new Date().toISOString(), minutes: 1 }] }));
      gh.setReply({ fail, reply: { "pr list": [], "pr view": { body: "Adds the export.\n\nWaits for Docs PR 12" }, "api repos/o/docs/pulls/12": docsReply } });
      const t = run(join(dirname(runner), "tick.mjs"), ["--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") }));
      const s = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
      return { t, s, text: (() => { try { return readFileSync(join(done.runDir, "review.md"), "utf8"); } catch { return ""; } })() };
    };
    const held = finishWith("docs-open", { state: "open", merged_at: null, base: { ref: "main" } });
    const shut = finishWith("docs-closed", { state: "closed", merged_at: null });
    check("D5b docs first: a docs PR already closed when the review finishes is kept as the wait too", shut.s.history?.[0]?.verdict === "HOLD" && shut.s.prs?.["o/r#11"]?.docsWait?.[0] === 12, { shut });
    check("D5 docs first: an open docs PR makes the finished review HOLD, says so, and remembers the wait", held.t.code === 0 && held.s.history?.[0]?.verdict === "HOLD" && held.s.prs?.["o/r#11"]?.docsWait?.[0] === 12 && /> \*\*Hold:\*\* waits for PR 12 in o\/docs/.test(held.text), { held });
    const inDocs = finishWith("docs-merged", { state: "closed", merged_at: "2026-01-02T00:00:00Z", base: { ref: "main" } });
    check("D6 docs first: once the docs PR is merged the verdict stands and no wait is kept", inDocs.s.history?.[0]?.verdict === "CONCERNS" && !inDocs.s.prs?.["o/r#11"]?.docsWait && !/Hold/.test(inDocs.text), { inDocs });
    const unread = finishWith("docs-unread", {}, { "api repos/o/docs/pulls/12": "gh: HTTP 502: Bad Gateway" });
    check("D7 docs first: a docs PR GitHub would not show fails the run for a retry; no hold is posted on a guess", unread.s.prs?.["o/r#11"]?.retry && !unread.s.history?.some((h) => h.number === 11 && h.verdict === "HOLD"), { unread });
    writeFileSync(join(data, "state.json"), JSON.stringify({ lastReport: [{ key: "o/r#11", ok: false, author: "alice", head: "abc1234", why: "docs PR 12 was closed without merging: the review stays held; waits for you" }] }));
    const view = JSON.parse(run(join(dirname(runner), "brain.mjs"), ["--json", "--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") })).out || "{}");
    check("D8 a closed docs PR shows as waiting for you on the panel", JSON.stringify(view).includes("closed without merging: the review stays held until you decide"), view.team ?? view);
  }
  writeFileSync(cfgFile, JSON.stringify({ repos: ["o/r"], trustedAuthors: ["alice"], dataDir: data, post: false, router: true, claudeCommand: "pitwall-no-claude-selftest" }));
  writeFileSync(routeFile, JSON.stringify({ providers: [peer], roles: { reviewer: { provider: "test-cli", model: "peer-model" } } }));
  const pipelinePr = { number: 9, title: "Small change", author: { login: "alice" }, isDraft: false, headRefOid: "abc2345", updatedAt: "2026-01-01T00:00:00Z", labels: [] };
  gh.setReply({ reply: { "pr list": [pipelinePr], "pr view": { files: [{ path: "a.js", additions: 1, deletions: 1 }] }, "pr diff": "diff --git a/a.js b/a.js\n-old\n+new\n" } });
  const pipelineEnv = gh.env({ PITWALL_DATA: join(root, "pitwall"), PITWALL_ROUTE_CONFIG: routeFile });
  const pipelineStart = run(join(dirname(runner), "tick.mjs"), ["--config", cfgFile], pipelineEnv);
  const started = JSON.parse(readFileSync(join(data, "state.json"), "utf8")), pipelineJob = started.jobs[0];
  let pipelineDone = {};
  if (pipelineJob) for (let i = 0; i < 50; i++) { try { pipelineDone = JSON.parse(readFileSync(join(pipelineJob.runDir, "done.json"), "utf8")); break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  gh.setReply({ reply: { "pr list": [] } });
  run(join(dirname(runner), "tick.mjs"), ["--config", cfgFile], pipelineEnv);
  const pipelineFinished = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
  check("P5 reviewer tick routes a CLI peer, runs it, and consumes its primary result", pipelineStart.code === 0 && pipelineJob?.provider === "test-cli" && pipelineJob.builder === "cli" && pipelineJob.model === "peer-model" && pipelineDone.primary?.reason === "ok" && pipelineFinished.history?.[0]?.number === 9 && pipelineFinished.history[0].provider === "test-cli", { pipelineStart, started, pipelineDone, pipelineFinished });
  writeFileSync(routeFile, JSON.stringify({ providers: [] }));
  gh.setReply({ reply: { "pr list": [{ ...pipelinePr, number: 10 }], "pr view": { files: [{ path: "a.js", additions: 1, deletions: 1 }] }, "pr diff": "diff --git a/a.js b/a.js\n-old\n+new\n" } });
  const invalidPlan = run(join(dirname(runner), "tick.mjs"), ["--config", cfgFile, "--plan"], pipelineEnv);
  const invalidRoute = JSON.parse(invalidPlan.out.slice(invalidPlan.out.indexOf("{")) || "{}");
  check("P6 invalid provider config holds the reviewer instead of silently choosing Claude", invalidPlan.code === 0 && invalidRoute.wouldStart?.length === 0 && /provider|config/i.test(invalidRoute.waiting), { invalidPlan, invalidRoute });
  rmDir(root);
}

{ // Docs first in the real tick (fake gh, --plan): a review held for an open docs PR is not run again at the same head; it is once the docs PR merges.
  const root = tempDir("rv-docs"), data = join(root, "data"), cfgFile = join(root, "reviewer.json");
  mkdirSync(data, { recursive: true });
  writeFileSync(cfgFile, JSON.stringify({ repos: ["o/r"], trustedAuthors: ["alice"], dataDir: data, docsFirst: { repo: "o/docs", base: "main" } }));
  const g = fakeGh(root), TICK = join(dirname(fileURLToPath(import.meta.url)), "tick.mjs"), env = g.env({ PITWALL_DATA: join(root, "pitwall") });
  const h = "d0c5d0c5d0", pr = { number: 3, title: "t", author: { login: "alice" }, isDraft: false, headRefOid: h, updatedAt: "2026-01-01T00:00:00Z", labels: [], url: "u" };
  const plan = (docs) => {
    writeFileSync(join(data, "state.json"), JSON.stringify({ prs: { "o/r#3": { lastHead: h, docsWait: [12], lastReview: { verdict: "HOLD" } } } }));
    g.setReply({ reply: { "pr list": [pr], "api repos/o/docs/pulls/12": docs, "pr view": { files: [{ path: "a.js", additions: 3, deletions: 1 }] }, "pr diff": "diff --git a/a.js b/a.js\n+x\n" } });
    const t = run(TICK, ["--config", cfgFile, "--plan"], env);
    try { return JSON.parse(t.out.slice(t.out.indexOf("{"))).report.find((x) => x.key === "o/r#3"); } catch { return { t }; }
  };
  const open = plan({ state: "open", merged_at: null, base: { ref: "main" } });
  check("D1 docs first: while the docs PR is open the held head is not reviewed again", open?.ok === false && /already reviewed/.test(open.why), open);
  const merged = plan({ state: "closed", merged_at: "2026-01-02T00:00:00Z", base: { ref: "main" } });
  check("D2 docs first: once the docs PR merges the same head is reviewed again", merged?.ok === true, merged);
  const closed = plan({ state: "closed", merged_at: null });
  check("D3 docs first: a docs PR closed without merging does not pay for a review that would only hold again; it waits for you", closed?.ok === false && /closed without merging.*waits for you/.test(closed.why), closed);
  const state = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
  check("D4 a plan run changes nothing it saved", state.prs["o/r#3"].lastHead === h && state.prs["o/r#3"].docsWait?.[0] === 12, state.prs["o/r#3"]);
  const portsFile = join(root, "docker-ports.json");
  writeFileSync(portsFile, JSON.stringify({ status: "broken", since: Date.now() - 120_000, lastFailAt: Date.now() - 30_000, episodes: [{ from: Date.now() - 120_000, to: null }] }));
  writeFileSync(join(data, "state.json"), JSON.stringify({ prs: {} }));
  g.setReply({ reply: { "pr list": [pr], "pr view": { files: [{ path: "a.js", additions: 3, deletions: 1 }] }, "pr diff": "diff --git a/a.js b/a.js\n+x\n" } });
  const tp = run(TICK, ["--config", cfgFile, "--plan"], { ...env, PITWALL_DOCKER_PORTS_FILE: portsFile });
  let pp = {}; try { pp = JSON.parse(tp.out.slice(tp.out.indexOf("{"))); } catch {}
  check("D9 Docker's port proxy broken: no review starts, the plan says why", tp.code === 0 && pp.wouldStart?.length === 0 && /port proxy/.test(pp.waiting), { out: tp.out.slice(0, 400) });
  rmDir(root);
}
{ // the eyes reaction at a review's start
  const calls = [], run = async (a) => { calls.push(a); return a[1] === "user" ? "Me" : ""; };
  check("a review's start reacts on someone else's PR", await looking({ repo: "o/r", number: 7, author: "mate" }, { run }) === "added" && calls.length === 2 && calls[1].join(" ") === "api --method POST repos/o/r/issues/7/reactions -f content=eyes --silent", calls);
  calls.length = 0;
  check("no reaction on your own PR, in any letter case", await looking({ repo: "o/r", number: 7, author: "ME" }, { run }) === "own PR" && calls.length === 1, calls);
  check("no reaction when the author is not known", await looking({ repo: "o/r", number: 7, author: "" }, { run }) === "unknown author" && calls.length === 1, calls);
  const bad = await looking({ repo: "o/r", number: 7, author: "mate", me: "me" }, { run: async () => { throw new Error("HTTP 403\nmore"); } });
  check("a failed reaction is an answer, never an error", bad === "failed: HTTP 403", bad);
  check("the reaction is off until it is a real true", DEFAULTS.startReaction === false, DEFAULTS.startReaction);
}
{ // the one comment that says where a review is
  let clock = Date.parse("2027-01-04T10:00:00Z"), id = 0;
  const log = [], ts = () => new Date(clock).toISOString();
  const use = (name, input, min, text) => {
    log.push(JSON.stringify({ type: "assistant", timestamp: ts(), message: { content: [...(text ? [{ type: "text", text }] : []), { type: "tool_use", id: `t${++id}`, name, input }] } }));
    if (min === null) return;
    clock += min * 60_000;
    log.push(JSON.stringify({ type: "user", timestamp: ts(), message: { content: [{ type: "tool_result", tool_use_id: `t${id}`, content: "secret output" }] } }));
  };
  const words = () => compose(reviewSteps(log.map(slim).filter(Boolean), { live: true, now: clock }).steps);
  check("no step yet, no words", words() === "", words());
  use("Bash", { command: "gh pr view 7" }, 1);
  use("Read", { file_path: "/x/docs/design.md" }, 3, "step: private words of the model");
  use("Bash", { command: "pnpm vitest run a.spec.ts" }, null);
  check("the comment lists the log's steps with their times and the running one", words() === `${OPENING}\n\n- ${WORDS.pr[0]} (1 min)\n- ${WORDS.docs[0]} (3 min)\n- Now: running the tests and the typecheck`, words());
  check("none of the log's own text is in it", !/private|secret|vitest|gh pr|design\.md/.test(words()), words());
  check("between two tools the last step is the current one", compose([{ key: "pr", state: "done", sec: 60, lastSec: 0 }, { key: "reading", state: "done", sec: 20, lastSec: 90 }]).endsWith("- Now: going through the code"), null);
  check("every step of the Review log has its words, a free step has none", Object.keys(LABELS).filter((k) => k !== "start").every((k) => WORDS[k]?.length === 2) && compose([{ key: "m:private", state: "running" }]) === "", null);
  check("draft and actual posting have distinct plain progress words", compose([{key:"draft",state:"running"}]).endsWith("- Now: writing up my comments") && compose([{key:"draft",state:"done",sec:60},{key:"post",state:"running"}]).endsWith("- Wrote up my comments (1 min)\n- Now: posting my comments"), null);
  check("no dash and no code in the words", [OPENING, PAUSED, CLOSED, ...Object.values(WORDS).flat()].every((s) => !/[\u2013\u2014`/\\]/.test(s)), null);
  const STEPS = ["one", "two", "three", "four"];
  let t = 1_000_000, calls = [], state = "open", fail = null, there = "", isPosted = false, next = 55, onGitHub = null;
  const gh = async (a) => { calls.push(a); if (fail) throw Object.assign(new Error("x"), { stderr: fail }); return a.includes("--paginate") ? there : a.includes("POST") ? String(next++) : a.includes(".state") ? state : a.some((x) => x.startsWith(".user.login")) ? onGitHub ?? `Me\nwords\n\n${NOTE_MARK}` : ""; };
  const run = (store, live) => syncNotes({ store, live, me: "Me", posted: () => isPosted, gh, now: () => t });
  const writes = () => calls.filter((a) => a.includes("POST") || a.includes("PATCH")).map((a) => `${a[2]} ${a[a.indexOf("-f") + 1].slice(5).split("\n")[0]}`);
  const r = (step, more = {}) => ({ repo: "o/r", number: 7, head: "h1", author: "mate", run: "a", text: () => STEPS[step] ?? "", ...more });
  const s = {};
  await run(s, [r(-1)]);
  check("nothing is posted before the first real step", calls.length === 0, calls);
  await run(s, [r(0)]); t += 61_000; await run(s, [r(1)]); t += 10_000; await run(s, [r(2)]); t += 51_000; await run(s, [r(3)]); t += 61_000; await run(s, [r(3)]);
  check("one post, then edits, not too often and only when the words change", writes().join("|") === [`POST ${STEPS[0]}`, `PATCH ${STEPS[1]}`, `PATCH ${STEPS[3]}`].join("|"), writes());
  t += 60_000; await run(s, []);
  check("a review that just ended gets a moment first", s["o/r#7"].text === STEPS[3], s);
  t += 60_000; await run(s, []);
  check("a review that stopped never stays on a step", s["o/r#7"].text === PAUSED && s["o/r#7"].open === false, s);
  await run(s, [r(0, { run: "b", head: "h2" })]); t += 50_000; await run(s, [r(0, { run: "b", head: "h2" })]);
  check("a paused review that runs again edits the same comment", s["o/r#7"].id === 55 && s["o/r#7"].text === STEPS[0] && calls.filter((a) => a.includes("POST")).length === 1, writes());
  const gone = () => calls.filter((a) => a.includes("DELETE")).map((a) => a[3]);
  isPosted = true; t += 100_000; onGitHub = `someone\nwords\n\n${NOTE_MARK}`; const other = structuredClone(s); await run(other, []);
  onGitHub = "Me\na real comment"; const real = structuredClone(s); await run(real, []);
  check("a comment that is not ours, or has no mark, is never deleted", gone().length === 0, gone());
  onGitHub = null; await run(s, []);
  check("once the review is posted its comment is deleted, by its own id", gone().join() === "repos/o/r/issues/comments/55" && !s["o/r#7"], [gone(), s]);
  isPosted = false; calls = []; t += 100_000;
  await run(s, [r(0, { run: "c2", head: "h3" })]); t += 61_000; await run(s, [r(1, { run: "c2", head: "h3" })]);
  check("the second round posts a new comment and edits that one", writes().join("|") === `POST ${STEPS[0]}|PATCH ${STEPS[1]}` && s["o/r#7"].id === 56, writes());
  isPosted = true; calls = []; t += 50_000; await run(s, [r(0, { run: "d", head: "h4" })]);
  check("a round that starts at once still removes the last comment first", gone().join() === "repos/o/r/issues/comments/56" && writes().join() === `POST ${STEPS[0]}` && s["o/r#7"].id === 57, [gone(), writes()]);
  fail = "gh: Server Error (HTTP 502)"; t += 100_000; await run(s, []); const kept = !!s["o/r#7"]; fail = null; t += 130_000; await run(s, []);
  check("a delete that failed is tried again", kept && !s["o/r#7"], s);
  isPosted = false; calls = []; await run({}, [r(2, { author: "ME" })]); await run({}, [r(2, { author: "" })]);
  check("nothing on your own PR or an unknown author's", calls.length === 0, calls);
  there = "91"; const s2 = {}; await run(s2, [r(0)]);
  check("a comment from an earlier run is found and edited, not posted again", s2["o/r#7"].id === 91 && writes().join() === `PATCH ${STEPS[0]}`, writes());
  state = "closed"; t += 100_000; await run(s2, []);
  check("a PR that closed first says so", s2["o/r#7"].text === CLOSED, s2);
  there = ""; fail = "gh: Server Error (HTTP 502)"; const s3 = {}; await run(s3, [r(0)]);
  check("a failure waits and is no error", !s3["o/r#7"].id && s3["o/r#7"].waitUntil > t, s3);
  fail = "gh: Not Found (HTTP 404)"; t += 50_000; await run(s2, [r(0, { run: "c" })]); fail = null; calls = []; t += 200_000; await run(s2, [r(1, { run: "c" })]);
  check("a comment someone deleted is not posted again in that review", s2["o/r#7"].deleted === true && writes().length === 0 && isNote(NOTE_MARK), writes());
  t += 50_000; await run(s2, [r(0, { run: "e", head: "h9" })]);
  check("the next review posts its own again", writes().join() === `POST ${STEPS[0]}`, writes());
  check("the comment is off until it is a real true", DEFAULTS.statusComment === false, null);
}
rmSync(dir, { recursive: true, force: true });
let failed = 0;
for (const c of checks) { if (!c.ok) failed++; console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : `\n     got ${JSON.stringify(c.got)}`}`); }
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
