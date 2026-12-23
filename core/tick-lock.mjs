// core/tick-lock.mjs: one builder or reviewer tick at a time, and that tick works on the state as it is once it holds the lock.
// PR 3449 ran twice at once in autobuild4 on 23 Dec: a tick read state.json at its start, waited behind the previous tick,
// took the lock when it ended and saved its old copy over the new one, so the merge-lane job just started was lost and the
// next tick started the same fix again. builder/tick.mjs and reviewer/tick.mjs take the lock with takeLock() and then read the state again.
import { readFileSync, writeFileSync } from "node:fs";
const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return d; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
// true = this process holds the lock. A live holder keeps it up to holdMs. Two ticks that saw a free lock at the same
// moment both write it; after settleMs only the last writer still finds its own pid, the other leaves.
export function takeLock(lock, { pid = process.pid, now = Date.now(), holdMs = 90 * 60_000, settleMs = Number(process.env.PITWALL_TICK_SETTLE_MS ?? 400) } = {}) {
  const l = readJson(lock, null);
  if (l?.pid && l.pid !== pid && alive(l.pid) && now - (l.at ?? 0) < holdMs) return false;
  writeFileSync(lock, JSON.stringify({ pid, at: now }));
  if (settleMs > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, settleMs);
  return readJson(lock, {}).pid === pid;
}
export function releaseLock(lock, pid = process.pid) { try { if (readJson(lock, {}).pid === pid) writeFileSync(lock, "{}"); } catch {} }
// Put the state on disk now into the object every part of the tick already holds.
export function reloadState(target, fresh, defaults = () => {}) {
  if (!fresh || typeof fresh !== "object") return false;
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, fresh); defaults(target);
  return true;
}
