// Turns on HTTPS for the phone through `tailscale serve`, once Tailscale HTTPS certificates are enabled for the tailnet.
// Usage: node scripts/phone-https.mjs [--off]
// Reads phone.tailscaleExe from config.json in the data folder (PITWALL_DATA, else ~/.claude/control-panel) and the port (default 47800).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const DATA = process.env.PITWALL_DATA || join(homedir(), ".claude", "control-panel");
let cfg = {}; try { cfg = JSON.parse(readFileSync(join(DATA, "config.json"), "utf8")); } catch {}
const ph = cfg.phone ?? {};
const exe = ph.tailscaleExe ?? (process.platform === "win32" ? "C:\\Program Files\\Tailscale\\tailscale.exe" : "tailscale");
const port = cfg.port ?? 47800;
const ts = (args) => execFileSync(exe, args, { encoding: "utf8", timeout: 30_000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });

if (!ph.ownerLogin) { console.log("phone.ownerLogin is not set in config.json: set up phone access first (see the README, Security model)."); process.exit(1); }
if (process.argv.includes("--off")) { ts(["serve", "--https=443", "off"]); console.log("HTTPS serve is off."); process.exit(0); }

let status;
try { status = JSON.parse(ts(["status", "--json"])); } catch (e) { console.log(`Could not run tailscale (${exe}): ${String(e.message).split("\n")[0]}`); process.exit(1); }
const domains = status.CertDomains ?? [];
if (!domains.length) {
  console.log("HTTPS certificates are not enabled for this tailnet yet, so nothing was changed.");
  console.log("One step for the tailnet admin: open https://login.tailscale.com/admin/dns, scroll to HTTPS Certificates and press Enable HTTPS. Then run this script again.");
  process.exit(2);
}
ts(["serve", "--bg", "--https=443", `http://127.0.0.1:${port}`]);
console.log(`HTTPS is on: https://${domains[0]}`);
console.log("The server lets a request through only when its Tailscale-User-Login is phone.ownerLogin; everyone else gets 403.");
