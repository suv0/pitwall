import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseBindings, eligible, pickTargets, judgePass, decide, overlaps, settings, tick, heal, readState, writeState, brokenNow, brokenDuring, isBroken, excuse, MAX_EXCUSED, RESTART_ARGS } from "./docker-ports.mjs";

const MIN = 60_000, T0 = Date.UTC(2026, 11, 20, 15, 0);
const PS = [
  "web|Up 2 hours|127.0.0.1:18200->3200/tcp",
  "api|Up 2 hours|127.0.0.1:18100->3100/tcp",
  "flags|Up 2 hours|127.0.0.1:16031->1031/tcp",
  "db|Up 2 hours (healthy)|0.0.0.0:5433->5432/tcp, [::]:5433->5432/tcp",
  "auth|Up 2 hours|127.0.0.1:4433-4434->4433-4434/tcp",
  "store|Up 2 hours|[::1]:9000->8080/tcp",
  "bench|Up 2 hours|9000/tcp",
  "fresh|Up 20 seconds|0.0.0.0:25499->5432/tcp",
  "starting|Up 3 minutes (health: starting)|127.0.0.1:7000->80/tcp",
].join("\n");
const R = (rows) => rows.map(([name, outcome]) => ({ name, outcome }));
const BROKEN = judgePass(R([["a", "reset"], ["b", "reset"], ["c", "reset"], ["d", "timeout"]]));
const base = { on: true, maxPerHour: 2, heals: [], engineUp: true, grace: false, healRunning: false, cardAt: 0 };

function fakeIo({ broken = () => false, desktop = true } = {}) {
  const calls = [];
  const io = {
    docker: async (args) => {
      calls.push(args);
      if (args[0] === "desktop" && args[1] === "version") return { ok: desktop, out: "" };
      if (args[0] === "ps" && args[2] === "{{.Names}}") return { ok: true, out: "web\napi\nflags\n" };
      if (args[0] === "ps") return { ok: true, out: PS };
      return { ok: true, out: "" };
    },
    probe: async () => (broken() ? "reset" : "data"),
  };
  return { io, calls };
}
const tmpFile = () => join(mkdtempSync(join(tmpdir(), "pw-ports-")), "docker-ports.json");

