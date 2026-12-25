// Merge updates only: ties, the status rule, the start time, writing alone, reading back. A made-up Notion and GitHub in
// memory (server/notion-sync-demo.mjs): nothing here reaches the network. Run: node --test core/notion-merge.selftest.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settings, namedIssues, mergeStage, mayAuto } from "./notion-sync.mjs";
import { notionApi } from "./notion-api.mjs";
import { makeNotionSync } from "../server/notion-sync.mjs";
import { makePanelSettings, ROWS } from "../server/panel-settings.mjs";
import { fakeNotion, fakeGitHub, syncConfig, issueUrl, prUrl, pid, ME, MATE, REPO, DOCS, TABLE } from "../server/notion-sync-demo.mjs";

const SINCE = "2026-12-19T00:00:00Z", AFTER = "2026-12-19T12:00:00Z", BEFORE = "2026-12-18T12:00:00Z";
const mode = (extra = {}, sync = {}) => ({ on: false, write: true, mergeUpdates: { on: true, unattended: true, since: SINCE, live: { [REPO]: { branch: "production" } }, ...extra }, ...sync });
const closed = (n, extra = {}) => ({ n, title: `Thing ${n}`, state: "closed", reason: "completed", ...extra });
const merged = (n, issue, extra = {}) => ({ n, issue, title: `Work (#${issue})`, merged: AFTER, ...extra });
function world({ requests = [], issues = [], prs = [], live = [], sync = mode(), fetch } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pw-merge-")), N = fakeNotion(requests), G = fakeGitHub({ issues, prs, live }), cfg = syncConfig(sync), logs = [];
  const again = () => makeNotionSync({ cfg, dataDir: dir, gh: (a) => G.gh(a), fetch: fetch ? fetch(N) : N.fetch, sleep: async () => {}, env: { PITWALL_NOTION_TOKEN: "made-up-token" }, log: (m) => logs.push(m), now: () => Date.parse("2026-12-23T10:00:00Z") });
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
  assert.equal(several.N.writes().length, 0); assert.match(listed(several), /more than one request names this issue: REQ-1, REQ-2/);
});

test("each issue is judged by itself: one PR updates every request its issues match once", async () => {
  const w = await run({ requests: [{ n: 1, title: "a", issues: [issueUrl(11)] }, { n: 2, title: "b", issues: [issueUrl(12)] }, { n: 3, title: "c", issues: [issueUrl(13)] }, { n: 4, title: "d", issues: [issueUrl(13)] }],
    issues: [closed(11), closed(12), closed(13), closed(14)], prs: [merged(21, 11, { body: "Closes #11, closes #12\nCloses #13\nCloses #14" })] });
  assert.deepEqual([1, 2, 3, 4].map((n) => w.page(n).prs.length), [1, 1, 0, 0]);
  assert.match(listed(w), /no request names this issue/); assert.match(listed(w), /REQ-3, REQ-4/);
  await w.P.refresh(); assert.ok(!/names this PR/.test(listed(w)), "its own links in two requests are not a doubt");
  const twice = await run(base({ requests: [1, 2].map((n) => ({ n, title: `r${n}`, prs: [prUrl(21)] })) })); assert.equal(twice.N.writes().length, 0); assert.match(listed(twice), /more than one request names this PR/);
  const byPr = await run(base({ requests: [{ n: 1, title: "a", prs: [prUrl(21)] }] }));
  assert.equal(byPr.page(1).issues[0].text.content, "Shop #11", "found by its PR, the issue is added"); assert.equal(byPr.page(1).status, "In review");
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
  assert.ok(ROWS.filter((r) => r.key.includes("mergeUpdates")).length === 1); assert.equal(TABLE.length, 32);
});
