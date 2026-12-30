// node core/steer.selftest.mjs: the one steering rule (core/steer.mjs) and the simulator that checks it (scripts/steer-sim.mjs).
import assert from 'node:assert/strict';
import { steer, steerPlan, landing, judge, reserveOf, ownUseRate, STEER_DEFAULTS } from './steer.mjs';
import { simulate, summary } from '../scripts/steer-sim.mjs';

const H = 3600_000, NOW = Date.parse('2026-12-16T00:00:00Z');
const claude = [{ id: 'fable', cap: { words: 9, light: 9, screens: 10, design: 10, critical: 10 } }, { id: 'opus', cap: { words: 9, light: 8, screens: 8, design: 8, critical: 8 } }];
const cx = [{ id: 'cx-max', cap: { words: 8, light: 9, critical: 9 } }, { id: 'cx-small', cap: { words: 6, light: 6 } }];
const acct = (id, used, hours, extra = {}) => ({ id, label: id, tools: ['pen'], models: claude, week: { used, resetsAt: NOW + hours * H }, five: { used: 0.1, resetsAt: NOW + 2 * H }, cost: { build: 0.005, review: 0.002 }, fiveCost: { build: 0.1, review: 0.04 }, ...extra });
const codex = (used, hours, extra = {}) => ({ id: 'codex', label: 'Codex', tools: [], kinds: ['build', 'fix', 'finish', 'draft'], models: cx, week: { used, resetsAt: NOW + hours * H }, cost: { build: 0.009, draft: 0.006 }, ...extra });
const pickOf = (job, accounts, settings) => steer(job, accounts, { now: NOW, settings }).pick?.id ?? null;

// 1 the core: most jobs per hour still needed wins (room / cost / hours)
//   A 22% used, 140 h left -> 0.78/0.005/140 = 1.1 an hour; B 82% used, 84 h left -> 0.18/0.005/84 = 0.43 an hour
assert.equal(pickOf({ kind: 'build', category: 'light' }, [acct('B', 0.82, 84), acct('A', 0.22, 140)]), 'A');
// a near reset with room left pulls the work: 50% left but only 10 h to go beats 70% left with 6 days to go
assert.equal(pickOf({ kind: 'build', category: 'light' }, [acct('far', 0.3, 144), acct('near', 0.5, 10)]), 'near');
// one scale across accounts: Codex's percent is larger per job, so 40% of Codex (0.4/0.009 = 44 jobs) loses to 40% of Claude (80 jobs) at the same hours
assert.equal(pickOf({ kind: 'build', category: 'light' }, [codex(0.6, 48), acct('A', 0.6, 48)]), 'A');

// 2 quality first: critical work only on the strongest model; screens need the design tool; a weak model never takes a category
const d = steer({ kind: 'build', category: 'critical' }, [codex(0, 24), acct('A', 0.9, 100)], { now: NOW });
assert.equal(d.pick.id, 'A'); assert.equal(d.pick.model, 'fable');
assert.match(d.ranked.find((x) => x.id === 'codex').no, /strongest/);
assert.equal(pickOf({ kind: 'build', category: 'screens', needs: ['pen'] }, [codex(0, 24), acct('A', 0.9, 100)]), 'A');
assert.equal(pickOf({ kind: 'review', category: 'light' }, [codex(0, 24)]), null, 'Codex runs no reviews here');
assert.equal(judge({ id: 'x', models: [{ id: 'small', cap: { light: 5 } }], week: { used: 0, resetsAt: NOW + H } }, { kind: 'build', category: 'light' }, [], NOW).no, 'no model good enough for light work');
// lightest good-enough model for ordinary work, the best for builds and critical work
assert.equal(steer({ kind: 'review', category: 'light' }, [acct('A', 0.1, 100)], { now: NOW }).pick.model, 'opus');
assert.equal(steer({ kind: 'build', category: 'light' }, [acct('A', 0.1, 100)], { now: NOW }).pick.model, 'fable');

