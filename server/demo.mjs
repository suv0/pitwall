// Demo mode: a made-up but realistic state for screenshots, videos and trying the panel without a brain.
// Everything here is fake (repo, people, numbers). Times are relative to when the server started, so the
// page always looks "live". Actions change only this in-memory state; nothing is written to disk.

import { syncInit, syncView, syncAct } from "./demo-sync.mjs";
import { builderSteps, textSummary, runPlain } from "./log-steps.mjs";
import { ciRows } from "../core/citrigger.mjs";
import { decisionBrief, route, routingState } from "../core/route.mjs";
import { validateRoleSetting } from "../core/provider-settings.mjs";
import { USAGE_CATALOG } from "../core/usage-settings.mjs";
import { runOutCards } from "../core/route.mjs";
import { providersFor } from "../core/providers.mjs";
import { seatList, seatCards } from "../core/seats.mjs";
import { compareIssues, dayIn, parseSet, stageOf, tierOf, warningCards, whyNext, workKey } from "../core/issue-priority.mjs";
import { scorecard } from "../core/review-scorecard.mjs";
import { SWITCHES } from "../core/lanes.mjs";
import { lineOf } from "../core/pr-line.mjs";
// A made-up reviewer scorecard: the team seat reviews, Claude reviews when it rests and shadows 1 in 5 privately.
function demoScorecard(now) {
  const rows = [], f = (path, line, severity) => ({ path, line, severity });
  for (let i = 0; i < 26; i++) {
    const key = `acme/shop#${300 + i}@${String(i).padStart(40, "a")}`, t = new Date(now - (i * 1.1 + 0.3) * 864e5).toISOString(), lane = i % 4 === 0 ? "critical" : "light";
    const findings = i % 3 ? [f("src/cart.ts", 40 + i, "must"), f("src/ui.tsx", 12, "nit")] : [f("src/ui.tsx", 12, "nit")];
    rows.push({ type: "review", key, reviewer: "teamseat", model: "seat-large", lane, shadow: false, at: t, minutes: 14 + (i % 5) * 3, verdict: i % 3 ? "REQUEST_CHANGES" : "APPROVE", findings, cost: { credits: 1400 + (i % 4) * 300 }, reviewId: "d" + i });
    rows.push({ type: "outcome", reviewId: "d" + i, fixed: i % 3 ? 1 : 0, dismissed: i % 7 === 0 ? 1 : 0, open: 0, laterOthers: i % 6 === 0 ? 1 : 0 });
    if (i % 5 === 0) rows.push({ type: "review", key, reviewer: "claude", model: "opus", lane, shadow: true, at: t, minutes: 21, verdict: lane === "critical" ? "REQUEST_CHANGES" : i % 3 ? "REQUEST_CHANGES" : "APPROVE", findings: lane === "critical" ? [...findings, f("src/pay.ts", 7, "must")] : findings, cost: { usd: 2.1 } });
    if (i % 9 === 4) rows.push({ type: "review", key: `acme/shop#${400 + i}@${"b".repeat(40)}`, reviewer: "claude", model: "opus", lane, shadow: false, at: t, minutes: 19, verdict: "APPROVE", findings: [f("src/a.ts", 3, "should")], cost: { usd: 1.9 }, reviewId: "c" + i });
  }
  rows.push({ type: "skip", key: "acme/shop#399@" + "c".repeat(40), at: new Date(now - 2 * 864e5).toISOString(), why: "no Claude room" });
  rows.push({ type: "gate", key: "acme/shop#397@" + "e".repeat(40), at: new Date(now - 1.2 * 864e5).toISOString(), result: "passed", posted: "APPROVE", added: [] });
  rows.push({ type: "gate", key: "acme/shop#396@" + "f".repeat(40), at: new Date(now - 0.6 * 864e5).toISOString(), result: "held", posted: "COMMENT", added: [f("src/pay.ts", 12, "must"), f("src/pay.ts", 40, "should")] });
  for (let i = 0; i < 6; i++) rows.push({ type: "judge", key: `acme/shop#${300 + i}@${String(i).padStart(40, "a")}`, at: new Date(now - 0.5 * 864e5).toISOString(), judge: "codex gpt-demo", blind: { A: "teamseat", B: "claude" },
    items: [{ by: ["teamseat", "claude"], verdict: "real" }, { by: ["claude"], verdict: i % 2 ? "real" : "not real" }, { by: ["teamseat"], verdict: i % 3 ? "not real" : "real" }] });
  rows.push({ type: "fail", key: "acme/shop#398@" + "d".repeat(40), reviewer: "teamseat", lane: "light", at: new Date(now - 1.5 * 864e5).toISOString(), minutes: 44, code: 1, cost: { credits: 900 } });
  const trial = { from: new Date(now - 6 * 864e5).toISOString(), until: new Date(now + 1 * 864e5).toISOString(), passCatch: 64, passFalseAlarm: 5, claudeUsd: { light: 1.58, critical: 5.52 } };
  return { ...scorecard(rows, { now, primary: "teamseat", label: "Team seat", shadowOf: "claude", settings: { minPairs: 4 }, trial, usdPerCredit: 0.0008 }), shadowEvery: 1 };
}
// The demo seat rests for 40 minutes after a made-up overload (the demo writes no files, so the rest state is given here).
// Its credits are a made-up estimate (the real one reads the seat's logged tokens, core/seat-credits.mjs).
const demoCredits = (c, { now }) => ({ total: c.total, remaining: 60736.2, used: 39263.8, usedPct: 39.3, source: "corrected", calib: 1.04,
  price: { usd: 80, at: new Date(now - 12 * 864e5).toISOString() }, usdPerCredit: 80 / c.total, usedUsd: Math.round(39263.8 * (80 / c.total) * 100) / 100,
  reading: { at: new Date(now - 26 * 3600e3).toISOString(), remaining: 64924 }, cycleStart: new Date(now - 12 * 864e5).toISOString(),
  resetAt: new Date(now + 18 * 864e5).toISOString(), rolled: false, daysToReset: 18, burnPerDay: 3768, basisHours: 168,
  runOutAt: new Date(now + 16.1 * 864e5).toISOString(), lastsToReset: false, unpricedTokens: 0, sourcesFound: 1, sources: 1 });
const demoSeats = (now) => seatList(providersFor(routeConfig()), { now, credits: demoCredits, read: () => ({ until: new Date(T0 + 40 * 60e3).toISOString(), why: "the provider answered 529 (overloaded)" }) });
import { focusDecision, nextFocus, parseFocusArgs, teamView } from "../core/focus.mjs";
import * as modes from "../core/modes.mjs";

export const UI = {
  title: "Pitwall",
  tzOffsetHours: 0, tzLabel: "UTC", tzName: "UTC",
  links: { pr: "https://github.com/octo-org/{repo}/pull/{n}", issue: "https://github.com/octo-org/{repo}/issues/{n}", defaultRepo: "storefront" },
  tokenHint: "claude setup-token   # sign in as {email}, then save the token for the {key} account",
};

const T0 = Date.now();
const MIN = 60_000, H = 60 * MIN, D = 24 * H;
const HELD = 1219; // the review the daily allowance holds in the demo
// The next share of the daily allowance: the demo's next local midnight.
const nextMidnight = () => { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); };
// The usage mode the demo runs in: Run free (the default) until Make it last until reset is pressed or set in Settings.
const demoMode = () => W.rules["allowance.mode"] ?? "free";
const iso = (ms) => new Date(ms).toISOString();
const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
// Small seeded random numbers, so the history is the same on every refresh.
let seed = 20261128;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const TITLES = [
  "Checkout: keep the cart when the session expires", "Orders table: add CSV export", "Search: debounce the filter box",
  "Fix the flaky payment webhook test", "Invoices: show the tax line per country", "Product page: lazy-load the gallery",
  "Auth: refresh tokens before they expire", "Dashboard: weekly revenue chart", "Emails: plain-text fallback for receipts",
  "Settings: let admins rename a store", "Images: serve AVIF where supported", "API: rate limit the public search route",
];
const ISSUES = { 409: "Orders table: add CSV export", 418: "Emails: plain-text fallback for receipts", 421: "Images: serve AVIF where supported", 433: "Search: debounce the filter box", 436: "Orders: show the delivery window" };

// Next in line: the assigned issues the builder won't build now, already grouped by what you do (the brain's shape,
// docs/state-schema.md builderDetail.skipped). Made-up storefront issues covering every group and button.
const DOCS = "https://github.com/octo-org/specs/issues/", PRS = "https://github.com/octo-org/storefront/pull/";
const sk = (issue, title, group, line, reason, extra = {}) => ({ issue, title, reason, code: extra.code ?? null, group, who: extra.who ?? null, line, link: extra.link ?? null,
  actions: extra.actions ?? ["build", "tell", "close", "hide"], tell: extra.tell ?? null, decision: extra.decision ?? null,
  closeText: { close: "Nothing is left to do here, so I'm closing this.", notcode: "No code change is left here, so I'm closing this." }[group] ?? "Closing this, it's no longer needed." });
const opt = (title, what, risk, act, text = "", who = null) => ({ title, what, risk, act, text, who, whoName: who });
const brief = (id, o) => ({ id: String(id), by: "demo", stale: false, seen: "", sources: [], ...o });
const HELD_ROW = { code: "needsReview", actions: ["okay", "tell", "close", "hide"] };
const SKIPPED = [
  sk(414, "Saved items: the heart stays red after you remove an item", "call", "Held for your okay.", "", { ...HELD_ROW, decision: brief(1001, { what: "A shopper removes a saved item, but its heart stays red until the page reloads.", seen: "The heart reads the list once, when the page opens.", question: "Should the heart change at once, or after the server answers?", why: "The frontend guide says small toggles change at once and go back if saving fails.", sure: "high", pick: 0, plain: { ask: "Should the heart change at once?", what: ["A shopper takes a lamp off the saved list.", "Its heart stays red until the page loads again."], example: null, picture: { before: "Tap, and the heart stays red", after: "Tap, and the heart is grey" }, options: [{ label: "Change it at once", leadsTo: "The heart turns grey on the tap.", risk: "It may flicker when saving fails." }, { label: "Wait for the shop to save", leadsTo: "It changes about half a second later.", risk: "It feels slow on a phone." }], pick: 0, why: "The guide says small buttons change at once.", notChecked: ["how often saving fails"] },
    options: [opt("Change it at once", "The heart turns grey on the click. If saving fails it turns red again with a short message.", "A short flicker when saving fails.", "build", "Update the heart on click and roll back with a message when the request fails. Add one test for each."), opt("Wait for the server", "The heart changes about half a second later, only when the server confirms.", "Feels slow on a phone.", "build", "Change the heart only after the request succeeds. Show a busy state while it runs.")],
    sources: [{ quote: "A toggle shows its new state on the click and returns to the old one when the save fails.", file: "guides/frontend.md" }] }) }),
  sk(416, "Orders: the date shows 24-hour time in the list and 12-hour in the mail", "call", "Held for your okay.", "", { ...HELD_ROW, decision: brief(1002, { what: "A buyer sees 18:40 in the order list and 6:40 PM in the mail about the same order.", seen: "Two formatters, one in the shop and one in the mail service.", question: "Which time format should every page and mail use?", why: "The style guide names the 24-hour form and the list already follows it.", sure: "high", pick: 0, plain: { ask: "Which clock should every page use?", what: ["The shop and the mail write the time in two ways."], example: "The list says 18:40. The mail says 6:40 PM.", picture: { before: "18:40 here, 6:40 PM there", after: "18:40 in both places" }, options: [{ label: "Use 18:40 everywhere", leadsTo: "The mail changes to match the list." }, { label: "Follow the buyer's country", leadsTo: "US buyers see 6:40 PM, others 18:40.", risk: "It is more work and more to test." }], pick: 0, why: "The style guide already says so." },
    options: [opt("Use 24-hour everywhere", "The mail changes to 18:40, like the list.", "", "build", "Use the shared 24-hour formatter in the mail service."), opt("Follow the buyer's region", "US buyers see 6:40 PM, others 18:40.", "More work and more to test.", "build", "Format the time by the buyer's region in both places.")],
    sources: [{ quote: "Times are written in the 24-hour form.", file: "guides/style.md" }] }) }),
  sk(377, "Checkout: remove the old coupon field", "close", "Already done on main; nothing left to build.", "skipped: Nothing left to build on 377: the old coupon field was removed in PR 1102 (merged 2 Dec) and no test or page still uses it.", { code: "skipped" }),
  sk(384, "Footer: update the copyright year", "close", "Another PR already changed it; nothing left.", "skipped: PR 1150 (merged) changed the footer year; the issue's one box is done.", { code: "skipped" }),
  sk(395, "Payments: refund webhook retries", "waiting", "Blocked: waits on Maya to answer Spec 88.", "labelled Blocked", { code: "blocked", who: "Maya", link: { label: "Spec 88", url: DOCS + 88 }, actions: ["close", "hide"] }),
  sk(398, "Accounts: delete-my-data button", "waiting", "Blocked: waits on Maya to answer Spec 91.", "labelled Blocked", { code: "blocked", who: "Maya", link: { label: "Spec 91", url: DOCS + 91 }, actions: ["close", "hide"] }),
  sk(402, "Invoices: show the tax line per country", "waiting", "Built as PR 1188; waits for review and merge.", "built as PR 1188", { code: "built", who: "PRs already open", link: { label: "PR 1188", url: PRS + 1188 }, actions: ["hide"] }),
  sk(407, "Shipping: label printer settings", "waiting", "Blocked, but the issue doesn't say on what. Open it to check.", "labelled Blocked", { code: "blocked", who: "Not named on the issue", actions: ["close", "hide"] }),
  sk(409, ISSUES[409], "call", "Failed a few times. Tell it what to change, or build again.", "failed 3 times; waits for an issue update", { code: "failed", tell: "Use the existing csv helper in lib/export, don't add a library." }),
  sk(412, "Search: synonyms for watch brands", "call", "Held for your okay. Okay it and the builder picks it up.", "labelled Needs review: waits for you to okay it (take the label off)", { ...HELD_ROW, decision: brief(1003, { what: "Shoppers who type a nickname for a brand find nothing, although the shop sells it.", seen: "Search matches the exact brand name only.", question: "Who should keep the list of brand nicknames?", why: "A short list in the code ships this week and the shop team can take it over later.", sure: "medium", pick: 0, plain: { ask: "Who should keep the list of nicknames?", what: ["People type a short name for a brand.", "The shop finds nothing, but it sells that brand."], example: null, picture: { before: "Short name: nothing found", after: "Short name: the right watches" }, options: [{ label: "Start with a small list", leadsTo: "About 40 short names work soon.", risk: "Each new name waits for the next version." }, { label: "Give the shop team a page", leadsTo: "They add names themselves.", risk: "It is about two weeks of work." }, { label: "Ask Maya for the names first", leadsTo: "Nothing is built until she answers." }, { label: "Keep it for later", leadsTo: "Search stays as it is.", risk: "People keep finding nothing." }], pick: 0, why: "It helps people this week.", notChecked: ["which names people type most"] },
    options: [opt("Start with a list in code", "About 40 common nicknames work from the next release.", "A new nickname needs a release.", "build", "Add a nickname list for the 40 most searched brands and use it before the search runs."), opt("Give the shop team a page", "They add nicknames themselves in the back office.", "About two weeks of work.", "build", "Build a small back office page to add and remove nicknames."), opt("Ask Maya for the list first", "Nothing is built until she sends the names she wants.", "Waits on her.", "ask", "@maya which brand nicknames do shoppers use most? A short list is enough to start.", "Maya"), opt("Keep it for later", "Search stays as it is.", "Shoppers keep finding nothing.", "later")] }) }),
  sk(417, "Product page: the gallery jumps on a slow connection", "call", "Held for your okay. Its brief is being written.", "", HELD_ROW),
  sk(415, "Release: rotate the payment provider keys", "notcode", "Only a key change on prod is left; no code to write.", "skipped: Not code work: the code reads the new key already; only the key itself has to be set on production.", { code: "skipped" }),
  sk(419, "[BOT] Weekly dependency audit", "notcode", "A bot's daily report sent to every developer, not a task.", "a bot's report (platform, every developer assigned)", { code: "bot", actions: ["hide"] }),
  sk(366, "Tracking list: page audit", "hidden", "A tracking list, not one buildable change.", "on the skip list (skip.json)", { code: "skiplist", actions: ["unhide", "close"] }),
];

