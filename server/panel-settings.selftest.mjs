// Switches kept in config files, set from the Settings page: the panel server's own rows and the starter brains' rows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { ROWS, makePanelSettings, ownsKey } from "./panel-settings.mjs";
import { makeKeepAlive } from "./keepalive.mjs";
import { makeNotion } from "./notion.mjs";
import { REPO_RE, checkValue } from "../core/settings-rows.mjs";
import { RISKY_KEYS, forgetRisky, loadConfig } from "../builder/common.mjs";
import { decisionsOn } from "../builder/decisions.mjs";
import { loadConfig as loadReviewer } from "../reviewer/common.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), root = mkdtempSync(join(tmpdir(), "pw-switches-"));
process.on("exit", () => { try { rmSync(root, { recursive: true, force: true }); } catch {} });
const json = (f) => JSON.parse(readFileSync(f, "utf8"));
let n = 0;
const TOKEN = join(root, "token.txt"); writeFileSync(TOKEN, "made-up");
const ID = "a".repeat(32), view = (v) => ({ view: `view://${v}` });
const FULL = () => ({ brain: ["node", "x.mjs"], somethingNew: { kept: [1, 2] }, keepAlive: { heartbeat: "beat.json", start: ["node", "watch.mjs"] }, dockerEngine: { doctor: { command: ["agent"] } }, cleanup: { protect: ["my-words"] },
  notion: { owner: { notionUser: `user://${ID}`, github: "alice" }, repos: ["example/project"], requests: view("a"), plan: view("b"), releases: view("c"), sync: { dataSource: `collection://${ID}`, tokenFile: TOKEN, mergeUpdates: { since: "2026-12-19T00:00:00Z" } } } });
function setup(config, opts = {}) {
  const file = join(root, `config-${++n}.json`);
  if (config !== null) writeFileSync(file, typeof config === "string" ? config : JSON.stringify(config));
  const cfg = config && typeof config === "object" ? structuredClone(config) : {}, changed = [];
  return { file, cfg, changed, s: makePanelSettings({ cfg, file, onChange: (x) => changed.push(x), ...opts }) };
}
const rowOf = (s, key) => s.rules(null).catalog.find((r) => r.key === key), val = (s, key) => s.rules(null).values[key];
const dig = (o, key) => key.split(".").slice(1).reduce((x, k) => x?.[k], o);

