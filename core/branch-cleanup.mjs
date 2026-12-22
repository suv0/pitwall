// branch-cleanup.mjs: finds your own branches that can go (merged or empty), never deletes without your yes.
//
// Why: jobs, reviews and hand work leave local and remote branches behind. This scans the checkouts and repos you list in
// config.json, sorts every branch of yours into one class, and raises one "N branches can go" card with one Confirm.
//   MERGED     its PR was merged (squash included: the PR's last commit is the branch tip, or every change is already in
//              the base branch), so nothing is lost by deleting it.
//   EMPTY      the tip is already inside the base branch: no work of its own.
//   UNMERGED   anything else (open work, closed-unmerged PR, commits after the merge, local commits nobody pushed). Shown, never deleted.
//   NEEDED     an open PR, a worktree that has it checked out, a running job or a live claim. Never a candidate.
// Only branches that are yours count: the tip commit's author or committer email is in `emails`, or a PR of one of `logins`
// has that head. Never protected names (main, master, development, staging, release*, production).
// Read-only until a person confirms the list (or turns `autoDelete` on, which also needs one earlier confirm).
// config.json "branchCleanup": { on, checkouts:[dir], emails:[], logins:[], everyHours, autoDelete, protect:[regex], busyFiles:[file], busyDirs:[dir] }
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, appendFileSync, statSync, rmSync, lstatSync } from "node:fs";
import { join, resolve, dirname } from "node:path";

export const CLASSES = ["MERGED", "EMPTY", "UNMERGED", "NEEDED"];
const PROTECTED = /^(main|master|develop|development|dev|staging|stage|production|prod|trunk|HEAD|release([/_-].*)?|releases?\/.*)$/i;
const slash = (p) => String(p ?? "").split("\\").join("/").replace(/\/+$/, "");
const MAX_AGE_MS = 24 * 3600_000;

export function settings(cfg = {}) {
  const c = cfg?.branchCleanup ?? {};
  const list = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  return {
    on: c.on !== false,
    checkouts: list(c.checkouts), emails: list(c.emails).map((e) => e.toLowerCase()), logins: list(c.logins).map((l) => l.toLowerCase()),
    everyHours: Number(c.everyHours) > 0 ? Number(c.everyHours) : 6,
    autoDelete: c.autoDelete !== false,
    keepWorktrees: list(c.keepWorktrees).map((r) => { try { return new RegExp(r, "i"); } catch { return null; } }).filter(Boolean),
    minAgeHours: Number(c.minAgeHours) >= 0 ? Number(c.minAgeHours) : 24,
    runDirs: (Array.isArray(c.runDirs) ? c.runDirs : []).filter((r) => r && typeof r.dir === "string").map((r) => ({ dir: r.dir, maxAgeDays: Number(r.maxAgeDays) > 0 ? Number(r.maxAgeDays) : 21 })),
    busyKeys: list(c.busyKeys), worktrees: c.worktrees !== false,
    protect: list(c.protect).map((r) => { try { return new RegExp(r, "i"); } catch { return null; } }).filter(Boolean),
    busyFiles: list(c.busyFiles), busyDirs: list(c.busyDirs),
  };
}

