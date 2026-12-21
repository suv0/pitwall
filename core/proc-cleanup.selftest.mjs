// node core/proc-cleanup.selftest.mjs: the PC cleanup rules on fixture process lists.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { classify, chainOf, ownerOf, judge, parseVerdict, signature, loadSummary, settings, parsePs, cpuTime, jobsFrom, tick } from "./proc-cleanup.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url))).replace(/\//g, "\\");
const NOW = Date.parse("2026-12-21T11:00:00Z"), H = 3600_000;
const P = (pid, ppid, name, cmd, ageH = 3, extra = {}) => ({ pid, ppid, name, cmd, startMs: NOW - ageH * H, cpuSec: 0, memMB: 50, ...extra });
const run = (procs, ctx = {}) => Object.fromEntries(classify(procs, { now: NOW, selfPid: 1, tracked: [], liveRunDirs: [], finished: () => false, busy: false, seen: {}, cfg: {}, ...ctx }).map((r) => [r.pid, r]));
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
  const procs = [P(500, 8889, "node.exe", `node ${ROOT}\\builder\\runner.mjs C:\\runs\\fix-1\\prompt.md C:\\runs\\fix-1\\run.log`, 2), P(503, 500, "bash.exe", "bash -c tsc", 2), P(510, 8889, "node.exe", `node ${ROOT}\\builder\\runner.mjs C:\\runs\\fix-2\\prompt.md C:\\runs\\fix-2\\run.log`, 2)];
  const r = run(procs, { finished: (d) => d === "C:\\runs\\fix-1" });
  assert.equal(r[500].verdict, "safe"); assert.equal(r[503].verdict, "safe"); assert.equal(r[510].verdict, "keep");
  assert.equal(run(procs, { finished: () => true, liveRunDirs: ["C:/runs/fix-1"] })[500].verdict, "keep", "held run folder");
  assert.equal(run(procs.map((p) => ({ ...p, startMs: NOW - 60_000 })), { finished: () => true })[500].verdict, "keep", "too young");
});

ok("helpers of a closed session; the nearest app decides", () => {
  const procs = [P(100, 90, "explorer.exe", "", 80), P(200, 100, "claude.exe", "Claude desktop", 9), P(211, 210, "node.exe", "node C:\\npm\\mcp\\index.js", 2), P(212, 999, "node.exe", `node ${ROOT}\\server\\server.mjs`, 2)];
  const seen = { 210: { ppid: 205, name: "cmd.exe", startMs: NOW - 3 * H }, 205: { ppid: 200, name: "claude.exe", startMs: NOW - 4 * H }, 999: { ppid: 200, name: "claude.exe", startMs: NOW - 4 * H } };
  const r = run(procs, { seen });
  assert.equal(r[211].verdict, "safe"); assert.equal(r[211].rule, "closed-session");
  assert.equal(r[212].verdict, "keep", "Pitwall started from a closed session stays");
  assert.deepEqual(chainOf(procs[2], new Map(procs.map((p) => [p.pid, p])), seen).map((x) => [x.pid, x.alive]), [[210, false], [205, false], [200, true], [100, true]]);
  assert.equal(run([...procs, P(205, 200, "claude.exe", "claude", 4), P(210, 205, "cmd.exe", "cmd", 3)], { seen })[211].verdict, "keep", "session still open");
  assert.notEqual(run([P(211, 210, "node.exe", "node x", 2), P(210, 1, "claude.exe", "claude", 0.1)])[211]?.verdict, "safe", "reused parent id");
  assert.equal(run([P(211, 210, "node.exe", "node C:\\keep-me\\x.js", 2)], { seen, protect: ["keep-me"] })[211].verdict, "keep", "protect words");
});

