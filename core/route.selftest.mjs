// node core/route.selftest.mjs: scenario checks for route.mjs with made-up usage. Exits 1 on any failure.
import { providerReset } from "./review-quota.mjs";
import { route } from "./route.mjs";
import { parseProbe } from "./meter.mjs";
import { DEFAULTS } from "./config.mjs";

const NOW = Date.parse("2026-01-01T12:00:00Z");
const HOUR = 3600_000;
const cfg = (over = {}) => ({ ...DEFAULTS, accounts: [{ key: "a", label: "A", configDir: "/a", tokenEnv: "" }, { key: "b", label: "B", configDir: "/b", tokenEnv: "" }], ...over });
const acc = (five, week, fiveIn = 2, weekIn = 48) => ({ fiveHour: five, week, fiveResets: NOW + fiveIn * HOUR, weekResets: NOW + weekIn * HOUR });
const usage = (a, b, at = NOW) => ({ at: new Date(at).toISOString(), accounts: { a, b } });

const checks = [];
const check = (name, got, ok) => checks.push({ name, ok: Boolean(ok), got });
const R = (job, u, c = cfg(), extra = {}) => route(job, { usage: u, config: c, now: NOW, history: [], ...extra });

const rejected = JSON.stringify({type:"rate_limit_event",rate_limit_info:{status:"rejected",resetsAt:(NOW+HOUR)/1000}});
const refused = JSON.stringify({type:"result",is_error:true,api_error:"usage_limit_reached"});
const trace = rejected+"\n"+refused;
check("Structured rejection uses the provider deadline and grace period", trace, providerReset(trace,NOW)===NOW+HOUR+60000);
check("A quota event alone does not defer a failed review",rejected,providerReset(rejected,NOW)===null);
check("Quoted quota errors do not suspend reviews",trace,providerReset(JSON.stringify({result:trace}),NOW)===null);
check("Success supersedes an earlier rejection",trace,providerReset(trace+'\n{"type":"result","is_error":false}',NOW)===null);
check("No deadline means a five minute retry",refused,providerReset(refused,NOW)===NOW+300000);
check("Milliseconds are accepted",refused,providerReset(JSON.stringify({error:{code:"rate_limit_error",resetsAt:NOW+HOUR}}),NOW)===NOW+HOUR+60000);
const deadline = new Date(NOW+HOUR).toISOString();
const limited = providerPauses => R({kind:"review",size:"light"},{providerPauses});
const one = limited({a:deadline}), both = limited({a:deadline,b:new Date(NOW+2*HOUR).toISOString()});
check("Hard limit survives missing usage",one,one.account==="b" && !one.hold);
check("Both limited wait for first reset",both,both.hold && both.waitUntil===deadline);
check("Expired limits reopen",one,limited({a:new Date(NOW).toISOString()}).account==="a");
let r = R({ kind: "build", size: "screens" }, usage(acc(0.2, 0.3), acc(0.5, 0.5)));
check("1 plenty of room: first model, account with most room", r, r.rung === 1 && r.model === "opus" && r.account === "a" && !r.hold);

r = R({ kind: "review", size: "light" }, usage(acc(0.2, 0.3), acc(0.1, 0.1)));
check("2 light review is sonnet, on the emptier account", r, r.model === "sonnet" && r.account === "b");

r = R({ kind: "build", size: "screens" }, usage(acc(0.95, 0.3), acc(0.3, 0.3)));
check("3 first account full: moves to the other one, same model", r, r.rung === 1 && r.account === "b" && r.model === "opus");

r = R({ kind: "build", size: "screens" }, usage(acc(0.92, 0.5), acc(0.93, 0.5)));
check("4 opus has no room but sonnet cap is higher: steps down (rung 3)", r, r.rung === 3 && r.model === "sonnet" && !r.hold);

