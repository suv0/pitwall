// Pacing: spend each paid week so it ends near a goal (default 98%) at its reset. Not all on day one, and not left
// over when the week resets (unused weekly limit is lost; it does not carry over).
//
// The meter appends every reading to <data folder>/usage-history.jsonl. From the readings of the last 24 hours this
// works out, per account week:
//   budget     what is left to the goal, spread over the hours to the reset (share per hour)
//   rate       the recent spend per hour
//   projected  where the week ends at that rate
//   state      out     at the goal: start nothing new on it
//              fast    spending faster than fastAt x the budget and ahead of the even line: send work elsewhere
//              behind  would end more than behindBy under the goal: give it the work first (and the ceiling model)
//              on      on pace
// Too few readings since the last reset (under 3 hours): "on", never a guess.
//   runsOut    at the recent rate the week reaches its hard limit (100%, or a lower week cap) before it resets;
//              runsOutAt is when (epoch ms). runsOutMarginH counts it as running out that many hours early.
//
// The pace brake (brakeOf) turns a window's state into what new work on it does: spending too fast holds new reviews
// and starts builds one model down; running out holds new builds too. A builder's independent check never brakes.
//
// Pure functions; the only file access is recordReading() and readHistory().
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dataDir } from "./config.mjs";

const H = 3600_000, WEEK_H = 168;
export const PACE_DEFAULTS = { enabled: true, target: 98, fastAt: 125, behindBy: 5, liftModel: true,
  brake: true, holdReviewsWhenFast: true, holdBuildsWhenRunsOut: true, runsOutHoldsFixes: false, runsOutMarginH: 0 };
export const historyFile = () => `${dataDir()}/usage-history.jsonl`;

// One compact line per reading: { at, a: { <key>: { f, w, fr, wr } } }
export function recordReading(usage) {
  if (!usage?.at || (!usage.accounts && !usage.providers)) return;
  const a = {};
  for (const [k, v] of Object.entries({ ...usage.accounts, ...usage.providers })) if (v && !v.error) a[k] = { f: v.fiveHour ?? null, w: v.week ?? null, fr: v.fiveResets ?? null, wr: v.weekResets ?? null, at: v.at ?? v.readAt ?? usage.at };
  try { mkdirSync(dataDir(), { recursive: true }); appendFileSync(historyFile(), JSON.stringify({ at: usage.at, a }) + "\n"); } catch {}
}
export function readHistory(hours = 30, file = historyFile()) {
  const since = Date.now() - hours * H, out = [];
  let txt = ""; try { txt = readFileSync(file, "utf8"); } catch { return out; }
  for (const line of txt.slice(-400_000).split("\n")) { try { const h = JSON.parse(line); if (Date.parse(h.at) >= since) out.push(h); } catch {} }
  return out;
}

// The week's spend per hour over the last 24 h, counting only readings after the last reset. null: too few readings.
export function weekRate(hist, key, cur, now) {
  let pts = hist.map((h) => ({ t: Date.parse(h.a?.[key]?.at ?? h.at), v: h.a?.[key]?.w })).filter((p) => Number.isFinite(p.t) && typeof p.v === "number" && p.t <= now);
  pts.sort((a, b) => a.t - b.t);
  let i0 = 0; for (let i = 1; i < pts.length; i++) if (pts[i].v < pts[i - 1].v - 0.03) i0 = i;
  pts = pts.slice(i0).filter((p) => p.t >= now - 24 * H);
  if (cur && pts.length && cur.t > pts.at(-1).t && cur.v >= pts.at(-1).v - 0.03) pts.push(cur);
  const span = pts.length ? (pts.at(-1).t - pts[0].t) / H : 0;
  return span >= 3 ? Math.max(0, (pts.at(-1).v - pts[0].v) / span) : null;
}

