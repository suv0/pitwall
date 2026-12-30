// Merge updates only: ties, the status rule, the start time, writing alone, reading back. A made-up Notion and GitHub in
// memory (server/notion-sync-demo.mjs): nothing here reaches the network. Run: node --test core/notion-merge.selftest.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settings, namedIssues, mergeStage, mayAuto, requestLine } from "./notion-sync.mjs";
import { notionApi } from "./notion-api.mjs";
import { makeNotionSync } from "../server/notion-sync.mjs";
import { makePanelSettings, ROWS } from "../server/panel-settings.mjs";
import { makeSwitches } from "../server/switches.mjs";
import { panelConfig as demoPanel } from "../server/demo.mjs";
import { demoSync, fakeNotion, fakeGitHub, syncConfig, issueUrl, prUrl, pid, ME, MATE, REPO, DOCS, TABLE } from "../server/notion-sync-demo.mjs";

const SINCE = "2026-12-19T00:00:00Z", AFTER = "2026-12-19T12:00:00Z", BEFORE = "2026-12-18T12:00:00Z";
const mode = (extra = {}, sync = {}) => ({ on: false, write: true, mergeUpdates: { on: true, unattended: true, since: SINCE, live: { [REPO]: { branch: "production" } }, ...extra }, ...sync });
const closed = (n, extra = {}) => ({ n, title: `Thing ${n}`, state: "closed", reason: "completed", ...extra });
const merged = (n, issue, extra = {}) => ({ n, issue, title: `Work (#${issue})`, merged: AFTER, ...extra });
function world({ requests = [], issues = [], prs = [], live = [], sync = mode(), fetch, clock = () => Date.parse("2026-12-23T10:00:00Z") } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pw-merge-")), N = fakeNotion(requests), G = fakeGitHub({ issues, prs, live }), cfg = syncConfig(sync), logs = [];
  const again = () => makeNotionSync({ cfg, dataDir: dir, gh: (a) => G.gh(a), fetch: fetch ? fetch(N) : N.fetch, sleep: async () => {}, env: { PITWALL_NOTION_TOKEN: "made-up-token" }, log: (m) => logs.push(m), now: () => clock() });
  return { N, G, dir, cfg, logs, again, P: again(), page: (n) => N.pages.get(pid(n)) };
}
const base = (extra = {}) => ({ requests: [{ n: 1, title: "Save a search", status: "Planned", assignees: [ME], issues: [issueUrl(11)] }], issues: [closed(11)], prs: [merged(21, 11)], ...extra });
const run = async (o) => { const w = world(o); await w.P.refresh(); return w; };
const listed = (w) => w.P.view().unsure.list.map((x) => x.why).join(" | ");

test("off by default, and the example file has it off with no start time", () => {
  const ex = JSON.parse(readFileSync(new URL("../config.example.json", import.meta.url), "utf8")).notion.sync.mergeUpdates;
  assert.equal(ex.on, false); assert.equal(ex.unattended, false); assert.equal(settings({}).merge, false);
  assert.equal(settings(syncConfig({ on: false, mergeUpdates: { unattended: true, since: SINCE } })).on, false);
  for (const since of ["", "yesterday", "2026-12-19", "2026-12-19T00:00:00", undefined]) assert.deepEqual(settings(syncConfig(mode({ since }))).missing, ["mergeUpdates.since"], String(since));
  assert.deepEqual(settings(syncConfig(mode({ live: { [REPO]: { branch: "../x" }, [DOCS]: {} } }))).live, {});
});

test("a merge adds its link after what is there and moves the status to In review, alone and once", async () => {
  const w = await run(base({ requests: [{ n: 1, title: "Save a search", status: "Planned", issues: [issueUrl(11)], prs: [prUrl(5)] }], prs: [merged(21, 11), { n: 5, title: "Old", merged: BEFORE }] }));
  assert.equal(w.page(1).status, "In review"); assert.deepEqual(w.page(1).assignees, [], "no name is set");
  assert.deepEqual(w.page(1).prs.map((x) => x.text.content), ["#0", " · ", "Shop PR #21"]); assert.equal(w.page(1).prs[2].text.link.url, prUrl(21));
  assert.deepEqual(w.N.writes().map((c) => [c.method, c.path, Object.keys(c.body.properties)]), [["PATCH", `pages/${pid(1)}`, ["Status", "PRs"]]]);
  assert.ok(!w.N.calls.some((c) => c.path.startsWith("blocks/")), "page text is not even read");
  assert.ok(w.N.calls.findLastIndex((c) => c.method === "GET" && c.path === `pages/${pid(1)}`) > w.N.calls.findIndex((c) => c.method === "PATCH"), "read back after the write");
  assert.deepEqual(w.P.needs(), []); assert.equal(w.P.view().log[0].by, "auto"); assert.equal(w.P.view().ask, false);
  await w.P.refresh(); assert.equal(w.N.writes().length, 1);
  assert.ok((await w.P.act("notion-sync-undo", ["1"])).body.ok);
  assert.equal(w.page(1).status, "Planned"); assert.equal(w.page(1).prs.length, 1);
  const n = w.N.writes().length; await w.P.refresh(); assert.equal(w.N.writes().length, n, "what was undone is not written again");
});

test("names, statuses and link words come from the config", async () => {
  const sync = mode({}, { linkNames: { [REPO]: "Store" }, values: { review: "Checking" } });
  const w = world(base({ sync })); w.page(1).status = "Planned"; await w.P.refresh();
  assert.equal(w.page(1).status, "Checking"); assert.equal(w.page(1).prs[0].text.content, "Store PR #21");
});

test("open work is In progress, merged is In review, live is Done, and a missing rule never gives Done", async () => {
  const status = async (o) => (await run(base(o))).page(1).status;
  assert.equal(await status({ live: [21] }), "Done");
  assert.equal(await status({}), "In review");
  assert.equal(await status({ live: [21], issues: [closed(11, { state: "open", reason: null })] }), "In progress", "the issue is still open");
  assert.equal(await status({ live: [21], prs: [merged(21, 11), { n: 22, issue: 11 }] }), "In progress", "another PR of it is open");
  assert.equal(await status({ live: [21], prs: [merged(21, 11, { base: "b30" }), { n: 30, issue: 99 }] }), "In progress", "it sits in another PR's branch");
  const mate = { requests: [{ n: 1, title: "x", status: "Planned", issues: [issueUrl(11), issueUrl(12)] }], live: [21], issues: [closed(11), { n: 12, title: "Theirs", assignees: ["sam"] }] };
  assert.equal(await status(mate), "In progress", "a teammate's part is open");
  const w = await run(base({ live: [21], sync: mode({ live: {} }) }));
  assert.equal(w.page(1).status, "In review"); assert.match(listed(w), /no live rule for octo-org\/storefront/);
  const mixed = await run(base({ requests: [{ n: 1, title: "x", status: "Planned", issues: [issueUrl(11)], prs: [prUrl(7, DOCS)] }], live: [21], prs: [merged(21, 11), { n: 7, repo: DOCS, title: "Words", merged: AFTER }] }));
  assert.equal(mixed.page(1).status, "In review");
  const S = settings(syncConfig(mode())), pr = { key: `${REPO}#1`, state: "merged", live: true };
  assert.equal(mergeStage({ issues: [{ key: `${REPO}#9`, state: "closed", reason: "completed", prs: [] }], prs: [pr] }, S).want, "In review", "closed with nothing to show for it");
});

test("a later release moves In review to Done", async () => {
  const w = await run(base()); assert.equal(w.page(1).status, "In review");
  w.G.live.push(21); await w.P.refresh();
  assert.equal(w.page(1).status, "Done"); assert.equal(w.page(1).prs.length, 1);
});

test("a status is never moved back, also not with Use GitHub's value", async () => {
  for (const status of ["Done", "In review"]) {
    const w = await run(base({ requests: [{ n: 1, title: "x", status, issues: [issueUrl(11)] }], issues: [closed(11, { state: "open", reason: null })] }));
    assert.equal(w.page(1).status, status); assert.equal(w.page(1).prs.length, 1, "the link still goes");
    if (status === "In review") { assert.match(w.P.view().diffs.list[0].items[0].why, /never moved back/); assert.equal((await w.P.act("notion-sync-take", [pid(1)])).body.ok, false); }
  }
});

test("what a person changed after Pitwall wrote stays", async () => {
  const w = await run(base()); w.page(1).status = "Planned"; w.page(1).prs = []; w.page(1).edited = "2026-12-21T00:00:00.000Z";
  await w.P.refresh();
  assert.equal(w.page(1).status, "Planned"); assert.equal(w.page(1).prs.length, 0); assert.equal(w.N.writes().length, 1); assert.equal(w.P.view().diffs.list[0].items.length, 2);
});

test("nothing merged before the start time is written", async () => {
  const w = await run(base({ prs: [merged(21, 11, { merged: BEFORE })] }));
  assert.equal(w.N.writes().length, 0); assert.equal(w.P.view().unsure.n, 0);
  const two = await run(base({ prs: [merged(21, 11), merged(20, 11, { merged: BEFORE })] }));
  assert.deepEqual(two.page(1).prs.map((x) => x.text.content), ["Shop PR #21"], "an older PR of the same issue is not added");
});