r = R({ kind: "build", size: "critical" }, usage(acc(0.92, 0.5), acc(0.93, 0.5)));
check("5 critical never steps down: waits (rung 5)", r, r.rung === 5 && r.hold && r.waitUntil === new Date(NOW + 2 * HOUR).toISOString());

r = R({ kind: "build", size: "screens" }, usage(acc(0.99, 0.5), acc(0.99, 0.5)));
check("6 nothing fits: hold until the earliest reset, says so in words", r, r.hold && r.rung === 5 && /waits for the limit to reset at /.test(r.why));

r = R({ kind: "review", size: "screens" }, usage(acc(0.99, 0.5, 3), acc(0.5, 0.99, 3, 72)), cfg({ draftTool: { enabled: true, name: "other-tool", kinds: ["review"] } }));
check("7 deprecated draftTool cannot launch an unconfigured provider", r, r.rung === 5 && !r.draftOnly && r.hold);
r = R({ kind: "build", size: "screens" }, usage(acc(0.99, 0.5, 3), acc(0.5, 0.99, 3, 72)), cfg({ draftTool: { enabled: true, name: "other-tool", kinds: ["review"] } }));
check("7b draftTool does not take a build", r, r.rung === 5 && !r.draftOnly);

r = R({ kind: "build", size: "light" }, usage(acc(0.2, 0.2), acc(0.2, 0.2), NOW - 3 * HOUR));
check("8 stale reading: rung 0, first account, not held", r, r.rung === 0 && r.account === "a" && !r.hold);

r = R({ kind: "build", size: "light" }, usage({ error: "login expired" }, acc(0.3, 0.3)));
check("9 unreadable account is skipped", r, r.account === "b" && r.rung === 1);

r = R({ kind: "build", size: "light" }, usage(acc(0.99, 0.99, -1, -1), acc(0.99, 0.99)));
check("10 a window that already reset counts as empty", r, r.account === "a" && !r.hold);

r = R({ kind: "build", size: "light" }, usage(acc(0.7, 0.2), acc(0.1, 0.1)), cfg({ reserve: { account: "b", fiveHour: 5, week: 5 } }));
check("11 reserved account is skipped once over its reserve level", r, r.account === "a");

r = R({ kind: "build", size: "screens" }, usage(acc(0.2, 0.2), acc(0.3, 0.3)), cfg({ ceiling: "sonnet" }));
check("12 ceiling clips the table's model", r, r.model === "sonnet");

r = R({ kind: "build", size: "light" }, usage(acc(0.85, 0.2), acc(0.95, 0.2)), cfg(), { running: 2 });
check("13 close to the cap with jobs running: advisory rung 2 text", r, r.advice && /fewer jobs/.test(r.advice));

const p = parseProbe('{"unifiedWindows":{"five_hour":{"utilization":0.25,"resetsAt":1800000000},"seven_day":{"utilization":0.5,"resetsAt":1800500000}}}');
check("14 meter parses the rate-limit windows", p, p.fiveHour === 0.25 && p.week === 0.5 && p.fiveResets === 1800000000000);

r = R({ kind: "review", size: "words" }, usage(acc(0.2, 0.2), acc(0.3, 0.3)));
check("15 review lanes: a words review is sonnet, a critical one is opus", r, r.model === "sonnet" && R({ kind: "review", size: "critical" }, usage(acc(0.2, 0.2), acc(0.3, 0.3))).model === "opus");

r = R({ kind: "review", size: "critical" }, usage(acc(0.92, 0.5), acc(0.93, 0.5)));
check("16 a critical review waits for the reset instead of stepping down", r, r.hold && r.rung === 5 && r.model === "opus");

r = R({ kind: "review", size: "screens" }, usage(acc(0.92, 0.5), acc(0.93, 0.5)));
check("17 a screens review steps down to sonnet when opus has no room", r, r.rung === 3 && r.model === "sonnet" && !r.hold);

