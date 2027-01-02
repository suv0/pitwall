// Page text rules that a regression would silently break (Truth pass, 14 Dec).
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";
const page = readFileSync(new URL("./index.html", import.meta.url), "utf8");
// One time formatter: times go through when()/hm() in the panel's zone, never the browser's locale or zone.
assert.equal(/toLocale(Time|Date)String\(|toLocaleString\(\s*(undefined|\[\])\s*,\s*\{[^}]*(hour|month)/.test(page), false, "a time is formatted with the browser locale; use when() or hm()");
// A paused builder must say what it does to merges, and Codex must not claim a fixed "available".
assert.ok(page.includes("Merges stop too."), "the paused builder help says merges stop");
assert.equal(page.includes("Available for eligible tasks."), false, "Codex status comes from its meter");
assert.equal(page.includes("reached its weekly target"), false, "100% reads as used up, not a target");
// Seats and providers (q1-q3): no OpenRouter card, a seat never draws a meter, a fixed pick says it is yours.
assert.equal(/openrouter/i.test(page), false, "OpenRouter is no longer built into the page");
assert.ok(page.includes("No usage meter: this provider does not report usage"), "a seat card says it has no meter");
const seatFn = page.slice(page.indexOf("function seatBody"), page.indexOf("// Seat credits (core/seat-credits.mjs)"));
assert.ok(seatFn.length > 100 && !/lbar\(|class="track"/.test(seatFn), "a seat draws no usage bar of its own (its row on Accounts has the one bar)");
assert.ok(seatFn.includes("s.credits ? seatCredits(s) :"), "only a seat with a credit allowance gets the credits bar");
const crFn = page.slice(page.indexOf("function seatCredits"), page.indexOf("// Pitwall a1:"));
assert.ok(/Estimate/.test(crFn) && /data-seatcr/.test(crFn), "the credits bar says it is an estimate and can be corrected");
assert.ok(page.includes("Your pick: "), "a fixed pick is named as the user's pick");
// Reviewer scorecard (2.30): hidden without a scorecard, a 7/30-day switch, the verdict line and the shadow comparison.
const scoreFn = page.slice(page.indexOf("function scorecardView"), page.indexOf("const acctName = (k) =>"));
assert.ok(/card\.hidden = !sc/.test(scoreFn) && /data-scorewin/.test(scoreFn) && /v\.text/.test(scoreFn) && /Second review comparison/.test(scoreFn), "the scorecard card shows the verdict and the shadow comparison");
// Everywhere, Overview and Reviews (e1-e7, o1, o4, r4-r7).
const between = (a, b) => page.slice(page.indexOf(a), page.indexOf(b, page.indexOf(a)));
// e2: Stop all sits in the small menu next to Pause all, not in the header row itself.
assert.ok(/<details class="ctlmore" id="ctlMore"[^]*?id="bStopAll"[^]*?<\/details>/.test(between('<div class="ctl">', '<div id="toast"')), "Stop all is in the ⋯ menu");
// e5: one name per page, in the menu, the phone tab and the page heading.
const PAGES = vm.runInNewContext("(" + /const PAGES = (\{[^;]*\});/.exec(page)[1] + ")");
for (const m of page.matchAll(/data-p="([\w-]+)"[^>]*>(?:(?!<\/a>)[^])*?<span class="full">([^<]+)<\/span><span class="short">([^<]+)<\/span>/g)) {
  assert.ok(m[3].length>0 && m[3].length<=12, `the phone tab of ${m[1]} has a short readable label`);
  assert.equal(PAGES[m[1]], m[2], `the heading of ${m[1]} uses the menu name`);
}
// Plain states (28 Dec 2026): a part's words never contradict its switch or its neighbour.
{
  const { partSay, diskSay, byHand } = vm.runInNewContext(between("// Plain states (28 Dec 2026)", "// End of plain states") + "\n({ partSay, diskSay, byHand })", { when: (t) => "at " + t, plural: (n, a, b = a + "s") => `${n} ${n === 1 ? a : b}` });
  const st = (o) => ({ control: { reviews: { state: "on" }, builder: { state: "on" }, base: { state: "paused", since: "T1" } }, watcher: { prs: [{ status: "active" }, { status: "waiting" }] }, builder: { enabled: true }, modes: {}, base: { status: "unknown" }, ...o });
  assert.equal(partSay("reviews", st()).line, "1 running, 1 queued, 0 held.");
  // A paused test copy says that reviews go on, and what turning it on does; "unknown" is never shown.
  assert.equal(partSay("base", st()).line, "Paused since at T1, with its switch. It is not rebuilt for new code. Reviews still run, with the last copy.");
  assert.match(partSay("base", st()).press, /rebuilt for new code again/);
  const quiet = st({ watcher: { prs: [{ status: "waiting" }, { status: "waiting" }] } }); quiet.control.reviews = { state: "paused", why: "disk full." };
  assert.match(partSay("base", quiet).line, /Reviews are off too/);
  assert.equal(partSay("reviews", quiet).line, "Paused: disk full. Nothing new starts. None is running, 2 queued, 0 held.");
  quiet.watcher.prs[0].status = "active";
  assert.match(partSay("reviews", quiet).line, /1 still finishes, 1 queued, 0 held/); assert.match(partSay("base", quiet).line, /Reviews are off too.*the ones that run now finish with the last copy/);
  // The switch says On while the brain's own setting is off: never On, never idle.
  assert.equal(partSay("builder", st({ builder: { enabled: false } })).word, "Not working");
  assert.equal(partSay("builder", st({ builder: {} })).word, "On", "a brain that does not send enabled is not called broken");
  const limited = st({ builder: { enabled: false } }); limited.control.builder.quotaLimited = true; assert.equal(partSay("builder", limited).word, "On");
  assert.match(partSay("builder", st({ modes: { builder: { mode: "selective", picks: [{ state: "next" }, { state: "done" }] } } })).line, /New builds start only from your picks: 1 pick open/);
  assert.match(partSay("builder", st({ modes: { builder: { mode: "selective", picks: [], also: { line: "Your requests start too." } } } })).line, /0 picks open\. Your requests start too\./);
  const meter = st(); meter.control.builder = { state: "paused", by: "meter" }; assert.equal(partSay("builder", meter).press, ""); assert.match(partSay("builder", meter).line, /no account has room/);
  assert.equal(partSay("docker", st()), null);
  // Reviews by hand: who asks you first, latest first; running, picked and handled PRs are told apart; without open the waiting list is used.
  const o = (n, x) => ({ repo: "a/b", n, createdAt: `2026-12-${10 + n}T00:00:00Z`, requested: false, ...x });
  const hs = st({ modes: { reviews: { mode: "selective", picks: [{ n: 6, repo: "a/b", state: "next" }, { n: 2, repo: "a/b", state: "done" }] } }, watcher: { prs: [{ repo: "a/b", n: 5, status: "active" }] }, reviewCatalog: { open: [o(1, { requested: true }), o(2, { assigned: true }), o(3), o(4, { requested: true, handled: true }), o(5, { requested: true }), o(6, { requested: true })] } });
  assert.equal(byHand(hs).asked.map((p) => p.n).join(), "4,1"); assert.equal(byHand(hs).other.map((p) => p.n).join(), "3,2");
  assert.equal(partSay("reviews", hs).line, "1 running. Only what you start by hand is reviewed. 2 PRs ask for your review.");
  assert.equal(partSay("reviews", hs).word,"Manual","manual selection is not automatic On"); assert.equal(partSay("builder", st({modes:{builder:{mode:"selective",picks:[]}}})).word,"Manual");
  assert.equal(byHand(st({ watcher: { prs: [{ n: 8, status: "active" }, { n: 9, status: "waiting" }] } })).asked.map((p) => p.n).join(), "9");
  assert.ok(page.includes("Waiting for your review") && page.includes("Review this one now"), "the list and its one button");
  // Disk: nothing without the field; what came back; when new jobs wait.
  assert.equal(diskSay(undefined), null); assert.equal(diskSay({ free: null }), null);
  const d = diskSay({ free: 16.24, limits: { tight: 15, stop: 5 }, history: [{ at: "T1", what: "old cache", gb: 1 }, { at: "T2", what: "build cache", gb: 12.34 }, { at: "T2", what: "download cache", gb: 0.52 }] });
  assert.equal(d.tone, "ok"); assert.equal(d.free, "16 GB free"); assert.equal(d.cleared, "Last cleared at T2: build cache (12 GB came back), download cache (0.5 GB came back)."); assert.match(d.jobs, /wait when less than 5 GB/);
  const low = diskSay({ free: 3.2, limits: { tight: 15, stop: 5 }, history: [{ at: "2026-12-28T00:00:00Z", what: "docker", error: "busy" }] });
  assert.equal(low.tone, "bad"); assert.match(low.jobs, /^New jobs wait/); assert.equal(low.cleared, "Nothing cleared yet."); assert.equal(low.failed, "Could not clear docker: busy");
  assert.ok(!/"Review base"|Selective, \$|slot`\)\} free/.test(page), "the old names are gone");
}
// e7: one way to write a PR or an issue.
const refs = vm.runInNewContext(between("const repoShort", "// Who opened it") + "\n({ refText, targetText })", { UI: { links: { defaultRepo: "storefront" } }, repoOf: (r) => String(r ?? "") || "storefront", lk: (u, t) => t, linkTo: () => null, esc: String });
assert.equal(refs.refText("pr", 3026, "octo/storefront"), "PR 3026");
assert.equal(refs.refText("issue", "2792"), "Issue 2792");
assert.equal(refs.refText("pr", 1231, "octo/docs"), "docs PR 1231");
assert.equal(refs.targetText("octo/docs#1231@" + "a".repeat(40)), "docs PR 1231");
assert.equal(/" #"\s*\+|PR #'|Issue #'|issue #"/.test(page), false, "a PR or issue number is written with a # by hand");
// o1: no "Needs you" pill inside Needs you; what each button does is folded.
assert.ok(page.includes('pill = (n.owner ?? "you") === "you" ? ""') && page.includes("<summary>What each does</summary>"), "Needs you cards: headline, one line, buttons, then the fold");
// o4: a running review is one line; a generic step is not shown.
const run = vm.runInNewContext(between("const GENERIC_STEP", "// Who runs a job") + "\n({ realStep, runLine })");
assert.equal(run.runLine("Review", "Claude primary", "opus", 4 * 60 + 10, 12 * 60), "Review · Claude primary · opus · 4 of ~12 min");
assert.equal(run.runLine("Review", "", "opus", 30, null), "Review · opus · under 1 min");
assert.equal(run.realStep("Tool activity"), "");
assert.equal(run.realStep("Tests"), "Tests");
// r4: two counts in words; r6: Skip this version, and it can be undone.
assert.ok(page.includes("for our review") && page.includes("to fix`") && !page.includes("waiting on you"), "team counts in words");
assert.ok(!page.includes("Skip this push") && page.includes("Skip this version") && page.includes('"review-unskip"'), "Skip this version with Undo");
// b4/f2: long text is cut at a word with "…"; the first sentence of an update.
const clip = vm.runInNewContext(between("// Pitwall b4/f2", "function builder(x) {") + "\n({ clipText, firstSentence })", { esc: String });
assert.deepEqual(JSON.parse(JSON.stringify(clip.clipText("short note"))), { cut: "short note", more: false });
const cut = clip.clipText("the reviewer asked for each seen row to keep its order and the Jenkins queue to drain first before merging anything", 60);
assert.ok(cut.more && cut.cut.endsWith("…") && cut.cut.length <= 61 && !cut.cut.includes("Jenk"), "cut at a word: " + cut.cut);
assert.equal(clip.firstSentence("Waits for a teammate's review. Sam asked for more."), "Waits for a teammate's review.");
// b2/b3: prepared patches are full-width rows that say who checks before a push; b5: one main action, the rest in More.
// Saved patches (2.31): when it was saved, what its check found and when, what happens next; never "offline" or live work.
assert.ok(page.includes("Started, not finished") && !page.includes("wrote this patch offline") && page.includes("before anything is pushed"), "saved patch rows");
const H = 3600e3, isoAgo = (h) => new Date(Date.now() - h * H).toISOString();
const pctx = (S) => ({ S, UI: { links: {} }, esc: String, isL: (n) => "Issue " + n, refsL: String, tidy: String, plural: (n, w) => n + " " + w + (n === 1 ? "" : "s"),
  when: (x) => "WHEN(" + (typeof x === "number" ? new Date(x).toISOString() : x) + ")", ago: (m) => m + " min ago", isPrWork: (j) => ["merge", "fix", "finish", "held"].includes(j?.kind),
  followStatus: (r) => (Date.now() - Date.parse(r.checkedAt) > 180000 ? "unknown" : r.state), refText: (k, n) => "PR " + n, lk: (u, t) => t, linkTo: () => null, notLive: () => false });
const patchFns = (S) => vm.runInNewContext(between("// Saved patches (2.31)", "// Pitwall b4/f2") + "\n({ checkRow, savedPatches, patchOld, prStatus, providerOut })", pctx(S));
const patch = { n: "421", by: "codex gpt-x", checker: "codex gpt-y", status: "Changes suggested · 2 findings", phase: "Changes suggested · 2 findings. Still needed: tests.", missing: ["tests", "typecheck"], writtenOffline: true, pushedBy: "Claude" };
const outS = { usage: { codex: { week: 1, weekResets: "2099-01-01T00:00:00Z" } }, builderDetail: { skipped: [{ issue: 421, line: "Waits on PR 9 to merge, then build." }] } };
const pf = patchFns(outS), oldRow = pf.checkRow({ ...patch, at: isoAgo(72), checkedAt: isoAgo(50) });
assert.ok(/saved WHEN\(.+\)/.test(oldRow) && /Checked WHEN/.test(oldRow) && oldRow.includes("Not run in that check: tests, typecheck"), "a saved patch says when it was saved and checked: " + oldRow);
assert.ok(oldRow.includes("Waits on PR 9 to merge, then build. After that the builder goes on from this code.") && oldRow.includes("Codex is used up until WHEN(2099"), "a saved patch says what it waits on, what happens next and that its provider is used up");
assert.ok(patchFns({ builderDetail: { job: { kind: "build", target: "421" } } }).checkRow(patch).includes("finishing it now"), "a saved patch the builder works on says so");
assert.ok(patchFns({ buildQueue: [{ kind: "build", n: 421, status: "queued" }] }).checkRow(patch).includes("In the build queue"), "a queued one says so");
assert.ok(!/offline|is writing|working on/i.test(oldRow), "a saved patch never reads as live work");
assert.equal(pf.patchOld({ ...patch, at: isoAgo(72) }), false, "age alone never hides unfinished work");
assert.equal(pf.patchOld({ ...patch, at: isoAgo(2), state: "superseded" }), true, "replaced patches fold away");
const roomy = patchFns({ usage: { codex: { week: 0.4 } }, builderChecks: [{ ...patch, at: isoAgo(72) }, { n: "433", by: "codex gpt-x", writtenOffline: true, missing: ["tests"], pushedBy: "Claude", at: isoAgo(1) }] });
const noAge = roomy.checkRow({ n: "433", by: "codex gpt-x", writtenOffline: true, missing: ["tests"], pushedBy: "Claude" });
assert.ok(noAge.includes("Waiting for its check (tests not run yet).") && !noAge.includes("used up") && !/ago/.test(noAge), "no age and no limit line without the facts: " + noAge);
const both = roomy.savedPatches();
assert.ok(both.includes("Issue 433") && both.includes("Issue 421") && !both.includes("no longer used"), "every unfinished patch stays in view");
assert.ok(patchFns({ builderChecks: [{ ...patch, state: "dropped" }] }).savedPatches().includes("1 saved patch no longer used"), "a dropped patch folds");
// My PRs (2.31): the short state comes from fields; a job or the queue says what happens next.
const now = new Date().toISOString(), base = { repo: "o/r", author: "me", checkedAt: now };
const prS = { authors: { me: "me" }, prs: [{ n: 1, decision: "APPROVED", ci: "green", mergeable: "MERGEABLE" }, { n: 2, decision: "APPROVED", ci: "green" }, { n: 3, draft: true }, { n: 4, ci: "red", decision: "REVIEW_REQUIRED" },
  { n: 5, decision: "APPROVED", ci: "green", mergeable: "MERGEABLE" }, { n: 6, decision: "REVIEW_REQUIRED", ci: "green", requiredApprovals: 1 }, { n: 7, decision: "APPROVED", ci: "green" }, { n: 8, decision: "", ci: "green", unresolvedThreads: 2 }],
  builderDetail: { job: { kind: "fix", target: "1", step: "running tests", elapsed: 3 }, openPrs: [{ n: 7, held: "Held: waits for a second look.", wait: "x" }, { n: 3, wait: "draft, labelled Blocked" }] },
  buildQueue: [{ kind: "fix", pr: 2, n: 20, status: "queued", when: "Starts after the fix on PR 1 finishes." }] };
const ps = patchFns(prS).prStatus;
const st = (n, extra = {}) => ps({ ...base, n, ...extra });
assert.equal(st(1).label, "Fixing now"); assert.ok(st(1).next.includes("running tests, 3 min in") && st(1).next.includes("merges after this"), st(1).next); assert.equal(st(1).rank, -1);
assert.equal(st(2).label, "Fix queued"); assert.ok(st(2).next.includes("A fix job is queued for it, then it merges."), st(2).next);
assert.equal(st(3).label, "Draft"); assert.equal(st(3).rank, 3); assert.equal(st(3).note, "draft, labelled Blocked");
assert.equal(st(4).label, "CI red");
assert.equal(st(5, { state: "ready" }).label, "Ready to merge");
for (const localNote of ["Review feedback still needs handling or verification.", "Waiting for an independent review notes checker", "Checking approved review notes"]) {
  const wait = st(5, { state: "ready", localNote });
  assert.equal(wait.label, "Waiting for review checks");
  assert.equal(wait.reviewWait, true);
  assert.equal(wait.rank, 2);
}
assert.equal(st(4, { state: "ready", localNote: "Review feedback still needs handling" }).label, "CI red");
assert.equal(st(5, { state: "ready", checkedAt: isoAgo(1), localNote: "Checking approved review notes" }).label, "Approved and green", "the wait label never hides a check that is too old to trust");
const flagged = patchFns({ ...prS, builderDetail: { openPrs: [{ n: 5, wait: "Waiting for all review threads to be verified and resolved", reviewWait: true }] } }).prStatus;
assert.equal(flagged({ ...base, n: 5, state: "ready" }).label, "Waiting for review checks", "the builder's reviewWait field shows the label without any wording match");
assert.equal(flagged({ ...base, n: 5, state: "ready", checkedAt: isoAgo(1) }).label, "Approved and green", "reviewWait never hides a stale check");
assert.equal(patchFns({ ...prS, builderDetail: { openPrs: [{ n: 5, wait: "Queued for PR follow-up", reviewWait: false }] } }).prStatus({ ...base, n: 5, state: "ready" }).label, "Ready to merge", "a brain that sends reviewWait: false is believed over its wording");
assert.equal(st(5, { state: "ready", checkedAt: isoAgo(1) }).label, "Approved and green", "an old ready check is not shown as ready");
assert.equal(st(6).label, "Needs approval");
assert.equal(st(7).label, "Held"); assert.equal(st(7).note, "Held: waits for a second look.");
assert.equal(st(8).label, "2 open threads");
// Whose move: what waits on another person or the builder never counts as yours.
const who = patchFns({ builderDetail: { openPrs: [{ n: 1, waitsOn: { kind: "blocker", label: "issue 9", who: "Sam" } }, { n: 2, waitsOn: { kind: "pr", n: 5 } }, { n: 3, waitsOn: { kind: "builder" } }, { n: 4, waitsOn: { kind: "ci" } }, { n: 5, waitsOn: { kind: "approval" } }, { n: 6, waitsOn: { kind: "you" } }, { n: 7, held: "x", waitsOn: { kind: "builder" } }] } }).prStatus;
const wh = (n, extra) => { const x = who({ ...base, n, ...extra }); return [x.label, x.rank]; };
assert.deepEqual(wh(1, { ci: "green", unresolvedThreads: 1 }), ["Blocked", 2]); assert.equal(who({ ...base, n: 1 }).next, "Waits on Sam, issue 9. The builder goes on when that is done.");
assert.deepEqual(wh(2, { ci: "red" }), ["Waits on PR 5", 2]); assert.deepEqual(wh(3, { ci: "red" }), ["Builder's next", 0]);
assert.deepEqual(wh(4, { ci: "none", decision: "APPROVED" }), ["Waiting for CI", 0]); assert.deepEqual(wh(5, { ci: "green", decision: "", unresolvedThreads: 2 }), ["Needs approval", 2]);
assert.deepEqual(wh(6, { ci: "red" }), ["CI red", 1]); assert.deepEqual(wh(7, {}), ["Held", 1]);
assert.deepEqual(wh(8, { ci: "none", decision: "CHANGES_REQUESTED", changesBy: ["sam", "lee"], askedAgain: ["sam", "lee"] }), ["Asked again", 2]);
assert.deepEqual(wh(8, { ci: "none", decision: "CHANGES_REQUESTED", changesBy: ["sam", "lee"], askedAgain: ["sam"] }), ["Changes asked", 1], "one reviewer not asked again is still yours");
assert.deepEqual(wh(8, { mergeable: "CONFLICTING", decision: "CHANGES_REQUESTED", changesBy: ["sam"], askedAgain: ["sam"] }), ["Merge conflict", 1], "a conflict is yours even while a reviewer looks");
assert.ok(!/step \d|R\d\b/.test(page.slice(page.indexOf("function prStatus"), page.indexOf("const checkedAgo"))), "no internal codes in PR states");
assert.ok(page.includes('class="skmenu"') && page.includes("data-skall=") && page.includes("SK_TOP = 5"), "hold rows: one action and a More menu, top 5");
// b4: Skipped is grey; b6: next run says today or tomorrow; b8: the queue comes before the folded repositories and sync.
assert.ok(page.includes('["nothing", "skipped", "stopped"].includes(r.outcome) ? "mute"'), "Skipped is neutral");
assert.ok(page.includes('"tomorrow" : "today"') && !page.includes("next automatic run"), "next run today or tomorrow");
const bp = page.slice(page.indexOf('id="p-builder"'), page.indexOf('id="p-accounts"'));
assert.ok(bp.indexOf('id="bldJob"') > 0 && bp.indexOf('id="bldJob"') < bp.indexOf('id="bldUpH"') && bp.indexOf('id="bldUpH"') < bp.indexOf('id="bldRecent"') && bp.indexOf('id="bldRecent"') < bp.indexOf('id="syncCard"') && bp.indexOf('id="bldRecent"') < bp.indexOf('id="projectCard"'), "builder order: running, queue, holds, recent, then folds");
// Your PRs: grouped by what they need (needs you, moving, waiting), two lines per PR, the rest in Details.
const fu = page.slice(page.indexOf("function followUp()"), page.indexOf("function projectInfo("));
assert.ok(fu.includes("k === 0 ? prStatus(p).rank <= 0"), "the PR a job is on now is listed under Moving");
assert.ok(/\[\[1, "Needs you"\], \[0, "Moving"\], \[2, "Waiting"\]\]/.test(fu) && fu.includes("<summary>Details</summary>") && fu.includes('refText("pr", p.n'), "Your PRs: needs you first, two lines, details folded");
// x1: technical lines are recognised and common review lines are put in words; x2: repeats fold across other lines.
const act = vm.runInNewContext(between("// x1: Activity reads as events", "function activity(x) {") + "\n({ plainEvent, foldRepeats })", { dayKey: (t) => String(t).slice(0, 10) });
assert.deepEqual(JSON.parse(JSON.stringify(act.plainEvent("review started for docs 1271 in docs -> C:\\x\\run.log"))), { text: "Review of docs 1271 started.", tech: false });
assert.equal(act.plainEvent("review finished for docs 1269 with code 0").text, "Review of docs 1269 finished.");
assert.equal(act.plainEvent("review finished for docs 1269 with code 1").text, "Review of docs 1269 stopped with an error.");
for (const t of ["guard: core reloading", "docs 1231: docs b4a24ab", "timings for docs 1269: 15.7 min", "worker pid 46368 exited"]) assert.equal(act.plainEvent(t).tech, true, t);
// A failure is never hidden; its path is cut to the file name.
for (const t of ["check failed: spawnSync C:\\nvm\\node.exe ETIMEDOUT", "GitHub check failed:spawnSync gh ETIMEDOUT", "fix 3010 Codex draft: failed (Codex ended with code 1 after 11 min)"]) assert.equal(act.plainEvent(t).tech, false, t);
assert.equal(act.plainEvent("check failed: spawnSync C:\\nvm\\node.exe ETIMEDOUT").text, "check failed: spawnSync node.exe ETIMEDOUT");
assert.equal(act.plainEvent("review finished for monorepo 3013 with code 1, stopped (no longer needs a review)").text, "Review of monorepo 3013 ended with an error: stopped (no longer needs a review).");
for (const t of ["PR 2992: PR changed or held, recheck next scan", "PR 3384: Approved. Blocked label: waits for Docs 1454 to merge", "merge 3028 ended: merged 7e02276f6 (instant, no model) after 0 min"]) assert.equal(act.plainEvent(t).tech, false, t);
// Activity: no internal words, no alert ids; the second review in words; routine lines fold, failures lead.
assert.equal(act.plainEvent("full shadow of monorepo 3097 finished with code 0: APPROVE, 1 findings").text, "Second review of monorepo 3097: approved, 1 finding.");
assert.equal(act.plainEvent("review started for docs 12 shadow in auto1 -> C:\\x").text, "Second review of docs 12 started.");
assert.equal(act.plainEvent("monorepo 3094 shadow: docs a64f63f").tech, true);
assert.deepEqual(JSON.parse(JSON.stringify(act.plainEvent("ALERT manual-3098-today 02:02: Issue 3098 is yours to build by hand."))), { text: "Issue 3098 is yours to build by hand.", tech: false, alert: true });
const ak = vm.runInNewContext(between("// x1: Activity reads as events", "function activity(x) {") + "\n({ actKind, dropEchoes })", { dayKey: (t) => String(t).slice(0, 10) });
assert.deepEqual([...ak.actKind({ src: "reviews", text: "Review of docs 1 started." })], ["routine", "reviews started"]);
// 2026-12-18: a slow answer the machine retries is routine; a job end counts by its outcome; a card for a person is "needs".
assert.deepEqual([...ak.actKind({ src: "reviews", text: "check failed: node.exe ETIMEDOUT" })], ["routine", "slow answers retried by itself"]);
assert.deepEqual([...ak.actKind({ src: "builder", text: "fix 3240 ended: fixed (PR 3240): stops after a failed logout" })], ["done"]);
assert.deepEqual([...ak.actKind({ src: "builder", text: "build 9 ended: failed after 3 min" })], ["wrong"]);
// 2026-12-22: a job that ends on a retry marker, and a review the step watchdog unstuck, are a muted "will retry" row.
assert.deepEqual([...ak.actKind({ src: "builder", text: "build 9 ended: timed out [retryable: time cap] after 100 min" })], ["retry"]);
assert.deepEqual([...ak.actKind({ src: "builder", text: "build 3373 ended: failed (PR 3379): x ... [retryable: design tool not reachable, no try used, retry in 15 min] after 63 min" })], ["retry"]);
assert.deepEqual([...ak.actKind({ src: "reviews", text: "step watchdog: docs 1397: setup check: Pen: ; stopped its current command (bash.exe pid 47528)" })], ["retry"]);
{ // what is written under a red or will-retry row comes only from what the page has
  const ctx = (S) => vm.runInNewContext(between("// x1: Activity reads as events", "function activity(x) {") + "\n({ actExplain })", { dayKey: (t) => String(t).slice(0, 10), S, allJobs: () => [], hm: (t) => String(t).slice(11, 16) });
  const end = { t: "2026-12-22T13:29:03Z", src: "builder", raw: "build 3373 ended: failed (PR 3379): Draft built. [retryable: design tool not reachable: every pencil call times out, no try used, retry in 15 min] after 63 min" };
  const lesson = { t: "2026-12-22T13:29:20Z", src: "builder", raw: "lesson saved: missed-fixture-two-switches" };
  assert.equal(ctx({ buildQueue: [{ n: 3373, pr: 3379, kind: "finish", pos: 11, status: "queued" }] }).actExplain(end, [end, lesson]),
    "Design tool not reachable. Nothing for you. Pitwall tries again: it is 11th in the build queue as a finish job. A lesson was saved: missed-fixture-two-switches.");
  assert.equal(ctx({}).actExplain(end, [end]), "Design tool not reachable. Nothing for you. Pitwall tries again in about 15 min.");
  const needs = { t: "2026-12-22T10:00:00Z", src: "builder", raw: "fix 3250 ended: failed [final: needs a person] after 84 min" };
  assert.equal(ctx({}).actExplain(needs, [needs]), "It needs a person to decide. You: it waits for you. Pitwall does not try it again by itself.");
  const wd0 = { t: "2026-12-22T13:41:31Z", src: "reviews", raw: 'step watchdog: docs 1397\'s step "Taking screenshots and comparing them with the designs" has run 19 min (usually 6, limit 18): checking its setup' };
  const wd = { t: "2026-12-22T13:41:49Z", src: "reviews", raw: "step watchdog: docs 1397: setup check: Pen: ; stopped its current command (bash.exe pid 47528)" };
  const again = { t: "2026-12-22T13:50:00Z", src: "reviews", raw: "review started for docs 1397 in auto2 -> x.log" };
  assert.equal(ctx({}).actExplain(wd, [again, wd, wd0]), 'A review of docs 1397 got stuck at "taking screenshots and comparing them with the designs" and its stuck command was stopped. Nothing for you. The review ran again at 13:50.');
}
// a class on an activity row never turns the row into a box: container rules leave tr and td alone
assert.ok(!/(^|[},])\s*\.needs\{/m.test(page) && page.includes(".needs:not(tr){") && page.includes(".empty:not(td){"), "the Needs you and empty rules do not match table rows");
assert.deepEqual([...ak.actKind({ src: "builder", text: "x", alert: true })], ["needs"]);
assert.deepEqual([...ak.actKind({ src: "builder", text: "the GitHub check failed 3 times" })], ["wrong"]);
assert.deepEqual([...ak.actKind({ src: "builder", text: "something nobody wrote a rule for" })], ["event"]);
assert.equal(ak.dropEchoes([{ t: "2026-12-14T10", src: "autopilot", text: "reviews: check failed" }, { t: "2026-12-14T10", src: "reviews", text: "check failed" }]).length, 1);
assert.ok(page.includes('data-actrt="${k}"') && page.includes("routine line"), "routine lines fold into one line per day");
const folded = act.foldRepeats([{ t: "2026-12-14T10", src: "b", text: "x" }, { t: "2026-12-14T09", src: "b", text: "y" }, { t: "2026-12-14T08", src: "b", text: "x" }]);
assert.equal(folded.length, 2); assert.equal(folded[0].count, 2); assert.equal(folded[0].first, "2026-12-14T08");
// s13: a plain-sentence confirm on a switch means "ask when it is turned on".
const conf = vm.runInNewContext(between("// s13: a catalog's `confirm`", "function riskyText") + "\n({ confirmOf })");
assert.deepEqual(JSON.parse(JSON.stringify(conf.confirmOf({ type: "bool", confirm: "Turn on? It posts." }))), { values: ["true"], text: "It posts." });
assert.equal(conf.confirmOf({ type: "num", confirm: "x" }), null);
// a5: the sign-in date is read with or without a zone word; an unreadable one keeps the command folded.
const sig = vm.runInNewContext(between("// a5: the sign-in command", "function signInLine") + "\n({ signInDays })");
assert.ok(sig.signInDays("10 Jan 2099 20:29 BD") > 7 && sig.signInDays("not a date") === null);
// s1/s2: Settings start with your settings, no switch-count tile; a4: no decisions on Accounts, AI efficiency folded.
// Settings: search, what you changed, then Who does the work (roles with their limits), then the groups, folded.
assert.ok(page.indexOf('id="setFind"') < page.indexOf('id="setChanged"') && page.indexOf('id="setChanged"') < page.indexOf('id="whoCard"') && page.indexOf('id="whoCard"') < page.indexOf('id="providerSettings"') && page.indexOf('id="providerSettings"') < page.indexOf('id="rules"') && !page.includes("switches on</div>"), "Settings order: search, changed, who, groups");
const rr = page.slice(page.indexOf("function ruleRow("), page.indexOf("// A row, then the rows that depend on it"));
assert.ok(rr.includes("(v ? r.on : r.off)") && rr.includes('"When off: "') && rr.includes("<summary>Details</summary>"), "a switch says what it does now; the other position is in Details");
assert.ok(page.includes('data-tab="g-${slug(g)}"') && page.includes('<div class="card sgrp" data-sg=') && !page.includes('data-sview='), "each setting group is a tab of its own (docs/panel-design.md); no Changed-only view");
assert.ok(!page.includes('id="limitDecisions"') && page.includes('<details class="card fold" id="effCard">'), "Accounts: limits first, AI efficiency folded");
// u1: Setup names repositories and shows modes as labelled options.
assert.ok(page.includes('role="radiogroup" aria-label="Mode for ') && page.includes("Disconnect…") && page.includes('"Check coding agents"'), "Setup repository modes");
// s16: the builder's paused help mentions merges even for a brain that doesn't send mergeWhilePaused.
assert.ok(/builder: \{ paused: "[^"]*Merges stop too/.test(page), "paused help mentions merges");
assert.ok(page.includes("const allJobs = ()") && !/S\.builderDetail\?\.job \?\? S\.builder\?\.job;\n\s+if \(j\)/.test(page), "every running builder job is drawn");
// Issue analysis (2.32): hidden without the brain's field, read only words beside Re-analyze, rows loaded on demand.
{
  const anFn = page.slice(page.indexOf("function analysisCard"), page.indexOf("function priorities() {"));
  assert.ok(/card\.hidden = !a/.test(anFn), "the Analysis card hides without issueAnalysis");
  assert.ok(anFn.includes("Read only: nothing is posted and no build starts."), "Re-analyze says it posts nothing");
  assert.ok(/callDo\("analysis-list"/.test(anFn) && /callDo\("analysis-get"/.test(anFn) && /callDo\("analysis-redo"/.test(anFn), "the rows come on demand");
  assert.ok(page.includes('data-tab="analysis" data-label="Analysis"'), "the Analysis tab exists");
  const prog = page.slice(page.indexOf("function anProgress"), page.indexOf("function anDraw"));
  assert.ok(/st\.remaining/.test(prog) && /paidRuns/.test(prog) && /listUsd/.test(prog), "the header shows what is left and the cost, paid runs in red");
  assert.ok(/\banalysisCard\(\)/.test(page.slice(page.indexOf('upNext("build"); priorities();'), page.indexOf('upNext("build"); priorities();') + 80)), "the card is drawn with the builder page");
}
// Docs PR decision cards (redrawn 2026-12-21): Builder > Needs you above the tabs, two steps, no "(my pick)".
{
  const pk = page.slice(page.indexOf("// Docs PR decision cards"), page.indexOf("// Your open PRs in an added repository"));
  assert.ok(!page.includes("(my pick)") && !page.includes("Options read from the job"), "the bot's pick is Suggested, never 'my pick'");
  assert.ok(pk.includes("Suggested") && pk.includes("Step 1 of 2") && pk.includes("Step 2 of 2") && pk.includes("Review reply →") && pk.includes(">Post reply<") && pk.includes("Write my own answer"), "the two steps");
  assert.ok(/id="p-prs"[^]*?id="prsCard"[^]*?id="pickArea"/.test(page), "the questions stay on My PRs, below the working view, not above the list");
  assert.ok(!/pickCards\(/.test(page), "no decision card inside Upkeep");
  assert.ok(/textarea,input:not\(\[type=radio\]\)"\) && a\.closest\("#pickRows"\)\) return/.test(pk), "no redraw under a typing cursor");
  assert.ok(/PKD\.set\(slot, \{ pick: j\.pick/.test(pk), "the drafted words show from the draft answer, before the next refresh");
  assert.ok(/<details class="pkpr" data-review-key="pk:/.test(pk) && /i < 3 \|\| isOpen\(x\)/.test(pk) && /data-review-key="pkall"/.test(pk), "one closed line per PR, at most three, the rest under Show more");
  assert.ok(/wait\.slice\(0, 1\)/.test(pk) && /rest\.filter\(busy\)/.test(pk) && /PKD\.has\(m\.key/.test(pk), "an opened PR shows one decision, and never folds one in progress");
  assert.ok(/<details class="card fold" id="pickArea" hidden>/.test(page) && /box\.open = innerWidth > 600/.test(pk), "Needs you starts closed on a phone");
  assert.ok(/rows\.slice\(0, cap\)/.test(page) && /data-review-key="bq:more"/.test(page), "the Build queue shows its first jobs and folds the rest");
}
// 2026-12-28: the page's parts are core/lanes.mjs's parts, in the same order, and no other list is written out.
{ const { SWITCHES } = await import("../core/lanes.mjs"), part = /const PART = \{([^}]*)\}/.exec(page)[1], keys = [...part.matchAll(/(\w+): "/g)].map((m) => m[1]).filter((k) => k !== "all");
  if (keys.join() !== SWITCHES.join()) throw new Error("the page's parts differ from core/lanes.mjs: " + keys.join());
  const press = /const PRESS_ON = \{([^\n]*)\}/.exec(page)[1]; for (const k of SWITCHES) if (!press.includes(k + ": ")) throw new Error("no words for turning " + k + " on"); // a missing one broke the header
  for (const f of ["./server.mjs", "./demo.mjs"]) if (/"reviews", "builder", "base"/.test(readFileSync(new URL(f, import.meta.url), "utf8"))) throw new Error(f + " writes the parts out again");
  if (/#builder\/prs"/.test(page.replace(/^\s*\/\/.*$/gm, ""))) throw new Error("a link still opens the old Your PRs tab"); }
console.log("page selftest ok");

// My PRs: live work is separated from queued and externally claimed PRs.
{
  const start = page.indexOf("function myPrGroups("), end = page.indexOf("function myPrTabs(", start);
  assert.ok(start >= 0 && end > start, "My PRs has a separate, testable grouping function");
  const groups = vm.runInNewContext(page.slice(start, end) + "\nmyPrGroups");
  const rows = [
    {repo:"o/code", n:1, decision:"APPROVED", by:"pitwall"},
    {repo:"o/docs", n:1, draft:true, by:"pitwall", waitsFor:"The other session that works on it (sample-session)."},
    {repo:"o/code", n:2, by:"pitwall"},
    {repo:"o/code", n:3, by:"later", decision:"APPROVED"},
    {repo:"o/docs", n:2, draft:true, by:"you"},
    {repo:"o/code", n:4, by:"github"},
    {repo:"o/code", n:5, by:"pitwall", decision:"APPROVED"},
    {repo:"o/code", n:6, by:"you"},
    {repo:"o/docs", n:3, draft:true, by:"pitwall"},
  ];
  const g = groups({rows, now:["o/code#1","o/docs#1","o/docs#3"], next:"o/code#2"});
  const keys = list => list.map(r => r.repo+"#"+r.n).join(",");
  assert.equal(keys(g.active),"o/code#1,o/docs#3","approved and draft running jobs are still active");
  assert.equal(keys(g.external),"o/docs#1","an externally held PR is not a Pitwall job");
  assert.equal(keys(g.next),"o/code#2");
  assert.equal(keys(g.paused),"o/code#3");
  assert.equal(keys(g.drafts),"o/docs#2");
  assert.equal(keys(g.approved),"o/code#5");
  assert.equal(keys(g.you),"o/code#6");
  assert.equal(keys(g.waiting),"o/code#4");
  assert.equal(Object.values(g).flat().length,rows.length,"each PR appears once");
  const no = groups({rows, now:[], next:"o/code#3"});
  assert.equal(no.active.length,0); assert.equal(no.next.length,0,"paused PR does not become up next");
  assert.equal(groups({rows, now:["missing#9"]}).active.length,0,"unknown ref is not a job");
  const ui = page.slice(page.indexOf("function myPrRows()", end), page.indexOf("function followUp()", end));
  assert.ok(ui.indexOf("Working now") < ui.indexOf("Up next") && ui.includes("Other session") && ui.includes("No Pitwall PR work running"),"current work clearly first, including idle state");
}
// My PR tabs partition the same list, without hiding active work or inflating counts.
{
  const start=page.indexOf("function myPrTabs("),end=page.indexOf("let myPrTab",start);
  assert.ok(start>=0&&end>start,"testable tab model");
  const tabs=vm.runInNewContext(page.slice(start,end)+"\nmyPrTabs");
  const g={active:[1],external:[2],next:[3],approved:[4],you:[5],queued:[6],waiting:[7],paused:[8],drafts:[9]};
  const t=tabs(g);
  assert.equal(t.map(x=>x.id+"="+x.count).join(","),"working=1,external=1,next=2,you=1,waiting=2,merge=0,paused=1,drafts=1,open=7,all=9");
  assert.equal(t.find(x=>x.id==="all").count,9);
  assert.ok(page.includes("myPrMobileFilter")&&t.some(x=>x.id==="external")&&t.some(x=>x.id==="paused")&&t.some(x=>x.id==="drafts"),"single selector retains external, paused and draft PRs");
  assert.ok(/role="tablist"/.test(page)&&/aria-selected/.test(page)&&/aria-controls/.test(page),"keyboard-accessible tabs");
  assert.ok(page.includes("data-prs-tab")&&page.includes('"ArrowRight"')&&page.includes('"ArrowLeft"'),"tab navigation");
}
// Live PR job details must be matched by repository AND number.
{
  const a=page.indexOf("function prJobsFor("),b=page.indexOf("function prLiveDetails(",a);
  assert.ok(a>=0&&b>a,"PR job matcher");
  const fn=vm.runInNewContext(page.slice(a,b)+"\nprJobsFor");
  const jobs=[{repo:"o/code",target:12,kind:"fix"},{repo:"o/docs",target:12,kind:"fix"},{repo:"o/docs",target:12,kind:"precheck"}];
  assert.equal(fn({repo:"o/docs",n:12},jobs).length,2);
  assert.equal(fn({repo:"o/other",n:12},jobs).length,0);
  assert.ok(page.includes("Estimated remaining")&&page.includes("Live progress unavailable")&&page.includes("jobMeter(j)"),"progress and ETA use honest values");
}
// Working now reuses Builder's job row, not a nested custom card.
{
  const a=page.indexOf("function prLiveDetails("),b=page.indexOf("function myPrRows()",a);
  const block=page.slice(a,b);
  assert.ok(block.includes("jobRow(")&&!block.includes("pr-live-job"),"one common running-job component");
  assert.ok(!page.includes('class="card pr-live-job"'),"no card inside a PR row");
}
// A running job always explains the user's outcome before the model or activity.
{
  const a=page.indexOf("function jobPurpose("),b=page.indexOf("function jobEta(",a);
  assert.ok(a>=0&&b>a,"shared job purpose");
  const fn=vm.runInNewContext(page.slice(a,b)+"\njobPurpose");
  assert.equal(fn({kind:"fix",why:"merge lane: review notes before merge"}),"Fix existing PR: address review feedback");
  assert.equal(fn({kind:"fix",why:"conflict with master"}),"Fix existing PR: resolve merge conflict");
  assert.equal(fn({kind:"build"}),"Build issue and open a PR");
  assert.equal(fn({kind:"finish"}),"Complete existing draft PR");
  assert.equal(fn({kind:"merge"}),"Merge existing approved PR");
  assert.equal(fn({kind:"precheck"}),"Verify existing PR before review");
  assert.equal(fn({kind:"feedback"}),"Verify only new review feedback");
  assert.equal(fn({kind:"review"}),"Review someone else's PR");
}
// Every tablist uses the same button renderer and semantic style tokens.
{
  assert.ok(page.includes("function sharedTabButton("));
  const a=page.indexOf("function tabsSync("),b=page.indexOf("function tabCut(",a);
  assert.ok(page.slice(a,b).includes("sharedTabButton("));
  const c=page.indexOf("function myPrRows()"),d=page.indexOf("function followUp()",c);
  assert.ok(page.slice(c,d).includes("sharedTabButton("));
  assert.ok(!/\.pr-tabs button\[aria-selected/.test(page),"one selected-tab visual rule");
  for(const t of ["--control-radius","--control-gap","--control-touch","--focus-ring","--tab-active-bg"])assert.ok(page.includes(t),t);
}
// One PR has one card; a verification child has its own progress, not the parent's.
{
  const a=page.indexOf("function prJobsFor("),b=page.indexOf("function lastPrCheck(",a);
  const render=vm.runInNewContext(page.slice(a,b)+"\nprLiveDetails",{S:{myPrs:{jobs:[
    {repo:"o/docs",target:12,kind:"fix",elapsed:8,runDir:"fix-12",progress:{elapsedSec:480}},
    {repo:"o/docs",target:12,kind:"precheck",elapsed:2,step:"Reading findings",progress:{completed:1,total:3,elapsedSec:120}},
    {repo:"o/code",target:12,kind:"fix",elapsed:9}
  ]}},jobRow:j=>JSON.stringify(j)});
  const row=JSON.parse(render({repo:"o/docs",n:12,title:"Docs"}));
  assert.equal(row.kind,"fix");
  assert.equal(row.elapsed,8);
  assert.equal(row.phase.kind,"precheck");
  assert.equal(row.phase.progress.completed,1);
  assert.equal(row.runDir,"fix-12");
  assert.equal(JSON.parse(render({repo:"o/code",n:12})).phase,undefined);
}

{
 const a=page.indexOf("function releaseDateLabel("),b=page.indexOf("function nChip(",a);
 assert.ok(a>=0&&b>a,"shared release-date formatter");
 const f=vm.runInNewContext(page.slice(a,b)+"\nreleaseDateLabel");
 assert.equal(f("2027-01-01"),"1 Jan 2027");
 assert.equal(f("2026-12-29"),"29 Dec 2026");
 assert.equal(f("Release TBD"),"Release TBD");
}

// Economy scope on both Auto and Manual; the nested release switch is disabled outside economy.
{
 const src=between("function sharedSwitch(", "// What the brain lets start");
 const render=(economy,release,mode)=>vm.runInNewContext(src+"\nmodeBlock('reviews')",{S:{rules:{values:{"review.economyRequested":economy,"review.releaseOnly":release,"builder.releaseDate":"2027-01-01"}},control:{reviews:{state:"on"}}},PART:{reviews:"Reviews"},MODE_HELP:{auto:"Auto",selective:"Manual"},modeOf:()=>({mode,picks:[]}),esc:String,plural:(n,x)=>n+" "+x,alsoStarts:()=>""});
 for(const mode of ["auto","selective"]){const x=render(true,true,mode);assert.match(x,/aria-checked="true" aria-label="Economy review"/);assert.match(x,/aria-checked="true" aria-label="Only selected Notion release"/);assert.match(x,/2027-01-01/);}
 assert.match(render(false,true,"selective"),/aria-label="Only selected Notion release"[^>]+ disabled/);
 assert.match(render(true,false,"auto"),/aria-checked="false" aria-label="Only selected Notion release"/);
 assert.match(render(true,false,"auto"),/class="reviewScopeControls"/); assert.match(render(true,false,"auto"),/aria-label="Approval priority"/); assert.match(render(true,false,"auto"),/aria-label="Release scope"/);
}

// Notion renderer resolves the same request to one component across pages and supports multiple links.
{
 const src=between("const nKey =", "function nLine()");
 const state={releaseTags:{prs:{"example/shop-platform#1":{ref:"REQ-1",url:"https://notion.example/1",releaseDate:"2027-01-01",mine:true}}},reviewCatalog:{open:[{repo:"example/shop-platform",n:1,releaseRefs:["REQ-1","REQ-2"],releaseDate:"2027-01-01"},{repo:"example/shop-docs",n:1,releaseRefs:["REQ-3"],releaseDate:"2027-01-01"}],releaseRequests:{"REQ-2":{url:"https://notion.example/2"}}}};
 const body=vm.runInNewContext(src+"\nnBadgeLine(nPrItem('example/shop-platform',1))",{S:state,repoShort:r=>String(r??"shop-platform").split("/").pop(),esc:String,safeUrl:v=>v,clipText:t=>({cut:t})});
 assert.equal((body.match(/class="nchip nlinked"/g)||[]).length,2);assert.equal((body.match(/<b>REQ-1<\/b>/g)||[]).length,1);assert.match(body,/<b>REQ-2<\/b>/);assert.doesNotMatch(body,/<b>REQ-3<\/b>/);assert.match(body,/Assigned to you/);
}

// Activity uses receipts and live rows, not saved/unverified drafts or duplicate log text.
{
 const fmt=vm.runInNewContext(between("const pad =", "function dayName")+"\n({hm,when})",{UI:{tzOffsetHours:6}});
 assert.equal(fmt.hm("2026-12-29T09:13:22Z"),"3:13 PM");assert.equal(fmt.hm("2026-12-29T18:00:00Z"),"12:00 AM");assert.equal(fmt.hm("2026-12-29T06:00:00Z"),"12:00 PM");
 const fn=vm.runInNewContext(between("function reviewActivityFeed(","function reviewActivityRows(")+"\nreviewActivityFeed",{safeUrl:x=>x});
 const r=fn({verdicts:[{posted:false,url:"saved",t:"2026-12-29T09:15:00Z"},{posted:true,url:"r1",t:"2026-12-29T09:13:00Z"},{posted:true,url:"r2",t:"2026-12-29T09:14:00Z"},{posted:true,url:"r2",t:"2026-12-29T09:14:00Z"}]},{watcher:{prs:[{status:"active",n:1},{status:"waiting",n:2}]}});
 assert.equal(r.active.length,1);assert.equal(r.posted.map(x=>x.url).join(","),"r2,r1");
}

// No second Activity list: receipt/live events are integrated into the existing table.
assert.equal(page.includes('id="actReviewFeed"'),false);
assert.ok(page.includes("...structured].sort((a,b)=>Date.parse(b.t)-Date.parse(a.t))"));
assert.ok(page.includes("if(e.actualReview){t+="));

{
 const fixture={ref:"REQ-27",url:"https://notion.example/27",releaseDate:"2027-01-01"},calls=[];
 const render=vm.runInNewContext(between("function workHeading(", "function nLine(")+"\nworkHeading",{nItem:(repo,n)=>(calls.push(["issue",repo,n]),fixture),nPrItem:(repo,n)=>(calls.push(["pr",repo,n]),[fixture,{ref:"REQ-8",url:"https://notion.example/8"}]),nBadgeLine:it=>'<div class="notion-badge-line">'+it.map(x=>'<a class="nchip">'+x.ref+'</a>').join("")+'</div>',esc:String});
 const html=render({titleHtml:'<a href="https://github.example/pull/125">docs PR 125</a> Membership tier',refs:[{kind:"pr",repo:"example/shop-docs",n:125},{kind:"issue",repo:"example/shop-platform",n:346}],headingClass:"t"});
 assert.equal((html.match(/notion-badge-line/g)||[]).length,1);assert.equal((html.match(/REQ-27/g)||[]).length,1);assert.match(html,/REQ-8/);assert.match(html,/work-heading/);
 assert.deepEqual(calls,[["pr","example/shop-docs",125],["issue","example/shop-platform",346]]);
 for(const [a,b] of [["function pickRow(","function sharedSwitch("],["function handRow(","function reviewRow("],["function reviewRow(","function jobPurpose("],["function jobRow(","function reviewCapacity("],["const draftRow = (p)","// What waits on someone else"],["function buildQueueView(","function upNext("]])assert.match(between(a,b),/workHeading\(/,a);
}

{
 const infra="example/shop-infra",docs="example/shop-docs",state={releaseTags:{prs:{[docs+"#470"]:{ref:"REQ-8",url:"https://notion.example/8",releaseDate:"2027-01-01"},[infra+"#470"]:{ref:"REQ-470",url:"https://notion.example/470",releaseDate:"2027-01-01"}}},reviewCatalog:{open:[{repo:docs,n:470,releaseRefs:["REQ-8"],releaseDate:"2027-01-01"},{repo:infra,n:470,manualPriority:true,releaseRefs:["REQ-470"],releaseDate:"2027-01-01"}],releaseRequests:{"REQ-8":{ref:"REQ-8",url:"https://notion.example/8"},"REQ-470":{ref:"REQ-470",url:"https://notion.example/470"}}}};
 const h=vm.runInNewContext(between("const refLink =","function nLine(")+"\n({workHeading,refLink})",{S:state,UI:{links:{}},repoShort:r=>String(r??"shop-platform").split("/").pop(),refText:(k,n,r)=>r.split("/").pop()+" PR "+n,lk:(url,text)=>'<a href="'+url+'">'+text+'</a>',linkTo:()=>null,esc:String,safeUrl:v=>v,clipText:t=>({cut:t})});
 for(const [repo,own,other] of [[infra,"REQ-470","REQ-8"],[docs,"REQ-8","REQ-470"]]){
  const url="https://github.com/"+repo+"/pull/470",html=h.workHeading({titleHtml:h.refLink("pr",470,repo,url,false)+" Draft",refs:[{kind:"pr",repo,n:470},{kind:"pr",repo,n:470}]});
  assert.equal((html.match(/class="nchip nlinked"/g)||[]).length,1,"duplicate direct + review evidence deduplicated");
  assert.match(html,new RegExp(own));assert.doesNotMatch(html,new RegExp(other+"(?![0-9])"));assert.ok(html.includes('href="'+url+'"'),"exact PR href in correct repository");
 }
}

// A quota-ranked review must show the actual candidate and independent verifier in every live view.
{
 const render=vm.runInNewContext(between("function reviewRouteLabel(","function reviewTiming(")+"\nreviewRouteLabel",{});
 const candidate={reviewCandidate:{model:"gpt-6.2-sol",effort:"medium"},reviewAccount:"review",reviewModel:"opus"};
 assert.match(render(candidate),/Codex.*gpt-6\.2-sol.*medium.*Claude.*opus.*verif/i);
 assert.match(render({reviewAccount:"review",reviewModel:"opus"}),/Claude.*opus/i);
 assert.doesNotMatch(render({reviewAccount:"review",reviewModel:"opus"}),/Codex/);
 assert.doesNotMatch(page,/Personal Claude and Codex excluded from autonomous Reviews/);
 assert.match(between("function reviewRow(","function jobPurpose("),/reviewRouteLabel\(p\)/);
 assert.match(between("function activityReviewCell(","function activity("),/reviewRouteLabel\(p\)/);
 assert.match(between("function reviewTiming(","function reviewMeta("),/reviewRouteLabel\(p\)/);
 console.log("Actual review route UI reflection passed");
}
// Initial load / resize can run usage rendering before the state fetch completes.
{
 const startup=vm.runInNewContext(between("function weekList(","function weekHeadline(")+"\nweekList",{S:null});
 assert.deepEqual(Array.from(startup({})),[],"no usage rows are invented before state loads");
}
{
 const f=vm.runInNewContext(between("function lastPrCheck(","function myPrRows(")+"\nlastPrCheck",{esc:String,plural:(n,o,m)=>String(n)+" "+(n===1?o:m)});
 assert.match(f({lastCheck:{status:"findings",findings:2,currentHead:true}}),/Pre-check findings/);
 assert.match(f({lastCheck:{status:"clean",currentHead:false}}),/Pre-check clean \(previous commit\)/);
 assert.match(f({lastCheck:{status:"limit",currentHead:true}}),/Pre-check not completed/);
}
{
 const f=vm.runInNewContext(between("function jobRow(","function reviewCapacity(")+"\njobRow",{isPrWork:()=>true,refLink:()=>"<a>PR</a>",prac:()=>"",runBy:()=>"Claude Opus",realStep:s=>s,workHeading:x=>x.titleHtml,esc:String,jobPurpose:()=>"Fix existing PR",jobMeter:()=>"",jobEta:()=>"Estimate"});
 const out=f({repo:"example/shop-docs",target:125,kind:"fix",step:"Reading the source and feedback",reason:"Verify evidence-backed findings before asking for a decision: 2 points"});
 assert.match(out,/Verify evidence-backed findings before asking for a decision: 2 points/);
 assert.match(out,/Now:<\/b> Reading the source and feedback/);
}
{
 const state={watcher:{prs:[
   {repo:"o/code",n:4004,status:"active",reviewCandidate:{model:"gpt-6.2-sol",effort:"medium"},reviewAccount:"review",reviewModel:"opus"},
   {repo:"o/code",n:4006,status:"active",reviewAccount:"review",reviewModel:"opus"},
   {repo:"o/code",n:1,status:"waiting",scopeEligible:false},
   {repo:"o/code",n:2,status:"waiting",scopeEligible:true,blocked:true},
   {repo:"o/code",n:3,status:"waiting",scopeEligible:true,blocked:false}
 ]},myPrs:{jobs:[{repo:"o/docs",target:125,kind:"fix",account:"review"}]},control:{reviews:{state:"on"},builder:{state:"on"}},rules:{values:{"builder.releaseOnly":true,"builder.releaseDate":"2027-01-01"}},builder:{eligible:0}};
 const doing=vm.runInNewContext(between("function doingOf(","// The brain's plan")+"\ndoingOf",{S:state,refText:(k,n,r)=>r+" PR "+n,allJobs:()=>[],isPrWork:j=>j.kind==="fix"});
 assert.match(doing("codex").join(" "),/4004.*candidate/i);
 assert.match(doing("review").join(" "),/4004.*verif/i);
 assert.match(doing("review").join(" "),/125/);
 assert.doesNotMatch(doing("codex").join(" "),/4006/);
 const three=vm.runInNewContext(between("function threeSay(","function three(")+"\nthreeSay",{S:state,prL:n=>"PR "+n,openPicksOf:()=>[],isSel:()=>false,reviewRouteLabel:p=>p.reviewCandidate?"Codex Sol candidate → Claude verification":"Claude",esc:String,plural:(n,s)=>n+" "+s+(n===1?"":"s"),allJobs:()=>[],builderJobs:(_,jobs)=>jobs,builderExecutionJobs:(_,jobs)=>jobs,isPrWork:()=>false});
 const r=three("reviews");
 assert.match(r.now,/4004.*Codex Sol candidate/);
 assert.match(r.next,/1 eligible.*waiting/);
 assert.doesNotMatch(r.next,/PR 1|PR 2/);
 assert.match(three("builder").next,/2027-01-01/);
}
{
 const f=vm.runInNewContext(between("function reviewRouteLabel(","function reviewTiming(")+"\nreviewRouteLabel",{});
 const p={reviewCandidate:{model:"gpt-6.2-sol",effort:"medium",status:"completed"},reviewAccount:"review",reviewModel:"opus"};
 assert.match(f(p),/candidate completed.*Claude.*verification/i);
 assert.match(f({...p,reviewCandidate:{...p.reviewCandidate,status:"failed"}}),/candidate failed.*Claude.*verification/i);
 const doing=vm.runInNewContext(between("function doingOf(","// The brain's plan")+"\ndoingOf",{S:{watcher:{prs:[{...p,n:4004,repo:"o/code",status:"active"}]}},refText:(_,n)=>"PR "+n,allJobs:()=>[],isPrWork:()=>true});
 assert.equal(doing("codex").length,0,"completed model run not counted as ongoing work");
}

{
 const scoped={rules:{values:{"builder.releaseOnly":true,"builder.releaseDate":"2027-01-01"}},builderChecks:[{n:3239,state:"checked"}],builderDetail:{jobs:[]}};
 const render=vm.runInNewContext(between("function savedPatches(","// ---- My PRs")+"\n savedPatches",{S:scoped,patchOld:()=>false,checkRow:()=>"<div>patch</div>",plural:(n,o,m)=>n+" "+(n===1?o:(m??o+"s"))});
 assert.match(render(),/saved patch.*awaiting/i);
 assert.match(render(),/release scope/i);
 assert.doesNotMatch(render(),/Each one becomes a PR/);
 const empty=vm.runInNewContext(between("function buildQueueEmpty(","function buildQueueView(")+"\nbuildQueueEmpty",{esc:String});
 assert.match(empty(scoped),/2027-01-01.*eligible/i);
 assert.doesNotMatch(empty(scoped),/any issue/);
}

{
 const fn=vm.runInNewContext(between("function workMeter(","function jobMeter(")+"\nworkMeter",{notLive:()=>false});
 const elapsed=fn({},1200,600,true);
 assert.match(elapsed,/Elapsed time.*not completion/i,"a time bar must identify itself even when compact");
 assert.match(elapsed,/remaining time unknown/i,"over usual time is not done");
 assert.match(fn({completed:1,total:3},60,600,true),/1 of 3.*steps/i);
 assert.doesNotMatch(fn({},120,600,true),/steps done/i);
}

{
 const f=vm.runInNewContext(between("function jobRow(","function reviewCapacity(")+"\njobRow",{isPrWork:()=>true,refLink:()=>"<a>PR</a>",runBy:()=>"Claude Opus",realStep:s=>s,workHeading:x=>x.titleHtml,esc:String,jobPurpose:()=>"Fix existing PR",jobMeter:()=>"",jobEta:()=>"Estimate"});
 const j={repo:"example/shop-docs",target:123,kind:"fix",step:"Drafting exact-head patch with Codex",writerCandidate:{model:"gpt-6.2-sol",effort:"high",state:"running"}};
 assert.match(f(j),/Codex gpt-6\.2-sol.*drafting.*Claude Opus.*verification/i);
 assert.match(f({...j,writerCandidate:{...j.writerCandidate,state:"drafted"}}),/draft saved.*Claude Opus.*verification/i);
}

{
 const f=vm.runInNewContext(between("function budgetWaitLabel(","function myPrRows(")+"\nbudgetWaitLabel",{when:()=>"Dec 31, 4:36 AM BD",esc:String});
 assert.match(f({budgetUntil:"2026-12-30T22:36:20.149Z"}),/Automatic retry.*4:36 AM BD/);
 assert.equal(f({}),"");
}

{
 const render=vm.runInNewContext(between("function alsoStarts(","function modePills(")+"\nalsoStarts",{S:{rules:{values:{"builder.releaseOnly":true}}},esc:String,safeUrl:x=>x,refsL:String,upFirst:String,tidy:String});
 const html=render({title:"Your Notion requests",items:[{ref:"REQ-67",title:"sample task",state:"done",taskStatus:"Done",why:"Your engineering task is marked Done in Notion."},{ref:"REQ-27",state:"moving",title:"membership tier",outOfScope:[{key:"example/shop-platform#368",reason:"import out of scope"}]}]});
 assert.match(html,/Task done/i);
 assert.match(html,/368.*import out of scope/i);
}

// A forecast hold on one exact PR head is quota-related, not a daily allowance or failed review.
{
  const {holdFor,holdBlock}=vm.runInNewContext(between("const anywayLocal = new Map()","// After a click (Review, Do next")+ "\n({holdFor,holdBlock})",{S:{watcher:{prs:[]},reviews:{}},paceHeld:()=>[],repoOf:r=>r,esc:String,Date,hm:()=>"11:01 AM",when:()=>"today 11:01 AM",UI:{tzLabel:"BDT"},notLive:()=>false});
  const h={reason:"capacity-reset",why:"Measured 4% room; work needs ~4.7%. Retry after reset.",until:new Date(Date.now()+60000).toISOString(),actions:[]};
  const html=holdBlock(h,{kind:"review",target:"example-org/example-docs#42@abc",n:42});
  assert.match(html,/Waiting for quota reset/);
  assert.match(html,/11:01 AM BDT/);
  assert.match(html,/Nothing failed/);
  assert.doesNotMatch(html,/today's allowance|Run anyway/);
  const stale={...h,until:new Date(Date.now()-1000).toISOString()};
  assert.equal(holdFor({hold:stale}),null,"expired capacity wait must not survive a refresh");
}

// A historical seat estimate never proves capacity; an expired window must show the last reading, not an invented zero.
{
 const now=Date.now(),{rowState,weekHeadline,weekRow}=vm.runInNewContext(between("const toMs =","function weekView(")+"\n({rowState,weekHeadline,weekRow})",{
   Date,Number,Math,when:t=>"at "+t,pc:n=>Math.round(n*100)+"%",aroundWhen:t=>String(t),spanText:()=>"1 hour",inText:()=>"in 1 hour",esc:String,acctBody:()=>"",hidesLimits:()=>false
 });
 const unknown={id:"seat",name:"Example seat",used:.71,resets:now+864e5*5,plan:{partial:true,available:false,unavailableReason:"No fresh verified headroom",atReset:.8}};
 const rest={id:"partial",name:"Example CLI",used:.01,resets:now+864e5*5,plan:{partial:true,atReset:.01}};
 const full={id:"full",name:"Example full",used:.45,resets:now+864e5*5,plan:{atReset:1,runsOutAt:now+864e5}};
 assert.match(rowState(unknown)[1],/No fresh verified headroom/);
 assert.doesNotMatch(weekHeadline([unknown,rest,full],now)[0],/only Example seat|and Example seat can take jobs/);
 const expired={id:"full",name:"Example full",used:.45,resets:now+864e5*5,five:.97,fiveResets:now-1000,plan:{atReset:1}};
 const html=weekRow(expired,true);
 assert.match(html,/last read|last reading/i);
 assert.match(html,/97%/);
 assert.doesNotMatch(html,/5 hour limit: 0%|0%<\/b> now|starts with the next job/);
 const cap={...full,used:.71,cap:70};
 assert.match(rowState(cap)[1],/weekly cap/i);
}

// Dedicated PR control gives each job one home and preserves the old shared Builder lane.
{
 const {builderJobs,builderExecutionJobs,isPrWork}=vm.runInNewContext(between("const isPrWork =","// ---- Held work:")+"\n({builderJobs,builderExecutionJobs,isPrWork})",{});
 const jobs=[{kind:"build",target:34},{kind:"fix",target:42},{kind:"precheck",target:42},{kind:"feedback",target:42}];
 assert.deepEqual(JSON.parse(JSON.stringify(builderJobs({control:{prs:{state:"on"}}},jobs))),[jobs[0]]);
 assert.deepEqual(JSON.parse(JSON.stringify(builderJobs({},jobs))),jobs);
 assert.equal(isPrWork({kind:"precheck"}),true);
 assert.deepEqual(JSON.parse(JSON.stringify(builderExecutionJobs({control:{prs:{state:"on"}}},[...jobs,{kind:"finish",target:43},{kind:"merge",target:44}]))),[jobs[0],jobs[1],{kind:"finish",target:43}]);
 assert.match(page,/jobs.map\(builderExecutionRow\)/);
 assert.match(page,/Same job in My PRs/);
}

// Overview prioritizes lane permission/current/next summary, then actual job feedback; the
// decision titles still render; decisions remain collapsed until opened.
{
 const work=page.indexOf('id="overviewRunning"'), summary=page.indexOf('id="threeCard"'), needs=page.indexOf('<h2>Needs you</h2>'), controls=page.indexOf('id="overviewControls"');
 assert.ok(work >= 0 && work < summary && summary < needs && needs < controls);
 assert.match(page,/QOPEN\.set\(key, false\)/);
 assert.match(page,/if \(innerWidth <= 600\) \$\("overviewControls"\)\.open = false/);
 assert.match(page,/\$\("overviewControls"\)\.hidden = !rows/);
}
// Test copy is an independent control, even while auto reviews are on.
{
 const notice=vm.runInNewContext(between("function basePauseNotice(","function overview(")+"\nbasePauseNotice",{});
 assert.equal(notice({control:{base:{state:"on"},reviews:{state:"on"}}}),"");
 assert.match(notice({control:{base:{state:"paused"},reviews:{state:"on"}}}),/Test copy paused.*Reviews remain enabled.*separate switches/);
 assert.doesNotMatch(notice({control:{base:{state:"stopped"},reviews:{state:"paused"}}}),/Reviews remain enabled/);
}
assert.ok(page.includes("By Pitwall"),"ownership badge named, not confused with another stage");
assert.ok(page.includes("j.workerStage")&&page.includes("Writer:" )&&page.includes("Next:"),"active writer and verifier handoff shown with next action");
assert.ok(page.includes("ETA unavailable: verification still needs to finish"),"no made-up mixed-stage ETA");

assert.ok(page.includes("prs-focus:pick:")&&page.includes("prs-focus:unpick:"),"per-PR pick/unpick action is visible");
assert.ok(page.includes("Auto-merge")&&page.includes("Reported ready for the independent merge lane"),"independent merge lane visible");
assert.ok(page.includes("All draft PRs")&&page.includes("Pre-check findings"),"draft remains discoverable with check evidence");
// Active reviews always show a phase indicator even if this provider has no ETA history.
{
 const src=between("function workMeter(","function jobMeter(")+between("function reviewTiming(","function reviewMeta(")+"\nreviewTiming";
 const render=vm.runInNewContext(src,{notLive:()=>false,GENERIC_WHY:/^Review in progress(?: with ([\w-]+))?\.?$/i,realStep:s=>s||"",runLine:(...x)=>x.filter(Boolean).join(" / "),runWho:()=>["Codex",""],jobPurpose:()=>"Review",reviewRouteLabel:()=>"",esc:String,when:String});
 const draft={status:"active",provider:"Codex",step:"Writing a draft with Codex.",progress:{elapsedSec:120}};
 const html=render(draft);
 assert.match(html,/reviewPhaseTrack/,"show phase indicators even without ETA history");
 assert.match(html,/aria-current="step"[^>]*>[^<]*Draft/,"draft is the actual phase");
 assert.doesNotMatch(html,/aria-valuenow/,"no invented completion percent");
 assert.match(html,/ETA unavailable/i);
 const verify=render({...draft,verifying:true,step:"Checking the draft"});
 assert.match(verify,/aria-current="step"[^>]*>[^<]*Verify/);
 const prep=render({...draft,preparing:true,step:"Preparing the files for review."});
 assert.match(prep,/aria-current="step"[^>]*>[^<]*Prepare/);
 const post=render({...draft,progress:{elapsedSec:100,stage:"post"}});
 assert.match(post,/aria-current="step"[^>]*>[^<]*Post/);
 assert.equal(render({...draft,status:"waiting"}),"","no progress bar on a queued review");
}
