// node builder/press-merge.selftest.mjs: made-up pull requests and a fake GitHub only.
import assert from "node:assert/strict";
import { followUpBody, noteFor, run, view } from "./press-merge.mjs";

const H = "a".repeat(40), OLD = "b".repeat(40), at = (m) => new Date(Date.parse("2026-01-02T12:00:00Z") + m * 60000).toISOString();
const yes = { id: 1, by: "ann", state: "APPROVED", at: at(0), commit: H }, no = { id: 2, by: "bo", state: "CHANGES_REQUESTED", at: at(-60), commit: OLD, url: "https://x/r2" };
const base = { n: 7, url: "https://x/7", title: "T", author: "me", head: H, base: "main", draft: false, fork: false, labels: [], mergeable: "MERGEABLE", state: "BLOCKED", reviewDecision: "CHANGES_REQUESTED",
  reviews: [yes, no], comments: [], threads: [], checks: [], rules: { approvals: 1, lastPush: true, checks: [] }, owners: { groups: [], unowned: [] } };
const policy = { base: "main", ownersGate: true, cto: "boss", unownedBy: "Boss" };
const checked = { head: H, finished: true, points: [{ id: 2, by: "bo", point: "The total in 4.2 is wrong", state: "not done", done: false }, { id: 2, by: "bo", point: "Who pays the fee?", state: "question", done: false }, { id: 2, by: "bo", point: "Fix the link", state: "done", done: true }] };
const see = (p = {}, o = {}) => view({ ...base, ...p }, { me: "me", policy, checked, ...o });

