// node builder/pickup.selftest.mjs: the pick-up rules, with fake state shaped like real stuck PRs.
import assert from "node:assert/strict";
import { freshAsk, capLift, retryFailedFix, lastFixEnd, pickKey, ASKED_KEY } from "./pickup.mjs";
import { workKey } from "../core/issue-priority.mjs";

const ME = "me", others = (a) => !!a?.login && a.login !== ME && !/\[bot\]$/i.test(a.login), human = () => true;
const rv = (login, state, at, oid, body = "") => ({ author: { login }, state, submittedAt: at, commit: { oid }, body });
const at = (s) => Date.parse(s);

// Five rounds in 24 h, then a new change request on the latest commit.
{
  const head = "c0ffee1", rounds = ["2026-12-21T17:20:00Z", "2026-12-22T05:45:00Z", "2026-12-22T06:30:00Z", "2026-12-22T07:00:00Z", "2026-12-22T09:40:00Z"].map((x) => ({ at: x }));
  const reviews = [rv("bob", "CHANGES_REQUESTED", "2026-12-22T07:35:00Z", "bead001"), rv("bob", "CHANGES_REQUESTED", "2026-12-22T11:40:00Z", head)];
  const ask = freshAsk({ reviews, head, rounds, isOther: others, isHuman: human });
  assert.equal(ask?.submittedAt, "2026-12-22T11:40:00Z");
  const now = at("2026-12-22T16:30:00Z");
  assert.deepEqual(capLift({ rounds, ask, cap: 3, ceiling: 8, now }).capped, false, "a fresh review lifts the cap");
  assert.equal(capLift({ rounds, ask: null, cap: 3, ceiling: 8, now }).capped, true, "same feedback stays capped");
  assert.equal(capLift({ rounds, ask, cap: 3, ceiling: 5, now }).capped, true, "the ceiling still holds");
  // once a round started after the review, the same review is no longer fresh: no second lift on it
  const after = [...rounds, { at: "2026-12-22T16:31:00Z" }];
  assert.equal(freshAsk({ reviews, head, rounds: after, isOther: others, isHuman: human }), null);
  // a review on an older commit, his own review, an approval and a bot do not count
  assert.equal(freshAsk({ reviews: [rv("bob", "CHANGES_REQUESTED", "2026-12-22T12:00:00Z", "old")], head, rounds, isOther: others, isHuman: human }), null);
  assert.equal(freshAsk({ reviews: [rv(ME, "COMMENTED", "2026-12-22T12:00:00Z", head, "x")], head, rounds, isOther: others, isHuman: human }), null);
  assert.equal(freshAsk({ reviews: [rv("bob", "APPROVED", "2026-12-22T12:00:00Z", head)], head, rounds, isOther: others, isHuman: human }), null);
  assert.equal(freshAsk({ reviews: [rv("robo[bot]", "COMMENTED", "2026-12-22T12:00:00Z", head, "x")], head, rounds, isOther: others, isHuman: human }), null);
  // a review a job already dealt with (handledAt after it) is not fresh, even when that job took no round
  assert.equal(freshAsk({ reviews, head, rounds, isOther: others, isHuman: human, handledAt: "2026-12-22T12:00:00Z" }), null);
  // under the cap nothing changes
  assert.equal(capLift({ rounds: rounds.slice(-2), ask: null, cap: 3, ceiling: 8, now }).capped, false);
}

