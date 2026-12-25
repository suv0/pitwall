// node --test builder/board.selftest.mjs: the starter builder's project board pass with a fake gh (no network):
// its facts, the dry run, the writes and their Activity lines, the ledger, and the panel refusing to switch it on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.PITWALL_DATA = mkdtempSync(join(tmpdir(), "pw-board-data-"));
const { boardCache, boardDue, factsFrom, pass } = await import("./board.mjs");

const dir = mkdtempSync(join(tmpdir(), "pw-board-"));
const cfg = { repo: "acme/shop", assignee: "maya", dataDir: dir, board: { on: true, dryRun: true, everyMin: 10, maxWrites: 3, owner: "acme", number: 2, me: "maya", ownerName: "Maya" } };
const state = { repo: "acme/shop", job: { kind: "build", target: "7", pid: process.pid }, prs: { 40: { issue: 8 } }, lastReport: [{ issue: 9, pick: true }, { pr: 41, need: "merge: approved" }] };
writeFileSync(join(dir, "state.json"), JSON.stringify(state));

test("facts: a running build, a tracked PR looked up on GitHub, the queue, a PR about to merge, other repositories", () => {
  const f = factsFrom(state, cfg, { 40: { open: true, draft: true } });
  assert.deepEqual(f({ type: "issue", repo: "acme/shop", n: 7, prs: [] }), { prs: [], working: true, wait: { kind: "building" } });
  assert.deepEqual(f({ type: "issue", repo: "acme/shop", n: 8, prs: [] }), { prs: [{ n: 40, draft: true }], wait: { kind: "draft", pr: 40 } });
  assert.deepEqual(factsFrom(state, cfg, {})({ type: "issue", repo: "acme/shop", n: 8, prs: [] }), { prs: [] }, "a closed PR does not count");
  assert.deepEqual(factsFrom(state, cfg)({ type: "issue", repo: "acme/shop", n: 8, prs: [] }).prs, [{ n: 40, draft: null }], "not looked up yet");
  assert.deepEqual(f({ type: "issue", repo: "acme/shop", n: 9, prs: [] }), { prs: [], wait: { kind: "queued" } });
  assert.deepEqual(f({ type: "pr", repo: "acme/shop", n: 41, state: "open" }), { wait: { kind: "merging", pr: 41 } });
  assert.deepEqual(f({ type: "issue", repo: "acme/other", n: 7, prs: [] }), {});
});
test("a merged PR on a still-open issue keeps Pitwall's status and says the issue waits to be closed", async () => {
  const { planRow } = await import("../core/project-board.mjs");
  const st2 = { repo: "acme/shop", prs: { 42: { issue: 11, mergedAt: "2026-12-18T00:00:00Z" } } };
  const f = factsFrom(st2, cfg, {})({ type: "issue", repo: "acme/shop", n: 11, prs: [] });
  assert.deepEqual(f, { prs: [], wait: { kind: "mergedOpen", pr: 42 } });
  const row = { item: "X", type: "issue", repo: "acme/shop", n: 11, state: "open", assignees: ["maya"], labels: [], values: { status: "In review", next: "PR 42 is in review." } };
  const led = { status: "In review", next: "PR 42 is in review.", back: "Backlog" };
  assert.deepEqual(planRow(row, f, led, (await import("../core/project-board.mjs")).boardSettings(cfg.board)).changes.map((c) => [c.field, c.to]), [["next", "PR 42 merged; the issue waits to be closed."]]);
});
test("due: on, configured and past the pace; never while off or unnamed", () => {
  const t = Date.parse("2026-12-18T10:00:00Z");
  assert.equal(boardDue(cfg, {}, t), true);
  assert.equal(boardDue(cfg, { boardAt: "2026-12-18T09:55:00Z" }, t), false);
  assert.equal(boardDue({ ...cfg, board: { ...cfg.board, on: false } }, {}, t), false);
  assert.equal(boardDue({ ...cfg, board: { ...cfg.board, owner: "" } }, {}, t), false);
});

const FIELDS = [{ id: "F1", name: "Status", dataType: "SINGLE_SELECT", options: ["Backlog", "Ready", "In progress", "In review", "Ready for QA", "Done"].map((n, i) => ({ id: `s${i}`, name: n })) },
  { id: "F2", name: "Blocked", dataType: "SINGLE_SELECT", options: [{ id: "y", name: "Yes" }, { id: "n", name: "No" }] }, { id: "F3", name: "Next action", dataType: "TEXT" }, { id: "F4", name: "Due date", dataType: "DATE" }];
