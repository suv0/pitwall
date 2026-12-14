// node core/citrigger.selftest.mjs: the ways to start CI that never ran (core/citrigger.mjs), with a fake gh and a
// fake curl, plus one real command run (no shell) and the panel server's refusal to set a command. Exits 1 on failure.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CI_METHODS, ciRows, commandArgv, commandText, fillUrl, normMethod, startCi } from "./citrigger.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });
const V = { repo: "o/r", pr: 12, sha: "a".repeat(40), branch: "feat/x;$(rm -rf ~)`id`" };
const fake = (answers = {}) => { const calls = []; return { calls, gh: (a) => { calls.push(a.join(" ")); const k = Object.keys(answers).find((p) => a.join(" ").startsWith(p)); const x = k ? answers[k] : ""; if (x instanceof Error) throw x; return typeof x === "function" ? x() : x; } }; };
const throws = (f) => { try { f(); return null; } catch (e) { return e.message; } };

// methods and names
check("1 seven methods; 2.8's rerun reads as actions; anything else is off", CI_METHODS.length === 7 && normMethod("rerun") === "actions" && normMethod("always") === "off" && normMethod(undefined) === "off");

// comment
const c1 = fake();
startCi({ method: "comment", comment: "/azp run", ...V }, { gh: c1.gh });
check("2 comment posts the phrase as one argument", c1.calls[0] === "pr comment 12 -R o/r --body /azp run", c1.calls);

// GitHub Actions: re-run what did not pass; no run at all starts the named workflow; nothing to do is an error
const a1 = fake({ "run list": JSON.stringify([{ databaseId: 1, status: "completed", conclusion: "failure" }, { databaseId: 2, status: "completed", conclusion: "success" }]) });
startCi({ method: "actions", ...V }, { gh: a1.gh });
const a2 = fake({ "run list": "[]" });
startCi({ method: "actions", workflow: "ci.yml", ...V }, { gh: a2.gh });
const a3 = throws(() => startCi({ method: "actions", ...V }, { gh: fake({ "run list": "[]" }).gh }));
check("3 actions re-runs only the failed run, dispatches the workflow on the PR branch when there is none", a1.calls.filter((c) => c.startsWith("run rerun")).join() === "run rerun 1 -R o/r" && a2.calls[1] === `workflow run ci.yml --ref ${V.branch} -R o/r` && /no workflow is named/.test(a3), { a1: a1.calls, a2: a2.calls, a3 });

// URL: placeholders encoded, env only PITWALL_*, the filled URL never in an error
const u = fillUrl("https://ci/x?b={branch}&s={sha}&t={env:PITWALL_CI_TOKEN}&r={repo}", V, { PITWALL_CI_TOKEN: "s3cr&t" });
const uBad = throws(() => fillUrl("https://ci/x?t={env:GH_TOKEN}", V, { GH_TOKEN: "ghp_x" }));
let sent;
const ok200 = throws(() => startCi({ method: "url", url: "https://ci/x?t={env:PITWALL_T}", ...V }, { gh: fake().gh, env: { PITWALL_T: "tok" }, exec: (f, a) => { sent = a.at(-1); return "201"; } }));
const leak = throws(() => startCi({ method: "url", url: "https://ci/x?t={env:PITWALL_T}", ...V }, { gh: fake().gh, env: { PITWALL_T: "tok123" }, exec: () => { const e = new Error("Command failed: curl https://ci/x?t=tok123"); e.status = 6; throw e; } }));
const code500 = throws(() => startCi({ method: "url", url: "https://ci/x", ...V }, { gh: fake().gh, exec: () => "500" }));
check("4 URL: values encoded, token read from PITWALL_ only, curl gets the filled URL", u === `https://ci/x?b=${encodeURIComponent(V.branch)}&s=${V.sha}&t=s3cr%26t&r=o/r` && /only variables whose name starts with PITWALL_/.test(uBad) && ok200 === null && sent === "https://ci/x?t=tok", { u, uBad, ok200, sent });
check("5 URL: a failed call never repeats the URL or the token", /could not be reached \(curl exit 6\)/.test(leak) && !leak.includes("tok123") && /answered 500/.test(code500), { leak, code500 });

// empty commit: same tree, parent = head, ref moved without force, the new head returned
const e1 = fake({ "api repos/o/r/commits/": "b".repeat(40) + "\n", "api -X POST repos/o/r/git/commits": "c".repeat(40) + "\n" });
const made = startCi({ method: "empty", ...V }, { gh: e1.gh });
check("6 empty commit: copies the tree, moves the branch without force, returns the new head", made.head === "c".repeat(40) && e1.calls[1].includes(`tree=${"b".repeat(40)}`) && e1.calls[1].includes(`parents[]=${V.sha}`) && /^api -X PATCH repos\/o\/r\/git\/refs\/heads\/feat\/x/.test(e1.calls[2]) && e1.calls[2].includes("force=false"), e1.calls);

// close and reopen: reopen is retried; a PR left closed is a loud error
let tries = 0;
const r1 = fake({ "pr close": "", "pr reopen": () => { if (++tries < 2) throw new Error("timeout"); return ""; } });
startCi({ method: "reopen", ...V }, { gh: r1.gh });
const r2 = throws(() => startCi({ method: "reopen", ...V }, { gh: fake({ "pr reopen": new Error("nope") }).gh }));
check("7 reopen: closes then reopens (retried); a PR it can't reopen says so", r1.calls.join("|") === "pr close 12 -R o/r|pr reopen 12 -R o/r|pr reopen 12 -R o/r" && /closed but could not be reopened: reopen it by hand/.test(r2), { calls: r1.calls, r2 });

