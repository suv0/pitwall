// node core/branch-cleanup.selftest.mjs: branch, worktree and run-folder cleanup on a fake git and a fake gh.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { scan, apply, confirm, tick, card, settings, classify, canGo, summaryLine } from "./branch-cleanup.mjs";

const ME = "me@example.com", OTHER = "other@example.com", MAIN = "/w/main", T = "2026-12-22T10:00:00+06:00";
const mk = () => {
  const w = {
    remote: { main: "m0", "feat/merged-squash": "s1", "feat/empty": "m0", "feat/empty-mine": "m0", "feat/open": "o1", "feat/unmerged": "u1", "feat/theirs": "t1", "feat/busy": "b1", "development": "m0" },
    local: { "feat/merged-squash": "s1", "feat/empty": "m0", "feat/unmerged": "u9", "feat/slot": "k1", "feat/wt-merged": "s2", "feat/wt-dirty": "d1", "feat/open": "o1" },
    author: { s1: ME, m0: ME, o1: ME, u1: ME, t1: OTHER, b1: ME, u9: ME, k1: ME, s2: ME, d1: ME },
    ancestors: new Set(["m0"]),
    wts: [{ path: MAIN, head: "m0", branch: "main" }, { path: "/w/slot-1", head: "k1", branch: "feat/slot" }, { path: "/w/tmp-a", head: "s2", branch: "feat/wt-merged" }, { path: "/w/tmp-b", head: "d1", branch: "feat/wt-dirty", dirty: true }, { path: "/w/tmp-gone", head: "x", prunable: true }, { path: "/w/tmp-det", head: "m0", detached: true }],
    calls: [], files: {}, cherryClean: new Set(),
    prs: [
      { number: 11, headRefName: "feat/empty-mine", headRefOid: "m0", state: "CLOSED", url: "u11", author: { login: "me" } },
      { number: 7, headRefName: "feat/merged-squash", headRefOid: "s1", state: "MERGED", mergedAt: "x", url: "u7", author: { login: "me" } },
      { number: 8, headRefName: "feat/open", headRefOid: "o1", state: "OPEN", url: "u8", author: { login: "me" } },
      { number: 9, headRefName: "feat/wt-merged", headRefOid: "s2", state: "MERGED", mergedAt: "x", url: "u9", author: { login: "me" } },
      { number: 10, headRefName: "feat/wt-dirty", headRefOid: "d1", state: "MERGED", mergedAt: "x", url: "u10", author: { login: "me" } },
    ],
  };
  const deps = {
    now: () => Date.parse("2026-12-23T10:00:00Z"),
    git(dir, a) {
      w.calls.push(a.join(" "));
      const j = a.join(" "), ok = (out = "") => ({ ok: true, out, err: "" }), no = (err = "") => ({ ok: false, out: "", err });
      if (j.startsWith("rev-parse --path-format")) return ok("/fake/.git");
      if (j.startsWith("remote get-url")) return ok("git@github.com:o/r.git");
      if (j.startsWith("fetch")) return ok();
      if (j.startsWith("ls-remote --symref")) return ok("ref: refs/heads/main\tHEAD");
      if (j.startsWith("ls-remote --heads")) return ok(Object.entries(w.remote).map(([n, s]) => `${s}\trefs/heads/${n}`).join("\n"));
      if (j.startsWith("rev-parse --verify")) return ok("m0");
      if (a[0] === "for-each-ref") {
        const pat = a[a.length - 1], isRemote = pat.startsWith("refs/remotes");
        const set = isRemote ? w.remote : w.local, pre = isRemote ? "refs/remotes/origin/" : "refs/heads/";
        if (a.some((x) => x.startsWith("--merged"))) return ok(Object.entries(set).filter(([, s]) => w.ancestors.has(s)).map(([n]) => pre + n).join("\n"));
        if (a.includes("--format=%(objectname)|%(worktreepath)")) { const n = pat.replace("refs/heads/", ""); return ok(`${w.local[n] ?? ""}|${w.wts.find((x) => x.branch === n)?.path ?? ""}`); }
        return ok(Object.entries(set).map(([n, s]) => `${pre}${n}|${s}|<${w.author[s]}>|<${w.author[s]}>|${T}|${isRemote ? "" : (w.wts.find((x) => x.branch === n)?.path ?? "")}`).join("\n"));
      }
      if (j === "worktree list --porcelain") return ok(w.wts.map((x) => `worktree ${x.path}\nHEAD ${x.head}\n${x.detached ? "detached" : "branch refs/heads/" + x.branch}${x.prunable ? "\nprunable gone" : ""}`).join("\n\n"));
      if (j === "status --porcelain") return ok(w.wts.find((x) => x.path === dir)?.dirty ? " M file" : "");
      if (j.startsWith("log -1 --format")) { const x = w.wts.find((v) => v.path === dir); return ok(`${w.author[x?.head] ?? ME}|${w.author[x?.head] ?? ME}|${T}`); }
      if (a[0] === "rev-parse" && a[1] === "HEAD") return ok(w.wts.find((x) => x.path === dir)?.head ?? "");
      if (a[0] === "merge-base") return w.ancestors.has(a[2]) ? ok() : no();
      if (a[0] === "cherry") return ok(w.cherryClean.has(a[2]) ? "- aaa" : "+ aaa");
      if (a[0] === "rev-list") return ok("2");
      if (j.startsWith("branch -r --contains")) return ok(w.remote.u9 ? "" : "");
      if (a[0] === "update-ref") { if (w.failDelete) return no("boom"); delete w.local[a[2].replace("refs/heads/", "")]; return ok(); }
      if (a[0] === "push") { delete w.remote[a[3].replace(":refs/heads/", "")]; return ok(); }
      if (j.startsWith("worktree remove")) { w.wts = w.wts.filter((x) => x.path !== a[2]); delete w.local["feat/wt-merged"]; return ok(); }
      if (j.startsWith("worktree prune")) { w.wts = w.wts.filter((x) => !x.prunable); return ok(); }
      return no("unknown " + j);
    },
    gh(a) { w.calls.push("gh " + a.join(" ")); return { ok: true, out: JSON.stringify(a.includes("open") ? w.prs.filter((p) => p.state === "OPEN") : w.prs) }; },
    readText: (f) => w.files[f] ?? "", listDir: (d) => (d === "/w/runs" ? ["run-old", "run-new", "run-held"] : []),
    ageMs: (p) => (p === "/w/runs/run-old" || p === "/w/runs/run-held" ? 40 * 86400_000 : p === "/w/tmp-a" || p === "/w/tmp-b" || p === "/w/tmp-det" ? 3 * 86400_000 : 3600_000),
    processText: () => w.procs ?? "", dirSize: () => 2 * 1073741824, rmDir: (p) => { w.removed = [...(w.removed ?? []), p]; return true; },
  };
  return { w, deps };
};
const cfg = (x = {}) => ({ branchCleanup: { checkouts: [MAIN], emails: [ME], logins: ["me"], keepWorktrees: ["/slot-\\d$"], runDirs: [{ dir: "/w/runs", maxAgeDays: 21 }], busyFiles: ["/b/state.json"], busyKeys: ["job"], ...x } });
const by = (rows, where, branch) => rows.find((r) => r.where === where && r.branch === branch);
let n = 0; const ok = async (name, fn) => { await fn(); n++; };

