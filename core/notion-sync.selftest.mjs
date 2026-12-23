// Notion kept in step with GitHub: ties, stages, hand changes, the queue and undo. A made-up Notion and GitHub in memory
// (server/notion-sync-demo.mjs): nothing here reaches the network. Run: node --test core/notion-sync.selftest.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settings, sources, ghRef, requestRefs, prNames, stageOf, rowStage, whose, ownersFrom, docOwners, MARK } from "./notion-sync.mjs";
import { settings as notionSettings, proposals, gate, index, refusedKey } from "./notion.mjs";
import { notionApi, readToken } from "./notion-api.mjs";
import { makeNotionSync, makeQueue, FILE } from "../server/notion-sync.mjs";
import { fakeNotion, fakeGitHub, syncConfig, demoLinks, pid, ME, MATE, REPO, DOCS, TABLE } from "../server/notion-sync-demo.mjs";
import { demoRows, demoConfig } from "../server/notion-demo.mjs";

const { issueUrl, prUrl, docUrl } = demoLinks, T1 = "2026-12-20T09:00:00Z", T2 = "2026-12-21T09:00:00Z", T3 = "2026-12-22T09:00:00Z";
const NOW = () => Date.parse("2026-12-23T10:00:00Z");
// A panel with these requests, issues and PRs. again() starts a second server on the same data folder.
function world({ requests, issues, prs, live, sync, dir = mkdtempSync(join(tmpdir(), "pw-sync-")), state = {} }) {
  const N = fakeNotion(requests), G = fakeGitHub({ issues, prs, live });
  const start = (extra = {}) => makeNotionSync({ cfg: syncConfig({ ...sync, ...extra }), dataDir: dir, gh: G.gh, fetch: N.fetch, sleep: async () => {}, env: { PITWALL_NOTION_TOKEN: "made-up-token" }, now: NOW, getState: () => state });
  const w = { N, G, dir, y: start(), state, again: (extra) => (w.y = start(extra)), yes: (i = 0) => { const c = w.y.needs()[i]; return w.y.act("notion-sync-confirm", [c.actions[0].args.join(",")]); }, end: () => rmSync(dir, { recursive: true, force: true }) };
  return w;
}
const one = (extra = {}) => ({ requests: [{ n: 7, title: "Save a search", sources: [issueUrl(10)], ...extra.request }], issues: { 10: {}, ...extra.issues }, prs: extra.prs ?? { 20: { for: 10 } }, live: extra.live, sync: extra.sync, state: extra.state });
const row = (w, n = 7) => w.y.store().rows[pid(n)], card = (w, n = 7) => w.y.store().cards[pid(n)];
const run = (name, fn) => test(name, async () => { const made = []; try { await fn((o) => { const w = world(o); made.push(w); return w; }); } finally { for (const w of made) w.end(); } });

