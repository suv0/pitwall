// An account at its usage limit: the check goes on on the other account, then with Codex, else it waits and says until when.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFile, execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { refusal, resetTime } from "../core/pr-check.mjs";

const dhaka = (s) => Date.parse(s + "+06:00"), now = dhaka("2026-12-29T03:28:00");
assert.equal(resetTime("You've hit your 5-hour limit · resets 5am (Asia/Dhaka)", now), dhaka("2026-12-29T05:00:00"));
assert.equal(resetTime("resets 4:50pm (Asia/Dhaka)", now), dhaka("2026-12-29T16:50:00"));
assert.equal(resetTime("resets 2am (Asia/Dhaka)", now), dhaka("2026-12-30T02:00:00"));
assert.equal(resetTime("resets Jan 3, 10am (Asia/Dhaka)", now), dhaka("2027-01-03T10:00:00"));
assert.equal(resetTime("resets soon", now), null); assert.equal(resetTime("resets 5:60am (Asia/Dhaka)", now), null); assert.equal(resetTime("resets 5am (No/Where)", now), null);
const said = "You've hit your 5-hour limit · resets 5am (Asia/Dhaka)";
const no = { is_error: true, subtype: "success", api_error: "usage_limit_reached", api_error_status: 429, result: said };
assert.equal(refusal(no, now).until, dhaka("2026-12-29T05:00:00"));
assert.equal(refusal({ ...no, resetsAt: (now + 3600_000) / 1000 }, now).until, now + 3600_000);
assert.equal(refusal({ ...no, is_error: false }, now), null, "an answer that quotes the sentence is an answer");
assert.equal(refusal({ is_error: true, subtype: "error_max_budget_usd", result: "" }, now), null);
assert.equal(refusal({ ...no, result: "You've hit your Fable limit · resets 5am (Asia/Dhaka)" }, now).modelOnly, true);

