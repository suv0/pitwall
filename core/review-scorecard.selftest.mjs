// node core/review-scorecard.selftest.mjs: the reviewer scorecard (own numbers, outcomes, shadow pairs, verdict line).
import assert from 'node:assert/strict';
import { sameFinding, comparePair, scoreWindow, verdictLine, scorecard, trialVerdict, judgedScores } from './review-scorecard.mjs';

const NOW = Date.parse('2026-12-20T12:00:00Z'), D = 864e5, at = (d) => new Date(NOW - d * D).toISOString();
const f = (path, line, severity = 'must') => ({ path, line, severity });
const rev = (key, reviewer, extra = {}) => ({ type: 'review', key, reviewer, lane: 'light', shadow: false, at: at(1), minutes: 20, verdict: 'APPROVE', findings: [], ...extra });

// 1 matching findings: same file within 5 lines; body-level only matches body-level
assert.equal(sameFinding(f('a.ts', 10), f('a.ts', 14)), true);
assert.equal(sameFinding(f('a.ts', 10), f('a.ts', 16)), false);
assert.equal(sameFinding(f('a.ts', 10), f('b.ts', 10)), false);
assert.equal(sameFinding(f(null, null), f(null, null)), true);
assert.equal(sameFinding(f(null, null), f('a.ts', 1)), false);

// 2 a pair: verdict agreement treats COMMENT as a pass; overlap and what the shadow found alone
const p = comparePair({ verdict: 'COMMENT', findings: [f('a.ts', 10), f('b.ts', 3, 'nit')] }, { verdict: 'APPROVE', findings: [f('a.ts', 12), f('c.ts', 1), f('d.ts', 1, 'nit')] });
assert.equal(p.agree, true); assert.equal(p.matched, 1); assert.equal(p.union, 4); assert.equal(p.shadowMustOnly, 1); assert.equal(p.primaryMustOnly, 0);
assert.equal(comparePair({ verdict: 'REQUEST_CHANGES', findings: [] }, { verdict: 'APPROVE', findings: [] }).agree, false);

// 3 a window: per reviewer numbers, outcomes, cost, the window edge
const rows = [
  rev('r#1@a', 'qwen', { reviewId: '1', verdict: 'REQUEST_CHANGES', findings: [f('a.ts', 1), f('b.ts', 2, 'nit')], cost: { credits: 1800 }, minutes: 30 }),
  rev('r#2@b', 'qwen', { reviewId: '2', lane: 'critical', cost: { credits: 1200 }, minutes: 10 }),
  rev('r#3@c', 'claude', { reviewId: '3', cost: { usd: 2.5 } }),
  rev('r#9@z', 'qwen', { at: at(10), reviewId: '9' }), // outside 7 days
  { type: 'outcome', reviewId: '1', fixed: 1, dismissed: 1, open: 0, laterOthers: 0 },
  { type: 'outcome', reviewId: '2', fixed: 0, dismissed: 0, open: 0, laterOthers: 1 },
  rev('r#1@a', 'claude', { shadow: true, verdict: 'REQUEST_CHANGES', findings: [f('a.ts', 3), f('z.ts', 9)] }),
  rev('r#2@b', 'claude', { shadow: true, lane: 'critical', verdict: 'REQUEST_CHANGES', findings: [f('q.ts', 1)] }),
  { type: 'skip', key: 'r#5@e', at: at(2), why: 'no Claude room' },
];
const w = scoreWindow(rows, { now: NOW, days: 7, primary: 'qwen', shadowOf: 'claude' });
assert.deepEqual(Object.keys(w.byReviewer), ['qwen', 'claude'], 'the primary comes first');
const q = w.byReviewer.qwen;
assert.equal(q.reviews, 2); assert.equal(q.medianMinutes, 20); assert.equal(q.blocked, 50); assert.equal(q.findingsPerReview, 1); assert.equal(q.mustPerReview, 0.5);
assert.equal(q.fixed, 1); assert.equal(q.laterOthers, 1); assert.equal(q.catchRate, 50); assert.equal(q.falseAlarms, 50);
assert.deepEqual(q.costPerReview, { credits: 1500 }); assert.deepEqual(w.byReviewer.claude.costPerReview, { usd: 2.5 });
assert.equal(w.shadow.pairs, 2); assert.equal(w.shadow.agree, 50); assert.equal(w.shadow.light.pairs, 1); assert.equal(w.shadow.critical.pairs, 1);
assert.equal(w.shadow.light.missedPerPair, 1); assert.equal(w.shadow.skipped, 1);
assert.equal(scoreWindow(rows, { now: NOW, days: 30, primary: 'qwen' }).byReviewer.qwen.reviews, 3);
// an outcome of a PR that is still open (final: false) does not count yet
const openOnly = scoreWindow([rev('r#7@x', 'qwen', { reviewId: '7' }), { type: 'outcome', reviewId: '7', fixed: 0, dismissed: 0, open: 2, laterOthers: 3, final: false }], { now: NOW, days: 7, primary: 'qwen' }).byReviewer.qwen;
assert.equal(openOnly.withOutcome, 0); assert.equal(openOnly.catchRate, null);