test("no request or several: listed, nothing written and no request made", async () => {
  const none = await run(base({ requests: [{ n: 1, title: "Thing 11", status: "Planned", sources: [issueUrl(11)] }, { n: 2, title: "Other", mentions: [issueUrl(11)] }], issues: [closed(11, { title: "REQ-2 Thing 11" })] }));
  assert.equal(none.N.writes().length, 0); assert.equal(none.P.view().plans.n, 0); assert.match(listed(none), /no request names it/);
  const several = await run(base({ requests: [1, 2].map((n) => ({ n, title: `r${n}`, issues: [issueUrl(11)] })) }));
  assert.equal(several.N.writes().length, 0); assert.match(listed(several), /more than one request names this PR or an issue it closes: REQ-1, REQ-2/);
});

test("the PR and all its issues count together: exactly one request is updated, two are listed with their names", async () => {
  const two = async (requests, o = {}) => { const w = await run({ requests, issues: [closed(11), closed(12)], prs: [merged(21, 11, { body: "Closes #12" })], ...o }); await w.P.refresh(); return w; };
  for (const [name, requests, o] of [
    ["its issue in one, the PR in the other", [{ n: 1, title: "a", issues: [issueUrl(11)] }, { n: 2, title: "b", prs: [prUrl(21)] }]],
    ["the other way round", [{ n: 1, title: "a", prs: [prUrl(21)] }, { n: 2, title: "b", issues: [issueUrl(11)] }]],
    ["an issue in each", [{ n: 1, title: "a", issues: [issueUrl(11)] }, { n: 2, title: "b", issues: [issueUrl(12)] }]],
    ["one through a teammate's issue", [{ n: 1, title: "a", issues: [issueUrl(11)] }, { n: 2, title: "b", issues: [issueUrl(12)] }], { issues: [closed(11), closed(12, { assignees: ["sam"] })] }],
  ]) { const w = await two(requests, o); assert.equal(w.N.writes().length, 0, name); assert.equal(w.P.view().plans.n, 0, name); assert.equal(w.P.view().unsure.n, 1, name); assert.match(listed(w), /more than one request names this PR or an issue it closes: REQ-1, REQ-2/, name); }
  const one = await two([{ n: 1, title: "a", issues: [issueUrl(11)] }]);
  assert.equal(one.page(1).issues.at(-1).text.content, "Shop #12", "its other issue joins the one request"); assert.equal(one.page(1).status, "In review");
  const byPr = await run(base({ requests: [{ n: 1, title: "a", prs: [prUrl(21)] }] }));
  assert.equal(byPr.page(1).issues[0].text.content, "Shop #11", "found by its PR, the issue is added"); assert.equal(byPr.page(1).status, "In review");
});

test("a link in any form is the same link: no second one is added", async () => {
  const text = (content, url) => ({ type: "text", text: { content, ...(url ? { link: { url } } : {}) }, plain_text: content, href: url ?? null });
  const forms = [text("x", prUrl(21) + "/"), text("x", prUrl(21) + "/files"), text("x", prUrl(21) + "#issuecomment-1"), text("x", "http://www.github.com/Octo-Org/Storefront/pull/21?x=1"), text("x", issueUrl(21)), text("Shop PR #21"), text(`${REPO}#21`), text(`see ${prUrl(21)}/files now`)];
  for (const f of forms) { const w = world(base()); w.page(1).prs = [f]; await w.P.refresh(); assert.equal(w.page(1).prs.length, 1, JSON.stringify(f.text)); assert.equal(w.page(1).status, "In review"); }
  const bare = world(base()); bare.page(1).prs = [text("PR #21")]; await bare.P.refresh();
  assert.equal(bare.page(1).prs.length, 1, "it does not say which repository"); assert.match(bare.P.view().diffs.list[0].items[0].why, /add it by hand/);
  const old = { title: "Old", merged: BEFORE }, other = world(base({ prs: [merged(21, 11), { n: 21, repo: DOCS, ...old }, { n: 211, ...old }] })); other.page(1).prs = [text("Docs PR #21, Shop PR #211")]; await other.P.refresh(); assert.equal(other.page(1).prs.at(-1).text.content, "Shop PR #21");
});

test("a merged PR that takes another back is listed, not judged by the live state of the first", async () => {
  for (const revert of [{ n: 22, title: 'Revert "Work (#11)"', body: `Reverts ${REPO}#21`, merged: AFTER }, { n: 22, title: "Back out", body: "This reverts #21.", merged: AFTER }, { n: 22, issue: 11, title: 'Revert "Work (#11)"', merged: AFTER, user: "sam" }]) {
    const w = await run(base({ live: [21, 22], prs: [merged(21, 11), revert] }));
    assert.equal(w.N.writes().length, 0, JSON.stringify(revert)); assert.match(listed(w), /PR 22 takes back work of/);
  }
  for (const taken of [false, true]) {
    const long = world(base()), inner = long.G.gh, x = { title: "Back out", body: "Reverts #21", html_url: prUrl(22), pull_request: { merged_at: AFTER } };
    long.G.gh = async (a) => { const p = a.at(-1), page = +new URLSearchParams(p.split("?")[1]).get("page"); return !p.includes("/issues/21/timeline") ? inner(a) : JSON.stringify(page <= 7 ? Array(100).fill({ event: "commented" }) : taken ? [{ event: "cross-referenced", source: { issue: x } }] : []); };
    await long.P.refresh(); assert.equal(long.P.view().error, null, "a PR with a long history can still be read"); assert.equal(long.page(1).status, taken ? "Planned" : "In review");
  }
  const later = world(base()); await later.P.refresh(); assert.equal(later.page(1).status, "In review");
  later.G.live.push(21); later.G.prs.push({ n: 22, title: "Back out", body: "Reverts #21", merged: AFTER, updated: new Date().toISOString() });
  await later.P.refresh(); assert.equal(later.page(1).status, "In review", "seen at the next pass, not a day later"); assert.match(listed(later), /takes back/);
  assert.equal((await run(base({ live: [21], prs: [merged(21, 11), { n: 22, title: "Back out", body: "Reverts #21" }] }))).page(1).status, "Done", "an open revert has not taken anything back");
});

test("only the owner's own issues and PRs, and no request that names somebody else", async () => {
  for (const o of [{ prs: [merged(21, 11, { user: "sam" })] }, { prs: [merged(21, 11, { assignees: ["sam"] })] }, { issues: [closed(11, { assignees: ["sam"] })] }, { requests: [{ n: 1, title: "x", assignees: [MATE], issues: [issueUrl(11)] }] }, { requests: [{ n: 1, title: "x", assignees: [ME, MATE], issues: [issueUrl(11)] }] }])
    assert.equal((await run(base(o))).N.writes().length, 0, JSON.stringify(o));
  assert.deepEqual(namedIssues({ repo: REPO, title: `Fix (#1), follow-up to #2`, body: `see #3, fixes ${DOCS}#4 and closes other/place#5` }, [REPO, DOCS]), [`${REPO}#1`, `${DOCS}#4`]);
});

test("a request edited between the plan and the write is not written", async () => {
  let w, armed = true;
  const during = (N) => async (url, o) => { if (armed && o.method === "GET" && url.includes("/pages/")) { armed = false; w.page(1).title = "Edited by hand"; } return N.fetch(url, o); };
  w = world(base({ fetch: during })); await w.P.refresh();
  assert.equal(w.N.writes().length, 0); assert.match(w.logs.join(), /changed in Notion while Pitwall was checking/);
});

test("a read back that differs stops the mode with one line, also after a restart, until Start again", async () => {
  const requests = [1, 2].map((n) => ({ n, title: `r${n}`, status: "Planned", issues: [issueUrl(10 + n)] })); let spoil = true;
  const w = world({ requests, issues: [closed(11), closed(12)], prs: [merged(21, 11), merged(22, 12)], fetch: (N) => async (url, o) => { const r = await N.fetch(url, o); if (o.method === "PATCH" && spoil) [...N.pages.values()].find((p) => p.status === "In review").status = "Planned"; return r; } });
  await w.P.refresh();
  assert.equal(w.N.writes().length, 1, "the second request is not tried");
  const P = w.again(); await P.refresh();
  for (const x of [w.P, P]) { const n = x.needs(); assert.equal(n.length, 1); assert.match(n[0].text, /does not show what Pitwall wrote/); assert.equal(n[0].actions[0].verb, "notion-sync-start"); }
  assert.equal(w.N.writes().length, 1); assert.equal(P.view().log[0].state, "unsure");
  const [id, c] = Object.entries(P.store().cards).find(([k]) => k === pid(2)); assert.equal((await P.act("notion-sync-confirm", [id, c.hash])).body.ok, false, "a yes does not pass the stop");
  spoil = false; await P.act("notion-sync-start", []); await P.refresh();
  assert.deepEqual([1, 2].map((n) => w.page(n).status), ["In review", "In review"]); assert.deepEqual(P.needs(), []);
});