// ---- the four cases the owner asked for ----------------------------------------------------------------------------
run("a PR merged into another PR's branch changes nothing, until that branch reaches the trunk", async (mk) => {
  const w = mk(one({ request: { status: "In progress", owner: [ME] }, prs: { 20: { for: 10, base: "feature", merged: T1, sha: 3 }, 21: { for: 99, head: "feature" } } }));
  await w.y.refresh();
  assert.equal(row(w).stage.stage, "hold");
  assert.ok(!card(w).changes.some((c) => c.field === "status"), "the status is not touched");
  w.G.prs[21].merged = T2; w.G.prs[21].sha = 4; await w.y.refresh();
  assert.deepEqual(card(w).changes.find((c) => c.field === "status"), { field: "status", from: "In progress", to: "In review", why: "issue 10: PR 20 is merged, the issue is still open" });
  // the outer branch went to the trunk before this PR went into it: this change is not in there
  w.G.prs[20].merged = T3; await w.y.refresh(); assert.equal(row(w).stage.stage, "hold");
});
run("two issues with one live: not Done until both are in the build", async (mk) => {
  const w = mk({ requests: [{ n: 7, title: "Two parts", status: "In progress", owner: [ME], sources: [issueUrl(10), issueUrl(11)] }], live: 5,
    issues: { 10: { state: "closed" }, 11: { state: "closed" } }, prs: { 20: { for: 10, merged: T1, sha: 4 }, 21: { for: 11, merged: T2, sha: 6 } } });
  await w.y.refresh(); assert.match(card(w).changes[0].why, /PR 21 is merged, not in production yet/); assert.equal(card(w).changes[0].to, "In review");
  w.G.issues[11] = {}; w.G.prs = Object.assign(w.G.prs, { 21: { for: 12 } }); await w.y.refresh(); // the second not picked up at all
  assert.equal(row(w).stage.stage, "progress");
  w.G.issues[11] = { state: "closed" }; w.G.prs[21] = { for: 11, merged: T2, sha: 6 }; w.G.live = 6; await w.y.refresh();
  assert.equal(card(w).changes[0].to, "Done");
});
run("a field a person changed is left, and the difference shows", async (mk) => {
  const w = mk(one()); await w.y.refresh(); assert.equal((await w.yes()).code, 200); assert.equal(w.N.page(7).status, "In review");
  w.N.hand(7, { status: "Planned" }); await w.y.refresh();
  assert.equal(card(w), undefined); assert.deepEqual(row(w).diffs.map((d) => [d.has, d.says]), [["Planned", "In review"]]);
  w.G.issues[10].state = "closed"; w.G.prs[20] = { for: 10, merged: T1, sha: 1 }; w.G.live = 2; await w.y.refresh(); // the work moves on: still the person's
  assert.equal(card(w), undefined); assert.equal(row(w).diffs[0].says, "Done"); assert.equal(w.N.page(7).status, "Planned");
  const before = w.N.writes().length, r = await w.y.act("notion-sync-take", [pid(7)]); // the owner hands it back: a card, not a write
  assert.equal(r.code, 200); assert.equal(w.N.writes().length, before); assert.equal(card(w).changes[0].from, "Planned");
  await w.yes(); assert.equal(w.N.page(7).status, "Done");
});
run("changed by a person between the card and the yes: nothing is written", async (mk) => {
  const w = mk(one()); await w.y.refresh(); w.N.hand(7, { status: "Planned" });
  const r = await w.yes(); assert.equal(r.code, 409); assert.match(r.body.output, /A person changed it: it stays "Planned"/);
  assert.equal(w.N.writes().length, 0); assert.equal(w.N.page(7).status, "Planned");
});
run("someone else took the request between the card and the yes: nothing is written", async (mk) => {
  const w = mk(one()); await w.y.refresh(); w.N.hand(7, { owner: [MATE] });
  assert.equal((await w.yes()).code, 409); assert.equal(w.N.writes().length, 0);
});
run("the same event twice: one card, one write, one line", async (mk) => {
  const w = mk(one()); await w.y.refresh(); const h = card(w).hash; await w.y.refresh(); assert.equal(card(w).hash, h); assert.equal(w.y.needs().length, 1);
  const a = w.y.needs()[0].actions[0].args, [x, z] = await Promise.all([w.y.act("notion-sync-confirm", a), w.y.act("notion-sync-confirm", a)]); // two clicks at once
  assert.deepEqual([x.code, z.code].sort(), [200, 409]); assert.equal(w.N.writes().length, 2); // the two fields in one, then the line
  await w.y.refresh(); await w.y.refresh(); assert.equal(card(w), undefined); assert.equal(w.N.text(7).split(MARK).length, 2);
  w.again(); await w.y.refresh(); assert.equal(card(w), undefined); assert.equal(w.N.writes().length, 2); // a restart remembers
});

