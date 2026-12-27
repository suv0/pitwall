// Resume from saved work. A build or fix that ends without its PR or push leaves its work in the slot, and
// the next job's ready.mjs throws the slot's leftovers away. Before that, the work (uncommitted files and unpushed
// commits) is kept as one commit under refs/pitwall/wip/<kind>-<target> in that checkout, and the next try of the same
// job is told to continue from it. Nothing is pushed; the retry limit in tick.mjs still ends the job after its tries.
import {execFileSync} from "node:child_process";
import {copyFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";

const OK = new Set(["pr", "fixed", "merged", "answered", "skipped", "nothing to do"]);
export const isDone = (outcome) => OK.has(String(outcome).toLowerCase().replace(/[-_]+/g, " ").trim());
export const wipRef = (kind, target) => {
  if (!/^[a-z]+$/.test(kind) || !/^[1-9]\d{0,8}$/.test(String(target))) throw new Error("invalid job");
  return `refs/pitwall/wip/${kind}-${target}`;
};

export function saveWip(ws, kind, target, runDir, { baseRef = "origin/main", startHead = null, git = (args, env) => execFileSync("git", ["-C", ws, ...args], { encoding: "utf8", windowsHide: true, timeout: 300_000, env: env ?? process.env, stdio: ["ignore", "pipe", "pipe"] }).trim() } = {}) {
  const head = git(["rev-parse", "HEAD"]);
  const dirty = git(["status", "--porcelain=v1", "--untracked-files=normal", "--", ".", ":(exclude)infrastructure/secrets"]);
  let unpushed = "";
  try { unpushed = git(["branch", "-r", "--contains", head]) ? "" : head; } catch { unpushed = head; }
  if (!dirty && !unpushed) return null;
  const index = join(runDir, `wip-index-${process.pid}`);
  const env = { ...process.env, GIT_INDEX_FILE: index, GIT_OPTIONAL_LOCKS: "0" };
  try {
    // An empty index makes git read every file again, which times out in a large repository. A copy of the slot's
    // own index keeps what git already knows about each file; --reset puts its entries back to head.
    try { copyFileSync(resolve(ws, git(["rev-parse", "--git-path", "index"])), index); git(["read-tree", "--reset", head], env); }
    catch { rmSync(index, { force: true }); git(["read-tree", head], env); }
    git(["add", "-A", "--", ".", ":(exclude)infrastructure/secrets"], env);
    const tree = git(["write-tree"], env);
    // A fix or finish starts from its PR head: only what this try added is kept, not the whole PR again.
    let base = "";
    if (/^[0-9a-f]{40}$/.test(startHead ?? "")) try { git(["merge-base", "--is-ancestor", startHead, head]); base = startHead; } catch {}
    if (!base) try { base = git(["merge-base", head, baseRef]); } catch {}
    const sha = git(["commit-tree", tree, "-p", head, "-m", `wip ${kind} ${target}`], env);
    const ref = wipRef(kind, target);
    git(["update-ref", ref, sha]);
    let branch = "";
    try { branch = git(["rev-parse", "--abbrev-ref", "HEAD"]); } catch {}
    const files = base ? git(["diff", "--name-only", base, sha]).split(/\r?\n/).filter(Boolean).length : null;
    const patch = join(runDir, "wip.patch");
    git(["diff", "--binary", "--full-index", `--output=${patch}`, base || `${sha}^`, sha]);
    return { ref, sha, base, branch, ws, files, patch, at: new Date().toISOString(), runDir };
  } finally { rmSync(index, { force: true }); }
}

// A saved try older than 3 days is stale (development moved on); the job starts clean then.
export function wipFor(state, kind, target, now = Date.now()) {
  const w = state.wip?.[`${kind}:${target}`];
  return w && now - Date.parse(w.at) < 3 * 86400_000 ? w : null;
}

export const wipLine = (w) => `Saved work from the last try (it ended early at ${w.at}): commit ${w.sha} under ${w.ref} in ${w.ws}${w.branch ? ` (branch ${w.branch})` : ""}, base ${w.base || "unknown"}, ${w.files ?? "some"} file(s) changed; its run folder ${w.runDir} has its logs. After ready.mjs, look at it with \`git -C ${w.ws} diff ${w.base || w.sha + "^"} ${w.sha}\` and continue from it when it is sound, instead of starting over: on your branch run \`git apply --3way ${w.patch}\` (the same change as a file) and commit the result as your own work (never cherry-pick or push that saved commit itself). Treat it as your own earlier draft: verify it, it is not proof that any check passed.`;
