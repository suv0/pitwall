// Steering: which account takes a job. One rule for every job kind (build, fix, finish, review, merge, chore, draft):
//
//   Among the accounts that can do the job well and have room now, the job goes to the one that has to take the most
//   jobs per hour to use its week by its reset, counting what it is already on course to use. When two are close, the better model wins. An account that can take only
//   a few kinds of work (a review-only seat, a tool without the design tool) goes first while it is behind its pace,
//   because it cannot catch up later on other work.
//
// Why this rule: weekly room is perishable (what is left at the reset is lost), so the room that runs out of time first
// is the cheapest to spend now. "Jobs per hour still needed" puts every account on one scale (a Codex percent and a
// Claude percent are not the same size, a job is), it grows as the reset comes closer with room left, and it shrinks
// for an account spending faster than its week allows. It never holds work back: when no account is short of work,
// the job still goes to the best of them (Run free). Only a missing room or a missing skill stops an account.
//
// Pure: no files, no clock, no network. The public router (core/peer-route.mjs callers) and a private brain use the
// same file, so both run the same rule.
//
// An account (all fields optional unless said):
//   { id (required), label, off, kinds: [job kinds it may run], onlyLowRisk: true = low-risk reviews only,
//     tools: [...], models: [{ id, cap: { <category>: 0-10 } }],
//     week:    { used 0..1, resetsAt ms, cap 0..1 (default 1) }      a use-it-or-lose-it window
//     five:    { used 0..1, resetsAt ms }                            a short window (Claude's 5 hours)
//     credits: { left, total, resetsAt ms }                          a seat with credits (left in credits)
//     cost:    { <kind>|<kind>|<category>: share of the week (or credits) one job uses }
//     fiveCost:{ same keys: share of the short window }
//     rate:    recent use per hour (share of the week), for the landing forecast; null = unknown
//     ownUse:  expected use per hour outside jobs (the owner's own chats), kept free for them until the reset }
// A job: { kind, category (words, light, screens, design, critical...), needs: [tools], lowRisk, optional }
//   optional = extra work that only helps (a second opinion, a draft): it runs only on room that would expire anyway.

export const STEER_DEFAULTS = {
  minCap: 8,          // a model under this for the job's category is not good enough
  closeBand: 0.25,    // needs within 25% of the top count as a close call: the better model wins
  minHours: 1,        // the hours left never count as less than this (a reset in minutes does not explode the score)
  chatMargin: 1.2,    // keep 20% more than the owner's expected own use, so chats keep working to the reset
  optionalBelow: 0.99,// extra work runs only on an account forecast to end under 99% of its week (tuned on 3-10 Dec)
  reserveHours: 24,   // keep the owner's expected chats for the next 24 hours free on their account (tuned: 12 to 48 differ little)
  chatHardHours: 12,
  rateHours: 24,      // the recent spend counts as already planned for at most the next 24 hours (tuned in scripts/steer-sim.mjs)  // of that, the next 12 hours are never used by jobs; the rest only when no other account has room
};
export const DEFAULT_COST = 0.005;
const H = 3600_000;
const pc = (x) => `${Math.round(x * 100)}%`;
const num = (x) => typeof x === 'number' && Number.isFinite(x);

export function costOf(a, job, five = false) {
  const t = (five ? a.fiveCost : a.cost) ?? {};
  const c = t[`${job.kind}|${job.category}`] ?? t[job.kind] ?? t['*'];
  return num(c) && c > 0 ? c : five ? 0 : a.credits ? 1 : DEFAULT_COST;
}

// The hours to the reset that bounds this account's room, never under minHours.
export function hoursLeft(a, now, s = STEER_DEFAULTS) {
  const r = a.credits ? a.credits.resetsAt : a.week?.resetsAt;
  return num(r) ? Math.max(s.minHours, (r - now) / H) : 7 * 24;
}

// The owner's own use kept free on this account until its reset (share of the week).
export function reserveOf(a, now, s = STEER_DEFAULTS) {
  if (!num(a.ownUse) || a.ownUse <= 0 || !a.week) return 0;
  const h = Math.max(0, (a.week.resetsAt - now) / H);
  return Math.min(1, a.ownUse * Math.min(h, s.reserveHours ?? Infinity) * s.chatMargin);
}

