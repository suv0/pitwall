import assert from "node:assert/strict";
import { permissionGrantProblems, applyVerify, changedFacts, compactDiff, diffLines, family, familyHits, findingsOf, landingList, mergeFindings, openLines, ownerCall, parseJson, patchKey, preCheckSection, pushNeeded, quoted, report, runCheck, settings, versionProblems } from "./pr-check.mjs";
import { decide, finish, mergeCards, checkFirst, pass } from "../builder/repo-prs.mjs";

// off unless a repository turns it on
assert.equal(settings({}).enabled, false);
assert.equal(settings({ maxRounds: null }).maxRounds, 3);

const patch = "diff --git a/guide.md b/guide.md\n--- a/guide.md\n+++ b/guide.md\n@@ -1,3 +1,3 @@\n Title\n-The kettle keeps water warm for ten minutes after `boilWater` ends.\n+The kettle keeps water warm for twenty minutes after `boilWater` ends.\n end";
assert.deepEqual(diffLines(patch).get("guide.md").added.map((a) => a.n), [2]);
const facts = changedFacts(patch);
assert.ok(facts.names.includes("boilWater"));
assert.ok(facts.phrases.length);
const files = { "guide.md": "Title\nThe kettle keeps water warm for twenty minutes after `boilWater` ends.\nend", "faq.md": "Q\nThe kettle keeps water warm for ten minutes after `boilWater` ends.\nWhether it beeps is still undecided." };
const read = (p) => files[p] ?? null;
const hits = familyHits(facts, Object.keys(files), read, { changed: diffLines(patch) });
assert.ok(hits.flatMap((h) => h.hits).some((h) => h.path === "faq.md" && h.line === 2), "the old statement elsewhere is a lead");
assert.ok(!hits.flatMap((h) => h.hits).some((h) => h.path === "guide.md"), "the changed line itself is not");
assert.equal(openLines(new Map([["faq.md", { added: [] }]]), read)[0].line, 3);
assert.equal(landingList(["docs/a.md"], [{ when: "^docs/", needs: "INDEX.md", what: "row" }])[0].changedToo, false);

const long = "x".repeat(700) + " [-old-]{+new+} " + "y".repeat(700);
const cut = compactDiff(long);
assert.ok(cut.includes("[-old-]{+new+}") && cut.length < 700);

const ver = { line: "^Version: ([0-9.]+)", noteLine: "^Status:", noteNumber: "(?<=At )[0-9]+\\.[0-9]+" };
const stale = () => "Version: 2.5\nStatus: At 2.4, a change. Later 2.5 too.";
assert.equal(versionProblems(["i.md"], stale, ver)[0].quote, "2.4", "the note's opening number must equal the version line, however often the new number appears");
assert.equal(versionProblems(["i.md"], () => "Version: 2.5\nStatus: At 2.5, fine.", ver).length, 0);

assert.equal(parseJson('words\n```json\n{"findings": []}\n```').findings.length, 0);
assert.equal(parseJson("no json here"), null);
assert.equal(findingsOf({ findings: [{ problem: "p" }, { nothing: 1 }] }).length, 1);
assert.equal(findingsOf("x"), null);
assert.equal(quoted(read, "faq.md", "still undecided"), true);
assert.equal(quoted(read, "faq.md", "never written"), false);
assert.equal(mergeFindings([{ file: "a", line: 3, problem: "the old time of ten minutes stands here" }, { file: "a", line: 4, problem: "old ten minutes time still stands", severity: "must" }]).length, 1);

// settled or the owner's: any doubt is the owner's
const proof = { path: "faq.md", quote: "still undecided", source: "decision" };
assert.equal(ownerCall({ answers: 1, ownerTopic: false, proof }, proof), false);
for (const v of [{ answers: 2, ownerTopic: false, proof }, { answers: 1, ownerTopic: true, proof }, { answers: 1, proof }, { answers: 1, ownerTopic: false, proof: { ...proof, source: "other" } }])
  assert.equal(ownerCall(v, proof), true);