// ---- history: 30 days of reviews, builder jobs and activity rows ---------------------------------
const verdicts = [], builds = [], history = [];
for (let d = 29; d >= 0; d--) {
  const day = T0 - d * D, quiet = new Date(day).getUTCDay() % 6 === 0; // calmer weekends
  const nRev = quiet ? 1 + Math.floor(rnd() * 2) : 3 + Math.floor(rnd() * 5);
  for (let i = 0; i < nRev; i++) {
    const t = day - Math.floor(rnd() * 20 * H), n = 1100 + Math.floor(rnd() * 100), r = rnd();
    const event = r < 0.55 ? "APPROVE" : r < 0.85 ? "REQUEST_CHANGES" : "COMMENT";
    const repo = rnd() < 0.85 ? "storefront" : "docs";
    if (t > T0) continue;
    verdicts.push({ repo, n, event, t: iso(t) });
    history.push({ t: iso(t - 24 * MIN), src: "reviews", text: `PR ${n}: review started (${pick(["light", "standard", "critical"])} lane, ${pick(["opus", "sonnet"])})` });
    history.push({ t: iso(t), src: "reviews", text: `PR ${n}: posted ${event === "APPROVE" ? "an approval" : event === "REQUEST_CHANGES" ? "changes asked" : "a comment"}` });
  }
  const nJob = quiet ? Math.floor(rnd() * 2) : 1 + Math.floor(rnd() * 3);
  for (let i = 0; i < nJob; i++) {
    const t = day - Math.floor(rnd() * 20 * H), r = rnd(), target = 380 + Math.floor(rnd() * 50);
    if (t > T0) continue;
    const kind = r < 0.6 ? "build" : r < 0.85 ? "fix" : "merge";
    const failed = rnd() < 0.18, minutes = kind === "merge" ? 3 + Math.floor(rnd() * 5) : 18 + Math.floor(rnd() * 30);
    const tgt = kind === "build" ? target : 1100 + Math.floor(rnd() * 100);
    builds.push({ t: iso(t), kind, target: tgt, runDir: `${kind}-${tgt}-demo`, outcome: failed ? "failed" : kind === "build" ? "opened" : kind === "fix" ? "pushed" : "merged", note: failed ? pick(["tests failed twice", "the model gave up after 3 tries", "merge conflict with main"]) : kind === "build" ? `draft PR ${1100 + Math.floor(rnd() * 100)}` : "", minutes });
    history.push({ t: iso(t), src: "builder", text: `${kind} ${tgt} ended: ${failed ? "failed" : "ok"} after ${minutes} min` });
  }
  if (rnd() < 0.5) history.push({ t: iso(day - Math.floor(rnd() * 20 * H)), src: "autopilot", text: pick(["meter: read limits, primary week 41%, review week 28%", "base: refreshed in 3 min", "docker: engine answered again after a restart", "watcher: back-off retry worked on the second try"]) });
}
// A recent, visible stretch so "today" never looks empty.
history.push(
  { t: iso(T0 - 50 * MIN), src: "builder", text: "build 409 ended: failed after 2 min (third failure, waiting for you)" },
  { t: iso(T0 - 31 * MIN), src: "autopilot", text: "base: refresh failed (network), retrying with a clean copy" },
  { t: iso(T0 - 23 * MIN), src: "builder", text: "build 418 started on the primary account (opus)" },
  { t: iso(T0 - 14 * MIN), src: "reviews", text: "PR 1203: review started (standard lane, opus)" },
  { t: iso(T0 - 6 * MIN), src: "reviews", text: "PR 1207: review started (critical lane, fable)" },
  // Technical lines (a path, a process id, an exit code): Activity hides them behind "Show technical lines".
  { t: iso(T0 - 13 * MIN), src: "reviews", text: "review started for PR 1203 in slot2 -> C:\\pitwall\\runs\\run-1203.log" },
  { t: iso(T0 - 12 * MIN), src: "autopilot", text: "guard: core reloading, pid 46368" },
);
// The same line every 10 minutes: the Activity page folds these into one row ("×11 · from time to time").
for (let k = 0; k < 11; k++) history.push({ t: iso(T0 - 80 * MIN - k * 10 * MIN), src: "autopilot", text: "blockers not read: Command failed: gh api graphql (network timeout)" });
history.push({ t: iso(T0 - 5 * H), src: "builder", text: "fix 1188 ended: timed out (PR 1188): ran past its time limit after 50 min" });
// What went wrong, explained under the line (2026-12-22): a job that retries by itself, a review the step watchdog
// unstuck and ran again, a lesson saved with a job's end, and a card for you (a "needs" row, a normal table row).
history.push(
  { t: iso(T0 - 44 * MIN), src: "builder", text: "finish 402 ended: failed (PR 1188): The draft is built and its specs pass; only the tablet and phone comparison is left. [retryable: design tool not reachable: every execute call timed out after 60s, no try used, retry in 15 min] after 41 min" },
  { t: iso(T0 - 44 * MIN + 20e3), src: "builder", text: "lesson saved: missed-fixture-row-missing-its-status-fields" },
  { t: iso(T0 - 38 * MIN), src: "reviews", text: 'step watchdog: PR 1199\'s step "Taking screenshots and comparing them with the designs" has run 19 min (usually 6, limit 18): checking its setup and stopping the stuck command once' },
  { t: iso(T0 - 38 * MIN + 18e3), src: "reviews", text: "step watchdog: PR 1199: setup check: Pen: ; stopped its current command (bash.exe pid 47528)" },
  { t: iso(T0 - 33 * MIN), src: "reviews", text: "review started for PR 1199 in slot1 -> C:\\pitwall\\runs\\run-1199.log" },
  { t: iso(T0 - 27 * MIN), src: "builder", text: "ALERT fix-rounds-1188: PR 1188: 5 fix rounds in 24 hours; the builder waits for a person" },
);
builds.push({ t: iso(T0 - 44 * MIN), kind: "finish", target: 402, runDir: "finish-402-demo", outcome: "failed", note: "(PR 1188): The draft is built and its specs pass. [retryable: design tool not reachable, no try used, retry in 15 min]", minutes: 41 });
builds.push({ t: iso(T0 - 5 * H), kind: "fix", target: 1188, outcome: "timed", note: "(PR 1188): ran past its time limit", minutes: 50 });
for (const m of [170, 110, 50]) builds.push({ t: iso(T0 - m * MIN), kind: "build", target: 409, outcome: "failed", note: "the account's login has expired", minutes: 2 });
builds.push({ t: iso(T0 - 2 * H - 40 * MIN), kind: "merge", target: 1192, outcome: "merged", note: "", minutes: 4 });
// One docs PR reviewed four times today, verdicts going back and forth: Review history groups it with its rounds.
for (const [m, event] of [[300, "REQUEST_CHANGES"], [210, "APPROVE"], [130, "REQUEST_CHANGES"], [40, "APPROVE"]]) verdicts.push({ repo: "docs", n: 1209, event, t: iso(T0 - m * MIN), author: "carol" });
verdicts.sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
builds.sort((a, b) => Date.parse(b.t) - Date.parse(a.t));

// Usage readings every 30 min for 7 days: a saw-tooth that resets once a week.
const weekStart = T0 - 4.3 * D;
const usageHistory = [];
for (let t = T0 - 7 * D; t <= T0; t += 30 * MIN) {
  const into = (t - (t < weekStart ? weekStart - 7 * D : weekStart)) / (7 * D);
  usageHistory.push({ at: iso(t), primary: { week: Math.min(0.97, into * 0.95 + rnd() * 0.004), five: rnd() * 0.5 }, review: { week: Math.min(0.97, into * 0.62 + rnd() * 0.004), five: rnd() * 0.4 }, codex: Math.min(0.97, into * 0.5 + rnd() * 0.004) });
}

// ---- live state ----------------------------------------------------------------------------------
const demoDay = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10); // days are UTC in the demo
const PRI_OTHER = { "octo-org/specs#92": { title: "Specs: who pays the return label", who: ["Maya"], mine: false } };
function demoPriority(rows) {
  const today = dayIn(Date.now(), "UTC"), ctx = { pins: W.queue, today, soon: 3 }, main = "octo-org/storefront";
  const items = Object.entries(W.priorities).map(([key, v]) => { const [repo, num] = key.split("#"), n = +num, sk = repo === main ? W.skipped.find((r) => r.issue === n) : null, q = repo === main ? rows.find((r) => r.n === n) : null, o = PRI_OTHER[key] ?? {};
    const i = { repo, n, title: o.title ?? ISSUES[n] ?? SKIPPED.find((r) => r.issue === n)?.title ?? `Issue ${n}`, url: `https://github.com/${repo}/issues/${n}`, ...v, mine: o.mine !== false, who: o.who ?? ["you"],
      held: sk ? sk.line.replace(/\.$/, "") : null, working: q?.status === "running" ? "The builder is working on it now" : q?.pr ? `PR ${q.pr} is open` : null, queued: q?.status === "queued" ? `Number ${q.pos} in the build queue` : null, canQueue: repo === main && !!q && !W.queue.includes(n) };
    return { ...i, stage: stageOf(i.due, today, 3), tier: tierOf(i, ctx), why: whyNext(i, ctx) }; }).filter((i) => i.priority !== "normal" || i.due).sort(compareIssues({ ...ctx, pins: [] }));
  return { state: { at: iso(Date.now()), today, dueSoonDays: 3, repo: main, repos: [main, "octo-org/specs"], items }, cards: warningCards(items, { today, soon: 3, builder: W.control.builder, name: (i) => (i.repo === main ? `Issue ${i.n}` : `Specs ${i.n}`) }) };
}
const W = { rules: { "builder.fixRounds24h": 5, "review.finishPopup": false, "builder.ciTrigger": "comment", "builder.ciCommand": "node C:/ci/start-ci.mjs {pr}" },
  providerRoles: {},
  control: Object.fromEntries(SWITCHES.map((k) => [k, "on"])),
  settings: { "review.slots": 2, "review.model": "opus", "review.criticalModel": "fable", "builder.model": "opus", "builder.mergeModel": "sonnet" },
  prefs: { primary: { mode: "auto", weekCap: 100, fiveCap: 100 }, review: { mode: "auto", weekCap: 100, fiveCap: 100 }, codex: { weekCap: 60 } },
  reviews: [
    { n: 1203, repo: "storefront", title: "Checkout: keep the cart when the session expires", lane: "standard", start: T0 - 14 * MIN, step: "reading the changed files against the spec" },
    { n: 1207, repo: "storefront", title: "Auth: refresh tokens before they expire", lane: "critical", start: T0 - 6 * MIN, step: "second opinion from another model" },
  ],
  waiting: [{ n: 1211, repo: "docs", title: "Explain the new refund states", author: "carol" }, { n: 1215, repo: "storefront", title: "Cart: show saved-for-later items", author: "dana" },
    { n: 1219, repo: "storefront", title: "Search: keep the filters in the address bar", author: "alice" }, { n: 1222, repo: "storefront", title: "Orders table: add CSV export", author: "dana" },
    { n: 1224, repo: "storefront", title: "Emails: plain-text fallback for receipts", author: "erin" }],
  reviewFirst: [1219, 1211], reviewFirstAt: {},
  modes: {},
  // Review focus (2.27.0) and the PRs you already reviewed: they wait on their author, or you approved them.
  focus: null,
  reviewed: [{ n: 1192, repo: "storefront", title: "Search: the empty state names the filter", author: "bob", state: "author" }, { n: 1201, repo: "storefront", title: "Invoices: round the tax line once", author: "carol", state: "author" },
    { n: 1161, repo: "storefront", title: "Product page: lazy-load the gallery", author: "alice", state: "approved" }, { n: 1198, repo: "storefront", title: "Settings: let admins rename a store", author: "erin", state: "approved" }],
  // Run anyway clicks on held reviews: PR number -> { at, provider? }.
  anyway: {},
  job: { kind: "build", target: 418, title: ISSUES[418], start: T0 - 23 * MIN, step: "running the unit tests it touched", runDir: "build-418-demo" },
  queue: [433, 409, 414],
  // Priorities and deadlines (2.31): what the demo's issues say on GitHub. Changing one in the page changes it here.
  priorities: { "octo-org/storefront#421": { priority: "urgent", due: demoDay(1) }, "octo-org/storefront#395": { priority: "urgent", due: null }, "octo-org/storefront#436": { priority: "normal", due: demoDay(3) }, "octo-org/specs#92": { priority: "high", due: demoDay(-2) } },
  skipped: SKIPPED.map((r) => ({ ...r })),
  sync: syncInit(),
  needs: [
    // Two questions with options (2.34): one whose writer sent plain words, and an older one that is said again when opened.
    { key: "jam:1200:demo", severity: "high", owner: "you", text: "PR 1200 needs your choice: Should the address leave the packing label, or shrink?", status: "A job looked into why this PR was stuck and found more than one way out.", since: T0 - 3 * H, link: "https://github.com/octo-org/storefront/pull/1200",
      notes: ["1. Drop the address (recommended): the label shows the name and the code only. Risk: a lost box is harder to send back.", "2. Shrink the text: everything stays, in a smaller size. Risk: hard to read in dim light."],
      plain: { ask: "Should the address stay on the box label?", what: ["The label on each box is too full.", "The printer cuts off the last line.", "So the packer cannot read the code."], example: "One box last week had half a code on it.",
        picture: { before: "Name, address, half a code", after: "Name and the full code" }, options: [{ label: "Take the address off", leadsTo: "The code always fits.", risk: "A lost box is harder to send back." }, { label: "Make the words smaller", leadsTo: "Everything stays on the label.", risk: "It is hard to read in dim light." }],
        pick: 0, why: "The packer needs the code on every box.", notChecked: ["how often a box gets lost"] },
      actions: [{ label: "Drop the address", verb: "jam-pick", args: ["1200", "0"], primary: true }, { label: "Shrink the text", verb: "jam-pick", args: ["1200", "1"] }, { label: "Open PR", url: "https://github.com/octo-org/storefront/pull/1200" }] },
    { key: "jam:1196:demo", severity: "high", owner: "you", text: "PR 1196 needs your choice: Should the weekly revenue chart gate behind the reporting migration, or ship against the legacy endpoint with a follow-up to rebase onto the new schema?", status: "A job looked into why this PR was stuck and found more than one way out.", since: T0 - 30 * H, link: "https://github.com/octo-org/storefront/pull/1196",
      notes: ["1. Ship on the legacy endpoint (recommended): the chart goes live now on the old numbers, and a follow-up PR moves it after the migration. Risk: the chart must be changed twice.", "2. Wait for the migration: the PR stays blocked until the new schema is live. Risk: shops see no chart until then."],
      actions: [{ label: "Ship on the legacy endpoint", verb: "jam-pick", args: ["1196", "0"], primary: true }, { label: "Wait for the migration", verb: "jam-pick", args: ["1196", "1"] }, { label: "Open PR", url: "https://github.com/octo-org/storefront/pull/1196" }] },
    { key: "build-409", severity: "medium", owner: "you", text: "Issue 409 failed 3 builds and is waiting.", status: "The builder stopped retrying after 3 failures. Fix the cause (often an expired login), then build it again.", since: T0 - 50 * MIN,
      actions: [{ label: "Build again now", verb: "build", args: ["409"] }, { label: "Open issue", url: "https://github.com/octo-org/storefront/issues/409" }],
      // A hand-off that opened, but on the long-lived token because the account's interactive login had ended.
      handoff: { to: "claude", state: "warn", text: "Sent to Claude (opus, primary account), on the long-lived token without the phone link: the primary account (you@example.com) needs signing in again (its login reached its time limit).", log: "handoff:demo.md", logLabel: "Open the pack", cmd: "claude auth login --email you@example.com", cmdLabel: "Sign in with" } },
    { key: "repeat-check", severity: "medium", owner: "you", text: "Repeating: reviews failed 4 times in 2 hours (check failed: GitHub request timed out).", status: "The same failure keeps coming back; retrying alone won't help.", since: T0 - 70 * MIN,
      handoffKey: "5e1f0c2a9b7d", actions: [{ label: "Show in Activity", go: "activity", filter: "reviews" }] }, // the Fix buttons are added when the state is sent
    { key: "base", severity: "high", owner: "auto", text: "The review base failed to refresh.", status: "Fixing itself: retrying with a clean copy (try 2 of 3). Reviews use the last good base meanwhile.", since: T0 - 31 * MIN,
      actions: [{ label: "Show log", log: "fix:base-refresh.log" }] },
    { key: "pr-1188", severity: "medium", owner: "waiting", text: "PR 1188 has waited 2 days for a teammate's review.", status: "Waiting on a reviewer. Nothing for the builder to do until then.", since: T0 - 2 * D - 3 * H,
      actions: [{ label: "Open PR", url: "https://github.com/octo-org/storefront/pull/1188" }] },
  ],
  usageAt: T0 - 12 * MIN,
  baseStatus: "building",
  mine: [], // the visitor's own clicks, shown under "Your actions"
};
// `--limits normal` (or PITWALL_DEMO_LIMITS=normal): the review account has room and every job runs on step 1.
// Default: the review account's 5 hours is nearly full, so some jobs move down the fallback steps.
const LIMITS_NORMAL = (process.argv.includes("--limits") && process.argv[process.argv.indexOf("--limits") + 1] === "normal") || process.env.PITWALL_DEMO_LIMITS === "normal";
const REVIEW_FIVE = LIMITS_NORMAL ? 0.44 : 0.97;
const ENDS = { primary: T0 + 2.7 * D, review: T0 + 2.7 * D, codex: T0 + 4.1 * D, five: T0 + 2.4 * H };