let values = { A: [{ name: "Backlog", field: { name: "Status" } }, { date: "2027-01-05", field: { name: "Due date" } }], B: [{ name: "Ready for QA", field: { name: "Status" } }] };
const mutations = [];
const gh = (args, input) => {
  const { query, variables } = JSON.parse(input);
  if (/organization\(login/.test(query)) return JSON.stringify({ data: { organization: { projectV2: { id: "P", title: "Plan", fields: { nodes: FIELDS } } } } });
  if (/pullRequest\(number/.test(query)) return JSON.stringify({ data: { repository: { p40: { state: "OPEN", isDraft: false } } } });
  if (/items\(/.test(query)) {
    const it = (id, n) => ({ id, type: "ISSUE", isArchived: false, fieldValues: { nodes: values[id] }, content: { __typename: "Issue", number: n, state: "OPEN", repository: { nameWithOwner: "acme/shop" }, assignees: { nodes: [{ login: "maya" }] }, labels: { nodes: n === 8 ? [{ name: "blocked" }] : [] }, closedByPullRequestsReferences: { nodes: [] } } });
    return JSON.stringify({ data: { node: { items: { pageInfo: { hasNextPage: false }, nodes: [it("A", 8), it("B", 9)] } } } });
  }
  if (/^mutation/.test(query)) { mutations.push(variables); return JSON.stringify({ data: {} }); }
  throw Error(`unexpected ${query}`);
};
test("a dry run writes nothing, and the board's due date reaches the build order", () => {
  assert.match(pass(cfg, { gh }), /4 change\(s\) planned, none written/);
  assert.equal(mutations.length, 0);
  assert.match(readFileSync(join(dir, "builder.log"), "utf8"), /Board dry run: 4 change\(s\)/);
  assert.deepEqual(boardCache(cfg), { "acme/shop#8": { priority: null, due: "2027-01-05", target: null } });
});
test("live: three fields on the owner's row, the person's Ready for QA left alone, capped, logged, remembered", () => {
  const live = { ...cfg, board: { ...cfg.board, dryRun: false } };
  assert.match(pass(live, { gh }), /3 write\(s\), 1 left/);
  const sent = mutations.flatMap((v) => Object.keys(v).filter((k) => /^i\d/.test(k)).map((k) => v[k]));
  assert.deepEqual([...new Set(sent)], ["A"], "the cap of 3 holds row B's sentence for the next pass");
  const log = readFileSync(join(dir, "builder.log"), "utf8");
  assert.match(log, /Board: issue 8 Status "Backlog" -> "In review" \(PR 40 is ready for review\)/);
  assert.match(log, /Board: issue 8 Blocked "Yes"/);
  const led = JSON.parse(readFileSync(join(dir, "board-state.json"), "utf8"));
  assert.equal(led.ledger.A.status, "In review");
});
test("a board without Blocked, Next action or a Done option still gets its Status, and says once what it left out", () => {
  const thin = mkdtempSync(join(tmpdir(), "pw-board-thin-"));
  writeFileSync(join(thin, "state.json"), JSON.stringify({ repo: "acme/shop", prs: { 40: { issue: 8 } } }));
  const c2 = { ...cfg, dataDir: thin, board: { ...cfg.board, dryRun: false, maxWrites: 40 } }, sentItems = [];
  const only = [{ id: "F1", name: "Status", dataType: "SINGLE_SELECT", options: ["Backlog", "In progress", "In review"].map((n, i) => ({ id: `t${i}`, name: n })) }];
  const g = (args, input) => {
    const { query, variables } = JSON.parse(input);
    if (/organization\(login/.test(query)) return JSON.stringify({ data: { organization: { projectV2: { id: "P", title: "Plan", fields: { nodes: only } } } } });
    if (/^mutation/.test(query)) { sentItems.push(...Object.keys(variables).filter((k) => /^f\d/.test(k)).map((k) => variables[k])); return JSON.stringify({ data: {} }); }
    return gh(args, input);
  };
  assert.match(pass(c2, { gh: g }), /1 write\(s\), 0 left/);
  assert.deepEqual(sentItems, ["F1"]);
  const log = readFileSync(join(thin, "builder.log"), "utf8");
  assert.match(log, /left out what the project can't take \(no blocked field; no next field\)/);
  pass(c2, { gh: g });
  assert.equal(readFileSync(join(thin, "builder.log"), "utf8").match(/left out/g).length, 1, "once, not every pass");
});
test("the panel switches the sync only once the project is named in the config file", () => {
  const conf = join(dir, "builder.config.json");
  writeFileSync(conf, JSON.stringify({ repo: "acme/shop", assignee: "maya", dataDir: dir }));
  const brain = join(import.meta.dirname ?? new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "brain.mjs");
  let out = "";
  try { execFileSync(process.execPath, [brain, "--config", conf, "set", "rule.builder.board.on", "true"], { encoding: "utf8", stdio: "pipe" }); assert.fail("should refuse"); }
  catch (e) { out = `${e.stdout}${e.stderr}`; }
  assert.match(out, /needs your project \(board\.owner, board\.number\) in the builder's config file first/);
  writeFileSync(conf, JSON.stringify({ repo: "acme/shop", assignee: "maya", dataDir: dir, board: { owner: "acme", number: 3 } }));
  assert.match(execFileSync(process.execPath, [brain, "--config", conf, "set", "rule.builder.board.on", "true"], { encoding: "utf8" }), /project board rows current: true/);
  assert.match(execFileSync(process.execPath, [brain, "--config", conf, "set", "rule.builder.board.dryRun", "false"], { encoding: "utf8" }), /Board: plan only \(dry run\): false/);
});
