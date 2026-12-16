#!/usr/bin/env node
// Replay a stretch of real (or made-up) work against two ways of choosing accounts, and count what each one wastes.
//
//   node scripts/steer-sim.mjs <scenario.json> [--from ISO] [--to ISO] [--json]
//
// A scenario (build one from your own history; nothing here reads private files):
//   { start, end, stepMin,                                         ms times, step in minutes (default 15)
//     accounts: [ { id, label, kind: "claude"|"cli"|"seat", tools, models: [{ id, cap: {cat: n} }], kinds, onlyLowRisk,
//                   used (week share at start), resets: [ms, ...] (week resets; a known one is announced, see below),
//                   announced: [ms, ...] (what the meter said the reset would be; default = resets),
//                   credits: { total, left, resetsAt } (seats), slots (jobs at once, default 3),
//                   cost: { kind|cat: share }, fiveCost: { ... }, fiveShare (share of the week one full 5 h window holds) } ],
//     own: { <account id>: [ [ms, share], ... ] }                  the owner's own use (chats) as it happened
//     jobs: [ { t, kind, category, lowRisk, minutes } ]           arrivals
//     extras: true                                                  baseline adds a second opinion to some jobs (see below) }
// Policies:
//   steer     core/steer.mjs: every job, extras included (extras run only on room that would expire)
//   baseline  a home account per job kind (config.home), the next one with room when it is full, and a second opinion
//             on the second-opinion account for every light, screens and critical review while that account has room.
// Counts: unused share at each reset, hours each account was fully out before its reset, job-hours waiting, hours with
// work waiting and no able account, critical jobs on the strongest model, hours the owner's chats had no room.
import { readFileSync } from 'node:fs';
import { steer, STEER_DEFAULTS } from '../core/steer.mjs';