test("a lost answer is settled by reading the request, not by writing twice", async () => {
  const w = await run(base({ fetch: (N) => async (url, o) => { const r = await N.fetch(url, o); if (o.method === "PATCH") throw new Error("cut"); return r; } }));
  assert.equal(w.N.writes().length, 1); assert.equal(w.P.view().log[0].state, "written"); assert.deepEqual(w.P.needs(), []);
});

test("without unattended each update is a card; without write nothing is offered", async () => {
  const w = await run(base({ sync: mode({ unattended: false }, { ask: false }) }));
  assert.equal(w.N.writes().length, 0, "ask off does not open this mode"); assert.equal(w.P.view().ask, true);
  assert.ok((await w.P.act("notion-sync-confirm", w.P.needs()[0].actions[0].args)).body.ok); assert.equal(w.page(1).status, "In review");
  const dry = await run(base({ sync: mode({}, { write: false }) }));
  assert.equal(dry.P.view().plans.n, 1); assert.deepEqual(dry.P.needs(), []); assert.equal(dry.N.writes().length, 0);
});

test("unattended does not reach any other kind of write", async () => {
  const S = settings(syncConfig(mode())), was = { status: "Planned" };
  for (const field of ["create", "assignee", "topic"]) assert.equal(mayAuto({ changes: [{ field: "status" }, { field }] }, was, S), false, field);
  const full = settings(syncConfig({ write: true, mergeUpdates: { on: false, unattended: true, since: SINCE } }));
  assert.equal(full.unattended, false); assert.equal(mayAuto({ changes: [{ field: "status" }] }, was, full), false, "with the mode off, everything asks as before");
  const N = fakeNotion([{ n: 1, title: "a" }]), api = notionApi(S, { token: "made-up", fetch: N.fetch }), r = (await api.rows())[0];
  await assert.rejects(api.create({ topic: "x" }), /never create/); await assert.rejects(api.setProps(r, { assignees: [ME.replace(/-/g, "")] }), /never set a name/); await assert.rejects(api.setProps({ ...r, table: pid(9) }, { status: "Done" }), /not a row/);
  assert.equal(N.writes().length, 0);
  const w = await run(base({ sync: { on: true, write: true, mergeUpdates: { on: false, unattended: true, since: SINCE } }, issues: [closed(11), { n: 14, title: "A new thing to build" }] }));
  assert.equal(w.N.writes().length, 0); const card = w.P.needs().find((c) => c.text.includes("new request")); assert.ok(card);
  w.cfg.notion.sync.mergeUpdates.on = true; w.P.reload();
  assert.equal((await w.P.act("notion-sync-confirm", card.actions[0].args)).body.ok, false, "an old card of the full comparison is not written in this mode"); assert.equal(w.N.writes().length, 0);
});

test("a GitHub read that fails plans nothing for that request", async () => {
  const w = world(base()), inner = w.G.gh; w.G.gh = async (a) => (String(a.at(-1)).includes("/issues/11/timeline") ? null : inner(a));
  await w.P.refresh(); assert.equal(w.N.writes().length, 0); assert.match(w.P.view().error, /could not be read/);
  w.G.gh = inner; await w.P.refresh(); assert.equal(w.page(1).status, "In review");
});

test("no token, or a file that cannot be read: a plain reason and no request leaves", async () => {
  const N = fakeNotion([]), G = fakeGitHub({}), P = makeNotionSync({ cfg: syncConfig(mode({}, { tokenFile: join(tmpdir(), "not-there", "t.txt") })), dataDir: mkdtempSync(join(tmpdir(), "pw-merge-")), gh: G.gh, fetch: N.fetch, env: {} });
  await P.refresh(); assert.equal(N.calls.length + G.calls.length, 0); assert.match(P.view().error, /needs a token/);
});

test("a mention or an equation in the property does not look like a wrong write", async () => {
  const shown = (N) => async (url, o) => { const r = await N.fetch(url, o); for (const p of N.pages.values()) for (const k of ["issues", "prs"]) p[k] = p[k].map((x) => (x.type === "mention" ? { ...x, plain_text: "Spec", href: "https://www.notion.so/x" } : x.type === "equation" ? { ...x, plain_text: x.equation.expression, href: null } : x)); return r; };
  for (const x of [{ type: "mention", mention: { type: "page", page: { id: pid(7) } }, plain_text: "Spec", href: "https://www.notion.so/x" }, { type: "mention", mention: { type: "user", user: { id: MATE, name: "Sam", object: "user" } }, plain_text: "@Sam", href: null }, { type: "equation", equation: { expression: "x" }, plain_text: "x", href: null }]) {
    const w = world(base({ fetch: shown })); w.page(1).prs = [x]; await w.P.refresh();
    assert.equal(w.P.view().merge.halted, null, x.type); assert.equal(w.P.view().log[0].state, "written"); assert.equal(w.page(1).prs.length, 3);
  }
});

const refuse = (status, only) => (N) => async (url, o) => (o.method === "PATCH" && (!only || url.includes(pid(only))) ? (N.calls.push({ method: "PATCH", path: url }), { ok: false, status, headers: { get: () => null }, json: async () => ({ code: "validation_error" }) }) : N.fetch(url, o));
const pair = (extra = {}) => ({ requests: [1, 2].map((n) => ({ n, title: `r${n}`, status: "Planned", issues: [issueUrl(10 + n)] })), issues: [closed(11), closed(12)], prs: [merged(21, 11), merged(22, 12)], ...extra });
test("a failed write waits longer each time, says why, and never pushes out an undo record", async () => {
  for (const status of [400, 500]) {
    let at = Date.parse("2026-12-23T10:00:00Z"); const w = world({ ...pair({ fetch: refuse(status, 2) }), clock: () => at }), tries = () => w.N.calls.filter((c) => c.method === "PATCH" && c.path.includes(pid(2))).length;
    await w.P.refresh(); assert.equal(w.page(1).status, "In review", "the other request is not held back");
    for (let i = 0; i < 5; i++) await w.P.refresh();
    assert.equal(tries(), 1, "not on every pass"); assert.match(w.P.view().error, /could not be written: REQ-2/);
    const [card] = w.P.needs(); assert.match(card.text, /last write failed/); assert.match(card.status, new RegExp(`answered ${status}`));
    at += 31 * 60_000; await w.P.refresh(); assert.equal(tries(), 2); at += 31 * 60_000; await w.P.refresh(); assert.equal(tries(), 2, "the second wait is longer");
    for (let i = 0; i < 305; i++) { at += 25 * 3600_000 / 24; await w.P.refresh(); }
    const log = w.P.store().log; assert.equal(log.filter((e) => e.state === "failed").length, 1); assert.equal(log.find((e) => e.id === pid(1)).state, "written");
    assert.ok((await w.P.act("notion-sync-undo", [String(log.find((e) => e.id === pid(1)).n)])).body.ok);
  }
  const full = world(pair({ fetch: refuse(400, 2) })); full.P.store().log = Array.from({ length: 300 }, (_, i) => ({ n: i + 1, id: pid(900 + i), page: pid(900 + i), title: "old", at: AFTER, by: "you", ops: [], before: {}, state: "written" }));
  full.P.store().led.rows[pid(1)] = { ask: true }; await full.P.refresh();
  assert.equal(full.P.store().log.filter((e) => e.title === "old").length, 300, "a failure takes nobody's place"); assert.match(full.P.needs().map((c) => c.status).join(), /answered 400/);
});

test("a write that could not be read back is remembered, looked at again, and a person's change after it stays", async () => {
  for (const lost of [false, true]) for (const back of [false, true]) {
    let cut = false; const w = world(base({ fetch: (N) => async (url, o) => { const read = o.method === "GET" && url.includes("/pages/"); if (cut && read) throw new Error("cut"); const r = await N.fetch(url, o); if (o.method === "PATCH") { cut = true; if (lost) throw new Error("cut"); } return r; } }));
    await w.P.refresh(); assert.equal(w.N.writes().length, 1); assert.deepEqual(w.P.view().merge.halted, null); assert.equal(!!w.P.store().led.rows[pid(1)], !lost);
    cut = false; if (back) Object.assign(w.page(1), { status: "Planned", prs: [], edited: "2026-12-21T00:00:00.000Z", title: "Mine now" });
    await w.P.refresh(); await w.P.refresh();
    assert.equal(w.N.writes().length, 1, `lost ${lost}, put back ${back}`); assert.equal(w.page(1).status, back ? "Planned" : "In review"); assert.deepEqual(w.P.store().checks, {});
    if (!back) assert.equal(w.P.view().log[0].state, "written"); else assert.equal(w.P.view().diffs.list[0].items.length, 2);
  }
});

test("what this mode wrote is no yes for the full comparison", async () => {
  const w = await run(base({ sync: mode({ live: {} }, { on: true, ask: false }) })); assert.equal(w.page(1).status, "In review");
  w.cfg.notion.sync.mergeUpdates.on = false; w.P.reload(); await w.P.refresh();
  assert.equal(w.page(1).status, "In review"); assert.equal(w.N.writes().length, 1);
  const card = w.P.needs().find((c) => c.will.some((l) => /Done/.test(l))); assert.ok((await w.P.act("notion-sync-confirm", card.actions[0].args)).body.ok);
  assert.equal(mayAuto({ changes: [{ field: "prs" }] }, w.P.store().led.rows[pid(1)], w.P.settings), true, "after a yes there, it goes on as before");
});

