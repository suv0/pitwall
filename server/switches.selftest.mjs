// Background passes and their switches: timing, the switch is asked each time, a pass at once when turned on, late stops, Reset all.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { every, makeSwitches } from "./switches.mjs";

const root = mkdtempSync(join(tmpdir(), "pw-passes-"));
process.on("exit", () => { try { rmSync(root, { recursive: true, force: true }); } catch {} });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end && !f(); ) await wait(10); return f(); };
let n = 0;
function rig(config, over = {}) {
  const file = join(root, `c-${++n}.json`), ran = { cleanup: 0, ports: 0, engine: 0, keep: 0, notion: 0, sync: 0, prio: 0 }, killed = [];
  writeFileSync(file, JSON.stringify(config));
  const cfg = structuredClone(config), src = (get) => ({ get settings() { return { on: get(cfg) === true, everyMin: 5 }; } });
  const s = makeSwitches({ cfg, file, minute: 600_000, keepAlive: { get settings() { return { on: cfg.keepAlive?.on !== false }; }, tick: () => { ran.keep++; } }, notion: src((c) => c.notion?.on), notionSync: src((c) => c.notion?.sync?.on),
    readNotion: () => { ran.notion++; }, readSync: () => { ran.sync++; }, runCleanup: () => { ran.cleanup++; }, runPorts: () => { ran.ports++; }, runEngine: () => { ran.engine++; }, stopProc: (...a) => { killed.push(a); return { ok: true }; }, prioritise: () => { ran.prio++; }, ...over });
  return { s, cfg, file, ran, killed, set: (k, v) => { const r = s.set([`rule.panel.${k}`, v, ...(v === "true" ? ["confirmed"] : [])]); assert.equal(r.ok, true, r.output); } };
}

test("the interval starts after the first wait, so the first check is never early", async () => {
  const at = [], t0 = performance.now();
  every({ ms: 150, first: 600, name: "x", on: () => true, pass: () => { at.push(performance.now() - t0); } });
  await until(() => at.length >= 3);
  assert.ok(at[0] >= 590, `first at ${at[0]}`); assert.ok(at[1] - at[0] >= 100, `second at ${at[1]}`);
});
test("keep-alive first looks after two minutes, not one", async () => {
  const r = rig({}, { minute: 400 }); const t0 = performance.now(); r.s.start();
  await until(() => r.ran.keep); assert.ok(performance.now() - t0 >= 780, `at ${performance.now() - t0}`);
});
test("a pass runs only while its own switch is on, asked every time", async () => {
  const r = rig({ keepAlive: { on: false } }, { minute: 60 }); r.s.start(); await wait(900);
  assert.deepEqual(r.ran, { cleanup: 0, ports: 0, engine: 0, keep: 0, notion: 0, sync: 0, prio: 0 });
  Object.assign(r.cfg, { keepAlive: {}, cleanup: { on: true }, dockerPorts: { on: true }, dockerEngine: { on: true }, notion: { on: true, sync: { on: true } } });
  assert.ok(await until(() => ["cleanup", "ports", "engine", "keep", "notion", "sync"].every((k) => r.ran[k] > 0)), JSON.stringify(r.ran));
  Object.assign(r.cfg, { keepAlive: { on: false }, cleanup: {}, dockerPorts: {}, dockerEngine: {}, notion: {} });
  const then = { ...r.ran }; await wait(500); assert.deepEqual(r.ran, then);
});
test("turning a switch on runs its pass at once; a number or turning it off does not", async () => {
  const r = rig({ notion: { requests: { view: "a" }, plan: { view: "b" }, releases: { view: "c" } } }); r.s.start(); await wait(50);
  for (const [key, k] of [["cleanup.on", "cleanup"], ["dockerPorts.on", "ports"], ["dockerEngine.on", "engine"], ["notion.on", "notion"]]) { r.set(key, "true"); assert.ok(await until(() => r.ran[k] === 1), key); }
  r.set("cleanup.busyPercent", "60"); r.set("cleanup.live", "false"); r.set("dockerPorts.maxPerHour", "3"); r.set("cleanup.on", "false"); await wait(150);
  assert.equal(r.ran.cleanup, 1); assert.equal(r.ran.ports, 1);
  r.set("priority.raise", "false"); assert.equal(r.ran.prio, 1);
});
test("a stop is refused when cleanup or its stops were turned off during the pass", async () => {
  let stop, done; const r = rig({ cleanup: { on: true } }, { minute: 30, runCleanup: (_, o) => { stop = o.stop; return new Promise((ok) => { done = ok; }); } });
  r.s.start(); assert.ok(await until(() => stop));
  assert.deepEqual(stop(5, 6), { ok: true }); r.set("cleanup.live", "false"); assert.equal(stop(5, 6).ok, false);
  r.set("cleanup.live", "true"); r.set("cleanup.on", "false"); assert.equal(stop(5, 6).ok, false); assert.deepEqual(r.killed, [[5, 6]]); done();
});
test("Reset all also resets the panel's own switches, and not when the brain refused", () => {
  const r = rig({ cleanup: { on: true } });
  assert.deepEqual(r.s.afterDefaults({ ok: false, output: "no" }), { ok: false, output: "no" }); assert.equal(r.cfg.cleanup.on, true);
  const out = r.s.afterDefaults({ ok: true, output: "Brain done." }); assert.match(out.output, /^Brain done\. 1 panel setting back/); assert.equal(JSON.parse(readFileSync(r.file, "utf8")).cleanup.on, undefined);
});
test("a hand edit of the file is picked up without any brain read", async () => {
  const r = rig({}, { syncMs: 30 }); r.s.start(); writeFileSync(r.file, JSON.stringify({ dockerEngine: { on: true } }));
  assert.ok(await until(() => r.ran.engine === 1)); assert.equal(r.cfg.dockerEngine.on, true);
});