test("every row saves its value in config.json, the running config follows, and unknown keys stay", () => {
  for (const r of ROWS) {
    const { s, file, cfg, changed } = setup(FULL());
    const v = r.type === "bool" ? !val(s, r.key) : r.default === r.min ? r.max : r.min;
    const risky = r.confirm && v === true;
    if (risky) { const no = s.set([`rule.${r.key}`, String(v)]); assert.equal(no.ok, false, r.key); assert.match(no.output, /confirm step/); assert.deepEqual(json(file), FULL()); }
    const yes = s.set([`rule.${r.key}`, String(v), ...(risky ? ["confirmed"] : [])]);
    assert.equal(yes.ok, true, `${r.key}: ${yes.output}`);
    assert.strictEqual(dig(json(file), r.key), v); assert.strictEqual(dig(cfg, r.key), v); assert.strictEqual(val(s, r.key), v, r.key);
    assert.deepEqual(changed, [r.key.split(".")[1]]);
    const now = json(file);
    assert.deepEqual(now.somethingNew, FULL().somethingNew); assert.deepEqual(now.brain, FULL().brain); assert.deepEqual(now.cleanup.protect, ["my-words"]); assert.equal(now.notion.sync.tokenFile, TOKEN);
  }
  assert.ok(!readdirSync(root).some((f) => f.endsWith(".tmp")));
});
test("the shipped defaults are what the features do today with an empty config", () => {
  const { values } = setup({}).s.rules(null);
  for (const k of ["keepAlive.on", "dockerEngine.on", "dockerEngine.doctor.on", "dockerPorts.on", "cleanup.on", "notion.on", "notion.sync.on"]) assert.equal(values[`panel.${k}`], false, k);
  for (const k of ["priority.raise", "dockerEngine.recover", "dockerPorts.heal", "cleanup.live", "cleanup.askModel"]) assert.equal(values[`panel.${k}`], true, k);
});
test("a bad value, a third word or an unknown key is refused and nothing is written", () => {
  const { s, file } = setup(FULL());
  for (const args of [["rule.panel.cleanup.on", "yes"], ["rule.panel.cleanup.on", ""], ["rule.panel.cleanup.busyPercent", "29"], ["rule.panel.cleanup.busyPercent", "101"], ["rule.panel.cleanup.busyPercent", "50.5"], ["rule.panel.cleanup.busyPercent", " "],
    ["rule.panel.cleanup.on", "true", "sure"], ["rule.panel.cleanup.on", "true", "confirmed", "x"], ["rule.panel.cleanup.nothing", "true"], ["rule.panel.__proto__.on", "true"], ["rule.panel", "true"], ["panel.cleanup.on", "false"]]) assert.equal(s.set(args).ok, false, args.join(" "));
  assert.deepEqual(json(file), FULL());
});
const LOCAL_ONLY = ["keepAlive.start", "keepAlive.heartbeat", "dockerEngine.doctor.command", "cleanup.protect", "cleanup.model", "cleanup.stateFiles", "priority.lower", "notion.command", "notion.configDir", "notion.write", "notion.writeWithoutAsking",
  "notion.sync.write", "notion.sync.ask", "notion.sync.tokenFile", "notion.sync.tokenEnv", "phone.tailscaleIp", "phone.ownerLogin", "paths.builder", "brain", "preload", "keeperTask", "setKeys", "ui.links.pr", "port"];
