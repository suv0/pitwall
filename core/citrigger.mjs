// Starting CI that never ran on a PR commit (Settings > When CI didn't run). One function per method, so the
// starter builder and any other brain run the same tested code. See builder/README.md, "CI that didn't run".
//
//   off      nothing
//   comment  post a comment such as /check, /retest, /azp run or "jenkins rebuild"
//   actions  GitHub Actions: re-run the commit's finished runs that did not pass; when the commit has no run at all,
//            start the named workflow (it needs a workflow_dispatch trigger) on the PR branch
//   url      POST to a web address; {repo} {pr} {sha} {branch} and {env:PITWALL_NAME} are filled in
//   empty    push an empty commit to the PR branch through the GitHub API (any CI that runs on push starts)
//   reopen   close and reopen the PR (CIs that listen to "reopened", such as GitHub Actions' default pull_request)
//   command  run a command line that is set ONLY in the brain's local config file, never from the panel
//
// Security: a command runs with execFile and an argument list, never a shell. A placeholder is only replaced when it
// is a whole argument ("{branch}"), never inside a longer one, because a branch name may hold ; $( ) or backticks;
// the values are also in PITWALL_REPO, PITWALL_PR, PITWALL_SHA, PITWALL_BRANCH and PITWALL_PR_URL. A URL can read
// only environment variables whose name starts with PITWALL_, so a URL typed on the panel can't send GH_TOKEN away,
// and an error never repeats the filled URL (it may hold a token).
import { execFileSync } from "node:child_process";

export const CI_METHODS = ["off", "comment", "actions", "url", "empty", "reopen", "command"];
const ALIAS = { rerun: "actions" }; // 2.8.0 called GitHub Actions "rerun"
export const normMethod = (m) => { const x = ALIAS[m] ?? m; return CI_METHODS.includes(x) ? x : "off"; };
// How the wait line names each method: "CI started (comment) at 14:05".
export const METHOD_WORD = { comment: "comment", actions: "GitHub Actions", url: "URL", empty: "empty commit", reopen: "close and reopen", command: "command" };

const PLACE = (v) => ({ repo: String(v.repo), pr: String(v.pr), sha: String(v.sha), branch: String(v.branch) });

// {repo} stays as owner/name; the rest are URL-encoded. {env:NAME} reads PITWALL_* variables only.
export function fillUrl(tpl, v, env = process.env) {
  const p = PLACE(v);
  return String(tpl ?? "").replace(/\{(repo|pr|sha|branch|env:([A-Za-z_][A-Za-z0-9_]{0,63}))\}/g, (_, k, name) => {
    if (name) {
      if (!/^PITWALL_/.test(name)) throw new Error(`{env:${name}} is not allowed: only variables whose name starts with PITWALL_ can be used`);
      const x = env[name];
      if (x == null || x === "") throw new Error(`the environment variable ${name} is not set`);
      return encodeURIComponent(x);
    }
    return k === "repo" ? p.repo : encodeURIComponent(p[k]);
  });
}

