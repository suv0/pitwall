// One-click update of the checkout this server runs from. Fixed and argument-free: the page can only ask "check" or
// "apply" (with the confirm step). The repository and branch come from the local config.json ("update": { "repo",
// "branch", "restartTask" }), never from the browser. Every git call is an argument list with no shell and a timeout.
//
// apply: fetch the branch; refuse when the checkout is not a clone of that repository, is on another branch, or has
// commits the branch does not have (diverged); stash local edits to tracked files; fast-forward only; restore the edits.
// A restore that conflicts is undone, and the edits stay in the stash (named in the answer), never discarded.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const UPDATE_DEFAULTS = { repo: "suv0/pitwall", branch: "main", restartTask: "" };
const NAME_OK = /^[\w.-]{1,100}\/[\w.-]{1,100}$/, BRANCH_OK = /^[\w][\w./-]{0,99}$/, TASK_OK = /^[\w .()-]{1,80}$/;
export function updateConfig(cfg = {}) {
  const u = { ...UPDATE_DEFAULTS, ...(cfg && typeof cfg.update === "object" ? cfg.update : {}) };
  return { repo: NAME_OK.test(u.repo) ? u.repo : UPDATE_DEFAULTS.repo, branch: BRANCH_OK.test(u.branch) && !u.branch.includes("..") ? u.branch : "main",
    restartTask: typeof u.restartTask === "string" && TASK_OK.test(u.restartTask) ? u.restartTask : "", enabled: u.enabled !== false };
}

export const realGit = (args, cwd, timeout = 60_000) => new Promise((resolve) => {
  execFile("git", args, { cwd, timeout, windowsHide: true, maxBuffer: 4 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
    (e, out, err) => resolve({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, out: String(out ?? "").trim(), err: String(err ?? "").trim() }));
});

// "git@github.com:owner/repo.git", "https://github.com/owner/repo(.git)" -> "owner/repo" (lower case); else null.
export function repoOf(url) {
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(String(url ?? "").trim());
  return m ? m[1].toLowerCase() : null;
}
const versionAt = (text) => { try { return JSON.parse(text).version ?? null; } catch { return null; } };

// What would an update do now. fetch: ask GitHub first (the Check button); without it, the last fetched state.
export async function updateStatus({ root, cfg = {}, git = realGit, fetch = false } = {}) {
  const u = updateConfig(cfg);
  const base = { repo: u.repo, branch: u.branch, current: null, latest: null, behind: null, ahead: null, dirty: [], can: false };
  if (!u.enabled) return { ...base, why: "Updates are turned off in config.json (update.enabled)." };
  const top = await git(["rev-parse", "--show-toplevel"], root);
  if (top.code !== 0 || top.out.replace(/\\/g, "/").toLowerCase() !== String(root).replace(/\\/g, "/").replace(/\/$/, "").toLowerCase())
    return { ...base, installed: true, why: "For the installed app, use Check for app updates in the Pitwall tray menu. Older versions can install the latest published release." };
  try { base.current = versionAt(readFileSync(join(root, "app", "package.json"), "utf8")); } catch {}
  const origin = await git(["config", "--get", "remote.origin.url"], root);
  if (repoOf(origin.out) !== u.repo.toLowerCase()) return { ...base, why: `This checkout's origin is not ${u.repo}, so it is not updated from here.` };
  const head = await git(["rev-parse", "--abbrev-ref", "HEAD"], root);
  if (head.out !== u.branch) return { ...base, why: `This checkout is on ${head.out || "a detached commit"}, not ${u.branch}; switch it back by hand first.` };
  if (fetch) {
    const f = await git(["fetch", "--quiet", "origin", `+refs/heads/${u.branch}:refs/remotes/origin/${u.branch}`], root, 120_000);
    if (f.code !== 0) return { ...base, why: `Could not reach GitHub: ${(f.err || f.out).split("\n").at(-1).slice(0, 160)}` };
  }
  const remote = `origin/${u.branch}`;
  const latest = await git(["show", `${remote}:app/package.json`], root);
  base.latest = latest.code === 0 ? versionAt(latest.out) : null;
  const behind = await git(["rev-list", "--count", `HEAD..${remote}`], root), ahead = await git(["rev-list", "--count", `${remote}..HEAD`], root);
  if (behind.code !== 0 || ahead.code !== 0) return { ...base, why: `No ${remote} yet: press Check first.` };
  base.behind = Number(behind.out); base.ahead = Number(ahead.out);
  base.dirty = (await git(["diff", "--name-only", "HEAD"], root)).out.split("\n").filter(Boolean).slice(0, 20);
  if (base.ahead > 0) return { ...base, why: `This checkout has ${base.ahead} commit${base.ahead === 1 ? "" : "s"} that ${u.branch} does not have (diverged), so it is not updated automatically.` };
  if (base.behind === 0) return { ...base, why: "Up to date." };
  return { ...base, can: true, why: `${base.behind} new commit${base.behind === 1 ? "" : "s"} on ${u.branch}.${base.dirty.length ? ` Your local edits (${base.dirty.length} file${base.dirty.length === 1 ? "" : "s"}) are put aside and restored.` : ""}` };
}

export async function applyUpdate({ root, cfg = {}, git = realGit, now = () => new Date().toISOString() } = {}) {
  const st = await updateStatus({ root, cfg, git, fetch: true });
  if (!st.can) return { ok: false, updated: false, ...st };
  const remote = `origin/${st.branch}`, steps = [];
  let stash = null;
  if (st.dirty.length) {
    const msg = `pitwall update ${now()}`;
    const s = await git(["stash", "push", "-m", msg], root);
    if (s.code !== 0) return { ok: false, updated: false, ...st, why: `Could not put your local edits aside: ${(s.err || s.out).slice(0, 160)}. Nothing changed.` };
    stash = msg; steps.push(`Put aside your edits to ${st.dirty.length} file${st.dirty.length === 1 ? "" : "s"}.`);
  }
  const m = await git(["merge", "--ff-only", remote], root);
  if (m.code !== 0) {
    if (stash) await git(["stash", "pop"], root);
    return { ok: false, updated: false, ...st, why: `The fast-forward failed: ${(m.err || m.out).split("\n").at(-1).slice(0, 160)}. Nothing changed${stash ? "; your edits are back" : ""}.` };
  }
  steps.push(`Updated ${st.current ?? "?"} -> ${st.latest ?? "?"} (${st.behind} commit${st.behind === 1 ? "" : "s"}).`);
  let conflicts = [];
  if (stash) {
    const p = await git(["stash", "pop"], root);
    if (p.code === 0) steps.push("Restored your local edits.");
    else {
      conflicts = (await git(["diff", "--name-only", "--diff-filter=U"], root)).out.split("\n").filter(Boolean);
      await git(["reset", "--hard", "HEAD"], root); // only the half-applied restore: the edits are still in the stash
      steps.push(`Your local edits clash with the update in ${conflicts.join(", ") || "some files"}. They are kept in the git stash "${stash}" (git stash list), not restored.`);
    }
  }
  return { ok: true, updated: true, ...st, can: false, behind: 0, current: st.latest ?? st.current, previous: st.current, stash: conflicts.length ? stash : null, conflicts, steps, why: steps.join(" ") };
}