ok("heavy and unknown: asked only while busy", () => {
  const x = P(77, 4242, "weird.exe", "C:\\Tools\\weird.exe --loop", 3);
  assert.equal(run([x], { busy: true, cores: new Map([[77, 1.2]]) })[77].verdict, "ask");
  assert.equal(run([x], { busy: false, cores: new Map([[77, 1.2]]) })[77].verdict, "keep");
  assert.equal(run([x], { busy: true, cores: new Map([[77, 0.1]]) })[77], undefined);
  assert.equal(run([{ ...x, memMB: 4000 }], { busy: true })[77].verdict, "ask");
});

// the model: cheap first, strong when unsure, no answer is never a stop
{
  assert.deepEqual(parseVerdict('x {"verdict":"safe","why":"done"}'), { verdict: "safe", why: "done" });
  assert.equal(parseVerdict('{"verdict":"maybe"}'), null);
  const r = { pid: 1, name: "weird.exe", cmd: "weird --pid 1234", ageMin: 30, cores: 1, memMB: 10, chain: [] }, load = { cpuPct: 90, byCpu: [] };
  const calls = [], ask = async (p, m) => { calls.push(m); return m === "haiku" ? '{"verdict":"unsure","why":"?"}' : '{"verdict":"safe","why":"finished"}'; };
  const cache = {};
  const v = await judge(r, { load, ask, cache, now: NOW });
  assert.deepEqual([v.verdict, v.model, calls.join()], ["safe", "opus", "haiku,opus"]);
  assert.equal((await judge({ ...r, cmd: "weird --pid 99" }, { load, ask, cache, now: NOW })).cached, true);
  assert.equal((await judge({ ...r, name: "o.exe" }, { load, ask: async () => null, cache, now: NOW })).verdict, "unsure");
  assert.equal(signature({ name: "a.exe", cmd: "x 12" }), signature({ name: "A.EXE", cmd: "x 99" }));
}

ok("load by owner, settings, ps parsing, job files", () => {
  const l = loadSummary([P(950, 1, "com.docker.backend.exe", "", 9, { memMB: 11000 }), P(951, 1, "msedge.exe", "", 9, { memMB: 300 })], new Map([[950, 2.4], [951, 1.2]]), 12, (p) => ownerOf(p));
  assert.equal(l.cpuPct, 30); assert.equal(l.byCpu[0].owner, "Docker"); assert.equal(l.byCpu[1].owner, "Browser");
  assert.equal(settings({}).on, false); assert.equal(settings({ cleanup: { on: true } }).live, true); assert.equal(settings({ cleanup: { busyPercent: 5 } }).busyPercent, 30);
  assert.equal(cpuTime("1-02:03:04"), 93784); assert.equal(cpuTime("03:04"), 184);
  const ps = parsePs(" 12  1  60 00:01:30 20480 /usr/bin/node node server.js\n", NOW);
  assert.deepEqual([ps[0].pid, ps[0].cpuSec, ps[0].memMB, ps[0].name, ps[0].startMs], [12, 90, 20, "node", NOW - 60_000]);
  const d = mkdtempSync(join(tmpdir(), "pc-")); writeFileSync(join(d, "s.json"), JSON.stringify({ job: { pid: 5, runDir: "C:/r/1", kind: "fix", target: 3 }, other: 1, list: [1] }));
  assert.deepEqual(jobsFrom([join(d, "s.json"), join(d, "missing.json")]), { pids: [5], dirs: ["C:/r/1"], names: ["job fix 3"] });
});

// tick: two passes; the first only remembers, the second stops (live) or only logs (dry run).
{
  const d = mkdtempSync(join(tmpdir(), "pc-")), file = join(d, "proc-cleanup.json"), run1 = join(d, "runs", "fix-9");
  mkdirSync(run1, { recursive: true }); writeFileSync(join(run1, "result.json"), "{}");
  const runner = P(500, 8889, "node.exe", `node ${ROOT}\\builder\\runner.mjs ${join(run1, "prompt.md")} ${join(run1, "run.log")}`, 2);
  const list = async () => [runner, P(600, 1, "svchost.exe", "", 50)];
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
  n++;
}
console.log(`proc-cleanup selftest: ${n} groups passed`);
