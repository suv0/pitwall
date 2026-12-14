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
const seatFn = page.slice(page.indexOf("function seatCard"), page.indexOf("// Pitwall a1:"));
assert.ok(seatFn.length > 100 && !/lbar\(|class="track"/.test(seatFn), "a seat card draws no usage bar");
assert.ok(page.includes("Your pick: "), "a fixed pick is named as the user's pick");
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
console.log("page selftest ok");
