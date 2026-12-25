// node core/proc-cleanup.selftest.mjs: the PC cleanup rules on fixture process lists.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, utimesSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { classify, chainOf, ownerOf, judge, routedAsk, parseVerdict, signature, loadSummary, settings, parsePs, parseListen, cpuTime, jobsFrom, tick, finishedDir, QUIET_MS } from "./proc-cleanup.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url))).replace(/\//g, "\\");
const NOW = Date.parse("2026-12-21T11:00:00Z"), H = 3600_000;
const P = (pid, ppid, name, cmd, ageH = 3, extra = {}) => ({ pid, ppid, name, cmd, startMs: NOW - ageH * H, cpuSec: 0, memMB: 50, ...extra });
const run = (procs, ctx = {}) => Object.fromEntries(classify(procs, { now: NOW, selfPid: 1, cores: new Map(procs.map((p) => [p.pid, 0])), tracked: [], liveRunDirs: [], finished: () => false, busy: false, seen: {}, cfg: {}, ...ctx }).map((r) => [r.pid, r]));
let n = 0; const ok = (name, fn) => { fn(); n++; };

ok("a busy PC full of processes in use: nothing is stopped", () => {
  const procs = [
    P(100, 90, "explorer.exe", "explorer", 80), P(200, 100, "claude.exe", "Claude desktop", 5),
    P(210, 200, "cmd.exe", "cmd /c npx some-mcp"), P(211, 210, "node.exe", "node C:\\npm\\some-mcp\\index.js"),
    P(300, 100, "codex.exe", "codex app-server", 5), P(321, 300, "node.exe", "node C:\\Users\\u\\.codex\\plugins\\security\\mcp\\server.mjs"),
    P(400, 8888, "node.exe", `node ${ROOT}\\server\\server.mjs`), P(401, 8888, "node.exe", `node ${ROOT}\\builder\\tick.mjs`),
    P(500, 8889, "node.exe", `node ${ROOT}\\builder\\runner.mjs C:\\runs\\fix-1\\prompt.md C:\\runs\\fix-1\\run.log`, 0.5),
    P(501, 500, "claude.exe", "claude -p", 0.5), P(502, 501, "bash.exe", "bash -c tsc", 0.4), P(503, 502, "node.exe", "node tsc --noEmit", 0.4, { memMB: 900 }),
    P(950, 8894, "com.docker.backend.exe", "", 80, { memMB: 11000 }),
  ];
  const r = run(procs, { tracked: [500], liveRunDirs: ["C:\\runs\\fix-1"], busy: true, cores: new Map([[503, 0.8], [950, 2.4]]) });
  for (const p of procs) if (r[p.pid]) assert.equal(r[p.pid].verdict, "keep", `${p.pid}: ${r[p.pid].why}`);
  assert.match(r[211].why, /open claude/); assert.match(r[321].why, /open codex/); assert.match(r[503].why, /running job/); assert.match(r[400].why, /Pitwall script/);
});

ok("a finished runner and what it started", () => {
  const procs = [P(500, 8889, "node.exe", `node ${ROOT}\\builder\\runner.mjs C:\\runs\\fix-1\\prompt.md C:\\runs\\fix-1\\run.log`, 2), P(503, 500, "cmd.exe", "cmd /c claude -p", 2), P(510, 8889, "node.exe", `node ${ROOT}\\builder\\runner.mjs C:\\runs\\fix-2\\prompt.md C:\\runs\\fix-2\\run.log`, 2)];
  const r = run(procs, { finished: (d) => d === "C:\\runs\\fix-1", listening: [] });
  assert.equal(r[500].verdict, "safe"); assert.equal(r[503].verdict, "safe"); assert.equal(r[510].verdict, "keep");
  assert.equal(run(procs, { finished: () => true })[500].verdict, "keep", "ports unknown: kept");
  const withClaude = [procs[0], P(501, 500, "claude.exe", "claude -p", 2), P(502, 501, "node.exe", "node vite --port 5173", 2)];
  const rc = run(withClaude, { finished: () => true, listening: [502] });
  assert.equal(rc[501].verdict, "keep", "its child serves a port"); assert.equal(rc[502].verdict, "keep");
  assert.equal(run(withClaude.slice(0, 2), { finished: () => true, listening: [] })[501].verdict, "safe", "a hung claude -p of a finished job"); assert.equal(run(withClaude, { finished: () => true, listening: [] })[501].verdict, "keep", "with a tool still running it is working");
  assert.equal(run(procs, { finished: () => true, liveRunDirs: ["C:/runs/fix-1"], listening: [] })[500].verdict, "keep", "held run folder");
  assert.equal(run(procs.map((p) => ({ ...p, startMs: NOW - 60_000 })), { finished: () => true, listening: [] })[500].verdict, "keep", "too young");
});