await ok("every class is judged and nothing else is offered", () => {
  const { w, deps } = mk(); w.files["/b/state.json"] = JSON.stringify({ job: { branch: "feat/busy" }, history: ["feat/unmerged"] });
  const sc = scan(cfg(), deps);
  assert.equal(by(sc.rows, "remote", "feat/merged-squash").cls, "MERGED");
  assert.equal(by(sc.rows, "remote", "feat/empty-mine").cls, "EMPTY");
  assert.equal(by(sc.rows, "remote", "feat/empty").cls, "UNMERGED", "no PR of ours made it");
  assert.equal(by(sc.rows, "remote", "feat/open").cls, "NEEDED"); assert.match(by(sc.rows, "remote", "feat/open").why, /open PR 8/);
  assert.equal(by(sc.rows, "remote", "feat/unmerged").cls, "UNMERGED", "history in the state file does not count as busy");
  assert.equal(by(sc.rows, "remote", "feat/busy").cls, "NEEDED");
  assert.equal(by(sc.rows, "remote", "feat/theirs"), undefined, "a teammate's branch is never listed");
  for (const p of ["main", "development"]) assert.equal(by(sc.rows, "remote", p), undefined);
  assert.equal(by(sc.rows, "local", "feat/unmerged").cls, "UNMERGED", "local tip differs from anything merged");
  assert.match(by(sc.rows, "local", "feat/unmerged").view, /keep|stale|abandoned|PC/);
  assert.equal(by(sc.rows, "local", "feat/slot").cls, "NEEDED"); assert.match(by(sc.rows, "local", "feat/slot").why, /checked out/);
  assert.equal(by(sc.rows, "local", "feat/merged-squash").cls, "MERGED");
  assert.equal(by(sc.rows, "local", "feat/wt-dirty").cls, "NEEDED", "checked out in a worktree");
});