// Pacing: history = readings 20 h apart, as the meter appends them.
const hist = (aFrom, bFrom, aNow, bNow) => [{ at: new Date(NOW - 20 * HOUR).toISOString(), a: { a: { w: aFrom }, b: { w: bFrom } } }, { at: new Date(NOW).toISOString(), a: { a: { w: aNow }, b: { w: bNow } } }];
// a spends 20% in 20 h with 96 h left (budget about 4% a day): too fast. b spends 1% with 30 h left at 40%: behind.
let u2 = usage(acc(0.1, 0.6, 2, 96), acc(0.1, 0.4, 2, 30));
r = R({ kind: "review", size: "light" }, u2, cfg(), { history: hist(0.4, 0.39, 0.6, 0.4) });
check("P1 pacing: the job goes to the account that is behind, on the ceiling model", r, r.account === "b" && r.pace === "behind" && r.model === "opus" && r.rung === 1);

r = R({ kind: "review", size: "light" }, usage(acc(0.1, 0.985, 2, 40), acc(0.5, 0.7, 2, 40)), cfg(), { history: hist(0.9, 0.6, 0.985, 0.7) });
check("P2 pacing: an account at its 98% week goal takes nothing new", r, r.account === "b");

r = R({ kind: "build", size: "screens" }, usage(acc(0.1, 0.96, 2, 40), acc(0.95, 0.5, 2, 40)), cfg(), { history: hist(0.9, 0.4, 0.96, 0.5) });
check("P3 pacing: a week past the fixed 95% cap still runs until the goal", r, r.account === "a" && !r.hold);

r = R({ kind: "build", size: "screens" }, usage(acc(0.1, 0.96, 2, 40), acc(0.95, 0.5, 2, 40)), cfg({ pace: { enabled: false } }), { history: hist(0.9, 0.4, 0.96, 0.5) });
check("P4 pacing off: the fixed week cap applies again", r, r.rung !== 1 || r.account !== "a");

r = R({ kind: "review", size: "light" }, usage(acc(0.2, 0.3, 2, 100), acc(0.2, 0.3, 2, 100)), cfg(), { history: [] });
check("P5 too few readings: counts as on pace, nothing lifted", r, r.model === "sonnet" && r.pace === "on");

// Deprecated otherBuilder becomes a peer, retaining configured kinds/sizes and local argv.
const ob = (over = {}) => ({ enabled: true, tool: "codex", command: ["codex", "exec", "-"], kinds: ["build", "fix", "finish"], sizes: ["words", "light"], when: "claudeLow", ...over });
const full = usage(acc(.99, .99), acc(.99, .99));
const plenty = usage(acc(.2, .3), acc(.3, .4));
const job = { kind: "build", size: "light" };
check("O1 disabled legacy CLI stays disabled", R(job, full), R(job, full).builder === "claude");
for (const kind of ["build", "fix", "finish"]) {
  r = R({ kind, size: "light" }, full, cfg({ otherBuilder: ob() }));
  check(`O2 legacy ${kind} executable is a CLI peer`, r, r.builder === "cli" && r.provider === "codex" && !r.hold && !r.draftOnly && !r.command);
}
for (const size of [undefined, "screens", "critical", "*"]) {
  r = R({ kind: "build", size }, full, cfg({ otherBuilder: ob() }));
  check(`O3 legacy configured size scope retained: ${size}`, r, r.builder !== "cli");
}
r = R(job, plenty, cfg({ otherBuilder: ob() }));
check("O4 metered room ranks before unknown at the same tier", r, r.builder === "claude");
r = R(job, plenty, cfg({ otherBuilder: ob({ when: "always" }) }));
check("O5 legacy always maps to a fixed pick", r, r.builder === "cli" && r.provider === "codex");
r = R(job, { ...plenty, tools: { codex: { week: .05 } } }, cfg({ otherBuilder: ob() }));
check("O6 measured CLI competes equally with healthy Claude", r, r.provider === "codex");
r = R(job, { ...plenty, tools: { codex: { week: .99 } } }, cfg({ otherBuilder: ob({ when: "always" }) }));
check("O7 legacy always keeps its fallback when that tool is full", r, r.builder === "claude" && !r.hold);
r = R(job, { ...full, tools: { codex: { at: new Date(NOW - 3 * HOUR).toISOString(), week: .1 } } }, cfg({ otherBuilder: ob() }));
check("O8 stale optional CLI reading is unavailable", r, r.hold);
for (const command of [[], ["codex.cmd"], ["{model}"]]) {
  r = R(job, full, cfg({ otherBuilder: ob({ command }) }));
  check("O9 invalid executable config holds safely", r, r.hold && /config/.test(r.why));
}
r = R({ kind: "review", size: "light" }, full, cfg({ otherBuilder: ob({ kinds: ["review"] }) }));
check("O10 configured review model can run independently", r, r.builder === "cli" && !r.hold);

