// node server/tokeneconomizer.selftest.mjs: TokenEconomizer detection and the Set up action with fake CLIs (nothing is
// downloaded or installed), plus the server's refusals for the two fixed actions (demo server, no files written).
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as te from "./tokeneconomizer.mjs";

const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });
const W = process.platform === "win32";
const fakeHome = () => {
  const home = mkdtempSync(join(tmpdir(), "pitwall-te-")), bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  for (const n of ["git", "claude", "codex", "python3", "python"]) { writeFileSync(join(bin, n), ""); writeFileSync(join(bin, n + ".exe"), ""); }
  return { home, env: { PATH: bin, Path: bin } };
};
// The fake runner: records every call; git clone makes the folder the way a real clone would.
const fakeRun = (calls, answers = {}) => async (file, args) => {
  calls.push([file.split(/[\\/]/).pop().replace(/\.exe$/, ""), ...args]);
  if (args[0] === "clone") { mkdirSync(join(args.at(-1), ".git"), { recursive: true }); mkdirSync(join(args.at(-1), "plugin", "scripts"), { recursive: true }); writeFileSync(join(args.at(-1), "plugin", "scripts", "te_bootstrap.py"), ""); }
  const key = args.join(" ");
  for (const [k, v] of Object.entries(answers)) if (key.includes(k)) return v;
  return { code: 0, out: "", err: "" };
};

// 1-4 a fresh PC
{
  const { home, env } = fakeHome(), calls = [];
  const r = await te.setup({ home, env, run: fakeRun(calls), platform: "linux" });
  const dir = join(home, "tools", "TokenEconomizer");
  check("1 clones the pinned repository into ~/tools/TokenEconomizer", calls.some((c) => c[0] === "git" && c[1] === "clone" && c.includes(te.TE_URL) && c.at(-1) === dir), calls);
  check("2 registers the plugin with exactly the four agent commands", ["claude plugin marketplace add", "claude plugin install tokeneconomizer@tokeneconomizer", "codex plugin marketplace add", "codex plugin add tokeneconomizer@tokeneconomizer"].every((t) => calls.some((c) => c.join(" ").startsWith(t))), calls);
  const cfg = JSON.parse(readFileSync(join(home, ".tokeneconomizer", "config.json"), "utf8"));
  check("3 writes safe defaults: prune proposals only", cfg.toolprune === "propose" && cfg.history_import === true && r.ok, { cfg, r });
  check("4 names the one step it can't do, and how to turn it off", /Trust all and continue/.test(r.manual) && /TE_DISABLE=1/.test(r.turnOff));
}
// 5 keeps your own settings
{
  const { home, env } = fakeHome(), calls = [];
  mkdirSync(join(home, ".tokeneconomizer"), { recursive: true });
  writeFileSync(join(home, ".tokeneconomizer", "config.json"), JSON.stringify({ toolprune: "off", loopguard: "off" }));
  await te.setup({ home, env, run: fakeRun(calls), platform: "linux" });
  const cfg = JSON.parse(readFileSync(join(home, ".tokeneconomizer", "config.json"), "utf8"));
  check("5 never replaces a key you set", cfg.toolprune === "off" && cfg.loopguard === "off" && cfg.history_import === true, cfg);
}
// 6 already installed: detects it, installs nothing
{
  const { home, env } = fakeHome(), calls = [];
  mkdirSync(join(home, ".claude"), { recursive: true }); mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { [te.TE_ID]: true } }));
  writeFileSync(join(home, ".codex", "config.toml"), `[plugins."${te.TE_ID}"]\nenabled = true\n`);
  const r = await te.setup({ home, env, run: fakeRun(calls), platform: "linux" });
  check("6 already installed: says so and runs no plugin command", !calls.some((c) => c[1] === "plugin") && r.steps.filter((s) => /already installed/.test(s.text)).length === 2, calls);
  const st = await te.status({ home, env, run: fakeRun([], { "--version": { code: 0, out: "2.1.346 (Claude Code)", err: "" } }), platform: "linux" });
  check("7 status: installed per agent, the version warning, and Codex's hook approval still to do", st.installed && st.hosts.claude && st.hosts.codex && st.notes.some((n) => /2\.1\.346 is outside/.test(n)) && st.notes.some((n) => /Hooks need review/.test(n)), st);
}
// 8 a folder that is not its clone
{
  const { home, env } = fakeHome(), calls = [];
  mkdirSync(join(home, "tools", "TokenEconomizer", ".git"), { recursive: true });
  const r = await te.setup({ home, env, run: fakeRun(calls, { "get-url": { code: 0, out: "https://github.com/someone/else.git", err: "" } }), platform: "linux" });
  check("8 refuses a folder that is a clone of something else", !r.ok && /not a clone/.test(r.why) && !calls.some((c) => c[1] === "plugin"), r);
}
// 9 Windows without Python on PATH: TE_PYTHON is set to a working Store Python, never to one that does not run
{
  const { home } = fakeHome(), apps = join(home, "WindowsApps"), calls = [];
  mkdirSync(apps); writeFileSync(join(apps, "python.exe"), "");
  for (const n of ["git", "claude"]) writeFileSync(join(home, "bin", n + ".exe"), "");
  const env = { Path: `${join(home, "bin")};${apps}` };
  const pyOnly = (await import("node:fs")).rmSync; pyOnly(join(home, "bin", "python3.exe"), { force: true }); pyOnly(join(home, "bin", "python.exe"), { force: true });
  await te.setup({ home, env, run: fakeRun(calls, { "sys.version_info": { code: 0, out: "True", err: "" } }), platform: "win32" });
  check("9 Windows: TE_PYTHON set with setx to the Python that answered", calls.some((c) => c[0] === "setx" && c[1] === "TE_PYTHON" && /WindowsApps/.test(c[2])), calls);
}
check("10 version ranges", te.versionNote("codex", "0.167.0") === null && /outside/.test(te.versionNote("codex", "0.177.4")) && te.versionNote("claude", "2.1.300") === null);

