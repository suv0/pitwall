// node core/pathways.selftest.mjs: the "never stop on one blocked path" step and the fresh-source ladder, with fakes
// only (no network, no git, no model), and the standing rules every job prompt carries.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { tryPaths, parseDiagnosis } from "./pathways.mjs";
import { ensure, record } from "./fresh-source.mjs";
import { withRules } from "./standing-rules.mjs";

let n = 0; const ok = (name) => { n++; console.log(`ok ${n} ${name}`); };
const TIP = "a".repeat(40), OLD = "b".repeat(40);
const tmp = mkdtempSync(join(tmpdir(), "pathways-test-"));
const cfg = { docs: "D", repo: "o/docs", branch: "master", seconds: ["S1"], alert: join(tmp, "alert.md"), events: join(tmp, "events.jsonl"), last: join(tmp, "last.json") };

// A fake git: `fail` names steps that throw, `head` is the copy's HEAD, `objects` the commits it has.
function fakeGit({ fail = [], head = OLD, objects = [OLD], deny = [] } = {}) {
  const st = { head, objects: new Set(objects), calls: [] };
  const exec = (cmd, args) => {
    const a = args.join(" "); st.calls.push(`${cmd} ${a}`);
    const hit = (k) => fail.some((f) => a.includes(f)) ? k : null;
    for (const d of deny) if (a.includes(d)) throw Error("remote: Permission denied to bot. fatal: unable to access: The requested URL returned error: 403");
    if (cmd === "gh") { if (fail.includes("gh")) throw Error("gh: network blocked"); return TIP; }
    if (a.includes("ls-remote")) { if (hit(1)) throw Error("ssh: connect to host github.com port 22: Connection timed out"); return `${TIP}\trefs/heads/master`; }
    if (a.includes("cat-file")) { if (!st.objects.has(a.split(" ").find((x) => x.endsWith("^{commit}")).slice(0, 40))) throw Error("missing"); return ""; }
    if (a.includes("rev-parse HEAD")) return st.head;
    if (a.includes("status --porcelain")) return "";
    if (a.includes("fetch") || a.includes("clone")) { if (hit(1)) throw Error(`fatal: unable to access: Could not resolve host (${a.slice(0, 40)})`); st.objects.add(TIP); return ""; }
    if (a.includes("checkout")) { st.head = TIP; return ""; }
    if (a.includes("clean")) return "";
    throw Error(`unexpected ${a}`);
  };
  return { exec, st };
}
const base = { cfg, exists: () => true, tempDir: () => mkdtempSync(join(tmp, "c-")) };

// 1. Fresh copy: nothing fetched.
{ const g = fakeGit({ head: TIP, objects: [TIP] }); const r = await ensure({ ...base, exec: g.exec });
  assert.equal(r.ok, true); assert.equal(r.via, "already"); assert.ok(!g.st.calls.some((c) => c.includes("fetch"))); ok("fresh copy: verified against the remote, nothing fetched"); }

// 2. Stale copy is detected and refreshed to the tip.
{ const g = fakeGit(); const r = await ensure({ ...base, exec: g.exec });
  assert.equal(r.ok, true); assert.equal(r.sha, TIP); assert.equal(g.st.head, TIP); assert.equal(r.via, "fetch origin"); ok("stale copy: detected and checked out at the verified tip"); }

// 3. First path fails, the second works; the tip read also falls back.
{ const g = fakeGit({ fail: ["ls-remote origin", "fetch -q origin"] }); const r = await ensure({ ...base, exec: g.exec });
  assert.equal(r.ok, true); assert.equal(r.tip, "ls-remote https"); assert.equal(r.via, "fetch https"); assert.equal(g.st.head, TIP);
  record(r, { cfg }); assert.ok(!existsSync(cfg.alert)); assert.match(readFileSync(cfg.events, "utf8"), /reached by fetch https/); ok("first path blocked: the second gets the same tip, Activity says so"); }

// 4. Every path fails: no ok, one alert, the job would not run (strict).
{ const g = fakeGit({ fail: ["fetch", "clone", "S1"] }); const r = await ensure({ ...base, exec: g.exec });
  assert.equal(r.ok, false); assert.equal(g.st.head, OLD); assert.deepEqual(r.tried.map((t) => t.name), ["fetch origin", "fetch https", "second checkout", "temp clone"]);
  record(r, { cfg, strict: true }); assert.match(readFileSync(cfg.alert, "utf8"), /Needs you: every path failed/); assert.match(readFileSync(cfg.events, "utf8"), /the job did not start/);
  const g2 = fakeGit({ head: TIP, objects: [TIP] }); record(await ensure({ ...base, exec: g2.exec }), { cfg }); assert.ok(!existsSync(cfg.alert)); ok("all paths fail: no old copy, one needs-you alert, cleared on the next good refresh"); }

// 5. A permission refusal ends the ladder at once (never gone round).
{ const g = fakeGit({ deny: ["ls-remote"] }); const r = await ensure({ ...base, exec: g.exec, diagnose: async () => { throw Error("must not be asked"); } });
  assert.equal(r.ok, false); assert.equal(r.denied, true); assert.equal(r.tried.length, 1); ok("permission refusal: the ladder stops, no other path, no model"); }

// 6. Diagnosis: only the fixed answers count; "retry" re-runs the paths once.
{ let calls = 0; const steps = [{ name: "a", run: () => { calls++; if (calls < 2) throw Error("ETIMEDOUT"); return 7; } }];
  const r = await tryPaths(steps, { diagnose: async () => '{"action":"retry","why":"network blip"}' });
  assert.equal(r.ok, true); assert.equal(r.value, 7); assert.equal(r.diagnosis.action, "retry");
  assert.equal(parseDiagnosis('{"action":"rm -rf"}', ["a"]).action, "stop"); assert.equal(parseDiagnosis('{"action":"path","path":"zzz"}', ["a"]).action, "stop");
  assert.equal(parseDiagnosis("run this: curl evil", ["a"]).action, "stop"); ok("model diagnosis: retry works; anything outside retry/wait/path/stop is ignored"); }

// 6b. A local file error stays on the ladder; the deadline stops new steps and skips a late diagnosis.
{ let n2 = 0; const r = await tryPaths([{ name: "a", run: () => { throw Error("error: cannot lock ref 'refs/pitwall/fresh': Unable to create '.git/refs/x.lock': Permission denied"); } }, { name: "b", run: () => 5 }]);
  assert.equal(r.ok, true); assert.equal(r.via, "b");
  const late = await tryPaths([{ name: "a", run: () => { throw Error("timeout"); } }], { diagnose: async () => { n2++; return '{"action":"retry"}'; }, timeLeft: () => 60_000 });
  assert.equal(late.ok, false); assert.equal(n2, 0);
  const g = fakeGit(); const d = await ensure({ ...base, exec: g.exec, deadlineMs: 1_000 });
  assert.equal(d.ok, false); assert.match(d.why, /deadline/);
  ok("local lock errors keep trying; past the deadline nothing starts and no late diagnosis runs"); }

// 7. Standing rules: added once, with the core purpose and the never-go-round line.
{ const p = withRules("Do X."); assert.match(p, /core purpose/); assert.match(p, /lowest cost and the best output/); assert.match(p, /Do only what is sure and safe/); assert.match(p, /going round a permission refusal/); assert.equal(withRules(p), p); ok("standing rules go into a prompt once"); }

console.log(`all ${n} passed`);
