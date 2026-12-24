// Replays the 23 Dec PR 3449 double run (tick-lock.mjs) with real processes and a scratch folder.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { takeLock, releaseLock, reloadState } from "./tick-lock.mjs";
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log("ok  " + name); };
const dir = mkdtempSync(join(tmpdir(), "tick-lock-")), lock = join(dir, "tick.lock"), statePath = join(dir, "state.json");
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
try {
  await t("the old way loses the job; the reload after the lock keeps it (20:08:34Z / 20:16Z)", () => {
    writeFileSync(statePath, JSON.stringify({ prs: {}, mergeJob: null }));
    const late = read(statePath);                                     // tick B reads the state at its start
    assert.equal(takeLock(lock, { settleMs: 0 }), true);              // tick A holds the lock
    const a = read(statePath); a.mergeJob = { kind: "fix", target: "3449" }; writeFileSync(statePath, JSON.stringify(a));
    releaseLock(lock);                                                // A starts fix 3449, saves and ends
    assert.equal(takeLock(lock, { settleMs: 0 }), true);              // B gets the lock a moment later
    assert.equal(late.mergeJob, null, "without the reload B would save this over A's state");
    reloadState(late, read(statePath), (s) => { s.prs ??= {}; });
    assert.equal(late.mergeJob?.target, "3449", "with the reload B sees the running job and starts no second one");
    releaseLock(lock);
  });
  await t("a live holder keeps the lock; a dead or old one does not", () => {
    writeFileSync(lock, JSON.stringify({ pid: process.pid + 0, at: Date.now() }));
    assert.equal(takeLock(lock, { pid: 999999, settleMs: 0 }), false, "this process is alive");
    writeFileSync(lock, JSON.stringify({ pid: 999999, at: Date.now() }));
    assert.equal(takeLock(lock, { settleMs: 0 }), true, "pid 999999 is not running");
    writeFileSync(lock, JSON.stringify({ pid: process.ppid, at: Date.now() - 91 * 60_000 }));
    assert.equal(takeLock(lock, { settleMs: 0 }), true, "older than 90 minutes");
    releaseLock(lock);
  });
  await t("four ticks that start at the same moment: exactly one goes on", async () => {
    writeFileSync(lock, "{}");
    const code = `import { takeLock } from ${JSON.stringify(new URL("./tick-lock.mjs", import.meta.url).href)}; const at = Number(process.argv[1]); while (Date.now() < at) {} process.stdout.write(takeLock(${JSON.stringify(lock)}) ? "won" : "left");`;
    const at = Date.now() + 1500;
    const outs = await Promise.all([0, 1, 2, 3].map(() => new Promise((res) => { let o = ""; const c = spawn(process.execPath, ["--input-type=module", "-e", code, String(at)]); c.stdout.on("data", (d) => (o += d)); c.on("close", () => res(o)); })));
    assert.equal(outs.filter((o) => o === "won").length, 1, outs.join(","));
  });
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`${n} passed`);