test("a stop of this mode does not hold back the full comparison", async () => {
  let k = 0; const w = world(base({ sync: mode({}, { on: true }), fetch: (N) => async (url, o) => { const r = await N.fetch(url, o); if (o.method === "PATCH" && !k++) w.page(1).status = "Planned"; return r; } }));
  await w.P.refresh(); assert.ok(w.P.view().merge.halted);
  w.cfg.notion.sync.mergeUpdates.on = false; w.P.reload(); await w.P.refresh();
  assert.equal(w.P.view().error, null); const [card] = w.P.needs(); assert.equal(card.actions[0].verb, "notion-sync-confirm"); assert.ok((await w.P.act("notion-sync-confirm", card.actions[0].args)).body.ok);
  w.cfg.notion.sync.mergeUpdates.on = true; w.P.reload(); assert.equal(w.P.needs()[0].key, "notion-sync-halted", "it still waits for Start again here");
});

test("a live check that fails is not a yes, and says which request", async () => {
  const w = world(base({ live: [21] })), inner = w.G.gh; w.G.gh = async (a) => (a.at(-1).includes("/compare/") ? null : inner(a));
  await w.P.refresh(); assert.equal(w.N.writes().length, 0); assert.match(w.P.view().error, /REQ-1: GitHub could not be read/);
});

test("a status Pitwall does not know is left alone; other spellings of a known one are the same", async () => {
  for (const status of ["Released", "Cancelled"]) { const w = await run(base({ requests: [{ n: 1, title: "x", status, issues: [issueUrl(11)] }], live: [21] })); assert.equal(w.page(1).status, status); assert.equal(w.P.view().diffs.list[0].items[0].has, status); }
  for (const status of ["DONE", " done", "in review"]) assert.equal((await run(base({ requests: [{ n: 1, title: "x", status, issues: [issueUrl(11)] }] }))).page(1).status, status);
});

test("the undo record is saved before the write, or there is no write", async () => {
  const w = world(base({ fetch: (N) => async (url, o) => { if (o.method === "POST") rmSync(w.dir, { recursive: true, force: true }); return N.fetch(url, o); } }));
  await w.P.refresh(); assert.equal(w.N.writes().length, 0); assert.match(w.logs.join(), /undo log could not be saved/);
  let saved; const ok = world(base({ fetch: (N) => async (url, o) => { if (o.method === "PATCH") saved = JSON.parse(readFileSync(join(ok.dir, "notion-sync.json"), "utf8")).log.at(-1); return N.fetch(url, o); } }));
  await ok.P.refresh(); assert.equal(saved.state, "writing"); assert.equal(saved.ops.find((o) => o.field === "status").from, "Planned");
});

test("a request in leaveAlone is never written, and one whose write was undone asks from then on", async () => {
  assert.equal((await run(base({ sync: mode({}, { leaveAlone: [pid(1)] }) }))).N.writes().length, 0);
  const w = await run(base()); await w.P.act("notion-sync-undo", ["1"]); const n = w.N.writes().length;
  w.G.live.push(21); await w.P.refresh();
  assert.equal(w.N.writes().length, n); assert.match(w.P.needs()[0].will.join(), /Done/); assert.ok((await w.P.act("notion-sync-confirm", w.P.needs()[0].actions[0].args)).body.ok); assert.equal(w.page(1).status, "Done");
});

test("the interval shows under whichever switch is on, and a change of kind is read at once", async () => {
  const shows = (sync) => { const cfg = { notion: { sync } }; return makePanelSettings({ cfg }).rules({}).catalog.find((r) => r.key === "panel.notion.sync.everyMin").showWhen; };
  assert.deepEqual(shows({ on: true }), { key: "panel.notion.sync.on", is: ["true"] });
  for (const s of [{}, { mergeUpdates: { on: true } }]) assert.deepEqual(shows(s), { key: "panel.notion.sync.mergeUpdates.on", is: ["true"] });
  const tokenFile = join(mkdtempSync(join(tmpdir(), "pw-merge-sw-")), "t.txt"); writeFileSync(tokenFile, "x"); let reads = 0;
  const cfg = syncConfig({ tokenFile, mergeUpdates: { since: SINCE } }), quiet = { settings: { on: false, everyMin: 5 } };
  const sw = makeSwitches({ cfg, demo: true, notion: quiet, notionSync: { settings: { on: true, everyMin: 5 } }, readNotion() {}, readSync() { reads++; } }); sw.start();
  const until = async (n) => { for (let i = 0; i < 100 && reads < n; i++) await new Promise((r) => setTimeout(r, 20)); return reads; };
  assert.equal(await until(1), 1); assert.ok(sw.set(["rule.panel.notion.sync.mergeUpdates.on", "true", "confirmed"]).ok); assert.equal(await until(2), 2);
  assert.ok(sw.set(["rule.panel.notion.sync.mergeUpdates.on", "false"]).ok); assert.equal(await until(3), 3);
});

test("the demo's switch shows the mode's own list", async () => {
  const c = demoPanel(), P = makeNotionSync({ cfg: syncConfig({ ...c.notion.sync, tokenEnv: undefined, mergeUpdates: { ...c.notion.sync.mergeUpdates, on: true } }), dataDir: tmpdir(), demo: demoSync() });
  await P.refresh(); const v = P.view(); assert.equal(v.error, null); assert.equal(v.write, false); assert.deepEqual(v.plans.list[0].lines, ["PRs: add Shop PR #23", "Status: In progress → In review"]); assert.equal(v.unsure.n, 1);
  assert.equal(makePanelSettings({ cfg: c }).rules({}).catalog.find((r) => r.key === "panel.notion.sync.mergeUpdates.on").needs, undefined);
});

test("the page can switch the mode, and only once the file has what it needs; it can set nothing else of it", () => {
  const dir = mkdtempSync(join(tmpdir(), "pw-merge-set-")), file = join(dir, "config.json"), tokenFile = join(dir, "t.txt"); writeFileSync(tokenFile, "made-up-secret\n");
  const read = () => JSON.parse(readFileSync(file, "utf8")), KEY = "rule.panel.notion.sync.mergeUpdates.on";
  const panel = (sync) => { const c = syncConfig({ on: false, tokenFile, ...sync }); writeFileSync(file, JSON.stringify(c)); return makePanelSettings({ cfg: structuredClone(c), file }); };
  const row = (p) => p.rules({}).catalog.find((r) => `rule.${r.key}` === KEY);
  for (const [sync, words] of [[{ tokenFile: join(dir, "none") }, /token.*notion\.sync\.tokenFile.* in config\.json first/], [{ dataSource: "" }, /notion\.sync\.dataSource/], [{}, /notion\.sync\.mergeUpdates\.since/]]) {
    const p = panel(sync); assert.match(row(p).needs, words); assert.equal(p.set([KEY, "true", "confirmed"]).ok, false);
  }
  const p = panel({ write: true, mergeUpdates: { since: SINCE, unattended: true, live: {} } });
  assert.equal(row(p).needs, undefined); assert.equal(p.set([KEY, "true"]).ok, false, "asks first"); assert.equal(p.set([KEY, "true", "confirmed"]).ok, true); assert.equal(read().notion.sync.mergeUpdates.on, true);
  const before = read();
  for (const k of ["since", "unattended", "live", `live.${REPO}`, `live.${REPO}.branch`]) for (const v of ["true", "2020-01-01T00:00:00Z", "production"]) assert.equal(p.set([`rule.panel.notion.sync.mergeUpdates.${k}`, v, "confirmed"]).ok, false, k);
  for (const k of ["tokenFile", "dataSource", "write", "ask"]) assert.equal(p.set([`rule.panel.notion.sync.${k}`, "true", "confirmed"]).ok, false, k);
  assert.deepEqual(read(), before); assert.ok(!JSON.stringify(p.rules({})).includes("made-up-secret"));
  writeFileSync(tokenFile, ""); assert.equal(p.set([KEY, "false"]).ok, true, "off always works"); assert.equal(read().notion.sync.mergeUpdates.on, false);
  assert.deepEqual(ROWS.filter((r) => r.key.includes("mergeUpdates")).map((r) => r.key.split(".").pop()), ["on", "starts"]);
  const S = "rule.panel.notion.sync.mergeUpdates.starts"; assert.equal(p.set([S, "true"]).ok, false, "asks first"); assert.ok(p.set([S, "true", "confirmed"]).ok); assert.equal(read().notion.sync.mergeUpdates.starts, true); assert.equal(settings(read()).starts, false, "nothing without the mode itself"); assert.equal(TABLE.length, 32);
});

// ---- while the work goes on (mergeUpdates.starts), and whose request it is (fields.owner)
const starts = (extra = {}, sync = {}) => mode({ starts: true, unattended: false, ...extra }, sync);
const open = (n, extra = {}) => ({ n, title: `Thing ${n}`, ...extra });
const going = (extra = {}) => ({ requests: [{ n: 1, title: "Save a search", status: "Planned", issues: [issueUrl(11)] }], issues: [open(11)], prs: [{ n: 21, issue: 11 }], sync: starts(), ...extra });
const cards = (w) => w.P.needs().map((c) => c.will);
const build = (w, target, kind = "build") => makeNotionSync({ cfg: w.cfg, dataDir: w.dir, gh: w.G.gh, fetch: w.N.fetch, sleep: async () => {}, env: { PITWALL_NOTION_TOKEN: "made-up-token" }, getState: () => ({ builderDetail: { jobs: [{ kind, target: String(target) }] } }) });