await ok("a squash-merged name with newer commits is unmerged work", () => {
  const prs = [{ number: 1, state: "MERGED", mergedAt: "x", headRefOid: "old" }];
  const git = (a) => (a[0] === "merge-base" ? { ok: false, out: "" } : a[0] === "cherry" ? { ok: true, out: "+ x" } : { ok: true, out: "3" });
  assert.equal(classify({ sha: "new", name: "b", prs, git, base: "origin/main" }).cls, "UNMERGED");
  const gitEq = (a) => (a[0] === "cherry" ? { ok: true, out: "- x\n- y" } : { ok: false, out: "" });
  assert.equal(classify({ sha: "new", name: "b", prs, git: gitEq, base: "origin/main" }).cls, "MERGED", "same patches already in the base");
});

await ok("worktrees: only clean, old, merged, unkept ones go", () => {
  const { w, deps } = mk();
  const sc = scan(cfg(), deps);
  assert.equal(by(sc.rows, "worktree", "/w/slot-1").cls, "NEEDED"); assert.match(by(sc.rows, "worktree", "/w/slot-1").why, /fixed workspace/);
  assert.equal(by(sc.rows, "worktree", "/w/tmp-a").cls, "REMOVE");
  assert.equal(by(sc.rows, "worktree", "/w/tmp-b").cls, "NEEDED"); assert.match(by(sc.rows, "worktree", "/w/tmp-b").why, /uncommitted/);
  assert.equal(by(sc.rows, "worktree", "/w/tmp-gone").cls, "PRUNE");
  assert.equal(by(sc.rows, "worktree", "/w/tmp-det").cls, "REMOVE", "detached at a commit inside the base");
  assert.equal(by(sc.rows, "worktree", MAIN), undefined);
  w.files["/b/state.json"] = JSON.stringify({ job: { ws: "/w/tmp-a" } });
  assert.equal(by(scan(cfg(), deps).rows, "worktree", "/w/tmp-a").cls, "NEEDED", "a running job's workspace stays");
  const young = { ...deps, ageMs: () => 3600_000 };
  assert.equal(by(scan(cfg(), young).rows, "worktree", "/w/tmp-a").cls, "NEEDED", "used in the last day");
});

await ok("old run folders: age and references decide", () => {
  const { w, deps } = mk(); w.files["/b/state.json"] = JSON.stringify({ job: { runDir: "/w/runs/run-held" } });
  const rows = scan(cfg(), deps).rows.filter((r) => r.where === "folder");
  assert.deepEqual(rows.map((r) => r.branch), ["/w/runs/run-old"]);
});

await ok("apply writes the restore line before the delete, and re-checks each branch", () => {
  const { w, deps } = mk(); const dir = mkdtempSync(join(tmpdir(), "bc-")), base = join(dir, "del");
  w.files["/b/state.json"] = JSON.stringify({ job: { runDir: "/w/runs/run-held" } });
  const sc = scan(cfg(), deps);
  w.local["feat/empty"] = "moved";
  const r = apply(sc.rows, deps, { restoreBase: base });
  assert.ok(r.deleted.some((x) => x.branch === "feat/merged-squash" && x.where === "remote"));
  assert.ok(r.skipped.some((x) => x.branch === "feat/empty" && x.where === "local" && x.because === "the branch moved"));
  assert.equal(r.worktrees.length, 2); assert.equal(r.runDirs.length, 1); assert.deepEqual(w.removed, ["/w/runs/run-old"]);
  const csv = readFileSync(base + ".csv", "utf8");
  assert.match(csv, /"remote","feat\/merged-squash","s1"/); assert.match(csv, /"worktree","\/w\/tmp-a"/); assert.ok(existsSync(base + ".md"));
  assert.equal(r.freed, 6 * 1073741824);
  assert.ok(!w.calls.some((c) => c.includes("feat/open") && /update-ref|push/.test(c)), "open PR never touched");
  assert.ok(!w.calls.some((c) => c.startsWith("worktree remove") && c.includes("slot-1")), "fixed slot never removed");
  assert.match(summaryLine(r), /cleaned 3 branches, 2 worktrees, freed 6\.0 GB/);
});

