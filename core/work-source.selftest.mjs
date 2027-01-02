// node core/work-source.selftest.mjs: where new builds come from. Made-up requests, a fake Notion and a fake gh only.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { groupsOf, heldBySource, rankOf, releaseDay, sourceOf } from "./work-source.mjs";
import { gapOf, refresh, workNow } from "../builder/work-source.mjs";
import { fakeGh, rmDir, run, tempDir } from "./testkit.mjs";
const groups = [[1, 2], [3], [4]], codes = (items, o) => Object.fromEntries([...heldBySource(items, { source: "notion", groups, ...o })].map(([n, x]) => [n, x.code]));
const I = (...ns) => ns.map((n) => ({ n, first: false }));
assert.equal(sourceOf(undefined), "issues"); assert.equal(sourceOf("Notion"), "issues"); assert.equal(sourceOf("notion"), "notion");
assert.equal(rankOf("3", groups), 1); assert.equal(rankOf(9, groups), null);
assert.equal(heldBySource(I(1, 9), { groups }).size, 0, "the default holds nothing");
assert.equal(heldBySource(I(1, 9), { source: "issues", groups, read: false }).size, 0);
assert.deepEqual(codes(I(1, 3, 4, 9)), { 3: "laterRelease", 4: "laterRelease", 9: "notNotion" });
assert.deepEqual(codes(I(3, 4, 9)), { 4: "laterRelease", 9: "notNotion" }, "nothing of the coming release can start: the next one does");
assert.deepEqual(codes([{ n: 9, first: true }, { n: 4, first: true }, { n: 1 }, { n: 8 }]), { 8: "notNotion" }, "put first by hand always starts");
assert.deepEqual(codes([{ n: 9, first: true }, ...I(1)], { read: false }), { 1: "notNotion" }, "requests not read: only what was put first");
assert.deepEqual(codes(I(9), { groups: [] }), { 9: "notNotion" });

// The day of a release, however the table keeps it.
assert.equal(releaseDay({ type: "date", date: { start: "2030-02-01T10:00:00Z" } }), "2030-02-01");
assert.equal(releaseDay({ type: "formula", formula: { type: "string", string: "@January 1, 2030" } }), "2030-01-01");
assert.equal(releaseDay({ type: "rollup", rollup: { type: "array", array: [{ type: "date", date: { start: "2030-03-01" } }, { type: "date", date: { start: "2030-02-01" } }] } }), "2030-02-01");
assert.equal(releaseDay({ type: "rollup", rollup: { type: "date", date: { start: "2030-03-01" } } }), "2030-03-01");
for (const v of [undefined, { type: "date", date: null }, { type: "formula", formula: { type: "string", string: "soon" } }]) assert.equal(releaseDay(v), "");

// Which issue belongs to which release.
const id = "a".repeat(32), row = (ref, day, x = {}) => ({ id: "", ref, keys: [], day, ...x });
assert.deepEqual(groupsOf([row("REQ-1", "2030-01-01", { keys: ["o/r#5"] }), row("REQ-2", "2030-02-01"), row("REQ-3", ""), row("REQ-4", "2029-12-01"), row("REQ-6", "2030-01-01", { id })],
  [{ n: 5 }, { n: 6, body: "Notion request: REQ-2" }, { n: 7, body: "Notion request: REQ-3" }, { n: 8, body: "Notion request: REQ-4" }, { n: 9, body: "see REQ-2" }, { n: 10, body: `Notion request: https://notion.so/x-${id}` }], { repo: "O/R", today: "2030-01-01" }), [[5, 10], [6]],
  "no release day, a past release and a mere mention do not count");