// usage: the meter's reading; opts: { history, now, pace: config.pace, caps: { <key>: week cap 0..1 } }
export function pacePlan(usage, { history = [], now = Date.now(), pace = {}, caps = {} } = {}) {
  const p = { ...PACE_DEFAULTS, ...pace };
  if (!p.enabled || !usage?.accounts) return null;
  const target = p.target / 100, out = {};
  for (const [key, a] of Object.entries(usage.accounts)) {
    if (!a || a.error || typeof a.week !== "number" || !a.weekResets) continue;
    const hoursLeft = (a.weekResets - now) / H;
    if (hoursLeft <= 0) { out[key] = { key, state: "on", runsOut: false, runsOutAt: null, why: "the week just reset" }; continue; }
    const wall = Math.min(1, caps[key] ?? 1), goal = Math.min(target, wall), used = a.week;
    const line = Math.min(1, Math.max(0, 1 - hoursLeft / WEEK_H)) * goal;
    const budget = Math.max(0, goal - used) / Math.max(hoursLeft, 0.5);
    const rate = weekRate(history, key, { t: Date.parse(a.at ?? a.readAt ?? usage.at) || now, v: used }, now);
    const projected = Math.min(1, used + (rate ?? 0) * hoursLeft);
    let state = "on", why;
    const pc = (x) => `${Math.round(x * 100)}%`;
    if (used >= goal) { state = "out"; why = `at ${pc(used)} of its ${pc(goal)} goal`; }
    else if (rate == null) why = "too few readings since the reset to judge the pace";
    else if (rate > budget * (p.fastAt / 100) && used > line) { state = "fast"; why = `spending ${pc(rate * 24)} a day, the budget is ${pc(budget * 24)} a day`; }
    else if (projected < goal - p.behindBy / 100) { state = "behind"; why = `at this rate about ${pc(goal - projected)} expires unused`; }
    else why = `on pace for about ${pc(Math.min(projected, goal))}`;
    const runsOutAt = rate > 0 ? (used >= wall ? now : Math.round(now + ((wall - used) / rate) * H)) : used >= wall ? now : null;
    const runsOut = runsOutAt != null && runsOutAt < a.weekResets - (Number(p.runsOutMarginH) || 0) * H;
    out[key] = { key, state, used, goal, line: +line.toFixed(3), perHour: rate, budgetPerHour: +budget.toFixed(5), projected: +projected.toFixed(3), expires: +Math.max(0, goal - projected).toFixed(3), hoursLeft: Math.round(hoursLeft), resetsAt: a.weekResets, runsOut, runsOutAt, why };
  }
  return out;
}
// Lower = should get the work first.
export const SLOWNESS = { behind: 0, on: 1, fast: 2, out: 3 };

// The kinds of work the brake acts on. Merges, quick legwork and a builder's independent check never brake: the check
// finishes work that was already paid for.
export const BRAKE_KINDS = ["review", "build", "fix", "finish"];
const stamp = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
// w: one window of pacePlan(); pace: the pace settings (PACE_DEFAULTS merged with config.pace).
// { hold, stepDown, why, waitUntil }: hold = do not start it on this provider now (queued, never dropped; checked again
// at waitUntil at the latest); stepDown = start it one model lower. buildFirst = an issue someone put first: never held.
// runAnyway = a person pressed Run anyway on this one job: the brake does not act on it at all. Usage limits,
// caps and the reserve still apply in the router. A hold also says which provider, its state and when it runs out
// (`brake`), so a panel can word the reason itself instead of parsing `why`.
export function brakeOf(w, kind, { pace = {}, buildFirst = false, check = false, runAnyway = false, now = Date.now(), name } = {}) {
  const p = { ...PACE_DEFAULTS, ...pace };
  const none = { hold: false, stepDown: false, why: null, waitUntil: null };
  if (!w || !p.enabled || !p.brake || check || runAnyway || !BRAKE_KINDS.includes(kind) || w.state === "out") return none;
  const fast = w.state === "fast", runsOut = Boolean(w.runsOut);
  if (!fast && !runsOut) return none;
  const label = `${name ?? w.key} ${runsOut ? `would run out ${stamp(w.runsOutAt)}, before its reset` : "is spending too fast"}`;
  const waitUntil = Math.min(Number.isFinite(w.resetsAt) ? w.resetsAt : Infinity, now + 30 * 60_000);
  const brake = { provider: w.key, label: name ?? w.key, state: runsOut ? "runsOut" : "fast", runsOutAt: runsOut ? w.runsOutAt ?? null : null, resetsAt: Number.isFinite(w.resetsAt) ? w.resetsAt : null };
  if (kind === "review") return p.holdReviewsWhenFast ? { ...none, hold: true, waitUntil, brake, why: `pace brake: ${label}; reviews wait, builds go first` } : none;
  if (runsOut && p.holdBuildsWhenRunsOut && (kind === "build" || p.runsOutHoldsFixes) && !buildFirst)
    return { ...none, hold: true, waitUntil, brake, why: `pace brake: ${label}; new ${kind === "build" ? "builds" : "jobs"} wait (issues put first still start)` };
  return { ...none, stepDown: true, why: `pace brake: ${label}; the ${kind} starts one model down` };
}
// Who goes first when work competes for room: critical work, then fixes, finishes and merges on open PRs, then new
// builds, then reviews (builds before reviews). Lower = first.
export const priorityOf = (kind, size) => (size === "critical" ? 1 : ["fix", "finish", "merge", "check"].includes(kind) ? 2 : kind === "build" ? 3 : kind === "review" ? 4 : 5);
