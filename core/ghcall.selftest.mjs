// node core/ghcall.selftest.mjs: the shared gh helper with fake gh answers (no network).
import assert from "node:assert/strict";
import { ghRead, ghReadJson, ghReadJsonAsync, describeGhError, isWrite, startSec, busyLine } from "./ghcall.mjs";

const timeoutErr = () => Object.assign(new Error("spawnSync gh ETIMEDOUT"), { code: "ETIMEDOUT" });
const fake = (answers) => { const calls = []; return { calls, exec: (f, a, o) => { calls.push(o.timeout); const x = answers.shift(); if (x instanceof Error) throw x; return x; } }; };
const slept = [];
const sleep = (ms) => slept.push(ms);
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log("ok  " + name); };

t("timeout then success: tried again after a pause, answer returned", () => {
  const f = fake([timeoutErr(), '[{"number":1}]']); slept.length = 0;
  assert.deepEqual(ghReadJson(["pr", "list"], { exec: f.exec, sleep, backoffMs: [5000, 15000] }), [{ number: 1 }]);
  assert.equal(f.calls.length, 2); assert.deepEqual(slept, [5000]);
});
t("cut-off JSON answer is tried again", () => {
  const f = fake(['[{"num', "[]"]);
  assert.deepEqual(ghReadJson(["pr", "list"], { exec: f.exec, sleep }), []);
});
t("network failure is named and retried up to tries, with growing pauses", () => {
  const net = () => Object.assign(new Error("Command failed: gh"), { status: 1, stderr: 'Post "https://api.github.com/graphql": dial tcp 20.205.243.168:443: connectex: A connection attempt failed' });
  const f = fake([net(), net(), net()]); slept.length = 0;
  assert.throws(() => ghRead(["pr", "list"], { exec: f.exec, sleep }), (e) => e.ghKind === "network" && /GitHub could not be reached: Post/.test(e.message) && /try 3 of 3/.test(e.message));
  assert.deepEqual(slept, [5000, 15000]);
});
t("auth error surfaces at once as its own message, no retry", () => {
  const f = fake([Object.assign(new Error("Command failed: gh"), { status: 4, stderr: "HTTP 401: Bad credentials (https://api.github.com/graphql)\nTry authenticating with:  gh auth login" })]);
  assert.throws(() => ghRead(["pr", "list"], { exec: f.exec, sleep }), (e) => e.ghKind === "auth" && /^GitHub login failed \(run gh auth status\): HTTP 401: Bad credentials/.test(e.message));
  assert.equal(f.calls.length, 1);
});
t("rate limit is not retried and still reads as a limit error", () => {
  const f = fake([Object.assign(new Error("Command failed: gh"), { stderr: "GraphQL: API rate limit already exceeded for user ID 1." })]);
  assert.throws(() => ghRead(["pr", "list"], { exec: f.exec, sleep }), (e) => e.ghKind === "limit" && /rate limit/.test(e.message) && /rate limit/.test(e.stderr));
  assert.equal(f.calls.length, 1);
});
t("gh missing from PATH is named", () => {
  const f = fake([Object.assign(new Error("spawnSync gh ENOENT"), { code: "ENOENT" })]);
  assert.throws(() => ghRead(["pr", "list"], { exec: f.exec, sleep }), (e) => e.ghKind === "missing" && /not on PATH/.test(e.message));
});
t("deadline: tries shrink to the time left, and no try starts without time", () => {
  let clock = 0; const now = () => clock;
  const f = { calls: [], exec: (g, a, o) => { f.calls.push(o.timeout); clock += o.timeout; throw timeoutErr(); } };
  assert.throws(() => ghRead(["pr", "list"], { exec: f.exec, sleep: (ms) => { clock += ms; }, now, deadline: 100_000, timeoutMs: 60_000 }), (e) => e.ghKind === "timeout");
  assert.deepEqual(f.calls, [60_000, 35_000]);
});
t("a write gets one try only, a read is retried", () => {
  const f = fake([timeoutErr(), "ok"]);
  assert.throws(() => ghRead(["pr", "comment", "5", "--body", "x"], { exec: f.exec, sleep }), (e) => e.ghKind === "timeout");
  assert.equal(f.calls.length, 1);
  for (const w of [["api", "-X", "POST", "x"], ["api", "repos/x/labels", "-f", "name=y"], ["api", "graphql", "-f", "query=mutation { x }"], ["pr", "merge", "1"], ["issue", "edit", "1"], ["label", "create", "x"]]) assert.ok(isWrite(w), w.join(" "));
  for (const r of [["pr", "list"], ["api", "repos/x/pulls"], ["api", "-X", "GET", "x", "-f", "q=1"], ["api", "graphql", "-f", "query={ viewer { login } }"], ["pr", "view", "1"]]) assert.ok(!isWrite(r), r.join(" "));
});
t("a timeout on a busy computer names the computer, measured once a minute", () => {
  let c = 1e6; assert.equal(startSec(() => { c += 9_000; }, () => c), 9);
  assert.equal(startSec(() => { throw new Error("measured twice"); }, () => c + 1_000), 9);
  assert.match(busyLine("GitHub did not answer within 60 s", 9), /^this computer is too busy \(starting a program takes 9 s\): GitHub did not/);
  assert.equal(busyLine("x", 0.4), "x");
});
t("timeout line says the limit used", () => assert.equal(describeGhError(timeoutErr(), 45_000).line, "GitHub did not answer within 45 s"));

const f = fake([Object.assign(new Error("Command failed: gh"), { killed: true, signal: "SIGTERM" }), '{"a":1}']);
assert.deepEqual(await ghReadJsonAsync(["api", "x"], { exec: async (...a) => f.exec(...a), sleep: async () => {} }), { a: 1 });
ok++; console.log("ok  async: killed by its timeout, then success");
console.log(`${ok} passed`);