// verify and scope
const f = (n) => ({ severity: "must", file: "faq.md", line: n, problem: "p" + n });
const v = applyVerify([f(1), f(2), f(3), f(4), f(5)], { verdicts: [
  { id: 0, verdict: "real", proof, answers: 1, ownerTopic: false },
  { id: 1, verdict: "real", proof, scope: "extra", scopeWhy: "more than asked", risk: false },
  { id: 2, verdict: "real", proof, scope: "extra", risk: true },
  { id: 3, verdict: "not", proof },
] }, read);
assert.deepEqual([v.real.length, v.extra.length, v.dropped.length, v.unsure.length], [2, 1, 1, 1]);
assert.equal(v.extra[0].leftOut, "more than asked");
assert.ok(v.real.some((x) => x.risk), "a risk is never left out as extra scope");
assert.equal(applyVerify([f(1)], { verdicts: [{ id: 0, verdict: "real", proof: { path: "faq.md", quote: "made up words" } }] }, read).unsure.length, 1, "a quote that is not there proves nothing");

// the loop: stops clean, stops at a limit, never counts extra scope
const must = { severity: "must", file: "a", problem: "the kettle note is stale", owner: false };
let n = 0;
let r = await runCheck({ cfg: settings({ maxRounds: 3 }), io: { find: async () => ({ findings: [must], usd: 1 }), verify: async () => ({ real: n++ ? [] : [must], unsure: [], dropped: [], extra: [{ ...must, leftOut: "x" }] }), fix: async () => ({ changed: true }) } });
assert.equal(r.status, "clean");
assert.equal(r.rounds, 2);
assert.equal(r.extra.length, 1);
r = await runCheck({ cfg: settings({ maxRounds: 2 }), io: { find: async () => ({ findings: [must] }), verify: async () => ({ real: [must], unsure: [], dropped: [] }), fix: async () => ({ changed: true }) } });
assert.equal(r.status, "limit");
assert.match(r.why, /limit of 2 rounds/);
assert.equal(settings({}).maxUsd, null, "no cost cap by default");
assert.equal((await runCheck({ cfg: settings({}), io: { find: async () => ({ findings: [], usd: 500 }) } })).status, "clean", "cost never stops a check");
assert.equal((await runCheck({ cfg: settings({}), io: { find: async () => ({ findings: [], partial: "1 of 1 readers say they did not read everything" }) } })).status, "error", "half read is never clean");
r = await runCheck({ cfg: settings({ maxUsd: 1 }), io: { find: async () => ({ findings: [must], usd: 2 }), verify: async () => ({ real: [must], unsure: [], dropped: [] }), fix: async () => ({ changed: true }) } });
assert.equal(r.status, "limit");
r = await runCheck({ cfg: settings({}), io: { find: async () => ({ findings: [], failed: "no model" }) } });
assert.equal(r.status, "error");
assert.match(report({ why: "w", rounds: 1, usd: 0, real: [must], unsure: [], extra: [{ file: "a", problem: "q", leftOut: "why" }] }), /Left out as extra scope: 1/);
assert.match(preCheckSection({ maxRounds: 2 }, { script: "s.mjs", base: "main", runDir: "run" }), /Stop after 2 runs/);

// no push only for notes once the approvals stand
assert.equal(pushNeeded({ approved: true }), false);
assert.equal(pushNeeded({ approved: true, conflict: true }), true);
assert.equal(pushNeeded({ approved: false }), true);
const H = "a".repeat(40), T = Date.parse("2026-01-02T12:00:00Z"), at = new Date(T - 3600000).toISOString();
const pr = { n: 1, title: "t", head: H, base: "main", labels: [], mergeable: "MERGEABLE", state: "CLEAN", requested: [], threads: [], comments: [],
  reviews: [{ by: "ann", state: "APPROVED", at, commit: H, body: "nit: a small point" }], checks: [{ name: "ci", state: "SUCCESS" }], rules: { approvals: 1, lastPush: true } };