ok("helpers of a closed session; the nearest app decides", () => {
  const procs = [P(100, 90, "explorer.exe", "", 80), P(200, 100, "claude.exe", "Claude desktop", 9), P(211, 210, "node.exe", "node C:\\npm\\mcp\\index.js", 2), P(212, 999, "node.exe", `node ${ROOT}\\server\\server.mjs`, 2)];
  const L = NOW - H;
  const seen = { 210: { ppid: 205, name: "cmd.exe", startMs: NOW - 3 * H, last: L }, 205: { ppid: 200, name: "claude.exe", startMs: NOW - 4 * H, last: L }, 999: { ppid: 200, name: "claude.exe", startMs: NOW - 4 * H, last: L } };
  const r = run(procs, { seen, listening: [] });
  assert.equal(r[211].verdict, "safe"); assert.equal(r[211].rule, "closed-session");
  assert.equal(r[212].verdict, "keep", "Pitwall started from a closed session stays");
  assert.deepEqual(chainOf(procs[2], new Map(procs.map((p) => [p.pid, p])), seen).map((x) => [x.pid, x.alive]), [[210, false], [205, false], [200, true], [100, true]]);
  assert.equal(run([...procs, P(205, 200, "claude.exe", "claude", 4), P(210, 205, "cmd.exe", "cmd", 3)], { seen, listening: [] })[211].verdict, "keep", "session still open");
  assert.equal(run(procs, { seen })[211].verdict, "keep", "ports unknown");
  assert.equal(run([...procs, P(214, 211, "node.exe", "node next dev", 1.5)], { seen, listening: [214] })[211].verdict, "keep", "a child serves a port");
  assert.equal(run(procs, { seen: { ...seen, 205: { ...seen[205], last: NOW - 5 * 60_000 } }, listening: [] })[211].verdict, "keep", "closed 5 min ago");
  assert.notEqual(run(procs, { seen: { ...seen, 205: { ...seen[205], last: NOW - 3.5 * H } }, listening: [] })[211]?.verdict, "safe", "remembered parent gone before the child started: a reused id");
  assert.notEqual(run([P(211, 210, "node.exe", "node x", 2), P(210, 1, "claude.exe", "claude", 0.1)])[211]?.verdict, "safe", "reused parent id");
  assert.equal(run([P(211, 210, "node.exe", "node C:\\keep-me\\x.js", 2)], { seen, protect: ["keep-me"], listening: [] })[211].verdict, "keep", "protect words");
});

ok("heavy and unknown: asked only while busy", () => {
  const x = P(77, 4242, "weird.exe", "C:\\Tools\\weird.exe --loop", 3);
  assert.equal(run([x], { busy: true, cores: new Map([[77, 1.2]]) })[77].verdict, "ask");
  assert.equal(run([{ ...x, startMs: NOW - 5 * 60_000 }], { busy: true, cores: new Map([[77, 1.2]]) })[77].verdict, "keep", "too young to ask");
  assert.equal(run([x], { busy: false, cores: new Map([[77, 1.2]]) })[77].verdict, "keep");
  assert.equal(run([x], { busy: true, cores: new Map([[77, 0.1]]) })[77], undefined);
  assert.equal(run([{ ...x, memMB: 4000 }], { busy: true })[77].verdict, "ask");
});