// Room left for jobs, in the account's own unit (share of the week, or credits).
export function roomOf(a, now, s = STEER_DEFAULTS) {
  if (a.credits) return Math.max(0, a.credits.left);
  if (!a.week) return null;
  const used = num(a.week.resetsAt) && a.week.resetsAt <= now ? 0 : a.week.used ?? 0;
  return Math.max(0, (a.week.cap ?? 1) - used - reserveOf(a, now, s));
}

// Where the week lands at its reset at the recent rate (jobs plus own use), and when it would run out.
export function landing(a, now) {
  if (a.credits) {
    const { left, total, resetsAt } = a.credits, h = Math.max(0, (resetsAt - now) / H);
    const used = total > 0 ? 1 - left / total : null;
    const lands = used != null && num(a.rate) ? Math.min(1, used + a.rate * h) : used;
    // runsOutAt only before the reset, the same as a week.
    const out = num(a.rate) && a.rate > 0 && used < 1 ? Math.round(now + ((1 - used) / a.rate) * H) : null;
    return { used, resetsAt, landsAt: lands, leaves: lands == null ? null : Math.max(0, 1 - lands), runsOutAt: out != null && !(num(resetsAt) && out >= resetsAt) ? out : null };
  }
  if (!a.week) return { used: null, resetsAt: null, landsAt: null, leaves: null, runsOutAt: null };
  const cap = a.week.cap ?? 1, reset = a.week.resetsAt, past = num(reset) && reset <= now;
  const used = past ? 0 : a.week.used ?? 0, h = num(reset) && !past ? (reset - now) / H : 0;
  const perH = (num(a.rate) ? a.rate : 0) + (num(a.ownUse) && !num(a.rate) ? a.ownUse : 0);
  const lands = Math.min(cap, used + perH * h);
  const runsOutAt = used >= cap ? now : perH > 0 ? Math.round(now + ((cap - used) / perH) * H) : null;
  return { used, resetsAt: reset ?? null, landsAt: +lands.toFixed(3), leaves: +Math.max(0, cap - lands).toFixed(3), runsOutAt: runsOutAt != null && num(reset) && runsOutAt < reset ? runsOutAt : null };
}

// The strongest capability any account has for this category: critical work goes only to models at that level.
const topCap = (accounts, category) => Math.max(0, ...accounts.flatMap((a) => (a.models ?? []).map((m) => m.cap?.[category] ?? 0)));

// One account's answer for one job: can it, which model, its room and its need (jobs per hour to use its room by the reset).
export function judge(a, job, accounts, now, s = STEER_DEFAULTS) {
  const label = a.label ?? a.id, base = { id: a.id, label };
  if (a.off) return { ...base, no: 'switched off for jobs' };
  if (a.kinds && !a.kinds.includes(job.kind)) return { ...base, no: `does not run ${job.kind} jobs` };
  if (a.onlyLowRisk && !(job.kind === 'review' && job.lowRisk)) return { ...base, no: 'takes low-risk reviews only' };
  const missing = (job.needs ?? []).filter((t) => !(a.tools ?? []).includes(t));
  if (missing.length) return { ...base, no: `has no ${missing.join(', ')}` };
  const cat = job.category ?? 'light', critical = cat === 'critical';
  const floor = critical ? Math.max(s.minCap, topCap(accounts.filter((x) => !x.off), cat)) : s.minCap;
  const able = (a.models ?? []).filter((m) => (m.cap?.[cat] ?? 0) >= floor).sort((x, y) => (y.cap[cat] - x.cap[cat]));
  if (a.models && !able.length) return { ...base, no: critical ? 'not the strongest model for critical work' : `no model good enough for ${cat} work` };
  // Heavy work (critical, design, builds) takes the best able model; other work the lightest one that is good enough.
  const heavy = critical || cat === 'design' || job.kind === 'build';
  const m = able.length ? (heavy ? able[0] : able.at(-1)) : null, cap = m ? m.cap[cat] : null;
  const cost = costOf(a, job), room = roomOf(a, now, s), h = hoursLeft(a, now, s);
  const out = { ...base, model: m?.id ?? null, cap, cost, room, hours: +h.toFixed(1) };
  if (room == null) return { ...out, no: 'no usage reading' };
  if (room < cost) {
    const kept = reserveOf(a, now, s);
    return { ...out, no: kept > 0 && room + kept >= cost ? `the rest is kept for your own chats until its reset` : `week used (${pc(a.week?.used ?? 1)})`, until: a.credits?.resetsAt ?? a.week?.resetsAt };
  }
  if (a.five && !(num(a.five.resetsAt) && a.five.resetsAt <= now) && (a.five.used ?? 0) + costOf(a, job, true) > 1)
    return { ...out, no: `5 hour window full (${pc(a.five.used)})`, until: a.five.resetsAt };
  // What it is already on course to use (its recent spend, the owner's part excluded since the reserve holds it) does not need new jobs.
  const perH = num(a.rate) ? Math.max(0, a.rate - (num(a.ownUse) ? a.ownUse : 0)) * (a.credits ? a.credits.total : 1) : 0;
  const need = (room - perH * Math.min(h, s.rateHours ?? Infinity)) / cost / h;
  const land = landing(a, now);
  if (job.optional && !(land.landsAt != null && land.landsAt < s.optionalBelow)) return { ...out, need, landsAt: land.landsAt, no: `on course to use its week (${pc(land.landsAt ?? 1)}), extra work waits` };
  const narrow = Boolean(a.onlyLowRisk || a.kinds || (a.models && !(a.tools ?? []).length && a.narrow !== false) || a.narrow);
  return { ...out, need: +need.toFixed(3), landsAt: land.landsAt, ...(narrow && num(a.rate) && land.landsAt != null && land.landsAt < s.optionalBelow ? { behindNarrow: true } : {}) };
}

