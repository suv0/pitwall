// Keep-alive, the panel's half (23 Dec 2026). A brain may run a short "watch" script every minute from a scheduler and
// use it to keep its own background parts running, this panel included. This half covers the watch: when its heartbeat
// file goes stale, the server runs the watch itself, every minute or two, until the scheduler is back. Whichever of the two is
// alive brings back the other, so one crash or one disabled scheduled task is not enough to stop Pitwall. No new
// process: a timer inside the server, one file stat a minute, and at most one watch run at a time.
//
// config.json:
//   "keepAlive": { "heartbeat": "<a file the watch writes on every run>", "start": ["<program>", "<args>"...],
//                  "staleMin": 3, "maxPerHour": 4, "on": true }
// "on" and the two numbers can also be changed in Settings; the heartbeat file and the start command only here. The
// config is read again at every check.
// It acts only while the brain reports background.on (Settings, "Keep Pitwall's background parts running"); a brain
// that sends no background block counts as on. Only a run that did not refresh the heartbeat counts as a failed start;
// after maxPerHour of those in an hour it stops trying and the Autopilot health row says so, until a run works or
// Start is pressed.
import { statSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";

export const TAKEOVER_MS = 100_000; // while the panel runs the watch, a heartbeat older than this means "run it again"
export const HANDBACK_MS = 10 * 60_000; // no run needed for this long: the scheduler is back

export function keepAliveSettings(cfg) {
  const k = cfg?.keepAlive ?? {};
  const start = Array.isArray(k.start) ? k.start.map(String).filter(Boolean) : [];
  const ready = !!k.heartbeat && start.length > 0;
  return { on: ready && k.on !== false, ready, heartbeat: k.heartbeat ?? null, start,
    staleMs: Math.max(2, Number(k.staleMin) || 3) * 60_000, maxPerHour: Math.max(1, Number(k.maxPerHour) || 4) };
}

// Pure: run the watch now? beatAt is the heartbeat file's time (0 when missing); fails are failed runs' times.
export function due({ on = true, beatAt = 0, now = Date.now(), staleMs = 3 * 60_000, takeover = false, childAlive = false, fails = [], maxPerHour = 4, force = false }) {
  if (!on && !force) return { go: false, why: "switched off" };
  if (childAlive) return { go: false, why: "starting" };
  const age = now - beatAt;
  if (!force && age < (takeover ? TAKEOVER_MS : staleMs)) return { go: false, why: "running" };
  if (!force && fails.filter((t) => now - t < 3600_000).length >= maxPerHour) return { go: false, why: "failed" };
  return { go: true, why: beatAt ? `no heartbeat for ${Math.round(age / 60_000)} min` : "no heartbeat on record" };
}

const defaultRun = (cmd) => { const c = spawn(cmd[0], cmd.slice(1), { detached: true, stdio: "ignore", windowsHide: true }); c.unref(); return c.pid; };
const pidAlive = (pid) => { if (!(pid > 0)) return false; try { process.kill(pid, 0); return true; } catch { return false; } };

export function makeKeepAlive(cfg, { log = () => {}, isOn = () => true, run = defaultRun, alive = pidAlive } = {}) {
  let s = keepAliveSettings(cfg);
  const st = { fails: [], last: null, failed: false, takeover: false, pid: 0, startAt: 0, judged: true };
  const beat = () => { try { return statSync(s.heartbeat).mtimeMs; } catch { return 0; } };
  // A run the scheduler did not start has no time limit: one still alive after 3 minutes is hung and its tree is ended.
  const end = (pid) => { try { if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 15_000 }); else process.kill(-pid, "SIGKILL"); } catch {} };
  function tick({ now = Date.now(), force = false } = {}) {
    s = keepAliveSettings(cfg);
    if (!s.ready) return { go: false, why: "not set up" };
    const b = beat();
    let childAlive = alive(st.pid);
    if (childAlive && now - st.startAt > 3 * 60_000) { end(st.pid); childAlive = false; }
    if (!st.judged && !childAlive) { // judge the last run once it ended: did it write the heartbeat?
      st.judged = true;
      if (b < st.startAt) { st.fails.push(now); log("keep-alive: the watch ran but wrote no heartbeat"); }
    }
    st.fails = st.fails.filter((t) => now - t < 3600_000);
    if (st.takeover && now - st.startAt > HANDBACK_MS) { st.takeover = false; log("keep-alive: the scheduler runs the watch again; handing back"); }
    const d = due({ on: s.on && isOn(), beatAt: b, now, staleMs: s.staleMs, takeover: st.takeover, childAlive, fails: st.fails, maxPerHour: s.maxPerHour, force });
    if (d.why === "running") st.failed = false;
    if (d.why === "failed" && !st.failed) { st.failed = true; log(`keep-alive: ${s.maxPerHour} watch runs this hour wrote no heartbeat; stopped trying`); }
    if (!d.go) return d;
    if (force) st.fails = [];
    try {
      st.pid = run(s.start); st.startAt = now; st.judged = false;
      if (!st.takeover) log(`keep-alive: running the watch from the panel (${d.why})`);
      st.takeover = true; st.last = { at: new Date(now).toISOString(), why: d.why };
    } catch (e) { st.fails.push(now); log(`keep-alive: could not start the watch: ${e.message}`); return { go: false, why: "start failed" }; }
    return d;
  }
  const status = () => keepAliveSettings(cfg).ready ? { last: st.last, failed: st.failed, takeover: st.takeover, failsThisHour: st.fails.length } : null;
  return { get settings() { return keepAliveSettings(cfg); }, tick, status };
}
