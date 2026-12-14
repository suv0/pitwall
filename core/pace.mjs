// Pacing, the run-out warning and the two usage modes.
//
// Usage mode (Settings > Usage and pacing, allowance.mode):
//   free    "Run free" (the default): nothing is slowed or held by pace. Jobs run until a provider is truly out (its
//           week or 5 hour window at 100%, or a cap you set), and then go to another provider with room. When a week
//           would run out more than a day before its reset at the recent rate, the panel warns (runOut below) and
//           offers Pause all, Pause reviews, Focus and Make it last until reset.
//   spread  "Make it last until reset": the daily allowance below decides what new work may start.
//
// Pacing: spend each paid week so it ends near a goal (default 98%) at its reset. Not all on day one, and not left
// over when the week resets (unused weekly limit is lost; it does not carry over).
//
// The meter appends every reading to <data folder>/usage-history.jsonl. From the recent readings this works out, per
// account week:
//   budget     what is left to the goal, spread over the hours to the reset (share per hour)
//   rate       the recent spend per hour (the last 24 hours, but never before the allowance was switched on, so a burst
//              from before it does not count)
//   projected  where the week ends at that rate
//   state      out     at the goal: start nothing new on it (on its last day the goal is the whole week)
//              fast    spending faster than fastAt x the budget and ahead of the even line
//              behind  would end more than behindBy under the goal: give it the work first (and the ceiling model)
//              on      on pace
//   runsOut    a warning only: at the recent rate the week reaches its hard limit before it resets (runsOutAt);
//              earlyH = how many hours before its reset, and early = more than a day early (the panel's warning).
//
// The daily allowance (allowanceOf, allowanceGate), in "spread" mode only, decides what new work may start. Per provider and per day (your
// time zone's midnight to midnight):
//   share      the room left at the start of the day (minus "Keep for my own chats" on your own account), divided
//              by the days left to its reset. Unspent room rolls forward: tomorrow's share is worked out again.
//   limit      share x (1 + "Spend ahead" days): a busy day may use more, up to that. On the last day before its
//              reset the whole room is spendable, so nothing is left unused.
//   left       limit minus what was spent today. A job starts while its forecast cost fits in what is left.
// Order: critical work, then fixes, finishes and merges (they never wait for the allowance unless "Fixes wait too"
// is on), then new builds (issues put first never wait), then reviews (with "Builds before reviews" a review leaves
// the cost of one build in the allowance). A provider whose allowance is used takes no new work; the router gives
// the job to another provider with allowance left. 5 hour windows are separate: any 5 hour window with room is used.
//
// Pure functions; the only file access is recordReading(), readHistory() and the baseline and reset files.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { dataDir } from "./config.mjs";

const H = 3600_000, WEEK_H = 168, DAY = 24 * H;
export const PACE_DEFAULTS = { enabled: true, target: 98, fastAt: 125, behindBy: 5, liftModel: true };
// The panel's Settings > Usage and pacing (core/usage-settings.mjs) can change mode, aheadDays, keepForChatsPct and
// fixesWait. chat: the provider ids your own chats use (default: the reserve account, else the first account).
// timeZone: an IANA name for the day boundary (default: this computer's time zone).
export const ALLOWANCE_DEFAULTS = { mode: "free", aheadDays: 2, keepForChatsPct: 0, fixesWait: false };
export const spreading = (s) => (s?.mode ?? ALLOWANCE_DEFAULTS.mode) === "spread";
// A week counts as running out early when, at the recent rate, it hits its limit more than this before its reset.
export const EARLY_H = 24;
// A job's forecast cost as a share of a week, measured on Opus jobs (14 Dec 2026: list price per run from 829 runs,
// and about $12 of API-equivalent spend per 1% of a Claude Max week). config.allowance.costs overrides it per
// "kind" or "kind|size".
export const JOB_WEEK_COST = { build: 0.005, finish: 0.005, fix: 0.001, review: 0.0016, "review|light": 0.0012, "review|critical": 0.0031, "review|screens": 0.0024, merge: 0.0002 };
export const jobWeekCost = (kind, size, costs = {}) => { const t = { ...JOB_WEEK_COST, ...costs }; return t[`${kind}|${size}`] ?? t[kind] ?? 0.002; };
export const historyFile = () => `${dataDir()}/usage-history.jsonl`;
export const baselineFile = () => `${dataDir()}/allowance-state.json`;
export const resetsFile = () => `${dataDir()}/unused-at-reset.json`;
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const writeJson = (f, v) => { try { mkdirSync(dataDir(), { recursive: true }); writeFileSync(f + ".tmp", JSON.stringify(v, null, 1)); renameSync(f + ".tmp", f); } catch {} };