// the judge: a first look, a second opinion from another provider when unsure, no answer is never a stop
{
  assert.deepEqual(parseVerdict('x {"verdict":"safe","why":"done"}'), { verdict: "safe", why: "done" });
  assert.equal(parseVerdict('{"verdict":"maybe"}'), null);
  const r = { pid: 1, name: "weird.exe", cmd: "weird --pid 1234", ageMin: 30, cores: 1, memMB: 10, chain: [] }, load = { cpuPct: 90, byCpu: [] };
  const calls = [], ask = async (p, step, o = {}) => { calls.push(step + (o.avoid?.length ? `-avoid:${o.avoid}` : "")); return step === "first" ? { text: '{"verdict":"unsure","why":"?"}', who: "claude-a haiku", provider: "claude-a" } : { text: '{"verdict":"safe","why":"finished"}', who: "codex gpt-x", provider: "codex" }; };
  const cache = {};
  const v = await judge(r, { load, ask, cache, now: NOW });
  assert.deepEqual([v.verdict, calls.join()], ["unsure", "first,second-avoid:claude-a"], "one safe is not a stop; the second opinion skips the first provider");
  const both = async (p, step) => step === "first" ? { text: '{"verdict":"safe","why":"a"}', who: "qwen q", provider: "qwen" } : { text: '{"verdict":"safe","why":"b"}', who: "codex gpt-x", provider: "codex" };
  assert.deepEqual(((x) => [x.verdict, x.model])(await judge({ ...r, name: "two.exe" }, { load, ask: both, cache: {}, now: NOW })), ["safe", "qwen q + codex gpt-x"], "two providers agree");
  assert.equal((await judge({ ...r, name: "same.exe" }, { load, ask: async () => ({ text: '{"verdict":"safe","why":"x"}', provider: "qwen" }), cache: {}, now: NOW })).verdict, "unsure", "one provider twice");
  assert.equal((await judge({ ...r, name: "pin.exe" }, { load, ask: async () => '{"verdict":"safe","why":"x"}', cache: {}, now: NOW })).verdict, "unsure", "pinned models (provider unknown) never stop alone");
  // the routed path: the router's pick answers; a failing provider is set aside for the next; the second skips the first
  const plans = { small: ["claude-a", "codex"], large: ["claude-a", "codex", "qwen"] }, seen = [];
  const routeFn = (job) => { const p = plans[job.size].find((x) => !(job.exclude ?? []).includes(x)); seen.push(`${job.size}:${p ?? "none"}`); return p ? { provider: p, model: "m", builder: "cli" } : { hold: true, why: "nobody" }; };
  const run = (rc, plan) => plan.provider === "claude-a" ? { ok: false, error: "usage limit" } : { ok: true, out: '{"verdict":"keep","why":"x"}' };
  const a = routedAsk("p", "first", {}, { routeFn, run, rcfg: {}, dataDir: "x" });
  assert.deepEqual([a.provider, seen.join()], ["codex", "small:claude-a,small:codex"]);
  seen.length = 0;
  const b = routedAsk("p", "second", { avoid: ["codex"] }, { routeFn, run, rcfg: {}, dataDir: "x" });
  assert.deepEqual([b.provider, seen.join()], ["qwen", "large:claude-a,large:qwen"]);
  assert.equal(routedAsk("p", "first", { avoid: ["claude-a", "codex"] }, { routeFn, run, rcfg: {}, dataDir: "x" }), null, "nobody left: no answer, never a stop");
  assert.notEqual((await judge({ ...r, cmd: "weird --pid 99" }, { load, ask, cache, now: NOW })).cached, true, "safe is never reused");
  await judge({ ...r, name: "k.exe" }, { load, ask: async () => '{"verdict":"keep","why":"in use"}', cache, now: NOW });
  assert.equal((await judge({ ...r, name: "k.exe", cmd: "weird --pid 7" }, { load, ask, cache, now: NOW })).cached, true, "keep is reused");
  assert.notEqual((await judge({ ...r, name: "k.exe", chain: [{ name: "bash", alive: false }] }, { load, ask, cache, now: NOW })).cached, true, "other parents: asked again");
  assert.equal((await judge({ ...r, name: "o.exe" }, { load, ask: async () => null, cache, now: NOW })).verdict, "unsure");
  assert.equal(signature({ name: "a.exe", cmd: "x 12" }), signature({ name: "A.EXE", cmd: "x 99" }));
}