const o = { me: "me", base: "main", now: T };
assert.equal(decide(pr, {}, o).do, "fix", "as before when the rule is off");
assert.equal(decide(pr, {}, { ...o, holdPushes: true }).do, "merge");
assert.equal(decide({ ...pr, mergeable: "CONFLICTING" }, {}, { ...o, holdPushes: true }).do, "fix", "a conflict still gets its job");

// cards: none dropped, near repeats merged
const cards = Array.from({ length: 40 }, (_, i) => ({ id: "c" + i, point: `question number${i} about topic${i} alone${i}`, status: "open", options: [], raisedBy: ["a"] }));
assert.equal(mergeCards(cards, []).length, 30, "as before when the rule is off");
assert.equal(mergeCards(cards, [], { keep: true }).length, 40);
const twins = mergeCards([{ id: "1", point: "a", question: "Should the list name the bell button after help", status: "open", options: [], raisedBy: ["a"] }],
  [{ id: "2", point: "b", question: "Should the list name a bell button after help", status: "open", options: [], raisedBy: ["b"] }], { keep: true });
assert.equal(twins.length, 1);
assert.deepEqual(twins[0].raisedBy, ["a", "b"]);
const st = { job: { key: "k" }, prs: {} };
finish(st, { outcome: "fixed", decisions: Array.from({ length: 25 }, (_, i) => `point${i} only${i} here${i}`) }, T, { keep: true });
assert.equal(st.prs.k.decisions.length, 25);

// review is asked only after a clean check
const d = { do: "wait", why: "asked", request: ["ann"] }, stamp = () => at, run = (res, s = {}) => checkFirst({}, { head: H }, s, d, { io: { reviewCheck: async () => res }, policy: {}, stamp });
assert.equal(await run({ status: "clean" }), d);
const fix = await run({ status: "findings", findings: [{ severity: "must", owner: false }] });
assert.equal(fix.do, "fix");
assert.equal((await run({ status: "findings", findings: [{ severity: "must", owner: true }], why: "1 to fix or decide." })).on, "you");
assert.match((await run({ status: "findings", findings: [{ severity: "must", owner: false }] }, { checkRounds: 3 })).why, /limit of 3/);
const busy = {};
assert.equal((await run({ status: "error", retry: true, why: "no model" }, busy)).on, "time");
assert.equal(busy.check, undefined);

// through a whole pass: with findings nobody is asked, and one fix job starts
const asked = [], jobs = [];
const open = { ...pr, mergeable: "MERGEABLE", state: "BLOCKED", checks: [], reviews: [{ by: "ann", state: "CHANGES_REQUESTED", at, commit: H, body: "no" }], comments: [{ by: "me", at: new Date(T - 60000).toISOString(), body: "done" }] };
const io = (status) => ({ me: "me", policy: async () => ({ base: "main", reviewCheck: true }), list: async () => [open], read: async () => open, holder: () => null, claim: () => true, release: () => {}, allowed: () => true,
  request: async () => asked.push(1), fix: async (row, p, x) => { jobs.push(x); return { id: 1 }; }, reviewCheck: async () => ({ status, findings: status === "clean" ? [] : [{ severity: "must", owner: false }] }) });
await pass({ rows: [{ repo: "o/r", mode: "follow" }], state: {}, io: io("findings"), now: () => T });
assert.deepEqual([asked.length, jobs.length], [0, 1]);
await pass({ rows: [{ repo: "o/r", mode: "follow" }], state: {}, io: io("clean"), now: () => T });
assert.equal(asked.length, 1);

console.log("pr-check selftest ok");