// 4 the verdict line: not enough data, then reliable or not per lane group by the thresholds
assert.equal(verdictLine(w, { primary: 'qwen', label: 'Qwen' }).light, 'unknown');
assert.match(verdictLine(w, { primary: 'qwen', label: 'Qwen' }).text, /^Not enough data yet: 2 Qwen reviews and 2 shadow comparisons/);
const many = [];
for (let i = 0; i < 12; i++) {
  const lane = i < 8 ? 'light' : 'critical';
  many.push(rev(`r#${i}@h`, 'qwen', { lane, reviewId: 'm' + i, findings: [f('a.ts', 1)], verdict: 'REQUEST_CHANGES' }));
  // The shadow agrees on every light PR and misses nothing there; on critical PRs it blocks where Qwen approved.
  many.push(rev(`r#${i}@h`, 'claude', { lane, shadow: true, findings: lane === 'light' ? [f('a.ts', 2)] : [f('a.ts', 2), f('x.ts', 5)], verdict: 'REQUEST_CHANGES' }));
}
for (let i = 8; i < 12; i++) many.find((r) => r.reviewId === 'm' + i).verdict = 'APPROVE';
const v = scorecard(many, { now: NOW, primary: 'qwen', label: 'Qwen', shadowOf: 'claude' }).verdict;
assert.equal(v.light, 'yes'); assert.equal(v.critical, 'no');
assert.match(v.text, /^Qwen is reliable for light reviews and not yet reliable for critical ones: /);
const strict = scorecard(many, { now: NOW, primary: 'qwen', label: 'Qwen', shadowOf: 'claude', settings: { agreeLight: 101 } }).verdict;
assert.equal(strict.light, 'no', 'the thresholds come from Settings');

