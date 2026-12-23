import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync, utimesSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { due, keepAliveSettings, makeKeepAlive } from "./keepalive.mjs";

const now = Date.parse("2026-12-23T03:00:00Z"), MIN = 60_000;

test("a fresh heartbeat starts nothing", () => assert.equal(due({ beatAt: now - MIN, now }).go, false));
test("a stale heartbeat starts the watch", () => assert.equal(due({ beatAt: now - 6 * MIN, now }).go, true));
test("switched off never starts", () => assert.equal(due({ on: false, beatAt: 0, now }).why, "switched off"));
test("one start, then it waits a full stale window", () => assert.equal(due({ beatAt: 0, starts: [now - 2 * MIN], now }).why, "starting"));
test("at most maxPerHour starts an hour", () => assert.equal(due({ beatAt: 0, starts: [50, 40, 30, 20].map((m) => now - m * MIN), now }).why, "failed"));
test("Start forces past the cap", () => assert.equal(due({ beatAt: 0, starts: [50, 40, 30, 6].map((m) => now - m * MIN), now, force: true }).go, true));
test("not set up without a heartbeat and a command", () => { assert.equal(keepAliveSettings({}).on, false); assert.equal(keepAliveSettings({ keepAlive: { heartbeat: "x", start: ["node", "w.mjs"] } }).on, true); });

test("the tick starts once, then waits, then reports a failure after the cap", () => {
  const dir = mkdtempSync(join(tmpdir(), "ka-")), beat = join(dir, "beat.json");
  writeFileSync(beat, "{}"); const old = (now - 10 * MIN) / 1000; utimesSync(beat, old, old);
  const runs = [], logs = [];
  const k = makeKeepAlive({ keepAlive: { heartbeat: beat, start: ["node", "watch.mjs"] } }, { run: (c) => runs.push(c), log: (m) => logs.push(m) });
  assert.equal(k.tick({ now }).go, true);
  assert.equal(k.tick({ now: now + MIN }).go, false);
  for (let i = 1; i < 4; i++) k.tick({ now: now + i * 6 * MIN });
  assert.equal(runs.length, 4);
  assert.equal(k.tick({ now: now + 30 * MIN }).why, "failed");
  assert.equal(k.status().failed, true);
  const fresh = (now + 31 * MIN) / 1000; utimesSync(beat, fresh, fresh);
  assert.equal(k.tick({ now: now + 31 * MIN }).why, "running");
  assert.equal(k.status().failed, false);
});

test("switched off in the brain: the tick does nothing", () => {
  const k = makeKeepAlive({ keepAlive: { heartbeat: "missing-file", start: ["node", "w.mjs"] } }, { isOn: () => false, run: () => assert.fail("must not start") });
  assert.equal(k.tick({ now }).why, "switched off");
});