export const realDeps = {
  git(dir, args, timeout = 120_000) {
    const r = spawnSync("git", dir ? ["-C", dir, ...args] : args, { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
  },
  gh(args, timeout = 180_000) {
    const r = spawnSync("gh", args, { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
    return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
  },
  readText(f) { try { return readFileSync(f, "utf8"); } catch { return ""; } },
  listDir(d) { try { return readdirSync(d); } catch { return []; } },
  now: () => Date.now(),
  processText() { const r = process.platform === "win32" ? spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }"], { encoding: "utf8", timeout: 60_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }) : spawnSync("ps", ["-eo", "args"], { encoding: "utf8", timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }); return r.status === 0 ? (r.stdout ?? "") : null; },
  ageMs(p) { try { return Date.now() - statSync(p).mtimeMs; } catch { return null; } },
  dirSize(p, capMs = 60_000) { const end = Date.now() + capMs; let n = 0; const walk = (d) => { if (Date.now() > end) return; let es; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const q = join(d, e.name); if (e.isSymbolicLink()) continue; if (e.isDirectory()) walk(q); else { try { n += lstatSync(q).size; } catch {} } } }; walk(p); return n; },
  rmDir(p) { try { rmSync(p, { recursive: true, force: true, maxRetries: 2 }); return !existsSync(p); } catch { return false; } },
};

const lines = (s) => (s ? s.split("\n").map((x) => x.trim()).filter(Boolean) : []);
export const slugOf = (url) => (String(url ?? "").match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?$/i) ?? [])[1] ?? null;

// Text that says a branch is in use: a running job's state, live claims, run folder names.
function busyText(S, deps) {
  let t = "";
  for (const f of S.busyFiles) { const raw = deps.readText(f); if (S.busyKeys.length && /\.json$/i.test(f)) { try { const j = JSON.parse(raw); t += "\n" + JSON.stringify(S.busyKeys.map((k) => j[k])); } catch { t += "\n" + raw; } } else t += "\n" + raw; }
  for (const d of S.busyDirs) for (const n of deps.listDir(d)) { t += "\n" + n; if (/\.json$/i.test(n)) t += "\n" + deps.readText(join(d, n)); }
  return t;
}
const isBusy = (text, branch) => !!text && new RegExp(`(^|[^\\w./-])${branch.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}($|[^\\w./-])`).test(text);

function parsePrs(res) { try { return JSON.parse(res.out || "[]"); } catch { return []; } }

// Judge one tip. `prs` are the PRs (any state) whose head branch has this name.
export function classify({ sha, name, prs, git, base, anc }) {
  const merged = prs.filter((p) => p.state === "MERGED" || p.mergedAt);
  if (anc ?? git(["merge-base", "--is-ancestor", sha, base]).ok) {
    const m = merged.find((p) => p.headRefOid === sha) ?? merged[0];
    return m ? { cls: "MERGED", pr: m, why: `PR ${m.number} merged` } : { cls: "EMPTY", why: `no commits beyond ${base.replace(/^origin\//, "")}` };
  }
  const exact = merged.find((p) => p.headRefOid === sha);
  if (exact) return { cls: "MERGED", pr: exact, why: `PR ${exact.number} merged, branch tip is its last commit` };
  const cherry = git(["cherry", base, sha], 25_000);
  const rows = lines(cherry.out);
  if (cherry.ok && rows.length && rows.every((l) => l.startsWith("-"))) return { cls: "MERGED", pr: merged[0], why: "every change is already in the base branch" };
  const ahead = git(["rev-list", "--count", `${base}..${sha}`]).out;
  const closed = prs.find((p) => p.state === "CLOSED" && !p.mergedAt);
  const why = closed ? `PR ${closed.number} closed without merging, ${ahead} commit(s) ahead` : merged.length ? `commits after PR ${merged[0].number} merged, ${ahead} commit(s) ahead` : `${ahead} commit(s) not in the base branch`;
  return { cls: "UNMERGED", pr: closed ?? merged[0], why };
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, (m) => "\\" + m);
const viewOf = (r) => { const age = (Date.now() - Date.parse(r.date)) / 86400_000; return /closed without merging/.test(r.why) ? "PR was closed without merging: probably abandoned, check before deleting" : /never pushed/.test(r.why) ? "only on this PC: keep until pushed or dropped by you" : age > 60 ? "old, no PR: probably stale" : "recent, keep"; };
const unique = (a) => [...new Set(a)];

// scan(): the full read-only pass. Returns { at, rows, counts }.
export function scan(cfg, deps = realDeps, opts = {}) {
  const S = settings(cfg), log = opts.log ?? (() => {}), busy = busyText(S, deps);
  const repos = new Map(); // slug -> { slug, dirs:Map(commonDir -> dir) }
  for (const c of S.checkouts) {
    const dir = resolve(c);
    const cd = deps.git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const url = deps.git(dir, ["remote", "get-url", "origin"]);
    if (!cd.ok) { log(`branch cleanup: ${dir} is not a git checkout`); continue; }
    const slug = slugOf(url.out) ?? `local:${slash(cd.out)}`;
    if (!repos.has(slug)) repos.set(slug, { slug, dirs: new Map() });
    repos.get(slug).dirs.set(slash(cd.out).toLowerCase(), dir);
  }
  const rows = [], notes = [], ctxProc = {};
  const noreply = (e) => S.logins.some((l) => new RegExp("^(\\d+\\+)?" + escRe(l) + "@users\\.noreply\\.github\\.com$", "i").test(e));
  const mine = (emails, logins) => emails.some((e) => S.emails.includes(e.toLowerCase()) || noreply(e)) || logins.some((l) => S.logins.includes(String(l).toLowerCase()));
  for (const repo of repos.values()) {
    const first = [...repo.dirs.values()][0], remoteOk = !repo.slug.startsWith("local:");
    const prByHead = new Map(), openByHead = new Map();
    let prsKnown = false;
    if (remoteOk) {
      const open = deps.gh(["pr", "list", "-R", repo.slug, "--state", "open", "--limit", "1000", "--json", "number,headRefName,headRefOid,state,url,author,mergedAt"]);
      const own = S.logins.length ? deps.gh(["pr", "list", "-R", repo.slug, "--state", "all", "--author", S.logins[0], "--limit", "5000", "--json", "number,headRefName,headRefOid,state,url,author,mergedAt"]) : { ok: true, out: "[]" };
      prsKnown = open.ok && own.ok;
      for (const p of [...parsePrs(open), ...parsePrs(own)]) {
        const k = p.headRefName; if (!prByHead.has(k)) prByHead.set(k, []);
        if (!prByHead.get(k).some((x) => x.number === p.number)) prByHead.get(k).push(p);
        if (p.state === "OPEN") openByHead.set(k, p);
      }
      if (!prsKnown) notes.push(`${repo.slug}: could not read the PR list, so none of its branches are offered`);
    }
    // Remote branches: the real list from the server, objects fetched without pruning anything.
    let baseName = "main";
    const remote = new Map();
    if (remoteOk) {
      deps.git(first, ["fetch", "-q", "--no-tags", "origin"], 300_000);
      const head = deps.git(first, ["ls-remote", "--symref", "origin", "HEAD"]);
      baseName = (head.out.match(/ref: refs\/heads\/(\S+)\s+HEAD/) ?? [])[1] ?? "main";
      const ls = deps.git(first, ["ls-remote", "--heads", "origin"]);
      if (ls.ok) for (const l of lines(ls.out)) { const [sha, ref] = l.split(/\s+/); remote.set(ref.replace(/^refs\/heads\//, ""), sha); }
      else notes.push(`${repo.slug}: could not list remote branches`);
    } else {
      const h = deps.git(first, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
      baseName = h.ok ? h.out.replace(/^origin\//, "") : "main";
    }
    const base = remoteOk ? `origin/${baseName}` : baseName;
    const gitIn = (dir) => (args, t) => deps.git(dir, args, t);
    const refInfo = (git, pattern, merged) => { const m = new Map(), done = new Set(lines(git(["for-each-ref", `--merged=${merged}`, "--format=%(refname)", pattern]).out));
      for (const l of lines(git(["for-each-ref", "--format=%(refname)|%(objectname)|%(authoremail)|%(committeremail)|%(committerdate:iso-strict)|%(worktreepath)", pattern]).out)) { const [ref, sha, a, c, d, wt] = l.split("|"); m.set(ref, { sha, emails: [a, c].map((x) => x.replace(/[<>]/g, "")).filter(Boolean), date: d ?? "", wt: wt ?? "", anc: done.has(ref) }); }
      return m; };
    const baseOk = deps.git(first, ["rev-parse", "--verify", "-q", base]).ok;
    if (!baseOk) { notes.push(`${repo.slug}: base branch ${base} not found, skipped`); continue; }
    if (remoteOk && remote.size) {
      const git = gitIn(first);
      const infos = refInfo(git, "refs/remotes/origin", base);
      for (const [name, sha] of remote) {
        if (PROTECTED.test(name) || S.protect.some((r) => r.test(name))) continue;
        const prs = prByHead.get(name) ?? [], info = infos.get(`refs/remotes/origin/${name}`) ?? {};
        if (!info.date || info.sha !== sha) continue; // object not available locally: cannot judge
        if (!mine(info.emails, prs.map((p) => p.author?.login).filter(Boolean))) continue;
        const row = { repo: repo.slug, where: "remote", branch: name, sha, date: info.date, checkout: first };
        if (openByHead.has(name)) Object.assign(row, { cls: "NEEDED", pr: openByHead.get(name), why: `open PR ${openByHead.get(name).number}` });
        else if (isBusy(busy, name)) Object.assign(row, { cls: "NEEDED", why: "a running job or live claim names it" });
        else if (!prsKnown) Object.assign(row, { cls: "UNMERGED", why: "PR list unavailable, left alone" });
        else {
          Object.assign(row, classify({ sha, name, prs, git, base, anc: info.anc }));
          if (row.cls === "EMPTY" && !prs.some((p) => S.logins.includes(String(p.author?.login).toLowerCase()))) Object.assign(row, { cls: "UNMERGED", why: "empty, but no PR of yours made it, so it is only listed", view: "empty branch that may be a teammate's: not deleted" });
        }
        rows.push(row);
      }
    }
    // Local branches of every distinct clone of this repo.
    for (const dir of repo.dirs.values()) {
      const git = gitIn(dir);
      const wts = git(["worktree", "list", "--porcelain"]).out;
      log(`branch cleanup: ${repo.slug} local ${dir}`);
      const locals = refInfo(git, "refs/heads", base);
      for (const [ref, info] of locals) {
        const name = ref.replace(/^refs\/heads\//, ""), sha = info.sha, wt = info.wt;
        if (PROTECTED.test(name) || S.protect.some((r) => r.test(name))) continue;
        const prs = prByHead.get(name) ?? [];
        if (!mine(info.emails, prs.map((p) => p.author?.login).filter(Boolean))) continue;
        const row = { repo: repo.slug, where: "local", branch: name, sha, date: info.date, checkout: dir };
        const held = wt || (new RegExp(`^branch refs/heads/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").test(wts) ? "a worktree" : "");
        if (held) { Object.assign(row, { cls: "NEEDED", why: `checked out in ${slash(held)}` }); const j = openByHead.has(name) ? { cls: "NEEDED", pr: openByHead.get(name), why: "" } : prsKnown || !remoteOk ? classify({ sha, name, prs, git, base, anc: info.anc }) : { cls: "UNMERGED", why: "" }; row.judged = j.cls; row.why += j.why && j.cls === "UNMERGED" ? `; ${j.why}` : ""; row.pr = openByHead.get(name) ?? row.pr; row.openPr = openByHead.has(name); }
        else if (openByHead.has(name)) Object.assign(row, { cls: "NEEDED", pr: openByHead.get(name), why: `open PR ${openByHead.get(name).number}` });
        else if (isBusy(busy, name)) Object.assign(row, { cls: "NEEDED", why: "a running job or live claim names it" });
        else if (remoteOk && !prsKnown) Object.assign(row, { cls: "UNMERGED", why: "PR list unavailable, left alone" });
        else {
          const c = classify({ sha, name, prs, git, base, anc: info.anc });
          Object.assign(row, c);
          if (c.cls === "UNMERGED") { const pushed = remoteOk && git(["branch", "-r", "--contains", sha]).out.trim(); if (!pushed) row.why += ", never pushed"; }
        }
        rows.push(row);
      }
    }
    if (S.worktrees) {
      const wr = judgeWorktrees({ ctxProc, S, deps, repo, git: gitIn(first), base, localRows: rows.filter((r) => r.where === "local" && r.repo === repo.slug), busy, first, remoteOk, sizeOf: (p) => deps.dirSize?.(p) ?? 0, mine });
      rows.push(...wr);
    }
  }
  rows.push(...oldRunDirs(S, deps, busy));
  const counts = countOf(rows);
  return { at: new Date(deps.now()).toISOString(), rows: rows.map(slim), counts, notes: unique(notes), hash: hashOf(rows) };
}

const slim = (r) => ({ ...(r.size ? { size: r.size } : {}), ...(r.judged ? { judged: r.judged } : {}), ...(r.cls === "UNMERGED" && r.where !== "worktree" ? { view: viewOf(r) } : {}), repo: r.repo, where: r.where, branch: r.branch, sha: r.sha, date: r.date, cls: r.cls, why: r.why, checkout: r.checkout ?? "", pr: r.pr ? { number: r.pr.number, url: r.pr.url ?? "" } : null });
export const canGo = (r) => r.cls === "MERGED" || r.cls === "EMPTY";
export function countOf(rows) {
  const c = { local: 0, remote: 0, unmerged: 0, needed: 0, worktrees: 0, runDirs: 0, total: rows.length };
  for (const r of rows) { if (r.where === "worktree") { if (r.cls === "REMOVE" || r.cls === "PRUNE") c.worktrees++; else if (r.cls === "UNMERGED") c.unmerged++; else c.needed++; continue; } if (r.where === "folder") { c.runDirs++; continue; } if (canGo(r)) c[r.where === "local" ? "local" : "remote"]++; else if (r.cls === "UNMERGED") c.unmerged++; else c.needed++; }
  return c;
}
export const hashOf = (rows) => createHash("sha1").update(rows.filter(canGo).map((r) => `${r.repo}|${r.where}|${r.branch}|${r.sha}`).sort().join("\n")).digest("hex").slice(0, 12);

// The saved report: markdown and csv, sorted so the same list is easy to compare.
export function reports(scanResult) {
  const rows = [...scanResult.rows].sort((a, b) => a.repo.localeCompare(b.repo) || a.cls.localeCompare(b.cls) || a.where.localeCompare(b.where) || a.branch.localeCompare(b.branch));
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const csv = ["repo,where,branch,class,pr,last_commit,why,view", ...rows.map((r) => [r.repo, r.where, r.branch, r.cls, r.pr?.url ?? "", r.date.slice(0, 10), r.why, r.view ?? ""].map(q).join(","))].join("\n") + "\n";
  const c = scanResult.counts;
  const md = [`# Branch cleanup scan, ${scanResult.at}`, "", `Can go: ${c.local} local, ${c.remote} remote, ${c.worktrees} worktrees, ${c.runDirs} old run folders. Hold unmerged work: ${c.unmerged}. Still needed: ${c.needed}.`, "",
    ...scanResult.notes.map((n) => `Note: ${n}`), "", "| repo | where | branch | class | PR | last commit | why | my view |", "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map((r) => `| ${r.repo} | ${r.where} | ${r.branch} | ${r.cls} | ${r.pr?.url ? `[${r.pr.number}](${r.pr.url})` : ""} | ${r.date.slice(0, 10)} | ${r.why} | ${r.view ?? ""} |`)].join("\n") + "\n";
  return { md, csv };
}

// ---- worktrees and old run folders -------------------------------------------------------------
const parseWorktrees = (out) => out.split(/\n\n+/).map((b) => { const o = {}; for (const l of b.split("\n")) { const [k, ...v] = l.split(" "); o[k] = v.join(" ") || true; } return o; }).filter((o) => o.worktree);

// A worktree can be removed when it is clean, not kept by name, not used by a job, and holds nothing that exists only there.
function judgeWorktrees({ ctxProc, S, deps, repo, git, base, localRows, busy, first, remoteOk, sizeOf, mine }) {
  const out = [], list = parseWorktrees(git(["worktree", "list", "--porcelain"]).out);
  const mainPath = slash(list[0]?.worktree ?? first).toLowerCase();
  for (const w of list.slice(1)) {
    const path = slash(w.worktree), low = path.toLowerCase();
    const row = { repo: repo.slug, where: "worktree", branch: path, sha: w.HEAD ?? "", date: "", checkout: first, cls: "NEEDED", why: "" };
    if (w.prunable) { Object.assign(row, { cls: "PRUNE", why: "its folder is gone, only the record is left" }); out.push(row); continue; }
    if (low === mainPath) continue;
    if (S.keepWorktrees.some((r) => r.test(path))) { row.why = "a fixed workspace slot"; out.push(row); continue; }
    if (w.locked) { row.why = "locked"; out.push(row); continue; }
    if (isBusy(busy, path) || busy.toLowerCase().split("\\").join("/").includes(low)) { row.why = "a running job uses it"; out.push(row); continue; }
    const wgit = (a, t) => deps.git(path, a, t), st = wgit(["status", "--porcelain"]);
    if (!st.ok) { row.why = "cannot read its status"; out.push(row); continue; }
    if (st.out) { row.why = "has uncommitted changes"; out.push(row); continue; }
    if (!("text" in ctxProc)) ctxProc.text = deps.processText ? deps.processText() : "";
    const procs = ctxProc.text; // null: could not read, so nothing is removed
    if (procs === null || procs.toLowerCase().split("\\").join("/").includes(low)) { row.why = procs === null ? "running programs could not be read" : "a running program uses it"; out.push(row); continue; }
    const age = deps.ageMs?.(path);
    if (age != null && age < S.minAgeHours * 3600_000) { row.why = "used in the last hours"; out.push(row); continue; }
    const name = w.branch ? String(w.branch).replace(/^refs\/heads\//, "") : "";
    const sha = w.HEAD ?? "";
    const ci = deps.git(path, ["log", "-1", "--format=%aE|%cE|%cI", "HEAD"]).out.split("|");
    row.date = ci[2] ?? "";
    if (!mine([ci[0], ci[1]].filter(Boolean), [])) { row.why = "not yours"; out.push(row); continue; }
    if (name) {
      const lr = localRows.find((r) => r.branch === name && r.checkout === first);
      if (PROTECTED.test(name) || S.protect.some((r) => r.test(name))) { row.why = `holds protected branch ${name}`; out.push(row); continue; }
      if (!lr) { row.why = "branch not judged"; out.push(row); continue; }
      if (lr.judged !== "MERGED" && lr.judged !== "EMPTY") { row.cls = "UNMERGED"; row.why = `branch ${name}: ${lr.why}`; out.push(row); continue; }
      if (lr.pr && lr.openPr) { row.why = `open PR ${lr.pr.number}`; out.push(row); continue; }
      row.branchName = name;
    } else {
      const anc = git(["merge-base", "--is-ancestor", sha, base]).ok, pushed = anc || (remoteOk && git(["branch", "-r", "--contains", sha]).out.trim());
      if (!pushed) { row.cls = "UNMERGED"; row.why = "detached commit not on any remote branch"; out.push(row); continue; }
    }
    row.size = sizeOf(path);
    Object.assign(row, { cls: "REMOVE", why: name ? `branch ${name} is merged or empty, folder clean` : "detached at a commit that is on the remote, folder clean" });
    out.push(row);
  }
  return out;
}

// Old run folders no job refers to.
function oldRunDirs(S, deps, busy) {
  const out = [], now = deps.now(), low = busy.toLowerCase().split("\\").join("/");
  for (const r of S.runDirs) {
    for (const n of deps.listDir(r.dir)) {
      const p = slash(join(r.dir, n)), age = deps.ageMs?.(p);
      if (age == null || age < r.maxAgeDays * 86400_000) continue;
      if (low.includes(n.toLowerCase()) || low.includes(p.toLowerCase())) continue;
      out.push({ repo: "run folders", where: "folder", branch: p, sha: "", date: new Date(now - age).toISOString(), checkout: "", cls: "REMOVE", why: `older than ${r.maxAgeDays} days, no job refers to it`, size: deps.dirSize?.(p) ?? 0 });
    }
  }
  return out;
}

// ---- state, card, delete -----------------------------------------------------------------------
const stateFile = (dataDir) => join(dataDir, "branch-cleanup.json");
export function loadState(dataDir) { try { return JSON.parse(readFileSync(stateFile(dataDir), "utf8")); } catch { return {}; } }
function saveState(dataDir, st) { try { mkdirSync(dataDir, { recursive: true }); writeFileSync(stateFile(dataDir), JSON.stringify(st)); } catch {} }
const gb = (b) => (b / 1073741824 >= 0.1 ? (b / 1073741824).toFixed(1) : (b / 1073741824).toFixed(2));

// The restore files: a line is written BEFORE its delete, so a crash leaves a way back.
// Restore a branch: git push origin <sha>:refs/heads/<branch> (remote), git branch <branch> <sha> (local).
function restoreWriter(base) {
  if (!base) return () => true;
  const csv = `${base}.csv`, md = `${base}.md`;
  return (r, note = "") => {
    try {
      mkdirSync(dirname(base), { recursive: true });
      if (!existsSync(csv)) writeFileSync(csv, "time,repo,where,branch,last_commit_sha,checkout,note\n");
      if (!existsSync(md)) writeFileSync(md, "# Deleted by branch cleanup\n\nRestore a remote branch: `git push origin <sha>:refs/heads/<branch>`. A local branch: `git branch <branch> <sha>`. A worktree: `git worktree add <path> <sha>` (its folder is gone, its commits are kept by the branch or the remote).\n\n| time | repo | where | branch or path | last commit | note |\n| --- | --- | --- | --- | --- | --- |\n");
      const t = new Date().toISOString(), q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
      appendFileSync(csv, [t, r.repo, r.where, r.branch, r.sha, r.checkout, note].map(q).join(",") + "\n");
      appendFileSync(md, `| ${t} | ${r.repo} | ${r.where} | ${r.branch} | ${r.sha} | ${note} |\n`);
      return true;
    } catch { return false; }
  };
}
const restoreOk = (base) => { if (!base) return true; try { mkdirSync(dirname(base), { recursive: true }); return true; } catch { return false; } };

export function card(state, cfg = {}) {
  const S = settings(cfg), sc = state?.scan;
  if (!S.on || !sc || S.autoDelete) return null;
  const go = sc.rows.filter(canGo);
  if (!go.length) return null;
  const c = sc.counts, line = (r) => `${r.where} ${r.repo} ${r.branch} (${r.cls === "MERGED" ? "merged" : "empty"}${r.pr ? ", PR " + r.pr.number : ""}, ${r.date.slice(0, 10)})`;
  const notes = go.slice(0, 60).map(line); if (go.length > 60) notes.push(`and ${go.length - 60} more, all in branch-cleanup.md`);
  return {
    owner: "you", key: "branch-cleanup", text: `${go.length} branches can go`,
    status: `${c.local} local and ${c.remote} remote, all yours, merged or empty. ${c.unmerged ? `${c.unmerged} more hold unmerged work and are only listed. ` : ""}Auto delete is off: nothing goes until you confirm this exact list.`,
    notes,
    actions: [{ verb: "branches-confirm", args: [sc.hash], label: `Delete these ${go.length}`, primary: true, confirm: `Delete ${c.local} local and ${c.remote} remote branches? Each is checked again right before it goes and written to the restore file first.` }],
  };
}

// Deletes the can-go rows, each re-checked right before: same tip, no open PR, not checked out. Restore line first.
export function apply(rows, deps = realDeps, opts = {}) {
  const out = { deleted: [], skipped: [], worktrees: [], runDirs: [], freed: 0 };
  const note = restoreWriter(opts.restoreBase), openCache = new Map();
  const openHeads = (repo) => { if (repo.startsWith("local:")) return new Set(); if (!openCache.has(repo)) { const o = deps.gh(["pr", "list", "-R", repo, "--state", "open", "--limit", "1000", "--json", "headRefName"]); openCache.set(repo, o.ok ? new Set(parsePrs(o).map((p) => p.headRefName)) : null); } return openCache.get(repo); };
  if (!restoreOk(opts.restoreBase)) { opts.log?.("branch cleanup: restore file not writable, nothing deleted"); return out; }
  // Worktrees first: removing one can free its branch for the next pass.
  for (const r of rows.filter((x) => x.where === "worktree" && (x.cls === "REMOVE" || x.cls === "PRUNE"))) {
    if (r.cls === "PRUNE") { deps.git(r.checkout, ["worktree", "prune"]); continue; }
    const wg = (a) => deps.git(r.path ?? r.branch, a);
    const st = wg(["status", "--porcelain"]), head = wg(["rev-parse", "HEAD"]);
    if (!st.ok || st.out || head.out !== r.sha) { out.skipped.push({ ...r, because: "changed since the scan" }); continue; }
    if (!note(r, "worktree removed")) { out.skipped.push({ ...r, because: "restore file not writable" }); continue; }
    const d = deps.git(r.checkout, ["worktree", "remove", r.branch]);
    if (d.ok) { out.worktrees.push(r); out.freed += r.size ?? 0; } else out.skipped.push({ ...r, because: d.err.slice(0, 80) });
  }
  for (const r of rows.filter((x) => x.where === "folder" && x.cls === "REMOVE")) {
    if (!note(r, `run folder removed, ${r.size ?? 0} bytes, not restorable`)) { out.skipped.push({ ...r, because: "restore file not writable" }); continue; }
    if (deps.rmDir?.(r.branch)) { out.runDirs.push(r); out.freed += r.size ?? 0; } else out.skipped.push({ ...r, because: "could not remove" });
  }
  for (const r of rows.filter(canGo)) {
    const dir = r.checkout, git = (a) => deps.git(dir, a);
    const heads = openHeads(r.repo);
    if (!heads || heads.has(r.branch)) { out.skipped.push({ ...r, because: heads ? "an open PR appeared" : "PR check failed" }); continue; }
    if (r.where === "local") {
      const wt = git(["for-each-ref", "--format=%(objectname)|%(worktreepath)", `refs/heads/${r.branch}`]).out.split("|");
      if (wt[0] !== r.sha || wt[1]) { out.skipped.push({ ...r, because: wt[0] !== r.sha ? "the branch moved" : "checked out" }); continue; }
      if (!note(r, r.cls)) { out.skipped.push({ ...r, because: "restore file not writable" }); continue; }
      const d = git(["update-ref", "-d", `refs/heads/${r.branch}`, r.sha]);
      (d.ok ? out.deleted : out.skipped).push(d.ok ? r : { ...r, because: d.err.slice(0, 80) });
    } else {
      if (!note(r, r.cls)) { out.skipped.push({ ...r, because: "restore file not writable" }); continue; }
      const d = git(["push", "origin", `--force-with-lease=refs/heads/${r.branch}:${r.sha}`, `:refs/heads/${r.branch}`], 120_000);
      (d.ok ? out.deleted : out.skipped).push(d.ok ? r : { ...r, because: d.err.slice(0, 80) });
    }
  }
  opts.log?.(`branch cleanup: deleted ${out.deleted.length} branches, ${out.worktrees.length} worktrees, ${out.runDirs.length} run folders, skipped ${out.skipped.length}`);
  return out;
}

const gone = (rows, r) => rows.filter((x) => !(r.deleted.concat(r.worktrees, r.runDirs).some((d) => d.repo === x.repo && d.where === x.where && d.branch === x.branch)));
const afterApply = (sc, r) => { const rows = gone(sc.rows, r); return { ...sc, rows, counts: countOf(rows), hash: hashOf(rows) }; };
const restoreBaseFor = (dataDir, now) => join(dataDir, `branch-cleanup-deleted-${new Date(now).toISOString().slice(5, 10).replace("-", "")}`);
export const summaryLine = (r) => `cleaned ${r.deleted.length} branches, ${r.worktrees.length} worktrees, freed ${gb(r.freed)} GB${r.runDirs.length ? ` (${r.runDirs.length} old run folders)` : ""}`;
function logActivity(dataDir, r, deps) {
  if (!r.deleted.length && !r.worktrees.length && !r.runDirs.length) return;
  try { appendFileSync(join(dataDir, "branch-cleanup.log"), `${new Date(deps.now()).toISOString()} ${summaryLine(r)}\n`); } catch {}
}

// The person pressed Confirm on the card (only when auto delete is off).
export function confirm(cfg, { dataDir, hash, deps = realDeps, log }) {
  const st = loadState(dataDir), sc = st.scan;
  if (!sc) return { ok: false, output: "No scan to confirm yet." };
  if (sc.hash !== hash) return { ok: false, output: "The list changed since the card was drawn. Look at the new list and confirm again." };
  if (deps.now() - Date.parse(sc.at) > MAX_AGE_MS) return { ok: false, output: "The scan is more than a day old. A new one runs first." };
  const r = apply(sc.rows, deps, { log, restoreBase: restoreBaseFor(dataDir, deps.now()) });
  logActivity(dataDir, r, deps);
  saveState(dataDir, { ...st, confirmedAt: new Date(deps.now()).toISOString(), last: { at: new Date(deps.now()).toISOString(), deleted: r.deleted.length, skipped: r.skipped.length }, scan: afterApply(sc, r) });
  return { ok: true, output: `Deleted ${r.deleted.length} branches${r.skipped.length ? `, left ${r.skipped.length} alone (${r.skipped[0].because})` : ""}.` };
}

// Periodic pass: scan when the last one is old and write the report. With autoDelete on (the default) it also deletes
// the obvious ones, restore file first, and writes one Activity line. Unmerged work is only ever listed.
export async function tick(cfg, { dataDir, log = () => {}, deps = realDeps, force = false, restoreBase } = {}) {
  const S = settings(cfg);
  if (!S.on || !S.checkouts.length) return null;
  const st = loadState(dataDir);
  if (!force && st.scan && deps.now() - Date.parse(st.scan.at) < S.everyHours * 3600_000) return st;
  let sc = scan(cfg, deps, { log }), next = { ...st, scan: sc }, total = null;
  const base = restoreBase ?? restoreBaseFor(dataDir, deps.now());
  const write = (s) => { try { const r = reports(s); writeFileSync(join(dataDir, "branch-cleanup.md"), r.md); writeFileSync(join(dataDir, "branch-cleanup.csv"), r.csv); } catch {} };
  write(sc); saveState(dataDir, next);
  log(`branch cleanup: ${sc.counts.local} local and ${sc.counts.remote} remote can go, ${sc.counts.worktrees} worktrees, ${sc.counts.unmerged} unmerged, ${sc.counts.needed} needed`);
  if (S.autoDelete) {
    for (let pass = 0; pass < 2; pass++) {
      const todo = sc.rows.some((r) => canGo(r) || r.cls === "REMOVE" || r.cls === "PRUNE");
      if (!todo) break;
      const r = apply(sc.rows, deps, { log, restoreBase: base });
      total = total ? { deleted: total.deleted.concat(r.deleted), skipped: total.skipped.concat(r.skipped), worktrees: total.worktrees.concat(r.worktrees), runDirs: total.runDirs.concat(r.runDirs), freed: total.freed + r.freed } : r;
      if (!r.worktrees.length) { sc = afterApply(sc, r); break; }
      sc = scan(cfg, deps, { log }); // a removed worktree can free its branch
    }
    if (total) { logActivity(dataDir, total, deps); next = { ...next, last: { at: new Date(deps.now()).toISOString(), deleted: total.deleted.length, worktrees: total.worktrees.length, freed: total.freed, skipped: total.skipped.length }, scan: sc }; write(sc); saveState(dataDir, next); log(`branch cleanup: ${summaryLine(total)}`); }
  }
  return { ...next, applied: total };
}
