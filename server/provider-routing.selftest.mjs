// Provider choices stay local-config-only. Exercise the demo, server gate and page rendering without a live brain.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as demo from "./demo.mjs";

const initial = demo.state().providerRouting;
assert.ok(initial, "demo exposes provider routing");
assert.equal(initial.roles.reviewer.auto.hold, false, 'demo has working tool bindings for screen reviews');
assert.equal(initial.providers.length >= 2, true, "demo offers peer providers");
const roles = ["builder", "reviewer", "quick", "live"];
for (const role of roles) {
  assert.equal(initial.roles[role].pick, "auto");
  assert.equal(initial.roles[role].fallbackToAuto, false);
  assert.ok(initial.roles[role].auto, `${role} has an Auto preview`);
  assert.equal(Object.hasOwn(initial.roles[role].auto, "configDir"), false, "preview omits local paths");
  assert.equal(Object.hasOwn(initial.roles[role].auto, "tokenEnv"), false, "preview omits credential environment names");
}
const peer = initial.providers.find((p) => p.kind !== "claude");
assert.ok(peer);
const pick = `${peer.id}/${peer.models[0].id}`;
assert.equal(demo.act("set", ["route.roles.builder.pick", pick]).ok, true);
assert.equal(demo.state().providerRouting.roles.builder.pick, pick);
assert.equal(demo.act("set", ["route.roles.builder.fallbackToAuto", "on"]).ok, true);
assert.equal(demo.state().providerRouting.roles.builder.fallbackToAuto, true);
assert.equal(demo.act("set", ["route.roles.builder.pick", "missing/model"]).ok, false);
assert.equal(demo.act("set", ["route.providers.command", "node"]).ok, false);
for (const key of ["route.engine.minCapability", "route.providers.codex.checkedBy", "route.capability", "route.jobCost"]) assert.equal(demo.act("set", [key, "0"]).ok, false, `demo refuses ${key}`);
assert.equal(demo.state().providerRouting.roles.builder.pick, pick, "refusal keeps the saved selection");

const { validateRoleSetting } = await import("../core/provider-settings.mjs");
const server = readFileSync(new URL("./server.mjs", import.meta.url), "utf8");
const gate = server.slice(server.indexOf("const SET_KEYS ="), server.indexOf("// ---- logs:"));
const argsFor = runInNewContext(`${gate}\nargsFor`, {
  CFG: { setKeys: ["route.providers.command", "route.roles.builder.command", "providers.shell", "route.roles.builder.pick", "route.reviewMcpConfig"] },
  DEMO: true, demo, cache: { data: {} }, validateRoleSetting, loadRouteConfig: demo.routeConfig,
});
for (const role of roles) {
  assert.deepEqual(Array.from(argsFor("set", [`route.roles.${role}.pick`, pick])), [`route.roles.${role}.pick`, pick]);
  assert.ok(argsFor("set", [`route.roles.${role}.pick`, "auto"]));
  assert.ok(argsFor("set", [`route.roles.${role}.fallbackToAuto`, "off"]));
}
for (const [key, value] of [
  ["route.roles.builder.pick", "missing/model"], ["route.roles.builder.pick", `${peer.id}/missing`],
  ["route.roles.builder.fallbackToAuto", "maybe"], ["route.roles.merge.pick", "auto"],
  ["route.roles.builder.command", "node"], ["route.providers.command", "node"], ["providers.shell", "node"],
  ["rule.route.providers.command", "node"], ["route.roles", "auto"], ["route.roles.builder", "auto"],
  ["route.roles.builder.pick", "../../program"], ["route.otherBuilder.command", "node"],
  ["route.engine.minCapability", "0"], ["rule.route.providers.checkedBy", "x"], ["route.capability", "9"], ["route.jobCost", "1"], ["engine", "{}"],
  ["rule.reviewMcpConfig", "/tmp/server.json"], ["rule.reviewAllowedTools", "Bash"], ["rule.timeoutSeconds", "30"], ["route.reviewMcpConfig", "server.json"],
]) assert.equal(argsFor("set", [key, value]), null, `server refuses ${key}=${value}`);