test("the page can never set a command, a path, a token, an address, phone access or a write without asking", () => {
  const { s, file } = setup(FULL());
  for (const k of LOCAL_ONLY) for (const v of ["calc.exe", "true", "false", "C:/x"]) assert.equal(s.set([`rule.panel.${k}`, v, "confirmed"]).ok, false, k);
  assert.deepEqual(json(file), FULL());
  assert.ok(ROWS.every((r) => ["bool", "num"].includes(r.type)), "only On/Off and numbers");
});
test("a switch that needs a local value says which key, stays off, and works once the file has it", () => {
  const { s, file } = setup({ dockerEngine: { on: true } });
  for (const [k, words] of [["dockerEngine.doctor.on", /dockerEngine\.doctor\.command\) in config\.json first/], ["keepAlive.on", /keepAlive\.heartbeat, keepAlive\.start/], ["notion.on", /notion\.requests\.view, notion\.plan\.view, notion\.releases\.view/], ["notion.sync.on", /notion\.sync\.dataSource, notion\.owner\.notionUser, notion\.owner\.github, notion\.repos, notion\.sync\.tokenFile/]]) {
    assert.match(rowOf(s, `panel.${k}`).needs, words); assert.equal(val(s, `panel.${k}`), false);
    const r = s.set([`rule.panel.${k}`, "true", "confirmed"]); assert.equal(r.ok, false); assert.match(r.output, /needs/);
  }
  writeFileSync(file, JSON.stringify({ dockerEngine: { on: true, doctor: { command: ["agent"] } } }));
  assert.equal(rowOf(s, "panel.dockerEngine.doctor.on").needs, undefined);
  assert.equal(s.set(["rule.panel.dockerEngine.doctor.on", "true", "confirmed"]).ok, true);
  assert.deepEqual(json(file).dockerEngine.doctor, { command: ["agent"], on: true });
});
test("Notion cannot be turned on from the page while the file allows writes without asking; off always works", () => {
  const c = FULL(); Object.assign(c.notion, { write: true, writeWithoutAsking: true }); Object.assign(c.notion.sync, { write: true, ask: false });
  const { s, file } = setup(c);
  for (const [k, words] of [["notion.on", /writeWithoutAsking/], ["notion.sync.on", /notion\.sync\.ask/]]) {
    assert.match(rowOf(s, `panel.${k}`).needs, words); assert.equal(s.set([`rule.panel.${k}`, "true", "confirmed"]).ok, false);
  }
  c.notion.on = c.notion.sync.on = true; writeFileSync(file, JSON.stringify(c));
  assert.equal(val(s, "panel.notion.on"), true); assert.equal(s.set(["rule.panel.notion.on", "false"]).ok, true); assert.equal(s.set(["rule.panel.notion.sync.on", "false"]).ok, true);
  assert.equal(json(file).notion.on, false); assert.equal(s.set(["rule.panel.notion.on", "true"]).ok, false);
});
test("a config.json that is not valid JSON is never written over; a missing one is made", () => {
  const { s, file } = setup("{ \"brain\": [");
  const r = s.set(["rule.panel.cleanup.on", "true", "confirmed"]);
  assert.equal(r.ok, false); assert.match(r.output, /not valid JSON/); assert.equal(readFileSync(file, "utf8"), "{ \"brain\": [");
  const odd = setup({ cleanup: "yes" }); assert.equal(odd.s.set(["rule.panel.cleanup.on", "true", "confirmed"]).ok, false); assert.deepEqual(json(odd.file), { cleanup: "yes" });
  const none = setup(null); assert.equal(none.s.set(["rule.panel.cleanup.on", "true", "confirmed"]).ok, true); assert.deepEqual(json(none.file), { cleanup: { on: true } });
});
test("Reset all takes the panel's keys out, keeps the rest and a copy", () => {
  const { s, file } = setup({ ...FULL(), dockerPorts: { on: true, heal: false } });
  const r = s.defaults(); assert.equal(r.ok, true); assert.match(r.output, /2 panel settings back to default/);
  assert.deepEqual(json(file), { ...FULL(), dockerPorts: {} });
  const copy = readdirSync(root).find((f) => f.startsWith(`config-${n}.json.bak-`)); assert.equal(json(join(root, copy)).dockerPorts.on, true);
  assert.equal(s.defaults().output, "");
});
test("a saved switch that cannot work yet is still named for Reset all, which removes it", () => {
  const { s, file } = setup({ dockerEngine: { doctor: { on: true } } });
  assert.equal(val(s, "panel.dockerEngine.doctor.on"), false); assert.equal(rowOf(s, "panel.dockerEngine.doctor.on").saved, true); assert.equal(rowOf(s, "panel.keepAlive.on").saved, undefined);
  assert.match(s.defaults().output, /1 panel setting back to default: Ask an agent/); assert.deepEqual(json(file), { dockerEngine: { doctor: {} } });
});
test("the cleanup confirm says a model may judge a program and have it stopped", () => {
  assert.match(ROWS.find((r) => r.key === "panel.cleanup.on").confirm, /model also reads the name and command line .* stops it if the model judges it safe/);
});
test("the brain's rows stay and come first; it cannot use the panel's keys", () => {
  const r = setup({}).s.rules({ reset: true, catalog: [{ key: "a.b", type: "bool" }, { key: "panel.cleanup.on", type: "text" }], values: { "a.b": true } });
  assert.equal(r.reset, true); assert.equal(r.catalog[0].key, "a.b"); assert.equal(r.catalog.filter((x) => x.key === "panel.cleanup.on").length, 1); assert.equal(r.values["a.b"], true); assert.equal(r.values["panel.cleanup.on"], false);
  assert.ok(ownsKey("rule.panel.cleanup.on") && ownsKey("rule.panel") && !ownsKey("rule.panels.x") && !ownsKey("rule.builder.panel.on"));
  assert.doesNotThrow(() => JSON.stringify(r)); assert.ok(!r.catalog.some((x) => typeof x.needs === "function" || "read" in x));
});
test("keep-alive and Notion follow the switch without a restart; Start still works while keep-alive is off", () => {
  const { s, cfg } = setup({ keepAlive: { heartbeat: join(root, "none"), start: ["node", "w.mjs"] } }), runs = [];
  const k = makeKeepAlive(cfg, { run: (c) => runs.push(c), alive: () => false });
  assert.equal(s.set(["rule.panel.keepAlive.on", "false"]).ok, true);
  assert.equal(k.settings.on, false); assert.equal(k.settings.ready, true); assert.equal(k.tick().why, "switched off"); assert.equal(k.tick({ force: true }).go, true); assert.equal(runs.length, 1);
  const c = FULL(), nt = makeNotion({ cfg: c, dataDir: root, run: async () => ({ ok: false }) });
  assert.equal(nt.settings.on, false); assert.equal(nt.view({}), null); c.notion.on = true; nt.reload(); assert.equal(nt.settings.on, true); assert.equal(nt.view({}).on, true);
});
test("in the demo a change stays in memory", () => {
  const cfg = {}, s = makePanelSettings({ cfg }); const before = readdirSync(root);
  assert.equal(s.set(["rule.panel.cleanup.on", "true", "confirmed"]).ok, true); assert.equal(cfg.cleanup.on, true); s.defaults(); assert.equal(cfg.cleanup.on, undefined); assert.deepEqual(readdirSync(root), before);
});
test("a repository is owner/name and nothing else", () => {
  for (const ok of ["example/project", "a/b", "example/.github".replace(".", "_"), "ex-ample/my.docs_2"]) assert.ok(REPO_RE.test(ok), ok);
  for (const no of ["project", "example/", "/project", "../x", "example/..", "example/a..b", "example/project.", "example/a/b", "example/a?x=1", "https://example.com/x", "C:/x", "-x/y", "example/a b", "example/project\n"]) assert.ok(!REPO_RE.test(no), JSON.stringify(no));
  assert.equal(checkValue({ key: "k", type: "text", textKind: "repo" }, "none"), "");
});