test("starts: off by default, and off means an open PR or a build plans nothing", async () => {
  assert.equal(settings(syncConfig(mode())).starts, false); assert.equal(settings({}).starts, false);
  const w = await run(going({ sync: mode() })); assert.deepEqual(cards(w), []); assert.equal(w.N.writes().length, 0); assert.ok(!w.G.calls.some((c) => c.includes("state=open")));
});

test("starts: an open PR gives its link and In progress as one card, and only a yes writes it; the merge goes on from there", async () => {
  const w = await run(going()); assert.deepEqual(cards(w), [["PRs: add Shop PR #21", "Status: Planned → In progress"]]); assert.equal(w.N.writes().length, 0);
  assert.ok((await w.P.act("notion-sync-confirm", w.P.needs()[0].actions[0].args)).body.ok);
  assert.equal(w.page(1).status, "In progress"); assert.equal(w.page(1).title, "Save a search"); assert.deepEqual(w.page(1).assignees, []);
  assert.deepEqual(w.N.writes().map((c) => Object.keys(c.body.properties)), [["Status", "PRs"]]); assert.ok(!w.N.calls.some((c) => c.path.startsWith("blocks/")));
  await w.P.refresh(); assert.deepEqual(cards(w), []);
  Object.assign(w.G.prs[0], { merged: AFTER, updated: new Date().toISOString() }); Object.assign(w.G.issues[0], { state: "closed", reason: "completed" });
  await w.P.refresh(); assert.deepEqual(cards(w), [["Status: In progress → In review"]]);
});

test("starts: a running build is In progress before there is a PR; an open issue alone is not", async () => {
  const w = world(going({ prs: [] })); await w.P.refresh(); assert.deepEqual(cards(w), [], "nobody works on it yet");
  const P = build(w, 11); await P.refresh(); assert.deepEqual(P.needs().map((c) => c.will), [["Status: Planned → In progress"]]); assert.match(P.needs()[0].status, /the builder is working on issue 11/);
  assert.ok((await P.act("notion-sync-confirm", P.needs()[0].actions[0].args)).body.ok); assert.equal(w.page(1).status, "In progress");
  const other = world(going({ prs: [] })), Q = build(other, 12); await Q.refresh(); assert.deepEqual(Q.needs(), []);
});

test("starts: a new issue is tied by its own request line, never by a mention", async () => {
  const none = { requests: [{ n: 1, title: "Save a search", status: "Planned" }], prs: [] }, plan = async (body, extra = {}) => cards(await run(going({ ...none, issues: [open(11, { body })], ...extra })));
  for (const body of ["Text\n\nNotion request: [REQ-1](https://app.notion.com/p/x)", `**Notion request:** https://www.notion.so/Save-${pid(1)}?v=${pid(9)}`, "- notion request: REQ-1", "## Notion request: req-1", "- [ ] Notion request: <https://www.notion.so/x?p=" + pid(1) + "&v=" + pid(9) + ">"]) assert.deepEqual(await plan(body), [["GitHub issues: add Shop #11"]], body);
  for (const body of ["This also helps REQ-1.", "See REQ-1 for the words", "Notion request: REQ-10", "Notion request: none", "The Notion request REQ-1 asks for it", "Notion request: not REQ-1", "> Notion request: REQ-1", "<!--\nNotion request: REQ-1\n-->", "```md\nNotion request: REQ-1\n```", `Notion request: https://www.notion.so/x?v=${pid(1)}`]) assert.deepEqual(await plan(body), [], body);
  assert.deepEqual(await plan("Notion request: REQ-1", { prs: [{ n: 21, issue: 11 }] }), [["GitHub issues: add Shop #11", "PRs: add Shop PR #21", "Status: Planned → In progress"]]);
  assert.deepEqual(await plan("Notion request: REQ-1", { issues: [open(11, { body: "Notion request: REQ-1", assignees: ["sam"] })] }), [], "somebody else's issue");
  assert.deepEqual(requestLine("Notion request: REQ-1, REQ-2").refs, ["req-1", "req-2"]); assert.equal(requestLine("Ask: REQ-1"), null); assert.deepEqual(requestLine("Ask: REQ-1", "Ask").refs, ["req-1"]);
});

test("one PR for several requests: each gets it when all name it the same way, none when they disagree", async () => {
  const both = await run(base({ requests: [1, 2].map((n) => ({ n, title: `r${n}`, prs: [prUrl(21)] })), sync: mode({ unattended: false }) }));
  assert.equal(cards(both).length, 2, "each request links the PR"); assert.equal(both.P.view().unsure.n, 0);
  const line = await run(going({ requests: [{ n: 1, title: "a" }, { n: 2, title: "b" }, { n: 3, title: "c" }], issues: [open(11, { body: "Notion request: REQ-1, REQ-2" })] }));
  assert.equal(cards(line).length, 2, "the issue's line names two; the third is left alone");
  const odd = await run(base({ requests: [{ n: 1, title: "a", prs: [prUrl(21)] }, { n: 2, title: "b", issues: [issueUrl(11)] }], sync: mode({ unattended: false }) }));
  assert.deepEqual(cards(odd), []); assert.match(listed(odd), /more than one request/);
  const loose = await run(base({ requests: [1, 2].map((n) => ({ n, title: `r${n}`, prs: [prUrl(21)] })), issues: [open(11)], sync: mode({ unattended: false }) }));
  assert.deepEqual(cards(loose), [["Status: Untriaged → In progress"], ["Status: Untriaged → In progress"]], "an open issue none of them names: its state still counts, so not In review");
  const apart = await run(base({ requests: [{ n: 1, title: "a" }, { n: 2, title: "b" }], issues: [closed(11, { body: "Notion request: REQ-1" }), closed(12, { body: "Notion request: REQ-2" })], prs: [merged(21, 11, { body: "Closes #12" })], sync: starts() }));
  assert.deepEqual(cards(apart), [], "two issues that each name another request"); assert.match(listed(apart), /more than one request/);
  const second = await run(going({ requests: [{ n: 1, title: "a", issues: [issueUrl(11)] }, { n: 2, title: "b" }], issues: [open(11, { body: "Notion request: REQ-1, REQ-2" })], prs: [] }));
  assert.deepEqual(cards(second), [["GitHub issues: add Shop #11"]], "the first is linked already: the second still gets its card");
});

test("starts: two requests, a status further on or unknown, a teammate's PR: no status and no guess", async () => {
  const two = await run(going({ requests: [1, 2].map((n) => ({ n, title: `r${n}`, issues: [issueUrl(11)] })) })); assert.deepEqual(cards(two), []); assert.match(listed(two), /more than one request names this PR/);
  const split = await run(going({ requests: [{ n: 1, title: "a", issues: [issueUrl(11)] }, { n: 2, title: "b" }], issues: [open(11, { body: "Notion request: REQ-2" })] })); assert.deepEqual(cards(split), [], "its line and the link disagree"); assert.match(listed(split), /REQ-1, REQ-2/);
  for (const status of ["In progress", "In review", "Done", "Cancelled"]) { const w = await run(going({ requests: [{ n: 1, title: "x", status, issues: [issueUrl(11)] }] })); assert.deepEqual(cards(w), [["PRs: add Shop PR #21"]], status); }
  assert.deepEqual(cards(await run(going({ prs: [{ n: 21, issue: 11, user: "sam" }] }))), []); assert.deepEqual(cards(await run(going({ prs: [{ n: 21, issue: 11, state: "closed" }] }))), []);
  assert.equal((await run(going({ prs: [{ n: 21, title: "No issue named" }] }))).P.view().unsure.n, 0, "an open PR without a request is not a question");
});

test("the owner is read from the named property alone: only the owner's requests are written, and nothing when it cannot be read", async () => {
  const sync = starts({}, { fields: { owner: "Owner" } }), row = (extra) => [{ n: 1, title: "x", status: "Planned", issues: [issueUrl(11)], ...extra }];
  for (const extra of [{ owners: [[ME]] }, { owners: [[ME], [ME]] }, { owners: [[ME]], assignees: [MATE] }]) assert.equal(cards(await run(going({ sync, requests: row(extra) }))).length, 1, JSON.stringify(extra));
  for (const [extra, why] of [[{}, "unsure"], [{ assignees: [ME] }, "unsure"], [{ owners: [] }, "unsure"], [{ owners: [[]] }, "unsure"], [{ owners: [[ME], []] }, "unsure"], [{ owners: Array(25).fill([ME]) }, "unsure"], [{ owners: [[ME, MATE]] }, "unsure"], [{ owners: [[ME], [MATE]] }, "unsure"], [{ owners: [[MATE]], assignees: [ME] }, "conflicts"]])
    for (const o of [going({ sync, requests: row(extra) }), base({ sync: mode({}, { fields: { owner: "Owner" } }), requests: row(extra) })]) { const w = await run(o); assert.equal(w.N.writes().length, 0, JSON.stringify(extra)); assert.deepEqual(cards(w), []); assert.equal(w.P.view()[why].n, 1, JSON.stringify(extra)); }
  const full = await run(base({ sync: { on: true, write: true, fields: { owner: "Owner" } }, requests: row({ owners: [[MATE]] }) })); assert.ok(!full.P.needs().some((c) => c.text.includes("update request")), "the full comparison keeps to it too");
});

