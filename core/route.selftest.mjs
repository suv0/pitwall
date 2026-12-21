// node core/route.selftest.mjs: scenario checks for route.mjs with made-up usage. Exits 1 on any failure.
import { providerReset } from "./review-quota.mjs";
import { route, runOutCards } from "./route.mjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseProbe } from "./meter.mjs";
import { DEFAULTS } from "./config.mjs";
import { pacePlan, priorityOf, allowanceGate, allowanceOf, dayStartOf, nextDayOf, noteResets } from "./pace.mjs";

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
const overloaded = JSON.stringify({type:"error",error:{type:"overloaded_error"}});
check("Overload backs off without consuming a review retry",overloaded,providerReset(overloaded,NOW)===NOW+300000);
check("Overload in quoted text has no effect",overloaded,providerReset(JSON.stringify({result:overloaded}),NOW)===null);
check("A second refusal cannot shorten a deadline",trace,providerReset(trace+"\n"+overloaded,NOW)===NOW+HOUR+60000);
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

r = R({ kind: "build", size: "light" }, usage(acc(0.2, 0.2), acc(0.2, 0.2), NOW - 13 * HOUR));
check("8 reading older than lateMinutes: rung 0, first account, not held", r, r.rung === 0 && r.account === "a" && !r.hold);

r = R({ kind: "build", size: "light" }, usage(acc(0.9, 0.9), acc(0.1, 0.1), NOW - 3 * HOUR));
check("8b a 3 h old reading still decides: the account with room takes the job", r, r.account === "b" && !r.hold);

r = R({ kind: "build", size: "light" }, usage(acc(0.5, 0.5), acc(0.1, 0.1), NOW - 3 * HOUR), cfg({ reserve: { account: "b", fiveHour: 60, week: 60 } }));
check("8c a late reading leaves the reserve account out", r, r.account === "a" && !r.hold);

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

r = R({ kind: "build", size: "screens" }, usage(acc(0.1, 0.96, 2, 40), acc(0.95, 0.5, 2, 40)), cfg({ allowance: { on: false } }), { history: hist(0.95, 0.4, 0.96, 0.5) });
check("P3 pacing: a week past the fixed 95% cap still runs until the goal", r, r.account === "a" && !r.hold);

r = R({ kind: "build", size: "screens" }, usage(acc(0.1, 0.96, 2, 40), acc(0.95, 0.5, 2, 40)), cfg({ pace: { enabled: false } }), { history: hist(0.9, 0.4, 0.96, 0.5) });
check("P4 pacing off: the fixed week cap applies again", r, r.rung !== 1 || r.account !== "a");

r = R({ kind: "review", size: "light" }, usage(acc(0.2, 0.3, 2, 100), acc(0.2, 0.3, 2, 100)), cfg(), { history: [] });
check("P5 too few readings: counts as on pace, nothing lifted", r, r.model === "sonnet" && r.pace === "on");

