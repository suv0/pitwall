// Keep-alive, the panel's half (23 Dec 2026). The brain's watch (a scheduled job, every minute) keeps the brain's background
// parts running and starts this panel when it stops; this half restarts the watch when its heartbeat file goes stale.
// Whichever of the two is alive brings back the other, so one crash or one disabled scheduled task is not enough to
// stop Pitwall. No new process: it is a timer inside the server, one file stat a minute.
//
// config.json:
//   "keepAlive": { "heartbeat": "<a file the watch writes on every run>", "start": ["<program>", "<args>"...],
//                  "staleMin": 5, "maxPerHour": 4 }
// It acts only while the brain reports background.on (Settings, "Keep Pitwall's background parts running"); a brain
// that sends no background block counts as on. At most maxPerHour starts an hour, staleMin apart; after that the
// Autopilot health row stays red until a start works, and the Start button there tries again at once.
import { statSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";

export function keepAliveSettings(cfg) {
  const k = cfg?.keepAlive ?? {};
  const start = Array.isArray(k.start) ? k.start.map(String).filter(Boolean) : [];
  return { on: !!k.heartbeat && start.length > 0, heartbeat: k.heartbeat ?? null, start,
    staleMs: Math.max(2, Number(k.staleMin) || 5) * 60_000, maxPerHour: Math.max(1, Number(k.maxPerHour) || 4) };
}

// Pure: should the watch be started now? beatAt is the heartbeat file's time (0 when it is missing).
export function due({ on = true, beatAt = 0, starts = [], now = Date.now(), staleMs = 5 * 60_000, maxPerHour = 4, force = false }) {
  if (!on) return { go: false, why: "switched off" };
  if (now - beatAt < staleMs) return { go: false, why: "running" };
  const recent = starts.filter((t) => now - t < 3600_000);
  if (!force && recent.length && now - recent[recent.length - 1] < staleMs) return { go: false, why: "starting" };
  if (!force && recent.length >= maxPerHour) return { go: false, why: "failed" };
  return { go: true, why: beatAt ? `no heartbeat for ${Math.round((now - beatAt) / 60_000)} min` : "no heartbeat on record" };
}

export function makeKeepAlive(cfg, { log = () => {}, isOn = () => true, run = (cmd) => { const c = spawn(cmd[0], cmd.slice(1), { detached: true, stdio: "ignore", windowsHide: true }); c.unref(); return c.pid; } } = {}) {
  // A watch this side started has no scheduler time limit, so a hung one is ended (its whole tree) before the next start.
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const end = (pid) => { if (!(pid > 0) || !alive(pid)) return; try { if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 15_000 }); else process.kill(-pid, "SIGKILL"); } catch {} };
  const s = keepAliveSettings(cfg);
  const st = { starts: [], last: null, failed: false };
  const beat = () => { try { return statSync(s.heartbeat).mtimeMs; } catch { return 0; } };
  function tick({ now = Date.now(), force = false } = {}) {
    if (!s.on) return { go: false, why: "not set up" };
    st.starts = st.starts.filter((t) => now - t < 3600_000);
    const d = due({ on: force || isOn(), beatAt: beat(), starts: st.starts, now, staleMs: s.staleMs, maxPerHour: s.maxPerHour, force });
    if (d.why === "running") st.failed = false;
    if (d.why === "failed" && !st.failed) { st.failed = true; log(`keep-alive: the watch did not come back after ${s.maxPerHour} starts this hour`); }
    if (!d.go) return d;
    try { end(st.pid); st.pid = run(s.start); st.starts.push(now); st.last = { at: new Date(now).toISOString(), why: d.why }; log(`keep-alive: started the watch (${d.why})`); }
    catch (e) { log(`keep-alive: could not start the watch: ${e.message}`); return { go: false, why: "start failed" }; }
    return d;
  }
  const status = () => s.on ? { last: st.last, failed: st.failed, startsThisHour: st.starts.length } : null;
  return { settings: s, tick, status };
}