// ---- what a request is tied to ---------------------------------------------------------------------------------------
test("only issues and PRs named under Sources tie; citations and other sections do not", () => {
  const b = (type, text, ...links) => ({ type, text, links });
  const got = sources([b("paragraph", "see", issueUrl(1)), b("heading_2", "Sources"), b("paragraph", "x", issueUrl(2), prUrl(3), prUrl(4) + "#pullrequestreview-1", `https://github.com/${REPO}/blob/main/issues/5`, issueUrl(6) + "#issuecomment-2"),
    b("paragraph", `${MARK} storefront PR 9`, prUrl(9)), b("heading_2", "Related"), b("paragraph", "y", issueUrl(8))]);
  assert.deepEqual(got.map((r) => [r.key, r.kind]), [[`${REPO}#2`, "issue"], [`${REPO}#3`, "pr"]]);
  assert.equal(ghRef("https://example.com/octo-org/storefront/issues/2"), null);
});
test("a request number ties from the title, or when it is the only one in the text", () => {
  assert.deepEqual(requestRefs({ title: "Fix REQ-12", body: "see REQ-9" }, "REQ"), [12]); assert.deepEqual(requestRefs({ title: "x", body: "For REQ-12." }, "REQ"), [12]);
  assert.deepEqual(requestRefs({ title: "x", body: "REQ-12 and REQ-9" }, "REQ"), []); assert.deepEqual(requestRefs({ title: "x", body: "PREREQ-12 XX-REQ-3" }, "REQ"), []);
});
run("a request number in one of your issues ties the request", async (mk) => {
  const w = mk(one({ request: { sources: [] }, issues: { 10: { title: "Save a search (REQ-7)" } } })); await w.y.refresh(); assert.equal(card(w).changes[0].to, "In review");
});
test("a PR is for an issue by a closing word or its title, never a mention", () => {
  const p = (title, body, repo = REPO) => prNames({ repo, title, body }, REPO, 10);
  assert.ok(p("x", "Closes #10")); assert.ok(p("Work (#10)", "")); assert.ok(p("x", `fixes ${issueUrl(10)}`)); assert.ok(p("x", `Resolves ${REPO}#10`, DOCS));
  assert.ok(!p("x", "Stacked on #10")); assert.ok(!p("x", "Closes #101")); assert.ok(!p("Work (#10)", "", DOCS));
});

// ---- whose it is -----------------------------------------------------------------------------------------------------
run("other people's work is never touched", async (mk) => {
  const w = mk({ requests: [{ n: 1, title: "Theirs in Notion", owner: [MATE], sources: [issueUrl(10)] }, { n: 2, title: "Shared", owner: [ME, MATE], sources: [issueUrl(10)] }, { n: 3, title: "Mine, but a teammate's issue", owner: [ME], sources: [issueUrl(11)] },
    { n: 4, title: "Nobody's, mixed", sources: [issueUrl(10), issueUrl(11)] }, { n: 5, title: "Nobody's, a teammate's issue", sources: [issueUrl(11)] }], issues: { 10: {}, 11: { owner: "sam" } }, prs: { 20: { for: 10 }, 21: { for: 11, by: "sam" } } });
  await w.y.refresh(); assert.deepEqual(w.y.needs(), []); assert.deepEqual(w.y.view().left.map((l) => l.title).sort(), ["Nobody's, mixed", "Shared"]);
  assert.deepEqual(w.y.view().conflicts.map((c) => c.title).sort(), ["Mine, but a teammate's issue", "Theirs in Notion"]);
});
run("a teammate's issue on your request holds it back and never moves it forward", async (mk) => {
  const w = mk({ requests: [{ n: 7, title: "Both", owner: [ME], sources: [issueUrl(10), issueUrl(11)] }], issues: { 10: {}, 11: { owner: "sam" } }, prs: { 21: { for: 11 } }, live: 9 });
  await w.y.refresh(); assert.equal(card(w), undefined); // only theirs is moving
  w.G.issues[10].state = "closed"; w.G.prs[20] = { for: 10, merged: T1, sha: 1 }; await w.y.refresh();
  assert.equal(card(w).changes[0].to, "In review"); assert.ok(!card(w).changes.some((c) => c.field === "links" && c.to.some((p) => p.key.endsWith("#21"))), "their PR is not linked");
});

