// node core/model-results.selftest.mjs: the recorded-results table and its pick (core/model-results.mjs), and route()'s
// use of it. Exits 1 on any failure.
import { computeTable, decide, providerVerdict, qualifies } from "./model-results.mjs";
import { route } from "./route.mjs";
import { DEFAULTS } from "./config.mjs";

const NOW = Date.parse("2026-01-10T12:00:00Z");
let bad = 0;
const check = (name, ok) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}`); if (!ok) bad++; };
const COST = { fable: 6, opus: 3, sonnet: 0.5, haiku: 0.1, "codex/max": 0.3 };
const mk = (n, ok, model, kind = "build", lane = "light", extra = {}) => Array.from({ length: n }, (_, i) => ({ kind, lane, model, at: NOW - (i + 1) * 3600_000, result: i < ok ? "ok" : "fail", rework: 0, usd: COST[model] ?? 1, minutes: 20, target: i, ...extra }));

// Too little data keeps today's pick.
let t = computeTable([...mk(40, 36, "opus"), ...mk(10, 10, "sonnet")], { now: NOW });
let r = decide(t, "build", "light", { today: "opus", options: ["opus", "sonnet"] });
check("too little data keeps today's pick", r.model === "opus" && r.verdicts.sonnet.ok === null);

// Machine failures (Docker down, a panel stop) are left out of the rate.
t = computeTable([...mk(40, 36, "opus"), ...mk(20, 18, "codex/max"), ...mk(30, 0, "codex/max").map((x) => ({ ...x, result: "env" }))], { now: NOW });
check("env failures are counted apart", t.cells["build|light"]["codex/max"].runs === 20 && t.cells["build|light"]["codex/max"].env === 30);
check("so the provider still qualifies", providerVerdict(t, "build", "light", "codex/max", "opus").ok === true);

// The cheapest qualified model wins.
t = computeTable([...mk(40, 36, "opus"), ...mk(30, 28, "fable")], { now: NOW });
r = decide(t, "build", "light", { today: "fable", options: ["opus", "fable"] });
check("the cheapest qualified model is picked", r.model === "opus" && /^Opus: ships 90%/.test(r.why));

// Worse beyond noise never qualifies; a thin lane compares with the same model over the whole kind.
t = computeTable([...mk(40, 36, "opus", "build", "screens"), ...mk(2, 2, "opus"), ...mk(30, 7, "codex/max")], { now: NOW });
const pv = providerVerdict(t, "build", "light", "codex/max", "opus");
check("worse beyond noise does not qualify, against the pooled baseline", pv.ok === false && /over all builds/.test(pv.why));
check("a small gap inside the margin qualifies", qualifies({ runs: 40, rate: 0.88, rework: 0 }, { runs: 40, rate: 0.9, rework: 0 }).ok === true);
check("more rework does not qualify", qualifies({ runs: 40, rate: 0.9, rework: 1.5 }, { runs: 40, rate: 0.9, rework: 0.5 }).ok === false);

// The floor holds: a cheaper model the data likes but the caller may not use becomes a question with its numbers.
t = computeTable([...mk(40, 36, "opus"), ...mk(40, 37, "sonnet")], { now: NOW });
r = decide(t, "build", "light", { today: "opus", options: ["opus"], blocked: { sonnet: "below the opus floor" } });
check("the floor holds and the data becomes a question", r.model === "opus" && r.questions.length === 1 && /below the opus floor/.test(r.questions[0].why) && /\$0\.50/.test(r.questions[0].numbers));

// A pricier model that ships more beyond noise is a note, never the pick.
t = computeTable([...mk(40, 30, "opus", "fix", "critical"), ...mk(30, 30, "fable", "fix", "critical")], { now: NOW });
r = decide(t, "fix", "critical", { today: "opus", options: ["opus"], blocked: { fable: "above the ceiling" } });
check("a better, pricier model is a note", r.model === "opus" && r.better.length === 1 && r.better[0].model === "fable");

// Old records fall out of the window.
t = computeTable(mk(20, 20, "sonnet").map((x) => ({ ...x, at: NOW - 90 * 86400_000 })), { now: NOW });
check("records older than the window are left out", !t.cells["build|light"]);

// route(): the legacy table's first model for a light build is opus; recorded results pick sonnet (inside the floor).
const cfg = { ...DEFAULTS, accounts: [{ key: "a", label: "A", configDir: "/a", tokenEnv: "" }], models: ["haiku", "sonnet", "opus"], floor: "sonnet", ceiling: "opus", first: { build: { "*": "opus" }, "*": { "*": "opus" } } };
const usage = { at: new Date(NOW).toISOString(), accounts: { a: { fiveHour: 0.1, week: 0.1, fiveResets: NOW + 2 * 3600_000, weekResets: NOW + 48 * 3600_000 } } };
t = computeTable([...mk(40, 36, "opus"), ...mk(40, 37, "sonnet"), ...mk(40, 40, "haiku")], { now: NOW });
let rr = route({ kind: "build", size: "light" }, { usage, config: cfg, now: NOW, history: [], results: t });
check("route picks the cheapest qualified model inside the floor", rr.model === "sonnet" && /^Sonnet: ships/.test(rr.why) && rr.modelData.questions.some((q) => q.model === "haiku"));
rr = route({ kind: "build", size: "critical" }, { usage, config: cfg, now: NOW, history: [], results: computeTable([...mk(40, 36, "opus", "build", "critical"), ...mk(40, 37, "sonnet", "build", "critical")], { now: NOW }) });
check("critical work keeps its model", rr.model === "opus" && rr.modelData.questions.some((q) => q.model === "sonnet" && /keeps its model/.test(q.why)));
rr = route({ kind: "build", size: "light" }, { usage, config: cfg, now: NOW, history: [] });
check("no table: the first model, as before", rr.model === "opus" && !rr.modelData);
rr = route({ kind: "build", size: "light" }, { usage, config: { ...cfg, dataPick: false }, now: NOW, history: [], results: t });
check("dataPick false turns it off", rr.model === "opus" && !rr.modelData);

console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
