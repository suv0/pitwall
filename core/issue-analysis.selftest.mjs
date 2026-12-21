// node issue-analysis.selftest.mjs: the screen, the records, the skip rule and the checks on a model's answer.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as A from "./issue-analysis.mjs";

const TEAM = `| Person | GitHub | Owns |
| --- | --- | --- |
| Ann (the user) | ann | Billing, Payments (everything except the PayPal integration, incl. Tap card and bank rails), marketplace app (buyer and dealer frontend) |
| Bob | bob | Media, Login and sessions; in Payments only the PayPal integration |
| Cat | cat | Listing, Order, Labs |`;
const MAP = "payments \u2192 `Payment Module`, login and sessions \u2192 `Login Module`, labs \u2192 `Lab Module`";
const team = A.parseTeam(TEAM), map = A.parseLabelMap(MAP);
assert.deepEqual(team.map((t) => t.login), ["ann", "bob", "cat"]);
assert.deepEqual(A.areasOf(team[0].owns).except, ["paypal"]);
assert.ok(!A.areasOf(team[0].owns).keys.includes("buyer"), "one word inside brackets is too broad");
assert.ok(A.areasOf(team[0].owns).keys.includes("tap card"));
assert.deepEqual(A.labelOwners("Payment Module", team, map), ["ann"], "Bob's narrow PayPal part does not make him a Payments owner");
assert.deepEqual(A.labelOwners("Login Module", team, map), ["bob"]);
assert.deepEqual(A.labelOwners("Frontend", team, map), [], "a word inside a longer area is not an owned label");