// The daily allowance (core/pace.mjs). Days are UTC here (timeZone), so NOW (12:00) is half way through 1 January.
// A reading 20 h ago (16:00 on 31 December) is yesterday's: the day began at the use it shows.
const AL = { mode: "spread", aheadDays: 2, keepForChatsPct: 10, fixesWait: false, timeZone: "UTC", baseline: null };
const ACfg = (al = {}, over = {}) => cfg({ allowance: { ...AL, ...al }, ...over });
const AR = (job, a, b, al = {}, extra = {}) => route(job, { usage: usage(a.u, b.u), config: ACfg(al), now: NOW, history: [{ at: new Date(NOW - 20 * HOUR).toISOString(), a: { a: { w: a.was }, b: { w: b.was } } }], ...extra });
// spentToday: 20% to 60% since the day began, 96 h left. calm: nothing spent today.
const spentToday = { u: acc(0.1, 0.6, 2, 96), was: 0.2 }, calm = { u: acc(0.1, 0.5, 2, 96), was: 0.5 };
r = AR({ kind: "build", size: "screens" }, calm, calm, { aheadDays: 0 });
check("A1 a burst yesterday does not hold today: nothing spent today, the build starts", r, !r.hold && r.model === "opus");
r = AR({ kind: "build", size: "screens" }, spentToday, spentToday, { aheadDays: 0 });
check("A2 today's allowance used on every account: a new build waits, named, until the next share", r, r.hold && r.paceHold && r.priority === 3 && /today's allowance on A is used/.test(r.why) && r.brakes.every((b) => b.state === "allowance" && b.nextAt === Date.parse("2026-01-02T00:00:00Z")) && Date.parse(r.waitUntil) <= NOW + 30 * 60_000);
r = AR({ kind: "build", size: "screens" }, spentToday, spentToday, { aheadDays: 0, baseline: { on: true, at: NOW - HOUR, used: { a: 0.6, b: 0.6 } } });
check("A3 a burst earlier today, before the allowance was switched on, does not hold: today counts from the switch-on", r, !r.hold);
r = AR({ kind: "build", size: "screens" }, spentToday, calm, { aheadDays: 0 });
check("A4 one account's allowance used: the job goes to the account with allowance left", r, !r.hold && r.account === "b");
r = AR({ kind: "build", size: "screens" }, spentToday, spentToday, { aheadDays: 2 });
check("A5 spend ahead 2 days: a busy day may use three days' shares, so the build still starts", r, !r.hold);
r = route({ kind: "build", size: "screens", buildFirst: true }, { usage: usage(spentToday.u, spentToday.u), config: ACfg({ aheadDays: 0 }), now: NOW, history: [{ at: new Date(NOW - 20 * HOUR).toISOString(), a: { a: { w: 0.2 }, b: { w: 0.2 } } }] });
check("A6 an issue put first always builds", r, !r.hold && r.model === "opus");
r = AR({ kind: "fix", size: "screens" }, spentToday, spentToday, { aheadDays: 0 });
check("A7 fixes on open PRs still start when the allowance is used, on their model", r, !r.hold && r.model === "opus");
r = AR({ kind: "fix", size: "screens" }, spentToday, spentToday, { aheadDays: 0, fixesWait: true });
check("A8 Fixes wait too on: the fix waits", r, r.hold && r.paceHold);
r = route({ kind: "build", size: "screens", check: true }, { usage: usage(spentToday.u, spentToday.u), config: ACfg({ aheadDays: 0 }), now: NOW, history: [{ at: new Date(NOW - 20 * HOUR).toISOString(), a: { a: { w: 0.2 }, b: { w: 0.2 } } }] });
check("A9 a builder's independent check is never held", r, !r.hold);
r = AR({ kind: "build", size: "screens" }, spentToday, spentToday, { mode: "free" });
check("A10 Run free: the build starts though today's share is used", r, !r.hold);
r = route({ kind: "review", size: "light" }, { usage: usage(spentToday.u, spentToday.u), config: cfg(), now: NOW, history: [{ at: new Date(NOW - 20 * HOUR).toISOString(), a: { a: { w: 0.2 }, b: { w: 0.2 } } }] });
check("A10b the default is Run free: nothing is held by pace, a review starts", r, !r.hold && DEFAULTS.allowance.mode === "free" && DEFAULTS.allowance.keepForChatsPct === 0);
const plW = pacePlan(usage(acc(0.1, 0.6, 2, 96), acc(0.1, 0.5, 2, 96)), { history: [{ at: new Date(NOW - 20 * HOUR).toISOString(), a: { a: { w: 0.2 }, b: { w: 0.49 } } }], now: NOW, allowance: { ...AL, mode: "free" } });
check("A10c the run-out warning: at 2% an hour a runs out in 20 h, 76 h before its reset (early); b does not", plW, plW.a.runsOut && plW.a.early && plW.a.earlyH === 76 && !plW.b.early);
// Last day: both weeks reset at 18:00 today; 50% to 90% spent today. The whole room is spendable, even with no spend ahead.
const lastDay = { u: acc(0.1, 0.9, 2, 6), was: 0.5 };
r = AR({ kind: "build", size: "screens" }, lastDay, lastDay, { aheadDays: 0, keepForChatsPct: 0 });
check("A11 a week that resets tonight: everything left may be spent today", r, !r.hold);
const pl6 = pacePlan(usage(acc(0.1, 0.985, 2, 6), acc(0.1, 0.5, 2, 96)), { history: [], now: NOW, allowance: { ...AL, chat: [] } });
check("A12 on its last day a week's goal is 100%, so 98.5% is not out", pl6, pl6.a.state !== "out" && pl6.a.allowance.lastDay && Math.abs(pl6.a.allowance.limit - 0.015) < 1e-6);
// Keep for my own chats: account a (the first) is the chat account; at 90% its 10% reserve is all that is left.
const nearFull = { u: acc(0.1, 0.9, 2, 96), was: 0.9 };
r = AR({ kind: "build", size: "screens" }, nearFull, calm);
check("A13 the chat reserve: jobs leave the last 10% of your own account alone", r, !r.hold && r.account === "b");
r = AR({ kind: "build", size: "screens" }, nearFull, nearFull, { keepForChatsPct: 0 });
check("A14 reserve 0: the chat account may be used to the end of its week's share", r, !r.hold && r.account === "a");
r = AR({ kind: "review", size: "light", runAnyway: "a" }, spentToday, spentToday, { aheadDays: 0 });
check("A15 Run anyway on one account: it starts there", r, !r.hold && r.account === "a");
r = AR({ kind: "review", size: "light" }, spentToday, spentToday, { aheadDays: 0 });
check("A16 a held review names each account and the ones with room (Run anyway)", r, r.paceHold && r.brakes.length === 2 && r.roomFor.map((x) => x.id).sort().join() === "a,b" && r.priority === 4);
r = route({ kind: "review", size: "light", runAnyway: true }, { usage: usage(acc(0.99, 0.6, 2, 96), acc(0.99, 0.6, 2, 96)), config: ACfg({ aheadDays: 0 }), now: NOW, history: [] });
check("A17 Run anyway still waits for usage limits (no room in 5 h)", r, r.hold && !r.paceHold);
// The gate itself
const g = (left, kind, o = {}) => allowanceGate({ key: "a", left, limit: 0.05, spent: 0.05 - left, nextAt: NOW + 12 * HOUR, resetsAt: NOW + 96 * HOUR }, kind, { cost: kind === "review" ? 0.0012 : 0.005, buildCost: 0.005, now: NOW, timeZone: "UTC", settings: { mode: "spread" }, ...o });
check("A18 builds before reviews: a review leaves one build's cost in the allowance", null, g(0.0055, "build").hold === false && g(0.0055, "review").hold === true && g(0.0055, "review").brake.forBuilds && /for builds/.test(g(0.0055, "review").why) && g(0.0055, "review", { buildsFirst: false }).hold === false);
check("A19 a job bigger than a whole day's share starts as the day's first job", null, !allowanceGate({ key: "c", left: 0.01, limit: 0.01, spent: 0, nextAt: NOW + HOUR, resetsAt: NOW + 96 * HOUR }, "build", { cost: 0.03, now: NOW, settings: { mode: "spread" } }).hold && allowanceGate({ key: "c", left: 0.01, limit: 0.02, spent: 0.01, nextAt: NOW + HOUR, resetsAt: NOW + 96 * HOUR }, "build", { cost: 0.03, now: NOW, settings: { mode: "spread" } }).hold);
check("A20 merges and quick work never wait; Run anyway skips the allowance", null, !g(0, "merge").hold && !g(0, "quick").hold && !g(0, "review", { runAnyway: true }).hold && g(0, "build").hold && /next share at 00:00/.test(g(0, "build").why));
// Rollover: nothing spent on day 1 makes day 2's share bigger (the room is split over fewer days).
const wk = { key: "a", used: 0.3, resetsAt: Date.parse("2026-01-05T00:00:00Z") };
const d1 = allowanceOf(wk, { now: NOW, points: [{ t: NOW - 20 * HOUR, v: 0.3 }], settings: AL, timeZone: "UTC" }), d2 = allowanceOf(wk, { now: NOW + 24 * HOUR, points: [{ t: NOW - 20 * HOUR, v: 0.3 }], settings: AL, timeZone: "UTC" });
check("A21 rollover: unspent allowance rolls into the next days", { d1, d2 }, d1.share > 0 && d2.share > d1.share && Math.abs(d1.share - 0.7 / 4) < 1e-3 && Math.abs(d2.share - 0.7 / 3) < 1e-3 && Math.abs(d1.limit - 0.7 * 3 / 4) < 1e-3);
check("A22 a week reset since the day began counts from the reset", null, (() => { const a = allowanceOf({ key: "c", used: 0.05, resetsAt: NOW - 2 * HOUR + 7 * 24 * HOUR }, { now: NOW, points: [{ t: NOW - 5 * HOUR, v: 0.93 }], settings: AL, timeZone: "UTC" }); return a.since === "reset" && a.spent === 0.05 && Math.abs(a.share - 1 / (7 + 2 / 24 - 2 / 24)) < 0.01; })());
check("A23 the time zone moves the day boundary", null, dayStartOf(NOW, "Asia/Dhaka") === Date.parse("2025-12-31T18:00:00Z") && dayStartOf(NOW, "UTC") === Date.parse("2026-01-01T00:00:00Z") && nextDayOf(NOW, "Asia/Dhaka") === Date.parse("2026-01-01T18:00:00Z"));
check("A24 a week that dropped is recorded with what it left unused", null, (() => { const s = noteResets({ a: { w: 0.88 }, b: { w: 0.4 } }, { a: { w: 0.01 }, b: { w: 0.41 } }, {}, "t"); return s.a.unused === 0.12 && !s.b && noteResets({ a: { w: 0.5 } }, { a: { w: 0.5 } }) === null; })());
// The usage warning card: one card for every early provider, a heads-up unless one runs out within a day, no hand-off,
// no primary button, and the same words all day (memory) even when the rate moves.
{
  const win = (key, name, inH, resetInH) => ({ key, name, state: "fast", early: true, earlyH: resetInH - inH, runsOutAt: NOW + inH * HOUR, resetsAt: NOW + resetInH * HOUR });
  const P = (ws, mode = "free") => ({ allowance: { mode }, windows: ws });
  let c = runOutCards(P([win("a", "A", 48, 120), win("c", "Codex", 30, 100)]), { now: NOW });
  check("A40 one usage card lists both providers, as a heads-up with no hand-off and no primary button", c, c.length === 1 && c[0].owner === "info" && c[0].noHandoff && /A runs out on .*, and Codex on /.test(c[0].text) && c[0].actions.length === 4 && !c[0].actions.some((x) => x.primary) && c[0].notes.length === 4 && c[0].actions.every((x) => x.help));
  c = runOutCards(P([win("a", "A", 20, 120)]), { now: NOW });
  check("A41 a provider running out within a day makes it Needs you", c, c[0].owner === "you");
  c = runOutCards(P([win("a", "A", 48, 120)], "spread"), { now: NOW });
  check("A42 in Make it last until reset the card offers no switch to it", c, c[0].actions.length === 3 && !c[0].notes.some((n) => /^Make it last/.test(n)));
  check("A43 no early provider: no card", null, runOutCards(P([{ ...win("a", "A", 48, 120), early: false }]), { now: NOW }).length === 0);
  const mem = join(mkdtempSync(join(tmpdir(), "pw-card-")), "usage-card.json");
  const first = runOutCards(P([win("a", "A", 48, 120)]), { now: NOW, memory: mem })[0];
  const later = runOutCards(P([win("a", "A", 60, 120)]), { now: NOW + HOUR, memory: mem })[0];
  const soon = runOutCards(P([win("a", "A", 10, 120)]), { now: NOW + 2 * HOUR, memory: mem })[0];
  const back = runOutCards(P([win("a", "A", 60, 120)]), { now: NOW + 3 * HOUR, memory: mem })[0];
  check("A44 the words stay the same all day while the rate moves; the owner only goes up", { first, later, back }, later.text === first.text && soon.owner === "you" && back.owner === "you" && back.text === first.text);
}
check("B12 priority: critical, then fixes and merges, then builds, then reviews", null, priorityOf("review", "critical") === 1 && priorityOf("fix", "light") === 2 && priorityOf("merge") === 2 && priorityOf("build", "light") === 3 && priorityOf("review", "light") === 4);
r = AR({ kind: "review", size: "light", runAnyway: "zz" }, spentToday, spentToday);
check("B17 Run anyway on an account that does not exist: held, with the reason", r, r.hold && !r.paceHold && /not a configured account/.test(r.why));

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
// Equal terms: the same reset time, so the one with more room per hour to its reset (Codex, 95% left) wins (core/steer.mjs).
r = R(job, { ...plenty, tools: { codex: { week: .05, weekResets: NOW + 48 * HOUR } } }, cfg({ otherBuilder: ob() }));
check("O6 measured CLI competes equally with healthy Claude", r, r.provider === "codex");
// Steering: Claude 70% left that expires in 48 h beats Codex 95% left whose reset is a week away.
r = R(job, { ...plenty, tools: { codex: { week: .05, weekResets: NOW + 168 * HOUR } } }, cfg({ otherBuilder: ob() }));
check("O6b room that expires sooner goes first", r, r.builder === "claude" && r.account === "a");
r = R(job, { ...plenty, tools: { codex: { week: .05, weekResets: NOW + 168 * HOUR } } }, cfg({ otherBuilder: ob(), steer: false }));
check("O6c steer: false keeps the old order (most room)", r, r.provider === "codex");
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

// The daily allowance with the engine: Claude and Codex each have their own allowance (aheadDays 0, UTC days).
const usedW = { w: 0.6, was: 0.3 };
const eAl = { allowance: { ...AL, aheadDays: 0 } }; // Make it last until reset
E("A30 Codex's allowance used, Claude has some: Claude takes the light build", eRun({ kind: "build", size: "light" }, onP, onP, usedW, eAl), "primary", null);
r = eRun({ kind: "build", size: "light" }, usedW, usedW, usedW, eAl);
check("A31 every provider's allowance used: the build waits, with the allowance as the reason", r, r.hold && r.paceHold && /today's allowance/.test(r.why));
r = eRun({ kind: "build", size: "light" }, usedW, usedW, fresh, eAl);
check("A32 Claude's allowance used still checks Codex's work: the check is never held", r, !r.hold && r.provider === "codex" && r.checkBy?.provider);
r = eRun({ kind: "review", size: "light" }, usedW, usedW, fresh, eAl);
check("A33 a review goes to the provider with allowance left", r, !r.hold && r.provider === "codex");

let failed = 0;
for (const c of checks) { if (!c.ok) failed++; console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : "\n     got " + JSON.stringify(c.got)}`); }
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