// One compact line per reading: { at, a: { <key>: { f, w, fr, wr } } }. A week that dropped since the last reading
// reset: what was left unused is kept in unused-at-reset.json (the history file is read in part, so it is kept here).
export function recordReading(usage) {
  if (!usage?.at || (!usage.accounts && !usage.providers)) return;
  const a = {};
  for (const [k, v] of Object.entries({ ...usage.accounts, ...usage.providers })) if (v && !v.error) a[k] = { f: v.fiveHour ?? null, w: v.week ?? null, fr: v.fiveResets ?? null, wr: v.weekResets ?? null, at: v.at ?? v.readAt ?? usage.at };
  try {
    const last = readHistory(48).at(-1);
    const seen = noteResets(last?.a ?? {}, a, readJson(resetsFile(), {}), usage.at);
    if (seen) writeJson(resetsFile(), seen);
  } catch {}
  try { mkdirSync(dataDir(), { recursive: true }); appendFileSync(historyFile(), JSON.stringify({ at: usage.at, a }) + "\n"); } catch {}
}
// prev, next: { <key>: { w } }; saved: { <key>: { at, unused, used } }. Returns the new saved object, or null if no week reset.
export function noteResets(prev, next, saved = {}, at = new Date().toISOString()) {
  let changed = false; const out = { ...saved };
  for (const [k, v] of Object.entries(next)) {
    const was = prev?.[k]?.w;
    if (typeof was === "number" && typeof v?.w === "number" && v.w < was - 0.03) { out[k] = { at, used: was, unused: +Math.max(0, 1 - was).toFixed(3) }; changed = true; }
  }
  return changed ? out : null;
}
export const unusedAtReset = () => readJson(resetsFile(), {});
export function readHistory(hours = 30, file = historyFile()) {
  const since = Date.now() - hours * H, out = [];
  let txt = ""; try { txt = readFileSync(file, "utf8"); } catch { return out; }
  for (const line of txt.slice(-400_000).split("\n")) { try { const h = JSON.parse(line); if (Date.parse(h.at) >= since) out.push(h); } catch {} }
  return out;
}

// The week's spend per hour over the last 6 h (never before `since`), counting only readings after the last reset.
// When the readings in those 6 h span under 3 h, the last reading before them joins, so a quiet spell is judged by
// what happens now, not by a burst a day ago, and a thin history still gets a slope. null: too few readings.
export function weekRate(hist, key, cur, now, since = 0) {
  let pts = points(hist, key, now);
  let i0 = 0; for (let i = 1; i < pts.length; i++) if (pts[i].v < pts[i - 1].v - 0.03) i0 = i;
  const all = pts.slice(i0).filter((p) => p.t >= since), from = now - 6 * H, inside = all.filter((p) => p.t >= from), before = all.filter((p) => p.t < from).at(-1);
  pts = inside.length && (inside.at(-1).t - inside[0].t) / H >= 3 ? inside : before ? [before, ...inside] : inside;
  if (cur && pts.length && cur.t > pts.at(-1).t && cur.v >= pts.at(-1).v - 0.03) pts.push(cur);
  const span = pts.length ? (pts.at(-1).t - pts[0].t) / H : 0;
  return span >= 3 ? Math.max(0, (pts.at(-1).v - pts[0].v) / span) : null;
}
const points = (hist, key, now = Infinity) => hist.map((h) => ({ t: Date.parse(h.a?.[key]?.at ?? h.at), v: h.a?.[key]?.w })).filter((p) => Number.isFinite(p.t) && typeof p.v === "number" && p.t <= now).sort((a, b) => a.t - b.t);

