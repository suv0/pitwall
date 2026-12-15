// node core/seat-credits.selftest.mjs: the seat credits estimate (token logs priced with the console's rates, a typed
// console reading carried forward, the burn rate and the run-out forecast).
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validCredits, cycleOf, seatCredits, saveReading, savePrice, creditsIn } from './seat-credits.mjs';

const H = 36e5, D = 864e5, T0 = Date.parse('2026-12-14T13:00:00Z');
const dir = mkdtempSync(join(tmpdir(), 'pw-credits-'));
const iso = (t) => new Date(t).toISOString();
const base = { total: 10000, resetAt: '2027-01-14T13:00:00Z', stateFile: join(dir, 'state.json'),
  factors: { big: { input: 0.001, cacheRead: 0.0001, cacheWrite: 0.002, output: 0.01 } } };

// 1 config validation
assert.equal(validCredits(base), true);
assert.equal(validCredits({ ...base, resetAt: 'soon' }), false);
assert.equal(validCredits({ ...base, extra: 1 }), false);
assert.equal(validCredits({ ...base, sources: [{ type: 'ftp', dir: '/' }] }), false);

// 2 the cycle: one calendar month before the reset; a reset in the past rolls forward
assert.equal(iso(cycleOf(base, T0 + D).start), '2026-12-14T13:00:00.000Z');
const rolled = cycleOf(base, Date.parse('2027-01-20T00:00:00Z'));
assert.equal(iso(rolled.reset), '2027-02-14T13:00:00.000Z'); assert.equal(rolled.rolled, true);

// 3 Claude transcripts: a message written twice (two content blocks) counts once; other models are not priced
const proj = join(dir, 'projects', 'p'); mkdirSync(proj, { recursive: true });
const msg = (t, id, u, model = 'big') => JSON.stringify({ timestamp: iso(t), requestId: 'r' + id, message: { id: 'm' + id, model, usage: u } });
writeFileSync(join(proj, 's.jsonl'), [
  msg(T0 + H, 1, { input_tokens: 1000, cache_read_input_tokens: 10000, cache_creation_input_tokens: 500, output_tokens: 100 }),
  msg(T0 + H, 1, { input_tokens: 1000, cache_read_input_tokens: 10000, cache_creation_input_tokens: 500, output_tokens: 100 }),
  msg(T0 + 2 * H, 2, { input_tokens: 0, output_tokens: 50 }, 'small'),
].join('\n'));
// 1000*.001 + 10000*.0001 + 500*.002 + 100*.01 = 1 + 1 + 1 + 1 = 4 credits
let r = seatCredits({ ...base, sources: [{ type: 'claude-transcripts', dir: join(dir, 'projects') }] }, { now: T0 + 7 * H });
assert.equal(r.used, 4); assert.equal(r.remaining, 9996); assert.equal(r.source, 'estimate'); assert.equal(r.unpricedTokens, 50);

// 4 a claude seat with no sources reads its own configDir; a codex session counts the difference between its totals
const tc = (t, inp, cached, out) => JSON.stringify({ timestamp: iso(t), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: inp, cached_input_tokens: cached, output_tokens: out } } } });
const cx = join(dir, 'codex', '2026', '12'); mkdirSync(cx, { recursive: true });
writeFileSync(join(cx, 'a.jsonl'), [JSON.stringify({ type: 'turn_context', payload: { model: 'big' } }).replace('{"model"', '{"model"'), tc(T0 + H, 2000, 1000, 100), tc(T0 + 3 * H, 3000, 2000, 200)].join('\n'));
r = seatCredits({ ...base, sources: [{ type: 'codex-sessions', dir: join(dir, 'codex') }] }, { now: T0 + 7 * H });
// uncached 1000 *.001 + cached 2000 *.0001 + out 200 *.01 = 1 + 0.2 + 2 = 3.2
assert.equal(r.used, 3.2);
r = seatCredits(base, { now: T0 + 7 * H, kind: 'claude', configDir: dir });
assert.equal(r.used, 4, 'the seat config dir is the default source');

// 5 a ledger line, a typed reading, the scaling and the forecast
const ledger = join(dir, 'u.jsonl');
writeFileSync(ledger, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => JSON.stringify({ at: iso(T0 + i * H), model: 'big', output: 10000 })).join('\n')); // 100 credits an hour
const c = { ...base, sources: [{ type: 'jsonl', file: ledger }], stateFile: join(dir, 'l.json') };
assert.equal(seatCredits(c, { now: T0 + 10 * H }).used, 1000);
assert.equal(saveReading(c, 'lots').ok, false);
assert.equal(saveReading(c, '8,000', T0 + 5 * H).ok, true); // the console says 2,000 used by then, our logs said 500
r = seatCredits(c, { now: T0 + 10 * H });
assert.equal(r.source, 'corrected'); assert.equal(r.calib, 3, 'scaling is capped at 3x'); assert.equal(r.remaining, 8000 - 500 * 3);
assert.equal(r.burnPerDay, Math.round(1000 * 3 / (10 / 24))); assert.equal(r.basisHours, 10);
assert.equal(r.lastsToReset, false); assert.ok(Date.parse(r.runOutAt) < Date.parse(r.resetAt));

// 5b a saved reading survives the scans after it (each scan keeps the reading on disk when it writes its cache)
{
  const c2 = { ...c, stateFile: join(dir, 'race.json') };
  seatCredits(c2, { now: T0 + 10 * H }); // a first scan fills the cache
  saveReading(c2, '7000', T0 + 9 * H);
  seatCredits(c2, { now: T0 + 10 * H });
  assert.equal(seatCredits(c2, { now: T0 + 10 * H }).reading.remaining, 7000);
}

// 6 creditsIn counts part of an hour by its share
assert.equal(creditsIn({ [iso(T0)]: { big: [0, 0, 0, 100] } }, base.factors, T0 + H / 2, T0 + H).credits, 0.5);
// 7 the seat price turns credits into dollars, survives the scans, and refuses nonsense
{
  const c3 = { ...c, stateFile: join(dir, 'price.json') };
  assert.equal(seatCredits(c3, { now: T0 + 10 * H }).usdPerCredit, null, 'no price typed: no dollars');
  assert.equal(savePrice(c3, 'abc').ok, false); assert.equal(savePrice(c3, '0').ok, false);
  assert.equal(savePrice(c3, '$200', T0 + 9 * H).ok, true);
  seatCredits(c3, { now: T0 + 10 * H });
  const v = seatCredits(c3, { now: T0 + 10 * H });
  assert.equal(v.price.usd, 200); assert.equal(v.usdPerCredit, 200 / c3.total);
  assert.equal(v.usedUsd, Math.round(v.used * (200 / c3.total) * 100) / 100);
  saveReading(c3, '9000', T0 + 9 * H);
  assert.equal(seatCredits(c3, { now: T0 + 10 * H }).price.usd, 200, 'a reading keeps the price');
}
console.log('seat-credits selftest: 8 groups passed');