const H = 3600_000;
// The run always starts at sc.start (so a later window starts from the state the earlier days left); only [from, to) is counted.
export function simulate(sc, policy, { settings = {}, from = sc.start, to = sc.end, trace = null } = {}) {
  const step = (sc.stepMin ?? 15) * 60_000, s = { ...STEER_DEFAULTS, ...settings };
  const acc = sc.accounts.map((a) => ({ ...a, w: a.used ?? 0, five: 0, fiveStart: null, running: [], resetIdx: 0, out: 0, history: [], credLeft: a.credits?.left ?? null }));
  const byId = Object.fromEntries(acc.map((a) => [a.id, a]));
  const queue = [], stats = { resets: [], waitJobH: 0, blockedH: 0, critical: 0, criticalTop: 0, extrasRun: 0, extrasSkipped: 0, ownBlockedH: 0, done: 0, byAccount: {} };
  const jobs = sc.jobs.filter((j) => j.t >= sc.start && j.t < to).sort((a, b) => a.t - b.t);
  let ji = 0, counting = false;
  const topCap = (cat) => Math.max(...acc.flatMap((a) => (a.models ?? []).map((m) => m.cap?.[cat] ?? 0)));
  const nextReset = (a) => a.resets?.[a.resetIdx] ?? Infinity;
  const announced = (a) => a.announced?.[a.resetIdx] ?? nextReset(a);
  const cost = (a, j, t = a.cost) => t?.[`${j.kind}|${j.category}`] ?? t?.[j.kind] ?? 0.005;
  const ownRate = (a, now) => { // learned like the live rule: own use over the last 3 days per hour
    const pts = a.history.filter((p) => p.t > now - 3 * 24 * H); if (pts.length < 2) return 0;
    return pts.reduce((x, p) => x + p.own, 0) / ((now - pts[0].t) / H || 1);
  };
  const view = (now) => acc.map((a) => {
    const rate = (() => { const pts = a.history.filter((p) => p.t > now - 6 * H); return pts.length > 1 ? Math.max(0, (pts.at(-1).w - pts[0].w) / ((pts.at(-1).t - pts[0].t) / H || 1)) : null; })();
    if (a.credits) return { id: a.id, label: a.label, tools: a.tools, models: a.models, kinds: a.kinds, onlyLowRisk: a.onlyLowRisk, off: a.running.length >= (a.slots ?? 3),
      credits: { left: a.credLeft, total: a.credits.total, resetsAt: a.credits.resetsAt }, cost: a.cost, rate };
    return { id: a.id, label: a.label, tools: a.tools, models: a.models, kinds: a.kinds, off: a.running.length >= (a.slots ?? 3),
      week: { used: a.w, resetsAt: announced(a) }, five: a.fiveShare ? { used: a.five, resetsAt: a.fiveStart != null ? a.fiveStart + 5 * H : now + 5 * H } : null,
      cost: a.cost, fiveCost: a.fiveCost, rate, ownUse: policy === 'steer' && sc.own?.[a.id] ? ownRate(a, now) : 0 };
  });
  const room = (a, j, now) => {
    if (a.running.length >= (a.slots ?? 3)) return false;
    if (a.kinds && !a.kinds.includes(j.kind)) return false;
    if (a.onlyLowRisk && !(j.kind === 'review' && j.lowRisk)) return false;
    if ((j.needs ?? []).some((t) => !(a.tools ?? []).includes(t))) return false;
    if (a.credits) return a.credLeft >= cost(a, j);
    if (a.w + cost(a, j) > 1) return false;
    if (a.fiveShare && a.five + cost(a, j, a.fiveCost) > 1) return false;
    return (a.models ?? []).some((m) => (m.cap?.[j.category] ?? 0) >= s.minCap);
  };
  const start = (a, j, now) => {
    const c = cost(a, j);
    if (a.credits) a.credLeft -= c; else { a.w = Math.min(1, a.w + c); if (a.fiveShare) { if (a.fiveStart == null || now >= a.fiveStart + 5 * H) { a.fiveStart = now; a.five = 0; } a.five += cost(a, j, a.fiveCost); } }
    a.running.push(now + (j.minutes ?? 20) * 60_000);
    if (!counting || j.t < from) return;
    stats.byAccount[a.id] = (stats.byAccount[a.id] ?? 0) + 1;
    if (!j.extra) { stats.done++; stats.waitJobH += (now - j.t) / H; if (j.category === 'critical') stats.waitCritH = (stats.waitCritH ?? 0) + (now - j.t) / H; }
    if (j.category === 'critical' && !j.extra) { stats.critical++; const best = Math.max(...(a.models ?? []).map((m) => m.cap?.[j.category] ?? 0)); if (best >= topCap('critical')) stats.criticalTop++; }
  };
  const pickBaseline = (j, now) => {
    let home = sc.home?.[j.kind === 'review' && j.lowRisk ? 'lowRisk' : j.kind] ?? sc.home?.['*'] ?? [];
    // The old borrow rule: a job moves from its home account to another while that one is well under its week and the home is busier.
    const b = sc.borrow?.[j.kind];
    if (b && byId[b.from] && byId[b.to] && byId[b.to].w < b.below && byId[b.from].w > byId[b.to].w + 0.1) home = [b.to, ...home.filter((x) => x !== b.to)];
    const order = [...home, ...acc.map((a) => a.id).filter((id) => !home.includes(id))];
    return order.map((id) => byId[id]).find((a) => a && room(a, j, now) && (j.category !== 'critical' || Math.max(...(a.models ?? []).map((m) => m.cap?.critical ?? 0)) >= (sc.baselineCriticalMin ?? 0))) ?? null;
  };
  for (let now = sc.start; now < to; now += step) {
    counting = now >= from;
    for (const a of acc) {
      // resets
      while (now >= nextReset(a)) { if (counting) stats.resets.push({ id: a.id, at: nextReset(a), used: +a.w.toFixed(3), unused: +Math.max(0, 1 - a.w).toFixed(3), hoursOut: +a.out.toFixed(1) }); a.w = 0; a.out = 0; a.resetIdx++; }
      if (a.fiveStart != null && now >= a.fiveStart + 5 * H) { a.five = 0; a.fiveStart = null; }
      a.running = a.running.filter((e) => e > now);
      // the owner's own use, as it happened
      let own = 0;
      for (const [t, v] of sc.own?.[a.id] ?? []) if (t >= now && t < now + step) own += v;
      if (own > 0) {
        if (counting && (a.w >= 0.999 || (a.fiveShare && a.five >= 0.999))) stats.ownBlockedH += step / H;
        a.w = Math.min(1, a.w + own); if (a.fiveShare) { if (a.fiveStart == null) a.fiveStart = now; a.five = Math.min(1, a.five + own / a.fiveShare); }
      }
      if (a.w >= 0.99 && !a.credits) a.out += step / H;
      a.history.push({ t: now, w: a.credits ? 1 - a.credLeft / a.credits.total : a.w, own }); if (a.history.length > 400) a.history.shift();
    }
    while (ji < jobs.length && jobs[ji].t <= now) {
      const j = jobs[ji++]; queue.push(j);
      if (policy === 'baseline' && sc.extras && j.kind === 'review' && ['light', 'screens', 'critical'].includes(j.category)) queue.push({ ...j, kind: sc.extraKind ?? 'draft', extra: true, category: j.category === 'critical' ? 'critical' : 'light', only: sc.extraAccount });
      if (policy === 'steer' && sc.extras && j.kind === 'review' && ['light', 'screens', 'critical'].includes(j.category)) queue.push({ ...j, kind: sc.extraKind ?? 'draft', extra: true, optional: true, category: j.category === 'critical' ? 'critical' : 'light' });
    }
    // start what can start, oldest first; one decision per job per step
    const v = view(now);
    for (let i = 0; i < queue.length; i++) {
      const j = queue[i];
      let a = null;
      if (policy === 'baseline') a = j.only ? (room(byId[j.only], { ...j, category: 'light' }, now) ? byId[j.only] : null) : pickBaseline(j, now);
      else {
        const vv = v.map((x) => ({ ...x, off: x.off || byId[x.id].running.length >= (byId[x.id].slots ?? 3) }));
        const d = steer({ kind: j.kind, category: j.category, lowRisk: j.lowRisk, needs: j.needs, optional: j.optional }, j.extra ? vv.filter((x) => x.id === sc.extraAccount) : vv, { now, settings: s });
        a = d.pick ? byId[d.pick.id] : null;
        if (a && !room(a, j, now)) a = null;
      }
      if (a) { start(a, j, now); if (j.extra && counting) stats.extrasRun++; queue.splice(i--, 1); continue; }
      if (j.extra && (policy === 'steer' || now - j.t > 2 * H)) { if (counting) stats.extrasSkipped++; queue.splice(i--, 1); }
    }
    const waiting = queue.filter((j) => !j.extra);
    if (counting && waiting.length && !waiting.some((j) => acc.some((a) => room(a, j, now)))) stats.blockedH += step / H;
    if (trace) trace.push({ t: now, ...Object.fromEntries(acc.map((a) => [a.id, a.credits ? +(1 - a.credLeft / a.credits.total).toFixed(3) : +a.w.toFixed(3)])), q: waiting.length });
  }
  // jobs still waiting at the end count their wait so far
  for (const j of queue) if (!j.extra && j.t >= from) stats.waitJobH += (to - j.t) / H;
  stats.leftWaiting = queue.filter((j) => !j.extra && j.t >= from).length;
  stats.end = acc.map((a) => ({ id: a.id, used: a.credits ? +(1 - a.credLeft / a.credits.total).toFixed(3) : +a.w.toFixed(3) }));
  return stats;
}

