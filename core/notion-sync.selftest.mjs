// Notion kept in step with GitHub: ties, stages, hand changes, the queue and undo. A made-up Notion and GitHub in memory
// (server/notion-sync-demo.mjs): nothing here reaches the network. Run: node --test core/notion-sync.selftest.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settings, requestTags, tagNamedPRs, ghRef, pageRefs, requestRefs, prNames, isPart, stageOf, statusOf, planSync, topicOf, DEFAULTS } from "./notion-sync.mjs";
import { notionApi, readToken, appendLinks } from "./notion-api.mjs";
import { githubFacts } from "./notion-sync-github.mjs";
import { makeNotionSync, makeQueue, FILE } from "../server/notion-sync.mjs";
import { fakeNotion, fakeGitHub, syncConfig, issueUrl, prUrl, pid, ME, MATE, REPO, DOCS, TABLE } from "../server/notion-sync-demo.mjs";

const S = settings(syncConfig()), T1 = "2026-12-19T00:00:00Z";
const pr = (n, state, extra = {}) => ({ key: `${REPO}#${n}`, url: prUrl(n), state, mergedAt: state === "merged" ? T1 : null, ...extra });
const issue = (n, extra = {}) => ({ key: `${REPO}#${n}`, url: issueUrl(n), title: `Thing number ${n}`, state: "open", labels: [], prs: [], ...extra });
const row = (n, extra = {}) => ({ id: pid(n), url: "", ref: `REQ-${n}`, n, title: `Request ${n}`, status: "Untriaged", assignees: [], issueKeys: [], prKeys: [], page: { sources: [], all: [] }, ...extra });
const ME_ID = ME.replace(/-/g, ""), MATE_ID = MATE.replace(/-/g, "");
const one = (issues, rows, extra = {}) => planSync({ issues, rows, ...extra }, S);
const change = (e, f) => e.changes.find((c) => c.field === f);

test("off and not writing unless the file says so", () => {
  assert.equal(DEFAULTS.on, false); assert.equal(DEFAULTS.write, false); assert.equal(DEFAULTS.ask, true);
  const off = settings({ notion: { sync: { write: true } } });
  assert.equal(off.on, false); assert.equal(off.write, false);
  const example = JSON.parse(readFileSync(new URL("../config.example.json", import.meta.url), "utf8")).notion.sync;
  assert.equal(example.on, false); assert.equal(example.write, false);
});

test("what counts as a tie", () => {
  assert.equal(ghRef(issueUrl(3) + "#issuecomment-1"), null);
  const refs = pageRefs([{ type: "paragraph", links: [issueUrl(1)] }, { type: "heading_2", text: "Sources" }, { type: "paragraph", links: [issueUrl(2)] }, { type: "heading_2", text: "Notes" }, { type: "paragraph", links: [issueUrl(3)] }]);
  assert.deepEqual(refs.sources, [`${REPO}#2`]); assert.equal(refs.all.length, 3);
  assert.deepEqual(requestRefs({ title: "REQ-4 broken", body: "" }, "REQ"), [4]);
  assert.deepEqual(requestRefs({ title: "x", body: "REQ-4 and REQ-5" }, "REQ"), []);
  assert.ok(prNames({ repo: REPO, title: "Fix it (#9)" }, REPO, 9));
  assert.ok(prNames({ repo: REPO, title: "x", body: "Closes #9" }, REPO, 9));
  assert.ok(!prNames({ repo: REPO, title: "Tidy up (follow-up to #9)" }, REPO, 9), "a follow-up is not the issue's PR");
  assert.ok(!prNames({ repo: DOCS, title: "Fix #9" }, REPO, 9));
});