// from the fresh review: proof must stand on the base, risk always counts, a lost reader is never "clean"
const ok = { verdicts: [{ id: 0, verdict: "real", proof, answers: 1, ownerTopic: false }] };
assert.equal(applyVerify([f(1)], ok, read, read).real[0].owner, false);
assert.equal(applyVerify([f(1)], ok, read, () => null).real[0].owner, true, "a line the PR added cannot settle its own point");
assert.equal(applyVerify([f(1)], { verdicts: [{ id: 0, verdict: "real", proof: { path: "_check/findings.json", quote: "still undecided" } }] }, () => "still undecided").unsure.length, 1);
assert.equal(applyVerify([f(1)], { verdicts: [{ id: 0, verdict: "unsure", scope: "extra" }] }, read).extra.length, 0, "no plain 'no risk', not left out");
const none = { real: [], unsure: [], dropped: [] };
assert.equal((await runCheck({ cfg: settings({}), io: { find: async () => ({ findings: [{ ...must, severity: "optional" }] }), verify: async () => ({ ...none, real: [{ ...must, severity: "optional", risk: true }] }) } })).status, "findings");
assert.equal((await runCheck({ cfg: settings({}), io: { find: async () => ({ findings: [], partial: "1 of 2 readers did not finish" }) } })).status, "error");
assert.equal(family("claude-opus-4-8"), family("opus"));
// lane: notes hold only for approvals, never over a plain comment
assert.equal(decide({ ...pr, comments: [{ by: "bo", at: new Date(T).toISOString(), body: "this loses money" }] }, {}, { ...o, holdPushes: true }).do, "fix");
// cards with other numbers or other threads stay apart
const q = (id, question, link = null) => ({ id, point: id, question, link, status: "open", options: [], raisedBy: [] });
assert.equal(mergeCards([q("1", "Should the refund wait after seven days 7 pass")], [q("2", "Should the refund wait after seven days 30 pass")], { keep: true }).length, 2);
// a fix that changed nothing is not started again on the same head
const once = { check: { head: H, status: "findings", findings: [{ severity: "must", owner: false }], fixTried: true, at } };
assert.equal((await checkFirst({}, { head: H }, once, d, { io: {}, policy: {}, stamp })).on, "you");
console.log("review follow-ups ok");

assert.equal(applyVerify([f(1)], { verdicts: [{ id: 0, verdict: "not", proof: { path: "_check\\findings.json", quote: "still undecided" } }] }, () => "still undecided").dropped.length, 0);
assert.equal(decide({ ...pr, reviews: [{ ...pr.reviews[0], body: "minor: the token is logged" }] }, {}, { ...o, holdPushes: true }).do, "fix");
const both = mergeCards([q("1", "Should the profile page show the phone number to buyers")], [q("2", "Should the profile page show the phone number to dealers")], { keep: true });
assert.ok(both.map((c) => c.question).join(" ").includes("to dealers"), "no question disappears");
console.log("second review follow-ups ok");

// The same content has the same key: a new version number or note number buys no second check.
const doc = (name, v, at, body) => `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,3 +1,3 @@\n-**Version:** 1.1\n+**Version:** ${v}\n-**Status:** At 1.1, first.\n+**Status:** At 1.1, first. At ${at}, the fee line.\n ${body}\n+A fee of 2.5 percent.\n`;
assert.equal(patchKey(doc("a.md", "1.2", "1.2", "x")), patchKey(doc("a.md", "1.7", "1.7", "x")));
assert.notEqual(patchKey(doc("a.md", "1.2", "1.2", "x")), patchKey(doc("a.md", "1.2", "1.2", "x").replace("2.5", "3.5")), "a changed figure in the text is new content");
const index = (note) => doc("INDEX.md", "2.9", "2.9", "x").replace("first.", note);
assert.equal(patchKey(index("first.")), patchKey(index("first. Somebody else's note.")), "a base merge in the index buys no second check");
console.log("content key ok");

