// door.mjs: the phone door on the Tailscale address (2026-11-28).
// Tries port 80 (http://<name>). If that fails it uses 47800 (http://<name>:47800), and every 10 minutes tries
// 80 again and moves back when it frees. If the address itself is not there, Tailscale is off: try again every minute.
import http from "node:http";
import { execFileSync } from "node:child_process";

// What listens on a TCP port, by name. Null when nothing is found or the lookup is not possible.
// Windows: netstat -ano, then tasklist. macOS and Linux: lsof, else ss. Both are best effort: a port below 1024
// usually fails there for another reason (no admin rights), which the caller reports with the error code.
export function holderOf(port) {
  if (process.platform !== "win32") return holderUnix(port);
  try {
    const out = execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8", timeout: 10_000, windowsHide: true });
    const re = new RegExp(`^\\s*TCP\\s+\\S+:${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)`, "gim");
    const pids = [...new Set([...out.matchAll(re)].map((m) => m[1]))];
    if (!pids.length) return null;
    return pids.map((pid) => {
      let name = "unknown process";
      try { name = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim().split(",")[0]?.replace(/"/g, "") || name; } catch {}
      return pid === "4" ? "System (HTTP.sys, pid 4: IIS or a URL reservation)" : `${name} (pid ${pid})`;
    }).join(", ");
  } catch { return null; }
}

function holderUnix(port) {
  const run = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; } };
  // lsof -F prints one field per line: p<pid>, c<command>
  const l = run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"]);
  if (l) {
    const found = []; let pid = null;
    for (const line of l.split("\n")) { if (line[0] === "p") pid = line.slice(1); else if (line[0] === "c" && pid) found.push(`${line.slice(1)} (pid ${pid})`); }
    if (found.length) return [...new Set(found)].join(", ");
  }
  const ss = run("ss", ["-ltnpH", `sport = :${port}`]);
  const m = [...ss.matchAll(/users:\(\("([^"]+)",pid=(\d+)/g)].map((x) => `${x[1]} (pid ${x[2]})`);
  return m.length ? [...new Set(m)].join(", ") : null;
}

export function startDoor({ ip, primary = 80, fallback = 47800, handler, onChange = () => {}, name = "localhost", downMs = 60_000, upgradeMs = 600_000, holder = holderOf }) {
  const door = { state: "starting", url: null, port: null, holder: null, why: null, at: new Date().toISOString() };
  let srv = null, timer = null;
  const set = (p) => { Object.assign(door, p, { at: new Date().toISOString() }); onChange({ ...door }); };
  const urlOf = (port) => (port === 80 ? `http://${name}` : `http://${name}:${port}`);
  const bind = (port) => new Promise((resolve) => {
    const s = http.createServer(handler);
    s.once("error", (e) => resolve({ ok: false, code: e.code }));
    s.listen(port, ip, () => { s.on("error", () => {}); resolve({ ok: true, s }); });
  });
  const adopt = (s, port, extra) => {
    const old = srv; srv = s;
    if (old) try { old.close(); old.closeAllConnections?.(); } catch {}
    set({ state: port === primary ? "ok" : "fallback", url: urlOf(port), port, holder: null, why: null, ...extra });
  };
  async function acquire() {
    clearTimeout(timer);
    const a = await bind(primary);
    if (a.ok) return adopt(a.s, primary);
    if (a.code === "EADDRNOTAVAIL") { set({ state: "down", url: null, port: null, holder: null, why: "Tailscale is off on this PC" }); timer = setTimeout(acquire, downMs); return; }
    const who = holder(primary);
    const b = await bind(fallback);
    if (b.ok) { adopt(b.s, fallback, { holder: who, why: who ? `port ${primary} is held by ${who} (${a.code})` : a.code === "EACCES" ? `port ${primary} needs admin rights on this system (${a.code}), so the door uses ${fallback}` : `port ${primary} is not free (${a.code}) and the program holding it could not be named` }); timer = setTimeout(upgrade, upgradeMs); return; }
    set({ state: "down", url: null, port: null, holder: who, why: `ports ${primary} and ${fallback} both failed (${a.code}, ${b.code})` });
    timer = setTimeout(acquire, downMs);
  }
  async function upgrade() {
    const a = await bind(primary);
    if (a.ok) return adopt(a.s, primary);
    door.holder = holder(primary); // still held: refresh who, try again later
    timer = setTimeout(upgrade, upgradeMs);
  }
  acquire();
  return { door, stop: () => { clearTimeout(timer); try { srv?.close(); srv?.closeAllConnections?.(); } catch {} } };
}
