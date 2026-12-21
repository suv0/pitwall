// node issue-analysis.selftest.mjs: the screen, the records, the skip rule and the checks on a model's answer.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as A from "./issue-analysis.mjs";

const TEAM = `| Person | GitHub | Owns |
| --- | --- | --- |
| Ann (the user) | ann | Billing, Shipping (everything except the Express courier, incl. gift wrap and parcel lockers), storefront app (cart and wishlist frontend) |
| Bob | bob | Media, Login and sessions; in Shipping only the Express courier |
| Cat | cat | Listing, Order, Labs |`;
const MAP = "shipping \u2192 `Shipping Module`, login and sessions \u2192 `Login Module`, labs \u2192 `Lab Module`";
const team = A.parseTeam(TEAM), map = A.parseLabelMap(MAP);
assert.deepEqual(team.map((t) => t.login), ["ann", "bob", "cat"]);
assert.deepEqual(A.areasOf(team[0].owns).except, ["express courier"]);
assert.ok(!A.areasOf(team[0].owns).keys.includes("cart"), "one word inside brackets is too broad");
assert.ok(A.areasOf(team[0].owns).keys.includes("gift wrap"));
assert.deepEqual(A.labelOwners("Shipping Module", team, map), ["ann"], "Bob's narrow courier part does not make him a Shipping owner");
assert.deepEqual(A.labelOwners("Login Module", team, map), ["bob"]);
assert.deepEqual(A.labelOwners("Frontend", team, map), [], "a word inside a longer area is not an owned label");

const R = ["o/mono", "o/docs"];
const iss = (n, x = {}) => ({ repo: "o/mono", number: n, title: "Something", body: "", labels: [], assignees: [], author: "zed", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z", url: `u${n}`, ...x });
const rows = A.screen({ me: "ann", team, labelMap: map, repos: R, mentioned: new Set(["o/mono#4"]),
  mine: { items: new Set(["o/docs#9"]), prRefs: new Map([["o/mono#6", "mono PR 50"]]) },
  issues: [iss(1, { assignees: ["ann"], labels: ["Shipping Module"] }), iss(2, { labels: ["Shipping Module"] }), iss(3, { labels: ["Shipping Module"], title: "Express courier pickups" }),
    iss(4), iss(5, { body: "see o/docs#9" }), iss(6), iss(7, { labels: ["Lab Module"] }), iss(8, { body: "the shipping step" }), iss(10, { author: "ann" })] });
const g = Object.fromEntries(rows.map((r) => [r.n, r.group]));
assert.equal(g[1], "direct"); assert.deepEqual(rows.find((r) => r.n === 1).why, ["assigned to you", "labelled Shipping Module"], "every reason is kept");
assert.equal(g[2], "module"); assert.equal(g[3], undefined, "the courier is kept out of her areas");
assert.equal(g[4], "action"); assert.equal(g[5], "aware"); assert.equal(g[6], "aware"); assert.equal(g[7], undefined, "another person's module");
assert.equal(g[8], "module"); assert.match(rows.find((r) => r.n === 8).why[0], /depends on shipping/); assert.equal(g[10], "direct");
assert.equal(rows[0].group, "direct", "sorted by group");
assert.equal(rows.find((r) => r.n === 1).key, "mono#1", "a screen row carries the key the records use");
assert.equal(A.screen({ me: "ann", team, repos: R, issues: [iss(9, { body: "ping @ann-bot" })] }).length, 0, "@ann-bot is not a mention of ann");
// A different team table gives a different screen: ownership is read, never built in.
const team2 = A.parseTeam(TEAM.replace("| Cat | cat | Listing, Order, Labs |", "| Cat | cat | Listing, Order |").replace("Billing, Shipping", "Billing, Shipping, Labs"));
assert.equal(A.screen({ me: "ann", team: team2, labelMap: map, repos: R, issues: [iss(7, { labels: ["Lab Module"] })] })[0]?.group, "module");

assert.deepEqual(A.refsIn("see o/docs#9, docs#3, #12 and https://github.com/o/mono/issues/77; other/x#5", "o/mono", R).sort(), ["o/docs#3", "o/docs#9", "o/mono#12", "o/mono#77"]);
assert.equal(A.keyOf("acme/acme-docs", 12, "acme-"), "docs#12"); assert.equal(A.keyOf("me/tool", 3, "acme-"), "tool#3"); assert.equal(A.keyOf("acme/acme-", 4, "acme-"), "acme-#4");
assert.ok(A.validKey("shop#12")); assert.ok(!A.validKey("../x#1")); assert.ok(!A.validKey("docs#0"));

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
assert.equal(A.nextLine({ blockers: [{ text: "Docs 12" }], actions: [{ text: "x" }] }), "Blocked: Docs 12");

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
  assert.deepEqual(A.queueOf({ rows: rowsQ, records: A.allRecords(dir), since: "2026-12-22T00:00:00Z", backfill: false }).map((x) => x.key), [], "backfill off: nothing new, nothing old");
  assert.equal(A.queueOf({ rows: rowsQ, records: A.allRecords(dir), since: "2026-12-22T00:00:00Z", cap: 0, batch: 10 }).length, 3, "cap 0 is no limit");
  const ord = [{ ...row, key: "mono#5", n: 5, group: "aware" }, { ...row, key: "mono#6", n: 6, group: "direct" }, { ...row, key: "mono#7", n: 7, group: "module", labels: ["Blocked"] }, { ...row, key: "mono#8", n: 8, group: "action" }];
  assert.deepEqual(A.queueOf({ rows: ord, records: [], since: "2026-12-22T00:00:00Z", batch: 4 }).map((x) => x.key), ["mono#8", "mono#7", "mono#6", "mono#5"], "action, blocked, own, areas, awareness");
  const same = [{ ...row, key: "mono#9", n: 9, group: "direct", updatedAt: "2026-12-01T00:00:00Z" }, { ...row, key: "mono#10", n: 10, group: "direct", updatedAt: "2026-12-20T00:00:00Z" }];
  assert.deepEqual(A.queueOf({ rows: same, records: [], since: "2026-12-22T00:00:00Z", batch: 2 }).map((x) => x.key), ["mono#10", "mono#9"], "newest first within a group");
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log("issue-analysis: all pass");