test("an owner who changes before the yes, or right before the write, stops it", async () => {
  const sync = starts({}, { fields: { owner: "Owner" } }), requests = () => [{ n: 1, title: "x", status: "Planned", issues: [issueUrl(11)], owners: [[ME]] }];
  const w = await run(going({ sync, requests: requests() })), args = w.P.needs()[0].actions[0].args; w.page(1).owners = [[MATE]];
  assert.equal((await w.P.act("notion-sync-confirm", args)).body.ok, false); assert.equal(w.N.writes().length, 0);
  let v; v = world(going({ sync, requests: requests(), fetch: (N) => async (url, o) => { if (o.method === "GET" && url.includes("/pages/")) v.page(1).owners = [[MATE]]; return N.fetch(url, o); } }));
  await v.P.refresh(); const r = await v.P.act("notion-sync-confirm", v.P.needs()[0].actions[0].args); assert.equal(r.body.ok, false); assert.match(r.body.output, /changed in Notion/); assert.equal(v.N.writes().length, 0);
});

test("a number no issue of that repository has does not hold back the PR that names it", async () => {
  const gone = (w) => { const inner = w.G.gh; w.G.gh = async (a) => (a.at(-1).includes("/issues/3498") ? null : inner(a)); return w; };
  for (const [o, status] of [[base({ prs: [merged(21, 11, { title: "Work (#11, #3498)" })] }), "In review"], [going({ prs: [{ n: 21, title: "Work (#11, #3498)", issue: 11 }], sync: starts({ unattended: true }) }), "In progress"]]) {
    const w = gone(world(o)); await w.P.refresh(); assert.equal(w.P.view().error, null); assert.equal(w.page(1).status, status); assert.equal(w.page(1).prs.length, 1);
  }
});

test("starts: an open PR with a line \"Part of #11\" belongs to that issue's request; the words inside a sentence do not count", async () => {
  const plan = async (body) => cards(await run(going({ prs: [{ n: 21, title: "First half", body }] })));
  for (const body of ["Part of #11", `Words\n- **Part of** ${REPO}#11: the table`, `Part of ${issueUrl(11)}`, `Part of [#11](${issueUrl(11)})`, "**Part of**: #11"]) assert.equal((await plan(body)).length, 1, body);
  for (const body of ["This was part of #11 once", "Part of #110", "Part of other/place#11", `Part of ${DOCS}#11`, "> Part of #11", "<!--\nPart of #11\n-->", "~~~\nPart of #11\n~~~"]) assert.deepEqual(await plan(body), [], body);
});

