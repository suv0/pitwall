import assert from "node:assert/strict";
import { test } from "node:test";
import { liveness, SLOW_AFTER_MS, STALE_AFTER_MS } from "./liveness.mjs";
import { lowerPlan, lowerPass, listOf, matches, parsePs, raiseSelf, PRIO } from "../core/background-priority.mjs";

const now = Date.parse("2026-12-20T14:00:00Z");

test("a fresh read keeps the page live with no note", () => {
  assert.deepEqual(liveness({ now, hasData: true, lastGoodAt: now - 5_000, readingSince: now - 2_000 }), { stale: null, slow: null });
});

test("one failed or long read shows the last data with a calm note, not Not live", () => {
  const failed = liveness({ now, hasData: true, lastGoodAt: now - 130_000, error: "the brain took longer than 120 s and was stopped" });
  assert.equal(failed.stale, null);
  assert.equal(failed.slow.since, new Date(now - 130_000).toISOString());
  assert.equal(failed.slow.why, "failed");
  const reading = liveness({ now, hasData: true, lastGoodAt: now - 40_000, readingSince: now - SLOW_AFTER_MS - 1 });
  assert.equal(reading.stale, null);
  assert.equal(reading.slow.why, "reading");
});

test("reads failing for several minutes make the data stale", () => {
  const r = liveness({ now, hasData: true, lastGoodAt: now - STALE_AFTER_MS, error: "boom" });
  assert.deepEqual(r, { stale: "boom", slow: null });
  const quiet = liveness({ now, hasData: true, lastGoodAt: now - STALE_AFTER_MS - 60_000, readingSince: now - 100_000 });
  assert.match(quiet.stale, /has not answered for 6 min/);
});

test("data that stopped coming is stale even with no error and no read running", () => {
  assert.match(liveness({ now, hasData: true, lastGoodAt: now - 6 * 60_000 }).stale, /has not answered for 6 min/);
});

test("with no data yet an error is reported at once", () => {
  assert.deepEqual(liveness({ now, hasData: false, error: "no data" }), { stale: "no data", slow: null });
  assert.deepEqual(liveness({ now }), { stale: null, slow: null });
});

const procs = [
  { pid: 10, ppid: 1, name: "python.exe", cmd: "C:\\py\\python.exe -m indexer mine C:\\data --all", startMs: now - 8 * 3600_000 },
  { pid: 11, ppid: 10, name: "python.exe", cmd: "python -c worker", startMs: now - 7 * 3600_000 },
  { pid: 12, ppid: 10, name: "other.exe", cmd: "reused id", startMs: now - 9 * 3600_000 },
  { pid: 20, ppid: 1, name: "node.exe", cmd: "node server/server.mjs", startMs: now - 3600_000 },
  { pid: 4, ppid: 0, name: "System", cmd: "indexer mine", startMs: now - 9 * 3600_000 },
];

test("a listed heavy job and what it started go to idle; a reused child id, system parts and others do not", () => {
  const plan = lowerPlan(procs, ["indexer mine"], (pid) => ({ 10: 0, 11: 10, 12: 0, 20: 0, 4: 0 })[pid], 1);
  assert.deepEqual(plan.map((c) => [c.pid, c.to]), [[10, PRIO.idle], [11, PRIO.idle]]);
});

test("the panel's own children are never lowered, even when a word matches them", () => {
  const own = [{ pid: 100, ppid: 1, name: "node", cmd: "node server/server.mjs", startMs: now - 3600_000 },
    { pid: 200, ppid: 100, name: "node", cmd: "node brain.mjs --json", startMs: now - 1000 },
    { pid: 300, ppid: 9, name: "node", cmd: "node other-brain.mjs --json", startMs: now - 1000 }];
  assert.deepEqual(lowerPlan(own, ["brain.mjs"], () => 0, 100).map((c) => c.pid), [300]);
});

test("nothing changes when the list is empty, too short, or the job is already idle", () => {
  assert.deepEqual(lowerPlan(procs, [], () => 0), []);
  assert.deepEqual(lowerPlan(procs, "ab", () => 0), []);
  assert.deepEqual(lowerPlan(procs, "indexer mine", () => PRIO.idle), []);
  assert.deepEqual(lowerPlan(procs, "indexer mine", () => null), []);
});

test("words come from an array or a / separated text and match either slash", () => {
  assert.deepEqual(listOf("indexer mine / backup run"), ["indexer mine", "backup run"]);
  assert.equal(matches("node C:/tools/backup/run.mjs", ["tools\\backup"]), true);
  assert.equal(matches("node other.mjs", ["tools\\backup"]), false);
});

test("the pass sets each planned priority and reports a refusal without throwing", async () => {
  const set = [];
  const done = await lowerPass("indexer mine", { list: async () => procs, get: (pid) => (pid === 11 ? 0 : 0), set: (pid, p) => { if (pid === 11) throw Object.assign(new Error("x"), { code: "EACCES" }); set.push([pid, p]); } });
  assert.deepEqual(set, [[10, PRIO.idle]]);
  assert.deepEqual(done.map((d) => [d.pid, d.ok]), [[10, true], [11, false]]);
  assert.deepEqual(await lowerPass([], { list: async () => { throw new Error("must not list"); } }), []);
});

test("ps output is read with start times", () => {
  const rows = parsePs("  10     1  3600 /usr/bin/python3 python3 -m indexer mine /data\n  11 10 5 sh sh -c x\n", now);
  assert.deepEqual(rows[0], { pid: 10, ppid: 1, startMs: now - 3600_000, name: "python3", cmd: "/usr/bin/python3 python3 -m indexer mine /data" });
  assert.equal(rows.length, 2);
});

test("raising its own priority never throws", () => {
  assert.equal(raiseSelf(0, () => { throw new Error("denied"); }), false);
  assert.equal(raiseSelf(0, () => {}), true);
});
