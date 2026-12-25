// The server's background passes and the Settings rows that switch them (panel-settings.mjs). Each timer always runs and
// looks at its own switch first, so a change works without a restart. server.mjs hands in what each pass runs.
import { settings as cleanupSettings } from "../core/proc-cleanup.mjs";
import { settings as portsSettings } from "../core/docker-ports.mjs";
import { settings as engineSettings } from "../core/docker-engine.mjs";
import { makePanelSettings } from "./panel-settings.mjs";

export function every({ ms, first, name, on, pass, log = () => {} }) {
  let busy = false;
  const go = () => { if (busy || !on()) return; busy = true; Promise.resolve().then(pass).catch((e) => log(`${name}: ${e.message}`)).finally(() => { busy = false; }); };
  setTimeout(() => { go(); if (ms) setInterval(go, ms).unref(); }, first).unref();
  return go;
}

export function makeSwitches({ cfg, file = null, demo = false, dataDir, log = () => {}, keepAlive, notion, notionSync, readNotion, readSync, runCleanup, runPorts, runEngine, stopProc, prioritise = () => {}, notionChanged = () => {}, minute = 60_000, syncMs = 10_000 }) {
  const started = {}, again = {}, onNow = {
    cleanup: (c) => cleanupSettings(c).on, dockerPorts: (c) => portsSettings(c).on, dockerEngine: (c) => engineSettings(c).on,
    notion: (c) => c.notion?.on === true, notionSync: (c) => (c.notion?.sync?.mergeUpdates?.on === true ? "merge" : c.notion?.sync?.on === true),
  };
  const panel = makePanelSettings({ cfg, file, log, onChange: (section, before) => {
    if (section === "priority") prioritise();
    if (section === "notion") notionChanged();
    const was = { ...cfg, [section]: before };
    for (const k of section === "notion" ? ["notion", "notionSync"] : [section]) { const now = onNow[k]?.(cfg); if (now && now !== onNow[k](was)) setTimeout(() => { again[k]?.(); started[k]?.(); }).unref(); }
  } });
  function start() {
    const spaced = (k, src, read) => { let at = 0; again[k] = () => { at = 0; }; return { on: () => src.settings.on && Date.now() - at >= (src.settings.everyMin - 1 / 12) * minute, pass: () => { at = Date.now(); return read(); } }; };
    started.notion = every({ ms: demo ? 0 : minute, first: demo ? 500 : minute / 2, name: "notion", log, ...spaced("notion", notion, readNotion) });
    started.notionSync = every({ ms: demo ? 0 : minute, first: demo ? 500 : minute * 0.75, name: "notion sync", log, ...spaced("notionSync", notionSync, readSync) });
    if (demo) return;
    setInterval(panel.sync, syncMs).unref();
    every({ ms: minute, first: 2 * minute, name: "keep-alive", log, on: () => keepAlive.settings.on, pass: () => keepAlive.tick() });
    const stop = (pid, startMs) => { const s = cleanupSettings(cfg); return s.on && s.live ? stopProc(pid, startMs) : { ok: false, why: "switched off" }; };
    started.cleanup = every({ ms: 5 * minute, first: minute, name: "cleanup", log, on: () => onNow.cleanup(cfg), pass: () => runCleanup(cfg, { log, dataDir, stop }) });
    started.dockerPorts = every({ ms: minute, first: 0, name: "docker ports", log, on: () => onNow.dockerPorts(cfg), pass: () => runPorts(cfg, { log }) });
    started.dockerEngine = every({ ms: minute, first: 0, name: "docker engine", log, on: () => onNow.dockerEngine(cfg), pass: () => runEngine(cfg, { log }) });
  }
  const afterDefaults = (r) => { if (!r.ok) return r; const own = panel.defaults(); return { ...r, ok: own.ok, output: [r.output, own.output].filter(Boolean).join(" ") }; };
  return { ...panel, start, afterDefaults };
}