// Settings the demo brain offers (the real brain sends its own catalog). Each: group (the card it sits in), section
// (a small heading inside it), label, one line of help, a control, and for a switch what On and Off do. "advanced"
// folds a row under More settings; without it numbers fold and switches show.
const RULES = [
  ["builder.board.releaseDate","Builder","Project board","Selected GitHub release date","Choose which dated Todo cards can start.","text","2027-01-15",{textKind:"phrase"}],
  ["builder.skipBlockedIssues", "Builder", "Picking issues", "Skip issues labelled Blocked", "Issues waiting on someone else are left alone.", "bool", true, { on: "Blocked issues wait until the label comes off.", off: "Blocked issues are built too, even if they wait on someone." }],
  ["builder.lightStopsBuilds", "Builder", "Picking issues", "Light mode stops new builds", "Light mode exists only in Make it last until reset, and only when every Claude account is over the light mark. Codex builds still start.", "bool", true, { on: "In light mode, new Claude builds wait; fixes, merges and Codex builds still start.", off: "New Claude builds start in light mode too." }],
  ["builder.mergeWhilePaused", "Builder", "Merging", "Keep merging while paused", "Pausing the builder stops new builds and fixes. With this on, a paused builder still merges ready PRs (approved, green, clean); no model job runs. With it off, a pause stops merges too.", "bool", false, { on: "A paused builder still merges ready PRs.", off: "A paused builder merges nothing." }],
  ["builder.mergeReady", "Builder", "Merging", "Merge ready PRs at once", "An approved, green PR with no open thread is merged right away.", "bool", false, { confirm: "Turn on? The builder will merge approved, green PRs by itself.", on: "Approved and green means merged within 5 minutes.", off: "Approved PRs wait for you to merge them." }],
  ["builder.starts24h", "Builder", "Limits", "Job starts in 24 h", "Most jobs the builder may start in 24 hours.", "num", 0, { min: 0, max: 500, unit: "jobs", zeroMeans: "no limit" }],
  ["builder.fixRounds24h", "Builder", "Limits", "Fix rounds per PR in 24 h", "Fix rounds one PR may get in 24 hours before it waits for you.", "num", 3, { min: 0, max: 50, unit: "rounds", zeroMeans: "no limit" }],
  ["builder.waitForReviewsMin", "Builder", "Limits", "Wait for running reviews", "A build or fix waits this long for running reviews to finish. No effect while builds go first (the default).", "num", 45, { min: 0, max: 240, unit: "min", zeroMeans: "start at once" }],
  ["builder.idleDraftHours", "Builder", "Limits", "Finish untouched drafts after", "An untouched draft PR is finished and opened for review after this long.", "num", 2, { min: 0, max: 72, unit: "hours" }],
  ["builder.capMin.build", "Builder", "Time limits", "Time cap for a build", "A build job is stopped after this long.", "num", 100, { min: 5, max: 600, unit: "min" }],
  ["builder.capMin.fix", "Builder", "Time limits", "Time cap for a fix", "A fix job is stopped after this long.", "num", 50, { min: 5, max: 600, unit: "min" }],
  ["review.oneWhileBuilderBusy", "Reviews", "", "One review while the builder builds", "Keeps the PC and the account calm during a build.", "bool", true, { on: "Only one review runs while a build or fix runs.", off: "All review slots run, even during a build." }],
  ["review.finishPopup", "Reviews", "", "Pop-up when a review ends", "A small window with a sound when a review finishes.", "bool", true, { on: "You hear and see each finished review.", off: "Reviews finish quietly; check the Reviews page." }],
  ["review.checkEveryMin", "Reviews", "", "Look for new PRs every", "How often the reviewer checks GitHub while nothing is running.", "num", 5, { min: 1, max: 60, unit: "min" }],
  ["review.criticalMinLines", "Reviews", "", "Smallest change for a critical review", "Changes to money, login, migrations or infra get the long critical review from this many changed lines.", "num", 0, { min: 0, max: 5000, unit: "lines", zeroMeans: "any size" }],
  ["priority.urgentBeforeFixes", "Builder", "", "Urgent and Do next builds go before routine PR fixes", "Approved merges always go first. Off puts every PR fix before any new build.", "bool", true, { on: "A Do next or urgent issue starts before fixes on other open PRs.", off: "Every PR fix goes before any new build." }],
  ["priority.dueSoonDays", "Builder", "", "Days before a deadline to warn and move it up", "The first warning shows this many days before. It is raised again 1 day before, on the day and when overdue.", "num", 3, { min: 1, max: 30, unit: "days" }],
  ["usage.lightAt", "Usage and accounts", "", "Usage that turns light mode on", "Light mode (fewer jobs) starts when every usable account is over this. Only in Make it last until reset.", "num", 80, { min: 50, max: 100, unit: "%", advanced: false }],
  ["usage.pauseAt", "Usage and accounts", "", "Usage that pauses the part", "The builder or reviews pause when every usable account is over this. The builder keeps going while Codex can build.", "num", 95, { min: 50, max: 100, unit: "%", advanced: false }],
  ["usage.fallback", "Usage and accounts", "", "Step down when limits run low", "Before each job, check the 5-hour window and pick a cheaper step if needed.", "bool", true, { on: "Jobs keep going on a smaller model or fewer at once.", off: "Jobs wait until the account has room again." }],
  ["pc.guard", "PC and upkeep", "", "Watch for runaway programs", "Every 5 minutes, checks which programs keep the CPU busy.", "bool", true, { on: "A card tells you when a program hogs the CPU.", off: "Nothing watches the CPU." }],
  ["handoff.default", "Hand-offs", "", "Fix button uses", "Every Needs you card gets a Fix button for each agent the brain offers, plus Copy context. This one comes first and is the main button.", "choice", "claude", { choices: ["claude", "codex", "gemini"], choiceLabels: { claude: "Claude", codex: "Codex", gemini: "Gemini CLI" } }],
  ["keepalive.on", "PC and upkeep", "", "Keep Pitwall's background parts running", "Every minute the brain checks its background parts (review watcher, builder checks, daily sync, this panel) and starts one that stopped when nobody asked it to; the panel does the same for the brain's watch. A part you stopped with its own switch stays stopped. After 4 failed starts in an hour you get one alert and a Start button under Overview, Health.", "bool", true, { on: "A part that stops by itself is started again within a few minutes.", off: "Nothing restarts a part that stops; Health still shows it." }],
  ["pc.restartCard", "PC and upkeep", "", "Suggest a restart when needed", "Shows a card when Windows or Docker needs a restart.", "bool", true, { on: "You get a card with a Restart when idle button.", off: "No restart suggestions." }],
  ["pc.restartWaitMin", "PC and upkeep", "", "Most minutes to wait for running jobs", "After Restart when idle, running jobs may finish for this long.", "num", 30, { min: 5, max: 240, unit: "min" }],
].map(([key, group, section, label, help, type, dflt, o = {}]) => ({ id: key.replace(/./g, "-"), key, group, section: section || group, label, help, type, default: dflt, ...o }))
  .concat(USAGE_CATALOG.map((r) => ({ ...r, id: r.key.replace(/\./g, "-"), group: "Usage and accounts" })));
// When CI didn't run: the same rows a real brain sends (core/citrigger.mjs), after the Limits rows.
RULES.splice(RULES.findIndex((r) => r.key === "builder.capMin.build"), 0, ...ciRows({ group: "Builder", section: "CI that didn't run", setIn: "the builder's config.json, ciCommand",
  keys: { method: "builder.ciTrigger", comment: "builder.ciTriggerText", workflow: "builder.ciTriggerWorkflow", url: "builder.ciTriggerUrl", command: "builder.ciCommand", wait: "builder.ciTriggerWaitMin" } }));
// The panel server's own switches (server/panel-settings.mjs) in the demo: one Docker row has no command yet, so it shows
// what it needs first. Kept in memory only. tokenEnv names a variable that is always set; its value is never used.
export const panelConfig = () => {
  const view = { view: "view://demo" }, id = "0".repeat(8) + "-0000-0000-0000-" + "0".repeat(12);
  return { keepAlive: { heartbeat: "demo", start: ["demo"] }, dockerEngine: { on: true }, notion: { on: true, owner: { notionUser: `user://${id}`, github: "you" }, repos: ["octo-org/storefront"], requests: view, plan: view, releases: view,
    sync: { on: true, dataSource: `collection://${id}`, tokenEnv: "PATH", mergeUpdates: { on: false, unattended: false, since: "2026-12-18T00:00:00Z", live: { "octo-org/storefront": { branch: "production" } } } } } };
};
// What the demo's model answers when an old question is opened, by the question's own words.
export const plainAnswers = {
  "What should happen now?": { ask: "Should Claude look for the cause?", what: ["The reviews keep failing.", "They failed 4 times in 2 hours.", "Trying again does not help."], options: [{ label: "Let Claude look into it", leadsTo: "It opens a job that looks into it with you." }, { label: "Leave it for now", leadsTo: "Nothing happens. The card stays here." }], pick: 0, why: "It is the one step this card offers." },
  "Should the weekly revenue chart gate behind the reporting migration, or ship against the legacy endpoint with a follow-up to rebase onto the new schema?": { ask: "Should the new chart go live now, or wait?", what: ["A new chart shows a shop its sales each week.", "The numbers are moving to a new place soon."], example: null,
    picture: { before: "Shops see no chart", after: "Shops see the chart now" }, options: [{ label: "Show it now", leadsTo: "The chart goes live with the old numbers.", risk: "We must change it a second time." }, { label: "Wait for the move", leadsTo: "The chart comes after the numbers have moved.", risk: "Shops see no chart until then." }], pick: 0, why: "The card's writer picked it.", notChecked: ["when the move is done", "why it is best: the card gives no reason"] },
};
const AUTHORS = { me: "you", pr: { 1203: "alice", 1207: "bob", 1211: "carol", 1215: "dana", 1219: "alice", 1222: "dana", 1224: "erin", 1188: "you", 1196: "you" }, issue: { 402: "dana", 409: "you", 411: "dana", 418: "you", 421: "erin", 433: "you" } };