await ok("a running program under a worktree keeps it; an empty remote of nobody's PR is only listed", () => {
  const { w, deps } = mk(); w.procs = "node C:\\x /w/tmp-a/app/server.js"; w.remote["feat/empty-theirs"] = "m0"; w.author.m0 = ME;
  const rows = scan(cfg(), deps).rows;
  assert.equal(by(rows, "worktree", "/w/tmp-a").cls, "NEEDED"); assert.match(by(rows, "worktree", "/w/tmp-a").why, /running program/);
  assert.equal(by(rows, "remote", "feat/empty-theirs").cls, "UNMERGED"); assert.equal(by(rows, "remote", "feat/empty").cls, "UNMERGED", "empty and no PR of ours");
  w.procs = null; assert.match(by(scan(cfg(), { ...deps, processText: () => null }).rows, "worktree", "/w/tmp-a").why, /could not be read/);
});

await ok("a delete is not done when the restore file cannot be written", () => {
  const { deps } = mk(); const sc = scan(cfg(), deps);
  const r = apply(sc.rows, deps, { restoreBase: join(tmpdir(), "x\0bad", "del") });
  assert.equal(r.deleted.length + r.worktrees.length, 0);
});

await ok("tick: auto delete by default, one Activity line, unmerged stays; off means a card and a confirm", async () => {
  const { w, deps } = mk(); const dir = mkdtempSync(join(tmpdir(), "bc-"));
  const st = await tick(cfg(), { dataDir: dir, deps, force: true });
  assert.ok(st.applied.deleted.length >= 2);
  assert.match(readFileSync(join(dir, "branch-cleanup.log"), "utf8"), /cleaned \d+ branches, \d+ worktrees, freed [\d.]+ GB/);
  assert.ok(w.remote["feat/unmerged"] && w.local["feat/unmerged"], "unmerged work is never deleted");
  assert.ok(existsSync(join(dir, "branch-cleanup.md")) && existsSync(join(dir, "branch-cleanup.csv")));
  assert.equal(card(st, cfg()), null, "nothing to confirm with auto delete on");
  const m = mk(), d2 = mkdtempSync(join(tmpdir(), "bc-")), c2 = cfg({ autoDelete: false });
  const s2 = await tick(c2, { dataDir: d2, deps: m.deps, force: true });
  assert.equal(s2.applied, null); assert.ok(m.w.remote["feat/empty-mine"], "nothing deleted without the yes");
  const cd = card(s2, c2); assert.match(cd.text, /branches can go/); assert.equal(cd.actions[0].verb, "branches-confirm");
  assert.equal(confirm(c2, { dataDir: d2, hash: "wrong", deps: m.deps }).ok, false);
  const done = confirm(c2, { dataDir: d2, hash: cd.actions[0].args[0], deps: m.deps });
  assert.equal(done.ok, true); assert.equal(m.w.remote["feat/empty-mine"], undefined);
});

await ok("settings: on by default, auto delete on by default, nothing without checkouts", async () => {
  assert.equal(settings({}).autoDelete, true); assert.equal(settings({ branchCleanup: { autoDelete: false } }).autoDelete, false);
  assert.equal(await tick({}, { dataDir: tmpdir(), deps: mk().deps, force: true }), null);
  assert.equal(canGo({ cls: "MERGED" }), true); assert.equal(canGo({ cls: "UNMERGED" }), false);
});
console.log(`branch-cleanup selftest: ${n} groups passed`);
