import assert from "node:assert/strict";
import { blockersIn, lineOf, watchApproved } from "./pr-line.mjs";

const APP = "acme/app", DOCS = "acme/docs";
const pr = (n, o = {}) => ({ repo: APP, n, head: "a", decision: "REVIEW_REQUIRED", mergeable: "MERGEABLE", merge: "BLOCKED", labels: [], body: "", ...o });
const ctx = (list = [], o = {}) => ({ on: true, home: APP, docsRepo: DOCS, closed: new Set(), prs: new Map(list.map((p) => [`${p.repo}#${p.n}`, p])), ...o });

assert.deepEqual(blockersIn("Waits for Docs PR 12: https://x (words)\nBlocked on: Docs 12\nBlocked on: issue 30", APP, DOCS), [{ kind: "pr", repo: DOCS, n: 12 }, { kind: "issue", repo: APP, n: 30 }]);
assert.deepEqual(blockersIn("Waits for Docs PR 7: [Docs #7](https://x)\n- From the approval on, the line waits for the order's read.", APP, DOCS), [{ kind: "pr", repo: DOCS, n: 7 }]);

// An approved PR shows the last thing in the chain, not only the first one.
const docs = pr(12, { repo: DOCS, decision: "CHANGES_REQUESTED", mergeable: "CONFLICTING" });
const held = pr(1, { decision: "APPROVED", labels: ["Blocked"], body: "Blocked on: Docs 12" });
let l = lineOf(held, ctx([docs]));
assert.equal(l.status, "Approved, blocked"); assert.equal(l.by, "pitwall");
assert.equal(l.waitsFor, "Docs PR 12 to merge. There: Pitwall to take the newest version in.");
assert.equal(l.target, `${DOCS}#12`, "the move is on the docs PR");
l = lineOf(held, ctx([{ ...docs, questions: 2 }]));
assert.equal(l.by, "you"); assert.match(l.waitsFor, /Pitwall to take the newest version in, and your answer to 2 questions/);
assert.equal(lineOf(pr(5, { questions: 1 }), ctx()).waitsFor, "Your answer to 1 question.");
assert.equal(lineOf(pr(5, { stop: "You: 6 fix rounds in one day." }), ctx()).by, "you");
assert.equal(lineOf(pr(5, { other: true, decision: "APPROVED", merge: "CLEAN" }), ctx()).status, "Assigned to you", "a teammate's PR is shown, never moved");
assert.equal(lineOf(held, ctx([], { closed: new Set([`${DOCS}#12`]) })).by, "you", "a label with nothing open behind it is said, never silent");
const loop = lineOf(held, ctx([pr(12, { repo: DOCS, labels: ["Blocked"], body: "Blocked on: PR 1" })]));
assert.equal(typeof loop.waitsFor, "string");
const a = pr(1, { labels: ["Blocked"], body: "Blocked on: PR 2" }), b = pr(2, { labels: ["Blocked"], body: "Blocked on: PR 1" });
assert.match(lineOf(a, ctx([a, b])).waitsFor, /block each other/);

assert.equal(lineOf(pr(3, { decision: "APPROVED", merge: "CLEAN" }), ctx()).status, "Ready to merge");
assert.equal(lineOf(pr(3, { decision: "APPROVED", merge: "CLEAN", points: 2 }), ctx()).by, "pitwall");
assert.equal(lineOf(pr(3, { decision: "APPROVED", mergeable: "CONFLICTING" }), ctx()).status, "Approved, has a conflict");
assert.equal(lineOf(pr(3, { decision: "CHANGES_REQUESTED", changesBy: ["ann"], askedAgain: ["ann"] }), ctx()).by, "person");
assert.equal(lineOf(pr(3, { decision: "CHANGES_REQUESTED", changesBy: ["ann", "bob"] }), ctx()).waitsFor, "Pitwall to handle the points of ann and bob.");
assert.equal(lineOf(pr(3, { decision: "APPROVED", merge: "CLEAN" }), ctx([], { on: false })).status, "Paused");
assert.equal(lineOf(pr(3, { job: "fix" }), ctx()).status, "Being fixed now");
for (const o of [{}, { draft: true }, { checks: "red" }, { checks: "running" }, { handsOff: true }, { decision: "APPROVED" }]) {
  const x = lineOf(pr(4, o), ctx()); assert.ok(x.status && x.waitsFor && x.by, JSON.stringify(o));
}

// Paused for now: said on the row, no alarm, and a PR that is ready still merges.
l = lineOf(pr(6, { paused: "The release to be done first.", mergeable: "CONFLICTING" }), ctx()); assert.equal(l.status, "Paused for now"); assert.equal(l.by, "later"); assert.equal(l.waitsFor, "The release to be done first.");
assert.equal(lineOf(pr(6, { paused: "x", decision: "APPROVED", merge: "CLEAN" }), ctx()).status, "Ready to merge");
assert.equal(lineOf(pr(6, { paused: "x", job: "fix" }), ctx()).status, "Being fixed now", "running work finishes");
assert.equal(lineOf(pr(6, { paused: "x", decision: "APPROVED", mergeable: "CONFLICTING" }), ctx()).status, "Approved, paused");
// The watch: nothing for a PR that waits on a person, a push after 30 minutes, a card after 2 hours, a fresh start on a change.
const T = 1_800_000_000_000, m = 60_000, line = { repo: APP, n: 9, head: "a", decision: "APPROVED", status: "Approved, has a conflict", waitsFor: "x", by: "pitwall" };
let w = watchApproved([line], {}, { now: T }); assert.equal(w[`${APP}#9`].act, null);
assert.equal(watchApproved([line], w, { now: T + 29 * m })[`${APP}#9`].act, null);
assert.equal(watchApproved([line], w, { now: T + 31 * m })[`${APP}#9`].act, "push");
assert.equal(watchApproved([line], w, { now: T + 121 * m })[`${APP}#9`].act, "card");
assert.equal(watchApproved([{ ...line, head: "b" }], w, { now: T + 121 * m })[`${APP}#9`].min, 0);
assert.equal(watchApproved([{ ...line, by: "person" }], {}, { now: T })[`${APP}#9`].act, null);
assert.equal(watchApproved([{ ...line, by: "later" }], w, { now: T + 999 * m })[`${APP}#9`].act, null, "a paused PR raises no alarm");
assert.deepEqual(watchApproved([{ ...line, decision: "REVIEW_REQUIRED" }, { ...line, draft: true }], {}, { now: T }), {});
const busy = new Set([DOCS]), far = { ...line, target: `${DOCS}#12` };
w = watchApproved([far], {}, { now: T });
assert.equal(watchApproved([far], w, { now: T + 121 * m, busy })[`${APP}#9`].act, null, "waiting its turn is no alarm");
assert.equal(watchApproved([far], w, { now: T + 361 * m, busy })[`${APP}#9`].act, "card", "but not for ever");
console.log("pr-line: ok");
assert.equal(lineOf(pr(6,{claimedBy:"external"}),ctx()).status,"Reserved by other session");
assert.equal(lineOf(pr(6,{claimedBy:"external",claimActive:true}),ctx()).status,"Being fixed now");
assert.equal(lineOf(pr(6,{claimedBy:"external",draft:true,ownerHold:"Owner paused it"}),ctx()).status,"Draft, paused");

{const q=lineOf({repo:'o/docs',n:12,draft:true,autoReadyDraft:true,stop:'Draft readiness: the check waits: A fix job still uses this clone (o/docs#15)'},{on:true});if(q.by!=='pitwall'||!q.waitsFor.includes('#15'))throw Error('Busy clone never needs a human');}
