// node core/route.selftest.mjs: scenario checks for route.mjs with made-up usage. Exits 1 on any failure.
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
check("7 draftTool on: rung 4 for a review, not for a build", r, r.rung === 4 && r.draftOnly === "other-tool" && r.hold);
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
check("15 review lanes: a words review is sonnet, a critical one is opus", r.model === "sonnet" && R({ kind: "review", size: "critical" }, usage(acc(0.2, 0.2), acc(0.3, 0.3))).model === "opus", r);

r = R({ kind: "review", size: "critical" }, usage(acc(0.92, 0.5), acc(0.93, 0.5)));
check("16 a critical review waits for the reset instead of stepping down", r.hold && r.rung === 5 && r.model === "opus", r);

r = R({ kind: "review", size: "screens" }, usage(acc(0.92, 0.5), acc(0.93, 0.5)));
check("17 a screens review steps down to sonnet when opus has no room", r.rung === 3 && r.model === "sonnet" && !r.hold, r);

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

let failed = 0;
for (const c of checks) { if (!c.ok) failed++; console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : "\n     got " + JSON.stringify(c.got)}`); }
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