run("evidence decides whose it is; a clash with the name in Notion is a conflict and is never written", async (mk) => {
  const w = mk({ requests: [{ n: 1, title: "Mine, named a teammate", owner: [MATE], sources: [issueUrl(10)] }, { n: 2, title: "Theirs, named me", owner: [ME], sources: [issueUrl(11)] }, { n: 3, title: "Nobody yet", sources: [issueUrl(10)] }],
    issues: { 10: {}, 11: { owner: "sam" } }, prs: { 20: { for: 10 }, 21: { for: 11, by: "sam", owner: "sam" } }, sync: { ask: false } });
  await w.y.refresh(); const c = w.y.view().conflicts; assert.equal(w.N.writes().length, 0);
  assert.deepEqual(c.map((x) => [x.title, x.sure]).sort(), [["Mine, named a teammate", 80], ["Theirs, named me", 80]]); assert.match(c.find((x) => /Theirs/.test(x.title)).why, /it is sam's, Notion names you/);
  assert.deepEqual(w.y.needs().map((x) => x.text), ['Notion: update request REQ-3 "Nobody yet"']); for (const n of [1, 2]) assert.equal((await w.y.act("notion-sync-confirm", [pid(n), "0".repeat(12)])).code, 409); assert.equal(w.N.writes().length, 0);
});
test("less evidence is less sure, and evidence that splits decides nothing", () => {
  const s = settings(syncConfig()), own = { payment: "you", fees: "sam" }, i = (o) => ({ key: `${REPO}#1`, kind: "issue", state: "open", assignees: ["you"], labels: [], prs: [], ...o }), pr = (author, coders = [author]) => ({ key: `${REPO}#2`, state: "open", author, coders });
  assert.deepEqual([whose([i()], own, s).who, whose([i()], own, s).sure], ["you", 40]); assert.equal(whose([i({ labels: ["Payment Module"] })], own, s).sure, 60);
  const all = whose([i({ labels: ["Payment Module"], prs: [pr("you")] })], own, s); assert.deepEqual([all.who, all.sure, all.gaps], ["you", 95, []]);
  assert.equal(whose([i({ labels: ["Fees Module"], prs: [pr("sam")] })], own, s).who, "sam"); // assigned to you, but the PR, the commits and the module are not yours
  const split = whose([i({ prs: [pr("sam")] })], null, s); assert.equal(split.who, null); assert.deepEqual(split.close, ["you", "sam"]); assert.match(split.gaps.join(), /ownership document could not be read/);
  assert.equal(whose([i({ assignees: [] })], own, s).who, null); assert.equal(whose([i({ state: "closed", reason: "not_planned" })], own, s).who, null);
});
test("the owners are read from the document's own list, and a list that changed shape gives nothing", () => {
  const o = { start: "The list", end: "So" }, t = "x owns y. The list, by login: Ann-1 owns Media (`a.md`), Login (`b.md`), and TAP; bob owns Order (`c.md`) and Platform (the `p/` folder), as primary owner with cy as secondary owner; and dee owns Design (the rest (all) of it). So it is.";
  assert.deepEqual(ownersFrom(t, o), { media: "ann-1", login: "ann-1", tap: "ann-1", order: "bob", platform: "bob", design: "dee" }); assert.equal(ownersFrom("something else", o), null); assert.equal(ownersFrom("The list is gone. So", o), null);
  assert.deepEqual(docOwners(["Order Module", "bug", "Login Module"], ownersFrom(t, o)), ["bob", "ann-1"]); assert.deepEqual(docOwners(["Payment Module"], { payments: "x" }, { payment: "payments" }), ["x"]);
});
run("every issue of yours is matched, documents too; the ones with no request are listed apart", async (mk) => {
  const w = mk({ requests: [{ n: 7, title: "One", owner: [ME], sources: [issueUrl(10), docUrl(50)] }, { n: 8, title: "Mentions it", head: "Related", sources: [issueUrl(12)] }], live: 5,
    issues: { 10: { state: "closed", closed: "2026-12-16T00:00:00Z" }, 11: { title: "No request" }, 12: {}, 13: { state: "closed", closed: "2026-12-14T00:00:00Z" }, 14: { owner: "sam" }, 50: { repo: DOCS } }, prs: { 20: { for: 10, merged: T1, sha: 1 } } });
  await w.y.refresh(); const v = w.y.view().issues; assert.deepEqual([v.total, v.matched, v.notion], [4, 2, true]);
  assert.deepEqual(v.none.map((i) => [i.key, i.mentioned]).sort(), [[`${REPO}#11`, []], [`${REPO}#12`, ["REQ-8"]]]);
  assert.equal(card(w).changes[0].to, "In review"); assert.match(card(w).changes[0].why, /live, but handbook#50 is still open/); // an open document issue keeps it from Done
  w.G.issues[50].state = "closed"; await w.y.refresh(); assert.equal(card(w).changes[0].to, "Done");
  w.G.down = (p) => p === `repos/${DOCS}/issues`; await w.y.refresh(); assert.match(w.y.view().error, /handbook did not answer/); // said, not hidden
});
run("the builder's share of GitHub is left alone: a pause, a low hour and a cap all stop the sync, not the builder", async (mk) => {
  const w = mk(one()); w.G.left = 100; await w.y.refresh(); assert.equal(w.G.calls.length, 1); assert.match(w.y.view().error, /kept for the builder/); assert.equal(w.N.calls.length, 0);
  w.G.calls.length = 0; const p = makeNotionSync({ cfg: syncConfig(), dataDir: w.dir, gh: w.G.gh, fetch: w.N.fetch, env: { PITWALL_NOTION_TOKEN: "made-up-token" }, now: NOW, paused: () => true }); await p.refresh(); assert.equal(w.G.calls.length, 0); assert.match(p.view().error, /limit is used up/);
  const issues = {}, prs = {}; for (let n = 100; n < 120; n++) { issues[n] = {}; prs[n + 100] = { for: n }; } const m = mk({ requests: [{ n: 7, title: "Late one", sources: [issueUrl(119)] }], issues, prs, sync: { maxCalls: 60 } });
  await m.y.refresh(); assert.ok(m.G.calls.length <= 61, String(m.G.calls.length)); assert.equal(card(m), undefined); for (let k = 0; k < 4; k++) await m.y.refresh(); assert.equal(card(m).changes[0].to, "In review"); // it gets there over a few passes
});
run("a second pass reads only what changed", async (mk) => {
  const w = mk(one()); await w.y.refresh(); w.G.calls.length = 0; await w.y.refresh(); assert.ok(!w.G.calls.some((a) => /timeline|commits/.test(a[3])));
  w.G.prs[20].draft = true; await w.y.refresh(); assert.equal(row(w).stage.stage, "progress"); w.G.prs[21] = { for: 10 }; await w.y.refresh(); assert.equal(row(w).stage.stage, "review"); // a new PR for a known issue
});

// ---- stages ----------------------------------------------------------------------------------------------------------
test("each step of the work gives its status", () => {
  const i = (prs, o = {}) => stageOf({ key: `${REPO}#10`, kind: "issue", mine: true, state: "open", prs: prs.map((p, n) => ({ key: `${REPO}#${n + 1}`, ...p })), ...o }).stage, M = { state: "merged", mergedAt: T2, live: true };
  assert.equal(i([]), "none"); assert.equal(i([], { working: true }), "progress"); assert.equal(i([{ state: "open", draft: true }]), "progress"); assert.equal(i([{ state: "open" }]), "review");
  assert.equal(i([M]), "review"); assert.equal(i([M], { state: "closed" }), "done"); assert.equal(i([{ ...M, live: false }], { state: "closed" }), "review"); assert.equal(i([{ ...M, live: null }], { state: "closed" }), "review");
  assert.equal(i([{ state: "closed" }]), "progress"); assert.equal(i([M], { reopenedAt: T3 }), "progress"); assert.equal(i([M], { reopenedAt: T1 }), "review"); // merged after the reopening
  assert.equal(i([], { state: "closed" }), "unknown"); assert.equal(i([], { state: "closed", reason: "not_planned" }), "dropped"); assert.equal(i([{ ...M, parked: true }, M], { state: "closed" }), "hold");
  assert.equal(rowStage([{ key: "a/b#1", kind: "issue", mine: true, state: "closed", prs: [{ key: "a/b#2", ...M }] }], ["a/docs#3"]).stage, "review"); // an open document issue keeps it from Done
});
run("closed without merging goes back to In progress, once Pitwall wrote the value before it", async (mk) => {
  const w = mk(one()); await w.y.refresh(); await w.yes(); w.G.prs[20].state = "closed"; await w.y.refresh(); assert.deepEqual([card(w).changes[0].from, card(w).changes[0].to], ["In review", "In progress"]);
});
run("a later status a person set before Pitwall ever wrote is not moved back", async (mk) => {
  const w = mk(one({ request: { status: "Done", owner: [ME] } })); await w.y.refresh(); assert.ok(!card(w).changes.some((c) => c.field === "status")); assert.match(row(w).diffs[0].why, /before Pitwall did/);
});
run("the builder working on the issue counts as picked up", async (mk) => {
  const w = mk(one({ prs: {}, state: { builderDetail: { job: { kind: "build", target: "10" } } } })); await w.y.refresh(); assert.equal(card(w).changes[0].to, "In progress");
});
run("GitHub not answering is never read as nothing there", async (mk) => {
  const w = mk(one()); await w.y.refresh(); await w.yes(); w.G.issues[10].title = "changed"; w.G.down = (p) => /timeline/.test(p); await w.y.refresh();
  assert.equal(card(w), undefined); assert.match(w.y.view().error, /could not be checked/); assert.equal(w.y.view().issues.none.concat(w.y.store().issues.list).find((i) => i.stage === "unread")?.why, "GitHub could not be read"); assert.equal(w.N.writes().length, 2);
});
run("an unreadable live build never gives Done", async (mk) => {
  const w = mk(one({ request: { status: "In progress", owner: [ME] }, issues: { 10: { state: "closed" } }, prs: { 20: { for: 10, merged: T1, sha: 1 } }, live: 5 })); w.G.down = (p) => /contents/.test(p); await w.y.refresh();
  assert.equal(card(w).changes[0].to, "In review"); assert.equal(w.y.view().live, "");
});

// ---- writing ---------------------------------------------------------------------------------------------------------
run("the card shows the old and the new value; only its own two fields and one line are written", async (mk) => {
  const w = mk(one()); await w.y.refresh(); const c = w.y.needs()[0];
  assert.deepEqual(c.will.slice(0, 2), ["Stage: Untriaged → In review", "Owner: empty → you"]); assert.match(c.will[2], /no link to storefront PR 20 → one line at the end/); assert.equal(c.owner, "you");
  await w.yes(); const [p, l] = w.N.writes(); assert.deepEqual(p.body, { properties: { Stage: { status: { name: "In review" } }, Owner: { people: [{ object: "user", id: ME }] } } });
  assert.equal(l.path, `blocks/${pid(7)}/children`); assert.match(w.N.text(7), /Pull requests \(added by Pitwall\): storefront PR 20$/);
});
run("off is off, writing off writes nothing, and Stop stops at once", async (mk) => {
  const off = mk(one({ sync: { on: false } })); await off.y.refresh(); assert.equal(off.N.calls.length + off.G.calls.length, 0); assert.equal(off.y.view(), null); assert.equal((await off.y.act("notion-sync-confirm", [pid(7), "0".repeat(12)])).code, 400);
  const w = mk(one({ sync: { write: false } })); await w.y.refresh(); assert.equal(w.y.view().plans.length, 1); assert.deepEqual(w.y.needs(), []);
  assert.match((await w.y.act("notion-sync-confirm", [pid(7), card(w).hash])).body.output, /off in the local config/); assert.equal(w.N.writes().length, 0);
  const s = mk(one()); await s.y.refresh(); const a = s.y.needs()[0].actions[0].args; await s.y.act("notion-sync-stop"); const n = s.N.calls.length; await s.y.refresh();
  assert.equal(s.N.calls.length, n); assert.deepEqual(s.y.needs(), []); assert.equal((await s.y.act("notion-sync-confirm", a)).code, 409); s.again(); assert.ok(s.y.view().stopped); // a restart keeps it stopped
  await s.y.act("notion-sync-start"); assert.equal((await s.y.act("notion-sync-confirm", a)).code, 200);
  const d = settings({}); assert.deepEqual([d.on, d.write, d.ask], [false, false, true]); assert.equal(settings({ notion: { on: true, write: true } }).on, false); assert.ok(refusedKey("notion.sync.write"));
});
run("wrong words, or a skipped card, write nothing", async (mk) => {
  const w = mk(one()); await w.y.refresh(); assert.equal((await w.y.act("notion-sync-confirm", [pid(7), "0".repeat(12)])).code, 409); const a = w.y.needs()[0].actions;
  await w.y.act("notion-sync-skip", a[1].args); await w.y.refresh(); assert.deepEqual(w.y.needs(), []); assert.equal((await w.y.act("notion-sync-confirm", a[0].args)).code, 409); assert.equal(w.N.writes().length, 0);
});
run("undo puts the old values back and does not offer the same again", async (mk) => {
  const w = mk(one()); await w.y.refresh(); await w.yes(); const n = w.y.view().log[0].n; assert.equal(w.y.view().log[0].undo, true);
  assert.equal((await w.y.act("notion-sync-undo", [n])).code, 200); assert.deepEqual([w.N.page(7).status, w.N.page(7).owner], ["Untriaged", []]); assert.ok(!w.N.text(7).includes(MARK));
  await w.y.refresh(); assert.deepEqual(w.y.needs(), []); assert.equal((await w.y.act("notion-sync-undo", [n])).code, 409); // once
});
run("undo leaves what a person changed since", async (mk) => {
  const w = mk(one()); await w.y.refresh(); await w.yes(); w.N.hand(7, { status: "Done" }); w.N.page(7).blocks.at(-1).rt.push({ plain_text: " and more" });
  const r = await w.y.act("notion-sync-undo", [1]); assert.match(r.body.output, /Left as it is.*Stage/); assert.equal(w.N.page(7).status, "Done"); assert.match(w.N.text(7), /and more/); assert.deepEqual(w.N.page(7).owner, []);
});
run("a write that fails half way says so, is not doubled, and the rest is offered again", async (mk) => {
  const w = mk(one()); await w.y.refresh(); w.N.fail = (m, p) => (m === "PATCH" && /children/.test(p) ? 500 : null);
  assert.match((await w.yes()).body.output, /Only partly written/); w.N.fail = null; await w.y.refresh(); assert.deepEqual(card(w).changes.map((c) => c.field), ["links"]);
  await w.yes(); await w.y.refresh(); assert.equal(card(w), undefined); assert.equal(w.N.text(7).split(MARK).length, 2);
});
run("a write whose answer is lost is not sent again blindly", async (mk) => {
  const w = mk(one({ request: { owner: [ME], sources: [issueUrl(10), prUrl(20)] } })); await w.y.refresh(); let sent = 0; w.N.fail = (m) => (m === "PATCH" ? (sent++, "timeout") : null);
  assert.match((await w.yes()).body.output, /not clear/); assert.equal(sent, 1); w.N.fail = null; w.N.hand(7, { status: "In review" }); // it had landed
  await w.y.refresh(); assert.equal(card(w), undefined); assert.deepEqual(row(w).diffs, []);
});
run("nothing is written when the undo log cannot be read or saved", async (mk) => {
  const w = mk(one()); writeFileSync(join(w.dir, FILE), "{ broken"); w.again(); await w.y.refresh(); assert.match(w.y.view().error, /could not be read/); assert.equal(w.N.calls.length, 0); assert.equal(readFileSync(join(w.dir, FILE), "utf8"), "{ broken");
  const v = mk(one()); await v.y.refresh(); const a = v.y.needs()[0].actions[0].args; rmSync(v.dir, { recursive: true }); assert.match((await v.y.act("notion-sync-confirm", a)).body.output, /undo log could not be saved/); assert.equal(v.N.writes().length, 0);
});
run("asking off: a first write still asks, a repeat goes by itself, and an undone row asks again", async (mk) => {
  const w = mk(one({ sync: { ask: false } })); await w.y.refresh(); assert.equal(w.N.writes().length, 0); await w.yes();
  w.G.prs[20].state = "closed"; await w.y.refresh(); assert.equal(w.N.page(7).status, "In progress"); assert.equal(w.y.view().log[0].by, "auto");
  await w.y.act("notion-sync-undo", [2]); w.G.prs[21] = { for: 10, draft: true }; const n = w.N.writes().length; await w.y.refresh(); assert.equal(w.N.writes().length, n);
});
test("one queue: writes never overlap, and a failed one does not block the next", async () => {
  const q = makeQueue(); let now = 0, most = 0; const job = (bad) => async () => { most = Math.max(most, ++now); await new Promise((ok) => setTimeout(ok, 5)); now--; if (bad) throw new Error("x"); return 1; };
  const r = await Promise.allSettled([q(job()), q(job(true)), q(job())]); assert.equal(most, 1); assert.deepEqual(r.map((x) => x.status), ["fulfilled", "rejected", "fulfilled"]);
});

// ---- the walls ---------------------------------------------------------------------------------------------------------
test("the Notion client refuses another table, another person, and any write while writing is off", async () => {
  const N = fakeNotion([{ n: 1, title: "x" }, { n: 2, title: "a plan row", table: "f".repeat(32) }]), s = settings(syncConfig()), A = notionApi(s, { token: "t", fetch: N.fetch }), a = await A.page(pid(1)), plan = await A.page(pid(2));
  await assert.rejects(A.setProps(plan, { status: "Done" }), /not a row of the requests table/); await assert.rejects(A.addLine(plan, MARK, []), /not a row/); await assert.rejects(A.dropLine(plan, pid(9), "x"), /not a row/);
  await assert.rejects(A.setProps(a, { assignees: [MATE] }), /nobody's name but yours/); await assert.rejects(notionApi({ ...s, write: false }, { token: "t", fetch: N.fetch }).setProps(a, { status: "Done" }), /off in the local config/);
  assert.equal(N.writes().length, 0); assert.equal((await A.rows()).length, 1); assert.equal(s.dataSource, TABLE);
});
test("too many requests waits and tries again; a server error on a write does not", async () => {
  const s = settings(syncConfig()); let n = 0; const waits = [], N = fakeNotion([{ n: 1, title: "x" }]);
  const go = (status, times) => async (u, o) => (o.method === "PATCH" && n++ < times ? { ok: false, status, headers: new Map([["retry-after", "7"]]), json: async () => ({}) } : N.fetch(u, o)), mk = (f) => notionApi(s, { token: "t", fetch: f, sleep: async (ms) => waits.push(ms) });
  const r = await mk(N.fetch).page(pid(1)); await mk(go(429, 2)).setProps(r, { status: "Done" }); assert.deepEqual(waits, [7000, 7000]); n = 0; await assert.rejects(mk(go(502, 1)).setProps(r, { status: "Done" }), (e) => e.unsure === true); assert.equal(n, 1);
});
run("GitHub is only read, and no agent is started anywhere on this path", async (mk) => {
  const w = mk(one()); await w.y.refresh(); await w.yes(); await w.y.act("notion-sync-undo", [1]); assert.ok(w.G.calls.length); assert.ok(w.G.calls.every((a) => a.length === 4 && a[0] === "api" && a[1] === "--method" && a[2] === "GET"));
  for (const f of ["core/notion-sync.mjs", "core/notion-api.mjs", "core/notion-sync-github.mjs", "server/notion-sync.mjs"]) assert.doesNotMatch(readFileSync(new URL("../" + f, import.meta.url), "utf8"), /spawn|execFile|notion-call|claude/i, f);
  for (const d of ["builder", "reviewer"]) for (const f of readdirSync(new URL(`../${d}/`, import.meta.url)).filter((x) => x.endsWith(".mjs"))) assert.doesNotMatch(readFileSync(new URL(`../${d}/${f}`, import.meta.url), "utf8"), /notion-sync/, "nothing in the PR path waits for it");
});
run("the token is missing: it says so, reads nothing, and never shows a token", async (mk) => {
  const w = mk(one()), y = makeNotionSync({ cfg: syncConfig(), dataDir: w.dir, gh: w.G.gh, fetch: w.N.fetch, env: {} }); await y.refresh(); assert.match(y.view().error, /needs a token/); assert.equal(w.N.calls.length, 0, "nothing goes to Notion"); const v = y.view(); // the part GitHub alone can show is there, and says so
  assert.equal(v.issues.notion, false); assert.deepEqual(v.issues.none.map((i) => [i.key, i.stage, i.requests]), [[`${REPO}#10`, "review", undefined]]); assert.deepEqual(y.needs(), []);
  assert.equal(readToken({ tokenEnv: "X", tokenFile: "f" }, {}, () => "secret\n"), "secret"); assert.equal(readToken({ tokenEnv: "X", tokenFile: "f" }, {}, () => { throw new Error("no file"); }), "");
  await w.y.refresh(); assert.ok(existsSync(join(w.dir, FILE))); assert.doesNotMatch(readFileSync(join(w.dir, FILE), "utf8") + JSON.stringify(w.y.view()), /made-up-token/);
});
test("the Release plan is read only unless the local config says otherwise", () => {
  const cfg = notionSettings(demoConfig({ plan: { view: "view://plan" } })), { rows, pages } = demoRows("2026-12-22"), idx = index({ ...rows, bodies: pages }, cfg);
  assert.equal(cfg.plan.readOnly, true); assert.ok(!proposals({ idx, today: "2026-12-22", cfg }).some((c) => c.kind === "tag")); assert.match(gate({ kind: "tag", status: "open", hash: "h" }, cfg, { confirm: true, hash: "h" }).why, /read only/);
});