ok("load by owner, settings, ps parsing, job files", () => {
  const l = loadSummary([P(950, 1, "com.docker.backend.exe", "", 9, { memMB: 11000 }), P(951, 1, "msedge.exe", "", 9, { memMB: 300 })], new Map([[950, 2.4], [951, 1.2]]), 12, (p) => ownerOf(p));
  assert.equal(l.cpuPct, 30); assert.equal(l.byCpu[0].owner, "Docker"); assert.equal(l.byCpu[1].owner, "Browser");
  assert.equal(settings({}).on, false); assert.equal(settings({ cleanup: { on: true } }).live, true); assert.equal(settings({ cleanup: { busyPercent: 5 } }).busyPercent, 30);
  assert.equal(cpuTime("1-02:03:04"), 93784); assert.equal(cpuTime("03:04"), 184);
  const ps = parsePs("   12     1 Mon Dec 21 10:00:00 2026 00:01:30 20480 /usr/bin/node server.js --port 3000\n");
  assert.deepEqual([ps[0].pid, ps[0].ppid, ps[0].cpuSec, ps[0].memMB, ps[0].name, ps[0].cmd, new Date(ps[0].startMs).getFullYear()], [12, 1, 90, 20, "node", "/usr/bin/node server.js --port 3000", 2026]);
  assert.equal(parsePs("   12     1 Mon Dec 21 10:00:00 2026 00:01:30 20480 /usr/bin/node a\n")[0].startMs, ps[0].startMs, "same start time on every pass");
  assert.deepEqual(parseListen('LISTEN 0 511 *:3000 *:* users:(("node",pid=12,fd=20))\nLISTEN 0 5 *:22 *:* users:(("sshd",pid=7,fd=3),("sshd",pid=12,fd=3))', "linux"), [12, 7]);
  assert.deepEqual(parseListen("p12\nf20\np44\n", "darwin"), [12, 44]);
  const d = mkdtempSync(join(tmpdir(), "pc-")); writeFileSync(join(d, "s.json"), JSON.stringify({ job: { pid: 5, runDir: "C:/r/1", kind: "fix", target: 3 }, other: 1, list: [1], more: [{ pid: 6, runDir: "C:/r/2", kind: "build", target: 4 }] }));
  assert.deepEqual(jobsFrom([join(d, "s.json"), join(d, "missing.json")]), { pids: [5, 6], dirs: ["C:/r/1", "C:/r/2"], names: ["job fix 3", "more1 build 4"] });
});