const demoBoardRows=[
  {item:"demo1",type:"issue",repo:"octo-org/storefront",n:120,title:"Improve search filters",values:{status:"Engineering",target:null,priority:2},local:{state:"",prs:[]}},
  {item:"demo2",type:"issue",repo:"octo-org/specs",n:121,title:"Clarify delivery window",values:{status:"Review / Clarification",target:"2027-01-15",priority:9},local:{state:"Needs a decision",next:"Which delivery window should apply?",prs:[]}},
  {item:"demo3",type:"issue",repo:"octo-org/storefront",n:122,title:"Remember sorting preference",values:{status:"Todo",target:"2027-01-15",priority:5},local:{state:"Queued",prs:[]}},
  {item:"demo4",type:"issue",repo:"octo-org/storefront",n:123,title:"Fix account navigation",values:{status:"In Progress",target:"2027-01-15",priority:4},local:{state:"Implementing",next:"Checking the regression",prs:[{repo:"octo-org/storefront",n:1024}]}},
  {item:"demo5",type:"issue",repo:"octo-org/storefront",n:124,title:"Improve accessible labels",values:{status:"Ready for Release",target:"2027-01-15",priority:1},local:{state:"",prs:[{repo:"octo-org/storefront",n:1025,merged:true}]}},
];
export function state() {
  const s = baseState(), p = demoPriority(s.buildQueue), cards = p.cards.map((c) => ({ ...c, since: iso(T0 - 40 * MIN) }));
  const top = s.needsYou.filter((n) => n.severity === "high"), rest = s.needsYou.filter((n) => n.severity !== "high");
  return { ...s, issuePriority: p.state, issueAnalysis: anSummary(), needsYou: [...top, ...cards, ...rest] };
}
function baseState() {
  const now = Date.now(), last = usageHistory.at(-1);
  const prs = [
    ...W.reviews.map((r) => { const elapsed = Math.round((now - r.start) / MIN); return { kind: "review", n: r.n, repo: r.repo, title: r.title, status: "active", lane: r.lane, model: r.lane === "critical" ? W.settings["review.criticalModel"] : W.settings["review.model"], account: "review", elapsed, typical: r.lane === "critical" ? 35 : 25, by: hhmm(r.start + (r.lane === "critical" ? 35 : 25) * MIN), over: elapsed > 30, step: r.step }; }),
    ...W.waiting.map((r) => ({ kind: "review", n: r.n, repo: r.repo, title: r.title, author: r.author, status: "waiting", lane: "light", sharedLane: null })),
  ];
  const job = W.job && W.control.builder !== "stopped" ? { ...W.job, elapsed: Math.round((now - W.job.start) / MIN), quietMin: 1, model: W.settings["builder.model"], account: "primary" } : null;
  const acc = (key, email, role, week, five, doing) => ({ key, label: `Claude ${key}`, dir: `~/.claude-${key}`, email, role, doingNow: doing, login: "ok", loginExpires: "2027-06-30", fiveHour: five, week, fiveResets: ENDS.five, weekResets: ENDS[key], readAt: iso(W.usageAt) });
  const st = (p) => ({ state: W.control[p], since: iso(T0 - 3 * H) });
  return {
    control: { ...Object.fromEntries(SWITCHES.map((k) => [k, st(k)])), buildFirst: W.queue, reviewFirst: W.reviewFirst },
    prs: [
      { n: 1188, title: "Invoices: show the tax line per country", url: "https://github.com/example/storefront/pull/1188", base: "development", draft: false, decision: "CHANGES_REQUESTED", ci: "green", changesBy: ["sam"], checkedAt: iso(now - 4 * MIN) },
      { n: 1196, title: "Dashboard: weekly revenue chart", url: "https://github.com/example/storefront/pull/1196", base: "development", draft: false, decision: "APPROVED", ci: "waiting", changesBy: [], checkedAt: iso(now - 4 * MIN) },
      { n: 1200, title: "Shipping: adjust the packing label", url: "https://github.com/example/storefront/pull/1200", base: "development", draft: false, decision: "APPROVED", ci: "green", changesBy: [], checkedAt: iso(now - 4 * MIN) },
      { n: 1205, title: "Search: remember the last filter", url: "https://github.com/example/storefront/pull/1205", base: "development", draft: true, decision: "REVIEW_REQUIRED", ci: "none", changesBy: [], checkedAt: iso(now - 4 * MIN) },
      { n: 214, repo: "octo-org/specs", title: "Specs: the refund webhook retry rules", url: "https://github.com/octo-org/specs/pull/214", base: "main", draft: false, decision: "REVIEW_REQUIRED", ci: "green", changesBy: [], checkedAt: iso(now - 4 * MIN) },
    ],
    issueSync: syncView(W.sync, hhmm),
    modes: demoModes(),
    // Free disk space and the brain's own extra parts (docs/state-schema.md: disk, parts).
    disk: { at: iso(now - 4 * MIN), free: 62.4, limits: { on: true, low: 40, tight: 15, stop: 5 }, history: [{ at: iso(now - 5 * H), what: "Docker's unused build cache", gb: 8.6 }] },
    projectBoard: {owner:"octo-org",number:5,me:"alex",todo:"Todo",releaseDate:W.rules["builder.board.releaseDate"]??"2027-01-15",releaseSetting:"rule.builder.board.releaseDate",requireRelease:true,canWrite:true,stale:false,at:Date.now(),title:"Product Roadmap (demo)",columns:["Engineering","Review / Clarification","Todo","In Progress","Ready for Release","Released"],projects:[{owner:"octo-org",number:5,title:"Product Roadmap (demo)"}],rows:demoBoardRows},
    projects: demoProjects(),
    // Up next: what you put first, in your order, with what happens to each (the brain's upNext).
    upNext: {
      build: W.queue.map((n) => ({ n, title: ISSUES[n] ?? SKIPPED.find((r) => r.issue === n)?.title ?? "", why: W.job?.target === n ? "Running now." : W.job ? `Waits: the builder is building issue ${W.job.target} (one job at a time). Then: starts when the builder is free.` : W.reviews.length ? "Waits: a review is running; builds start after it." : "Starts next.", stuck: false })),
      // A PR from another repository carries its repo; a pick that cannot start as things are carries status "stuck".
      review: W.reviewFirst.map((n) => { const w = W.waiting.find((r) => r.n === n); return { n, repo: w?.repo, title: w?.title ?? "", why: W.reviews.some((r) => r.n === n) ? "Reviewing now." : w?.repo === "docs" ? "Won't start as things are: the docs repository has no review checkout set up." : "Waits for a free review slot; it goes first.", stuck: false, status: w?.repo === "docs" ? "stuck" : "queued" }; }),
    },
    // Build queue: Up next and Next in line as one list, in the order the builder takes the work (the brain's buildQueue).
    buildQueue: (() => {
      const t = (n) => ISSUES[n] ?? SKIPPED.find((r) => r.issue === n)?.title ?? "";
      const rows = [];
      if (job) rows.push({ n: +job.target, pr: null, title: job.title ?? t(+job.target), kind: "build", source: W.queue.includes(+job.target) ? "you" : "auto", status: "running", when: `Running now, ${job.elapsed} min in.`, what: `Builds issue ${job.target}.` });
      rows.push({ n: 411, pr: 1196, title: "Dashboard: weekly revenue chart", kind: "merge", source: "auto", status: "queued", what: "Merge PR 1196: approved and every check green." });
      rows.push({ n: 402, pr: 1188, title: "Invoices: show the tax line per country", kind: "fix", source: "auto", status: "queued", what: "A fix on PR 1188: Maya asked for changes." });
      for (const n of W.queue.filter((n) => +job?.target !== n)) rows.push(SKIPPED.some((r) => r.issue === n) ? { n, pr: null, title: t(n), kind: "build", source: "you", status: "stuck", what: "Won't start: it is held for your okay on the Issues tab." } : { n, pr: null, title: t(n), kind: "build", source: "you", status: "queued", what: `Builds issue ${n}.` });
      for (const n of [421, 433, 436].filter((n) => !W.queue.includes(n))) rows.push({ n, pr: null, title: t(n), kind: "build", source: "auto", status: "queued", what: `Builds issue ${n}: assigned to you, no PR yet.` });
      { // the same order as the real builder: Do next, urgent, near deadlines, then the rest (core/issue-priority.mjs)
        const ctx = { pins: W.queue, today: dayIn(now, "UTC"), soon: 3 }, it = (r) => ({ priority: "normal", due: null, ...W.priorities[`octo-org/storefront#${r.n}`], n: r.n });
        for (const r of rows) Object.assign(r, { priority: it(r).priority, due: it(r).due, whyNext: whyNext(it(r), ctx) });
        const key = (r) => (r.status === "running" ? -1 : workKey(r.kind, tierOf(it(r), ctx)));
        rows.sort((x, y) => (x.status === "stuck") - (y.status === "stuck") || key(x) - key(y) || compareIssues(ctx)(it(x), it(y)));
      }
      let pos = 0, first = true;
      for (const r of rows) {
        if (r.status === "stuck") continue; // a pick that won't start has no place in line
        r.pos = ++pos;
        if (r.status === "running") continue;
        if (r.kind === "merge") { r.when = "Starts next, next to the running job (merges are light)."; continue; }
        r.when = first ? (job ? `Starts after the build of issue ${job.target} finishes.` : W.reviews.length ? "Starts next, next to the running review." : "Starts next.") : "After the one above.";
        first = false;
      }
      return rows;
    })(),
    reviews: { state: W.control.reviews, headline: `Reviewing ${W.reviews.length} PRs side by side · ${W.waiting.length} waiting | Codex preferences: gpt-6.2-sol, then gpt-6.1-mini`, checkedMin: 1, held: 0,
      // A review you picked that the daily allowance holds (2.28.0): Claude primary keeps the rest of today's allowance
      // for builds, and both Claude accounts still have room, so Run anyway and Run on either account are offered.
      paceHeld: demoMode() === "spread" && W.waiting.some((r) => r.n === HELD) && !W.reviews.some((r) => r.n === HELD) ? [{ repo: "storefront", n: HELD, head: null,
        why: "allowance: Claude primary keeps its last 0.4% of today's allowance for builds (builds before reviews); next share at 00:00", until: new Date(Date.now() + 30 * 60_000).toISOString(),
        brakes: [{ provider: "primary", label: "Claude primary", state: "allowance", left: 0.004, limit: 0.12, spent: 0.116, nextAt: nextMidnight(), forBuilds: true, resetsAt: ENDS.primary }],
        roomFor: [{ id: "primary", label: "Claude primary" }, { id: "review", label: "Claude review" }], picked: W.reviewFirst.includes(HELD), actions: ["run-anyway"],
        ...(W.anyway[HELD] ? { runAnyway: W.anyway[HELD] } : {}) }] : [] },
    watcher: { state: W.control.reviews, prs },
    team: demoTeam(),
    builder: { state: W.control.builder, since: iso(T0 - 3 * H), enabled: W.control.builder === "on", mergeWhilePaused: W.rules["builder.mergeWhilePaused"] === true, readyToMerge: [1160], readyCheckedAt: iso(now - 9 * MIN), job, pausedUntil: null, eligible: 2 + W.queue.length, checkedMin: 2, buildFirst: W.queue },
    builderDetail: {
      job,
      // A second slot: a fix on a PR runs beside the build (brains with several job slots send jobs).
      jobs: [...(job && W.control.builder !== "stopped" ? [job] : []), ...(job && W.control.prs !== "stopped" ? [{ kind: "fix", target: "1188", title: "Invoices: show the tax line per country", elapsed: 9, quietMin: 1, step: "answering the reviewer's two threads", model: "codex", account: "codex", why: "a reviewer asked for changes", runDir: "fix-1188-demo" }] : [])],
      localWork: { state: "review-patch-ready", providerLabel: "Codex", target: "421", readyCount: 2, unsubmitted: true },
      openPrs: [
        { n: 1188, issue: 402, url: "https://github.com/example/storefront/pull/1188", title: "Invoices: show the tax line per country", decision: "REVIEW_REQUIRED", wait: "Waits for a teammate's review. Sam asked to keep the tax line hidden for countries without VAT, and the fix is pushed; the open thread about rounding stays until Sam answers whether totals round per line or per invoice." },
        { n: 1196, issue: 411, title: "Dashboard: weekly revenue chart", decision: "APPROVED", held: null, wait: "CI on the latest push" },
      ],
      queue: [
        { kind: "merge", target: "1196", title: "Dashboard: weekly revenue chart", why: "approved; merges once CI is green" },
        { kind: "fix", target: "1188", title: "Invoices: show the tax line per country", why: "a reviewer asked for changes" },
        ...W.queue.map((n) => ({ kind: "build", target: String(n), title: ISSUES[n] ?? SKIPPED.find((r) => r.issue === n)?.title ?? "", why: "assigned to you, no open PR" })),
        ...[421, 433].filter((n) => !W.queue.includes(n)).map((n) => ({ kind: "build", target: String(n), title: ISSUES[n] ?? "", why: "assigned to you, no open PR" })),
      ],
      decisions: decisions(), skipped: W.skipped,
    },
    myPrs: demoMyPrs(W, now),
    // Patches a coding agent wrote on this PC and has not pushed (the brain's builderChecks, docs/state-schema.md).
    builderChecks: [
      // at: when it was saved; checkedAt: when its own check finished (both optional). Rows stay in view until they become a PR; dropped and superseded ones fold.
      { n: "421", by: "codex gpt-6.2-sol", checker: "codex gpt-6.1-mini", phase: "Checks incomplete · 0 findings. Still needed: tests, typecheck.", status: "Checks incomplete · 0 findings", writtenOffline: true, missing: ["tests", "typecheck"], pushedBy: "Claude", at: iso(now - 50 * MIN) },
      { n: "433", by: "codex gpt-6.2-sol", checker: "codex gpt-6.1-mini", phase: "Changes suggested · 2 findings. Still needed: tests.", status: "Changes suggested · 2 findings", writtenOffline: true, missing: ["tests"], pushedBy: "Claude", at: iso(now - 2 * D - 3 * H), checkedAt: iso(now - 2 * D - 2 * H) },
    ],
    base: { status: W.baseStatus, at: hhmm(T0 - 31 * MIN) + " UTC" },
    docker: "up",
    stack: { missing: [], unhealthy: [] },
    watch: { alive: true, lastRunMin: 1 },
    background: { on: W.rules["keepalive.on"] !== false, checkedAt: iso(Date.now() - MIN), parts: [
      { key: "reviews", name: "Review watcher", state: "running", text: "running", start: false },
      { key: "panel", name: "Panel", state: "running", text: "running", start: false },
      { key: "builder", name: "Builder checks", state: "running", text: "running", start: false },
      W.syncStarted ? { key: "sync", name: "Issue sync", state: "running", text: "on schedule", start: false } : { key: "sync", name: "Issue sync", state: "failed", text: "stopped, could not start it, last seen 26 h ago", start: true },
    ] },
    ci: { label: "CI", color: "g", text: "main green", blocked: false },
    usage: { at: iso(W.usageAt), codex: { week: last.codex, weekResets: ENDS.codex } },
    // Improvement engine: a brain sends improve; the demo shows a made-up week.
    improve: {
      at: iso(T0 - 40 * MIN), cost: { total: { calls: 3, usd: 0.42, seconds: 410 } },
      steps: [{ family: "npx vitest", n: 338, sec: 16380, err: 6, minutes: 273 }, { family: "npx tsc", n: 132, sec: 9300, err: 4, minutes: 155 }, { family: "sleep", n: 94, sec: 17820, err: 0, minutes: 297 }],
      trials: [{ step: "npx vitest", ok: true, same: true, oldMs: 4226, newMs: 1113 }, { step: "npx tsc", ok: true, same: true, oldMs: 5121, newMs: 332 }],
      defaults: [{ id: "npx-vitest", on: true, step: "npx vitest", use: "the tool's own binary", why: "same program (4.0.1), 4.2 s -> 1.1 s (3.8x)", evidence: { weekRuns: 338 } }],
      models: [{ tier: "strong", from: "model-6.1", to: "model-6.2" }],
      suggestions: [{ step: "sleep", minutes: 297, ideas: [{ use: "Wait for the real condition with a short poll, keeping the old time as the limit", question: false }, { use: "Install a file watcher", question: true, why_question: "needs a new tool installed: your call" }] }],
    },
    // Recorded results per kind of work (2.33): a brain sends modelResults; the demo shows a made-up month.
    modelResults: {
      at: iso(T0 - 20 * MIN), windowDays: 45, minRuns: 15, on: true,
      rows: [
        { kind: "build", lane: "light", model: "Opus", why: "Opus: ships 90% of all builds over 135 runs at about $5.91", others: [{ model: "Coding CLI", ok: false, why: "Coding CLI on light builds: 22% good against 90% (Opus over all builds)" }],
          models: [{ model: "Coding CLI", runs: 41, items: 13, rate: 0.22, rework: 1.4, usd: 3.09 }, { model: "Opus", runs: 2, items: 2, rate: 1, rework: 0, usd: 8.19 }] },
        { kind: "fix", lane: "screens", model: "Opus", why: "Opus: ships 94% of screens fixes over 139 runs at about $1.63", others: [],
          models: [{ model: "Opus", runs: 139, items: 70, rate: 0.94, rework: 1.2, usd: 1.63 }] },
        { kind: "review", lane: "light", model: "Opus", why: "Opus: 81% of light reviews left nothing for a person to add over 254 runs at about $1.48", others: [],
          models: [{ model: "Opus", runs: 254, items: 194, rate: 0.81, rework: 0.1, usd: 1.48 }] },
        { kind: "merge", lane: null, model: "Sonnet", why: "Sonnet: the cheapest proven for merges, ships 97% of merges over 38 runs at about $0.25 (best: Opus 100% at $0.58)", others: [{ model: "Opus", ok: true, why: "the strongest: 100% good over 52 runs" }],
          models: [{ model: "Opus", runs: 52, items: 52, rate: 1, rework: 0, usd: 0.58 }, { model: "Sonnet", runs: 38, items: 37, rate: 0.97, rework: 0, usd: 0.25 }] },
      ],
    },
    providerRouting: (() => {
      const usage = { at: iso(W.usageAt), providers: {
        primary: { week: last.primary.week, fiveHour: 0.31, weekResets: ENDS.primary, fiveResets: now + 2 * H },
        review: { week: last.review.week, fiveHour: REVIEW_FIVE, weekResets: ENDS.review, fiveResets: now + H },
        codex: { week: last.codex, weekResets: ENDS.codex },
      } };
      // Recent decisions: the same engine on a few past jobs (a real brain reads them from its decisions log).
      const recent = [[14, "418", "build", "light"], [52, "1203", "fix", "screens"], [118, "409", "fix", "critical"], [205, "1196", "finish", "light"]]
        .map(([min, target, kind, size]) => ({ at: iso(T0 - min * MIN), target, kind, lane: size, ...decisionBrief(routeConfig(), route({ kind, size }, { config: routeConfig(), usage, now, history: [] })) }));
      return routingState({ config: routeConfig(), now, history: [], usage, recent });
    })(),
    accounts: [
      acc("primary", "builder@example.com", "builder", last.primary.week, 0.31, job ? [`${job.kind} ${job.target}`] : []),
      acc("review", "reviews@example.com", "reviews", last.review.week, REVIEW_FIVE, W.reviews.map((r) => `review ${r.n}`)),
    ],
    routing: {
      prefs: { ...W.prefs }, defaults: { primary: { mode: "auto", weekCap: 100, fiveCap: 100 }, review: { mode: "auto", weekCap: 100, fiveCap: 100 }, codex: { weekCap: 60 } },
      picks: [
        { text: `build → primary account (primary week ${Math.round(last.primary.week * 100)}%, still under its cap)`, model: W.settings["builder.model"] },
        { text: "review → review account (reviews stay on the review account)", model: W.settings["review.model"] },
        { text: "merge → primary account (short job, cheapest model)", model: W.settings["builder.mergeModel"] },
      ],
      isDefault: JSON.stringify(W.prefs) === JSON.stringify({ primary: { mode: "auto", weekCap: 100, fiveCap: 100 }, review: { mode: "auto", weekCap: 100, fiveCap: 100 }, codex: { weekCap: 60 } }),
    },
    // A seat (q2): paid by time, no usage meter. Resting after a failure and inside its reminder window, so the
    // Accounts card and the Needs-you reminder both show in the demo.
    seats: demoSeats(now),
    scorecard: demoScorecard(now),
    settings: W.settings,
    rules: { reset: true, catalog: RULES, values: W.rules },
    authors: AUTHORS,
    modelChoices: ["fable", "opus", "sonnet", "haiku"],
    phone: { state: "ok", url: "http://my-pc", port: 80 },
    places: [
      { group: "Dev mode", name: "Web app", port: 3000, what: "reloads on save", url: "http://localhost:3000", up: true, note: "branch feat/weekly-chart" },
      { group: "Dev mode", name: "API", port: 4000, what: "health check", url: "http://localhost:4000/health", up: true },
      { group: "Dev mode", name: "Admin", port: 3002, what: "admin portal", url: "http://localhost:3002", up: false },
      { group: "Production build of main", name: "Web app", port: 8000, what: "what users will get", url: "http://localhost:8000", up: true, note: "commit 4f2a9c1" },
      { group: "Production build of main", name: "API", port: 8400, what: "health check", url: "http://localhost:8400/health", up: true },
    ],
    needsYou: [...W.needs.map(({ key, since, handoffKey, ...n }) => ({ ...n, since: iso(since), ...(handoffKey ? { actions: [...n.actions, ...handoffButtons(handoffKey)] } : {}) })), ...seatCards(demoSeats(now)).map((c) => ({ ...c, since: iso(T0 - 2 * 3600e3) }))]
      // The run-out warning (2.28.0): Codex would run out about a day before its reset, as on Accounts.
      .concat(runOutCards({ allowance: { mode: demoMode() }, windows: [{ key: "codex", name: "Codex", state: "on", early: true, earlyH: 26, runsOutAt: ENDS.codex - 26 * H, resetsAt: ENDS.codex }] })),
    extra: {
      verdicts, builds,
      usageHistory: usageHistory.filter((r) => Date.parse(r.at) > now - 8 * D),
      activity: activity(2),
      keeper: { state: "Ready", lastResult: "0", lastRun: hhmm(now - 3 * MIN), nextRun: hhmm(now + 2 * MIN) },
    },
  };
}

