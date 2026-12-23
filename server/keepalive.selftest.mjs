import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync, utimesSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { due, keepAliveSettings, makeKeepAlive } from "./keepalive.mjs";

const now = Date.parse("2026-12-23T03:00:00Z"), MIN = 60_000;

test("a fresh heartbeat runs nothing", () => assert.equal(due({ beatAt: now - MIN, now }).go, false));
test("a heartbeat older than 3 minutes runs the watch", () => assert.equal(due({ beatAt: now - 4 * MIN, now }).go, true));
test("while the panel runs the watch, 100 s without a heartbeat runs it again", () => assert.equal(due({ beatAt: now - 110_000, now, takeover: true }).go, true));
test("switched off never runs it", () => assert.equal(due({ on: false, beatAt: 0, now }).why, "switched off"));
test("one run at a time", () => assert.equal(due({ beatAt: 0, now, childAlive: true }).why, "starting"));
test("after maxPerHour runs that wrote no heartbeat it stops trying", () => assert.equal(due({ beatAt: 0, fails: [50, 40, 30, 20].map((m) => now - m * MIN), now }).why, "failed"));
test("Start runs it past the cap", () => assert.equal(due({ beatAt: 0, fails: [4, 3, 2, 1].map((m) => now - m * MIN), now, force: true }).go, true));
test("not set up without a heartbeat and a command", () => { assert.equal(keepAliveSettings({}).on, false); assert.equal(keepAliveSettings({ keepAlive: { heartbeat: "x", start: ["node", "w.mjs"] } }).on, true); });

const harness = () => {
  const dir = mkdtempSync(join(tmpdir(), "ka-")), beat = join(dir, "beat.json");
  writeFileSync(beat, "{}");
  const setBeat = (t) => utimesSync(beat, t / 1000, t / 1000);
  const runs = [], logs = [];
  let live = 0;
  const k = makeKeepAlive({ keepAlive: { heartbeat: beat, start: ["node", "watch.mjs"] } }, { run: (c) => { runs.push(c); return ++live; }, alive: () => false, log: (m) => logs.push(m) });
  return { k, setBeat, runs, logs };
};

test("scheduler gone: the panel runs the watch every two minutes and good runs never count as failures", () => {
  const { k, setBeat, runs } = harness();
  setBeat(now - 10 * MIN);
  for (let i = 0; i < 15; i++) { const t = now + i * MIN, n = runs.length; k.tick({ now: t }); if (runs.length > n) setBeat(t + 20_000); }
  assert.equal(runs.length, 8); // ran, then every 2nd tick: a heartbeat 80 s old waits, 140 s old runs
  assert.equal(k.status().failsThisHour, 0);
  assert.equal(k.status().takeover, true);
});

test("runs that write no heartbeat stop after 4 and report it", () => {
  const { k, setBeat, runs } = harness();
  setBeat(now - 10 * MIN);
  for (let i = 0; i < 10; i++) k.tick({ now: now + i * MIN });
  assert.equal(runs.length, 4);
  assert.equal(k.status().failed, true);
});

test("the scheduler back: the panel hands back after 10 minutes", () => {
  const { k, setBeat, runs, logs } = harness();
  setBeat(now - 10 * MIN); k.tick({ now }); setBeat(now + 20_000);
  for (let i = 1; i <= 12; i++) { const t = now + i * MIN; setBeat(t - 10_000); k.tick({ now: t }); }
  assert.equal(runs.length, 1);
  assert.equal(k.status().takeover, false);
  assert.ok(logs.some((l) => l.includes("handing back")));
});

test("switched off in the brain: the tick runs nothing", () => {
  const k = makeKeepAlive({ keepAlive: { heartbeat: "missing-file", start: ["node", "w.mjs"] } }, { isOn: () => false, run: () => assert.fail("must not run") });
  assert.equal(k.tick({ now }).why, "switched off");
});