test("starts: a large issue named beside the real one is not linked and ties nothing", async () => {
  const requests = [1, 2].map((n) => ({ n, title: `r${n}`, status: "Planned" })), issues = [open(50), open(51, { body: "Notion request: REQ-1" }), open(52, { body: "Notion request: REQ-2" })];
  const w = await run(going({ requests, issues, prs: [{ n: 61, title: "One", body: "Closes #51\nPart of #50" }, { n: 62, title: "Two", body: "Closes #52\nPart of #50" }, { n: 63, title: "Three", body: "Part of #50" }] }));
  assert.deepEqual(cards(w).map((c) => c.join("; ")).sort(), ["GitHub issues: add Shop #51; PRs: add Shop PR #61; Status: Planned → In progress", "GitHub issues: add Shop #52; PRs: add Shop PR #62; Status: Planned → In progress"]); assert.equal(w.P.view().unsure.n, 0);
  const both = await run(going({ requests, issues, prs: [{ n: 64, title: "Four", body: "Part of #50\nPart of #51" }] })); assert.match(cards(both).flat().join("; "), /add Shop #51; PRs: add Shop PR #64/); assert.doesNotMatch(cards(both).flat().join(), /#50/);
});

test("starts: a skipped card stays skipped when the build stops and starts again", async () => {
  const w = world(going({ prs: [] })); let target = "11";
  const P = makeNotionSync({ cfg: w.cfg, dataDir: w.dir, gh: w.G.gh, fetch: w.N.fetch, sleep: async () => {}, env: { PITWALL_NOTION_TOKEN: "made-up-token" }, getState: () => ({ builderDetail: { jobs: target ? [{ kind: "build", repo: REPO, target }] : [] } }) });
  await P.refresh(); assert.ok((await P.act("notion-sync-skip", P.needs()[0].actions[1].args)).body.ok);
  for (const t of ["", "11", "", "11"]) { target = t; await P.refresh(); assert.deepEqual(P.needs(), []); }
  w.G.prs.push({ n: 21, issue: 11 }); await P.refresh(); assert.equal(P.needs().length, 1, "other words are a new question");
  assert.ok((await P.act("notion-sync-confirm", P.needs()[0].actions[0].args)).body.ok); assert.ok((await P.act("notion-sync-undo", ["1"])).body.ok); const pr = w.G.prs.pop();
  for (const back of [false, true, false, true]) { target = ""; w.G.prs.length = 0; if (back) w.G.prs.push(pr); await P.refresh(); assert.deepEqual(P.needs(), [], "what was undone does not come back either"); }
});

test("a merged PR whose issue names another request than the one that links the PR is listed", async () => {
  const o = { requests: [{ n: 1, title: "a" }, { n: 2, title: "b", prs: [prUrl(21)] }], issues: [closed(11, { body: "Notion request: REQ-1" })] };
  const w = await run(base({ ...o, sync: starts() })); assert.deepEqual(cards(w), []); assert.match(listed(w), /REQ-2, REQ-1/);
  assert.equal(cards(await run(base({ ...o, sync: mode({ unattended: false }) }))).length, 1, "with starts off, as before");
});

test("Undo leaves a request that is somebody else's by now", async () => {
  const w = await run(going({ sync: starts({}, { fields: { owner: "Owner" } }), requests: [{ n: 1, title: "x", status: "Planned", issues: [issueUrl(11)], owners: [[ME]] }] }));
  await w.P.act("notion-sync-confirm", w.P.needs()[0].actions[0].args); assert.equal(w.N.writes().length, 1); w.page(1).owners = [[MATE]];
  assert.equal((await w.P.act("notion-sync-undo", ["1"])).body.ok, false); assert.equal(w.N.writes().length, 1);
  w.page(1).owners = [[ME]]; assert.ok((await w.P.act("notion-sync-undo", ["1"])).body.ok); assert.equal(w.page(1).status, "Planned");
});

// ---- a merge writes alone, merged is Done, and a request that is not in the owner's table yet
test("unattended \"merges\": a merge is written without a card, work that only started still asks, and Undo makes it ask", async () => {
  const sync = starts({ unattended: "merges" });
  const w = await run(going({ sync })); assert.equal(w.N.writes().length, 0); assert.equal(cards(w).length, 1); assert.equal(w.P.view().ask, true); assert.equal(w.P.view().merge.alone, true);
  Object.assign(w.G.prs[0], { merged: AFTER, updated: new Date().toISOString() }); Object.assign(w.G.issues[0], { state: "closed", reason: "completed" });
  await w.P.refresh(); assert.equal(w.N.writes().length, 1); assert.deepEqual(cards(w), []); assert.equal(w.page(1).status, "In review"); assert.equal(w.page(1).prs.length, 1); assert.equal(w.P.view().log[0].by, "auto");
  assert.ok((await w.P.act("notion-sync-undo", ["1"])).body.ok); const n = w.N.writes().length; await w.P.refresh(); assert.equal(w.N.writes().length, n);
  for (const unattended of ["merge", "yes", 1]) assert.equal((await run(base({ sync: mode({ unattended }) }))).N.writes().length, 0, String(unattended));
  assert.equal((await run(base({ sync: mode({ unattended: "merges" }, { write: false }) }))).N.writes().length, 0);
});

test("done \"merged\": Done when all is merged and closed, with no live rule; anything open keeps it from Done", async () => {
  const sync = () => mode({ done: "merged", live: {} }), status = async (o) => (await run(base({ sync: sync(), ...o }))).page(1).status;
  assert.equal(await status({}), "Done");
  assert.equal(await status({ issues: [closed(11, { state: "open", reason: null })] }), "In progress");
  assert.equal(await status({ prs: [merged(21, 11), { n: 22, issue: 11 }] }), "In progress", "another PR of it is open");
  assert.equal(await status({ prs: [merged(21, 11, { base: "b30" }), { n: 30, issue: 99 }] }), "In progress", "only in another PR's branch");
  assert.equal(await status({ requests: [{ n: 1, title: "x", status: "Planned", issues: [issueUrl(11), issueUrl(12)] }], issues: [closed(11), { n: 12, title: "Theirs", assignees: ["sam"] }] }), "In progress", "a teammate's part is open");
  assert.equal(await status({ requests: [{ n: 1, title: "x", status: "Planned", prs: [prUrl(21)] }], issues: [], prs: [{ n: 21, title: "Work", merged: AFTER }] }), "In review", "no issue says it was all of it");
  assert.equal(await status({ requests: [{ n: 1, title: "x", status: "Planned", issues: [issueUrl(11)], prs: [prUrl(7, DOCS)] }], prs: [merged(21, 11), { n: 7, repo: DOCS, title: "Words", merged: AFTER }] }), "Done", "a documents PR needs no live rule");
  for (const done of ["Merged", "yes", true, undefined]) assert.equal((await run(base({ sync: mode({ done }) }))).page(1).status, "In review", String(done));
});

test("ownerEmpty \"assignee\": only a request with no row in the other table is judged by its assignee", async () => {
  const sync = () => mode({}, { fields: { owner: "Owner" }, ownerEmpty: "assignee" }), row = (x) => [{ n: 1, title: "x", status: "Planned", issues: [issueUrl(11)], ...x }];
  const wrote = async (x, o = {}) => (await run(base({ sync: sync(), requests: row(x), ...o }))).N.writes().length;
  assert.equal(await wrote({ owners: [], assignees: [ME] }), 1); assert.equal(await wrote({ owners: [[ME]] }), 1);
  for (const x of [{ owners: [] }, { owners: [], assignees: [MATE] }, { owners: [], assignees: [ME, MATE] }, { owners: [[]], assignees: [ME] }, { owners: [[ME], []], assignees: [ME] }, { owners: [[MATE]], assignees: [ME] }, { assignees: [ME] }]) assert.equal(await wrote(x), 0, JSON.stringify(x));
  assert.equal(await wrote({ owners: [], assignees: [ME] }, { sync: mode({}, { fields: { owner: "Owner" } }) }), 0, "off unless the file says so");
  let v; v = world(base({ sync: sync(), requests: row({ owners: [], assignees: [ME] }), fetch: (N) => async (url, o) => { if (o.method === "GET" && url.includes("/pages/")) v.page(1).owners = [[]]; return N.fetch(url, o); } }));
  await v.P.refresh(); assert.equal(v.N.writes().length, 0, "it entered the other table right before the write");
});

test("done \"merged\": a number without its repository keeps a request from Done, and it is listed", async () => {
  const w = world(base({ sync: mode({ done: "merged" }) })); w.page(1).issues.push({ type: "text", text: { content: ", #11, #12", link: null }, plain_text: ", #11, #12", href: null });
  await w.P.refresh(); assert.equal(w.N.writes().length, 0); assert.match(listed(w), /#11, #12 without a repository/);
});

test("Undo makes a request ask, also when a person changed everything and nothing is put back", async () => {
  const w = await run(base()); assert.equal(w.N.writes().length, 1); w.page(1).status = "In progress"; w.page(1).prs = [];
  assert.match((await w.P.act("notion-sync-undo", ["1"])).body.output, /Nothing was put back/); assert.equal(w.P.store().led.rows[pid(1)].ask, true);
  const n = w.N.writes().length; await w.P.refresh(); assert.equal(w.N.writes().length, n, "nothing alone after an Undo");
});

test("Undo that Notion refuses still makes the request ask", async () => {
  let down = false; const w = world(base({ fetch: (N) => async (url, o) => (down && o.method === "PATCH" ? { ok: false, status: 400, headers: new Headers(), json: async () => ({ code: "validation_error" }) } : N.fetch(url, o)) }));
  await w.P.refresh(); assert.equal(w.N.writes().length, 1); down = true;
  assert.equal((await w.P.act("notion-sync-undo", ["1"])).body.ok, false); assert.equal(w.P.store().led.rows[pid(1)].ask, true);
});

test("scoped Jan1 sync requires sole current rollup owner and never previous assignee fallback",async()=>{
 const {withinWriteScope}=await import("./notion-sync.mjs");
 const s=settings(syncConfig(mode({writeReleaseDate:"2027-01-01"},{fields:{owner:"Assignee",release:"Release date"},ownerEmpty:"assignee"})));
 const row={release:"2027-01-01",owners:[s.me.notion],assignees:[s.me.notion]};
 assert.equal(withinWriteScope(row,s),true);
 assert.equal(withinWriteScope({...row,release:"2027-01-15"},s),false);
 assert.equal(withinWriteScope({...row,owners:[s.me.notion,"someone-else"]},s),false);
 assert.equal(withinWriteScope({...row,owners:null,ownerless:true},s),false);
 assert.equal(withinWriteScope({...row,owners:[]},s),false);
});
test("merged mode cannot mark a request Done with a closed issue lacking its own landed proof",()=>{
 const s=settings(syncConfig(mode({done:"merged"}))), p={key:REPO+"#21",state:"merged",parked:false};
 const i={key:REPO+"#11",state:"closed",reason:"completed",prs:[p]};
 assert.equal(mergeStage({issues:[i],prs:[p]},s).want,"Done");
 assert.equal(mergeStage({issues:[i,{...i,key:REPO+"#12",prs:[]}],prs:[p]},s).want,"In review");
 assert.equal(mergeStage({issues:[{...i,prs:[{...p,side:true}]}],prs:[p]},s).want,"In review");
 assert.equal(mergeStage({issues:[{...i,reason:null}],prs:[p]},s).want,"In review");
});
test("owned direct PR request reference adds links without inventing status or assignment",async()=>{
 const {matchMerges,planMerges,prRequestBinding}=await import("./notion-sync.mjs");
 const s=settings(syncConfig(mode({starts:true,writeReleaseDate:"2027-01-01"},{fields:{owner:"Assignee",release:"Release date"}})));
 const row={id:pid(1),ref:"AC-REQ-278",title:"Dealer level",status:"Planned",release:"2027-01-01",owners:[s.me.notion],assignees:[],issueKeys:[],prKeys:[],bare:[]};
 const p={key:REPO+"#21",title:"Dealer level (AC-REQ-278)",url:prUrl(21),mine:true,open:true,issues:[]};
 p.asks=prRequestBinding(p,s);
 const match=matchMerges([p],[row],s);
 const plan=planMerges({match,rows:[row],work:new Map()},s);
 assert.equal(plan[0].changes.some(c=>c.field==="prs"),true);
 assert.equal(plan[0].changes.some(c=>c.field==="assignee"),false);
 assert.equal(plan[0].changes.find(c=>c.field==="status").to,"In progress");
 assert.equal(prRequestBinding({title:"related to AC-REQ-278 but not this task"},s),null);
});

test("scoped unattended automation writes verified open links and progress, but never auto-confirms Done",()=>{
 const s=settings(syncConfig(mode({unattended:true,writeReleaseDate:"2027-01-01"},{fields:{owner:"Assignee",release:"Release date"}})));
 assert.equal(mayAuto({merged:false,changes:[{field:"prs",to:[]},{field:"status",to:"In progress"}]},null,s),true);
 assert.equal(mayAuto({merged:true,changes:[{field:"status",to:"Done"}]},null,s),false);
 assert.equal(mayAuto({merged:false,changes:[{field:"assignee",to:[]}]},null,s),false);
});
test("scoped Notion API refuses changed release/owner and cannot edit ownership or delete",async()=>{
 const s=settings(syncConfig(mode({writeReleaseDate:"2027-01-01"},{fields:{owner:"Assignee",release:"Release date"}})));
 let calls=0;const A=notionApi(s,{token:"fake",fetch:async()=>{calls++;throw Error("unexpected network")}});
 const row={id:pid(1),table:s.dataSource,release:"2027-01-01",owners:[s.me.notion],gone:false};
 await assert.rejects(A.setProps({...row,release:"2027-01-15"},{status:"Done"}),/outside the selected release/);
 await assert.rejects(A.setProps({...row,owners:["someone else"]},{status:"In progress"}),/outside the selected release/);
 await assert.rejects(A.setProps(row,{assignees:[]}),/never set a name/);
 await assert.rejects(A.trash(row),/never deletes/);
 assert.equal(calls,0);
});

test("stable Notion IDs survive renamed properties; type/identity drift and human edits fail closed",async()=>{
 const {fieldBindingFingerprint}=await import("./notion-api.mjs");
 const fields={status:"Task status",assignee:"Previous assignee",owner:"Assignee",release:"Release date",issues:"GitHub issues",prs:"PRs",topic:"Topic",ref:"ID",type:"Type"};
 const types={status:"status",assignee:"people",owner:"rollup",release:"formula",issues:"rich_text",prs:"rich_text",topic:"title",ref:"unique_id",type:"select"};
 const binds=Object.fromEntries(Object.keys(fields).map(k=>[k,{id:"id-"+k,type:types[k]}]));
 const s=settings(syncConfig(mode({writeReleaseDate:"2027-01-01"},{fields,fieldBindings:binds,fieldBindingFingerprint:fieldBindingFingerprint(TABLE,binds)})));
 let owner=s.me.notion,day="2027-01-01",human=false,wrong=null,patches=[],currentStatus="In progress";
 const txt=(url)=>({type:"text",text:{content:url,link:{url}},href:url,plain_text:url});
 let currentPrs=[txt("https://github.com/"+REPO+"/pull/60")],currentIssues=[txt(issueUrl(11))];
 const vals=()=>({status:{status:{name:currentStatus}},assignee:{people:[]},owner:{rollup:{type:"array",array:[{type:"people",people:[{id:owner}]}]}},release:{formula:{type:"string",string:day}},issues:{rich_text:currentIssues},prs:{rich_text:[...currentPrs,...human?[txt(prUrl(99))]:[]]},topic:{title:[{plain_text:"Request"}]},ref:{unique_id:{prefix:"REQ",number:1}},type:{select:{name:"Existing issue"}}});
 const schema=()=>({id:TABLE,properties:Object.fromEntries(Object.keys(fields).map(k=>["Renamed "+fields[k],{id:binds[k].id,type:wrong===k?"number":types[k],...(k==="status"?{status:{options:[{name:"In progress"},{name:"In review"}]}}:{})}]))});
 const page=()=>({object:"page",id:pid(1),parent:{data_source_id:TABLE},properties:Object.fromEntries(Object.entries(vals()).map(([k,v])=>["Renamed "+fields[k],{id:binds[k].id,type:types[k],...v}]))});
 const ok=j=>({ok:true,status:200,headers:{get:()=>null},json:async()=>j});
 const fetch=async(url,o)=>{if(url.includes("/data_sources/"))return ok(url.endsWith("/query")?{results:[page()],has_more:false}:schema());if(o.method==="PATCH"){patches.push(JSON.parse(o.body).properties);const last=patches.at(-1);if(last["id-prs"])currentPrs=last["id-prs"].rich_text;if(last["id-issues"])currentIssues=last["id-issues"].rich_text;if(last["id-status"])currentStatus=last["id-status"].status.name;return ok(page())}return ok(page())};
 const A=notionApi(s,{token:"fake",fetch,sleep:async()=>{}});
 const [r]=await A.rows();assert.equal(r.status,"In progress");assert.equal(r.release,day);assert.deepEqual(r.owners,[owner]);
 await A.setProps(r,{status:"In review",issues:[...r.rich.issues,txt(issueUrl(12))],prs:[...r.rich.prs,txt(prUrl(61))]});assert.deepEqual(Object.keys(patches[0]),["id-status","id-issues","id-prs"]);
 const fresh=await A.page(r.id);assert.equal(fresh.status,"In review");assert.equal(fresh.issueKeys.length,2);assert.equal(fresh.prKeys.length,2);human=true;
 await assert.rejects(A.setProps(fresh,{prs:[...fresh.rich.prs,txt(prUrl(62))]}),/changed in Notion/);assert.equal(patches.length,1);
 human=false;day="2027-01-15";await assert.rejects(A.setProps(fresh,{prs:[]}),/changed in Notion|outside the selected release/);
 day="2027-01-01";owner="someone-else";await assert.rejects(A.setProps(fresh,{prs:[]}),/changed in Notion|outside the selected release/);
 owner=s.me.notion;wrong="status";await assert.rejects(A.setProps(fresh,{prs:[]}),/type/);assert.equal(patches.length,1);
 const broken={...s,fieldBindings:{...binds,prs:{...binds.issues}}};await assert.rejects(notionApi(broken,{token:"fake",fetch}).rows(),/binding|fingerprint/i);
 await assert.rejects(notionApi({...s,requireStableFields:true,fieldBindings:null,fieldBindingFingerprint:""},{token:"fake",fetch}).rows(),/binding/i);
});

test("Jan 1 production-shaped sync: renamed Task status and links only, exact verification and restart, no handoff writes",async()=>{
 const {fieldBindingFingerprint}=await import("./notion-api.mjs");
 const fields={status:"Task status",assignee:"Previous assignee",owner:"Assignee",release:"Release date",issues:"GitHub issues",prs:"PRs",topic:"Topic",ref:"ID",type:"Type"};
 const types={status:"status",assignee:"people",owner:"rollup",release:"formula",issues:"rich_text",prs:"rich_text",topic:"title",ref:"unique_id",type:"select"};
 const binds=Object.fromEntries(Object.keys(fields).map(k=>[k,{id:"stable-"+k,type:types[k]}]));
 const cfg=syncConfig(mode({starts:true,done:"merged",writeReleaseDate:"2027-01-01"},{fields,fieldBindings:binds,fieldBindingFingerprint:fieldBindingFingerprint(TABLE,binds),requireStableFields:true}));
 const row=(n,owner,day,status="Planned")=>({n,owner,day,status,prs:[],issues:[issueUrl(n+10)],releaseStatus:"CTO owned"});
 const records=[row(1,ME,"2027-01-01"),row(2,MATE,"2027-01-01"),row(3,ME,"2027-01-15"),row(4,ME,"2027-01-01","In progress")];
 const txt=url=>({type:"text",text:{content:url,link:{url}},href:url,plain_text:url});
 const makePage=r=>{
   const v={status:{status:{name:r.status}},assignee:{people:[]},owner:{rollup:{type:"array",array:[{type:"people",people:[{id:r.owner}]}]}},release:{formula:{type:"string",string:r.day}},issues:{rich_text:r.issueRich??r.issues.map(txt)},prs:{rich_text:r.prRich??r.prs.map(txt)},topic:{title:[{plain_text:"Request "+r.n}]},ref:{unique_id:{prefix:"REQ",number:r.n}},type:{select:{name:"Existing issue"}}};
   return {object:"page",id:pid(r.n),url:"https://example.invalid/"+r.n,parent:{data_source_id:TABLE},last_edited_time:"2026-12-20T10:00:00Z",properties:{...Object.fromEntries(Object.entries(v).map(([k,x])=>["Renamed "+fields[k],{id:binds[k].id,type:types[k],...x}])),Status:{id:"cto-status",type:"status",status:{name:r.releaseStatus}}}};
 };
 const schema={id:TABLE,properties:Object.fromEntries(Object.keys(fields).map(k=>["Renamed "+fields[k],{...binds[k],...(k==="status"?{status:{options:["Planned","In progress","In review","Done"].map(name=>({name}))}}:{})}]))};
 const G=fakeGitHub({issues:[{n:11,title:"One"},{n:12,title:"Handoff"},{n:13,title:"Other release"},closed(14)],prs:[{n:21,issue:11,title:"Work (#11)"},{n:22,issue:12,title:"Work (#12)"},{n:23,issue:13,title:"Work (#13)"},merged(24,14)]});
 let patches=[],calls=[];
 const ok=j=>({ok:true,status:200,headers:{get:()=>null},json:async()=>j});
 const fetch=async(url,o)=>{const path=url.split("/v1/")[1];calls.push([o.method,path]);
   if(path.startsWith("data_sources/"))return ok(path.endsWith("/query")?{results:records.map(makePage),has_more:false}:schema);
   if(path.startsWith("pages/")){
     const r=records.find(r=>path.endsWith(pid(r.n)));assert.ok(r);
     if(o.method==="PATCH"){
       const prop=JSON.parse(o.body).properties;patches.push({n:r.n,prop});
       if(prop["stable-status"])r.status=prop["stable-status"].status.name;
       if(prop["stable-prs"]){r.prRich=prop["stable-prs"].rich_text;r.prs=r.prRich.filter(x=>x.text?.link?.url).map(x=>x.text.link.url);}
       if(prop["stable-issues"]){r.issueRich=prop["stable-issues"].rich_text;r.issues=r.issueRich.filter(x=>x.text?.link?.url).map(x=>x.text.link.url);}
     }
     return ok(makePage(r));
   }
   throw Error("unexpected path "+path);
 };
 const dir=mkdtempSync(join(tmpdir(),"pw-scope-e2e-"));
 try{
   const again=()=>makeNotionSync({cfg,dataDir:dir,gh:G.gh,fetch,sleep:async()=>{},env:{PITWALL_NOTION_TOKEN:"fixture-token"},now:()=>Date.parse("2026-12-30T12:00:00Z")});
   const sync=again();await sync.refresh();assert.equal(sync.view().error,null);
   assert.equal(patches.length,1,"one unattended eligible progress write");
   assert.equal(patches[0].n,1);assert.deepEqual(Object.keys(patches[0].prop).sort(),["stable-prs","stable-status"]);
   assert.equal(records[0].status,"In progress");assert.deepEqual(records[0].prs,[prUrl(21)]);
   for(const r of records)assert.equal(r.releaseStatus,"CTO owned");
   assert.equal(records[1].status,"Planned");assert.equal(records[2].status,"Planned");assert.equal(records[3].status,"In progress");
   assert.equal(sync.view().log[0].state,"written");assert.ok(calls.findLastIndex(([m,path])=>m==="GET"&&path.endsWith(pid(1)))>calls.findIndex(([m])=>m==="PATCH"));
   assert.ok(sync.view().plans.list.some(p=>p.lines.some(l=>l.includes("Done"))),"fully landed work still needs confirmation for Done");
   await again().refresh();assert.equal(patches.length,1,"restart and same GitHub evidence cannot duplicate a write");
 }finally{rmSync(dir,{recursive:true,force:true})}
});