test("merged is Done, open is In progress, waiting is Planned", () => {
  const is = (i) => stageOf(i).stage;
  assert.equal(is(issue(1, { prs: [pr(2, "merged")] })), "done", "merged, issue still open, not live");
  assert.equal(is(issue(1, { prs: [pr(2, "merged"), pr(3, "open")] })), "progress");
  assert.equal(is(issue(1, { prs: [pr(2, "merged", { parked: true })] })), "progress");
  assert.equal(is(issue(1, { working: true })), "progress");
  assert.equal(is(issue(1, { reopenedAt: "2026-12-20T00:00:00Z", prs: [pr(2, "merged")] })), "progress");
  assert.equal(is(issue(1, { state: "closed" })), "unknown");
  assert.equal(is(issue(1, { state: "closed", reason: "not_planned" })), "dropped");
  assert.equal(is(issue(1)), "none");
  const done = issue(1, { prs: [pr(2, "merged")] });
  assert.equal(statusOf([done, issue(3)], [], S.values).want, "In progress");
  assert.equal(statusOf([done], [`${REPO}#7`], S.values).want, "In progress", "someone else's part is still open");
  assert.equal(statusOf([done, issue(3, { state: "closed" })], [], S.values).want, null, "one is closed with nothing to show for it");
});

test("update the request that names it, create only when none does", () => {
  for (const r of [row(1, { issueKeys: [`${REPO}#1`] }), row(1, { page: { sources: [`${REPO}#1`], all: [`${REPO}#1`] } })]) {
    const [e, ...rest] = one([issue(1)], [r]);
    assert.equal(e.kind, "update"); assert.equal(e.id, r.id); assert.equal(rest.length, 0);
    assert.equal(change(e, "status").to, "Planned"); assert.equal(change(e, "assignee").to, ME_ID);
  }
  const [byNumber] = one([issue(1, { title: "REQ-1 broken" })], [row(1)], { prefix: "REQ" });
  assert.equal(byNumber.kind, "update");
  const [made] = one([issue(1, { title: "[FE] A brand new screen (#8)", labels: ["bug"] })], [row(2)]);
  assert.equal(made.kind, "create"); assert.match(made.id, /^[0-9a-f]{32}$/);
  assert.equal(made.changes[0].to.topic, "A brand new screen"); assert.equal(made.changes[0].to.type, "Existing issue"); assert.equal(made.changes[0].to.status, "Planned");
  assert.equal(topicOf("[BE][FE] Keep (the brackets) here"), "Keep (the brackets) here");
});

test("anything not certain is listed, not written", () => {
  const cited = [`${REPO}#1`];
  for (const [rows, extra, why] of [
    [[row(1, { issueKeys: cited }), row(2, { issueKeys: cited })], {}, /more than one request/],
    [[row(1, { page: { sources: [], all: cited } })], {}, /mentions it outside/],
    [[row(1, { title: "Thing number 1" })], {}, /close topic/],
    [[row(1, { page: null })], {}, /not every request page/],
    [[row(1)], { led: { made: { [`${REPO}#1`]: "" } } }, /answer was lost/],
  ]) {
    const [e] = one([issue(1)], rows, extra);
    assert.equal(e.kind, "unsure"); assert.match(e.why, why); assert.deepEqual(e.changes, []);
  }
  const [theirs] = one([issue(1)], [row(1, { issueKeys: cited, assignees: [MATE_ID] })]);
  assert.equal(theirs.kind, "conflict"); assert.deepEqual(theirs.changes, []);
  const [shared] = one([issue(1)], [row(1, { issueKeys: cited, assignees: [MATE_ID, ME_ID] })]);
  assert.equal(shared.kind, "unsure"); assert.deepEqual(shared.changes, []);
  assert.deepEqual(one([issue(1, { unread: true })], [row(1, { issueKeys: cited })]), [], "half the facts plan nothing");
});

test("what a person set or removed stays", () => {
  const tied = (extra) => row(1, { issueKeys: [`${REPO}#1`], assignees: [ME_ID], ...extra });
  const [back] = one([issue(1, { prs: [pr(2, "open")] })], [tied({ status: "Done" })]);
  assert.equal(change(back, "status"), undefined); assert.equal(back.diffs[0].has, "Done");
  const [hand] = one([issue(1, { prs: [pr(2, "merged")] })], [tied({ status: "In review" })], { led: { rows: { [pid(1)]: { status: "In progress" } } } });
  assert.equal(change(hand, "status"), undefined); assert.match(hand.diffs[0].why, /A person changed it/);
  const [gone] = one([issue(1, { prs: [pr(2, "open")] })], [tied({ status: "In progress" })], { led: { rows: { [pid(1)]: { links: [`${REPO}#2`] } } } });
  assert.equal(change(gone, "prs"), undefined); assert.equal(gone.diffs[0].says, "Shop PR #2");
});