const R = ["o/mono", "o/docs"];
const iss = (n, x = {}) => ({ repo: "o/mono", number: n, title: "Something", body: "", labels: [], assignees: [], author: "zed", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z", url: `u${n}`, ...x });
const rows = A.screen({ me: "ann", team, labelMap: map, repos: R, mentioned: new Set(["o/mono#4"]),
  mine: { items: new Set(["o/docs#9"]), prRefs: new Map([["o/mono#6", "mono PR 50"]]) },
  issues: [iss(1, { assignees: ["ann"], labels: ["Payment Module"] }), iss(2, { labels: ["Payment Module"] }), iss(3, { labels: ["Payment Module"], title: "PayPal refunds" }),
    iss(4), iss(5, { body: "see o/docs#9" }), iss(6), iss(7, { labels: ["Lab Module"] }), iss(8, { body: "the payments step" }), iss(10, { author: "ann" })] });
const g = Object.fromEntries(rows.map((r) => [r.n, r.group]));
assert.equal(g[1], "direct"); assert.deepEqual(rows.find((r) => r.n === 1).why, ["assigned to you", "labelled Payment Module"], "every reason is kept");
assert.equal(g[2], "module"); assert.equal(g[3], undefined, "PayPal is kept out of her areas");
assert.equal(g[4], "action"); assert.equal(g[5], "aware"); assert.equal(g[6], "aware"); assert.equal(g[7], undefined, "another person's module");
assert.equal(g[8], "module"); assert.match(rows.find((r) => r.n === 8).why[0], /depends on payments/); assert.equal(g[10], "direct");
assert.equal(rows[0].group, "direct", "sorted by group");
// A different team table gives a different screen: ownership is read, never built in.
const team2 = A.parseTeam(TEAM.replace("| Cat | cat | Listing, Order, Labs |", "| Cat | cat | Listing, Order |").replace("Billing, Payments", "Billing, Payments, Labs"));
assert.equal(A.screen({ me: "ann", team: team2, labelMap: map, repos: R, issues: [iss(7, { labels: ["Lab Module"] })] })[0]?.group, "module");

assert.deepEqual(A.refsIn("see o/docs#9, docs#3, #12 and https://github.com/o/mono/issues/77; other/x#5", "o/mono", R).sort(), ["o/docs#3", "o/docs#9", "o/mono#12", "o/mono#77"]);
assert.equal(A.keyOf("acme/acme-docs", 12, "acme-"), "docs#12"); assert.equal(A.keyOf("me/tool", 3, "acme-"), "tool#3"); assert.equal(A.keyOf("acme/acme-", 4, "acme-"), "acme-#4");
assert.ok(A.validKey("monorepo#3098")); assert.ok(!A.validKey("../x#1")); assert.ok(!A.validKey("docs#0"));

// The skip rule: docs or code moving alone never re-runs an issue.
const rec = { current: { inputs: { issueUpdatedAt: "a", linked: "x:o", docsSha: "1", codeSha: "1" } } };
assert.equal(A.needsRun(null, {}), "never analysed");
assert.equal(A.needsRun(rec, { issueUpdatedAt: "a", linked: "x:o" }), null);
assert.equal(A.needsRun(rec, { issueUpdatedAt: "b", linked: "x:o" }), "the issue changed");
assert.equal(A.needsRun(rec, { issueUpdatedAt: "a", linked: "x:c" }), "something it links changed");
assert.equal(A.needsRun(rec, { issueUpdatedAt: "a", linked: "x:o" }, { quotedChanged: true }), "a file it quoted changed");
assert.equal(A.needsRun(rec, { issueUpdatedAt: "a" }, { asked: true }), "you asked for it");

// The answer: money is never technical only, no proven quote is unclear, junk is no analysis.
const base = { summary: "s", findings: ["f"], actions: [{ text: "Add the route", who: "ann" }], class: "technical", classWhy: "w", sources: [{ quote: "a long enough quote", file: "a.md" }] };
assert.equal(A.shapeAnalysis(base, { stands: () => true }).class, "technical");
assert.equal(A.shapeAnalysis(base, { stands: () => false }).class, "unclear");
assert.equal(A.shapeAnalysis({ ...base, actions: [{ text: "Send the refund" }] }, { stands: () => true }).class, "high-risk");
assert.equal(A.shapeAnalysis({ ...base, class: "weird" }, { stands: () => true }).class, "unclear");
assert.equal(A.shapeAnalysis({ findings: [] }), null); assert.equal(A.shapeAnalysis(null), null);
assert.equal(A.nextLine({ blockers: [{ text: "Docs 465" }], actions: [{ text: "x" }] }), "Blocked: Docs 465");

// Records keep history with the reason; the queue order and the backfill cap.
const dir = mkdtempSync(join(tmpdir(), "ia-"));
try {
  const row = { key: "mono#1", repo: "o/mono", n: 1, title: "t", url: "u", group: "direct", why: ["assigned to you"], createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z" };
  A.saveAnalysis(dir, row, { at: "2026-12-21T00:00:00Z", class: "technical", summary: "one", inputs: { issueUpdatedAt: row.updatedAt } }, "backfill");
  const r2 = A.saveAnalysis(dir, row, { at: "2026-12-21T01:00:00Z", class: "unclear", summary: "two", inputs: { issueUpdatedAt: row.updatedAt } }, "you asked for it");
  assert.equal(r2.current.summary, "two"); assert.equal(r2.history.length, 1); assert.equal(r2.history[0].reason, "backfill");
  assert.equal(A.allRecords(dir).length, 1); assert.equal(A.backfillCount(A.allRecords(dir)), 1, "a redone backfill still counts once");
  const rowsQ = [row, { ...row, key: "mono#2", n: 2, createdAt: "2026-12-21T05:00:00Z" }, { ...row, key: "mono#3", n: 3 }, { ...row, key: "mono#4", n: 4 }];
  const q = A.queueOf({ rows: rowsQ, records: A.allRecords(dir), asked: ["mono#1"], since: "2026-12-21T00:00:00Z", cap: 2, batch: 5, backfilled: 1 });
  assert.deepEqual(q.map((x) => [x.key, x.reason]), [["mono#1", "you asked for it"], ["mono#2", "a new issue"], ["mono#3", "backfill"]], "cap 2 with 1 done leaves room for one");
  assert.deepEqual(A.queueOf({ rows: rowsQ, records: A.allRecords(dir), since: "2026-12-22T00:00:00Z", cap: 0 }).map((x) => x.key), [], "cap 0: no backfill, nothing new");
} finally { rmSync(dir, { recursive: true, force: true }); }

// The runner never writes to GitHub: no mutation, no write method, no issue or PR write command.
const runner = join(import.meta.dirname, "analysis.mjs");
if (existsSync(runner)) {
  const src = readFileSync(runner, "utf8");
  assert.ok(!/\bmutation\b/.test(src), "no GraphQL mutation");
  assert.ok(!/["'](POST|PATCH|PUT|DELETE)["']/.test(src), "no write method");
  assert.ok(!/["'](comment|edit|close|reopen|create|delete|lock|transfer|pin|develop)["']/.test(src), "no gh issue or pr write command");
  assert.ok(!/--add-label|--remove-label|--add-assignee|addLabels|removeLabels/.test(src), "never touches labels or assignees");
}
console.log("issue-analysis: all pass");