// 3 a close call goes to the better model: Codex light build (cap 9 for cx-max) vs Claude (cap 9 fable): equal caps keep the need order;
//   critical-free design work: Claude (10) beats a slightly needier account with only Opus-level models
const opusOnly = { ...acct('O', 0.2, 100), models: [{ id: 'opus', cap: { design: 8 } }] };
assert.equal(pickOf({ kind: 'review', category: 'design' }, [opusOnly, acct('F', 0.25, 100)]), 'F', 'within 25%: the better model');
assert.equal(pickOf({ kind: 'review', category: 'design' }, [opusOnly, acct('F', 0.25, 100)], { closeBand: 0 }), 'O', 'no band: pure need');

// 4 room: a full 5 hour window or week stops an account; nothing left anywhere -> wait until the earliest reset
const full5 = acct('A', 0.2, 100, { five: { used: 0.95, resetsAt: NOW + 2 * H } });
assert.equal(pickOf({ kind: 'build', category: 'light' }, [full5, acct('B', 0.9, 100)]), 'B');
const none = steer({ kind: 'build', category: 'light' }, [full5, acct('C', 0.999, 30)], { now: NOW });
assert.equal(none.pick, null); assert.equal(none.waitUntil, NOW + 2 * H);
// a window whose reset has passed counts as empty
assert.equal(pickOf({ kind: 'build', category: 'light' }, [acct('old', 1, -1)]), 'old');
// switched off: never picked; if it is the only one able, the job waits rather than using it
assert.equal(pickOf({ kind: 'build', category: 'light' }, [acct('A', 0, 100, { off: true })]), null);

// 5 Run free: never held by pace. An account far ahead of its pace still takes the job when it is the only one able
assert.equal(pickOf({ kind: 'build', category: 'screens', needs: ['pen'] }, [codex(0, 100), acct('A', 0.97, 150)]), 'A');

// 6 the owner's chats: their expected use until the reset (next 24 h by default) is kept free on their account
const own = acct('P', 0.7, 72, { ownUse: 0.01 }); // 1% an hour -> 24 h x 1.2 = 29% kept
assert.ok(Math.abs(reserveOf(own, NOW) - 0.288) < 1e-9);
assert.equal(pickOf({ kind: 'build', category: 'light' }, [own, acct('R', 0.95, 100)]), 'R', 'room after the reserve is 1%: R needs more');
// nobody else has room: jobs may use the reserve except its next 12 hours (12 x 1% x 1.2 = 14.4% stays free)
const soft = steer({ kind: 'build', category: 'light' }, [acct('P', 0.75, 72, { ownUse: 0.01 }), acct('R', 1, 100)], { now: NOW });
assert.equal(soft.pick.id, 'P'); assert.equal(soft.usedChatReserve, true); assert.match(soft.why, /kept for your chats/);
const tight = steer({ kind: 'build', category: 'light' }, [acct('P', 0.86, 72, { ownUse: 0.01 }), acct('R', 1, 100)], { now: NOW });
assert.equal(tight.pick, null, 'the next 12 hours of chats are never used');
assert.match(tight.ranked.find((x) => x.id === 'P').no, /kept for your own chats/);
// own use: the rise while no job ran, per hour
const pts = [0, 1, 2, 3].map((i) => ({ t: NOW - (8 - i) * H, v: 0.1 + i * 0.01, busy: i % 2 === 1 }));
assert.equal(ownUseRate(pts, { now: NOW }), null, 'under 6 hours of readings: no estimate');
const pts2 = Array.from({ length: 13 }, (_, i) => ({ t: NOW - (12 - i) * H, v: 0.1 + i * 0.01, busy: i >= 6 }));
assert.equal(ownUseRate(pts2, { now: NOW }), +(0.05 / 12).toFixed(5), 'only the 5 quiet hours count as own use');

// 7 a narrow account behind its pace goes first (it cannot catch up later); a seat takes low-risk reviews only
const seat = (left, rate) => ({ id: 'seat', label: 'Seat', onlyLowRisk: true, models: [{ id: 'm', cap: { light: 8, words: 8 } }], credits: { left, total: 100000, resetsAt: NOW + 20 * 24 * H }, cost: { review: 500 }, rate });
assert.equal(pickOf({ kind: 'review', category: 'light', lowRisk: true }, [acct('A', 0.1, 50), seat(80000, 0.0005)]), 'seat', 'behind (lands at 44%): goes first');
assert.equal(pickOf({ kind: 'review', category: 'light', lowRisk: true }, [acct('A', 0.1, 50), seat(80000, 0.003)]), 'A', 'on pace to use all credits: need decides');
assert.equal(pickOf({ kind: 'review', category: 'light', lowRisk: false }, [seat(80000, 0)]), null, 'never a review that is not low risk');
assert.equal(pickOf({ kind: 'build', category: 'light' }, [seat(80000, 0)]), null);

