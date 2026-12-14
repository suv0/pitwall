// node server/restart.mjs <old server pid> [--task <Windows task name>] [-- <server arguments>]
// Started detached by the server after an update. Waits for the old server to exit (its port must be free first, or the
// new one would take the next port), then starts the panel again: through the scheduled task when config.json names
// one (update.restartTask), else the same node command the old server ran.
import { spawn, execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2), pid = Number(args[0]);
const ti = args.indexOf("--task"), task = ti > 0 ? args[ti + 1] : "";
const di = args.indexOf("--"), rest = di > 0 ? args.slice(di + 1) : [];
const alive = (p) => { try { process.kill(p, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const until = Date.now() + 60_000;
while (Number.isInteger(pid) && pid > 0 && alive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 300));
await new Promise((r) => setTimeout(r, 700));
if (task && process.platform === "win32") {
  try { execFileSync("schtasks", ["/run", "/tn", task], { windowsHide: true, stdio: "ignore", timeout: 30_000 }); process.exit(0); } catch {}
}
spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "server.mjs"), ...rest], { detached: true, stdio: "ignore", windowsHide: true }).unref();