ok("a working job, a watcher wrapper, a busy leftover", () => {
  const procs = [P(500, 8889, "node.exe", `node ${ROOT}\\builder\\runner.mjs C:\\runs\\s\\prompt.md C:\\runs\\s\\run.log`, 2), P(502, 500, "claude.exe", "claude -p", 2), P(503, 502, "bash.exe", "bash -c test", 0.5), P(504, 503, "node.exe", "node vitest run", 0.5)];
  const r = run(procs, { finished: () => true, listening: [] });
  for (const id of [500, 502, 503, 504]) assert.notEqual(r[id]?.verdict, "safe", `tool running: ${id}`);
  const L = NOW - H, seen = { 210: { ppid: 205, name: "cmd.exe", startMs: NOW - 3 * H, last: L }, 205: { ppid: 200, name: "claude.exe", startMs: NOW - 4 * H, last: L } };
  const base = [P(200, 100, "claude.exe", "Claude desktop", 9), P(100, 90, "explorer.exe", "", 80)];
  assert.match(run([...base, P(211, 210, "bash.exe", "bash -c watch", 2), P(215, 211, "docker.exe", "docker compose watch", 2)], { seen, listening: [] })[211].why, /runs a program/);
  assert.equal(run([...base, P(211, 210, "node.exe", "node mcp.js", 2)], { seen, listening: [], cores: new Map([[211, 0.3]]) })[211].verdict, "keep");
  assert.equal(run([...base, P(211, 210, "node.exe", "node mcp.js", 2)], { seen, listening: [], busy: true, cores: new Map([[211, 1.5]]) })[211].verdict, "ask");
  assert.equal(run([...base, P(211, 210, "node.exe", "node mcp.js", 2)], { seen, listening: [], cores: new Map() })[211].verdict, "keep", "CPU unknown");
});

// tick: two passes; the first only remembers, the second stops (live) or only logs (dry run).
{
  const d = mkdtempSync(join(tmpdir(), "pc-")), file = join(d, "proc-cleanup.json"), run1 = join(d, "runs", "fix-9");
  mkdirSync(run1, { recursive: true }); writeFileSync(join(run1, "result.json"), "{}"); writeFileSync(join(run1, "run.log"), "x");
  assert.equal(finishedDir(run1), false, "run.log written just now: the run may still be going");
  const old = (Date.now() - QUIET_MS - 60_000) / 1000; utimesSync(join(run1, "run.log"), old, old); utimesSync(join(run1, "result.json"), old, old);
  assert.equal(finishedDir(run1), true);
  const runner = P(500, 8889, "node.exe", `node ${ROOT}\\builder\\runner.mjs ${join(run1, "prompt.md")} ${join(run1, "run.log")}`, 2);
  const list = async () => Object.assign([runner, P(600, 1, "svchost.exe", "", 50)], { listening: [] });
  const stops = [], logs = [];
  const deps = (live, now) => ({ list, now, file, dataDir: d, log: (m) => logs.push(m), stop: async (pid, start) => { stops.push([pid, start]); return { ok: true }; } });
  await tick({ cleanup: { on: true, live: false } }, deps(false, NOW));
  assert.equal(stops.length, 0); assert.equal(logs.length, 0, "first pass only remembers");
  await tick({ cleanup: { on: true, live: false } }, deps(false, NOW + 5 * 60_000));
  assert.equal(stops.length, 0); assert.match(logs[0], /would stop node\.exe 500/);
  await tick({ cleanup: { on: true } }, deps(true, NOW + 10 * 60_000));
  assert.deepEqual(stops, [[500, runner.startMs]]); assert.match(logs.at(-1), /stopped node\.exe 500/);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).stopped[0].rule, "finished-runner");
  assert.equal(readFileSync(file.replace(/\.json$/, ".jsonl"), "utf8").trim().split("\n").length, 1);
  assert.equal(await tick({}, deps(true, NOW)), null, "off by default");
  const quick = { ...deps(true, NOW), file: join(d, "quick.json") }, before = stops.length;
  await tick({ cleanup: { on: true } }, quick);
  assert.equal(await tick({ cleanup: { on: true } }, { ...quick, now: NOW + 3000 }), null, "3 s later is not a second sighting");
  assert.equal(stops.length, before);
  await tick({ cleanup: { on: true } }, { ...quick, now: NOW + 5 * 60_000 });
  assert.equal(stops.length, before + 1, "5 minutes later is");
  n++;
}
console.log(`proc-cleanup selftest: ${n} groups passed`);
