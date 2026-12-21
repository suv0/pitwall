// node core/job-policy.selftest.mjs: a failing provider is set aside and the job moves to the next qualified one.
import assert from 'node:assert/strict';
import { runWithFallback, familyOf, FAMILIES, isLimit } from './job-policy.mjs';
import { route } from './route.mjs';
import { DEFAULTS } from './config.mjs';

assert.deepEqual(familyOf('brief'), { role: 'quick', needs: ['read'] });
assert.deepEqual(familyOf('analysis').needs, ['read']);
assert.deepEqual(familyOf('judge').needs, []);
assert.deepEqual(familyOf('nobody-knows'), { role: 'quick', needs: [] });
assert.ok(Object.values(FAMILIES).every((f) => f.role === 'quick'));
assert.ok(isLimit('You have hit your usage limit') && !isLimit('the answer had no options'));

const plans = ['a', 'b', 'c'].map((p) => ({ provider: p, model: 'm', hold: false }));
const fakeRoute = (job) => plans.find((p) => !job.exclude.includes(p.provider)) ?? { hold: true, why: 'none left' };
let seen = [];
let r = runWithFallback({ role: 'quick' }, { route: fakeRoute, run: (p) => (seen.push(p.provider), p.provider === 'c' ? { ok: true, answer: 'x' } : { ok: false, error: 'usage limit reached' }) });
assert.equal(r.ok, true); assert.equal(r.plan.provider, 'c'); assert.deepEqual(seen, ['a', 'b', 'c']); assert.equal(r.tried.length, 2);

r = runWithFallback({}, { route: fakeRoute, run: () => ({ ok: false, error: 'usage limit reached' }) });
assert.equal(r.ok, false); assert.equal(r.hold, true); assert.equal(r.tried.length, 3); assert.equal(r.capacity, true);

r = runWithFallback({}, { route: fakeRoute, run: () => ({ ok: false, error: 'the answer was not usable' }) });
assert.equal(r.hold, true); assert.equal(r.capacity, false);

r = runWithFallback({}, { route: fakeRoute, run: () => { throw new Error('spawn failed'); }, maxTries: 2 });
assert.equal(r.hold, false); assert.equal(r.tried.length, 2); assert.match(r.tried[0].error, /spawn failed/);

r = runWithFallback({}, { route: () => ({ hold: true, why: 'no room' }), run: () => assert.fail('must not run') });
assert.deepEqual([r.ok, r.hold, r.why, r.tried.length, r.capacity], [false, true, 'no room', 0, true]);

// The real router: needs and exclude narrow the providers.
const config = { ...DEFAULTS, providers: [
  { id: 'main', label: 'Claude main', kind: 'claude', models: [{ id: 'sonnet', tier: 3 }], tools: [], meter: 'unknown' },
  { id: 'cx', label: 'Codex', kind: 'cli', models: [{ id: 'gpt', tier: 3 }], tools: ['read'], meter: 'unknown', command: ['codex', 'exec', '-'] },
  { id: 'blind', label: 'No files', kind: 'cli', models: [{ id: 'tiny', tier: 3 }], tools: [], meter: 'unknown', command: ['tiny', '-'] },
] };
const go = (job) => route(job, { config, usage: { providers: {} }, now: Date.parse('2026-01-01T12:00:00Z'), history: [] });
const job = { role: 'quick', kind: 'brief', needs: ['read'] };
let p = go(job); assert.equal(p.hold, false); assert.ok(['main', 'cx'].includes(p.provider), p.provider);
const first = p.provider, second = first === 'main' ? 'cx' : 'main';
p = go({ ...job, exclude: [first] }); assert.equal(p.provider, second);
p = go({ ...job, exclude: ['main', 'cx'] }); assert.equal(p.hold, true);
p = go({ role: 'quick', kind: 'brief', needs: [], exclude: ['main', 'cx'] }); assert.equal(p.provider, 'blind');
assert.equal(route({ ...job, exclude: 'main' }, { config, usage: { providers: {} }, history: [] }).hold, true);
console.log('job-policy selftest: ok');

{ // review retries: another eligible reviewer, a wait when none has room, a blocker only when every one failed
  const { reviewRetry } = await import('./job-policy.mjs');
  const route = (rooms) => ({ exclude }) => { const p = rooms.find((x) => !exclude.includes(x)); return p ? { provider: p } : { hold: true, why: 'no room' }; };
  const a = reviewRetry({ tried: ['claude-a'], eligible: ['claude-a', 'claude-b'], route: route(['claude-a', 'claude-b']) });
  if (a.provider !== 'claude-b' || !a.moved) throw new Error('review retry should move to the other eligible reviewer');
  const b = reviewRetry({ tried: ['claude-a'], eligible: ['claude-a', 'claude-b'], route: route(['claude-a']) });
  if (!b.hold || b.exhausted) throw new Error('no room elsewhere is a wait, not a blocker');
  const c = reviewRetry({ tried: ['claude-a', 'claude-b'], eligible: ['claude-a', 'claude-b'], route: route(['claude-a', 'claude-b']) });
  if (!c.hold || !c.exhausted) throw new Error('every eligible reviewer failed: a blocker');
  console.log('ok   review retry: moves, waits, or blocks');
}