const page = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const sharedToggle = page.slice(page.indexOf("function sharedSwitch("), page.indexOf("function modeBlock("));
const fragment = page.slice(page.indexOf("// Provider routing:"), page.indexOf("function settings()"));
assert.ok(fragment.startsWith("// Provider routing:"), "page has provider routing renderer");
const nodes = new Map();
const element = (id) => { if (!nodes.has(id)) nodes.set(id, { html: "", hidden: false, dataset: {} }); return nodes.get(id); };
const state = structuredClone(demo.state());
const ctx = {
  S: state, $: element, V: element, document: { activeElement: null, addEventListener() {} },
  esc: (s) => String(s ?? "").replace(/[&<>\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
  tabMark: () => {}, tabNone: () => {}, // the page draw functions mark their tab; the tab strip itself is tested in scripts/dashboard-actions.cjs
  when: (v) => String(v), targetText: (t) => String(t), refText: (k, n) => `${k === "issue" ? "Issue" : "PR"} ${n}`,
  plural: (n, w, ws) => `${n} ${n === 1 ? w : ws ?? w + "s"}`,
};
const [render, peerControl, hidesLimits] = runInNewContext(`${sharedToggle}\n${fragment}\n[providerRoutingView, peerControl, hidesLimits]`, ctx);
render();
assert.match(element("whoSum").textContent, /Builder: .*Reviewer: /, "Who does the work says each role's pick on its closed line");
assert.match(element("providerSettings").html, /provider-reviewer.*data-set="review\.slots"/s, "the reviewer's pick and how many at once sit together");
assert.equal((element("providerSettings").html.match(/<select [^>]*data-set="route\.roles/g) ?? []).length, 4);
assert.equal((element("providerSettings").html.match(/role="switch"/g) ?? []).length, 1, "fallback switch appears only for fixed picks");
assert.match(element("providerSettings").html, /Auto would choose/);
assert.match(element("providerSettings").html, /Tier [1-4]/);
assert.match(element("providerSummary").html, /Builder:/);
assert.equal(element("providerSummary").hidden, false);
state.providerRouting.providers[0].label = '<script>alert("provider")</script>';
render();
assert.ok(!element("providerSettings").html.includes('<script>alert("provider")</script>'), "provider labels are escaped");
state.providerRouting.roles.builder.pick = "removed/missing";
render();
assert.match(element("providerSettings").html, /Unavailable: removed · missing/);
state.providerRouting.roles.builder.pick = "auto";
render();
assert.equal((element("providerSettings").html.match(/role="switch"/g) ?? []).length, 0);
// Provider engine: why each job goes where, recent decisions, every provider compared; all escaped.
// 2.27.0: the Overview keeps one line (who does what); the examples live on Settings and Accounts only.
assert.doesNotMatch(element("providerSummary").html, /Examples for new jobs/);
assert.match(element("providerSettings").html, /Examples for new jobs/);
assert.match(element("providerSettings").html, /Light fix/);
assert.match(element("providerSettings").html, /How Pitwall chooses models/);
// s1 (14 Dec): the decision log moved to Activity; Settings links there.
assert.doesNotMatch(element("providerSettings").html, /Recent decisions/);
assert.match(element("providerSettings").html, /Who got each recent job/);
assert.match(element("providerSettings").html, /checks it before it is pushed/);
assert.match(element("providerSettings").html, /<ul class="pcands"/);
state.providerRouting.decisions.recent[0].candidates = ['<img src=x onerror=alert(1)>'];
state.providerRouting.decisions.now[0].why = '<b onclick=x>why</b>';
render();
assert.ok(!element("providerSettings").html.includes("<img src=x") && !element("providerSummary").html.includes("<b onclick"), "decision text is escaped");
assert.equal(peerControl(), true, "a brain that offers roles hands control to the panel");
// A brain that routes by itself: readOnly shows its picks and reasons, offers no pickers, keeps the older controls.
const ro = structuredClone(demo.state().providerRouting); ro.readOnly = true; delete ro.roles.live;
state.providerRouting = ro; element("ladderCard").hidden = false;
render();
assert.equal((element("providerSettings").html.match(/<select [^>]*data-set="route\.roles/g) ?? []).length, 0, "read-only offers no role pickers");
assert.equal((element("providerSettings").html.match(/role="switch"/g) ?? []).length, 0);
assert.match(element("providerSettings").html, /Pitwall picks for each job/);
assert.ok(!/Live:/.test(element("providerSummary").html) && /Builder:/.test(element("providerSummary").html), "only the roles the brain sent");
assert.equal(element("ladderCard").hidden, false, "read-only keeps the fallback ladder");
assert.equal(peerControl(), false, "read-only keeps the account and Codex controls");
// keepLimits: the pickers are offered and obeyed, and the brain's own limit controls stay on the page.
const kl = structuredClone(demo.state().providerRouting); kl.keepLimits = true;
state.providerRouting = kl; element("ladderCard").hidden = false; element("limitLine").hidden = false;
render();
assert.ok((element("providerSettings").html.match(/<select [^>]*data-set="route\.roles/g) ?? []).length > 0, "keepLimits still offers role pickers");
assert.match(element("providerSettings").html, /provider-reviewer-auto.*Preferred Codex models for reviews/s, "the preferred Codex models sit beside the reviewer choice");
assert.equal(peerControl(), true);
assert.equal(hidesLimits(), false, "keepLimits keeps the account and Codex controls");
assert.equal(element("ladderCard").hidden, false, "keepLimits keeps the fallback ladder");
assert.equal(element("limitLine").hidden, false, "keepLimits keeps the limits line");
state.providerRouting = structuredClone(demo.state().providerRouting);
assert.equal(hidesLimits(), true, "without keepLimits the pickers replace the limit controls");
state.providerRouting = { readOnly: true, decisions: ro.decisions };
render();
assert.equal(element("providerSummary").hidden, false, "decisions alone show");
delete state.providerRouting;
const headline = state.reviews.headline;
state.reviews.headline = headline.split(" | ")[0];
render();
assert.equal(element("providerSettings").hidden, true, "old brains hide provider controls");
assert.equal(element("providerSummary").hidden, true);
// The reviewer's preferred Codex models sit in Who does what, read only, even for a brain without routing.
state.reviews.headline = headline;
render();
assert.equal(element("providerSettings").hidden, false);
assert.match(element("providerSettings").html, /Reviewer.*Preferred Codex models for reviews, in order: gpt-6\.2-sol, then gpt-6\.1-mini/s);
assert.doesNotMatch(element("providerSettings").html, /<select /);
assert.equal(element("providerSummary").hidden, true);
demo.act("set", ["route.roles.builder.fallbackToAuto", "off"]);
demo.act("set", ["route.roles.builder.pick", "auto"]);
assert.equal(demo.act("set", ["route.roles.builder.fallbackToAuto", "on"]).ok, false, "fallback requires a fixed choice");
// Control acknowledgements reflect the post-action read, not a phone clock or an optimistic switch.
const jobKinds = page.slice(page.indexOf("const isPrWork ="), page.indexOf("// ---- Held work"));
const controls = jobKinds + page.slice(page.indexOf("const PART ="), page.indexOf("const css ="));
const actions = page.slice(page.indexOf("let queue = Promise.resolve()"), page.indexOf("// ---- Up next and Do next"));
const accept = page.slice(page.indexOf("function accept(next)"), page.indexOf("// First load:"));
const messages = [];
const initialState = { control: { builder: { state: "paused", by: "meter", why: "account <100%>" }, reviews: { state: "paused", by: "user" } },
  builderDetail: { localWork: { providerLabel: "Codex", state: "running", target: "33", unsubmitted: true } },
  routing: { prefs: { review: { mode: "off" } } }, accounts: [{ key: "review" }] };
let answer, requestCount = 0;
const ui = { ...ctx, route: () => ({p:"overview"}), S: structuredClone(initialState), render: () => controlsUI.topControls(), AbortController, clearTimeout, setTimeout,
  toast: (text, kind) => messages.push([text, kind]), tidy: String, poll() {}, offline: false, lastOk: 0, notLive: () => false,
  fetch: async () => { requestCount++; return { ok: answer.http !== false, status: 403, json: async () => answer }; } };
const controlsUI = runInNewContext(controls + actions + accept + "\n({topControls,act,accept,pending:()=>pendingN})", ui);
controlsUI.topControls();
assert.match(element("controlNote").html, /Builder.*room on an account.*&lt;100%&gt;/i);
assert.doesNotMatch(element("controlNote").html, /reviews.*paused/i, "a manual pause is in the header already, not repeated in the band");
assert.doesNotMatch(element("controlNote").html, /off in Accounts/i, "an account the owner switched off is a choice: it shows on its own row, not in the band");
assert.doesNotMatch(element("controlNote").html, /Codex|patch/i, "local work shows on the Builder page only, never in the top band");
assert.match(element("controlNote").html, /href="#accounts"/);
assert.equal(element("bResumeAll").hidden, false);
assert.equal(element("bResumeAll").textContent, "Resume reviews", "one part paused by hand: the button names it");
assert.equal(element("bResumeAll").dataset.do, "resume:reviews");
answer = { http: false, error: "bad origin" };
await controlsUI.act("resume", ["all"]);
assert.equal(messages.at(-1)[1], "bad");
assert.equal(ui.S.control.reviews.state, "paused");
assert.equal(controlsUI.pending(), 0);
const confirmed = structuredClone(initialState);
confirmed.extra = { at: "2025-12-12T00:00:00Z" }; // server clock behind phone
confirmed.control.reviews.state = "on";
confirmed.builderDetail.localWork.state = "review-patch-ready";
answer = { ok: true, output: "Everything is now on", state: confirmed };
await Promise.all([controlsUI.act("resume", ["all"]), controlsUI.act("resume", ["all"])]);
assert.equal(requestCount, 2, "duplicate tap sends no second request");
assert.equal(ui.S.control.reviews.state, "on");
assert.equal(element("bResumeAll").hidden, true, "meter-only pauses cannot be lifted here");
assert.match(messages.at(-1)[0], /Builder.*room on an account/i);
assert.doesNotMatch(messages.at(-1)[0], /everything is now on/i);
assert.doesNotMatch(element("controlNote").html, /patch/i);
controlsUI.accept({ ...initialState, extra: { at: "2025-12-11T00:00:00Z" } });
assert.equal(ui.S.control.reviews.state, "on", "a previous read cannot undo the confirmed state");
controlsUI.accept({ control: { builder: { state: "on" } }, extra: { at: "2025-12-12T00:00:01Z" } });
assert.equal(ui.S.control.builder.state, "on", "phone clock cannot block fresh server pushes");
answer = { ok: true, state: { ...initialState, stale: "no response" } };
await controlsUI.act("pause", ["all"]);
assert.equal(messages.at(-1)[1], "bad");
assert.equal(ui.S.control.builder.state, "on", "stale acknowledgements do not overwrite live state");
assert.equal(controlsUI.pending(), 0);
assert.match(page, /V\("actDecisions"\).html = rec.length/, "Activity shows the decision log from the latest state (a4, s1)");
assert.match(page, /localWork\(S\).*jobRow|jobRow\(j\).*localWork\(S\)/, "Running now does not mislabel local work as idle");
assert.match(page, /hidesLimits\(\) \? "" : .*[sS]tep\("route.codex.weekCap"/, "keepLimits includes the Codex cap");
// A quota pause controls new starts; local work may still be running on the same target.
const current = structuredClone(initialState);
current.control.builder.light = true;
current.control.reviews.state = "on";
current.builder = { state: "paused", enabled: false, eligible: 3, pausedUntil: "12:30" };
current.builderDetail.job = { kind: "build", target: 33, account: "codex" };
ui.S = current;
ui.UI = { tzLabel: "UTC" };
ui.jobRow = j => "job " + j.target;
ui.plural = (n, noun) => n + " " + noun + "s";
const meters = page.slice(page.indexOf("function workMeter("),page.indexOf("function reviewTiming("));
const header = meters + page.slice(page.indexOf("// ---- Held work"), page.indexOf("function followStatus(")) + page.slice(page.indexOf("function progressNote("),page.indexOf("function followUp()")) + page.slice(page.indexOf("function projectInfo("), page.indexOf('V("bldQueue").html'));
const inspectBuilder = runInNewContext(controls + header + '\n}\n(() => {builder({}); return runningNow("builder")})', { ...ui, sent: new Map(), picksView: () => {} });
const running = inspectBuilder();
assert.equal(running.length, 1, "job and localWork refer to one running job");
assert.match(element("bldState").html, /paused: finishes the running job/i);
assert.doesNotMatch(element("bldState").html, /light: no new builds/i);
assert.match(element("bldHead").textContent, /^Working/);
assert.doesNotMatch(element("bldHead").textContent, /can be built|Idle|waiting for the Claude limit/);
assert.match(element("bldCtl").html, /new jobs/i);
assert.match(element("bldCtl").html, /data-do="stop:builder"/);
assert.match(element("bldJob").html, /job 33/);
controlsUI.topControls();
assert.match(element("allState").html, /Builder queue paused/);
assert.match(element("controlNote").html, /Builder queue: waiting for room on an account/);
delete current.builderDetail.job;
assert.equal(inspectBuilder().length, 1, "local-only activity keeps the stop confirmation");
current.builderDetail.localWork.state = "review-patch-ready";
assert.equal(inspectBuilder().length, 0, "ready is not running");
assert.match(element("bldCtl").html, /Codex saved a patch for issue 33 on this PC earlier\. Nothing is pushed until it is checked/);
assert.match(element("bldHead").textContent, /^Paused/, "saved patches are not work in progress");
current.builderDetail.localWork.readyCount = 3;
current.builderDetail.localWork.providerLabel = "Codex";
inspectBuilder();
assert.match(element("bldCtl").html, /Codex saved 3 patch\w* on this PC/);
current.builderDetail.localWork.state = "running";
inspectBuilder();
assert.match(element("bldJob").html, /Codex is writing a patch for issue 33 on this PC; 3 earlier patch\w* saved/);
delete current.builderDetail.localWork;
current.control.builder = { state: "on" }; current.builder.enabled = true;
assert.equal(inspectBuilder().length, 0);
assert.match(element("bldHead").textContent, /Nothing running/);
assert.match(element("bldState").html, />On<\//, "permission is visible even with no active job");

const partial = structuredClone(demo.state().providerRouting);
delete partial.roles.live;
state.providerRouting = partial;
render();
assert.equal((element("providerSettings").html.match(/<select [^>]*data-set="route\.roles/g) ?? []).length, 3);
assert.doesNotMatch(element("providerSettings").html + element("providerSummary").html, /provider-live|Live:/);
assert.ok(!page.includes("function prLine("), "the Overview has no second PR count: My PRs is its one home");
const skipped = runInNewContext(page.slice(page.indexOf("const SKG ="), page.indexOf("function skips(")) + "\nskRow", { ...ctx, isL: String, priCtl: () => "", priLabel: () => "", priMenu: (repo, n, row, extra = "") => extra, linkTo: (tpl, repo, n) => `https://github.com/example/project/issues/${n}`, safeUrl: (u) => u, UI: { links: {} } });
assert.match(skipped({ issue: 42, actions: ["hide"] }), /aria-label="Hide from the builder, issue 42"/);
const tab = runInNewContext(page.slice(page.indexOf("function reviewQueueCounts("), page.indexOf("function partSay(")) + page.slice(page.indexOf("function reviewCapacity()"), page.indexOf("const isPrWork =")) + "\nreviews", {
  ...ctx, plural: (n, one, many = one + "s") => `${n} ${+n === 1 ? one : many}`, reviewSelector() {}, clickLine: () => "", reviewRow: () => "", statePill: () => "", ctl: () => "", modeBlock: () => "", isSel: () => false, modeOf: () => null, pickedNow: () => false, upNext() {}, dayKey: String, dayName: String, hm: String, prL: (n) => `PR ${n}`, repoOf: String, tidy: String, repoShort: String, safeUrl: String, refLink: (k, n) => `PR ${n}`,
  S: { control: { reviews: { state: "on" } } },
});
tab({ verdicts: [{ t: 1, n: 21, posted: false, verdict: "LOOKS_GOOD", event: "SAVED" }, { t: 2, n: 22, posted: true, verdict: "BLOCKERS", event: "COMMENT" }] });
assert.match(element("verdicts").html, /looks good.*saved locally/i);
assert.match(element("verdicts").html, /blockers.*comment posted/i);
assert.doesNotMatch(element("verdicts").html, /approved|changes requested/i);
tab({ verdicts: [{ t: 3, n: 24, event: "SAVED", verdict: "APPROVE", posted: false, publication: "unverified" }] });
assert.match(element("verdicts").html, /github status not verified/i);
assert.doesNotMatch(element("verdicts").html, />approved</i);
tab({ verdicts: [{ t: 3, n: 23, event: "APPROVE" }] });
assert.match(element("verdicts").html, /approved/, "actual GitHub events remain visible");
// Review history groups by PR, newest first, with the round number; an author only when one is sent.
tab({ verdicts: [{ t: "2026-01-01T10:00:00Z", n: 31, event: "REQUEST_CHANGES" }, { t: "2026-01-01T11:00:00Z", n: 32, event: "APPROVE" }, { t: "2026-01-01T12:00:00Z", n: 31, event: "APPROVE", author: "carol" }] });
assert.match(element("verdicts").html, /PR 31.*by carol.*Round 2:.*approved.*1 earlier round.*Round 1:.*changes requested.*PR 32/s, "one row per PR, its earlier rounds folded inside");
assert.equal((element("verdicts").html.match(/PR 31/g) ?? []).length, 1, "a PR is listed once in the history");
assert.doesNotMatch(element("verdicts").html.split("PR 32")[1], /Round|class="by"/, "one review: no round, and no empty author");
const aggregate = runInNewContext(server.slice(server.indexOf("function stats("), server.indexOf("\n}", server.indexOf("function stats(")) + 2) + "\nstats", { localDay: (n) => new Date(n).toISOString().slice(0, 10) });
const day = new Date().toISOString();
assert.equal(aggregate([{ t: day, event: "SAVED", posted: false }, { t: day, event: "COMMENT", posted: true }], []).at(-1).comment, 1);
// Demo actions must not announce a job that did not start or keep a skipped PR in Up next.
assert.ok(demo.act("review", ["1257"]).ok);
assert.ok(demo.act("review-stop", ["1257"]).ok);
assert.ok(!demo.state().upNext.review.some(row => row.n === 1257));
assert.ok(demo.act("stop", ["builder"]).ok);
assert.doesNotMatch(demo.act("build", ["444"]).output, /building issue 444 now/i);
assert.equal(demo.state().builderDetail.job, null);
assert.equal(demo.state().upNext.build[0]?.n, 444);
console.log("provider routing selftest: ok (demo choices, server refusal, conditional controls and escaping)");

// Progress is a claim about a local worker, independent of GitHub readiness.
const progressUi = runInNewContext(meters + page.slice(page.indexOf("function progressNote("), page.indexOf("function followUp()")) + "\nprogressNote", {
  esc:ctx.esc, plural:ui.plural, notLive:()=>false, ago:()=>"now", refText:ctx.refText, document: {addEventListener() {} }
});
const line = progressUi({n:18,progress:{stage:"tested",passed:45,detail:"<script>unsafe</script>"}},true);
assert.match(line,/45 tests passed/);
assert.match(line,/&lt;script&gt;/);
assert.doesNotMatch(line,/<script>|approved|merged/);
assert.match(progressUi({progress:{stage:"repair",at:"2020-01-01T00:00:00Z"}}), /Last reported/);

// Resolve a manual review to one specific open PR and revision.
{
 const resolve = runInNewContext(page.slice(page.indexOf("function reviewTarget("), page.indexOf("function reviewSelector(")) + "\nreviewTarget");
 const row = repo => ({repo, n:12, head:"a".repeat(40), target:repo+"#12@"+"a".repeat(40)});
 const docs = row("example/docs"), app = row("example/app");
 const catalog = {repos:[docs.repo, app.repo], rows:[docs,app]};
 assert.equal(resolve(" #12 ", docs.repo, catalog), docs.target);
 assert.equal(resolve("https://github.com/example/app/pull/12#files","",catalog),app.target);
 assert.throws(()=>resolve("12","",catalog), /Multiple/);
 assert.throws(()=>resolve("13","",catalog), /eligible/);
 assert.throws(()=>resolve("https://github.com/example/app/pull/12",docs.repo,catalog), /differ/);
 assert.throws(()=>resolve("https://example.com/example/docs/pull/12","",catalog));
 assert.throws(()=>resolve("12","other/repo",catalog));
 assert.equal(resolve("12",""),"12");
 assert.equal(resolve("12","",{...catalog,rows:[docs]}),docs.target);
 assert.throws(()=>resolve("12","",{...catalog,rows:[{...docs,head:"b".repeat(40)}]}));
 assert.throws(()=>resolve("12","",{...catalog,rows:[{...docs,head:"bad",target:docs.repo+"#12@bad"}]}));
}

{
  const reviewsPage = page.split('id="p-reviews"')[1].split('id="p-builder"')[0];
  assert.match(reviewsPage, /id="revPr"[\s\S]*id="revUp"[\s\S]*id="revList"/, "Long queues must never push the manual review form off screen");
}

await import("../core/independent-check.selftest.mjs");

await import("../core/controller-policy.selftest.mjs");

await import("../core/review-message.selftest.mjs");

const {reviewHistory} = await import("./review-history.mjs");
const receipt = {repo:"docs", n:13, id:"123", head:"a".repeat(40), state:"CHANGES_REQUESTED", t:day};
const saved = {repo:"docs",n:13,head:receipt.head,posted:false,event:"SAVED",t:day};
const receipts = [receipt,receipt,{...receipt,id:"14",state:"PENDING"},{...receipt,id:"15",t:"invalid"}].map(x=>JSON.stringify(x));
const rows = reviewHistory([saved,{...saved,n:14}],["{",...receipts],()=>null);
assert.equal(rows.length,2);
assert.equal(aggregate(rows,[]).at(-1).changes,1);
assert.equal(rows.filter(v=>v.posted===false).length,1);
const urls={pr:"https://github.com/demo/{repo}/pull/{n}",issue:"https://github.com/demo/{repo}/issues/{n}",defaultRepo:"app"};
const activityLink=runInNewContext(page.slice(page.indexOf("function activityLinks("),page.indexOf("function activity(x)"))+"\nactivityLinks",{
  esc:ctx.esc, lk:(u,t)=>"["+t+"]("+u+")",linkTo:(tpl,repo,n)=>tpl.replace("{repo}",repo.split("/").pop()).replace("{n}",n)
});
const linked=(t,src)=>activityLink(t,src,urls,["demo/docs","demo/app"]);
assert.match(linked("review of docs 73 in docs","reviews"),/docs\/pull\/73/);
assert.match(linked("PR 82: tracked in #91","builder"),/app\/pull\/82.*app\/issues\/91/);
assert.match(linked("started build 51","builder"),/app\/issues\/51/);
assert.match(linked("closed by docs PR 1334, see docs issue 1348","builder"),/docs\/pull\/1334.*docs\/issues\/1348/);
assert.match(linked("merged PR 12 and issue 13","builder"),/app\/pull\/12.*app\/issues\/13/);
{
  const { shortRepo } = await import("./review-history.mjs");
  assert.equal(shortRepo("acme-docs","acme-"),"docs");
  assert.equal(shortRepo("docs","acme-"),"docs");
  assert.equal(shortRepo("acme-docs",undefined),"acme-docs");
  const from=page.indexOf("const refsL = "), refs=runInNewContext(page.slice(from,page.indexOf("\n});",from)+4)+"\nrefsL",{
    esc:ctx.esc, S:{reviewCatalog:{repos:["demo/acme-docs","demo/acme-app"]}}, UI:{links:urls},
    repoShort:r=>shortRepo(r,"acme-"), refText:(k,n)=>k+" "+n,
    lk:(u,t)=>"["+t+"]("+u+")", linkTo:(tpl,repo,n)=>repo?.includes("/")?`https://github.com/${repo}/pull/${n}`:tpl.replace("{repo}",repo??"app").replace("{n}",n)
  });
  assert.equal(refs("waits on docs PR 7"),"waits on docs [pr 7](https://github.com/demo/acme-docs/pull/7)");
  assert.equal(refs("waits on PR 8"),"waits on [pr 8](https://github.com/demo/app/pull/8)");
}
assert.match(linked("issue #9","actions"),/issues\/9/);
assert.doesNotMatch(linked("run 15 min, 2026-12-13, #123abc <img>","builder"),/https:|<img>/);

// Run anyway: the server lets through only a held job's own target and a provider the brain offered for it.
{
  const H = "f".repeat(40), T = `acme/shop#12@${H}`;
  const held = { reviews: { paceHeld: [{ repo: "acme/shop", n: 12, head: H, why: "pace brake: x", roomFor: [{ id: "primary", label: "Primary" }] }] } };
  const gateRA = runInNewContext(`${gate}\nargsFor`, { CFG: { setKeys: [] }, DEMO: true, demo, cache: { data: held }, validateRoleSetting, loadRouteConfig: demo.routeConfig });
  assert.deepEqual(Array.from(gateRA("run-anyway", ["review", T])), ["review", T], "run anyway on a held review");
  assert.deepEqual(Array.from(gateRA("run-anyway", ["review", T, "primary"])), ["review", T, "primary"], "run anyway on an offered provider");
  assert.deepEqual(Array.from(gateRA("run-anyway", ["review", "12"])), ["review", "12"], "a number is passed on; the brain checks it");
  assert.deepEqual(Array.from(gateRA("run-anyway", ["build", "409"])), ["build", "409"], "run anyway on a build");
  assert.deepEqual(Array.from(gateRA("run-anyway-cancel", ["review", T])), ["review", T], "cancel");
  for (const bad of [["review", T, "review"], ["review", `acme/shop#13@${H}`, "primary"], ["review", T, "rm -rf"], ["review", "x; ls"], ["merge", "12"], ["build", "12", "primary"], ["review"], ["review", T, "primary", "more"]])
    assert.equal(gateRA("run-anyway", bad), null, `refused: run-anyway ${bad.join(" ")}`);
  assert.equal(gateRA("run-anyway-cancel", ["review", T, "primary"]), null, "cancel takes no provider");
  assert.equal(gateRA("run-anyway-cancel", ["build", "12"]), null, "builds have nothing to cancel");
  // The demo brain: Run anyway only on its held review, the flag shows on the row, and cancel takes it back.
  demo.act("set", ["rule.allowance.mode", "spread"]); // the demo runs free; a held review needs Make it last until reset
  const ph = () => demo.state().reviews.paceHeld[0];
  assert.equal(ph().picked, true, "the demo's held review is a pick");
  assert.ok(ph().roomFor.length === 2 && ph().actions.includes("run-anyway") && ph().brakes[0].state === "allowance", "held review carries its reason as fields");
  assert.equal(demo.act("run-anyway", ["review", "1211"]).ok, false, "a review that is not held is refused");
  assert.equal(demo.act("run-anyway", ["review", "1219", "codex"]).ok, false, "a provider it did not offer is refused");
  assert.equal(demo.act("run-anyway", ["review", "1219", "review"]).ok, true);
  assert.equal(ph().runAnyway.provider, "review", "the row shows Run anyway is set");
  assert.equal(demo.act("run-anyway-cancel", ["review", "1219"]).ok, true);
  assert.equal(ph().runAnyway, undefined, "cancel takes it back");
  assert.match(demo.act("review", ["1219"]).output, /held right now by the daily allowance/, "a Review click on a held PR says so at once");
}
console.log("run anyway: server gate and demo ok");
// The held line on the page: worded from fields, with Run anyway only when a provider has room.
{
  const p = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const code = p.slice(p.indexOf("const bdD ="), p.indexOf("function dayName(")) + p.slice(p.indexOf("// ---- Held work"), p.indexOf("// After a click (Review"));
  const NOW = Date.parse("2026-12-14T07:00:00Z");
  const env = { UI: { tzOffsetHours: 6, tzLabel: "BD" }, MON: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"], WD: ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"], pad: (n) => String(n).padStart(2, "0"),
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, ""), ago: (m) => `${m} min ago`, providerName: (id) => id, paceHeld: () => [], paceWhy: (w) => String(w ?? ""), notLive: () => false, S: { reviews: { checkedMin: 2 } }, Date: class extends Date { static now() { return NOW; } } };
  const H = runInNewContext(`${code}\n({ holdBlock, holdReason })`, env);
  const h = { reason: "pace", until: "2026-12-14T07:44:00Z", picked: true, actions: ["run-anyway"], roomFor: [{ id: "primary", label: "Primary" }], brakes: [{ provider: "primary", label: "Primary", state: "runsOut", runsOutAt: Date.parse("2026-12-15T06:47:00Z") }] };
  assert.equal(H.holdReason(h), "Primary would run out tomorrow around 12:47 PM BD, before its weekly reset");
  const html = H.holdBlock(h, { kind: "review", target: "a/b#1@x", n: 1 });
  assert.match(html, /Next check 1:44 PM BD\. Nothing failed; you asked for it/);
  assert.match(html, /data-ra="run\|review\|a\/b#1@x\|">Run anyway/);
  assert.doesNotMatch(html, /Run on /, "one provider with room: no per-provider buttons");
  assert.match(H.holdBlock({ ...h, roomFor: [{ id: "primary" }, { id: "review" }] }, { target: "t" }), /Run on review/);
  assert.doesNotMatch(H.holdBlock({ ...h, roomFor: [], actions: [] }, { target: "t" }), /Run anyway/, "no room: no Run anyway");
  assert.match(H.holdBlock({ ...h, roomFor: [], actions: [] }, { target: "t" }), /No provider has room/);
  const set = H.holdBlock({ ...h, runAnyway: { at: "x", provider: "primary" } }, { kind: "review", target: "t" });
  assert.match(set, /Run anyway is set on primary:.*Cancel Run anyway/);
  assert.equal(H.holdReason({ reason: "pace", brakes: [{ label: "Codex", state: "fast" }] }, "build"), "Codex is spending faster than its weekly budget");
  const next = Date.parse("2026-12-14T18:00:00Z"); // midnight in Dhaka
  assert.equal(H.holdReason({ reason: "pace", brakes: [{ label: "Primary", state: "allowance", nextAt: next }] }), "Today's allowance on Primary is used; it starts tomorrow at 12:00 AM BD, when the next share opens");
  assert.equal(H.holdReason({ reason: "pace", brakes: [{ label: "Primary", state: "allowance", forBuilds: true, nextAt: next }] }), "Primary keeps the rest of today's allowance for builds; it starts tomorrow at 12:00 AM BD, when the next share opens");
  assert.equal(H.holdReason({ reason: "pace", brakes: [{ label: "Primary", state: "reserve" }] }), "Primary is down to the part of its week kept for your own chats");
  assert.equal(H.holdReason({ reason: "capacity", text: "no account has room" }), "no account has room");
}
console.log("held line on the page ok");