// The decision. Returns { pick: { id, model } | null, why, ranked: [judge results, best first], waitUntil }.
export function steer(job, accounts, { now = Date.now(), settings = {} } = {}) {
  const s = { ...STEER_DEFAULTS, ...settings };
  let all = accounts.map((a) => judge(a, job, accounts, now, s));
  // Nobody else has room: an account may use the part kept for the owner's chats, except the next chatHardHours of it.
  let usedReserve = false;
  if (!job.optional && !all.some((x) => !x.no) && all.some((x) => /kept for your own chats/.test(x.no ?? ''))) {
    const soft = accounts.map((a) => judge(a, job, accounts, now, { ...s, reserveHours: s.chatHardHours }));
    if (soft.some((x) => !x.no)) { all = soft; usedReserve = true; }
  }
  const ok = all.filter((x) => !x.no).sort((x, y) => y.need - x.need || (y.cap ?? 0) - (x.cap ?? 0));
  const no = all.filter((x) => x.no);
  if (!ok.length) {
    const times = no.map((x) => x.until).filter((t) => num(t) && t > now);
    const waitUntil = job.optional ? null : times.length ? Math.min(...times) : null;
    return { pick: null, why: job.optional ? 'no account has room that would otherwise expire, so the extra work is skipped' : `no account that can do it well has room${waitUntil ? '; waits for the next reset' : ''}`, ranked: no, waitUntil };
  }
  // A narrow account behind its pace goes first; then the top need; a close call goes to the better model.
  const pool = ok.some((x) => x.behindNarrow) ? ok.filter((x) => x.behindNarrow) : ok;
  const top = pool[0].need, near = pool.filter((x) => top - x.need <= s.closeBand * Math.abs(top));
  const best = [...near].sort((x, y) => (y.cap ?? 0) - (x.cap ?? 0) || y.need - x.need)[0];
  const ranked = [best, ...ok.filter((x) => x !== best), ...no];
  const runner = ok.find((x) => x !== best);
  const why = best.behindNarrow ? `${best.label} can take only some kinds of work and is behind its pace (about ${pc(1 - (best.landsAt ?? 0))} would be left at its reset), so it goes first`
    : `${best.label} needs about ${fmtNeed(best.need)} to use its room by its reset`
    + (best !== ok[0] ? `; close to ${ok[0].label}, and its model is better at ${job.category ?? 'this'} work` : runner ? `, more than ${runner.label} (${fmtNeed(runner.need)})` : ', the only one that can take it now');
  return { pick: { id: best.id, model: best.model }, why: usedReserve ? `${why}; no other account has room, so it uses part of the room kept for your chats (the next ${s.chatHardHours} h stay free)` : why, ranked, waitUntil: null, ...(usedReserve ? { usedChatReserve: true } : {}) };
}
const fmtNeed = (n) => (n < 0 ? 'no more jobs (it is already on course to use its room)' : n >= 10 ? `${Math.round(n)} jobs an hour` : n >= 0.95 ? `${n.toFixed(1)} jobs an hour` : n * 24 >= 1 ? `${Math.round(n * 24)} jobs a day` : 'under 1 job a day');