// 11 the server: fixed bodies only, confirm required, never from browser data (demo server, writes nothing)
const port = 47000 + Math.floor(Math.random() * 800);
const srv = spawn(process.execPath, [join(import.meta.dirname ?? new URL(".", import.meta.url).pathname.slice(W ? 1 : 0), "server.mjs"), "--demo", "--port", String(port)], { stdio: "ignore", windowsHide: true });
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 40; i++) { try { await fetch(base + "/api/ping"); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
const post = async (path, body, origin = base) => { const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) }); return [r.status, await r.json().catch(() => ({}))]; };
try {
  const [a] = await post("/api/update", { action: "apply" });
  const [b] = await post("/api/update", { action: "apply", confirm: "confirmed", repo: "evil/repo" });
  const [c] = await post("/api/tokeneconomizer", { action: "setup", dir: "C:/x" });
  const [d] = await post("/api/tokeneconomizer", { action: "setup" });
  const [e] = await post("/api/update", { action: "check" }, "http://evil.example");
  const [f, fb] = await post("/api/update", { action: "check" });
  const g = await (await fetch(base + "/api/tokeneconomizer")).json();
  check("11 server: no confirm, extra fields (a repo, a path) and other origins are refused; check works", a === 400 && b === 400 && c === 400 && d === 400 && e === 403 && f === 200 && fb.latest && g.installed, { a, b, c, d, e, f });
} finally { srv.kill(); }

let failed = 0;
for (const x of checks) { if (!x.ok) failed++; console.log(`${x.ok ? "ok  " : "FAIL"} ${x.name}${x.ok ? "" : "\n     got " + JSON.stringify(x.got).slice(0, 700)}`); }
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exitCode = failed ? 1 : 0; // no process.exit: open fetch sockets close on their own (Windows asserts otherwise)