// command: whole-argument placeholders only, env vars, no shell, .bat refused, missing command refused
const argv = commandArgv(["node", "x.mjs", "{branch}", "--pr={pr}", "{pr}"], V);
check("8 command: a placeholder is filled only as a whole argument", argv.join("\n") === ["node", "x.mjs", V.branch, "--pr={pr}", "12"].join("\n") && commandArgv("node x.mjs", V) === null && commandArgv([], V) === null, argv);
const logs = [];
startCi({ method: "command", command: [process.execPath, "-e", "console.log(JSON.stringify([process.argv[1], process.env.PITWALL_PR, process.env.PITWALL_BRANCH]))", "{branch}"], ...V }, { gh: fake().gh, log: (l) => logs.push(l) });
const ran = JSON.parse(logs[0].replace(/^ {2}command: /, ""));
check("9 command runs with no shell: the branch arrives as one literal argument and in PITWALL_BRANCH", ran[0] === V.branch && ran[1] === "12" && ran[2] === V.branch, logs);
const failed = throws(() => startCi({ method: "command", command: [process.execPath, "-e", "process.exit(3)"], ...V }, { gh: fake().gh }));
const none = throws(() => startCi({ method: "command", ...V }, { gh: fake().gh }));
const slow = throws(() => startCi({ method: "command", command: [process.execPath, "-e", "setTimeout(()=>{}, 20000)"], commandTimeoutSec: 5, ...V }, { gh: fake().gh }));
check("10 command: exit code, missing command and timeout each give a plain error", /exit 3/.test(failed) && /no command set in the config file/.test(none) && /longer than 5 s/.test(slow), { failed, none, slow });
check("11 commandText shows the list, quoting arguments with spaces", commandText(["node", "C:/a b/x.mjs", "{pr}"]) === 'node "C:/a b/x.mjs" {pr}');

// the catalog rows
const rows = ciRows({ keys: { method: "m", comment: "c", workflow: "w", url: "u", command: "x", wait: "t" }, section: "CI", setIn: "config.json" });
check("12 ciRows: dropdown, one row per method's field, the command readOnly with where to set it", rows[0].dropdown && rows.find((r) => r.key === "x").readOnly && rows.find((r) => r.key === "x").setIn === "config.json" && rows.slice(1).every((r) => r.showWhen?.key === "m"));

// the panel server refuses to set a command, from any brain (demo mode on a spare port)
const PORT = 47000 + Math.floor(Math.random() * 800);
const srv = spawn(process.execPath, [join(HERE, "..", "server", "server.mjs"), "--demo", "--port", String(PORT)], { stdio: "ignore", windowsHide: true });
const post = (verb, args) => fetch(`http://127.0.0.1:${PORT}/api/do`, { method: "POST", headers: { "content-type": "application/json", origin: `http://127.0.0.1:${PORT}` }, body: JSON.stringify({ verb, args }) }).then((r) => r.status);
let up = false;
for (let i = 0; i < 40 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${PORT}/api/state`)).ok; } catch { await new Promise((r) => setTimeout(r, 250)); } }
const st = up ? [await post("set", ["rule.builder.ciCommand", "calc.exe"]), await post("set", ["rule.anything.runCommand", "calc.exe"]), await post("set", ["rule.builder.ciTrigger", "empty"])] : [];
const otherSettings = up ? await Promise.all(["rule.route.otherBuilder.command", "route.otherBuilder.command", "rule.route.otherBuilder.timeoutSeconds", "rule.route.otherBuilder", "rule.builder.otherBuilder.enabled"].map((k) => post("set", [k, "true"]))) : [];
const envUrl = up ? [await post("set", ["rule.builder.ci.trigger.url", "https://ci.example.com/x?t={env:PITWALL_CI_TOKEN}"]), await post("set", ["rule.builder.ci.trigger.url", "https://ci.example.com/x?b={branch}"])] : [];
const risky = up ? [await post("set", ["rule.reviewer.post", "true"]), await post("set", ["rule.builder.merge.whenHeld", "ai"]), await post("set", ["rule.builder.ci.trigger.method", "command"]),
  await post("set", ["rule.reviewer.post", "true", "confirmed"]), await post("set", ["rule.reviewer.post", "false"]), await post("set", ["rule.builder.merge.whenHeld", "hold"]), await post("set", ["rule.reviewer.post", "true", "yes"])] : [];
srv.kill(); await new Promise((r) => (srv.exitCode != null ? r() : srv.once("exit", r)));
check("13 the server refuses set on any key ending in command (the demo command row and any other); a normal set passes", st.join() === "400,400,200", { up, st });
check("14 the server refuses all other-builder executable config paths", otherSettings.length === 5 && otherSettings.every((s) => s === 400), otherSettings);

check("15 the panel can't set a value that reads this PC's environment ({env:...}); a plain URL passes", envUrl.join() === "400,200", envUrl);
check("16 turning a risky switch on needs the confirm flag; off and confirmed pass; a wrong flag is refused", risky.join() === "400,400,400,200,200,200,400", risky);

for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : ` got ${JSON.stringify(c.got)}`}`);
const bad = checks.filter((c) => !c.ok).length;
console.log(`${checks.length - bad}/${checks.length} passed`);
process.exitCode = bad ? 1 : 0;