const run = (script, args, env) => { const r = spawnSync(process.execPath, [join(HERE, "..", script), ...args], { encoding: "utf8", env: { ...process.env, ...env } }); return { code: r.status, out: `${r.stdout}${r.stderr}` }; };
const B = join(root, "builder.config.json"), R = join(root, "reviewer.config.json"), bData = join(root, "b"), rData = join(root, "r"), env = { BUILDER_CONFIG: B, REVIEWER_CONFIG: R, PITWALL_DATA: join(root, "pw"), PITWALL_ROUTE_CONFIG: "" };
const bBase = { repo: "example/project", assignee: "alice", dataDir: bData }, bFull = { ...bBase, selfHeal: { command: ["agent"] }, parallel: { mergeLane: { checkout: join(root, "lane") } }, board: { owner: "example", number: 4 }, decisions: { command: ["agent"] } };
const bSet = (k, v) => run("builder/brain.mjs", ["set", `rule.builder.${k}`, v], env), bRules = () => JSON.parse(run("builder/brain.mjs", ["--json"], env).out).rules;
const bCfg = () => { process.env.BUILDER_CONFIG = B; return loadConfig(); };
const SWITCHES = ["merge.enabled", "stuck.unstick", "fix.adoptOwnPrs", "decisions.on", "preCheck.enabled", "prSetup.on", "prSetup.reviewersOnDrafts", "router", "selfHeal.on", "board.on", "parallel.mergeLane"];
test("builder: each switch is off by default, saves, and the next check reads it; the config file is not touched", () => {
  writeFileSync(B, JSON.stringify(bFull));
  const before = readFileSync(B, "utf8"), v0 = bRules().values;
  for (const k of SWITCHES) assert.ok(!v0[`builder.${k}`], k);
  assert.equal(decisionsOn(bCfg()), false);
  for (const k of SWITCHES) { const r = bSet(k, "true"); assert.equal(r.code, 0, `${k}: ${r.out}`); assert.equal(bSet(k, "maybe").code, 1); }
  const v1 = bRules().values, c = bCfg();
  for (const k of SWITCHES) assert.equal(v1[`builder.${k}`], true, k);
  assert.ok(c.merge.enabled && c.stuck.unstick && c.fix.adoptOwnPrs && decisionsOn(c) && c.preCheck.enabled && c.prSetup.on && c.prSetup.reviewersOnDrafts && c.router && c.selfHeal.on && c.board.on && c.parallel.mergeLane.enabled);
  assert.equal(bSet("priority.askedFixesFirst", "false").code, 0); assert.equal(bCfg().priority.askedFixesFirst, false);
  assert.equal(bSet("merge.method", "rebase").code, 0); assert.equal(bCfg().merge.method, "rebase"); assert.equal(bSet("merge.method", "--admin").code, 1);
  assert.equal(bSet("docsFirst.repo", "example/docs").code, 0); assert.deepEqual(bCfg().docsFirst, { repo: "example/docs", base: "main" });
  for (const bad of ["https://example.com/x", "../docs", "example/project"]) assert.equal(bSet("docsFirst.repo", bad).code, 1, bad);
  assert.equal(bSet("docsFirst.repo", "none").code, 0); assert.equal(bCfg().docsFirst.repo, "");
  assert.equal(readFileSync(B, "utf8"), before);
  for (const k of SWITCHES) assert.equal(bSet(k, "false").code, 0, k);
  assert.equal(bCfg().merge.enabled, false); assert.equal(run("builder/brain.mjs", ["defaults"], env).code, 0);
});
test("builder: a switch that needs a local value is refused and says which key", () => {
  writeFileSync(B, JSON.stringify(bBase));
  const cat = bRules().catalog;
  for (const [k, words] of [["selfHeal.on", /selfHeal\.command/], ["parallel.mergeLane", /parallel\.mergeLane\.checkout/], ["board.on", /board\.owner, board\.number/], ["decisions.on", /decisions\.command/]]) {
    assert.match(cat.find((r) => r.key === `builder.${k}`).needs, words); const r = bSet(k, "true"); assert.equal(r.code, 1, k); assert.match(r.out, words);
  }
});
test("builder: a repository whose name says docs never gets merging from the page, not even from a saved settings.json", () => {
  for (const repo of ["example/docs", "example/project-docs", "example/Documentation"]) {
    writeFileSync(B, JSON.stringify({ ...bBase, repo })); writeFileSync(join(bData, "settings.json"), JSON.stringify({ merge: { enabled: true } }));
    assert.equal(bCfg().merge.enabled, false, repo); assert.match(bRules().catalog.find((r) => r.key === "builder.merge.enabled").needs, /name says this repository holds docs/); assert.equal(bSet("merge.enabled", "true").code, 1);
  }
  writeFileSync(join(bData, "settings.json"), "{}");
});
test("builder: a switch that needed a confirm does not follow to another repository, by hand or through Setup", () => {
  const file = join(bData, "settings.json"), on = (repo) => { writeFileSync(B, JSON.stringify({ ...bFull, repo })); const c = bCfg(); return [c.merge.enabled, c.stuck.unstick, c.selfHeal.on, c.board.on, c.merge.whenHeld]; };
  writeFileSync(file, "{}"); on("example/first");
  for (const [k, v] of [["merge.enabled", "true"], ["stuck.unstick", "true"], ["selfHeal.on", "true"], ["board.on", "true"], ["merge.whenHeld", "ai"], ["preCheck.enabled", "true"]]) assert.equal(bSet(k, v).code, 0, k);
  assert.deepEqual(on("Example/First"), [true, true, true, true, "ai"]);
  assert.deepEqual(on("example/second"), [false, false, false, false, "hold"]); assert.equal(bCfg().preCheck.enabled, true);
  assert.equal(bSet("stuck.unstick", "true").code, 0); assert.deepEqual(on("example/second"), [false, true, false, false, "hold"]); assert.equal(json(file).merge.enabled, undefined);
  assert.deepEqual(forgetRisky(bData), ["Unstick jobs"]); assert.deepEqual(on("example/second"), [false, false, false, false, "hold"]); assert.equal(json(file).preCheck.enabled, true);
  const cat = bRules().catalog; for (const r of cat.filter((x) => x.confirm)) assert.ok(RISKY_KEYS.includes(r.key.slice(8)), r.key);
});
test("builder: an old saved resume does not turn on what the file has off; older confirmed choices stay", () => {
  writeFileSync(B, JSON.stringify(bFull)); writeFileSync(join(bData, "settings.json"), JSON.stringify({ selfHeal: { on: true }, board: { on: true }, parallel: { mergeLane: true }, merge: { whenHeld: "ai", laterCommits: "check" } }));
  for (const change of [false, true]) { if (change) assert.equal(bSet("stuck.hours", "5").code, 0); const c = bCfg(); assert.deepEqual([c.selfHeal.on, c.board.on, c.parallel.mergeLane.enabled, c.merge.whenHeld, c.merge.laterCommits], [false, false, false, "ai", "check"]); }
  writeFileSync(join(bData, "settings.json"), "{}");
});
test("builder and reviewer refuse every command, path, person and token key", () => {
  writeFileSync(B, JSON.stringify(bFull)); writeFileSync(R, JSON.stringify({ repos: ["example/project"], trustedAuthors: ["bob"], dataDir: rData }));
  for (const k of ["selfHeal.command", "decisions.command", "decisions.readDirs", "decisions.askable", "ci.trigger.command", "parallel.checkouts", "parallel.mergeLane.checkout", "checkout", "claudeCommand", "claudeArgs", "allowedTools", "trustedAuthors", "preCheck.config", "prSetup.reviewers", "board.owner", "repo", "setupRoute", "dataDir"]) assert.equal(bSet(k, "x").code, 1, k);
  for (const k of ["claudeCommand", "codex.command", "checkouts", "trustedAuthors", "repos", "prmap.endpoint", "prmap.keyEnv", "dataDir", "setupRoute"]) assert.equal(run("reviewer/brain.mjs", ["set", `rule.reviewer.${k}`, "x"], env).code, 1, k);
});
test("reviewer: its switches save and the next check reads them", () => {
  const set = (k, v) => run("reviewer/brain.mjs", ["set", `rule.reviewer.${k}`, v], env).code;
  for (const k of ["statusComment", "startReaction", "router"]) { assert.equal(loadReviewer(R)[k], false, k); assert.equal(set(k, "true"), 0, k); assert.equal(loadReviewer(R)[k], true, k); }
  assert.equal(set("docsFirst.repo", "example/docs"), 0); assert.deepEqual(loadReviewer(R).docsFirst, { repo: "example/docs", base: "main" }); assert.equal(set("docsFirst.repo", "file:///x"), 1);
  assert.equal(set("prmap.weekCapUsd", "1.5"), 0); assert.equal(set("prmap.weekCapUsd", ""), 1);
});