// ---- days in your time zone ----
function offsetMs(t, tz) {
  if (!tz) return -new Date(t).getTimezoneOffset() * 60_000;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
export const dayStartOf = (t, tz) => { const off = offsetMs(t, tz); return Math.floor((t + off) / DAY) * DAY - off; };
export const nextDayOf = (t, tz) => dayStartOf(dayStartOf(t, tz) + DAY + 3 * H, tz);
export const clockOf = (t, tz) => new Intl.DateTimeFormat("en-GB", { ...(tz ? { timeZone: tz } : {}), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);

// The week use at time t: the last reading at or before t since the week began, else the first one after t.
export function usedAt(pts, t, weekStart) {
  const inWeek = pts.filter((p) => p.t >= weekStart);
  let before = null; for (const p of inWeek) if (p.t <= t) before = p;
  return before ? before.v : inWeek.find((p) => p.t > t)?.v ?? null;
}

// The allowance of one provider week now. win: { key, used, resetsAt, cap }. baseline: { at, used } = the use when the
// allowance was switched on: spend before that is not counted against that day (it already lowered the room).
export function allowanceOf(win, { points: pts = [], now = Date.now(), settings = {}, baseline = null, chat = false, timeZone, weekMs = 7 * DAY } = {}) {
  const s = { ...ALLOWANCE_DEFAULTS, ...settings };
  if (!win || typeof win.used !== "number" || !Number.isFinite(win.resetsAt) || win.resetsAt <= now) return null;
  const weekStart = win.resetsAt - weekMs, dayStart = dayStartOf(now, timeZone), dayEnd = nextDayOf(now, timeZone);
  const b = baseline && Number.isFinite(baseline.at) && baseline.at > dayStart && baseline.at > weekStart && baseline.at <= now && typeof baseline.used === "number" ? baseline : null;
  const from = Math.max(dayStart, weekStart, b ? b.at : -Infinity);
  let start = b && from === b.at ? b.used : from === weekStart ? 0 : usedAt(pts, from, weekStart);
  start = Math.min(start ?? win.used, win.used);
  const wall = Math.min(1, win.cap ?? 1), reserve = chat ? Math.max(0, Math.min(wall, (Number(s.keepForChatsPct) || 0) / 100)) : 0;
  const room0 = Math.max(0, wall - reserve - start), days0 = (win.resetsAt - from) / DAY;
  const lastDay = win.resetsAt <= dayEnd;
  const share = lastDay || days0 <= 1 ? room0 : room0 / days0;
  const limit = lastDay ? room0 : Math.min(room0, share * (1 + Math.max(0, Number(s.aheadDays) || 0)));
  const spent = Math.max(0, win.used - start);
  const left = Math.max(0, Math.min(limit - spent, wall - reserve - win.used));
  const r = (x) => +x.toFixed(4);
  return { key: win.key, used: win.used, reserve: r(reserve), room: r(Math.max(0, wall - reserve - win.used)), share: r(share), limit: r(limit), ahead: r(Math.max(0, limit - share)),
    spent: r(spent), left: r(left), lastDay, since: b && from === b.at ? "on" : from === weekStart ? "reset" : "day", from, nextAt: Math.min(dayEnd, win.resetsAt), resetsAt: win.resetsAt, daysLeft: +((win.resetsAt - now) / DAY).toFixed(2) };
}

// Should a job of this kind start on this provider now? Same shape as the pace brake it replaced (2.26.0), so routers keep working:
// { hold, stepDown, why, waitUntil, brake }. brake = { provider, label, state: "allowance", left, limit, spent, nextAt,
// resetsAt, forBuilds } so a panel words the reason itself. cost: the job's forecast share of the week; buildCost: what
// a review leaves for builds; running: the forecast of jobs already running on it.
export const ALLOWANCE_KINDS = ["review", "build", "fix", "finish"];
const pct = (x) => `${(x * 100).toFixed(x > 0 && x < 0.1 ? 1 : 0)}%`;
export function allowanceGate(a, kind, { cost = 0, buildCost = 0, running = 0, settings = {}, buildsFirst = true, buildFirst = false, check = false, runAnyway = false, name, now = Date.now(), timeZone } = {}) {
  const s = { ...ALLOWANCE_DEFAULTS, ...settings };
  const none = { hold: false, stepDown: false, why: null, waitUntil: null };
  if (!a || !spreading(s) || check || runAnyway || !ALLOWANCE_KINDS.includes(kind)) return none;
  if (kind === "build" && buildFirst) return none;
  if ((kind === "fix" || kind === "finish") && !s.fixesWait) return none;
  const keep = kind === "review" && buildsFirst ? buildCost : 0;
  // A job bigger than a whole day's share still starts as the day's first job, or that provider would never run it.
  const firstOfDay = a.spent < 0.001 && running <= 0 && a.left > 0 && kind !== "review";
  if (a.left >= cost + keep + running || firstOfDay) return none;
  const label = name ?? a.key, used = a.left < cost + running, kept = a.room != null && a.room <= 0 && a.reserve > 0;
  const nextAt = kept ? a.resetsAt : a.nextAt, at = clockOf(nextAt, timeZone);
  const brake = { provider: a.key, label, state: kept ? "reserve" : "allowance", left: a.left, limit: a.limit, spent: a.spent, reserve: a.reserve ?? 0, nextAt, resetsAt: a.resetsAt, forBuilds: !used };
  const why = kept ? `allowance: ${label} is down to the ${pct(a.reserve)} kept for your own chats; jobs use it again after its reset`
    : used ? `allowance: today's allowance on ${label} is used (${pct(a.spent)} of ${pct(a.limit)}); next share at ${at}`
    : `allowance: ${label} keeps its last ${pct(a.left)} of today's allowance for builds (builds before reviews); next share at ${at}`;
  return { ...none, hold: true, waitUntil: Math.min(nextAt, now + 30 * 60_000), brake, why };
}
// The older name: routers call brakeOf(window, kind, opts). window.allowance comes from pacePlan.
export function brakeOf(w, kind, { allowance = {}, size, buildFirst = false, check = false, runAnyway = false, running = 0, buildsFirst = true, now = Date.now(), name } = {}) {
  const set = { ...ALLOWANCE_DEFAULTS, ...allowance };
  return allowanceGate(w?.allowance, kind, { cost: jobWeekCost(kind, size, set.costs), buildCost: jobWeekCost("build", size === "critical" ? "critical" : undefined, set.costs), running,
    settings: set, buildsFirst, buildFirst, check, runAnyway, name, now, timeZone: set.timeZone });
}

// The baseline: when the allowance was switched on, and each provider's use then. Written once per switch-on.
export function allowanceBaseline(readings, { on = true, now = Date.now(), file = baselineFile() } = {}) {
  const saved = readJson(file, null);
  if (!on) { if (saved?.on) writeJson(file, { on: false, at: now }); return null; }
  if (saved?.on && Number.isFinite(saved.at)) {
    // a provider seen for the first time joins with its use now
    const add = Object.entries(readings ?? {}).filter(([k, v]) => typeof v === "number" && typeof saved.used?.[k] !== "number");
    if (!add.length) return saved;
    const next = { ...saved, used: { ...saved.used, ...Object.fromEntries(add) }, joined: { ...saved.joined, ...Object.fromEntries(add.map(([k]) => [k, now])) } };
    writeJson(file, next); return next;
  }
  const next = { on: true, at: now, used: Object.fromEntries(Object.entries(readings ?? {}).filter(([, v]) => typeof v === "number")) };
  writeJson(file, next); return next;
}
// The allowance settings a router passes to pacePlan: config.allowance plus the chat accounts and the baseline. persist:
// false (tests, previews) never writes the baseline file; config.allowance.baseline (even null) wins over the file.
export function allowanceSettings(cfg, readings, { now = Date.now(), firstKey, persist = true } = {}) {
  const al = { ...ALLOWANCE_DEFAULTS, ...(cfg?.allowance ?? {}) };
  const chat = Array.isArray(al.chat) ? al.chat : [cfg?.reserve?.account || firstKey].filter(Boolean);
  let baseline = al.baseline;
  if (baseline === undefined) { baseline = null; if (persist) try { baseline = allowanceBaseline(readings, { on: spreading(al), now }); } catch {} }
  return { ...al, chat, baseline };
}
const baselineFor = (base, key) => base?.on && typeof base.used?.[key] === "number" ? { at: base.joined?.[key] ?? base.at, used: base.used[key] } : null;

// usage: the meter's reading; opts: { history, now, pace: config.pace, caps: { <key>: week cap 0..1 },
// allowance: config.allowance + { baseline, chat: [keys] } }
export function pacePlan(usage, { history = [], now = Date.now(), pace = {}, caps = {}, allowance = {} } = {}) {
  const p = { ...PACE_DEFAULTS, ...pace }, al = { ...ALLOWANCE_DEFAULTS, ...allowance };
  if (!p.enabled || !usage?.accounts) return null;
  const target = p.target / 100, out = {};
  const chat = new Set(Array.isArray(al.chat) ? al.chat : []);
  for (const [key, a] of Object.entries(usage.accounts)) {
    if (!a || a.error || typeof a.week !== "number" || !a.weekResets) continue;
    const hoursLeft = (a.weekResets - now) / H;
    if (hoursLeft <= 0) { out[key] = { key, state: "on", runsOut: false, runsOutAt: null, allowance: null, why: "the week just reset" }; continue; }
    const wall = Math.min(1, caps[key] ?? 1), used = a.week;
    // On the last day the goal is the whole week, so nothing is left unused at the reset.
    // Jobs stop at the pace target (config pace.target, 98 by default; set 100 to run until truly out), the whole
    // week on its last day.
    const goal = hoursLeft < 24 ? wall : Math.min(target, wall);
    const line = Math.min(1, Math.max(0, 1 - hoursLeft / WEEK_H)) * goal;
    const budget = Math.max(0, goal - used) / Math.max(hoursLeft, 0.5);
    const base = baselineFor(al.baseline, key);
    const rate = weekRate(history, key, { t: Date.parse(a.at ?? a.readAt ?? usage.at) || now, v: used }, now, base?.at ?? 0);
    const projected = Math.min(1, used + (rate ?? 0) * hoursLeft);
    let state = "on", why;
    const pc = (x) => `${Math.round(x * 100)}%`;
    if (used >= goal) { state = "out"; why = `at ${pc(used)} of its ${pc(goal)} goal`; }
    else if (rate == null) why = "too few readings yet to judge the pace";
    else if (rate > budget * (p.fastAt / 100) && used > line) { state = "fast"; why = `spending ${pc(rate * 24)} a day, the even pace is ${pc(budget * 24)} a day`; }
    else if (projected < goal - p.behindBy / 100) { state = "behind"; why = `at this rate about ${pc(goal - projected)} expires unused`; }
    else why = `on pace for about ${pc(Math.min(projected, goal))}`;
    const runsOutAt = rate > 0 ? (used >= wall ? now : Math.round(now + ((wall - used) / rate) * H)) : used >= wall ? now : null;
    const runsOut = runsOutAt != null && runsOutAt < a.weekResets;
    const earlyH = runsOut ? Math.round((a.weekResets - runsOutAt) / H) : 0, early = runsOut && earlyH > EARLY_H;
    // Worked out in both modes, so Run free can show what Make it last until reset would allow; it only holds work in "spread".
    const allowance = al.mode !== "off" ? allowanceOf({ key, used, resetsAt: a.weekResets, cap: wall }, { points: points(history, key, now), now, settings: al, baseline: base, chat: chat.has(key), timeZone: al.timeZone }) : null;
    out[key] = { key, state, used, goal, line: +line.toFixed(3), perHour: rate, budgetPerHour: +budget.toFixed(5), projected: +projected.toFixed(3), expires: +Math.max(0, goal - projected).toFixed(3), hoursLeft: Math.round(hoursLeft), resetsAt: a.weekResets, runsOut, runsOutAt, earlyH, early, allowance, why };
  }
  return out;
}
// Lower = should get the work first.
export const SLOWNESS = { behind: 0, on: 1, fast: 2, out: 3 };

// Who goes first when work competes for room: critical work, then fixes, finishes and merges on open PRs, then new
// builds, then reviews (builds before reviews). Lower = first.
export const priorityOf = (kind, size) => (size === "critical" ? 1 : ["fix", "finish", "merge", "check"].includes(kind) ? 2 : kind === "build" ? 3 : kind === "review" ? 4 : 5);
