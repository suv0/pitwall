// node core/seats.selftest.mjs: the seat provider kind (no meter, resting state, end-of-seat reminder).
import assert from 'node:assert/strict';
import { seatList, seatCards, validSeat } from './seats.mjs';
import { providersFor } from './providers.mjs';

const NOW = Date.parse('2026-12-20T12:00:00Z'), DAY = 864e5;
const seat = (endsAt, extra = {}) => ({ id: 'teamseat', label: 'Team seat', kind: 'claude', configDir: '/x', models: [{ id: 'big', tier: 4 }], seat: { endsAt, restFile: '/rest.json', ...extra } });
const rest = (j) => () => j;

// 1 config: the seat field is validated, unknown keys and bad dates refused
assert.equal(validSeat({ endsAt: '2027-01-13', restFile: '/r.json', remindDays: 7 }), true);
assert.equal(validSeat({ endsAt: 'soon' }), false);
assert.equal(validSeat({ cost: 1 }), false);
assert.equal(providersFor({ providers: [seat('2027-01-13')] })[0].seat.endsAt, '2027-01-13');
assert.throws(() => providersFor({ providers: [{ ...seat('2027-01-13'), seat: { endsAt: 'never' } }] }), /seat/);

// 2 no meter: a seat row carries no usage numbers at all
const [row] = seatList([seat('2027-01-13')], { now: NOW, read: rest(null) });
assert.equal(row.meter, 'none'); assert.equal('week' in row || 'fiveHour' in row, false);
assert.equal(row.resting, null, 'a missing rest file means not resting');

// 3 resting: until in the future shows with its reason; a past until does not
assert.deepEqual(seatList([seat('2027-01-13')], { now: NOW, read: rest({ until: new Date(NOW + 3600e3).toISOString(), why: 'API 529' }) })[0].resting.why, 'API 529');
assert.equal(seatList([seat('2027-01-13')], { now: NOW, read: rest({ until: new Date(NOW - 1).toISOString(), why: 'old' }) })[0].resting, null);

// 4 reminder: 8 days out none, 7 days out a card, past the end an ended card
const at = (days) => seatList([seat(new Date(NOW + days * DAY).toISOString())], { now: NOW, read: rest(null) });
assert.equal(seatCards(at(8)).length, 0);
const c7 = seatCards(at(7), { picks: [{ role: 'reviewer', provider: 'teamseat' }] });
assert.equal(c7.length, 1); assert.match(c7[0].text, /ends in 7 days/); assert.match(c7[0].status, /reviewer pick/); assert.equal(c7[0].owner, 'you');
const ended = seatCards(at(-1)); assert.equal(ended.length, 1); assert.equal(ended[0].severity, 'high'); assert.match(ended[0].text, /ended/);
assert.equal(at(-1)[0].ended, true);

// 5 a provider without seat is never a seat, and a seat with no end date never reminds
assert.equal(seatList([{ id: 'codex', models: [] }]).length, 0);
assert.equal(seatCards(seatList([{ ...seat(undefined), seat: { restFile: '/r' } }], { now: NOW, read: rest(null) })).length, 0);

// 6 OpenRouter is no longer special: only legworkOnly restricts a provider
const cli = { id: 'openrouter', kind: 'cli', models: [{ id: 'm', tier: 1 }], tools: ['read'], command: ['tool'] };
assert.equal(providersFor({ providers: [cli] })[0].legworkOnly, undefined);
assert.throws(() => providersFor({ providers: [{ ...cli, legworkOnly: true }] }), /legwork/);

// 7 credits: a seat with a credit allowance gets the estimate; a bad credits block is refused
const cr = { total: 1000, resetAt: '2027-01-10T00:00:00Z', stateFile: '/s.json', factors: { big: { output: 1 } } };
assert.equal(validSeat({ credits: cr }), true);
assert.equal(validSeat({ credits: { ...cr, total: 0 } }), false);
assert.equal(validSeat({ credits: { ...cr, factors: { big: { tokens: 1 } } } }), false);
const withCr = seatList([{ ...seat('2027-01-13'), seat: { credits: cr } }], { now: NOW, read: rest(null), credits: () => ({ usedPct: 10 }) })[0];
assert.equal(withCr.meter, 'credits'); assert.equal(withCr.credits.usedPct, 10);
assert.equal(seatList([seat('2027-01-13')], { now: NOW, read: rest(null) })[0].credits, null, 'no allowance, no credits');
console.log('seats selftest: 7 groups passed');
