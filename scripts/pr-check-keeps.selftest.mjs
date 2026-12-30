// Nothing real gets lost between two reads: made-up repositories and a made-up model, no network. Each case was a way through once.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownChange } from "../core/pr-since.mjs";
const dir = mkdtempSync(join(tmpdir(), "pw-keeps-test-")), repo = join(dir, "repo"), fake = join(dir, "fake.mjs"), config = join(dir, "config.json"), calls = join(dir, "calls.txt"), script = fileURLToPath(new URL("./pr-check.mjs", import.meta.url));
const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...a], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
const put = (f, text) => { writeFileSync(join(repo, f), text); git("add", f); git("commit", "-q", "-m", "change " + f); };
const lines = (n, w) => Array.from({ length: n }, (_, i) => `${w} ${i}`).join("\n") + "\n";
const resolveWith = (files) => { try { git("merge", "-q", "--no-edit", "main"); } catch {} for (const [f, t] of Object.entries(files)) { writeFileSync(join(repo, f), t); git("add", f); } git("commit", "-q", "-m", "merge"); };
try {
  mkdirSync(repo); git("init", "-q", "-b", "main"); put("app.txt", lines(20, "base")); put("list.md", "- a\n- b\n- c\n"); put("rules.md", "Rule one.\n"); put("conf.yml", "a:\n  b: 1\nc: 2\n");
  writeFileSync(fake, `import {appendFileSync,readFileSync,existsSync} from "node:fs";const p=readFileSync(0,"utf8"),v=/"verdicts"/.test(p),model=process.argv[process.argv.indexOf("--model")+1];const E=process.env;
appendFileSync(${JSON.stringify(calls)},(v?"verify":/_check\\/since.patch/.test(p)?"short":"full")+"\\n");const J=f=>existsSync(f)?JSON.parse(readFileSync(f,"utf8")):[];
const said=model==="sonnet"&&E.SAID2?E.SAID2:E.SAID??"fixed";
console.log(JSON.stringify({result:JSON.stringify(v?{verdicts:J("_check/findings.json").map(x=>({id:x.id,verdict:E.VERIFY??"not",why:"w",proof:E.VERIFY?{path:"new.txt",quote:"mine 2",source:"code"}:undefined,answers:1,ownerTopic:false,scope:"in",risk:false}))}:{complete:!E.HALF,findings:E.FIND?[{severity:"must",file:"new.txt",line:3,quote:"mine 2",problem:E.FIND}]:[],earlier:E.SILENT?[]:J("_check/earlier.json").filter(x=>!x.kept).map(x=>({i:x.i,state:said,why:"line"}))}),is_error:false,total_cost_usd:1,num_turns:1}));`);
  const cfg = { kind: "docs", finders: 1, maxRounds: 1, models: ["opus", "sonnet"], claudeCommand: [process.execPath, fake], lowPriority: false, authority: ["rules.md"] }; writeFileSync(config, JSON.stringify(cfg));
  let n = 0;
  const check = (env = {}, extra = [], base = "main") => { const out = join(dir, "out" + ++n); writeFileSync(calls, ""); const r = spawnSync(process.execPath, [script, "--repo", repo, "--base", base, "--head", "HEAD", "--config", config, "--out", out, ...extra], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true }); const f = join(out, "result.json"), c = (x) => { try { return readFileSync(join(out, "_check", x), "utf8"); } catch { return ""; } }; return { out, err: r.stderr, code: r.status, see: c, result: existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null, calls: readFileSync(calls, "utf8").trim().split("\n") }; };
  const problems = (r) => [...r.result.real, ...r.result.unsure].map((f) => f.problem);

  git("checkout", "-q", "-b", "parent"); put("parent.txt", lines(120, "parent")); git("checkout", "-q", "-b", "pr"); put("new.txt", lines(60, "mine"));
  // A new base: the lines of the old one became this pull request's own, and nobody read them.
  const onParent = check({}, [], "parent"); assert.equal(onParent.result.status, "clean", onParent.err);
  const moved = check({}, ["--earlier", onParent.out]); assert.equal(moved.result.short, false); assert.match(moved.result.notes.join(" "), /another base/);

  git("checkout", "-q", "main"); git("checkout", "-q", "-b", "pr2"); put("new.txt", lines(60, "mine"));
  const first = check({ FIND: "the third line is wrong", VERIFY: "real" }); assert.equal(first.result.status, "findings", first.err);
  // Two readers who disagree about an earlier point: it stays. Nobody answers it: it stays.
  put("new.txt", lines(60, "mine").replace("mine 9\n", "mine nine\n"));
  assert.deepEqual(problems(check({ SAID: "open", SAID2: "fixed" }, ["--earlier", first.out])), ["the third line is wrong"]);
  assert.deepEqual(problems(check({ SILENT: "1" }, ["--earlier", first.out])), ["the third line is wrong"]);
  // A half read's point goes along to the next read, whole or short.
  const half = check({ HALF: "1", FIND: "found halfway", VERIFY: "real", SAID: "open" }, ["--earlier", first.out]); assert.equal(half.result.coverageComplete, false);
  assert.ok(problems(check({ SAID: "open" }, ["--earlier", first.out, "--also", half.out])).includes("found halfway"));
  // A new full read does not forget an open point.
  put("other.txt", lines(200, "other")); const again = check({ SAID: "open" }, ["--earlier", first.out]); assert.equal(again.result.short, false); assert.deepEqual(problems(again), ["the third line is wrong"]); assert.equal(again.result.status, "findings");
  assert.deepEqual(problems(check({}, ["--earlier", first.out])), [], "both reads call it fixed");

  // A clash solved with our side only: the reader is told which file to open. A decision file the base changed is shown, other files are named.
  put("app.txt", lines(20, "base").replace("base 3\n", "base ours\n")); const clean = check({}); assert.equal(clean.result.status, "clean", clean.err);
  git("checkout", "-q", "main"); put("app.txt", lines(20, "base").replace("base 3\n", "base theirs\n")); put("rules.md", "Rule one.\nRule two forbids it.\n"); put("far.txt", "far\n"); git("checkout", "-q", "pr2"); resolveWith({ "app.txt": lines(20, "base").replace("base 3\n", "base ours\n") });
  const g = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }), own = ownChange(g, clean.result.head, "HEAD", g("merge-base", "HEAD", "main").trim()); assert.equal(own.lines, 0); assert.deepEqual(own.clashed, ["app.txt"]);
  const dry = check({}, ["--dry", "--earlier", clean.out]); assert.match(dry.see("since.patch"), /clashed with the base[^\n]*app\.txt/); assert.match(dry.see("base-since.patch"), /Rule two forbids/); assert.match(dry.see("base-since.patch"), /Other files the base changed[\s\S]*far\.txt/);

  // Only a changed line counts, and a change of spaces alone is seen.
  const was = g("rev-parse", "HEAD").trim(); put("list.md", "- a\n- b2\n- c\n"); assert.equal(ownChange(g, was, "HEAD", was).lines, 1, "unchanged list items are no change");
  const was2 = g("rev-parse", "HEAD").trim(); put("conf.yml", "a:\n  b: 1\n  c: 2\n"); const indent = ownChange(g, was2, "HEAD", was2); assert.ok(indent.lines > 0); assert.match(indent.words, /^\+ {2}c: 2$/m);
  const was3 = g("rev-parse", "HEAD").trim(); put("conf.yml", "a:\n  b: 7 # [-x]\nc: 2\n"); const both = ownChange(g, was3, "HEAD", was3); assert.match(both.words, /^\+c: 2$/m, "also beside another change in the same file"); assert.equal(both.lines, 2);

  // The version note is looked at by this script itself, also when somebody else read the rest.
  put("doc.md", "**Version:** 1.2\n**Status:** At 1.1, new.\n"); writeFileSync(config, JSON.stringify({ ...cfg, version: { line: "^\\*\\*Version:\\*\\* *([0-9.]+[0-9])", noteLine: "^\\*\\*Status:\\*\\*", noteNumber: "(?<=\\bAt )[0-9]+\\.[0-9]+" } }));
  const prep = check({}, ["--prepare"]), must = JSON.parse(readFileSync(join(prep.out, "prepared.json"), "utf8")).mustRead, answer = join(dir, "a.md"); writeFileSync(answer, "```json\n" + JSON.stringify({ complete: true, files: must, findings: [] }) + "\n```");
  assert.equal(spawnSync(process.execPath, [script, "--repo", repo, "--base", "main", "--head", "HEAD", "--config", config, "--out", prep.out, "--answer", answer, "--by", "reader"], { windowsHide: true }).status, 1); assert.match(readFileSync(join(prep.out, "report.md"), "utf8"), /note opens with 1\.1/);
  writeFileSync(config, JSON.stringify(cfg));

  // A builder job runs the same command again after its fixes: --remember makes that a short read, per branch, over job folders.
  const mem = ["--remember", join(dir, "mem")]; assert.deepEqual(check({ FIND: "wrong again", VERIFY: "real" }, mem).calls, ["full", "verify"]);
  put("new.txt", lines(60, "mine").replace("mine 2\n", "mine two\n")); assert.ok(!check({ HALF: "1" }, mem).calls.includes("full")); const last = check({ SAID: "open" }, mem); assert.ok(!last.calls.includes("full")); assert.ok(problems(last).includes("wrong again"));
  writeFileSync(config, JSON.stringify({ ...cfg, incremental: false })); assert.ok(check({}, mem).calls.includes("full")); assert.deepEqual(problems(check({ SAID: "open", VERIFY: "real" }, mem)), [], "what a whole clean read closed does not come back"); writeFileSync(config, JSON.stringify(cfg));
  git("checkout", "-q", "-b", "elsewhere"); assert.ok(check({}, mem).calls.includes("full"), "another branch starts with a full read");
  console.log("nothing lost between reads: new base, two minds, half read, new full read, clash, decisions, lists, indents, version note, builder reruns ok");
} finally { rmSync(dir, { recursive: true, force: true }); }