// A check in parts: a full answer is kept, a part that is not full is read again, then by the other model; an empty one is read twice.
{
  const { PARTS, inTurn, partPrompt, readPart } = await import("./pr-check.mjs");
  const hit = { findings: [{ problem: "x" }], full: true, usd: 1 }, empty = { findings: [], full: true, usd: 1 }, half = { findings: [{ problem: "h" }], full: false, usd: 1 }, broke = { findings: null, full: false, failed: "limit", usd: 0 };
  const run = async (first, other, saved) => { const asked = []; const q = { first: [...first], other: [...other] }; const io = { saved: () => saved, first: async () => (asked.push("first"), q.first.shift()), other: async () => (asked.push("other"), q.other.shift()) }; return { ...(await readPart("walk", io)), asked: asked.join() }; };
  assert.deepEqual((({ asked, full, usd }) => ({ asked, full, usd }))(await run([hit], [])), { asked: "first", full: true, usd: 1 });
  assert.deepEqual((({ asked, usd }) => ({ asked, usd }))(await run([], [], hit)), { asked: "", usd: 0 }, "a saved full answer costs nothing");
  assert.equal((await run([hit], [], half)).asked, "first", "a saved half answer is not used");
  const again = await run([half, hit], []); assert.equal(again.asked, "first,first"); assert.equal(again.findings.length, 2, "what the half read found is kept");
  assert.equal((await run([broke, broke], [hit])).asked, "first,first,other"); assert.equal((await run([broke, broke], [hit])).full, true);
  const gone = await run([broke, broke], [broke, broke]); assert.equal(gone.full, false); assert.equal(gone.failed, "limit");
  assert.equal((await run([empty], [hit])).asked, "first,other", "nothing found is confirmed"); assert.equal((await run([empty], [broke, broke])).full, false, "an empty part nobody confirmed is not full");
  assert.equal((await run([empty], [empty])).full, true);
  assert.equal((await run([broke, broke], [empty, broke])).full, false, "one empty answer of the fallback is not enough"); assert.equal((await run([broke, broke], [empty, empty])).full, true);
  const back = await run([hit], [], half); assert.equal(back.findings.length, 2, "a half answer saved before a stop is carried on"); assert.equal(back.full, true);
  const { stillOpen } = await import("./pr-check.mjs"), was = [{ problem: "a", severity: "must" }, { problem: "b" }, { problem: "c", kept: "proof" }, { problem: "d" }];
  assert.deepEqual(stillOpen(was, [{ i: 0, state: "open" }, { i: 1, state: "fixed" }]).map((x) => x.problem), ["a", "d"], "only a point called fixed or kept with proof goes"); assert.equal(stillOpen(was, null).length, 3);
  let most = 0, now = 0; const order = await inTurn([1, 2, 3, 4, 5], 2, async (x) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; return x * 2; });
  assert.deepEqual(order, [2, 4, 6, 8, 10]); assert.equal(most, 2);
  for (const p of Object.keys(PARTS)) assert.ok(partPrompt(p).includes(PARTS[p]));
  const { report } = await import("./pr-check.mjs");
  const drop = { why: "w", rounds: 1, usd: 0, dropped: [{ file: "a", problem: "p", why: "because" }] }; assert.ok(!report(drop).includes("not kept"), "nothing changes with parts off");
  assert.match(report(drop, { showDropped: true }), /Checked and not kept \(1\)[\s\S]*Why not: because/);
  console.log("check in parts ok");
}

