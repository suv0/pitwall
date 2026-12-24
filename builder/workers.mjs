// Parallel builder jobs (parallel.maxJobs, default 1). Slot 0 is "checkout"; each further slot is a clone listed in
// parallel.checkouts, so two jobs never share a working tree. A job beside a running one starts only while the PC's CPU
// is at or under parallel.cpuPct and the router has room for it (a hold waits, as for any job). Pure helpers and the CPU
// reading; tick.mjs does the starting.
import { cpus } from "node:os";

export const slotsOf = (cfg) => [cfg.checkout || "", ...(cfg.parallel?.checkouts ?? []).filter(Boolean)];
// Merge lane (parallel.mergeLane.checkout, off when unset): one more checkout, outside maxJobs, only for PRs someone you
// trust approved. It aligns them (review notes, threads, red checks, conflicts) so an approved PR never waits behind
// builds; the merge itself keeps the merge gate. Its slot index comes after every parallel checkout.
// The lane clone keeps its slot while the lane is paused, so a check queued on it still finds its commits there.
export const laneCheckoutOf = (cfg) => String(cfg.parallel?.mergeLane?.checkout ?? "").trim();
export const laneSlotOf = (cfg) => (laneCheckoutOf(cfg) ? slotsOf(cfg).length : null);
export const laneOnOf = (cfg) => cfg.parallel?.mergeLane?.enabled === true && !!laneCheckoutOf(cfg);
export const capOf = (cfg) => Math.max(1, Math.min(slotsOf(cfg).length, Math.floor(Number(cfg.parallel?.maxJobs)) || 1));

// The slot a new job may take: the lowest one no job runs in and no pending check reserves, while fewer than the cap run.
export function freeSlot(busy, reserved, cap, count) {
  if (busy.size >= cap) return null;
  for (let i = 0; i < count; i++) if (!busy.has(i) && !reserved.has(i)) return i;
  return null;
}

// parallel.fillSlots: after a start, is another of the parallel slots still free for one more check? The lane is outside.
export const fillAfterStart = (cfg, busy, reserved, started, lane, cap, count) =>
  cfg.parallel?.fillSlots === true && freeSlot(new Set([...busy, started].filter((s) => s !== lane)), reserved, cap, count) != null;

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

// Has someone who counts approved, as each reviewer's last say (their later DISMISSED or CHANGES_REQUESTED cancels it)?
export function approvedByOthers(reviews, isOther) {
  const last = new Map();
  for (const r of reviews ?? []) if (r?.author?.login && isOther(r.author) && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state)) last.set(r.author.login, r.state);
  return [...last.values()].includes("APPROVED");
}
// May the merge lane take this job? f = { on, busy, approved, blocked, held }. Fixes only: merges run without a slot.
export function mergeLaneTakes(need, f = {}) {
  if (!f.on) return { ok: false, why: "merge lane off" };
  if (need?.kind !== "fix" || need.unstick || need.chosen) return { ok: false, why: "only plain fixes of approved PRs" };
  if (!f.approved) return { ok: false, why: "not approved by someone who counts" };
  if (f.blocked) return { ok: false, why: "labelled blocked" };
  if (f.held) return { ok: false, why: "held" };
  if (f.busy) return { ok: false, why: "the merge lane is busy" };
  return { ok: true, why: "approved: align it in the merge lane" };
}