test("links are added after what is there, which is sent back as it was", () => {
  const there = [{ type: "mention", mention: { type: "page", page: { id: pid(1) } }, plain_text: "x" }, { type: "text", text: { content: "mine", link: { url: "https://example.com" } }, annotations: { bold: true } }];
  const out = appendLinks(there, [{ name: "Shop #1", url: issueUrl(1) }]);
  assert.deepEqual(out[0].mention, there[0].mention); assert.equal(out[1].annotations.bold, true); assert.equal(out.at(-1).text.link.url, issueUrl(1));
  assert.equal(appendLinks([{ type: "mention", mention: { type: "link_preview" } }], []), null);
  assert.equal(appendLinks(Array(100).fill(there[1]), [{ name: "a", url: issueUrl(1) }]), null);
});

test("the token comes from the environment or a file", () => {
  assert.equal(readToken(S, { PITWALL_NOTION_TOKEN: " t " }), "t");
  assert.equal(readToken(settings(syncConfig({ tokenFile: "f" })), {}, () => "u\n"), "u");
  assert.equal(readToken(S, {}), "");
});

test("the writer refuses when writing is off, for other tables and other names", async () => {
  const N = fakeNotion([{ n: 1, title: "a" }]);
  const api = (cfg) => notionApi(settings(syncConfig(cfg)), { token: "made-up", fetch: N.fetch });
  const r = (await api().rows())[0];
  await assert.rejects(api().setProps(r, { status: "Done" }), /off/);
  await assert.rejects(api().create({}), /off/);
  await assert.rejects(api({ write: true }).setProps({ ...r, table: pid(9) }, { status: "Done" }), /not a row/);
  await assert.rejects(api({ write: true }).setProps(r, { assignees: [MATE_ID] }), /nobody's name but yours/);
  assert.equal(N.writes().length, 0);
});

// A panel with these requests, issues and PRs. again() starts a second server on the same data folder.
function world({ requests = [], issues = [], prs = [], sync = { write: true }, fetch, state = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pw-sync-")), N = fakeNotion(requests), G = fakeGitHub({ issues, prs });
  const again = (extra = {}) => makeNotionSync({ cfg: syncConfig({ ...sync, ...extra }), dataDir: dir, gh: G.gh, fetch: fetch ? fetch(N) : N.fetch, sleep: async () => {}, env: { PITWALL_NOTION_TOKEN: "made-up-token" }, getState: () => state, now: () => Date.parse("2026-12-23T10:00:00Z") });
  return { N, G, dir, again, P: again() };
}
const confirm = (P, i = 0) => P.act("notion-sync-confirm", P.needs()[i].actions[0].args);
const base = () => ({ requests: [{ n: 1, title: "Save a search", issues: [issueUrl(11)] }], issues: [{ n: 11, title: "Save a search" }, { n: 14, title: "A new thing to build" }], prs: [{ n: 21, issue: 11 }] });

test("off reads nothing and writing off offers nothing", async () => {
  const off = world({ ...base(), sync: { on: false } });
  await off.P.refresh();
  assert.equal(off.N.calls.length + off.G.calls.length, 0); assert.equal(off.P.view(), null);
  const dry = world({ ...base(), sync: {} });
  await dry.P.refresh();
  assert.equal(dry.P.view().plans.n, 2); assert.deepEqual(dry.P.needs(), []); assert.equal(dry.N.writes().length, 0);
});

test("one yes, one write of the mapped properties and nothing else; undo puts it back", async () => {
  const w = world(base());
  await w.P.refresh();
  assert.equal(w.N.writes().length, 0, "nothing goes without a yes");
  for (let i = w.P.needs().length; i > 0; i--) assert.ok((await confirm(w.P)).body.ok);
  const writes = w.N.writes();
  assert.equal(writes.length, 2);
  for (const c of writes) {
    assert.match(c.path, /^pages(\/|$)/, "page text is never touched");
    assert.ok(Object.keys(c.body.properties).every((k) => ["Status", "Assignee", "GitHub issues", "PRs", "Topic", "Type"].includes(k)));
  }
  assert.equal(writes.filter((c) => c.method === "POST").length, 1);
  await w.P.refresh();
  assert.deepEqual(w.P.needs(), [], "the same change is never written twice");
  for (const e of w.P.view().log) assert.ok((await w.P.act("notion-sync-undo", [String(e.n)])).body.ok);
  assert.equal(w.N.pages.get(pid(1)).status, "Untriaged"); assert.deepEqual(w.N.pages.get(pid(1)).assignees, []);
  assert.equal(w.N.pages.get(pid(1)).prs.length, 0); assert.equal([...w.N.pages.values()].filter((p) => p.trashed).length, 1);
  await w.P.refresh();
  assert.equal(w.P.view().plans.n, 0, "what was undone is not offered again");
});

test("a change on the page since the card is not written over", async () => {
  const w = world(base());
  await w.P.refresh();
  const card = w.P.needs().find((c) => c.text.includes("update"));
  Object.assign(w.N.pages.get(pid(1)), { assignees: [MATE_ID], edited: "2026-12-22T00:00:00.000Z" });
  const r = await w.P.act("notion-sync-confirm", card.actions[0].args);
  assert.equal(r.body.ok, false); assert.equal(w.N.writes().length, 0);
});

test("a create whose answer is lost is never sent again", async () => {
  const lost = (N) => async (url, o) => { const r = await N.fetch(url, o); if (o.method === "POST" && url.endsWith("/pages")) throw new Error("cut"); return r; };
  const w = world({ issues: [{ n: 14, title: "A new thing to build" }], fetch: lost });
  await w.P.refresh();
  assert.match((await confirm(w.P)).body.output, /not clear/);
  w.N.pages.clear();
  const P = w.again(); await P.refresh();
  assert.deepEqual(P.needs(), []); assert.match(P.view().unsure.list[0].why, /answer was lost/);
});

test("stop holds after a restart; with asking off only repeat updates go alone", async () => {
  const w = world({ ...base(), sync: { write: true, ask: false } });
  await w.P.act("notion-sync-stop", []);
  const P = w.again(); await P.refresh();
  assert.equal(w.N.calls.length, 0);
  await P.act("notion-sync-start", []); await P.refresh();
  assert.equal(w.N.writes().length, 0, "a first write asks");
  assert.ok(JSON.parse(readFileSync(join(w.dir, FILE), "utf8")).items.length);
});

test("the queue runs one at a time and a failure does not block the next", async () => {
  const q = makeQueue(), seen = [];
  const a = q(async () => { await null; seen.push("a"); throw new Error("x"); }), b = q(async () => seen.push("b"));
  await assert.rejects(a); await b;
  assert.deepEqual(seen, ["a", "b"]);
});

test("a documents PR, a part or a revert never finishes a code issue", () => {
  assert.equal(stageOf(issue(1, { prs: [pr(2, "merged", { side: true })] })).stage, "none");
  assert.ok(isPart({ title: "Part 1 of #9" }));
  const part = pr(2, "merged", { side: true, part: true });
  assert.equal(stageOf(issue(1, { prs: [part] })).stage, "progress");
  assert.equal(stageOf(issue(1, { state: "closed", prs: [part] })).stage, "done");
  assert.ok(!prNames({ repo: REPO, title: 'Revert "Fix it (#9)"' }, REPO, 9));
});

test("an edit, a reassignment or Stop during the check keeps the write back", async () => {
  for (const meddle of [(w) => Object.assign(w.N.pages.get(pid(1)), { assignees: [MATE_ID] }), (w) => w.P.act("notion-sync-stop", [])]) {
    let armed = false, w;
    const during = (N) => async (url, o) => { if (armed && o.method === "GET" && url.includes("/pages/")) { armed = false; await meddle(w); } return N.fetch(url, o); };
    w = world({ ...base(), fetch: during });
    await w.P.refresh();
    const card = w.P.needs().find((c) => c.text.includes("update"));
    armed = true;
    assert.equal((await w.P.act("notion-sync-confirm", card.actions[0].args)).body.ok, false);
    assert.equal(w.N.writes().length, 0);
  }
  const w = world(base());
  await w.P.refresh();
  const card = w.P.needs().find((c) => c.text.includes("update")), input = base().issues[0];
  w.G.issues.find((i) => i.n === input.n).assignees = ["sam"];
  assert.equal((await w.P.act("notion-sync-confirm", card.actions[0].args)).body.ok, false);
  assert.equal(w.N.writes().length, 0);
});

test("undo leaves what a person added since", async () => {
  const w = world(base());
  await w.P.refresh();
  const card = w.P.needs().find((c) => c.text.includes("update"));
  assert.ok((await w.P.act("notion-sync-confirm", card.actions[0].args)).body.ok);
  w.N.pages.get(pid(1)).prs.push({ type: "text", text: { content: " hand note" } });
  await w.P.act("notion-sync-undo", ["1"]);
  assert.equal(w.N.pages.get(pid(1)).prs.at(-1).text.content, " hand note");
  assert.equal(w.N.pages.get(pid(1)).status, "Untriaged");
});

test("a link property with many mentions is not rewritten", () => {
  assert.equal(appendLinks(Array(25).fill({ type: "mention", mention: { type: "user", user: { id: ME } } }), []), null);
});

test("a request whose page is not read is not judged", () => {
  const [e] = one([issue(1, { prs: [pr(2, "merged")] })], [row(1, { issueKeys: [`${REPO}#1`], page: null })]);
  assert.equal(e.kind, "unsure"); assert.deepEqual(e.changes, []);
  assert.ok(isPart({ title: "Save a search, part 1 (#9)" })); assert.ok(!isPart({ title: "Part 2 (#9)", body: "Closes #9" }));
});

test("a link property Pitwall cannot keep does not block the rest", async () => {
  const w = world(base());
  w.N.pages.get(pid(1)).issues.push({ type: "mention", mention: { type: "link_preview" } });
  await w.P.refresh();
  const item = w.P.store().items.find((x) => x.id === pid(1));
  assert.ok(item.changes.some((c) => c.field === "status")); assert.ok(!item.changes.some((c) => c.field === "issues"));
});

test("a documents part stays a documents PR, and a held word stops a new request", async () => {
  const G = fakeGitHub({ issues: [{ n: 11, title: "Save a search", state: "closed" }], prs: [{ n: 5, issue: 11, repo: DOCS, title: "Part 1 (" + REPO + "#11)", merged: T1 }] });
  G.gh = ((inner) => async (args) => (String(args.at(-1)).startsWith(`repos/${REPO}/issues/11/timeline`) ? JSON.stringify([{ event: "cross-referenced", source: { issue: { pull_request: {}, html_url: prUrl(5, DOCS), title: `Part 1 (${REPO}#11)` } } }]) : inner(args)))(G.gh);
  const i = await githubFacts(S, G.gh).issue(`${REPO}#11`);
  assert.equal(i.prs.length, 1); assert.equal(stageOf(i).stage, "unknown");
  const [e] = planSync({ issues: [issue(1, { title: "The Secret Walk step 2" })], rows: [] }, settings(syncConfig({ holdTitles: ["secret walk"] })));
  assert.equal(e.kind, "unsure"); assert.deepEqual(e.changes, []);
});

test("release badges use exact repo and kind; ambiguous requests are not guessed",()=>{
  const a=row(1,{assignees:[ME_ID],release:"2027-01-01",refs:[{key:REPO+"#12",kind:"issue"},{key:DOCS+"#12",kind:"pr"}]});
  const b=row(2,{assignees:[MATE_ID],release:"2027-01-02",refs:[{key:REPO+"#12",kind:"pr"}]});
  const tags=requestTags([a,b],S);
  assert.equal(tags.issues[REPO+"#12"].mine,true);
  assert.equal(tags.prs[REPO+"#12"].mine,false);
  assert.equal(tags.prs[DOCS+"#12"].releaseDate,"2027-01-01");
  assert.equal(requestTags([a,{...b,refs:a.refs}],S).issues[REPO+"#12"],undefined);
});

test("open PR titles and bodies explicitly name a verified Notion request",()=>{
  const r=row(1,{assignees:[ME_ID],release:"2027-01-01",refs:[]});
  const tags=requestTags([r],S);
  tagNamedPRs(tags,[{repo:REPO,number:12,title:"Finish REQ-1",body:""},{repo:DOCS,number:12,title:"Docs",body:"Notion request: REQ-1"},{repo:DOCS,number:13,title:"Unrelated REQ-123",body:""}]);
  assert.equal(tags.prs[REPO+"#12"].ref,"REQ-1");
  assert.equal(tags.prs[DOCS+"#12"].ref,"REQ-1");
  assert.equal(tags.prs[DOCS+"#13"],undefined);
});