// One full read per pull request: the next one is short while the author changed little since that full read.
{
  const { mayBeShort, mayBoundedBaseDelta, partPrompt } = await import("./pr-check.mjs"), was = { coverageComplete: true, partial: null, status: "findings", rules: "r1" }, size = { ownLines: 50, wholeLines: 200, rules: "r1" };
  assert.equal(mayBeShort(was, size), true); assert.equal(mayBeShort({ ...was, status: "clean" }, size), true); assert.equal(mayBeShort(null, size), false);
  assert.equal(mayBeShort({ ...was, coverageComplete: undefined }, size), false); assert.equal(mayBeShort({ ...was, coverageComplete: false, parts: true }, size), false);
  assert.equal(mayBeShort({ ...was, partial: "1 of 5 parts" }, size), false); assert.equal(mayBeShort({ ...was, status: "error" }, size), false);
  assert.equal(mayBeShort(was, { ...size, rules: "r2" }), false, "the reader is told to look for other things now"); assert.equal(mayBeShort({ ...was, rules: undefined }, { ...size, rules: undefined }), false);
  assert.equal(mayBeShort(was, { ...size, ownLines: 400, wholeLines: 1000 }), false, "really big"); assert.equal(mayBeShort(was, { ...size, ownLines: 290, wholeLines: 1000 }), true);
  assert.equal(mayBeShort(was, { ...size, ownLines: 40, wholeLines: 20 }), true, "a small pull request too"); assert.equal(mayBeShort(was, { ...size, ownLines: NaN }), false);
  const x = { short: true, sinceLines: 67, sinceFiles: 7, compactChars: 86301 }; assert.equal(mayBoundedBaseDelta(x), true);
  for (const v of [{ short: false }, { sinceLines: 101 }, { sinceFiles: 11 }, { compactChars: 96001 }]) assert.equal(mayBoundedBaseDelta({ ...x, ...v }), false);
  assert.match(partPrompt("again"), /earlier\.json[\s\S]*since\.patch[\s\S]*base-since\.patch[\s\S]*context-since\.md/);
  const r = await runCheck({ cfg: settings({}), io: { find: async () => ({ findings: [], partial: "1 of 5 parts" }) } }); assert.equal(r.partial, "1 of 5 parts");
  console.log("one full read, then short ones ok");
}
// An earlier point leaves only when both reads say so, or when somebody kept it with a proof.
{
  const { carryOver, dropFixed, applyVerify, mergeFindings } = await import("./pr-check.mjs"), p = (problem, more = {}) => ({ severity: "must", file: "a.md", line: 1, problem, ...more });
  const list = carryOver([p("one"), p("two"), p("three"), p("four"), p("kept", { kept: "proof" })], [0, 1, 2].map((i) => ({ i, state: "fixed" })));
  assert.deepEqual(list.map((f) => [f.problem, !!f.saidFixed, !!f.stillOpen]), [["one", true, false], ["two", true, false], ["three", true, false], ["four", false, true]]);
  const got = dropFixed(applyVerify(list, { verdicts: [{ id: 0, verdict: "not" }, { id: 1, verdict: "real" }, { id: 3, verdict: "not" }] }, () => null));
  assert.deepEqual(got.unsure.map((f) => f.problem), ["two", "three", "four"], "called real, left out by the second read, never called fixed: all stay"); assert.deepEqual(got.dropped.map((f) => f.problem), ["one"]);
  assert.equal(mergeFindings([p("the same words here", { saidFixed: true }), p("the same words here")])[0].saidFixed, undefined, "one of two twins still open: open");
  assert.equal(mergeFindings([p("the same words here", { severity: "optional" }), p("the same words here", { severity: "optional", risk: true })])[0].risk, true, "a risk stays one");
  console.log("earlier points ok");
}
// A read by a fresh reader outside the script counts only when it is whole.
{
  const { handRead } = await import("./pr-check.mjs"), say = (o) => "Text first.\n\`\`\`json\n" + JSON.stringify(o) + "\n\`\`\`", full = { changed: ["a.md", "b.md"], short: false, earlier: [] }, ok = { complete: true, findings: [], files: ["a.md", "./b.md"] };
  assert.deepEqual(handRead(say(ok), full).real, []);
  for (const [bad, why] of [[{ ...ok, complete: false }, /did not read everything/], [{ findings: [], files: ok.files }, /did not read everything/], [{ ...ok, files: ["a.md"] }, /not named as read: b\.md/], [{ ...ok, files: undefined }, /not named/], [{ complete: true, files: ok.files }, /no JSON block/], [{ ...ok, findings: [{ file: "a.md" }] }, /no problem/]]) assert.match(handRead(say(bad), full).why, why);
  assert.match(handRead("All good, I read everything.", full).why, /no JSON block/);
  assert.equal(handRead(say({ ...ok, findings: [{ file: "a.md", line: 2, problem: "wrong day" }] }), full).real[0].severity, "must", "a point without a weight holds");
  const again = { changed: ["a.md", "b.md"], mustRead: ["a.md"], short: true, earlier: [{ problem: "x", severity: "must" }, { problem: "y", severity: "must" }, { problem: "z", kept: "proof" }] };
  assert.match(handRead(say({ ...ok, files: ["a.md"], earlier: [{ i: 0, state: "fixed", why: "a.md:4 says it now" }] }), again).why, /earlier point 1/);
  assert.deepEqual(handRead(say({ ...ok, files: ["a.md"], earlier: [{ i: 0, state: "fixed", why: "a.md:4 says it now" }, { i: 1, state: "open", why: "b.md:9 still old" }] }), again).real.map((f) => f.problem), ["y"]);
  console.log("a read from outside ok");
}