export function activity(days) {
  const since = Date.now() - days * D;
  return [...history, ...W.mine].filter((r) => Date.parse(r.t) >= since).sort((a, b) => Date.parse(b.t) - Date.parse(a.t)).slice(0, 3000);
}

// The three hand-off buttons the brain adds to a "Needs you" card, and the pack it would send (made up here).
// The brain decides which agents it offers: any command-line agent can be one (here Claude Code, Codex and Gemini CLI).
const DEMO_AGENTS = [["claude", "Claude", "Opens a session on this PC you can follow and steer."], ["codex", "Codex", "Works in the background and leaves a report on the card."], ["gemini", "Gemini CLI", "Opens a terminal on this PC with the agent working on it."]];
function handoffButtons(key) {
  const first = W?.rules?.["handoff.default"] ?? "claude";
  const order = [...DEMO_AGENTS].sort((x, y) => (y[0] === first) - (x[0] === first));
  return [...order.map(([id, name, how]) => ({ label: `Fix with ${name}`, verb: "handoff", args: [id, key], ...(id === first ? { primary: true } : {}),
    confirm: `${name} gets the card, its logs, the code it comes from and the related settings. ${how} It may change files on this PC (with backups first) and never posts anywhere without you.` })),
    { label: "Copy context", verb: "handoff", args: ["copy", key], copy: true }];
}
const DEMO_PACK = (n) => ["# Pitwall hand-off (demo)", "", "## The card", "", `- Text: ${n.text}`, "", "## Ground rules", "", "1. Back up every file before you change it.", "2. Never post anywhere without asking first.", "3. Log what you changed.", "", "## Files this code lives in", "", "- reviewer/tick.mjs", "- reviewer/runner.mjs", "", "## Activity events (last 4)", "", "12:01 reviews info check failed: GitHub request timed out", "12:31 reviews info check failed: GitHub request timed out", "", "## Related settings", "", "- Look for new PRs every (review.checkEveryMin = 5)"].join("\n");
const note = (text) => W.mine.push({ t: iso(Date.now()), src: "actions", text });
// The Team view (docs/state-schema.md team): every author with what waits on your review, built by core/focus.mjs.
const TEAM = ["alice", "bob", "carol", "dana", "erin"];
const heldN = () => (W.waiting.some((r) => r.n === HELD) ? HELD : null); // the one review the daily allowance holds in the demo
function demoTeam() {
  const url = (repo, n) => `https://github.com/octo-org/${repo}/pull/${n}`;
  const rows = [
    ...W.reviews.map((r) => ({ repo: r.repo, n: r.n, title: r.title, url: url(r.repo, r.n), author: AUTHORS.pr[r.n], target: null, state: "reviewing", why: r.step })),
    ...W.waiting.map((r) => {
      const fd = focusDecision({ focus: W.focus, author: r.author, pickedAt: W.reviewFirstAt[r.n] ?? null });
      const state = !fd.ok ? "paused" : r.n === heldN() ? "held" : W.reviewFirst.includes(r.n) ? "next" : "needs";
      const why = state === "paused" ? fd.why : state === "held" ? "Waiting for the pace: builds go first (Codex would run out about Friday 09:00)." : state === "next" ? "You picked it with Do next; it goes first." : "Waits for a free review slot.";
      return { repo: r.repo, n: r.n, title: r.title, url: url(r.repo, r.n), author: r.author, target: null, state, why };
    }),
    ...W.reviewed.map((r) => ({ ...r, url: url(r.repo, r.n), target: null, why: r.state === "approved" ? "You approved this push." : "You asked for changes; waits for the author." })),
  ];
  return teamView({ rows, focus: W.focus, extraPeople: TEAM });
}
// What you decided on held issues: each goes out 5 seconds after the one before; 416 fails once, to show that state.
function decisions() {
  for (const d of W.decided ?? []) {
    if (d.status === "done" || d.status === "failed") continue;
    if (Date.now() < d.due) { d.status = Date.now() > d.due - 5000 ? "sending" : "waiting"; continue; }
    if (d.fail) { Object.assign(d, { status: "failed", text: "GitHub refused: you are not signed in." }); continue; }
    Object.assign(d, { status: "done", doneAt: iso(Date.now()), text: d.act === "build" ? "The hold is off and the builder has your instruction." : d.act === "ask" ? `Asked ${d.whoName} on GitHub. It comes back here when they answer.` : d.act === "close" ? "Closed on GitHub with the comment." : "Kept for later." });
    const row = W.skipped.find((r) => r.issue === d.issue);
    if (d.act === "build") act("okay", [String(d.issue)]); else if (d.act === "close") W.skipped = W.skipped.filter((r) => r !== row);
    else if (row) Object.assign(row, { group: "waiting", who: d.act === "ask" ? d.whoName : "You, later", line: d.act === "ask" ? `You asked ${d.whoName}.` : "You kept this for later.", decision: null, actions: ["tell", "close", "hide"] });
  }
  return (W.decided ?? []).map(({ due, fail, ...d }) => d);
}
const SHORT = (repo) => String(repo ?? "").split("/").pop();
// Decisions on a PR of yours in another repository (Builder, Needs you): one with options, a suggested pick and evidence,
// one whose options were worked out from its note, one still waiting for options, one that got none, and one posted.
function demoProjects() {
  const repo = "octo-org/specs", url = "https://github.com/octo-org/specs/pull/214", key = repo + "#214", at = iso(T0 - 50 * MIN);
  const card = (id, o) => ({ id, point: o.question, question: o.question, label: o.label ?? null, link: url + "#discussion_r" + id, raisedBy: ["maya"], options: [], pick: null, why: null, evidence: [], derived: false, status: "open", at, mine: null, stuck: null, ...o });
  const cards = [
    card("a1b2c3d4", { label: "Retry limit", question: "Should the refund webhook stop retrying after 5 tries or after 24 hours?", options: [{ text: "After 5 tries", why: "The payments guide caps every webhook at 5 tries." }, { text: "After 24 hours", why: null }], pick: 0, why: "The payments guide caps every webhook at 5 tries.",
      plain: { ask: "When should the shop stop trying?", what: ["A buyer gets money back.", "The bank must send the shop a message about it.", "Sometimes that message does not arrive."], example: null, picture: null, options: [{ label: "After 5 tries", leadsTo: "The shop stops, and a person can look." }, { label: "After one day", leadsTo: "The shop tries for 24 hours, then stops." }], pick: 0, why: "The payments guide says 5 tries at most." },
      evidence: [{ path: "guides/payments.md", line: 88, quote: "Every webhook is tried at most 5 times." }, { path: "specs/refunds.md", line: 41, quote: "A refund webhook is retried until it succeeds." }] }),
    card("b2c3d4e5", { label: "Who gets the alert", question: "Should a failed refund webhook alert the on-call person or only the payments channel?", derived: true, options: [{ text: "The on-call person", why: "Money is stuck until someone acts." }, { text: "Only the payments channel", why: null }], pick: 0, why: "Money is stuck until someone acts.", plain: { ask: "Who should hear about it when money is stuck?", what: ["Sometimes money does not go back to a buyer.", "Somebody has to be told."], options: [{ label: "Tell the person on duty", leadsTo: "One person gets a call and acts." }, { label: "Only write it in the team chat", leadsTo: "It waits until somebody reads it." }], pick: 0, why: "The money is stuck until someone acts." } }),
    card("c3d4e5f6", { label: "Retry wording", question: "Rename 'retry window' to 'retry period' everywhere in the spec?", optionsWait: true }),
    card("d4e5f6a7", { label: "Old note", question: "Keep the 2025 note about manual refunds?", optionsTried: 3 }),
    card("e5f6a7b8", { label: "Status page", question: "List the webhook on the status page?", status: "posted", posted: { at: iso(T0 - 20 * MIN), url, commit: "9f8e7d6c5b" } }),
  ];
  return [{ repo, mode: "follow", branch: "main", base: "main", assigned: [], prs: [{ n: 214, title: "Specs: the refund webhook retry rules", url }], checkedAt: iso(Date.now() - 2 * MIN),
    moves: { 214: { why: "Waits for your decisions", on: "you", ready: false, at, head: "abc1234", key, cards } } }];
}
function demoModes() {
  const c = { modes: W.modes };
  const reviews = modes.modeView(c, "reviews", (p) => {
    const n = modes.numberOf(p.key), w = W.waiting.find((r) => r.n === n && SHORT(r.repo) === SHORT(p.key.split("#")[0]));
    if (W.reviews.some((r) => r.n === n)) return { state: "running", title: w?.title ?? "", why: "Being reviewed now." };
    if (w?.repo === "docs") return { state: "held", title: w.title, why: "Can't start: the docs repository has no review checkout set up." };
    return w ? { state: "next", title: w.title, why: "Starts in the next free review place." } : { state: "held", why: "Not waiting for a review right now. It counts as done after its next review, or remove it." };
  });
  const builder = modes.modeView(c, "builder", (p) => {
    const n = Number(p.key), sk = W.skipped.find((r) => r.issue === n);
    if (W.job?.target === n) return { state: "running", title: W.job.title, why: "Being built now." };
    if (n === 1188 || n === 1196) return { kind: "pr", state: "next", title: n === 1188 ? "Invoices: show the tax line per country" : "Dashboard: weekly revenue chart", why: `PR ${n}: fixes and the merge run as they are needed.` };
    if (sk) return { state: "held", title: sk.title, why: `Can't start: ${sk.line ?? sk.reason ?? "held"}.` };
    return { state: "next", title: ISSUES[n] ?? "", why: "Starts when the builder is free." };
  }, { title: "Your Notion requests for the next release", line: "Issues of your Notion requests start too.", items: [
    { ref: "REQ-12", title: "Invoices show the tax per country", state: "moving", why: "PR 1188 waits for its checks." },
    { ref: "REQ-15", title: "A weekly revenue chart", state: "waits", why: "What is left belongs to a teammate." }] });
  return { reviews, builder };
}
// ---- Issue analysis (2.32) in the demo: four groups, three analysed issues, Re-analyze finishes after 8 seconds.
const AN_ROWS = [
  { key: "storefront#412", title: "Checkout: the order total ignores the discount code", url: "https://github.com/octo-org/storefront/issues/412", group: "direct", why: ["assigned to you", "labelled Payments"] },
  { key: "storefront#407", title: "Login: the code screen keeps the old number after Back", url: "https://github.com/octo-org/storefront/issues/407", group: "direct", why: ["you opened it"] },
  { key: "docs#88", title: "Payments: say which currency a refund uses", url: "https://github.com/octo-org/docs/issues/88", group: "action", why: ["it mentions you"] },
  { key: "storefront#399", title: "Search: results flicker while typing", url: "https://github.com/octo-org/storefront/issues/399", group: "module", why: ["depends on payments (named in the text)"] },
  { key: "docs#71", title: "Orders: the cancel window in the order document", url: "https://github.com/octo-org/docs/issues/71", group: "aware", why: ["links to your storefront 412"] },
];
const AN_DONE = {
  "storefront#412": { class: "technical", still: "yes", summary: "The total adds the discount after tax, so a 10% code takes off less than the checkout document says. The fix is in one function.", findings: [{ text: "The order total applies the discount after tax; the checkout document says before tax." }], actions: [{ text: "Apply the discount before tax and add a test for a 10% code.", who: "you" }], blockers: [], classWhy: "The checkout document settles it; no new money rule is needed.", sources: [{ quote: "Discounts apply to the price before tax.", file: "checkout.md", ok: true }] },
  "docs#88": { class: "business", still: "yes", summary: "No document says which currency a refund is paid in when the card currency differs. This is a money rule.", findings: [{ text: "The refund section names the amount but not the currency." }], actions: [{ text: "Ask the owner of payments policy which currency a refund uses.", who: "cto" }], blockers: [{ text: "Waits on the payments policy decision.", who: "cto" }], classWhy: "Refund currency is a money rule, so it is never technical only.", sources: [{ quote: "Refunds return the amount paid.", file: "payments.md", ok: true }] },
  "storefront#399": { class: "unclear", still: "partly", summary: "The flicker shows on slow networks only; no document says how results should load.", findings: [{ text: "Results clear before the new ones arrive." }], actions: [{ text: "Keep the old results until the new ones arrive.", who: "search owner" }], blockers: [], classWhy: "No quoted line could be found, so it is not proven technical.", sources: [] },
};
function anRec(key) {
  const d = AN_DONE[key]; if (!d) return null;
  W.anAt ??= {}; const at = W.anAt[key] ?? iso(Date.now() - 3 * 3600e3);
  const hist = W.anHist?.[key] ?? [];
  return { ...d, at, by: "Demo model", reason: hist.length ? "you asked for it" : "backfill", inputs: {} };
}
function anSummary() { return { on: true, screenedAt: iso(Date.now() - 6 * 60e3), counts: { direct: 2, action: 1, module: 1, aware: 1 }, analysed: Object.keys(AN_DONE).length, running: !!W.anRedo, asked: W.anRedo ? 1 : 0, cap: 0, backfill: true, backfilled: 3, lastPass: iso(Date.now() - 4 * 60e3), paused: "waiting for the builder's job to finish", stats: { relevant: 5, analysed: 3, light: 2, deep: 1, remaining: 2, runs: 4, listUsd: 6.4, paidUsd: 0, paidRuns: 0 } }; }
function anTick() { if (W.anRedo && Date.now() > W.anRedo.due) { const k = W.anRedo.key; W.anHist ??= {}; W.anHist[k] = [{ ...anRec(k), at: W.anAt?.[k] ?? iso(Date.now() - 3 * 3600e3) }, ...(W.anHist[k] ?? [])]; W.anAt[k] = iso(Date.now()); W.anRedo = null; } }
function anList() { anTick(); return { ...anSummary(), groups: ["direct", "action", "module", "aware"].map((g) => ({ id: g, name: { direct: "Your responsibility", action: "Needs your action", module: "Touches your areas", aware: "For awareness" }[g], rows: AN_ROWS.filter((r) => r.group === g).map((r) => { const c = anRec(r.key); return { ...r, updatedAt: iso(Date.now() - 864e5), analysedAt: c?.at ?? null, class: c?.class ?? null, still: c?.still ?? null, next: c ? (c.blockers[0] ? "Blocked: " + c.blockers[0].text : c.actions[0]?.text ?? "") : null, changed: false, moved: false, queued: W.anRedo?.key === r.key }; }) })) }; }
function anGet(key) { anTick(); const r = AN_ROWS.find((x) => x.key === key); if (!r) return { ok: false, error: "not on the list" }; return { ok: true, key, title: r.title, url: r.url, group: r.group, why: r.why, current: anRec(key), history: W.anHist?.[key] ?? [], queued: W.anRedo?.key === key, moved: null, changed: false }; }

