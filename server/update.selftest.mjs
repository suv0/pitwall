// node server/update.selftest.mjs: the one-click update against real temporary git repositories (no network).
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateStatus, applyUpdate, updateConfig, repoOf, realGit } from "./update.mjs";

const T = mkdtempSync(join(tmpdir(), "pitwall-update-"));
const g = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const ver = (dir, v) => { mkdirSync(join(dir, "app"), { recursive: true }); writeFileSync(join(dir, "app", "package.json"), JSON.stringify({ version: v })); };
// The "GitHub" side: a bare repository; the URL is rewritten so the origin still reads as github.com/suv0/pitwall.
const bare = join(T, "remote.git"), up = join(T, "upstream");
g(T, "init", "-q", "--bare", "-b", "main", bare);
g(T, "init", "-q", "-b", "main", up); g(up, "config", "user.email", "t@t"); g(up, "config", "user.name", "t");
ver(up, "1.0.0"); writeFileSync(join(up, "page.html"), "one\n"); g(up, "add", "-A"); g(up, "commit", "-qm", "one"); g(up, "remote", "add", "origin", bare); g(up, "push", "-q", "origin", "main");
const clone = (name, url = "https://github.com/suv0/pitwall.git") => {
  const d = join(T, name); g(T, "clone", "-q", bare, d); g(d, "config", "user.email", "t@t"); g(d, "config", "user.name", "t");
  g(d, "remote", "set-url", "origin", url); g(d, "config", `url.${bare.replace(/\\/g, "/")}.insteadOf`, url); return d;
};
const next = (v, file = "page.html", text = `v${v}\n`) => { ver(up, v); writeFileSync(join(up, file), text); g(up, "add", "-A"); g(up, "commit", "-qm", v); g(up, "push", "-q", "origin", "main"); };
const git = realGit;
const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });

check("1 config: only owner/repo and a branch name; anything else falls back", updateConfig({ update: { repo: "x; rm -rf /", branch: "../main" } }).repo === "suv0/pitwall" && updateConfig({ update: { repo: "me/fork", branch: "stable" } }).branch === "stable");
check("2 origin URLs: https and ssh read as owner/repo, others do not", repoOf("git@github.com:suv0/pitwall.git") === "suv0/pitwall" && repoOf("https://github.com/suv0/pitwall") === "suv0/pitwall" && repoOf("https://evil.example/suv0/pitwall") === null);

const a = clone("a");
next("1.1.0");
let s = await updateStatus({ root: a, git, fetch: true });
check("3 check: behind with both versions shown", s.can && s.behind === 1 && s.current === "1.0.0" && s.latest === "1.1.0", s);
writeFileSync(join(a, "app", "local.txt"), "untracked stays\n");
writeFileSync(join(a, "notes.md"), "x"); g(a, "add", "notes.md"); g(a, "commit", "-qm", "local"); // a local commit main does not have
s = await applyUpdate({ root: a, git });
check("4 diverged: refused, nothing changed", !s.ok && /diverged/.test(s.why) && JSON.parse(readFileSync(join(a, "app", "package.json"), "utf8")).version === "1.0.0", s);

const b = clone("b");
next("1.2.0", "other.txt", "new file\n");
writeFileSync(join(b, "page.html"), "my local edit\n");
s = await applyUpdate({ root: b, git, now: () => "T" });
check("5 local edits are put aside, the update fast-forwards, the edits come back", s.ok && s.updated && s.current === "1.2.0" && readFileSync(join(b, "page.html"), "utf8").replace(/\r/g, "") === "my local edit\n" && !s.conflicts.length && g(b, "stash", "list") === "", s);

const c = clone("c");
writeFileSync(join(c, "page.html"), "clashing edit\n");
next("1.3.0", "page.html", "upstream edit\n");
s = await applyUpdate({ root: c, git, now: () => "T" });
check("6 a clash: updated, the edits stay in the stash, no conflict markers in the files", s.ok && s.conflicts.includes("page.html") && readFileSync(join(c, "page.html"), "utf8").replace(/\r/g, "") === "upstream edit\n" && /pitwall update T/.test(g(c, "stash", "list")) && g(c, "status", "--porcelain") === "", s);

const d = clone("d", "https://github.com/someone/else.git");
s = await updateStatus({ root: d, git, fetch: true });
check("7 another repository's checkout: refused", !s.can && /origin is not suv0\/pitwall/.test(s.why), s);
const e = clone("e"); g(e, "checkout", "-q", "-b", "feature");
s = await applyUpdate({ root: e, git });
check("8 on another branch: refused", !s.ok && /not main/.test(s.why), s);
const f = join(T, "not-a-checkout"); mkdirSync(f);
s = await updateStatus({ root: f, git });
check("9 not a git checkout (an installed app): refused", !s.can && s.installed === true && /Check for app updates/.test(s.why), s);
s = await updateStatus({ root: a, git, cfg: { update: { enabled: false } } });
check("10 turned off in config.json", !s.can && /turned off/.test(s.why));
const h = clone("h");
s = await updateStatus({ root: h, git, fetch: true });
check("11 up to date: nothing to do", !s.can && s.behind === 0 && /Up to date/.test(s.why), s);

// 12 restart without a task: waits for the old process to end, then starts the server again with the same arguments.
{
  const { spawn } = await import("node:child_process");
  const port = 47000 + Math.floor(Math.random() * 800), old = spawn(process.execPath, ["-e", "setTimeout(() => {}, 1500)"]);
  spawn(process.execPath, [join(import.meta.dirname ?? ".", "restart.mjs"), String(old.pid), "--", "--demo", "--port", String(port)], { stdio: "ignore", windowsHide: true });
  let up = false, early = false;
  try { await fetch(`http://127.0.0.1:${port}/api/ping`); early = true; } catch {}
  for (let i = 0; i < 60 && !up; i++) { await new Promise((r) => setTimeout(r, 250)); try { up = (await (await fetch(`http://127.0.0.1:${port}/api/ping`)).json()).ok === true; } catch {} }
  check("12 restart (no task): starts again only after the old process ended", up && !early, { up, early });
  try { const { execFileSync } = await import("node:child_process"); if (process.platform === "win32") execFileSync("powershell", ["-NoProfile", "-Command", `Get-NetTCPConnection -LocalPort ${port} -State Listen | % { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: "ignore" }); else execFileSync("sh", ["-c", `p=$(lsof -ti tcp:${port} -sTCP:LISTEN 2>/dev/null); [ -n "$p" ] && kill $p; true`], { stdio: "ignore" }); } catch {} // only the listener, never this test (its own client socket uses the port too)
}

let failed = 0;
for (const x of checks) { if (!x.ok) failed++; console.log(`${x.ok ? "ok  " : "FAIL"} ${x.name}${x.ok ? "" : "\n     got " + JSON.stringify(x.got).slice(0, 600)}`); }
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