const dir = mkdtempSync(join(tmpdir(), "pw-limit-test-")), repo = join(dir, "repo"), A = join(dir, "acct-a"), B = join(dir, "acct-b");
try {
  for (const d of [repo, A, B]) mkdirSync(d);
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "core.autocrlf=false", ...a], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-q"); git("commit", "--allow-empty", "-q", "-m", "base"); const base = git("rev-parse", "HEAD").trim();
  writeFileSync(join(repo, "example.mjs"), "export const value = 1;\n"); git("add", "example.mjs"); git("commit", "-q", "-m", "change");
  // The fake Claude: which account refuses which step is set per case. The finding quotes the limit sentence on purpose.
  const claude = join(dir, "claude.mjs"), router = join(dir, "router.mjs"), codex = join(dir, "codex.mjs");
  writeFileSync(claude, `import { readFileSync, appendFileSync } from "node:fs";
const ask = readFileSync(0, "utf8"), c = JSON.parse(process.env.PW_CASE), acct = /acct-b/.test(process.env.CLAUDE_CONFIG_DIR ?? "") ? "b" : "a", step = ask.includes("findings.json") ? "verify" : "find";
appendFileSync(c.log, step + ":" + acct + ":" + process.argv[process.argv.indexOf("--model") + 1] + "\\n");
if ((c.full ?? []).includes(acct) || (c.full ?? []).includes(step + ":" + acct)) { console.log(JSON.stringify(${JSON.stringify({ ...no, total_cost_usd: 1 })})); process.exit(1); }
if (c.budget) { console.log(JSON.stringify({ is_error: true, subtype: "error_max_budget_usd", total_cost_usd: 1 })); process.exit(1); }
const f = { file: "example.mjs", line: 1, problem: ${JSON.stringify(said)}, severity: "must", quote: "export const value = 1;" };
const v = step === "find" ? { complete: true, findings: c.finds ? [f] : [] } : { verdicts: [{ id: 0, verdict: "real", why: "x", proof: { path: "example.mjs", quote: "export const value = 1;", source: "code" } }] };
console.log(JSON.stringify({ is_error: false, result: JSON.stringify(v), total_cost_usd: 1 }));`);
  writeFileSync(router, `import { appendFileSync } from "node:fs";
const c = JSON.parse(process.env.PW_CASE), i = process.argv.indexOf("--refused"), told = i < 0 ? "" : process.argv[i + 1];
if (told) appendFileSync(c.log, "router told:" + (/acct-a/.test(told) ? "a" : "") + (/acct-b/.test(told) ? "b" : "") + "\\n");
const a = c.stubborn || !/acct-a/.test(told) ? ${JSON.stringify(A)} : /acct-b/.test(told) ? null : ${JSON.stringify(B)};
console.log(JSON.stringify(a && !c.hold ? { model: "opus", account: a } : { hold: true, why: "no room", codex: c.codex === true, ...(c.model ? { model: c.model } : {}), waitUntil: Date.now() + 3600000 }));`);
  writeFileSync(codex, `import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
const ask = readFileSync(0, "utf8"), c = JSON.parse(process.env.PW_CASE), step = ask.includes("findings.json") ? "verify" : "find";
appendFileSync(c.log, step + ":codex\\n");
if (c.codexFull) { console.log(JSON.stringify({ type: "error", message: "You've hit your usage limit." })); process.exit(1); }
const f = { file: "example.mjs", line: 1, problem: "p", severity: c.optional ? "optional" : "must", quote: "export const value = 1;" };
writeFileSync(process.argv[process.argv.indexOf("-o") + 1], JSON.stringify(step === "find" ? { complete: true, findings: c.finds ? [f] : [] } : { verdicts: [{ id: 0, verdict: c.extra ? "real" : "not", ...(c.extra ? { scope: "extra", risk: false } : {}), why: "fine", proof: { path: "example.mjs", quote: "export const value = 1;", source: "code" } }] }));`);
  const script = fileURLToPath(new URL("./pr-check.mjs", import.meta.url));
  const go = (name, c, conf = {}) => new Promise((done) => {
    const out = join(dir, name), log = join(dir, name + ".log"), config = join(dir, name + ".json");
    writeFileSync(log, "");
    writeFileSync(config, JSON.stringify({ kind: "code", parts: false, finders: 1, models: ["opus", "sonnet"], claudeCommand: [process.execPath, claude], routeCommand: [process.execPath, router], reader: { provider: "codex", command: [process.execPath, codex], model: "gpt-x" }, lowPriority: false, ...conf }));
    execFile(process.execPath, [script, "--repo", repo, "--base", base, "--head", "HEAD", "--config", config, "--out", out], { env: { ...process.env, PW_CASE: JSON.stringify({ log, ...c }) }, windowsHide: true }, (e, so, se) =>
      done({ code: e?.code ?? 0, r: existsSync(join(out, "result.json")) ? JSON.parse(readFileSync(join(out, "result.json"), "utf8")) : { status: "none", why: se }, log: readFileSync(log, "utf8").trim().split("\n") }));
  });
  // Six at a time at most, so a busy PC is not loaded more than needed.
  const [plain, moved, verify, stubborn, budget, both] = await Promise.all([go("plain", {}), go("moved", { full: ["a"] }), go("verify", { full: ["verify:a"], finds: true }), go("stubborn", { full: ["a"], stubborn: true }), go("budget", { budget: true }, { maxUsd: 5 }), go("both", { full: ["a", "b"] })]);
  assert.equal(plain.r.status, "clean"); assert.deepEqual(plain.log, ["find:a:opus"]); assert.equal(plain.r.retryAt, undefined);

  assert.equal(moved.r.status, "clean", moved.r.why); assert.deepEqual(moved.log, ["find:a:opus", "router told:a", "find:b:opus"], "same model on the other account");
  assert.equal(moved.r.usd, 2, "what the stopped read cost still counts"); assert.match(moved.r.notes.join(), /another Claude account/);

  assert.equal(verify.r.status, "findings", "limit words in a finding stop nothing"); assert.deepEqual(verify.log, ["find:a:opus", "verify:a:sonnet", "router told:a", "verify:b:sonnet"], "the first read is not paid again");

  assert.equal(stubborn.r.status, "error"); assert.ok(Date.parse(stubborn.r.retryAt) > Date.now()); assert.deepEqual(stubborn.log, ["find:a:opus", "router told:a"], "an account that refused is not asked twice");
  assert.equal(budget.r.status, "limit", "the cost cap keeps its own meaning"); assert.equal(budget.r.retryAt, undefined);

  assert.equal(both.r.status, "error"); assert.equal(both.code, 3); assert.ok(Date.parse(both.r.retryAt) > Date.now()); assert.ok(!both.log.includes("find:codex"), "Codex without room is not used");

  const [docs, code, codexNo, codexFull, start, own] = await Promise.all([go("docs", { full: ["a", "b"], codex: true }, { kind: "docs", reader: { provider: "codex", command: [process.execPath, codex], model: "gpt-x", clears: true } }), go("code", { full: ["a", "b"], codex: true }), go("codexNo", { full: ["a", "b"], codex: true, finds: true }), go("codexFull", { full: ["a", "b"], codex: true, codexFull: true }), go("start", { hold: true, codex: true, finds: true }), go("own", { full: ["a", "b"], codex: true }, { writer: "gpt-x" })]);
  assert.equal(docs.r.status, "clean", docs.r.why); assert.equal(docs.log.at(-1), "find:codex");
  assert.equal(code.r.status, "error", "Codex alone does not clear a change it was not proven on"); assert.match(code.r.why, /only Codex read it/); assert.ok(code.r.retryAt);
  assert.equal(codexNo.r.status, "findings"); assert.equal(codexNo.r.unsure.length, 1, "a no from Codex keeps the point open"); assert.equal(codexNo.r.dropped.length, 0);
  assert.equal(codexFull.r.status, "error"); assert.ok(codexFull.r.retryAt);
  assert.equal(start.r.status, "findings"); assert.deepEqual(start.log, ["find:codex", "verify:codex"], "full at the start: Codex begins at once");
  assert.ok(!own.log.includes("find:codex"), "the writer never checks itself"); assert.ok(own.r.retryAt);

  const parts = { parts: true, readersAtOnce: 5 };
  const [extra, capOk, capOver, bare, inParts] = await Promise.all([go("extra", { full: ["a", "b"], codex: true, finds: true, extra: true }), go("capOk", { full: ["a"] }, { maxUsd: 2.9 }), go("capOver", { full: ["a"] }, { maxUsd: 1.45 }), go("bare", { hold: true, codex: true, model: "opus" }, { models: [] }), go("inParts", { full: ["a", "b"], codex: true, optional: true, finds: true }, parts)]);
  assert.equal(extra.r.status, "findings", "a point Codex calls extra stays open too"); assert.equal(extra.r.unsure.length, 1); assert.equal(extra.r.extra.length, 0);
  assert.equal(capOk.r.status, "limit", "1 of the 1.03 left is close to the cap"); assert.equal(capOver.r.status, "limit", "a refused read counts in the cap"); assert.deepEqual(capOver.log, ["find:a:opus", "router told:a"]);
  assert.equal(bare.r.status, "error", bare.r.why); assert.ok(bare.r.retryAt); assert.deepEqual(bare.log, ["find:codex"]);
  assert.equal(inParts.r.status, "error", "in parts Codex alone clears nothing either: " + inParts.r.why); assert.ok(inParts.r.retryAt);
  const capFree = await go("capFree", { full: ["a"] }, { maxUsd: 5 }); assert.equal(capFree.r.status, "clean", "what a refused run cost is not this reader's own cost: " + capFree.r.why);

  const fromList = await go("list", { full: ["a"] }, { routeCommand: null, reader: null });
  assert.equal(fromList.r.status, "error"); assert.ok(fromList.r.retryAt, "one account and no router: it waits for the reset");
  console.log("check at a usage limit: all cases passed");
} finally { rmSync(dir, { recursive: true, force: true }); }
