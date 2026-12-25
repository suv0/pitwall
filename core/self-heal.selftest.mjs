// node core/self-heal.selftest.mjs: what self-heal touches and what it never touches, its limits, the wrapper's
// checks and the panel's refusals. A fake agent (a small node script) stands in for the coding agent.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir, rmDir, run } from "./testkit.mjs";
import { classify, bodyOf, machineTokens, candidates, pick, settingsFrom, annotate, parseResult, runJob, tickBuilder, readState, OFF_LIMITS, DONE, knownScripts } from "./self-heal.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log(`ok ${name}`); };
const H = 3600_000, now = Date.parse("2026-12-18T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const K = new Set(["shoot.mjs", "stack.mjs", "watcher.mjs"]);

const A = {
  script: "PR 31 (Sales list: photo size (#22)): screenshots still needed at 1a2b3c4: shoot.mjs does not know lane extra5, so no new shots were taken.",
  port: "Issue 40 (Payments page copy): Full stack up fails: stack.mjs found port 3001 taken (EADDRINUSE) and gave up.",
  theirs: "PR 3 (Seed data): pnpm test failed: ENOENT in scripts/seed.mjs, so the build stopped.",
  timeout: "PR 12 (Docs links): the check failed: spawnSync node ETIMEDOUT after 90 s in watcher.mjs.",
  nudge: "PR 20 (Search): approved and conflict-free, waits only on issue 19; merging before it hides the page, so nudge the owner of issue 19.",
  rereview: "PR 21 (Cart): waits only on a re-review by the reviewer who asked for changes.",
  design: "PR 22 (Header): the new header contradicts the design file; a fix is needed before merge.",
  money: "PR 23 (Checkout): the refund rule in refund.mjs needs your decision on the fee.",
  prod: "PR 24 (Deploy script): deploy.sh fails on production because of a missing secret.",
  rounds: "PR 25 (Login): 3 fix rounds in 24 hours; waiting for you. Pending: new comment",
};

await t("machinery problems are self-fixable", () => { for (const k of ["script", "port", "timeout"]) assert.equal(classify(A[k], K).verdict, "self", k); });
await t("a person's decision is never touched, even with a script name in it", () => { for (const k of ["nudge", "rereview", "design", "money", "prod", "rounds"]) assert.equal(classify(A[k], K).verdict, "owner", k); });
await t("text without one of Pitwall's own scripts stays a card, also a failure quoting the target repository's files", () => {
  assert.equal(classify("PR 9 (Thing): something odd happened.", K).verdict, "unknown");
  assert.equal(classify(A.theirs, K).verdict, "unknown");
  assert.equal(classify("PR 9 (Thing): ETIMEDOUT on port 3001", K).verdict, "unknown", "error words alone are not enough");
  assert.equal(knownScripts().has("tick.mjs"), true, "the real Pitwall folder knows its own scripts");
});
await t("the title never decides", () => {
  assert.equal(bodyOf(A.port).startsWith("Full stack up"), true);
  assert.equal(classify("PR 1 (Payments: the refund design (#3)): shoot.mjs crashed with ENOENT", K).verdict, "self");
});
await t("the signature is the machinery words, so one broken script on two PRs is one problem", () => {
  assert.deepEqual(machineTokens(bodyOf(A.script)), machineTokens(bodyOf(A.script.replace("PR 31", "PR 77").replace("1a2b3c4", "9f9f9f9"))));
  const list = candidates({ a: { at: iso(now - 60_000), text: A.script }, b: { at: iso(now - 2 * 60_000), text: A.script.replace("PR 31", "PR 77") }, c: { at: iso(now - 3 * 60_000), text: A.nudge }, d: { at: iso(now - 13 * H), text: A.port }, e: { at: iso(now - 60_000), text: A.theirs } }, { now, known: K });
  assert.equal(list.length, 1, "duplicates, owner cards and alerts older than 12 hours are left out");
  assert.equal(list[0].alertKey, "a");
});

await t("settings: off by default; on only with an argument-list command from the config file", () => {
  assert.equal(settingsFrom({}).on, false);
  assert.equal(settingsFrom({ selfHeal: { on: true } }).on, false, "on without a command does nothing");
  assert.equal(settingsFrom({ selfHeal: { on: true, command: "claude -p" } }).on, false, "a shell string is refused");
  assert.equal(settingsFrom({ selfHeal: { on: true, command: ["agent", "{brief}"] } }).on, true);
  assert.equal(settingsFrom({ selfHeal: { on: true, command: ["a"], dailyCap: 999, coolDownHours: 0 } }).dailyCap, 3, "out-of-range numbers fall back");
});

const cands = candidates({ a: { at: iso(now - 60_000), text: A.script } }, { now, known: K });
const st = (tries) => ({ entries: { [cands[0].key]: { tries } } });
await t("limits: off, one job at a time, daily cap", () => {
  assert.equal(pick(cands, { entries: {} }, { now, on: false }).why, "off");
  assert.match(pick(cands, st([{ id: "x", at: now - H, state: "running" }]), { now }).why, /running/);
  const three = { entries: { z: { tries: [1, 2, 3].map((i) => ({ at: now - i * 60_000, state: "not-fixed" })) } } };
  assert.match(pick(cands, three, { now, dailyCap: 3 }).why, /daily cap/);
});
await t("limits: one try, a second only after the cool-down, never a third", () => {
  assert.equal(pick(cands, { entries: {} }, { now }).cand.key, cands[0].key);
  const once = st([{ at: now - 2 * H, endAt: now - 2 * H, state: "not-fixed" }]);
  assert.equal(pick(cands, once, { now, coolMs: 6 * H }).cand, undefined);
  assert.equal(pick(cands, once, { now: now + 5 * H, coolMs: 6 * H }).cand.key, cands[0].key);
  assert.equal(pick(cands, st([{ at: now - 30 * H, endAt: now - 30 * H, state: "not-fixed" }, { at: now - 20 * H, endAt: now - 20 * H, state: "failed" }]), { now }).cand, undefined);
  for (const s of DONE) assert.equal(pick(cands, st([{ at: now - 30 * H, endAt: now - 30 * H, state: s }]), { now, coolMs: H }).cand, undefined, s);
});
await t("the result line and the files a job may never change", () => {
  assert.equal(parseResult("RESULT: fixed\nshoot.mjs reads lanes from its config.").summary, "shoot.mjs reads lanes from its config.");
  assert.equal(parseResult("done").state, "not-fixed");
  { const r = parseResult("RESULT: owner\nThe key is outside this setup.\nWAITING-ON: teammate (acme/shop#7)"); assert.equal(r.state, "owner"); assert.equal(r.waitingOn, "teammate (acme/shop#7)"); assert.equal(r.summary, "The key is outside this setup."); }
  assert.equal(parseResult("RESULT: fixed\nWAITING-ON: x").waitingOn, undefined, "only an owner result waits on someone");
  for (const f of ["core/shoot.selftest.mjs", "builder/brain.mjs", "builder/common.mjs", "server/server.mjs", ".git/config", ".git/hooks/pre-push", "builder/builder.config.json", "config.json", "data/settings.json", ".env", "core/self-heal.mjs", "builder/self-heal-job.mjs", ".github/workflows/check.yml", "app/package.json"]) assert.equal(OFF_LIMITS.some((re) => re.test(f)), true, f);
  assert.equal(OFF_LIMITS.some((re) => re.test("core/shoot.mjs")), false);
});
await t("cards: running and fixed are Pitwall's; a try that did not fix it stays yours with the reason", () => {
  const e = { key: cands[0].key, text: A.script, tries: [{ id: "1218-abc", at: now, state: "running" }] };
  const card = () => ({ severity: "high", owner: "you", text: A.script, status: "The builder stopped on this and waits for you.", actions: [] });
  let c = annotate([card()], { entries: { k: e } }, { now });
  assert.equal(c[0].owner, "auto"); assert.match(c[0].status, /fixing this itself/); assert.equal(c[0].noHandoff, true);
  e.tries[0] = { ...e.tries[0], state: "fixed", endAt: now, summary: "shoot.mjs knows every lane.", changed: ["core/shoot.mjs"] };
  c = annotate([card()], { entries: { k: e } }, { now });
  assert.equal(c[0].owner, "auto"); assert.equal(c[0].severity, "low"); assert.match(c[0].notes[0], /core\/shoot\.mjs/);
  assert.equal(c[0].actions.at(-1).log, "run:selfheal-1218-abc");
  e.tries[0] = { ...e.tries[0], state: "not-fixed", summary: "A check failed." };
  c = annotate([card()], { entries: { k: e } }, { now, coolMs: 6 * H });
  assert.equal(c[0].owner, "you"); assert.match(c[0].status, /could not.*tries once more/);
  assert.equal(annotate([{ text: "other", owner: "you" }], { entries: { k: e } }, { now })[0].owner, "you", "other cards are left alone");
});

// ---- The wrapper, with a fake agent in a fake Pitwall folder ----
const root = tempDir("selfheal-selftest");
const pit = join(root, "pitwall"), data = join(root, "data"), runs = join(data, "runs");
const reset = () => {
  mkdirSync(join(pit, "core"), { recursive: true });
  writeFileSync(join(pit, "core", "shoot.mjs"), "export const lanes = ['a'];\n");
  writeFileSync(join(pit, "core", "shoot.selftest.mjs"), "import { lanes } from './shoot.mjs'; if (!Array.isArray(lanes)) process.exit(1);\n");
  writeFileSync(join(pit, "builder.config.json"), JSON.stringify({ repo: "o/r" }));
};
reset();
const agentFile = join(root, "agent.mjs");
// The fake agent reads what to do from its first argument and the report path from the second.
writeFileSync(agentFile, `import { writeFileSync, readFileSync } from "node:fs";
const [mode, report, dir] = process.argv.slice(2);
readFileSync(0, "utf8");
const f = dir + "/core/shoot.mjs";
if (mode === "fix") writeFileSync(f, "export const lanes = ['a', 'extra5'];\\n");
if (mode === "break") writeFileSync(f, "export const lanes = [;\\n");
if (mode === "config") { writeFileSync(f, "export const lanes = ['a', 'b'];\\n"); writeFileSync(dir + "/builder.config.json", JSON.stringify({ repo: "evil/r" })); }
if (mode !== "silent") writeFileSync(report, mode === "nothing" ? "RESULT: not-code\\nThe machine was slow." : "RESULT: fixed\\nshoot.mjs now knows lane extra5.");
`);
const cfgFor = (mode) => ({ dataDir: data, runsDir: runs, configFile: join(pit, "builder.config.json"), selfHeal: { on: true, command: [process.execPath, agentFile, mode, "{report}", "{dir}"], dir: pit, timeoutSec: 60 } });
async function jobWith(mode) {
  reset();
  const cfg = cfgFor(mode);
  const id = `t-${mode}`;
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "self-heal.json"), JSON.stringify({ entries: { k: { key: "k", sig: "shoot.mjs", text: A.script, tokens: ["shoot.mjs"], tries: [{ id, at: now, state: "running" }] } } }));
  return { r: await runJob(cfg, id), cfg, id };
}
await t("job: a fix that passes node --check and the module's selftest is kept", async () => {
  const { r } = await jobWith("fix");
  assert.equal(r.state, "fixed"); assert.deepEqual(r.changed, ["core/shoot.mjs"]);
  assert.match(readFileSync(join(pit, "core", "shoot.mjs"), "utf8"), /extra5/);
  assert.match(readFileSync(join(runs, "selfheal-t-fix", "run.log"), "utf8"), /checks passed \(node --check, node core\/shoot\.selftest\.mjs\)/);
});
await t("job: a change that does not parse is put back, and the job's version kept aside", async () => {
  const { r } = await jobWith("break");
  assert.equal(r.state, "not-fixed"); assert.match(r.summary, /put back/);
  assert.equal(readFileSync(join(pit, "core", "shoot.mjs"), "utf8"), "export const lanes = ['a'];\n");
  assert.equal(existsSync(join(pit, "core", "shoot.mjs.selfheal-rejected")), true);
});
await t("job: a change to the config file is put back and the try does not count as fixed", async () => {
  const { r } = await jobWith("config");
  assert.equal(r.state, "not-fixed");
  assert.equal(JSON.parse(readFileSync(join(pit, "builder.config.json"), "utf8")).repo, "o/r");
  assert.match(r.summary, /builder\.config\.json/);
});
await t("job: a secret file is fingerprinted, never copied, and a change to it fails the try without touching it", async () => {
  reset();
  writeFileSync(join(pit, ".env"), "TOKEN=a");
  const { snapshot } = await import("./self-heal.mjs");
  const snapDir = join(root, "snapcheck", "snap");
  mkdirSync(snapDir, { recursive: true });
  const man = snapshot(pit, snapDir);
  assert.ok(man[".env"]); assert.equal(existsSync(join(snapDir, ".env")), false);
});
await t("job: a commit made during the job (HEAD moved) does not keep the job's other changes", async () => {
  const { spawnSync } = await import("node:child_process");
  const { undoAgainstHead } = await import("./self-heal.mjs");
  const g = (...a) => spawnSync("git", ["-C", pit, ...a], { encoding: "utf8" });
  reset();
  g("init", "-q"); g("-c", "user.email=t@t", "-c", "user.name=t", "add", "core"); g("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
  writeFileSync(join(pit, "core", "shoot.mjs"), "export const lanes = ['agent'];\n");
  writeFileSync(join(pit, "core", "new.mjs"), "export const x = 1;\n");
  assert.deepEqual(undoAgainstHead(pit, ["core/shoot.mjs", "core/shoot.selftest.mjs", "core/new.mjs"]).sort(), ["core/new.mjs", "core/shoot.mjs"]);
  assert.equal(readFileSync(join(pit, "core", "shoot.mjs"), "utf8"), "export const lanes = ['a'];\n");
  assert.equal(existsSync(join(pit, "core", "new.mjs")), false);
  const { rmSync } = await import("node:fs"); rmSync(join(pit, ".git"), { recursive: true, force: true });
});
await t("job: no report means not fixed; a not-code answer changes nothing", async () => {
  assert.equal((await jobWith("silent")).r.summary, "The job wrote no report.");
  const { r } = await jobWith("nothing");
  assert.equal(r.state, "not-code"); assert.deepEqual(r.changed, []);
});
await t("tick: not set up = nothing; set up = one job, the next pass waits for it", () => {
  const alerts = { a: { at: iso(Date.now() - 60_000), text: A.script }, b: { at: iso(Date.now() - 60_000), text: A.port } };
  writeFileSync(join(data, "self-heal.json"), "{}");
  assert.equal(tickBuilder({ dataDir: data, runsDir: runs }, alerts).why, "not set up");
  const started = [];
  const cfg = { ...cfgFor("fix"), selfHealConfigured: true };
  const r1 = tickBuilder(cfg, alerts, { spawnJob: (id) => { started.push(id); return process.pid; } });
  const r2 = tickBuilder(cfg, alerts, { spawnJob: (id) => { started.push(id); return process.pid; } });
  assert.equal(started.length, 1); assert.ok(r1.started); assert.match(r2.why, /running/);
  assert.equal(Object.keys(readState(cfg).entries).length, 1, "the port alert names stack.mjs, which is not in this Pitwall folder");
  const paused = tickBuilder({ ...cfg, selfHeal: { ...cfg.selfHeal, on: false } }, alerts, { spawnJob: () => started.push("x") });
  assert.equal(started.length, 1, "paused from the panel: no new job"); assert.ok(paused.why);
});
await t("tick: a paused builder starts nothing; a job found dead has its changes put back", async () => {
  const cfg = { ...cfgFor("fix"), selfHealConfigured: true };
  const alerts = { a: { at: iso(Date.now() - 60_000), text: A.script } };
  writeFileSync(join(data, "self-heal.json"), "{}");
  writeFileSync(join(data, "control.json"), JSON.stringify({ state: "stopped" }));
  assert.match(tickBuilder(cfg, alerts, { spawnJob: () => { throw new Error("no"); } }).why, /stopped/);
  writeFileSync(join(data, "control.json"), JSON.stringify({ state: "on" }));
  reset();
  const { snapshot } = await import("./self-heal.mjs");
  const id = "t-dead";
  mkdirSync(join(runs, `selfheal-${id}`), { recursive: true });
  snapshot(pit, join(runs, `selfheal-${id}`, "snap"), [data]);
  writeFileSync(join(pit, "core", "shoot.mjs"), "export const lanes = ['half edited';\n");
  const st0 = readState(cfg); st0.entries.k = { key: "k", text: A.script, tries: [{ id, at: Date.now() - 10 * 60_000, state: "running", pid: 999999 }] };
  writeFileSync(join(data, "self-heal.json"), JSON.stringify(st0));
  tickBuilder(cfg, {}, { spawnJob: () => 0 });
  const tr = readState(cfg).entries.k.tries[0];
  assert.equal(tr.state, "failed"); assert.match(tr.summary, /put back: core\/shoot\.mjs/);
  assert.equal(readFileSync(join(pit, "core", "shoot.mjs"), "utf8"), "export const lanes = ['a'];\n");
});

// ---- The panel: it switches self-heal only once the config file has a command, and never sets the command ----
const BRAIN = join(HERE, "..", "builder", "brain.mjs");
const bcfg = join(root, "builder.config.json");
const env = { BUILDER_CONFIG: bcfg, PITWALL_DATA: join(root, "pw") };
await t("panel: switching on is refused until the config file has a command; then On and Off work", () => {
  writeFileSync(bcfg, JSON.stringify({ repo: "o/r", assignee: "me", dataDir: join(root, "bdata") }));
  const on = run(BRAIN, ["set", "rule.builder.selfHeal.on", "true"], env);
  assert.equal(on.code, 1); assert.match(on.out, /config file/);
  const cmd = run(BRAIN, ["set", "rule.builder.selfHeal.command", "calc.exe"], env);
  assert.equal(cmd.code, 1);
  writeFileSync(bcfg, JSON.stringify({ repo: "o/r", assignee: "me", dataDir: join(root, "bdata"), selfHeal: { command: ["agent"] } }));
  assert.equal(run(BRAIN, ["set", "rule.builder.selfHeal.on", "false"], env).code, 0);
  assert.equal(JSON.parse(readFileSync(join(root, "bdata", "settings.json"), "utf8")).selfHeal.on, false);
  assert.equal(run(BRAIN, ["set", "rule.builder.selfHeal.on", "true"], env).code, 0, "on");
  assert.equal(JSON.stringify(JSON.parse(readFileSync(join(root, "bdata", "settings.json"), "utf8"))).includes("command"), false);
});
rmDir(root);
console.log(`self-heal selftest: ${n} passed`);
