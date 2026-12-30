// One full read per pull request, seen from the outside: made-up repositories, a made-up model that counts its calls, no network.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = mkdtempSync(join(tmpdir(), "pw-once-test-")); mkdirSync(join(dir, "tmp")); for (const k of ["TEMP", "TMP", "TMPDIR"]) process.env[k] = join(dir, "tmp"); // its own temp folder, so only its own copies are counted
const repo = join(dir, "repo"), docs = join(dir, "docs"), fake = join(dir, "fake.mjs"), config = join(dir, "config.json"), calls = join(dir, "calls.txt"), context = join(dir, "context.md");
const script = fileURLToPath(new URL("./pr-check.mjs", import.meta.url));
const gitIn = (d) => (...a) => execFileSync("git", ["-C", d, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...a], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (d, f, text, msg = "change") => { writeFileSync(join(d, f), text); gitIn(d)("add", f); gitIn(d)("commit", "-q", "-m", msg); return gitIn(d)("rev-parse", "HEAD"); };
const lines = (n, word) => Array.from({ length: n }, (_, i) => `${word} ${i}`).join("\n") + "\n";
try {
  for (const d of [repo, docs]) { mkdirSync(d); gitIn(d)("init", "-q", "-b", "main"); }
  const git = gitIn(repo);
  put(docs, "rule.md", "The fee is 5.\n");
  put(repo, "app.txt", lines(40, "base")); put(repo, "far.txt", lines(20, "far"));
  git("checkout", "-q", "-b", "pr"); put(repo, "new.txt", lines(100, "mine"));
  writeFileSync(context, "Title: fees\nComment one\n");
  // The made-up model: a finding when FIND says so, "real" for all when VERIFY says real, else "not".
  writeFileSync(fake, `import {appendFileSync,readFileSync,existsSync} from "node:fs";const p=readFileSync(0,"utf8"),v=/verdicts/.test(p);appendFileSync(${JSON.stringify(calls)},(v?"verify":/_check\\/since.patch/.test(p)?"short":"full")+"\\n");
const e=existsSync("_check/earlier.json")?JSON.parse(readFileSync("_check/earlier.json","utf8")):[],f=existsSync("_check/findings.json")?JSON.parse(readFileSync("_check/findings.json","utf8")):[];
const find=process.env.FIND?[{severity:"must",file:"new.txt",line:3,quote:"mine 2",problem:process.env.FIND}]:[];
const a=v?{verdicts:f.map(x=>({id:x.id,verdict:process.env.VERIFY??"not",why:"w",proof:{path:"new.txt",quote:"mine 2",source:"code"},answers:1,ownerTopic:false,scope:"in",risk:false}))}:{complete:process.env.HALF?false:true,findings:find,earlier:e.map(x=>({i:x.i,state:process.env.SAID??"fixed",why:"line"}))};
console.log(JSON.stringify({result:JSON.stringify(a),is_error:false,total_cost_usd:1,num_turns:1}));`);
  const cfg = { kind: "code", incremental: true, finders: 1, maxRounds: 1, models: ["opus", "sonnet"], claudeCommand: [process.execPath, fake], lowPriority: false, references: [{ as: "docs", repo: docs, ref: "main", paths: ["rule.md"] }] };
  writeFileSync(config, JSON.stringify(cfg));
  let n = 0;
  const check = (earlier, env = {}, extra = []) => {
    const out = join(dir, "out" + ++n); writeFileSync(calls, "");
    const r = spawnSync(process.execPath, [script, "--repo", repo, "--base", "main", "--head", "pr", "--config", config, "--context", context, "--out", out, ...(earlier ? ["--earlier", earlier] : []), ...extra], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true });
    if (existsSync(context)) mkdirSync(out, { recursive: true }), writeFileSync(join(out, "context.md"), readFileSync(context));
    const file = join(out, "result.json");
    return { out, code: r.status, err: r.stderr, said: r.stdout, result: existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null, calls: readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) };
  };
  const dry = new Map(), seen = (earlier, name) => { const k = earlier + git("rev-parse", "pr"); if (!dry.has(k)) dry.set(k, check(earlier, {}, ["--dry"]).out); return readFileSync(join(dry.get(k), "_check", name), "utf8"); };

  const first = check(null, { FIND: "the third line is wrong", VERIFY: "real" });
  assert.equal(first.result.status, "findings", first.err); assert.equal(first.result.short, false); assert.equal(first.result.coverageComplete, true); assert.deepEqual(first.calls, ["full", "verify"]);

  // The fix, and at the same time a moved base with hundreds of lines, a new comment and a changed document: still short.
  put(repo, "new.txt", lines(100, "mine").replace("mine 5\n", "mine five\n"));
  git("checkout", "-q", "main"); put(repo, "far.txt", lines(900, "moved")); put(repo, "app.txt", lines(40, "base").replace("base 7\n", "base seven\n"));
  git("checkout", "-q", "pr"); git("merge", "-q", "--no-edit", "main");
  writeFileSync(context, "Title: fees, now with tax\nComment one\nComment two asks for tax\n"); put(docs, "rule.md", "The fee is 6.\n");
  const second = check(first.out);
  assert.equal(second.result.short, true, "a base merge, a comment and a newer document buy no second full read: " + JSON.stringify(second.result.notes));
  assert.ok(!second.calls.includes("full")); assert.equal(second.result.status, "clean"); assert.equal(second.result.fullHead, first.result.head);
  const since = seen(first.out, "since.patch"); assert.match(since, /\{\+five\+\}/); assert.doesNotMatch(since, /moved|base seven/, "what the base brought in is not the author's change");
  assert.match(seen(first.out, "context-since.md"), /Comment two asks for tax/); assert.doesNotMatch(seen(first.out, "context-since.md"), /Comment one/);
  assert.match(seen(first.out, "ref-docs-since.patch"), /fee is/); assert.match(seen(first.out, "base-since.patch"), /^\s*Other files the base changed \(2\):\napp\.txt\nfar\.txt/, "none of this pull request's own files, so only the names");

  // An earlier point both reads do not call done holds; one that was kept with a proof does not come back.
  assert.equal(check(first.out, { SAID: "open", VERIFY: "real" }).result.status, "findings");
  assert.equal(check(first.out, { SAID: "fixed", VERIFY: "real" }).result.status, "findings", "the reader's word alone clears nothing");
  writeFileSync(join(first.out, "kept.json"), JSON.stringify([{ i: 1, proof: "rule.md says the line is right as it is" }]));
  const kept = check(first.out, { SAID: "open", VERIFY: "real" }); assert.equal(kept.result.status, "clean"); assert.equal(kept.result.kept.length, 1);
  assert.equal(check(kept.out, { SAID: "open", VERIFY: "real" }).result.kept.length, 1, "kept over every later read");
  rmSync(join(first.out, "kept.json"));

  // A half read never counts, and never opens the way to a short one.
  const half = check(first.out, { HALF: "1" }); assert.notEqual(half.result.status, "clean"); assert.equal(half.result.coverageComplete, false);
  const after = check(half.out); assert.equal(after.result.short, false); assert.deepEqual(after.calls[0], "full");

  // Small rounds add up: counted from the last full read, not from the last short one.
  put(repo, "new.txt", lines(100, "mine") + lines(90, "more")); const third = check(second.out); assert.equal(third.result.short, true); assert.equal(third.result.fullHead, first.result.head);
  put(repo, "new.txt", lines(100, "mine") + lines(170, "more")); const fourth = check(third.out); assert.equal(fourth.result.short, false, "really big by now"); assert.equal(fourth.result.fullHead, fourth.result.head); assert.match(fourth.result.notes.join(" "), /A full read: 17\d lines changed/);

  // How a clash with the base was solved is the author's own work, so it is read.
  git("checkout", "-q", "main"); put(repo, "new.txt", "theirs\n"); git("checkout", "-q", "pr");
  try { git("merge", "-q", "--no-edit", "main"); } catch {} writeFileSync(join(repo, "new.txt"), lines(100, "mine") + lines(170, "more") + "solved here\n"); git("add", "new.txt"); git("commit", "-q", "-m", "merge");
  assert.match(seen(fourth.out, "since.patch"), /solved here/);

  // An earlier commit that is gone: everything is read again, never a guess.
  const lost = join(dir, "lost"); mkdirSync(lost); writeFileSync(join(lost, "result.json"), JSON.stringify({ ...fourth.result, head: "1".repeat(40), fullHead: "1".repeat(40) }));
  const gone = check(lost); assert.equal(gone.result.short, false); assert.match(gone.result.notes.join(" "), /could not be worked out/);

  // A fresh reader outside the script. Preparing runs no model; the answer counts for that commit only, when it is whole.
  const prep = check(null, {}, ["--prepare"]); assert.equal(prep.code, 0, prep.err); assert.deepEqual(prep.calls, []); assert.equal(prep.result, null);
  const tree = JSON.parse(readFileSync(join(prep.out, "prepared.json"), "utf8")).tree; assert.ok(existsSync(join(tree, "_check", "diff.patch"))); assert.match(readFileSync(join(prep.out, "read-this.md"), "utf8"), /"files"/);
  const answer = join(dir, "answer.md"), hand = (o, by = "reader one") => { writeFileSync(answer, "I read it.\n```json\n" + JSON.stringify(o) + "\n```\n"); return spawnSync(process.execPath, [script, "--repo", repo, "--base", "main", "--head", "pr", "--config", config, "--out", prep.out, "--answer", answer, ...(by ? ["--by", by] : [])], { encoding: "utf8", windowsHide: true }); };
  const whole = { complete: true, files: ["new.txt"], findings: [] };
  assert.equal(hand({ ...whole, complete: false }).status, 3); assert.equal(hand({ ...whole, files: [] }).status, 3); assert.equal(hand(whole, null).status, 3); assert.ok(!existsSync(join(prep.out, "result.json")), "a half answer leaves nothing behind");
  assert.equal(hand(whole).status, 0); const read = JSON.parse(readFileSync(join(prep.out, "result.json"), "utf8")); assert.equal(read.status, "clean"); assert.equal(read.by, "reader one"); assert.equal(read.coverageComplete, true); assert.ok(!existsSync(tree));
  put(repo, "new.txt", lines(100, "mine") + lines(170, "more") + "solved there\n");
  assert.equal(hand(whole).status, 3, "another commit"); assert.equal(check(prep.out).result.short, true, "a read from outside is a full read for the next one");
  assert.deepEqual(readdirSync(join(dir, "tmp")).filter((f) => f.startsWith("pwcheck-")), [], "no copy left behind");
  console.log("one full read per pull request: base merge, comment, newer document, big change, clash, half read, lost commit, outside reader ok");
} finally { rmSync(dir, { recursive: true, force: true }); }