// The reader and the real builder check, with a fake Notion and a fake gh.
const root = tempDir("work-source"), panel = join(root, "panel"), data = join(root, "data"), me = "b".repeat(32), table = "c".repeat(32);
try {
  mkdirSync(panel, { recursive: true }); mkdirSync(data, { recursive: true });
  const token = join(root, "token.txt"); writeFileSync(token, "secret");
  const sync = (x = {}) => writeFileSync(join(panel, "config.json"), JSON.stringify({ notion: { sync: { tokenFile: token, dataSource: table, owner: { notionUser: me, github: "me" }, fields: { release: "Ships" }, ...x } } }));
  const cfg = { dataDir: data }, env = { PITWALL_DATA: panel };
  assert.match(gapOf(env), /notion\.sync/); sync({ fields: {} }); assert.match(gapOf(env), /fields\.release/); sync(); assert.equal(gapOf(env), null);
  const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), later = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10), methods = [];
  const req = (n, who, ships, links = []) => ({ object: "page", id: String(n).repeat(32), parent: { data_source_id: table }, url: "", properties: { ID: { unique_id: { prefix: "REQ", number: n } }, Topic: { title: [] }, Status: { type: "status", status: { name: "Planned" } },
    Assignee: { type: "people", people: who.map((x) => ({ id: x })) }, "GitHub issues": { type: "rich_text", rich_text: links.map((l) => ({ type: "text", text: { content: l, link: { url: l } }, href: l })) }, PRs: { type: "rich_text", rich_text: [] }, Ships: { type: "date", date: ships ? { start: ships } : null } } });
  const fetch = async (url, o) => { methods.push(`${o.method} ${url.split("/v1/")[1]}`); return new Response(JSON.stringify({ results: [req(1, [me], day, ["https://github.com/o/r/issues/5"]), req(2, [me], later), req(3, ["d".repeat(32)], day, ["https://github.com/o/r/issues/7"]), req(4, [me], null, ["https://github.com/o/r/issues/8"])], has_more: false }), { status: 200 }); };
  assert.equal(workNow(cfg).read, false, "nothing read yet");
  assert.equal((await refresh(cfg, { env, fetch })).rows.length, 3, "somebody else's request is left out");
  assert.deepEqual(methods, [`POST data_sources/${table}/query`], "it only reads the table");
  assert.ok(!readFileSync(join(data, "work-source.json"), "utf8").includes("secret"));
  assert.equal(workNow(cfg).read, true); assert.equal(workNow(cfg, Date.now() + 3 * 864e5).read, false, "a copy older than 2 days is not used");
  await refresh(cfg, { env, fetch: async () => new Response("{}", { status: 401 }) }); assert.equal(workNow(cfg).read, true, "a failed read keeps the last copy"); assert.match(workNow(cfg).error, /token/);

  const gh = fakeGh(root), cfgFile = join(root, "builder.config.json"), HERE = import.meta.dirname, sh = (f, a, x = {}) => run(join(HERE, "..", "builder", f), [...a, "--config", cfgFile], gh.env({ PITWALL_DATA: panel, PITWALL_DOCKER_PORTS_FILE: join(root, "no-ports.json"), PITWALL_DOCKER_ENGINE_FILE: join(root, "no-engine.json"), ...x }));
  writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", dataDir: data }));
  const N = (n, body = "") => ({ number: n, title: `issue ${n}`, body, updatedAt: "2026-01-01T00:00:00Z", author: { login: "me" }, labels: { nodes: [] } });
  const plan = (issues, control = {}) => {
    gh.setReply({ reply: { "api graphql": { data: { repository: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: issues } } } }, "pr list": [] } });
    writeFileSync(join(data, "control.json"), JSON.stringify({ builder: { state: "on" }, ...control }));
    const r = sh("tick.mjs", ["--dry"]); try { return JSON.parse(r.out.slice(r.out.indexOf("{"))); } catch { return assert.fail(r.out + r.err); }
  };
  const all = [N(4), N(5), N(6, "Notion request: REQ-2"), N(7), N(8)], picks = (p) => p.report.filter((x) => x.pick).map((x) => x.issue).sort();
  assert.equal(plan(all).report.filter((x) => x.pick).length, 5, "the default: any issue assigned to the owner");
  assert.equal(sh("brain.mjs", ["set", "rule.builder.workFrom", "elsewhere"]).code, 1);
  sync({ fields: {} }); assert.equal(sh("brain.mjs", ["set", "rule.builder.workFrom", "notion"]).code, 1, "refused while the connection lacks something"); sync();
  assert.equal(sh("brain.mjs", ["set", "rule.builder.workFrom", "notion"]).code, 0);
  let p = plan(all); assert.deepEqual(picks(p), [5]); assert.equal(p.wouldStart.target, "5");
  assert.match(p.report.find((x) => x.issue === 4).reason, /not part of/); assert.match(p.report.find((x) => x.issue === 6).reason, /later release/); assert.match(p.report.find((x) => x.issue === 8).reason, /not part of/, "a request without a release day does not count");
  assert.deepEqual(picks(plan(all, { buildFirst: [4] })), [4, 5], "Do next always starts");
  assert.deepEqual(picks(plan([N(4), all[2]])), [6], "nothing left for the coming release: the next one");
  writeFileSync(join(data, "work-source.json"), "{}"); p = plan(all); assert.deepEqual(picks(p), []); assert.match(p.report[0].reason, /could not be read/);
  sync({ fields: {} }); assert.equal(sh("brain.mjs", ["set", "rule.builder.workFrom", "issues"]).code, 0, "it can always be turned back"); assert.equal(picks(plan(all)).length, 5);
  assert.equal(sh("brain.mjs", ["set","rule.builder.workFrom","project"]).code,0);
  writeFileSync(cfgFile,JSON.stringify({repo:"o/r",assignee:"me",dataDir:data,board:{on:true,dryRun:false,owner:"o",number:5,me:"me",requireRelease:true,releaseDate:day}}));
  const row=(n,status,target,repo="o/r",assignee="me")=>({item:"I"+repo+n,type:"issue",repo,n,state:"open",assignees:[assignee],values:{status,target}});
  const v={at:Date.now(),owner:"o",number:5,viewer:"me",project:{id:"P",canUpdate:true,fields:{status:{options:[{name:"Todo"},{name:"Engineering"}]}}},rows:[row(4,"Engineering",day),row(5,"Todo",day),row(6,"Todo",later),row(7,"Todo",day,"o/other"),row(8,"Todo",day,"o/r","someone")],items:{}};
  writeFileSync(join(data,"board-cache.json"),JSON.stringify(v));
  p=plan(all,{buildFirst:[4,6,7,8]});assert.deepEqual(picks(p),[5],"manual picks, wrong repos and wrong releases cannot bypass project scope");assert.equal(p.wouldStart.target,"5");
  writeFileSync(join(data,"board-cache.json"),JSON.stringify({...v,at:Date.now()-11*60000}));p=plan(all,{buildFirst:[5]});assert.deepEqual(picks(p),[],"stale project snapshot holds even a manual pick");
} finally { rmDir(root); }
console.log("work-source selftest: ok");