export function act(verb, args) {
  const [a,b] = args;
  if(verb==="project-discover"||verb==="project-refresh"||verb==="project-select") return {ok:true,output:"Demo project refreshed"};
  if(verb==="project-move") {
    const row=demoBoardRows.find(r=>r.item===a);
    if(!row||row.values.status!==b||!["Engineering","Review / Clarification","Todo","In Progress","Ready for Release","Released"].includes(args[2]))return {ok:false,output:"Demo card changed"};
    row.values.status=args[2];return {ok:true,output:"Demo move verified; no real GitHub write"};
  }
  if (verb === "start-part") { if (a === "sync") W.syncStarted = true; note(`start ${a}`); return { ok: true, output: `Starting ${a === "sync" ? "Issue sync" : a}. (demo)` }; }
  if (verb === "mode") {
    const c = { modes: W.modes }, seed = args[2] === "keep" ? (a === "builder" ? W.queue.map(String) : W.reviewFirst.map((n) => `octo-org/${SHORT(W.waiting.find((r) => r.n === n)?.repo ?? "storefront")}#${n}`)) : [];
    const r = modes.setMode(c, a, b, { seed }); W.modes = c.modes; note(`mode ${a} ${b}`);
    return { ok: true, output: !r.changed ? `Already ${b}. (demo)` : b === "auto" ? `${a === "builder" ? "The builder" : "Reviews"} now runs on Auto. (demo)` : `${a === "builder" ? "The builder" : "Reviews"} now runs Selective: only your picks start${r.added ? ` (${r.added} kept from Up next)` : ""}. (demo)` };
  }
  if (verb === "pick" || verb === "unpick" || verb === "picks-clear") {
    const c = { modes: W.modes };
    if (verb === "picks-clear") { const k = modes.clearPicks(c, a, b); W.modes = c.modes; return { ok: true, output: `Cleared ${k} pick${k === 1 ? "" : "s"}. (demo)` }; }
    if (verb === "unpick") { modes.removePick(c, a, b); W.modes = c.modes; note(`unpick ${b}`); return { ok: true, output: `${String(b).split("#").pop()} is no longer picked. (demo)` }; }
    modes.addPick(c, "builder", b); W.modes = c.modes; note(`pick ${b}`);
    return { ok: true, output: `${[1188, 1196].includes(Number(b)) ? "PR" : "Issue"} ${b} is picked. (demo)` };
  }
  if (verb === "priority" || verb === "due") {
    const q = parseSet(verb, a, b), key = `${q.repo}#${q.n}`, sk = W.skipped.find((r) => r.issue === q.n);
    if (!(q.repo === "octo-org/storefront" && (ISSUES[q.n] || sk)) && !PRI_OTHER[key]) return { ok: false, output: `Not changed: issue ${q.n} is neither assigned to you nor opened by you. (demo)` };
    W.priorities[key] = { priority: "normal", due: null, ...W.priorities[key], [verb]: q.value }; note(`${verb} ${a} ${b}`);
    return { ok: true, output: `Issue ${q.n} ${verb === "priority" ? `is ${q.value === "normal" ? "normal priority" : q.value} now` : q.value ? `has the deadline ${q.value} now` : "has no deadline now"}. (demo)` };
  }
  if (verb === "sync" || verb === "sync-apply") return syncAct(W.sync, verb, args);
  if (["pause", "resume", "stop"].includes(verb)) {
    const parts = a === "all" ? SWITCHES : [a];
    for (const p of parts) W.control[p] = verb === "resume" ? "on" : verb === "stop" && p !== "docker" ? "stopped" : "paused";
    if (verb === "stop" && (a === "all" || a === "builder") && W.job) { builds.unshift({ t: iso(Date.now()), kind: W.job.kind, target: W.job.target, outcome: "stopped", note: "stopped from the panel", minutes: Math.round((Date.now() - W.job.start) / MIN) }); W.job = null; }
    if (verb === "stop" && (a === "all" || a === "reviews")) W.reviews = [];
    note(`${verb} ${a}`);
    return { ok: true, output: `${a === "all" ? "Everything" : a[0].toUpperCase() + a.slice(1)} is now ${verb === "resume" ? "on" : verb === "pause" ? "paused" : "stopped"}. (demo)` };
  }
  // Next in line buttons: the same refusals the real brain gives for the rows it would refuse.
  const row = W.skipped.find((r) => r.issue === Number(a));
  const drop = () => { W.skipped = W.skipped.filter((r) => r.issue !== Number(a)); };
  if (["build", "tell", "okay"].includes(verb) && row && !row.actions.includes(verb) && !(verb === "tell" && row.actions.includes("build"))) return { ok: false, output: `Issue ${a} will not be built: ${row.code === "blocked" ? "it is labelled Blocked" : row.code === "bot" ? "it is a bot's report, not a task" : "a PR is already on it"}. (demo)` };
  if (verb === "close") {
    if (row?.code === "bot") return { ok: false, output: `Issue ${a} not closed: it is a bot's report shared with every developer; hide it instead. (demo)` };
    if (/\b(bot|builder|automat\w*|Claude|AI)\b/i.test(b ?? "")) return { ok: false, output: `Not closed: "${/\b(bot|builder|automat\w*|Claude|AI)\b/i.exec(b)[0]}" tells teammates about our tooling. Post the result only. (demo)` };
    drop(); note(`close ${a}`); return { ok: true, output: `Closed issue ${a} with your comment. (demo)` };
  }
  if (verb === "hide") { if (row) Object.assign(row, { group: "hidden", line: "You hid this from the builder.", actions: ["unhide", "close"], code: "skiplist" }); note(`hide ${a}`); return { ok: true, output: `Hid issue ${a}; the builder leaves it alone until you unhide it. (demo)` }; }
  if (verb === "unhide") { const o = SKIPPED.find((r) => r.issue === Number(a)); if (row && o && o.group !== "hidden") Object.assign(row, { ...o }); else drop(); note(`unhide ${a}`); return { ok: true, output: `Issue ${a} is back on the builder's list. (demo)` }; }
  if (verb === "tell") { if (row) row.tell = b; note(`tell ${a}`); }
  if (verb === "okay") note(`okay ${a}`);
  if (verb === "decide" || verb === "decide-all") {
    const picks = verb === "decide" ? [args] : a.split(",").map((x) => x.split(":")), bad = [];
    W.decided ??= []; let k = W.decided.filter((d) => d.status !== "done").length;
    for (const [n, i, id] of picks) {
      const r = W.skipped.find((x) => x.issue === Number(n)), o = r?.decision?.id === id ? r.decision.options[+i] : null; if (!o) { bad.push(n); continue; }
      W.decided = [{ issue: +n, title: r.title, choice: o.title, act: o.act, whoName: o.whoName, id, status: "waiting", text: "", at: iso(Date.now()), due: Date.now() + 5000 * ++k, fail: +n === 416 && !W.failedOnce }, ...W.decided.filter((d) => d.issue !== +n)];
      if (+n === 416) W.failedOnce = true; note(`decide ${n}: ${o.title}`);
    }
    if (bad.length === picks.length) return { ok: false, output: `The answer for issue ${bad.join(", ")} changed since you opened the page. Look at it again. (demo)` };
    return { ok: true, output: `Saved ${picks.length - bad.length}. Sending now. (demo)` };
  }
  if (verb === "jam-pick") {
    const c = W.needs.find((x) => x.key === `jam:${a}:demo`), o = c?.actions[Number(b)]; if (!o) return { ok: false, output: "That option is not on the card now. (demo)" };
    Object.assign(c, { owner: "auto", severity: "medium", text: `PR ${a}: you chose "${o.label}".`, status: "The builder does it at its next check.", plain: null, notes: [], actions: [{ label: "Open PR", url: c.link }] }); note(`jam-pick ${a}`);
    return { ok: true, output: `Saved: ${o.label}. (demo)` };
  }
  if (verb === "decide-list") return { ok: true, output: JSON.stringify(decisions()) };
  if (verb === "analysis-list") return { ok: true, output: JSON.stringify(anList()) };
  if (verb === "analysis-get") return { ok: true, output: JSON.stringify(anGet(a)) };
  if (verb === "analysis-redo") { if (!AN_ROWS.some((r) => r.key === a)) return { ok: true, output: JSON.stringify({ ok: false, output: `${a} is not on the analysis list. (demo)` }) }; W.anRedo = { key: a, due: Date.now() + 8000 }; note(`re-analyze ${a}`); return { ok: true, output: JSON.stringify({ ok: true, output: `${a} will be analysed again in the background. (demo)` }) }; }
  if (verb === "decide-drop") { W.decided = (W.decided ?? []).filter((d) => d.issue !== Number(a)); return { ok: true, output: `Issue ${a} is back in your list. (demo)` }; }
  if (verb === "tell" || verb === "okay") {
    const said = verb === "tell" ? `Saved for the next build of issue ${a}. ` : `Took Needs review off issue ${a}. `;
    if (row && !row.actions.includes("build")) row.actions = ["build", ...row.actions];
    const r = act("build", [a]); return { ...r, output: said + r.output };
  }
  if (verb === "build") {
    W.needs = W.needs.filter((n) => n.key !== `build-${a}`);
    const title = row?.title ?? ISSUES[a] ?? "Issue " + a;
    drop();
    if (!W.job && W.control.builder === "on") W.job = { kind: "build", target: Number(a), title, start: Date.now(), step: "reading the issue and the docs", runDir: "build-" + a + "-demo" };
    else W.queue = [Number(a), ...W.queue.filter((x) => x !== Number(a))]; // first, like the real brain
    note(`build ${a}`);
    if (modes.isSelective({ modes: W.modes }, "builder")) { const c = { modes: W.modes }; modes.addPick(c, "builder", String(a)); W.modes = c.modes; }
    if (W.control.builder !== "on" && W.job?.target !== Number(a)) return { ok: true, output: `Issue ${a} queued. The builder is ${W.control.builder}. (demo)` };
    return { ok: true, output: W.job.target === Number(a) ? `Building issue ${a} now. (demo)` : `Issue ${a} is next in line after the current job. (demo)` };
  }
  if (verb === "focus") {
    let f; try { f = parseFocusArgs(a, b, TEAM); } catch (e) { return { ok: false, output: `${e.message} (demo)` }; }
    W.focus = nextFocus(W.focus, f.people, f.hours);
    note(W.focus ? `focus on ${f.people.join(", ")}` : "focus ended");
    return { ok: true, output: W.focus ? `Focus on ${f.people.join(", ")}${f.hours ? ` for ${f.hours} h` : " until you end it"}. Other people's PRs wait; running reviews finish. (demo)` : "Focus ended. Every PR can be reviewed again. (demo)" };
  }
  if (verb === "review") {
    if (!W.waiting.some((r) => r.n === Number(a))) W.waiting.push({ n: Number(a), repo: "storefront", title: pick(TITLES), author: "erin" });
    W.reviewFirst = [Number(a), ...W.reviewFirst.filter((x) => x !== Number(a))];
    W.reviewFirstAt[Number(a)] = Date.now();
    note(`review ${a}`);
    if (modes.isSelective({ modes: W.modes }, "reviews")) { const c = { modes: W.modes }, w = W.waiting.find((r) => r.n === Number(a)); modes.addPick(c, "reviews", `octo-org/${SHORT(w?.repo ?? "storefront")}#${a}`); W.modes = c.modes; }
    if (W.reviews.some((r) => r.n === Number(a))) return { ok: true, output: `PR ${a}: its review is already running. (demo)` };
    if (Number(a) === HELD) return { ok: true, output: `PR ${a}: put first, but held right now by the daily allowance (Claude primary keeps the rest of today's allowance for builds). It starts on its own at the next share, or press Run anyway on its row. Nothing failed. (demo)` };
    return { ok: true, output: `PR ${a} is first in Up next: it starts in the next free review slot. (demo)` };
  }
  // Run anyway: only the held review, only on a provider it offered.
  if (verb === "run-anyway" || verb === "run-anyway-cancel") {
    const n = Number(String(b ?? "").split("@")[0].split("#").pop()), prov = args[2];
    if (a !== "review") return { ok: true, output: `Issue ${b} goes first at the next check. Issues put first skip the daily allowance. (demo)` };
    if (verb === "run-anyway-cancel") { if (!W.anyway[n]) return { ok: false, output: `PR ${n}: Run anyway is not set. (demo)` }; delete W.anyway[n]; note(`run anyway cancelled for PR ${n}`); return { ok: true, output: `PR ${n}: Run anyway cancelled. It waits for the pace again. (demo)` }; }
    if (n !== HELD || W.reviews.some((r) => r.n === n)) return { ok: false, output: `PR ${n} is not held by the daily allowance. Refresh and check its row. (demo)` };
    if (prov && !["primary", "review"].includes(prov)) return { ok: false, output: `PR ${n}: ${prov} has no room for it now. (demo)` };
    W.anyway[n] = { at: new Date().toISOString(), ...(prov ? { provider: prov } : {}) }; note(`run anyway PR ${n}${prov ? ` on ${prov}` : ""}: skips the daily allowance once`);
    return { ok: true, output: `PR ${n}: Run anyway set${prov ? ` on ${prov === "primary" ? "Claude primary" : "Claude review"}` : ""}. It skips the daily allowance once and starts at the reviewer's next check. Usage limits still apply. (demo)` };
  }
  if (verb === "order") {
    const key = a === "build" ? "queue" : "reviewFirst", want = b === "none" ? [] : [...new Set(b.split(",").map(Number))];
    const extra = want.filter((n) => !W[key].includes(n));
    if (extra.length) return { ok: false, output: `Not changed: ${extra.join(", ")} is not in Up next. Add with Do next first. (demo)` };
    W[key] = want; note(`order ${a} ${b}`);
    return { ok: true, output: want.length ? `Up next ${a}s: ${want.join(", ")}. (demo)` : `Up next ${a}s is empty. (demo)` };
  }
  if (verb === "set" && a.startsWith("rule.")) {
    const r = RULES.find((x) => x.key === a.slice(5)); if (!r) return { ok: false, output: "unknown setting (demo)" };
    if (r.readOnly) return { ok: false, output: `refused: ${r.label} is set in ${r.setIn}, never from the panel (demo)` };
    if (r.type === "choice" && !r.choices.includes(b)) return { ok: false, output: `refused: pick one of ${r.choices.join(", ")} (demo)` };
    W.rules[r.key] = r.type === "bool" ? b === "true" : r.type === "choice" ? b : r.type === "text" ? (b === "none" ? "" : b) : Number(b); note(`set ${r.label} ${b}`);
    return { ok: true, output: `${r.label} set to ${b === "true" ? "on" : b === "false" ? "off" : r.choiceLabels?.[b] ?? b}. (demo)` };
  }
  if (verb === "defaults") {
    const n = RULES.filter((r) => !r.readOnly && String(W.rules[r.key] ?? r.default ?? "") !== String(r.default ?? "")).length;
    W.rules = { "builder.ciCommand": W.rules["builder.ciCommand"] }; note("set every setting back to its default");
    return { ok: true, output: n ? `${n} setting${n === 1 ? "" : "s"} back to default. (demo)` : "Every setting is already at its default. (demo)" };
  }
  if (verb === "review-stop") {
    const n = Number(a), was = W.reviews.some((r) => r.n === n);
    W.reviewFirst = W.reviewFirst.filter((p) => p !== n);
    const skipped = W.waiting.find((r) => r.n === n); if (skipped && !was) W.skipped = [...(W.skipped ?? []).filter((r) => r.n !== n), skipped];
    W.reviews = W.reviews.filter((r) => r.n !== n); W.waiting = W.waiting.filter((r) => r.n !== n); note(`review-stop ${a}`);
    return { ok: true, output: `${was ? "Stopped" : "Skipped"} the review of PR ${a} until its next push. (demo)` };
  }
  if (verb === "review-unskip") { // Undo after Skip this version: the PR waits in the queue again
    const n = Number(a), back = (W.skipped ?? []).find((r) => r.n === n);
    if (!back) return { ok: false, output: `PR ${a} is not skipped. (demo)` };
    W.skipped = W.skipped.filter((r) => r.n !== n); W.waiting.push(back); note(`review-unskip ${a}`);
    return { ok: true, output: `PR ${a}: skip undone. It is queued again. (demo)` };
  }
  if (verb === "handoff") { // hand a card to a model: the demo only records it on the card
    const n = W.needs.find((x) => x.handoffKey === b);
    if (!n) return { ok: false, output: "That card is gone. Reload and try again. (demo)" };
    if (a === "copy") { note("copied a card's context"); return { ok: true, output: DEMO_PACK(n) }; }
    const who = DEMO_AGENTS.find(([id]) => id === a)?.[1];
    if (!who) return { ok: false, output: `No agent called ${a}. (demo)` };
    n.handoff = { to: a, at: iso(Date.now()), text: `Sent to ${who} at ${hhmm(Date.now())}${a === "claude" ? " (opus, primary account)" : `. ${who} is working on it.`}`, log: "handoff:demo.md", logLabel: "Open the pack", ...(a === "claude" ? { url: "https://claude.ai/code", urlLabel: "Open the session" } : {}) };
    note(`sent "${n.text.slice(0, 50)}" to ${who}`);
    return { ok: true, output: `Sent to ${who} at ${hhmm(Date.now())}. (demo: nothing started)` };
  }
  if (verb === "set") {
    if (/^route\.roles(?:\.|$)/.test(a)) {
      try {
        const { role, field, value } = validateRoleSetting(routeConfig(), a, b);
        const current = W.providerRoles[role] ?? "auto";
        if (field === "pick") W.providerRoles[role] = value === "auto" ? "auto" : { ...value, fallbackToAuto: current?.fallbackToAuto === true };
        else {
          if (current === "auto") return { ok: false, output: "Choose a fixed provider before changing its fallback." };
          W.providerRoles[role] = { ...current, fallbackToAuto: value };
        }
        note(`set ${a} ${b}`);
        return { ok: true, output: `${a} = ${b} (demo)` };
      } catch (e) { return { ok: false, output: e.message }; }
    }
    if (/(^|\.)(providers?|roles|otherBuilder|command|argv|args|executable|shell|cwd|configDir|paths?|meters?|tools|models|timeoutMs|stdin|input|engine|capability|checkedBy|jobCost)(\.|$)/i.test(a)) return { ok: false, output: "Provider configuration is local-only." };
    const m = /^route\.(\w+)\.(mode|weekCap|fiveCap)$/.exec(a);
    if (m) (W.prefs[m[1]] ??= {})[m[2]] = m[2] === "mode" ? b : Number(b);
    else W.settings[a] = /^\d+$/.test(b) ? Number(b) : b;
    note(`set ${a} ${b}`);
    return { ok: true, output: `${a} = ${b} (demo)` };
  }
  if (verb === "note") { if (!W.job) return { ok: false, output: "No builder job is running, so there is nobody to read a note. (demo)" }; note("note"); return { ok: true, output: `Note sent to the build job for ${W.job.target}. (demo)` }; }
  if (verb === "meter") { W.usageAt = Date.now(); note("meter"); return { ok: true, output: "Limits read just now. (demo)" }; }
  if (verb === "fix") { note(`fix ${a}`); return { ok: true, output: "Docker is already up; nothing to fix. (demo)" }; }
  return { ok: false, output: "not allowed in the demo" };
}