// A fix stopped from the panel, in the state shape kept before fixEnd existed (no fixEnd yet): one failed try on the head and a change request stands on that head.
{
  const head = "face002";
  const p = { handledAt: "2026-12-21T18:20:00.000Z", fixedHead: head, tries: { n: 1, lastAt: "2026-12-21T19:45:00.000Z" }, triesKey: `fix:${head}`, held: null };
  assert.equal(lastFixEnd(p, head).ok, false);
  const r = retryFailedFix({ p, head, askStands: true, triedOut: false, now: at("2026-12-22T16:30:00Z") });
  assert.equal(r?.retry, true, "the stopped fix is tried again");
  // too soon after the end: waits for the back-off
  assert.ok(retryFailedFix({ p, head, askStands: true, triedOut: false, now: at("2026-12-21T19:50:00Z") }).waitUntil);
  // no standing ask, out of tries, held, or a new head: nothing
  assert.equal(retryFailedFix({ p, head, askStands: false, triedOut: false, now: at("2026-12-22T16:30:00Z") }), null);
  assert.equal(retryFailedFix({ p, head, askStands: true, triedOut: true, now: at("2026-12-22T16:30:00Z") }), null);
  assert.equal(retryFailedFix({ p: { ...p, held: "waits for docs" }, head, askStands: true, triedOut: false, now: at("2026-12-22T16:30:00Z") }), null);
  assert.equal(retryFailedFix({ p, head: "newer", askStands: true, triedOut: false, now: at("2026-12-22T16:30:00Z") }), null);
  // a state that never recorded tries.lastAt falls back to the job's end time, so the back-off still holds
  const noLast = { ...p, tries: { n: 1 }, jobEndedAt: "2026-12-22T16:20:00Z" };
  assert.ok(retryFailedFix({ p: noLast, head, askStands: true, triedOut: false, now: at("2026-12-22T16:30:00Z") }).waitUntil);
  // the daily limit: two retries in 24 h, then it waits for something new
  const two = { ...p, fixRetries: [{ at: "2026-12-22T10:00:00Z" }, { at: "2026-12-22T12:00:00Z" }] };
  assert.equal(retryFailedFix({ p: two, head, askStands: true, triedOut: false, now: at("2026-12-22T16:30:00Z") }), null);
  // the second retry waits longer than the first
  const one = { ...p, fixRetries: [{ at: "2026-12-22T16:00:00Z" }], tries: { n: 1, lastAt: "2026-12-22T16:10:00Z" } };
  assert.ok(retryFailedFix({ p: one, head, askStands: true, triedOut: false, now: at("2026-12-22T16:50:00Z") }).waitUntil, "60 min after the first retry");
  assert.equal(retryFailedFix({ p: one, head, askStands: true, triedOut: false, now: at("2026-12-22T17:11:00Z") }).retry, true);
}

// fixEnd written from now on: a stop of the whole builder is retried, a job that asked for a person is not, a finished
// fix is not.
{
  const head = "abc", base = { triesKey: `fix:${head}`, tries: { n: 1, lastAt: "2026-12-22T10:00:00Z" } }, now = at("2026-12-22T16:30:00Z");
  const end = (x) => ({ ...base, fixEnd: { head, ok: false, at: "2026-12-22T10:00:00Z", ...x } });
  assert.match(retryFailedFix({ p: end({ stopped: true }), head, askStands: true, triedOut: false, now }).why, /stopped from the panel/);
  assert.equal(retryFailedFix({ p: end({ needsPerson: true }), head, askStands: true, triedOut: false, now }), null);
  assert.equal(retryFailedFix({ p: end({ ok: true }), head, askStands: true, triedOut: false, now }), null);
  assert.match(retryFailedFix({ p: end({ reason: "time cap, nothing pushed" }), head, askStands: true, triedOut: false, now }).why, /time cap/);
}

// A fix a person asked for goes before Do next builds; other routine fixes keep their place.
{
  const doNextBuild = workKey("build", 0), routineFix = workKey("fix", 4), doNextPrFix = workKey("fix", 0), unstick = workKey("fix", 4, { unstick: true });
  const asked = pickKey(routineFix, { kind: "fix", asked: true });
  assert.equal(asked, ASKED_KEY);
  assert.ok(asked < doNextBuild && asked > doNextPrFix && asked > unstick && asked > workKey("merge", 4));
  assert.equal(pickKey(routineFix, { kind: "fix" }), routineFix);
  assert.equal(pickKey(routineFix, { kind: "fix", asked: true }, false), routineFix, "off switch");
  assert.equal(pickKey(doNextPrFix, { kind: "fix", asked: true }), doNextPrFix, "never moves a job down");
  assert.equal(pickKey(workKey("build", 4), { kind: "build", asked: true }), workKey("build", 4));
}
console.log("pickup selftest: ok");