{
 const {readPart}=await import("./pr-check.mjs");
 let reads=0;
 const r=await readPart("again",{bounded:true,first:async()=>{reads++;return {findings:[],full:false}},other:async()=>{reads++;return {findings:[],full:true}}});
 assert.equal(reads,2);
 assert.equal(r.full,false,"an incomplete first read plus an empty second read is not enough");
}
{
 const {reviewPartMark}=await import("./pr-check.mjs"); const x={patch:"whole diff",context:"c",earlier:[],scope:"one",find:"f",header:"h",short:false};
 assert.equal(reviewPartMark(x),reviewPartMark({...x}));assert.notEqual(reviewPartMark(x),reviewPartMark({...x,scope:"two"}));assert.notEqual(reviewPartMark(x),reviewPartMark({...x,patch:"whole diff and omitted lines"}));
}

const permCfg={documentPattern:"^architecture/implementation-.*\\.md$",migrationFile:"architecture/accounts.md",migrationHeading:"#### 1.28 The migrations"};
const permPath="architecture/implementation-billing.md", migration=permCfg.migrationFile;
const oldTable="| Permission | What it guards | Its starting holder | Its refusal code | May the roles page move it |\n| --- | --- | --- | --- | --- |";
const newTable=oldTable+"\n| billing.lowest_level.change | routes F8 and F9 | operator_superadmin | invalid | No |";
const migrations="#### 1.28 The migrations\n| 117 | seed-other | grants another.name to operator_superadmin |\n#### 1.29 Other\n";
const checkGrant=(decl,seed,base=oldTable)=>permissionGrantProblems([permPath],p=>p===permPath?decl:p===migration?seed:null,p=>p===permPath?base:null,permCfg);
assert.equal(checkGrant(newTable,migrations).length,1,"missing permission migration");
assert.equal(checkGrant(newTable,migrations.replace("#### 1.29","| 118 | seed-new-permission | gives billing.lowest_level.change to operator_superadmin |\n#### 1.29")).length,0,"exact grant in migration section");
assert.equal(checkGrant(newTable,migrations+"| 118 | seed-new-permission | gives billing.lowest_level.change to operator_superadmin |").length,1,"outside migration section is not proof");
assert.equal(checkGrant(newTable,migrations.replace("#### 1.29","| 118 | seed-new-permission | gives billing.lowest_level.change to operator_admin |\n#### 1.29")).length,1,"wrong starting role");
assert.equal(checkGrant(newTable,migrations,newTable).length,0,"unrelated pre-existing permission not reported");
assert.throws(()=>permissionGrantProblems([],()=>null,()=>null,{}),/permission grant policy/i,"configured malformed grant check cannot silently return clean");
assert.deepEqual(permissionGrantProblems([],()=>null,()=>null,undefined),[],"unconfigured repos retain existing behavior");