// Fake local configuration: commands are never executed in demo mode or sent to the page.
// The provider engine is on: how good each model is per kind of work (0-10), and Codex's work is checked by Claude.
const CAP = { opus: { words: 9, light: 9, screens: 9, design: 9, critical: 9 }, sonnet: { words: 9, light: 8, screens: 7, design: 7, critical: 6 }, haiku: { words: 7, light: 5 } };
export function routeConfig() {
  return {
    engine: { minCapability: 8 },
    providers: [
      { id: "primary", label: "Claude primary", kind: "claude", models: [{ id: "opus", tier: 4, capability: CAP.opus }, { id: "sonnet", tier: 3, capability: CAP.sonnet }, { id: "haiku", tier: 1, capability: CAP.haiku }], tools: ["pen", "browser"], reviewAllowedTools: ["mcp__pencil__get_screenshot"], meter: "claude" },
      { id: "review", label: "Claude review", kind: "claude", models: [{ id: "opus", tier: 4, capability: CAP.opus }, { id: "sonnet", tier: 3, capability: CAP.sonnet }], tools: ["pen", "browser"], reviewAllowedTools: ["mcp__pencil__get_screenshot"], meter: "claude" },
      { id: "codex", label: "Codex", kind: "cli", models: [{ id: "gpt-6.2-sol", tier: 4, capability: { words: 8, light: 9, critical: 9 } }, { id: "gpt-6.1-mini", tier: 2, capability: { words: 8, light: 7 } }], tools: ["browser"], meter: "unknown", checkedBy: ["primary", "review"], jobCost: { build: 0.03, fix: 0.01, finish: 0.015 }, command: ["codex", "exec", "-m", "{model}", "-"] },
      // A seat: a monthly token plan on an Anthropic-compatible endpoint with a credit allowance; the rest file, end date and
      // credit rates are local config.
      { id: "teamseat", label: "Team seat", kind: "claude", configDir: "/demo/.claude-seat", models: [{ id: "seat-large", tier: 4, capability: { words: 8, light: 8 } }], tools: [], meter: "unknown", seat: { endsAt: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), restFile: "/demo/seat-rest.json", remindDays: 7,
        credits: { total: 100000, resetAt: new Date(Date.now() + 18 * 864e5).toISOString(), stateFile: "/demo/seat-credits.json", factors: { "seat-large": { input: 0.0011, cacheRead: 0.00005, cacheWrite: 0.0014, output: 0.0033 } } } } },
    ],
    roles: W.providerRoles,
  };
}

// A builder job's run.log in the demo: made-up stream-json that the real step reader (log-steps.mjs) reads, so the
// demo shows what a real job's window shows. A build still running, a fix that finished, a finish job that failed.
function demoRun(id) {
  const kind = /^(build|fix|finish)-/.exec(id)?.[1];
  if (!kind) return null;
  const n = /-(\d+)-/.exec(id)?.[1] ?? "418", start = Date.now() - (kind === "build" ? 23 : kind === "fix" ? 40 : 90) * MIN;
  let k = 0;
  const at = (m) => new Date(start + m * MIN).toISOString();
  const lines = [];
  const call = (m, end, name, input, error = false) => { const tid = "t" + ++k; lines.push(JSON.stringify({ type: "assistant", timestamp: at(m), message: { content: [{ type: "tool_use", id: tid, name, input }] } })); if (end !== null) lines.push(JSON.stringify({ type: "user", timestamp: at(end), message: { content: [{ type: "tool_result", tool_use_id: tid, is_error: error, content: error ? "1 failing" : "ok" }] } })); };
  const say = (m, text) => lines.push(JSON.stringify({ type: "assistant", timestamp: at(m), message: { content: [{ type: "text", text }] } }));
  lines.push(JSON.stringify({ type: "system", subtype: "init", model: "opus" }));
  const row = builds.find((b) => b.runDir === id && b.kind !== "finish");
  if (row) { // a finished job from Recent jobs or Activity
    call(0, 2, "Bash", { command: `node ready.mjs build ${n}` });
    call(2, 3, "Bash", { command: `gh ${row.kind === "build" ? "issue" : "pr"} view ${n} --json title,body,comments` });
    if (row.kind !== "merge") { call(3, 8, "Read", { file_path: "src/app.ts" }); call(8, 14, "Edit", { file_path: "src/app.ts" }); call(14, 24, "Bash", { command: "npx vitest run src && npx tsc --noEmit" }, row.outcome === "failed"); }
    if (row.outcome !== "failed") call(24, 26, "Bash", { command: row.kind === "merge" ? `gh pr merge ${n} --squash` : "git commit -qam x && git push -q" });
    lines.push(JSON.stringify({ type: "result", subtype: "success", is_error: false, timestamp: at(27), result: "done" }));
    const outcome = row.outcome === "failed" ? "failed" : { build: "pr", fix: "fixed", merge: "merged" }[row.kind];
    return { lines, plain: runPlain(id, { lines, result: { outcome, note: row.note ? row.note.replace(/^\(PR \d+\):\s*/, "") : outcome === "failed" ? "The tests failed twice." : "Done." }, queue: baseState().buildQueue }) };
  }
  if (kind === "build") {
    call(0, 0.5, "Bash", { command: `gh issue view ${n} --json title,body,comments` });
    call(0.5, 2, "Bash", { command: `node ready.mjs build --new fix/${n}-plain-text-receipts` });
    call(2, 3, "Read", { file_path: "docs/emails.md" });
    say(3, "The doc asks for a plain-text part in every receipt email. Reading the mailer next.");
    call(3, 6, "Read", { file_path: "src/emails/receipt.ts" });
    call(6, 9, "Edit", { file_path: "src/emails/receipt.ts" });
    call(9, 13, "Bash", { command: "npx vitest run src/emails/receipt.spec.ts" }, true);
    say(13, "One spec fails: the fallback drops the order total. Fixing the template.");
    call(13, 15, "Edit", { file_path: "src/emails/receipt.ts" });
    call(15, null, "Bash", { command: "npx vitest run src/emails && npx tsc --noEmit" });
    return { lines, plain: builderSteps(lines, { live: true }), live: true };
  }
  if (kind === "fix") {
    call(0, 2, "Bash", { command: "node ready.mjs build 1188" });
    call(2, 4, "Bash", { command: "gh pr view 1188 --json reviews,comments" });
    call(4, 9, "Read", { file_path: "src/invoices/tax-line.tsx" });
    call(9, 16, "Edit", { file_path: "src/invoices/tax-line.tsx" });
    call(16, 31, "Bash", { command: "npx vitest run src/invoices && npx tsc --noEmit" });
    call(31, 33, "Bash", { command: "git commit -qam 'Tax line per country' && git push -q" });
    call(33, 38, "Bash", { command: "for f in replies/*.md; do gh api graphql -f query='mutation{resolveReviewThread(input:{threadId:\"X\"}){thread{id}}}'; done" });
    say(38, "Fix pushed. Answering Maya's second thread with the spec that covers it.");
    call(38.5, null, "Bash", { command: "gh pr comment 1188 --body-file replies/second.md" });
    return { lines, plain: builderSteps(lines, { live: true }), live: true };
  }
  call(0, 2, "Bash", { command: "node ready.mjs build 1188" });
  call(2, 3, "Bash", { command: "gh pr view 1188 --json title,body,isDraft" });
  call(3, 18, "Bash", { command: "npx vitest run src/invoices" });
  call(18, 22, "Bash", { command: "node stack.mjs up auto1 ." });
  call(22, 40, "mcp__pencil__execute", { description: "Export the invoice frames" }, true);
  call(40, 41, "Write", { file_path: `build-runs/${id}/result.json` });
  lines.push(JSON.stringify({ type: "result", subtype: "success", is_error: false, timestamp: at(41), result: "The draft is built; the design tool did not answer." }));
  const plain = builderSteps(lines, { result: { outcome: "failed", note: "The draft is built and its specs pass; only the tablet and phone comparison is left.", retry: "design tool not reachable: every execute call timed out after 60s, no try used, retry in 15 min", lessons: [{ slug: "missed-fixture-row-missing-its-status-fields", title: "A fixture row needs its status fields" }] } });
  const q = baseState().buildQueue?.find((x) => x.pr === 1188 || x.n === Number(n));
  if (q) plain.next = `${plain.next} It is number ${q.pos ?? "?"} in the build queue as a ${q.kind} job.`;
  return { lines, plain };
}

export function log(kind, id) {
  const ago = (m) => hhmm(Date.now() - m * MIN);
  if (kind === "handoff") { const lines = DEMO_PACK(W.needs[0] ?? { text: "a card" }).split("\n"); return { name: "handoffs/demo.md", lines, plain: textSummary("handoff", lines) }; }
  const run = kind === "run" ? demoRun(String(id)) : null;
  if (run) return { name: `${id}/run.log`, lines: run.lines, plain: run.plain, live: Boolean(run.live) };
  if (kind === "run" || kind === "review") {
    const what = kind === "run" ? `issue ${String(id).replace(/^run-/, "")}` : `PR ${id}`;
    return { name: kind === "run" ? `${id}/run.log` : `review-${id}.log`, lines: [
      `▶ started (${kind === "run" ? "opus" : "fable"})`,
      `» Reading ${what} and the linked spec.`,
      "  → Bash: git fetch origin main && git log --oneline -5",
      "  → Read: src/checkout/cart.ts",
      "  → Grep: sessionExpired",
      "» The cart is cleared in two places; only one of them checks the session first.",
      "  → Edit: src/checkout/cart.ts",
      "  → Bash: npm test -- cart.spec.ts",
      "  ✗ 1 failing: keeps items after a refresh (expected 2, got 0)",
      "» The test seeds the cart before login; fixing the order in the test helper.",
      "  → Edit: src/checkout/cart.spec.ts",
      "  → Bash: npm test -- cart.spec.ts",
      "» 14 passing. Running the typecheck next.",
    ], ...(kind === "review" ? { live: false, plain: { finished: false, failed: false, elapsedSec: 1140, now: "14 passing. Running the typecheck next.", next: null, steps: [
      { key: "setup", label: "Getting the PR's code ready", state: "done", sec: 95, usualSec: 48 },
      { key: "pr", label: "Reading the PR, its threads and linked issues", state: "done", sec: 70, usualSec: null },
      { key: "models", label: "Codex drafting the review", state: "background", sec: 610, usualSec: null },
      { key: "reading", label: "Reading the code changes", state: "done", sec: 260, usualSec: 48 },
      { key: "tests", label: "Running the tests and typecheck", state: "running", sec: 85, usualSec: null },
    ] } } : {}) };
  }
  const text = (name, lines) => ({ name, lines, plain: textSummary(kind, lines) });
  if (kind === "fix") return text(id, [`${ago(31)} base refresh: fetch failed (connection reset)`, `${ago(30)} retry 1: same error`, `${ago(26)} removing the cached copy and cloning again`, `${ago(3)} clone 64% (1.2 GB of 1.9 GB)`]);
  if (kind === "builder") return text("builder.log", activity(2).filter((r) => r.src === "builder").reverse().map((r) => `${r.t} ${r.text}`));
  if (kind === "watcher") return text("watcher.log", activity(2).filter((r) => r.src === "reviews").reverse().map((r) => `${r.t} ${r.text}`));
  return { error: "no such log" };
}