// The owner's own use per hour: how fast the week rose while no job ran on this account (median-free, robust enough):
// points [{ t, v, busy }] over the last `days`; a drop (a reset) restarts the count.
export function ownUseRate(points, { now = Date.now(), days = 7 } = {}) {
  const pts = points.filter((p) => num(p.t) && num(p.v) && p.t <= now && p.t >= now - days * 24 * H).sort((a, b) => a.t - b.t);
  let rise = 0, hours = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dt = (b.t - a.t) / H;
    if (dt <= 0 || dt > 2) continue;
    hours += dt;
    if (a.busy || b.busy || b.v < a.v) continue;
    rise += b.v - a.v;
  }
  return hours >= 6 ? +(rise / hours).toFixed(5) : null;
}

// The panel's plan: per account what it used, when it resets, where it lands, and one plain sentence on what it does next.
// probe: the job used to rank accounts for "next" (default an ordinary light build).
const day = (t, tz) => new Intl.DateTimeFormat('en-GB', { ...(tz ? { timeZone: tz } : {}), weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
export function steerPlan(accounts, { now = Date.now(), settings = {}, timeZone, probe = { kind: 'build', category: 'light' } } = {}) {
  const s = { ...STEER_DEFAULTS, ...settings };
  const order = steer(probe, accounts, { now, settings: s }).ranked;
  return accounts.map((a) => {
    const l = landing(a, now), j = order.find((x) => x.id === a.id) ?? judge(a, probe, accounts, now, s), rank = order.filter((x) => !x.no).findIndex((x) => x.id === a.id);
    const kept = reserveOf(a, now, s);
    let next;
    if (a.off) next = a.unavailableReason ? a.unavailableReason + '.' : 'Switched off for jobs.';
    else if (j.no && (a.onlyLowRisk || /low-risk/.test(j.no))) next =l.leaves > 0.05 ? `Takes low-risk reviews first: about ${pc(l.leaves)} of its credits would be left at the reset.` : 'Takes low-risk reviews while it keeps pace with its credits.';
    else if (j.no && Array.isArray(a.kinds) && !a.kinds.includes(probe.kind)) next = `Takes only ${a.kinds.join(', ')} jobs${l.leaves > 0.05 ? `: about ${pc(l.leaves)} would be left at the reset at this pace` : ''}.`;
    else if (l.used != null && l.used >= (a.week?.cap ?? 1) - 0.005) next = `Used up${l.resetsAt ? `. Takes work again after its reset, ${day(l.resetsAt, timeZone)}` : ''}.`;
    else if (j.no) next = `Takes no new work now: ${j.no}.`;
    else if (l.runsOutAt) next = `Gets less new work: at this pace it runs out ${day(l.runsOutAt, timeZone)}, before its reset.`;
    else if (rank === 0) next = `First in line for new work: ${pc(1 - (l.used ?? 0))} left${l.resetsAt ? ` until ${day(l.resetsAt, timeZone)}` : ''}${l.leaves > 0.02 ? `, about ${pc(l.leaves)} would be lost at this pace` : ''}.`;
    else if (l.leaves > 0.05) next = `Takes work when it is ahead in line: about ${pc(l.leaves)} would be left at the reset at this pace.`;
    else next = 'On track to use its week by the reset.';
    if (kept > 0.005 && !a.off) next += ` Keeps ${pc(kept)} for your own chats.`;
    const partial = Boolean(a.onlyLowRisk || a.kinds || a.narrow || (a.models && !(a.tools ?? []).length && a.narrow !== false)); // takes only some kinds of work
    return { id: a.id, label: a.label ?? a.id, available:!a.off, ...(a.off&&a.unavailableReason?{unavailableReason:a.unavailableReason}:{}), ...(partial ? { partial: true } : {}), used: l.used, resetsAt: l.resetsAt, landsAt: l.landsAt, leaves: l.leaves, runsOutAt: l.runsOutAt, keptForChats: +kept.toFixed(3), need: j.need ?? null, rank: rank >= 0 ? rank + 1 : null, next };
  });
}