// Provider engine (config.engine): the same eight cases as a real setup's engine selftest, plus off, size room,
// refusals and the check after a checked provider. Pace states come from history like P1-P3.
const cap = (words, light, screens, design, critical) => ({ words, light, screens, design, critical });
const eProviders = [
  { id: "primary", label: "Claude primary", kind: "claude", tools: ["pen", "browser"], models: [{ id: "fable", tier: 4, capability: cap(9, 9, 10, 10, 10) }, { id: "opus", tier: 4, capability: cap(9, 8, 8, 8, 8) }] },
  { id: "review", label: "Claude review", kind: "claude", tools: ["pen", "browser"], models: [{ id: "fable", tier: 4, capability: cap(9, 9, 10, 10, 10) }, { id: "opus", tier: 4, capability: cap(9, 8, 8, 8, 8) }] },
  { id: "codex", label: "Codex", kind: "cli", tools: [], meter: "unknown", command: ["codex", "exec", "-"], checkedBy: ["primary", "review"], jobCost: { build: 0.03, fix: 0.01, finish: 0.015 },
    models: [{ id: "codex-max", tier: 4, capability: { words: 8, light: 9, critical: 9 } }, { id: "codex-strong", tier: 3, capability: { words: 8, light: 8, critical: 7 } }] },
];
const eCfg = (over = {}) => ({ ...DEFAULTS, providers: eProviders, engine: { minCapability: 8 }, ...over });
// p, r, c = { w: week now, f: 5 h now, was: week 20 h ago (pace) }; no "was" = too few readings = on pace.
const eRun = (job, p, r, c, over = {}) => {
  const rd = (x) => x && { fiveHour: x.f ?? 0.1, week: x.w, fiveResets: NOW + 2 * HOUR, weekResets: NOW + 48 * HOUR };
  const was = Object.fromEntries(Object.entries({ primary: p, review: r, codex: c }).filter(([, x]) => x?.was != null).map(([k, x]) => [k, { w: x.was }]));
  const history = Object.keys(was).length ? [{ at: new Date(NOW - 20 * HOUR).toISOString(), a: was }] : [];
  return route(job, { usage: { at: new Date(NOW).toISOString(), providers: { primary: rd(p), review: rd(r), codex: rd(c) } }, config: eCfg(over), now: NOW, history });
};
const out = { w: 0.985 }, fast = { w: 0.8, was: 0.4 }, fresh = { w: 0 }, onP = { w: 0.3 };
const E = (name, r, provider, model) => check(`E ${name}`, r, r.provider === provider && (model == null || r.model === model) && (provider ? !r.hold : r.hold));
E("1 Claude out or fast, Codex fresh: Codex takes a light fix", eRun({ kind: "fix", size: "light" }, out, fast, fresh), "codex", "codex-strong");
E("2 critical build: Codex's top model", eRun({ kind: "build", size: "critical" }, out, fast, fresh), "codex", "codex-max");
E("3 a build with no lane is large, so heavy: Codex's top model", eRun({ kind: "build" }, out, fast, fresh), "codex", "codex-max");
E("4 screens never go to a provider without Pen", eRun({ kind: "fix", size: "screens" }, out, fast, fresh), "review", null);
E("5 all on pace: Claude Fable beats Codex on light", eRun({ kind: "fix", size: "light" }, onP, onP, onP), "primary", "fable");
E("6 Codex behind, Claude on: Codex takes light", eRun({ kind: "fix", size: "light" }, onP, onP, { w: 0.05, was: 0.04 }), "codex", "codex-strong");
E("7 Codex at its goal: Claude", eRun({ kind: "fix", size: "light" }, onP, onP, { w: 0.985 }), "primary", "fable");
E("8 no Claude room for the check: Codex not used", eRun({ kind: "fix", size: "light" }, { w: 0.5, f: 0.95 }, { w: 0.5, f: 0.95 }, fresh), null, null);
r = eRun({ kind: "fix", size: "light" }, out, fast, fresh);
check("E9 a checked provider's route names who checks it, and every provider gets a line", r, r.checkBy?.provider === "review" && r.checkBy.model === "fable" && r.candidates?.length === 3 && r.candidates.some((l) => /Claude primary: .*goal/.test(l)) && r.category === "light" && r.scale === "medium" && /checks it before it is pushed/.test(r.why));
r = eRun({ kind: "fix", size: "light" }, onP, onP, { w: 0.94 }, { pace: { enabled: false } });
check("E10 job size needs room: a medium fix needs 2 x jobCost", r, r.provider === "primary" && r.candidates.some((l) => /Codex: too little room for a medium job/.test(l)));
r = eRun({ kind: "fix", size: "light" }, onP, onP, fresh, { engine: undefined });
check("E11 engine off: today's routing (lowest suitable tier), no scores, no capability filter", r, r.provider === "codex" && r.model === "codex-strong" && !r.candidates && r.category === undefined);
r = eRun({ kind: "fix", size: "words" }, onP, onP, fresh, { engine: { minCapability: 9 } });
check("E12 minCapability filters weaker models", r, r.provider === "primary" && r.candidates.some((l) => /Codex: not strong enough for words work/.test(l)));
for (const [name, over] of [["capability above 10", { providers: [{ ...eProviders[0], models: [{ id: "x", tier: 4, capability: { light: 11 } }] }] }],
  ["checkedBy naming no provider", { providers: [{ ...eProviders[2], checkedBy: ["nobody"] }] }], ["checkedBy itself", { providers: [{ ...eProviders[2], checkedBy: "codex" }] }],
  ["jobCost above 1", { providers: [{ ...eProviders[0], jobCost: { build: 2 } }] }], ["an unknown job scale", { engine: { jobScale: { build: "huge" } } }], ["an engine that is not an object", { engine: "on" }]]) {
  r = eRun({ kind: "fix", size: "light" }, onP, onP, fresh, over);
  check(`E13 refused: ${name}`, r, r.hold && /config/i.test(r.why));
}

r = eRun({ kind: "build", size: "critical" }, onP, onP, fresh, { roles: { builder: { provider: "codex", model: "codex-strong" } } });
check("E14 a fixed pick keeps its model: engine filters apply to Auto only", r, r.provider === "codex" && r.model === "codex-strong" && !r.hold && r.checkBy);
r = route({ kind: "build", size: "light" }, { usage: usage(acc(0.2, 0.3), acc(0.5, 0.5)), config: cfg({ engine: { minCapability: 0 } }), now: NOW, history: [] });
check("E15 engine on an accounts-only config routes through the engine (candidates), not the legacy table", r, !r.hold && Array.isArray(r.candidates) && r.candidates.length === 2);

let failed = 0;
for (const c of checks) { if (!c.ok) failed++; console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : "\n     got " + JSON.stringify(c.got)}`); }
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