// Where it went: which jobs used each account's windows (made-up). Items + other add up to `used`, as the contract says.
export function usage() {
  const now = Date.now(), h = 3600e3;
  const it = (n, kind, model, share, usd, extra = {}) => {
    const issue = kind === "build";
    return { label: `${issue ? "Issue" : "PR"} ${n}`, group: `storefront:${issue ? "i" : "p"}${n}`, kind, model, share, usd, link: `https://example.com/${issue ? "issues" : "pull"}/${n}`, runs: 1, running: false, ...extra };
  };
  const win = (label, used, resetsAt, items, extra = {}) => {
    const sum = items.reduce((s, i) => s + i.share, 0), f = sum > used ? used / sum : 1;
    const out = items.map((i) => ({ ...i, share: i.share * f })).sort((a, b) => b.share - a.share);
    return { label, used, resetsAt, items: out, other: Math.max(0, used - sum * f), estimated: f < 1 || label === "Week", ...extra };
  };
  return { usageBreakdown: { at: new Date(now - 2 * 60e3).toISOString(), readingAt: new Date(now - 4 * 60e3).toISOString(), accounts: [
    { key: "primary", name: "Claude primary", note: "Each job's share comes from its dollars (about 1.6% of the 5 h window per $1); the week is worked out from the 5 h share.", windows: [
      win("5 h", 0.21, now + 2 * h, [it(418, "build", "opus", 0.062, 3.9), it(1160, "fix", "opus", 0.021, 1.31), it(1160, "merge", "sonnet", 0.006, 0.38), it(1171, "fix", "sonnet", 0.004, 0.25, { running: true })]),
      win("Week", 0.58, now + 40 * h, [it(418, "build", "opus", 0.05, 22.4, { runs: 3 }), it(409, "build", "opus", 0.041, 18.1, { runs: 2 }), it(1160, "fix", "opus", 0.022, 9.7, { runs: 2 }), it(1102, "review", "opus", 0.018, 8.2), it(1160, "merge", "sonnet", 0.002, 0.38), it(1171, "fix", "sonnet", 0.001, 0.25, { running: true })]),
    ] },
    { key: "review", name: "Claude review", note: "Each job's share comes from its dollars (about 1.6% of the 5 h window per $1); the week is worked out from the 5 h share.", windows: [
      win("5 h", 0.97, now + 1 * h, [it(1175, "review", "fable", 0.31, 19.2), it(1168, "review", "opus", 0.24, 14.8, { runs: 2 }), it(1171, "review", "opus", 0.2, 12.3), it(1160, "review", "opus", 0.14, 8.6), it(1102, "review", "sonnet", 0.05, 3.1)]),
      win("Week", 0.71, now + 62 * h, [it(1175, "review", "fable", 0.12, 52.1, { runs: 3 }), it(1168, "review", "opus", 0.11, 47.5, { runs: 5 }), it(1171, "review", "opus", 0.09, 39.2, { runs: 3 }), it(1160, "review", "opus", 0.07, 30.4, { runs: 4 }), it(1102, "review", "sonnet", 0.03, 13.1, { runs: 2 }), it(409, "build", "opus", 0.04, 17.4)]),
    ] },
    { key: "codex", name: "Codex", note: "Codex logs no dollars: each rise of its meter goes to the jobs that were running at the time.", windows: [
      win("Week", 0.12, now + 90 * h, [it(1175, "review", "gpt-6", 0.04, 0, { runs: 2 }), it(1168, "review", "gpt-6", 0.03, 0), it(1171, "review", "gpt-6", 0.02, 0)]),
    ] },
  ] } };
}

// If limits run low (`<brain> ladder --json`): what each kind of job would use right now, from the same readings
// as the demo's meters. Degraded unless `--limits normal` (see LIMITS_NORMAL).
export function ladder(normal = LIMITS_NORMAL) {
  const now = Date.now(), h = 3600e3, last = usageHistory.at(-1);
  const acc = { primary: { five: 0.31, fiveResets: ENDS.five, week: last.primary.week, weekResets: ENDS.primary },
    review: { five: normal ? 0.44 : REVIEW_FIVE, fiveResets: ENDS.five, week: last.review.week, weekResets: ENDS.review } };
  // The window that made jobs move (here the review 5 h), as the brain sends it on rows past step 1.
  const all = Object.entries(acc).flatMap(([k, a]) => [{ account: k, window: "5 h", used: a.five, resetsAt: a.fiveResets }, { account: k, window: "week", used: a.week, resetsAt: a.weekResets }]);
  const cause = all.reduce((m, x) => (x.used > m.used ? x : m));
  const row = (kind, lane, rung, model, account, cost, extra = {}) => {
    const after = Math.min(1, acc[account].five + cost);
    return { kind, lane, rung, model, account, hold: false, draftOnly: null, waitUntil: null, forecast: `forecast ${account} ${Math.round(acc[account].five * 100)}% now + 0% running + ${Math.round(cost * 100)}% this job = ${Math.round(after * 100)}%`, after, cause: rung >= 2 ? cause : null, ...extra };
  };
  const rows = normal
    ? [row("review", "words", 1, "sonnet", "review", 0.01), row("review", "light", 1, "opus", "review", 0.02), row("review", "screens", 1, "opus", "review", 0.05),
      row("review", "critical", 1, "opus", "review", 0.07), row("review", "design", 1, "opus", "review", 0.08),
      row("build", "words", 1, "opus", "primary", 0.1), row("build", "light", 1, "opus", "primary", 0.1), row("build", "critical", 1, "fable", "primary", 0.16),
      row("fix", "words", 1, "sonnet", "primary", 0.01), row("fix", "light", 1, "opus", "primary", 0.02), row("fix", "critical", 1, "fable", "primary", 0.06), row("merge", null, 1, "sonnet", "primary", 0.01)]
    : [row("review", "words", 1, "sonnet", "primary", 0.01), row("review", "light", 1, "opus", "primary", 0.04), row("review", "screens", 2, "opus", "primary", 0.05, { hold: true }),
      row("review", "critical", 3, "sonnet", "primary", 0.03), row("review", "design", 4, "fable", "review", 0.14, { hold: true, draftOnly: "codex" }),
      row("build", "words", 1, "opus", "primary", 0.1), row("build", "light", 1, "opus", "primary", 0.1), row("build", "critical", 5, "fable", "primary", 0.16, { hold: true, waitUntil: ENDS.five }),
      row("fix", "words", 1, "sonnet", "primary", 0.01), row("fix", "light", 1, "opus", "primary", 0.02), row("fix", "critical", 1, "fable", "primary", 0.06), row("merge", null, 1, "sonnet", "primary", 0.01)];
  // Pacing (2.13.0): the same three weeks judged against a 98% goal at the reset, from the same slopes.
  function demoPacing(acc, last, now) {
    const one = (key, name, used, resetsAt, perHour) => {
      const hoursLeft = Math.max(0.5, (resetsAt - now) / h), goal = 0.98, budget = Math.max(0, goal - used) / hoursLeft, projected = Math.min(1, used + perHour * hoursLeft);
      const state = used >= goal ? "out" : perHour > budget * 1.25 && used > (1 - hoursLeft / 168) * goal ? "fast" : projected < goal - 0.05 ? "behind" : "on";
      return { key, name, state, used, goal, line: +((1 - hoursLeft / 168) * goal).toFixed(3), perHour, budgetPerHour: budget, projected, expires: Math.max(0, goal - projected), hoursLeft: Math.round(hoursLeft), resetsAt, runsOutAt: perHour > 0 ? Math.round(now + ((1 - used) / perHour) * h) : null, runsOut: perHour > 0 && now + ((1 - used) / perHour) * h < resetsAt,
        earlyH: perHour > 0 ? Math.max(0, Math.round((resetsAt - (now + ((1 - used) / perHour) * h)) / h)) : 0, early: perHour > 0 && resetsAt - (now + ((1 - used) / perHour) * h) > D, why: state };
    };
    // The daily allowance (2.28.0): primary spent ahead today and keeps the rest for builds, review has plenty, Codex
    // used today's share, so its next job waits for midnight. Primary keeps 10% for your own chats.
    const allow = (w, spentOf, reserve = 0) => {
      const room = Math.max(0, 1 - reserve - w.used), daysLeft = Math.max(0.1, (w.resetsAt - now) / D), lastDay = daysLeft < 1;
      const share = lastDay ? room : room / daysLeft, limit = lastDay ? room : Math.min(room, share * 3), spent = Math.min(limit, spentOf(share, limit)), left = Math.max(0, limit - spent);
      const nextAt = nextMidnight(), fit = (c) => ({ fits: left >= c, at: left >= c ? null : nextAt });
      return { ...w, allowance: { share, limit, ahead: limit - share, spent, left, room, reserve, lastDay, since: "day", from: now, nextAt, nextClock: "00:00", resetsAt: w.resetsAt, daysLeft: +daysLeft.toFixed(2), next: { build: fit(0.005), review: fit(0.0062) } },
        unusedAtLastReset: { at: new Date(w.resetsAt - 7 * D).toISOString(), unused: w.key === "codex" ? 0.27 : w.key === "review" ? 0.04 : 0 } };
    };
    return { target: 0.98, allowance: { mode: demoMode(), on: demoMode() === "spread", aheadDays: 2, keepForChatsPct: 10, fixesWait: false, buildsFirst: true, chat: ["primary"], since: null },
      windows: [allow(one("primary", "Primary", acc.primary.week, acc.primary.weekResets, 0.95 / 168), (s, l) => l - 0.004, 0.1), allow(one("review", "Review", acc.review.week, acc.review.weekResets, 0.62 / 168), (s) => s * 0.4),
        allow(one("codex", "Codex", last.codex, ENDS.codex, 1.6 / 168), (s, l) => l)] }; // Codex would run out: a warning line
  }
  // Pace: the week slope from the demo's own history (0.95 and 0.62 of a week per week); the review 5 h climbs 2% an hour.
  const fc = (account, name, window, used, resetsAt, perHour) => ({ account, name, window, used, limit: 1, resetsAt, perHour, runsOutAt: perHour ? Math.round(now + ((1 - used) / perHour) * h) : null, basisHours: window === "week" ? 24 : 2 });
  const forecasts = [fc("primary", "Primary", "5 h", acc.primary.five, acc.primary.fiveResets, null), fc("primary", "Primary", "week", acc.primary.week, acc.primary.weekResets, 0.95 / 168),
    fc("review", "Review", "5 h", acc.review.five, acc.review.fiveResets, 0.02), fc("review", "Review", "week", acc.review.week, acc.review.weekResets, 0.62 / 168),
    fc("codex", "Codex", "week", last.codex, ENDS.codex, 0.5 / 168)];
  return { at: new Date(W.usageAt).toISOString(), accounts: Object.entries(acc).map(([key, a]) => ({ key, ...a })),
    codex: { week: last.codex, weekResets: ENDS.codex }, rows, forecasts, pacing: demoPacing(acc, last, now), names: { primary: "Primary", review: "Review", codex: "Codex" } };
}

// Settings > Updates in the demo: a made-up checkout one release behind; it never updates itself.
export function update() {
  return { repo: "suv0/pitwall", branch: "main", current: "2.26.0", latest: "2.27.0", behind: 3, ahead: 0, dirty: [], can: true, restartsWith: "self", why: "3 new commits on main." };
}
// The TokenEconomizer block of AI efficiency in the demo: installed for both agents, one repository.
export function tokenEconomizer() {
  return { installed: true, cloned: true, dir: "~/tools/TokenEconomizer", stateDir: "~/.tokeneconomizer", hosts: { claude: true, codex: true, codexHooksTrusted: true }, config: { toolprune: "propose", history_import: true },
    versions: { claude: "2.1.320", codex: "0.167.0" }, notes: [], at: new Date().toISOString(),
    repos: [{ repo: "example/shop", host: "claude", sessions: 14, effectiveTokens: 1840000, overheadPct: 0.4, redirects: 2, facts: 3, microskills: "on", prune: { mode: "propose", proposal: ["NotebookEdit"], applied: [] }, loopguard: "nudge", source: "status" },
      { repo: "example/shop", host: "codex", sessions: 9, effectiveTokens: 920000, overheadPct: 0, redirects: 0, facts: 0, microskills: "off", prune: { mode: "propose", proposal: [], applied: [] }, loopguard: "nudge", source: "status" }] };
}

// My PRs (docs/state-schema.md): the made-up open pull requests, each with its one status from core/pr-line.mjs.
function demoMyPrs(W, now) {
  const APP = "example/storefront", DOCS = "example/docs", on = W.control.prs === "on";
  const pr = (repo, n, title, o) => ({ repo, n, title, url: `https://github.com/${repo}/pull/${n}`, head: "d", decision: "REVIEW_REQUIRED", mergeable: "MERGEABLE", merge: "BLOCKED", labels: [], body: "", ...o });
  const list = [
    pr(APP, 1188, "Invoices: show the tax line per country", { decision: "CHANGES_REQUESTED", changesBy: ["Sam"], job: on ? "fix" : null }),
    pr(APP, 1196, "Dashboard: weekly revenue chart", { decision: "APPROVED", checks: "running" }),
    pr(APP, 1179, "Checkout: the postcode hint", { decision: "APPROVED", labels: ["Blocked"], body: "Blocked on: Docs 88" }),
    pr(DOCS, 88, "The words of the postcode hint", { decision: "CHANGES_REQUESTED", questions: 2 }),
    pr(APP, 1201, "Search: keep the filter after Back", {}),
    pr(APP, 1203, "Profile: larger photo", { draft: true }),
  ];
  const ctx = { on, home: APP, docsRepo: DOCS, closed: new Set(), prs: new Map(list.map((p) => [`${p.repo}#${p.n}`, p])) };
  const rows = list.map((p) => ({ repo: p.repo, n: p.n, title: p.title, url: p.url, draft: !!p.draft, decision: p.decision, note: null, ...lineOf(p, ctx), ...(p.n === 1179 ? { stillMin: 1500 } : {}) }));
  return { state: W.control.prs, at: new Date(now - 2 * 60000).toISOString(), failed: [], rows, jobs:on?[{repo:APP,target:1188,kind:"fix",why:"Address review feedback",step:"Running tests for the invoice tax fix",model:"opus",account:"primary",elapsed:6,progress:{elapsedSec:360,typicalMin:15,samples:12,completed:2,total:5},runDir:"repofix-demo",events:["Review feedback read","Invoice test updated","Validating fix"]},{repo:APP,target:1188,kind:"precheck",step:"Verifying findings",elapsed:2,progress:{elapsedSec:120,completed:1,total:3,typicalMin:8,samples:8},events:["Full pre-check started","Findings being verified"]}]:[], now: on ? [`${APP}#1188`] : [], next: null, off: [] };
}