// 8 extra work (drafts, second opinions) only on room that would expire anyway
assert.equal(pickOf({ kind: 'draft', category: 'light', optional: true }, [codex(0.3, 48, { rate: 0.002 })]), 'codex', 'lands at 40%: room would expire');
const burn = steer({ kind: 'draft', category: 'light', optional: true }, [codex(0.3, 48, { rate: 0.02 })], { now: NOW });
assert.equal(burn.pick, null); assert.equal(burn.waitUntil, null, 'skipped, never waits'); assert.match(burn.ranked[0].no, /extra work waits/);

// 9 landing and the plan the panel shows
const l = landing(acct('A', 0.5, 50, { rate: 0.004 }), NOW);
assert.equal(l.landsAt, 0.7); assert.equal(l.leaves, 0.3); assert.equal(l.runsOutAt, null);
const l2 = landing(acct('A', 0.5, 50, { rate: 0.02 }), NOW);
assert.equal(l2.landsAt, 1); assert.equal(l2.runsOutAt, NOW + 25 * H);
const plan = steerPlan([acct('P', 0.82, 84, { rate: 0.004, ownUse: 0.003 }), acct('R', 0.22, 138, { rate: 0.002 }), codex(1, 77), { ...acct('Q', 0, 10), off: true }], { now: NOW, timeZone: 'UTC' });
assert.deepEqual(plan.map((p) => p.id), ['P', 'R', 'codex', 'Q']);
const R = plan.find((p) => p.id === 'R');
assert.equal(R.rank, 1); assert.match(R.next, /^First in line for new work: 78% left until/);
assert.match(plan.find((p) => p.id === 'P').next, /Keeps \d+% for your own chats\./);
assert.match(plan.find((p) => p.id === 'codex').next, /^Used up\. Takes work again after its reset/);
assert.equal(plan.find((p) => p.id === 'Q').next, 'Switched off for jobs.');
// an account that takes only some kinds of work says what it takes, not "takes no new work"
const narrowPlan = steerPlan([acct('A', 0.3, 100), { ...acct('S', 0.1, 400, { rate: 0.0005 }), kinds: ['review'], onlyLowRisk: true }, { ...acct('D', 0.1, 100), kinds: ['review'] }], { now: NOW, timeZone: 'UTC' });
assert.equal(steerPlan([{ id: 'S', models: [], credits: { left: 900, total: 1000, resetsAt: NOW + 10 * 3600_000 }, rate: 0.001 }], { now: NOW })[0].runsOutAt, null, 'a seat that lasts past its reset does not run out');
assert.match(narrowPlan.find((p) => p.id === 'S').next,/^Takes low-risk reviews first: about \d+% of its credits would be left at the reset\.$/);
assert.match(narrowPlan.find((p) => p.id === 'D').next, /^Takes only review jobs: about \d+% would be left at the reset at this pace\.$/);
for (const p of plan) { assert.ok(!/—/.test(p.next), 'no em dashes'); for (const k of ['used', 'resetsAt', 'landsAt', 'leaves', 'runsOutAt', 'keptForChats', 'next']) assert.ok(k in p, k); }
// the why is one plain sentence with numbers
assert.match(steer({ kind: 'build', category: 'light' }, [acct('B', 0.82, 84), acct('A', 0.22, 140)], { now: NOW }).why, /^A needs about 1\.1 jobs an hour to use its room by its reset, more than B \(10 jobs a day\)$/);
assert.equal(STEER_DEFAULTS.minCap, 8);