// Approved on the newest commit, an older change request with open points: ready, never by itself.
let v = see();
assert.equal(v.state, "ready"); assert.equal(v.open.length, 2); assert.match(v.line, /ann.*bo is dismissed.*2 open points go/);
// Not his, a draft, held by a label, hands off, not approved on this commit: no line at all.
for (const p of [{ author: "bo" }, { draft: true }, { labels: ["Needs review"] }, { labels: ["Blocked"] }, { reviews: [{ ...yes, commit: OLD }, no] }, { reviews: [no] }, { base: "other" }]) assert.equal(see(p).state, "none", JSON.stringify(p));
assert.equal(see({}, { policy: { ...policy, ignore: [7] } }).state, "none");
// The written rules: an owner, the one who merges files with no owner, and the lead's own change request.
const owned = (o) => ({ owners: { unowned: [], groups: [{ label: "Pages", files: ["pages.md"], owners: ["cy"], secondary: [], ...o }] } });
const waits = (p, re, o) => { const r = see(p, o); assert.equal(r.state, "wait", JSON.stringify(p)); assert.match(r.line, re); };
waits(owned(), /approving review from cy \(or boss\)/);
assert.equal(see({ ...owned(), reviews: [yes, no, { id: 3, by: "cy", state: "APPROVED", at: at(1), commit: H }] }).state, "ready");
assert.equal(see({ ...owned(), reviews: [no, { id: 3, by: "boss", state: "APPROVED", at: at(1), commit: H }] }).state, "ready");
assert.equal(see(owned({ owners: ["me"] })).state, "ready", "your own files need no other owner");
waits({ ...owned(), reviews: [yes, { ...no, by: "cy" }] }, /approving review from cy/);
waits({ owners: { groups: [], unowned: ["rules.md"] }, reviews: [{ ...yes, by: "boss" }, no] }, /Needs Boss's merge: rules.md/);
waits({ owners: { error: "no list" } }, /could not be read/);
waits({ reviews: [yes, { ...no, by: "boss" }] }, /only boss can lift/);
waits({ reviews: [yes, { ...no, commit: H }] }, /same version/);
waits({ mergeable: "CONFLICTING" }, /conflict/); waits({ mergeable: "UNKNOWN" }, /working out/);
waits({ rules: { approvals: 2, checks: [] } }, /1 more approval/); waits({ rules: { approvals: 1, checks: ["ci"] } }, /check not green/);
waits({ partial: true }, /too long/); waits({}, /PR 5/, { openDeps: [5] });
// No list of points yet: wait for it, and after its time the whole review counts as open.
waits({}, /listing which points/, { checked: null }); waits({}, /listing/, { checked: { ...checked, head: OLD } });
v = see({}, { checked: null, waited: true }); assert.equal(v.state, "ready"); assert.equal(v.unlisted.length, 1);
assert.match(noteFor(no, v, { url: "https://x/8" }), /all of it counts as open.*https:\/\/x\/8/s);
assert.equal(see({}, { checked: { head: H, finished: false, points: checked.points } }).unlisted.length, 1, "an unfinished check proves nothing");

// The note names every open point, links the follow-up, and calls only a proven point done.
v = see(); const note = noteFor(no, v, { url: "https://x/8" }), [openPart, donePart] = note.split("In the newest version:");
assert.match(openPart, /total in 4\.2 is wrong \(not done\)/); assert.match(openPart, /Who pays the fee\? \(still needs an answer\)/); assert.match(openPart, /https:\/\/x\/8/);
assert.match(donePart, /Fix the link/); assert.doesNotMatch(donePart, /4\.2|fee/); assert.doesNotMatch(openPart, /Fix the link/);
const body = followUpBody({ ...base }, see({ threads: [{ id: "t1", resolved: false, path: "a.md", comments: [{ by: "cy", body: "typo", url: "https://x/t1" }] }] }));
assert.equal(body.match(/- \[ \]/g).length, 3); assert.match(body, /Nothing here is done yet/); assert.match(body, /@cy: open thread on `a\.md`: typo/); assert.doesNotMatch(body, /Fix the link/);

// The press itself.
async function press({ prs = [{}], job = { n: 7, head: H }, allowed = () => true, fail = 0, noFollow = false, opts = {} } = {}) {
  const calls = []; let i = 0, merged = false;
  const io = { allowed, save: () => {}, log: () => {}, read: async () => { const p = prs[Math.min(i++, prs.length - 1)]; return p === null ? { pr: null, state: "CLOSED" } : { state: merged ? "MERGED" : "OPEN", pr: { ...base, ...p }, opts: { me: "me", policy, checked, ...opts } }; },
    openFollowUp: async (pr, title, b) => { calls.push("follow"); return noFollow ? null : { n: 8, url: "https://x/8" }; }, answerThread: async (id, t) => calls.push("thread " + id),
    dismiss: async (id, t) => calls.push("dismiss " + id), merge: async (pr) => { calls.push("merge " + pr.head); if (fail-- > 0) throw Error("not allowed"); merged = true; } };
  return { r: await run(job, io), calls, job };
}
let p = await press();
assert.deepEqual(p.calls, ["follow", "dismiss 2", "merge " + H]); assert.equal(p.r.do, "merged"); assert.equal(p.r.followUp.n, 8);
p = await press({ prs: [{ threads: [{ id: "t1", resolved: false, path: "a", comments: [] }] }] });
assert.deepEqual(p.calls, ["follow", "thread t1", "dismiss 2", "merge " + H]);
// Nothing open: no follow-up. Nothing at all against it: a plain merge.
p = await press({ opts: { checked: { ...checked, points: [checked.points[2]] } } }); assert.deepEqual(p.calls, ["dismiss 2", "merge " + H]);
p = await press({ prs: [{ reviews: [yes] }] }); assert.deepEqual(p.calls, ["merge " + H]);
// Anything that changed after the press: nothing is dismissed and nothing merges.
for (const prs of [[{ head: OLD }], [null], [{ owners: { groups: [], unowned: ["x.md"] } }], [{}, { head: OLD }], [{}, { labels: ["Blocked"] }], [{}, { reviews: [yes, { ...no, id: 9 }] }], [{}, { threads: [{ id: "new", resolved: false, path: "a", comments: [] }] }]]) {
  p = await press({ prs }); assert.equal(p.r.do, "stop", JSON.stringify(prs)); assert.ok(!p.calls.some((c) => /dismiss|merge|thread/.test(c)), JSON.stringify(p.calls));
}
p = await press({ noFollow: true }); assert.equal(p.r.do, "stop"); assert.ok(!p.calls.some((c) => /dismiss|merge/.test(c)));
p = await press({ allowed: () => false }); assert.deepEqual(p.calls, []);
// A refused merge goes on at the merge, with the same follow-up, and gives up after three tries.
const job = { n: 7, head: H }; p = await press({ job, fail: 1 }); assert.equal(p.r.do, "later"); assert.equal(job.tries, 1);
p = await press({ job, prs: [{ reviews: [yes, { ...no, state: "DISMISSED" }] }] }); assert.deepEqual(p.calls, ["merge " + H]); assert.equal(p.r.followUp.n, 8);
job.tries = 2; p = await press({ job, prs: [{ reviews: [yes] }], fail: 1 }); assert.equal(p.r.do, "stop"); assert.match(p.r.why, /3 tries/);
console.log("press to merge selftest ok");