test("server: a risky switch needs the confirm step, and a row that still needs something is refused", () => {
  const src = readFileSync(join(HERE, "server.mjs"), "utf8"), gate = src.slice(src.indexOf("const SET_KEYS ="), src.indexOf("// ---- logs:"));
  writeFileSync(B, JSON.stringify(bBase)); const rules = bRules();
  const argsFor = runInNewContext(`${gate}\nargsFor`, { CFG: { setKeys: [] }, DEMO: true, demo: {}, cache: { data: { rules } }, validateRoleSetting: () => {}, loadRouteConfig: () => ({}) });
  for (const k of ["merge.enabled", "stuck.unstick", "fix.adoptOwnPrs", "prSetup.on"]) { const a = [`rule.builder.${k}`, "true"]; assert.equal(argsFor("set", a), null, k); assert.deepEqual([...argsFor("set", [...a, "confirmed"])], a); assert.ok(argsFor("set", [a[0], "false"])); }
  for (const k of ["preCheck.enabled", "router"]) assert.ok(argsFor("set", [`rule.builder.${k}`, "true"]), k);
  assert.ok(argsFor("set", ["rule.builder.docsFirst.repo", "example/docs"]));
  for (const k of ["selfHeal.on", "board.on", "parallel.mergeLane", "decisions.on"]) assert.equal(argsFor("set", [`rule.builder.${k}`, "true", "confirmed"]), null, k);
  assert.equal(argsFor("set", ["rule.builder.selfHeal.command", "calc.exe"]), null);
});
test("demo server: the rows show, a change is kept in memory, and the data folder stays empty", async () => {
  const data = mkdtempSync(join(root, "demo-")), port = 47000 + Math.floor(Math.random() * 700);
  const child = spawn(process.execPath, [join(HERE, "server.mjs"), "--demo", "--port", String(port)], { env: { ...process.env, PITWALL_DATA: data }, stdio: ["ignore", "pipe", "ignore"] });
  try {
    const url = await new Promise((ok, no) => { let t = ""; child.stdout.on("data", (d) => { const m = /demo panel: (\S+)/.exec(t += d); if (m) ok(m[1]); }); child.on("exit", () => no(Error("the demo ended"))); setTimeout(() => no(Error("no demo")), 20_000).unref(); });
    const state = async () => (await fetch(`${url}/api/state`)).json(), send = async (...args) => { const r = await fetch(`${url}/api/do`, { method: "POST", headers: { origin: url, "content-type": "application/json" }, body: JSON.stringify({ verb: "set", args }) }); return { code: r.status, ...(await r.json()) }; };
    const s = await state(); assert.equal(s.rules.values["panel.cleanup.on"], false); assert.match(s.rules.catalog.find((r) => r.key === "panel.dockerEngine.doctor.on").needs, /dockerEngine\.doctor\.command/); assert.ok(s.rules.catalog.some((r) => r.key === "builder.mergeReady"));
    assert.equal((await send("rule.panel.cleanup.on", "true")).code, 400); assert.equal((await send("rule.panel.cleanup.on", "true", "confirmed")).code, 200);
    for (const k of ["notion.write", "rule.notion.on", "rule.panel.notion.write", "rule.panel.dockerEngine.doctor.command", "rule.panel.dockerEngine.doctor.on"]) assert.equal((await send(k, "true", "confirmed")).code, 400, k);
    let ns; for (let i = 0; i < 30; i++) { ns = (await state()).notion; if (ns?.at) break; await new Promise((r) => setTimeout(r, 200)); } assert.ok(ns?.at, "the background passes were started");
    assert.equal((await send("rule.panel.notion.sync.mergeUpdates.on", "true", "confirmed")).code, 200);
    let m; for (let i = 0; i < 30; i++) { m = (await state()).notionSync; if (m?.merge && m.at) break; await new Promise((r) => setTimeout(r, 200)); } assert.match(JSON.stringify(m.plans.list[0]?.lines), /In review/, "the demo's own switch shows the mode's list");
    assert.equal((await send("rule.panel.notion.on", "false")).code, 200);
    let s2; for (let i = 0; i < 20; i++) { s2 = await state(); if (s2.rules.values["panel.cleanup.on"] && !s2.notion) break; await new Promise((r) => setTimeout(r, 200)); }
    assert.equal(s2.rules.values["panel.cleanup.on"], true); assert.equal(s2.notion, null);
    const all = await (await fetch(`${url}/api/do`, { method: "POST", headers: { origin: url, "content-type": "application/json" }, body: JSON.stringify({ verb: "defaults", args: [] }) })).json(); assert.match(all.output, /panel settings? back to default: .*Clean up leftover programs/);
    assert.deepEqual(readdirSync(data), []);
  } finally { child.kill(); }
});
