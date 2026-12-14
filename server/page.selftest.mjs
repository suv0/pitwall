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
const seatFn = page.slice(page.indexOf("function seatCard"), page.indexOf("// Seat credits (core/seat-credits.mjs)"));
assert.ok(seatFn.length > 100 && !/lbar\(|class="track"/.test(seatFn), "a seat card draws no usage bar of its own");
assert.ok(seatFn.includes("s.credits ? seatCredits(s) :"), "only a seat with a credit allowance gets the credits bar");
const crFn = page.slice(page.indexOf("function seatCredits"), page.indexOf("// Pitwall a1:"));
assert.ok(/Estimate/.test(crFn) && /data-seatcr/.test(crFn), "the credits bar says it is an estimate and can be corrected");
assert.ok(page.includes("Your pick: "), "a fixed pick is named as the user's pick");
// Reviewer scorecard (2.30): hidden without a scorecard, a 7/30-day switch, the verdict line and the shadow comparison.
const scoreFn = page.slice(page.indexOf("function scorecardView"), page.indexOf("const acctName = (k) =>"));
assert.ok(/card\.hidden = !sc/.test(scoreFn) && /data-scorewin/.test(scoreFn) && /v\.text/.test(scoreFn) && /Shadow comparison/.test(scoreFn), "the scorecard card shows the verdict and the shadow comparison");
// Everywhere, Overview and Reviews (e1-e7, o1, o4, r4-r7).
const between = (a, b) => page.slice(page.indexOf(a), page.indexOf(b, page.indexOf(a)));
// e2: Stop all sits in the small menu next to Pause all, not in the header row itself.
assert.ok(/<details class="ctlmore" id="ctlMore"[^]*?id="bStopAll"[^]*?<\/details>/.test(between('<div class="ctl">', '<div id="toast"')), "Stop all is in the ⋯ menu");
// e5: one name per page, in the menu, the phone tab and the page heading.
const PAGES = vm.runInNewContext("(" + /const PAGES = (\{[^;]*\});/.exec(page)[1] + ")");
for (const m of page.matchAll(/data-p="([\w-]+)"[^>]*>(?:(?!<\/a>)[^])*?<span class="full">([^<]+)<\/span><span class="short">([^<]+)<\/span>/g)) {
  assert.equal(m[3], m[2], `the phone tab of ${m[1]} uses the menu name`);
  assert.equal(PAGES[m[1]], m[2], `the heading of ${m[1]} uses the menu name`);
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
assert.ok(page.includes('class="item wide"') && page.includes("wrote this patch offline") && page.includes("before anything is pushed"), "prepared patch rows");
assert.ok(page.includes('class="skmenu"') && page.includes("data-skall=") && page.includes("SK_TOP = 5"), "hold rows: one action and a More menu, top 5");
// b4: Skipped is grey; b6: next run says today or tomorrow; b8: the queue comes before the folded repositories and sync.
assert.ok(page.includes('["nothing", "skipped", "stopped"].includes(r.outcome) ? "mute"'), "Skipped is neutral");
assert.ok(page.includes('"tomorrow" : "today"') && !page.includes("next automatic run"), "next run today or tomorrow");
const bp = page.slice(page.indexOf('id="p-builder"'), page.indexOf('id="p-follow-up"'));
assert.ok(bp.indexOf("Working on") < bp.indexOf('id="bldUpH"') && bp.indexOf('id="bldUpH"') < bp.indexOf('id="bldRecent"') && bp.indexOf('id="bldRecent"') < bp.indexOf('id="syncCard"') && bp.indexOf('id="bldRecent"') < bp.indexOf('id="projectCard"'), "builder order: running, queue, holds, recent, then folds");
// f3: follow-up rows grouped by repository; each row says only "PR n".
assert.ok(page.includes('"PR " + (+p.n)') && page.includes("grouped by repository"), "follow-up grouped by repo");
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
for (const t of ["PR 2992: PR changed or held, recheck next scan", "merge 3028 ended: merged 7e02276f6 (instant, no model) after 0 min"]) assert.equal(act.plainEvent(t).tech, false, t);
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
assert.ok(page.indexOf('id="rules"') < page.indexOf('id="providerSettings"') && !page.includes("switches on</div>"), "Settings first, no count tile");
assert.ok(!page.includes('id="limitDecisions"') && page.includes('<details class="card fold" id="effCard">'), "Accounts: limits first, AI efficiency folded");
// u1: Setup names repositories and shows modes as labelled options.
assert.ok(page.includes('role="radiogroup" aria-label="Mode for ') && page.includes("Disconnect…") && page.includes('"Check coding agents"'), "Setup repository modes");
// s16: the builder's paused help mentions merges even for a brain that doesn't send mergeWhilePaused.
assert.ok(/builder: \{ paused: "[^"]*Merges stop too/.test(page), "paused help mentions merges");
console.log("page selftest ok");