// The command's argument list: an array of strings from the config file. "{pr}" as a whole argument becomes the PR
// number; "x{pr}" stays exactly as written. Returns null when no command is set.
export function commandArgv(cmd, v) {
  if (!Array.isArray(cmd) || !cmd.length || !cmd.every((a) => typeof a === "string") || !cmd[0].trim()) return null;
  const p = PLACE(v);
  return cmd.map((a) => { const m = /^\{(repo|pr|sha|branch)\}$/.exec(a); return m ? p[m[1]] : a; });
}
export const commandEnv = (v) => ({ PITWALL_REPO: String(v.repo), PITWALL_PR: String(v.pr), PITWALL_SHA: String(v.sha), PITWALL_BRANCH: String(v.branch), PITWALL_PR_URL: `https://github.com/${v.repo}/pull/${v.pr}` });
// What the Settings page shows for a command (read-only): the arguments, quoted when they hold a space.
export const commandText = (cmd) => (Array.isArray(cmd) ? cmd.map((a) => (/[\s"]/.test(String(a)) ? JSON.stringify(String(a)) : String(a))).join(" ") : "");

// A comment that only asks CI to run is not a person asking for work: the configured phrase, or a bare slash command
// such as /check, /retest or /azp run. The builder posts these itself (method comment), so counting them as a "new
// comment" would queue a fix job on every PR it nudged (2026-12-10, found live on 25 PRs).
export function isCiPhrase(body, phrase = "") {
  const b = String(body ?? "").trim(), p = String(phrase ?? "").trim();
  return !!b && ((!!p && b === p) || /^\/[\w-]+(\s+[\w-]+)?$/.test(b));
}

const oneLine = (x) => String(x ?? "").split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 160) ?? "";
const tail = (x, n = 20) => String(x ?? "").split(/\r?\n/).filter((l) => l.trim()).slice(-n);

// Start CI one way. o: { method, repo, pr, sha, branch, comment, url, workflow, command, commandTimeoutSec }.
// io: { gh(args) -> stdout, log(line), exec?(file, args, opts) -> stdout, env? } (tests pass fakes).
// Returns { head } when the method made a new commit (the caller records that commit as already handled), else {}.
// Throws an Error whose message is safe to show on the panel.
export function startCi(o, io) {
  const method = normMethod(o.method), v = { repo: o.repo, pr: o.pr, sha: o.sha, branch: o.branch };
  const gh = io.gh, exec = io.exec ?? ((f, a, opts) => execFileSync(f, a, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 4 << 20, ...opts }));
  const log = io.log ?? (() => {});
  if (method === "comment") {
    const text = String(o.comment ?? "").trim();
    if (!text) throw new Error("no comment set");
    gh(["pr", "comment", String(v.pr), "-R", v.repo, "--body", text]);
    return {};
  }
  if (method === "actions") {
    const runs = JSON.parse(gh(["run", "list", "-R", v.repo, "--commit", v.sha, "--json", "databaseId,status,conclusion"]) || "[]");
    const redo = runs.filter((r) => r.status === "completed" && r.conclusion !== "success");
    if (redo.length) { for (const r of redo) gh(["run", "rerun", String(r.databaseId), "-R", v.repo]); return {}; }
    if (runs.length) throw new Error("every GitHub Actions run of this commit passed or is still going");
    const wf = String(o.workflow ?? "").trim();
    if (!wf) throw new Error("GitHub Actions has no run for this commit, and no workflow is named to start");
    gh(["workflow", "run", wf, "--ref", v.branch, "-R", v.repo]);
    return {};
  }
  if (method === "url") {
    const filled = fillUrl(o.url, v, io.env ?? process.env);
    if (!/^https?:\/\/[^\s]+$/.test(filled)) throw new Error("no URL set");
    let code;
    try { code = String(exec("curl", ["-s", "--globoff", "-o", process.platform === "win32" ? "NUL" : "/dev/null", "-w", "%{http_code}", "-X", "POST", "--max-time", "30", filled], { timeout: 60_000 })).trim(); }
    catch (e) { throw new Error(`the URL could not be reached (curl ${e.code === "ETIMEDOUT" ? "timed out" : "exit " + (e.status ?? "?")})`); } // never e.message: it repeats the filled URL
    if (!/^2/.test(code)) throw new Error(`the URL answered ${code || "nothing"}`);
    return {};
  }
  if (method === "empty") {
    const tree = String(gh(["api", `repos/${v.repo}/commits/${v.sha}`, "--jq", ".commit.tree.sha"])).trim();
    if (!/^[0-9a-f]{40}$/.test(tree)) throw new Error("could not read the commit to copy");
    const sha = String(gh(["api", "-X", "POST", `repos/${v.repo}/git/commits`, "-f", "message=Start CI (empty commit)", "-f", `tree=${tree}`, "-f", `parents[]=${v.sha}`, "--jq", ".sha"])).trim();
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("GitHub did not make the empty commit");
    // Not forced: GitHub refuses when the branch moved since we looked, so nobody's commit is ever lost.
    gh(["api", "-X", "PATCH", `repos/${v.repo}/git/refs/heads/${String(v.branch).split("/").map(encodeURIComponent).join("/")}`, "-f", `sha=${sha}`, "-F", "force=false"]);
    return { head: sha };
  }
  if (method === "reopen") {
    gh(["pr", "close", String(v.pr), "-R", v.repo]);
    let err;
    for (let i = 0; i < 3; i++) { try { gh(["pr", "reopen", String(v.pr), "-R", v.repo]); return {}; } catch (e) { err = e; } }
    throw new Error(`PR ${v.pr} was closed but could not be reopened: reopen it by hand (${oneLine(err?.message)})`);
  }
  if (method === "command") {
    const argv = commandArgv(o.command, v);
    if (!argv) throw new Error("no command set in the config file");
    if (process.platform === "win32" && /\.(cmd|bat)$/i.test(argv[0])) throw new Error("a .cmd or .bat file can't run without a shell: use node, powershell -File or an .exe");
    const secs = Math.min(1800, Math.max(5, Number(o.commandTimeoutSec) || 120));
    try {
      const out = exec(argv[0], argv.slice(1), { timeout: secs * 1000, env: { ...process.env, ...commandEnv(v) } });
      for (const l of tail(out)) log(`  command: ${l}`);
    } catch (e) {
      for (const l of tail(`${e.stdout ?? ""}\n${e.stderr ?? ""}`)) log(`  command: ${l}`);
      throw new Error(e.code === "ETIMEDOUT" || e.signal === "SIGTERM" ? `the command took longer than ${secs} s and was stopped` : e.code === "ENOENT" ? `the command ${argv[0]} was not found` : `the command failed (exit ${e.status ?? "?"})`);
    }
    return {};
  }
  return {};
}

// The Settings rows for this feature, for any brain's rules catalog (docs/state-schema.md): the method as a dropdown, and
// each method's own row right under it (showWhen). keys names each row's key in the brain; setIn says where the command
// is set (it is readOnly: no panel can change it).
export function ciRows({ keys: K, section, group, defaultMethod = "off", setIn }) {
  return [
  { key: K.method, confirm: { values: ["command"], title: "Start CI with a command on this PC?", text: "Pitwall will run the CI command from your config file on this PC whenever a PR's checks don't start." }, section, ...(group ? { group } : {}), label: "When CI didn't run", help: "A PR whose latest commit has no CI check after the wait below gets CI started this way, once per commit.", type: "choice", dropdown: true, advanced: false, default: defaultMethod,
    choices: ["off", "comment", "actions", "url", "empty", "reopen", "command"],
    choiceLabels: { off: "Off", comment: "Post a comment", actions: "GitHub Actions", url: "Call a URL", empty: "Push an empty commit", reopen: "Close and reopen the PR", command: "Run a command" },
    choiceHelp: {
      off: "Nothing is started; the PR waits for its checks.",
      comment: "Posts the comment below on the PR. Works with CI bots that listen to a phrase (Jenkins, Prow, Azure Pipelines).",
      actions: "Re-runs this commit's GitHub Actions runs that did not pass. If the commit has no run at all, starts the workflow named below on the PR branch.",
      url: "Sends a POST to the address below (Jenkins, Buildkite, GitLab or any webhook).",
      empty: "Pushes an empty commit to the PR branch, so any CI that runs on push starts. It is a new commit: approvals on the old one no longer count, and reviewers may look again.",
      reopen: "Closes the PR and opens it again at once, for CIs that start on \"reopened\" (GitHub Actions does by default). Watchers get a notification.",
      command: "Runs the command line from the builder's config file on this PC, with no shell.",
    } },
  { key: K.comment, section, ...(group ? { group } : {}), label: "Comment that starts CI", help: "Examples: /check, /retest, /azp run, jenkins rebuild.", type: "text", textKind: "phrase", default: "/check", showWhen: { key: K.method, is: ["comment"] } },
  { key: K.workflow, section, ...(group ? { group } : {}), label: "Workflow to start when the commit has no run", help: "The workflow file or name, such as ci.yml. It needs a workflow_dispatch trigger. Empty: only re-run what exists.", type: "text", textKind: "phrase", default: "", placeholder: "ci.yml", showWhen: { key: K.method, is: ["actions"] } },
  { key: K.url, section, ...(group ? { group } : {}), label: "URL that starts CI", help: "{repo}, {pr}, {sha} and {branch} are filled in. Keep tokens out of Settings: {env:PITWALL_CI_TOKEN} reads an environment variable (only names starting with PITWALL_), and a URL that uses it goes in ci.trigger.url of the config file on this PC; the panel refuses it.", type: "text", textKind: "url", default: "", placeholder: "https://ci.example.com/job/x/build?branch={branch}", showWhen: { key: K.method, is: ["url"] } },
  { key: K.command, section, ...(group ? { group } : {}), label: "Command that starts CI", help: "An argument list run with no shell. \"{pr}\", \"{sha}\", \"{branch}\" or \"{repo}\" as a whole argument is filled in; PITWALL_PR, PITWALL_SHA, PITWALL_BRANCH, PITWALL_REPO and PITWALL_PR_URL are set. Stopped after 2 minutes unless the config file gives a longer time.", type: "text", default: "", readOnly: true, setIn, showWhen: { key: K.method, is: ["command"] } },
  { key: K.wait, section, ...(group ? { group } : {}), label: "Wait before starting CI", help: "Minutes a commit sits with no CI check before CI is started, and again before the builder says it still hasn't started.", type: "num", default: 10, min: 1, max: 240, unit: "min", showWhen: { key: K.method, is: ["comment", "actions", "url", "empty", "reopen", "command"] } },
];
}