// 5 failed runs and the trial: a failed run counts in the failure rate and its credits land on the posted reviews' cost;
// the trial passes only on enough settled outcomes, few false alarms and a cheaper cost on every lane.
const T = { from: at(6), until: new Date(NOW + 2 * D).toISOString(), passCatch: 64, passFalseAlarm: 5, claudeUsd: { light: 1.58, critical: 5.52 } };
const tr = [];
for (let i = 0; i < 6; i++) {
  tr.push(rev(`t#${i}@h`, 'qwen', { lane: i < 4 ? 'light' : 'critical', reviewId: 't' + i, cost: { credits: i < 4 ? 400 : 1000 } }));
  tr.push({ type: 'outcome', reviewId: 't' + i, at: at(0.5), fixed: 2, dismissed: 0, laterOthers: 1, final: true });
}
tr.push({ type: 'fail', key: 'u#1@h', reviewer: 'qwen', lane: 'light', at: at(1), minutes: 40, code: 1, cost: { credits: 400 } });
const w5 = scoreWindow(tr, { now: NOW, days: 7, primary: 'qwen' });
assert.equal(w5.byReviewer.qwen.failed, 1); assert.equal(w5.byReviewer.qwen.failRate, 14);
assert.equal(w5.byReviewer.qwen.costPerReview.credits, Math.round((4 * 400 + 2 * 1000 + 400) / 6), 'failed runs are paid for by the posted reviews');
const noPrice = trialVerdict(tr, { now: NOW, primary: 'qwen', label: 'Qwen', shadowOf: 'Claude', trial: T });
assert.equal(noPrice.result, 'pending'); assert.equal(noPrice.needsPrice, true); assert.match(noPrice.text, /needs the seat price/);
const ok = trialVerdict(tr, { now: NOW, primary: 'qwen', label: 'Qwen', shadowOf: 'Claude', trial: T, usdPerCredit: 0.001 });
assert.equal(ok.checks[0].value, 67); assert.equal(ok.checks[1].value, 0);
assert.deepEqual(ok.checks[2].lanes.map((l) => [l.lane, l.usd, l.pass]), [['critical', 1, true], ['light', 0.5, true]]);
assert.equal(ok.result, 'pass'); assert.equal(ok.failed, 1);
const dear = trialVerdict(tr, { now: NOW, primary: 'qwen', label: 'Qwen', shadowOf: 'Claude', trial: T, usdPerCredit: 0.004 });
assert.equal(dear.result, 'fail'); assert.match(dear.text, /^Qwen is failing the trial on cost per review\.$/);
const early = trialVerdict(tr.filter((r) => r.type !== 'outcome'), { now: NOW, primary: 'qwen', trial: T, usdPerCredit: 0.001 });
assert.equal(early.result, 'pending', 'open PRs never read as a pass or a fail');
assert.equal(scorecard(tr, { now: NOW, primary: 'qwen' }).trial, null, 'no trial unless one is set');
// 6 the approval gate line: the last line per commit counts, with the points the shadow added
{
  const g = [...tr,
    { type: 'gate', key: 'g#1@h', at: at(2), result: 'waiting' }, { type: 'gate', key: 'g#1@h', at: at(1.9), result: 'passed', posted: 'APPROVE', added: [] },
    { type: 'gate', key: 'g#2@h', at: at(1.5), result: 'waiting' }, { type: 'gate', key: 'g#2@h', at: at(1.4), result: 'held', posted: 'COMMENT', added: [f('a.ts', 3), f('b.ts', 9, 'should')] },
    { type: 'gate', key: 'g#3@h', at: at(0.2), result: 'waiting' }];
  assert.deepEqual(trialVerdict(g, { now: NOW, primary: 'qwen', trial: T }).gate, { passed: 1, held: 1, waiting: 1, refused: 0, added: 2 });
  assert.equal(trialVerdict(tr, { now: NOW, primary: 'qwen', trial: T }).gate, null, 'no gate lines: no gate line on the card');
}
// 7 judged scores: only what the judge found real counts; missed = real points only the other raised; the latest full
// judge line per commit counts and gate-only lines do not
{
  const J = (key, items, extra = {}) => ({ type: 'judge', key, at: at(0.5), judge: 'codex x', items, ...extra });
  const rows = [
    rev('j#1@h', 'qwen', { minutes: 20, cost: { credits: 500 } }), rev('j#1@h', 'claude', { shadow: true, minutes: 2, cost: { usd: 1 } }),
    J('j#1@h', [{ by: ['qwen'], verdict: 'not real' }]),
    J('j#1@h', [{ by: ['qwen', 'claude'], verdict: 'real' }, { by: ['claude'], verdict: 'real' }, { by: ['qwen'], verdict: 'not real' }, { by: ['claude'], verdict: 'unsure' }]),
    J('j#1@h', [{ by: ['claude'], verdict: 'not real' }], { for: 'gate' }),
  ];
  const s = judgedScores(rows, { primary: 'qwen', other: 'claude', label: 'Qwen', otherLabel: 'Claude', usdPerCredit: 0.001 });
  assert.equal(s.pairs, 1);
  assert.deepEqual([s.qwen.caught, s.qwen.falseAlarms, s.qwen.missed, s.qwen.catchShare], [1, 1, 1, 50]);
  assert.deepEqual([s.claude.caught, s.claude.falseAlarms, s.claude.missed, s.claude.unsure, s.claude.catchShare], [2, 0, 0, 1, 100]);
  assert.deepEqual(s.qwen.cost, { credits: 500, usd: 0.5 }); assert.equal(s.claude.minutes, 2);
  assert.match(s.text, /^Too early: 1 judged pair; a fair call needs 10/);
  assert.equal(judgedScores(rows.slice(0, 2), { primary: 'qwen', other: 'claude' }), null);
}
// 8 a cross-check's split points count neither as caught nor as false alarms
{
  const rows = [rev('s#1@h', 'qwen'), rev('s#1@h', 'claude', { shadow: true }),
    { type: 'judge', key: 's#1@h', at: at(0.5), judge: 'cross-check (not neutral)', items: [{ by: ['qwen', 'claude'], verdict: 'real' }, { by: ['claude'], verdict: 'split' }, { by: ['qwen'], verdict: 'split' }] }];
  const s = judgedScores(rows, { primary: 'qwen', other: 'claude' });
  assert.deepEqual([s.qwen.caught, s.qwen.falseAlarms, s.qwen.split, s.claude.caught, s.claude.falseAlarms, s.claude.split, s.claude.missed], [1, 0, 1, 1, 0, 1, 0]);
}
console.log('review-scorecard selftest: 8 groups passed');