export function summary(st) {
  const r = st.resets, unused = r.length ? r.reduce((x, y) => x + y.unused, 0) : 0;
  return { resets: r.length, unusedAtResets: +unused.toFixed(2), resetsDetail: r.map((x) => `${x.id} ${new Date(x.at).toISOString().slice(5, 10)} unused ${Math.round(x.unused * 100)}% out ${x.hoursOut} h`).join('; '),
    jobsDone: st.done, leftWaiting: st.leftWaiting, waitJobHours: +st.waitJobH.toFixed(0), meanWaitMin: st.done ? Math.round((st.waitJobH / st.done) * 60) : 0, hoursNoAccount: +st.blockedH.toFixed(1),
    criticalWaitHours: +(st.waitCritH ?? 0).toFixed(0), criticalOnStrongest: st.critical ? +(st.criticalTop / st.critical).toFixed(2) : null, extrasRun: st.extrasRun, extrasSkipped: st.extrasSkipped, ownChatBlockedHours: +st.ownBlockedH.toFixed(1), byAccount: st.byAccount, end: st.end };
}

if (process.argv[1]?.endsWith('steer-sim.mjs')) {
  const [file, ...rest] = process.argv.slice(2);
  if (!file) { console.error('usage: node scripts/steer-sim.mjs <scenario.json> [--from ISO] [--to ISO] [--json]'); process.exit(2); }
  const flag = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
  const sc = JSON.parse(readFileSync(file, 'utf8'));
  const span = { from: flag('--from') ? Date.parse(flag('--from')) : sc.start, to: flag('--to') ? Date.parse(flag('--to')) : sc.end };
  const out = { baseline: summary(simulate(sc, 'baseline', span)), steer: summary(simulate(sc, 'steer', span)) };
  console.log(rest.includes('--json') ? JSON.stringify(out, null, 1) : Object.entries(out).map(([k, v]) => `${k}\n${Object.entries(v).map(([a, b]) => `  ${a}: ${typeof b === 'object' ? JSON.stringify(b) : b}`).join('\n')}`).join('\n'));
}