test("bindings: 0.0.0.0 to 127.0.0.1, [::] skipped, [::1] kept, ranges take the first port, unpublished skipped", () => {
  assert.deepEqual(parseBindings(PS).map((x) => x.key), ["127.0.0.1:18200", "127.0.0.1:18100", "127.0.0.1:16031", "127.0.0.1:5433", "127.0.0.1:4433", "::1:9000", "127.0.0.1:25499", "127.0.0.1:7000"]);
});
test("only settled containers are probed", () => {
  assert.equal(eligible("Up 2 hours (healthy)"), true);
  for (const s of ["Up 20 seconds", "Up About a minute", "Up 3 minutes (health: starting)", "Up 1 hour (unhealthy)", "Restarting (1) 5 seconds ago", "Exited (0)"]) assert.equal(eligible(s), false, s);
});
test("ports that answered before go first, one per container", () => {
  const k = pickTargets(parseBindings(PS), { "127.0.0.1:16031": T0 }, 3).map((x) => x.key);
  assert.equal(k[0], "127.0.0.1:16031");
  assert.equal(k.length, 3);
});
test("a dead app behind a healthy proxy is not a broken proxy", () => {
  assert.equal(judgePass(R([["a", "reset"], ["b", "data"], ["c", "data"]])).verdict, "ok");
  assert.equal(judgePass(R([["db", "closed"], ["a", "reset"], ["b", "reset"], ["c", "reset"]])).verdict, "ok");
  assert.equal(judgePass(R([["a", "reset"], ["b", "reset"]])).verdict, "unknown");
});
test("two failed passes a minute apart with a reset mean broken; under 45 s does not count", () => {
  const a = decide({}, { ...base, now: T0, pass: BROKEN });
  assert.equal(a.action, "none");
  assert.equal(decide(a.st, { ...base, now: T0 + 30_000, pass: BROKEN }).st.fails, 1);
  const b = decide(a.st, { ...base, now: T0 + MIN, pass: BROKEN });
  assert.equal(b.action, "heal");
  assert.deepEqual(b.st.episodes, [{ from: T0, to: null }]);
});
test("timeouts alone (a starved machine) need four passes", () => {
  const slow = judgePass(R([["a", "timeout"], ["b", "timeout"], ["c", "timeout"]]));
  const three = [0, 1, 2].reduce((s, i) => decide(s, { ...base, now: T0 + i * MIN, pass: slow }).st, {});
  assert.equal(three.status, "ok");
  assert.equal(decide(three, { ...base, now: T0 + 3 * MIN, pass: slow }).action, "heal");
});
test("engine down, a heal running, or the grace after one: nothing counted; an answering pass still ends the window", () => {
  const broken = decide(decide({}, { ...base, now: T0, pass: BROKEN }).st, { ...base, now: T0 + MIN, pass: BROKEN }).st;
  for (const c of [{ engineUp: false }, { healRunning: true }, { grace: true }]) assert.equal(decide(broken, { ...base, ...c, now: T0 + 2 * MIN, pass: BROKEN }).action, "wait");
  const h = decide(broken, { ...base, grace: true, now: T0 + 8 * MIN, pass: { verdict: "ok" } });
  assert.equal(h.action, "healed");
  assert.deepEqual(h.st.episodes, [{ from: T0, to: T0 + 8 * MIN }]);
});
test("restarts per hour are capped, then one alert until the repeat window", () => {
  const broken = decide(decide({}, { ...base, now: T0, pass: BROKEN }).st, { ...base, now: T0 + MIN, pass: BROKEN }).st;
  const heals = [T0 + 2 * MIN, T0 + 20 * MIN];
  assert.equal(decide(broken, { ...base, heals, now: T0 + 40 * MIN, pass: BROKEN }).action, "card");
  assert.equal(decide(broken, { ...base, heals, cardAt: T0 + 40 * MIN, now: T0 + 41 * MIN, pass: BROKEN }).action, "capped");
  assert.equal(decide(broken, { ...base, heals, now: T0 + 90 * MIN, pass: BROKEN }).action, "heal");
  assert.equal(decide(broken, { ...base, on: false, now: T0 + 2 * MIN, pass: BROKEN }).action, "off");
});
test("runs overlapping a broken window are excused, others are not", () => {
  const ep = [{ from: T0, to: T0 + 8 * MIN }];
  assert.equal(overlaps(ep, T0 - 30 * MIN, T0 + MIN), true);
  assert.equal(overlaps(ep, T0 - 30 * MIN, T0 - MIN), false);
  assert.equal(overlaps([{ from: T0, to: null }], T0 + 60 * MIN, T0 + 61 * MIN, T0 + 70 * MIN), true);
});
test("settings: off by default, restarts per hour clamped to 1..6", () => {
  assert.deepEqual(settings({}), { on: false, heal: true, maxPerHour: 2 });
  assert.equal(settings({ dockerPorts: { on: "yes" } }).on, false);
  assert.equal(settings({ dockerPorts: { on: true, maxPerHour: 99 } }).maxPerHour, 6);
  assert.equal(settings({ dockerPorts: { on: true, maxPerHour: 0 } }).maxPerHour, 2);
});
test("off by default: no Docker command runs and no state is written", async () => {
  const { io, calls } = fakeIo({ broken: () => true });
  const file = tmpFile();
  assert.equal((await tick({}, { io, file, now: T0 })).action, "disabled");
  assert.equal(calls.length, 0);
  assert.deepEqual(readState(file), {});
});
test("the restart is the fixed argument list, never anything from the config", async () => {
  let broken = true;
  const { io, calls } = fakeIo({ broken: () => broken });
  io.docker = ((inner) => async (args, t) => { if (args[1] === "restart") broken = false; return inner(args, t); })(io.docker);
  const r = await heal({ io, stepMs: 1, waitMs: 1000 });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.find((a) => a[1] === "restart"), [...RESTART_ARGS]);
  assert.equal(calls.filter((a) => a[0] === "desktop").every((a) => a.every((x) => !/[;&|`$<>]/.test(x))), true);
  assert.ok(Object.isFrozen(RESTART_ARGS));
});
test("Docker without the desktop command: noticed, never restarted", async () => {
  const { io, calls } = fakeIo({ broken: () => true, desktop: false });
  const r = await heal({ io, stepMs: 1, waitMs: 50 });
  assert.equal(r.ok, false);
  assert.equal(calls.some((a) => a[1] === "restart"), false);
});
test("the 20 Dec outage end to end: noticed on the second pass, restarted once, healed, excused", async () => {
  let broken = true;
  const { io, calls } = fakeIo({ broken: () => broken });
  io.docker = ((inner) => async (args, t) => { if (args[1] === "restart") broken = false; return inner(args, t); })(io.docker);
  const file = tmpFile(), cfg = { dockerPorts: { on: true } }, lines = [];
  const log = (s) => lines.push(s);
  assert.equal((await tick(cfg, { io, file, log, now: T0 })).action, "none");
  assert.equal(brokenNow(T0, file), false);
  const second = tick(cfg, { io, file, log, now: T0 + MIN });
  assert.equal((await second).action, "heal");
  assert.equal(calls.filter((a) => a[1] === "restart").length, 1);
  assert.equal(brokenDuring(T0 - 10 * MIN, T0 + 30_000, file), true);
  assert.equal((await tick(cfg, { io, file, log, now: T0 + 2 * MIN })).action, "healed");
  assert.equal(brokenNow(T0 + 2 * MIN, file), false);
  assert.equal(brokenDuring(T0 + 3 * MIN, T0 + 4 * MIN, file), false);
  assert.ok(lines.some((l) => /broken while the engine answers/.test(l)));
});

test("a window nobody closed ends at its last failed check, so later runs count again", () => {
  const s = { status: "broken", since: T0, lastFailAt: T0 + 2 * MIN, episodes: [{ from: T0, to: null }] };
  assert.equal(excuse(s, { startedAt: T0 + MIN, now: T0 + 3 * MIN, infra: true }), true);
  assert.equal(excuse(s, { startedAt: T0 + 120 * MIN, now: T0 + 130 * MIN, infra: true }), false);
  assert.equal(isBroken(s, T0 + 5 * MIN), true);
  assert.equal(isBroken(s, T0 + 13 * MIN), false);
});
test("a heal in progress keeps jobs waiting and the window open, up to 30 minutes", () => {
  const s = { status: "broken", since: T0, lastFailAt: T0 + MIN, healStartAt: T0 + MIN, healEndAt: 0, episodes: [{ from: T0, to: null }] };
  assert.equal(isBroken(s, T0 + 20 * MIN), true);
  assert.equal(excuse(s, { startedAt: T0 + 15 * MIN, now: T0 + 20 * MIN, infra: true }), true);
  assert.equal(isBroken(s, T0 + 40 * MIN), false);
  assert.equal(isBroken({ ...s, healEndAt: T0 + 9 * MIN }, T0 + 20 * MIN), false);
});
test("only infra or a refused or reset connection is excused, at most a few times", () => {
  const s = { status: "broken", since: T0, lastFailAt: T0 + 5 * MIN, episodes: [{ from: T0, to: null }] };
  const at = { startedAt: T0 + MIN, now: T0 + 4 * MIN };
  assert.equal(excuse(s, { ...at, text: "TypeError: x is undefined" }), false);
  assert.equal(excuse(s, { ...at, text: "curl: (56) Recv failure: Connection was reset" }), true);
  assert.equal(excuse(s, { ...at, infra: true, count: MAX_EXCUSED }), false);
});
test("containers that a restart left stopped are started before the ports are judged", async () => {
  let restarted = false, started = false;
  const { io, calls } = fakeIo({ broken: () => !started });
  io.docker = ((inner) => async (args, t) => {
    if (args[1] === "restart") restarted = true;
    if (args[0] === "start") started = true;
    if (args[0] === "ps" && args[2] === "{{.Names}}" && restarted && !started) return { ok: true, out: "web\n" };
    return inner(args, t);
  })(io.docker);
  const r = await heal({ io, stepMs: 1, waitMs: 1000 });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.find((a) => a[0] === "start"), ["start", "api", "flags"]);
});
test("without `docker desktop` the next broken check only notices, it never tries again", async () => {
  const { io, calls } = fakeIo({ broken: () => true, desktop: false });
  const file = tmpFile(), cfg = { dockerPorts: { on: true } };
  await tick(cfg, { io, file, now: T0 });
  assert.equal((await tick(cfg, { io, file, now: T0 + MIN })).action, "heal");
  assert.equal(readState(file).noDesktop, true);
  assert.equal((await tick(cfg, { io, file, now: Date.now() + 10 * MIN })).action, "off");
  assert.equal(calls.filter((a) => a[0] === "desktop" && a[1] === "version").length, 1);
});
test("the state file is one per machine, not per data folder", async () => {
  const { stateFile } = await import("./docker-ports.mjs");
  const keep = { d: process.env.PITWALL_DATA, f: process.env.PITWALL_DOCKER_PORTS_FILE };
  delete process.env.PITWALL_DOCKER_PORTS_FILE;
  process.env.PITWALL_DATA = "/somewhere/else";
  const a = stateFile();
  process.env.PITWALL_DATA = "/another/place";
  assert.equal(stateFile(), a);
  if (keep.d === undefined) delete process.env.PITWALL_DATA; else process.env.PITWALL_DATA = keep.d;
  if (keep.f !== undefined) process.env.PITWALL_DOCKER_PORTS_FILE = keep.f;
  writeState({ x: 1 }, tmpFile());
});