// 10 the simulator: two weeks of steady work; the old fixed split leaves the second account unused, steering uses both
const W = 7 * 24 * H, T0 = Date.parse('2026-12-01T00:00:00Z');
const simAcct = (id, first) => ({ id, label: id, tools: ['pen'], models: claude, used: 0, resets: [T0 + first, T0 + first + W], cost: { build: 0.01, review: 0.004 }, slots: 2 });
const jobs = [];
for (let t = T0; t < T0 + 13 * 24 * H; t += H) { jobs.push({ t, kind: 'build', category: 'light', minutes: 30 }); jobs.push({ t: t + 1, kind: 'review', category: 'light', minutes: 20 }); }
const sc = { start: T0, end: T0 + 13 * 24 * H, stepMin: 30, accounts: [simAcct('one', 3 * 24 * H), simAcct('two', 5 * 24 * H)], jobs, home: { build: ['one', 'two'], review: ['one', 'two'] } };
const base = summary(simulate(sc, 'baseline')), st = summary(simulate(sc, 'steer'));
assert.equal(base.jobsDone, jobs.length); assert.equal(st.jobsDone, jobs.length);
assert.ok(st.unusedAtResets < base.unusedAtResets, `steer leaves less unused (${st.unusedAtResets} vs ${base.unusedAtResets})`);
assert.ok(st.byAccount.two > base.byAccount.two ?? 0);
console.log(`steer selftest ok (simulator: unused at resets old ${base.unusedAtResets}, steer ${st.unusedAtResets})`);

// 11 the public router uses the rule: route() names why, routingState() carries the plan for the panel
const { route, routingState } = await import('./route.mjs');
const { DEFAULTS } = await import('./config.mjs');
const prov = (id, label) => ({ id, label, kind: 'claude', tools: ['pen'], models: [{ id: 'big', tier: 4 }] });
const config = { ...DEFAULTS, providers: [prov('one', 'Account one'), prov('two', 'Account two')] };
const reading = (week, hours) => ({ fiveHour: 0.1, week, fiveResets: NOW + 2 * H, weekResets: NOW + hours * H });
const u = { at: new Date(NOW).toISOString(), providers: { one: reading(0.82, 84), two: reading(0.22, 138) } };
const r1 = route({ kind: 'build', size: 'light' }, { usage: u, config, now: NOW, history: [] });
assert.equal(r1.provider, 'two'); assert.match(r1.steerWhy, /^Account two needs about .* to use its week by its reset, more than Account one/);
// a near reset with room left pulls the work, against the old "most room" order
const u2 = { at: new Date(NOW).toISOString(), providers: { one: reading(0.5, 10), two: reading(0.3, 140) } };
assert.equal(route({ kind: 'build', size: 'light' }, { usage: u2, config, now: NOW, history: [] }).provider, 'one');
assert.equal(route({ kind: 'build', size: 'light' }, { usage: u2, config: { ...config, steer: false }, now: NOW, history: [] }).provider, 'two', 'steer: false keeps the old order');
const st2 = routingState({ config, usage: u, now: NOW, history: [] });
assert.match(st2.plan.rule, /most unused limit/);
assert.deepEqual(st2.plan.accounts.map((a) => a.id), ['one', 'two']);
assert.equal(st2.plan.accounts.find((a) => a.id === 'two').rank, 1);
assert.equal(routingState({ config: { ...config, steer: false }, usage: u, now: NOW, history: [] }).plan, undefined);
console.log('steer selftest: public router ok');

// 12 refusals: a bad steer config holds the job with a plain reason, never a wrong order
for (const bad of [{ closeBand: 'x' }, { closeBand: -1 }, { ownUse: { one: 5 } }, { command: ['x'] }, 'on', [1]]) {
  const r = route({ kind: 'build', size: 'light' }, { usage: u, config: { ...config, steer: bad }, now: NOW, history: [] });
  assert.equal(r.hold, true); assert.match(r.why, /invalid steer config/);
}
assert.equal(route({ kind: 'build', size: 'light' }, { usage: u, config: { ...config, steer: { closeBand: 0.5, ownUse: { one: 0.01 } } }, now: NOW, history: [] }).provider, 'two');
console.log('steer selftest: refusals ok');
const unavailable=steerPlan([acct("third",.1,100,{off:true,unavailableReason:"No fresh verified provider quota"}),acct("working",.2,100)],{now:NOW});
const row=unavailable.find(x=>x.id==="third");
assert.equal(row.available,false);
assert.equal(row.rank,null);
assert.match(row.next,/No fresh verified provider quota/);
assert.equal(row.unavailableReason,"No fresh verified provider quota");
assert.equal(unavailable.find(x=>x.id==="working").available,true);
console.log("Unavailable provider cannot appear as an eligible forecast candidate");
