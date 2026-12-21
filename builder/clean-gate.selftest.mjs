// node builder/clean-gate.selftest.mjs: the hard clean check behind Build all, without GitHub.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { githubPoints, linkedRefs, briefPoints, names, gateFor } from "./clean-gate.mjs";
import { enqueue, briefFor } from "./decisions.mjs";

const open = { state: "OPEN", labels: [] };
assert.deepEqual(githubPoints(5, open, [], {}), []);
assert.deepEqual(githubPoints(5, { state: "CLOSED", labels: [{ name: "Blocked" }] }, [], {}), ["the issue is closed", "labelled Blocked"]);
assert.equal(names(3322, { title: "x", body: "lint rule for 33220 and v3.3221" }), false, "a search hit is not a PR naming the issue");
assert.equal(names(3322, { title: "x", body: "Closes #3322" }), true);
assert.equal(names(3322, { title: "x", body: "Closes https://github.com/o/r/issues/3322" }), true);
assert.deepEqual(githubPoints(3223, open, [{ number: 3240, title: "fix (#3223)", body: "" }, { number: 3127, title: "lint", body: "" }], { 465: "open", 221: "closed" }),
  ["open PR 3240 already covers it", "waits on docs 465 (still open)"]);
assert.deepEqual(linkedRefs("Waits for Docs PR 465, see acme/acme-docs#1326 and acme-docs/issues/88", "acme/acme-docs"), ["465", "1326", "88"]);
assert.deepEqual(linkedRefs("Docs 465", undefined), [], "no docs repo configured, nothing linked");

const root = mkdtempSync(join(tmpdir(), "gate-")), docs = join(root, "docs"), code = join(root, "code"), data = join(root, "data");
mkdirSync(join(docs, "design"), { recursive: true }); mkdirSync(join(code, "svc"), { recursive: true }); mkdirSync(join(data, "decisions", "gate"), { recursive: true });
writeFileSync(join(docs, "rules.md"), "The status tag takes its tone from its word, Completed is Success.");
writeFileSync(join(docs, "design", "design.md"), "Drawn, buyer.pen, pvaOe, with tablet and phone");
writeFileSync(join(code, "svc", "route.ts"), "export {}");
const cfg = { assignee: "me", dataDir: data, decisions: { readDirs: [docs, code], designFile: join(docs, "design", "design.md") } };
const good = { docLine: { quote: "takes its tone from its word", file: "rules.md" }, owner: "", backend: "exists", backendFile: "svc/route.ts", frame: "drawn", frameId: "pvaOe" };
const bp = (c) => briefPoints(cfg, c === undefined ? {} : { checks: c });
assert.deepEqual(bp(good), []);
assert.deepEqual(bp(undefined), ["not checked yet (a new brief is on its way)"]);
assert.deepEqual(bp({ ...good, docLine: { quote: "a line nobody wrote anywhere", file: "rules.md" } }), ["no doc line that says what to build"]);
assert.deepEqual(bp({ ...good, docLine: { quote: "takes its tone from its word", file: "../code/svc/route.ts" } }), ["no doc line that says what to build"], "a quote outside the docs folder does not count");
assert.deepEqual(bp({ ...good, owner: "maya" }), ["part of it is maya's"]);
assert.deepEqual(bp({ ...good, owner: "me" }), []);
assert.deepEqual(bp({ ...good, backend: "missing" }), ["a backend route it needs is missing"]);
assert.deepEqual(bp({ ...good, backendFile: "svc/nope.ts" }), ["the backend file it names is not there"]);
assert.deepEqual(bp({ ...good, backend: "unknown" }), ["backend not checked"]);
assert.deepEqual(bp({ ...good, backend: "none", frame: "none" }), []);
assert.deepEqual(bp({ ...good, frame: "missing" }), ["the screen is not drawn"]);
assert.deepEqual(bp({ ...good, frameId: "zzzzz" }), ["the drawn frame it names is not in the design file"]);
assert.deepEqual(bp({ ...good, frame: "unknown" }), ["drawing not checked"]);
assert.deepEqual(briefPoints({ ...cfg, decisions: { readDirs: [docs, code] } }, { checks: good }), ["no design file set (decisions.designFile), so the drawing can't be checked"], "no design file: a drawn frame can't pass");
assert.deepEqual(bp({ ...good, owner: "ME" }), [], "the owner check ignores case");
// the cache: nothing until the worker read GitHub for this version of the issue; then both halves together
assert.equal(gateFor(cfg, 9, "u1", { checks: good }), null);
const now = new Date().toISOString();
writeFileSync(join(data, "decisions", "gate", "9.json"), JSON.stringify({ n: 9, updatedAt: "u1", at: now, github: [] }));
assert.deepEqual(gateFor(cfg, 9, "u1", { checks: good }), { clean: true, missing: [], at: now });
assert.equal(gateFor(cfg, 9, "u2", { checks: good }), null, "an older reading of the issue is not used");
writeFileSync(join(data, "decisions", "gate", "9.json"), JSON.stringify({ n: 9, updatedAt: "u1", at: new Date(Date.now() - 2 * 3600_000).toISOString(), github: [] }));
assert.equal(gateFor(cfg, 9, "u1", { checks: good }), null, "a reading over an hour old proves nothing");
writeFileSync(join(data, "decisions", "gate", "9.json"), JSON.stringify({ n: 9, updatedAt: "u1", at: now, github: ["labelled Blocked"] }));
assert.deepEqual(gateFor(cfg, 9, "u1", { checks: { ...good, frame: "missing" } }).missing, ["labelled Blocked", "the screen is not drawn"]);
// the wiring: Build all (all: true) takes the clean issue and refuses the unclean one; a single pick still goes
const madeAt = "2026-01-01T00:00:00.000Z", id = String(Date.parse(madeAt));
const opts = [{ title: "Do it", act: "build", text: "build it" }, { title: "Later", act: "later", text: "" }];
for (const n of [21, 22]) {
  writeFileSync(join(data, "decisions", `${n}.json`), JSON.stringify({ v: 1, updatedAt: "u1", madeAt, sure: "high", pick: 0, options: opts, checks: good }));
  writeFileSync(join(data, "decisions", "gate", `${n}.json`), JSON.stringify({ n, updatedAt: "u1", at: now, github: n === 22 ? ["labelled Blocked"] : [] }));
}
assert.equal(briefFor(cfg, 21, "u1").gate.clean, true);
assert.deepEqual(briefFor(cfg, 22, "u1").gate.missing, ["labelled Blocked"]);
const r = enqueue(cfg, [{ n: 21, i: 0, id }, { n: 22, i: 0, id }], () => "", () => "u1", { all: true });
assert.deepEqual([r.ok, r.bad, r.unclean], [[21], [], [22]], "Build all refuses only the unclean one, and not as a changed brief");
assert.deepEqual(enqueue(cfg, [{ n: 22, i: 0, id }], () => "", () => "u1").ok, [22], "its own row can still be built");
console.log("clean-gate selftest: ok");
