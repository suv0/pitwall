// Parallel builder jobs (parallel.maxJobs, default 1). Slot 0 is "checkout"; each further slot is a clone listed in
// parallel.checkouts, so two jobs never share a working tree. A job beside a running one starts only while the PC's CPU
// is at or under parallel.cpuPct and the router has room for it (a hold waits, as for any job). Pure helpers and the CPU
// reading; tick.mjs does the starting.
import { cpus } from "node:os";

export const slotsOf = (cfg) => [cfg.checkout || "", ...(cfg.parallel?.checkouts ?? []).filter(Boolean)];
export const capOf = (cfg) => Math.max(1, Math.min(slotsOf(cfg).length, Math.floor(Number(cfg.parallel?.maxJobs)) || 1));

// The slot a new job may take: the lowest one no job runs in and no pending check reserves, while fewer than the cap run.
export function freeSlot(busy, reserved, cap, count) {
  if (busy.size >= cap) return null;
  for (let i = 0; i < count; i++) if (!busy.has(i) && !reserved.has(i)) return i;
  return null;
}

// The CPU in use over a short window, in percent, or null when it can't be read. os.loadavg() is always 0 on Windows,
// so the busy share of every core's time is sampled instead.
export function cpuPct(windowMs = 400, read = cpus) {
  const total = (list) => list.reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return { all: a.all + t, idle: a.idle + c.times.idle }; }, { all: 0, idle: 0 });
  try {
    const a = total(read());
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, windowMs);
    const b = total(read()), all = b.all - a.all;
    return all > 0 ? Math.round(100 * (1 - (b.idle - a.idle) / all)) : null;
  } catch { return null; }
}
export function cpuRoom(pct, max) {
  if (pct == null) return { ok: false, why: "the PC's CPU could not be read" };
  return pct <= max ? { ok: true, why: `CPU ${pct}% (limit ${max}%)` } : { ok: false, why: `CPU ${pct}% is above ${max}%` };
}

// A running build owns its issue and the PR it opens on the way (the PR's issue, or the issue number in its branch).
export function ownedByBuild(builds, n, p = {}) {
  return builds.some((j) => String(j.target) === String(n) || Number(p.issue) === Number(j.target) || new RegExp(`(^|[-/])${Number(j.target)}(-|$)`).test(String(p.branch ?? "")));
}
