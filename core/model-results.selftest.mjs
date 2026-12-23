// node core/model-results.selftest.mjs: the recorded-results table and its pick (core/model-results.mjs), and route()'s
// use of it. Exits 1 on any failure.
import { computeTable, decide, providerVerdict, qualifies, pickModel, share } from "./model-results.mjs";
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

// pickModel: nothing pinned, no floor, nobody asked (2026-12-23).
const C4 = ["haiku", "sonnet", "opus", "fable"];
const seedFor = (kind, lane, want) => { for (let i = 0; i < 500; i++) if ((share(`${kind}|${lane}|${i}`) < 0.1) === want) return String(i); };
t = computeTable([...mk(40, 36, "opus"), ...mk(40, 37, "sonnet"), ...mk(40, 20, "haiku")], { now: NOW });
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus" });
check("the cheapest proven model wins, below Opus too, with no question", r.model === "sonnet" && r.questions === undefined && /cheapest proven/.test(r.why));
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus", hasRoom: (m) => m !== "sonnet" });
check("no room on the cheapest: the next proven", r.model === "opus");
t = computeTable([...mk(40, 36, "opus"), ...mk(60, 60, "sonnet", "build", "light", { at: undefined }).map((x, i) => ({ ...x, at: NOW - (300 + i) * 3600_000 })), ...mk(8, 2, "sonnet")], { now: NOW });
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus" });
check("a model whose recent results got worse moves the work to the next best", r.model === "opus" && r.rows.find((x) => x.model === "sonnet").ok === false);
t = computeTable([...mk(200, 172, "opus").map((x, i) => ({ ...x, at: NOW - (300 + i) * 3600_000 })), ...mk(30, 24, "opus"), ...mk(48, 28, "haiku")], { now: NOW });
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus" });
check("a dip inside the noise moves nothing, and never hands the work to a weaker model", r.model === "opus" && r.rows.find((x) => x.model === "haiku").ok === false);
t = computeTable([...mk(5, 5, "sonnet")], { now: NOW });
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus", seed: seedFor("build", "light", false) });
check("nobody proven: the fallback (Opus)", r.model === "opus" && /nobody proven/.test(r.why));
t = computeTable([...mk(40, 36, "opus")], { now: NOW });
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus", lowRisk: true, seed: seedFor("build", "light", true) });
check("low-risk share: a trial on an unproven model, checked by the proven one", r.trial === true && r.checkBy === "opus" && r.model !== "opus");
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus", lowRisk: true, seed: seedFor("build", "light", false) });
check("outside the share: the proven pick", !r.trial && r.model === "opus");
r = pickModel(computeTable(mk(40, 36, "opus", "build", "critical"), { now: NOW }), "build", "critical", { candidates: C4, fallback: "opus", critical: true, lowRisk: true, seed: seedFor("build", "critical", true) });
check("critical work never runs a trial", !r.trial && r.model === "opus");
t = computeTable([...mk(40, 36, "opus", "build", "screens"), ...mk(40, 40, "sonnet", "build", "screens"), ...mk(40, 36, "opus", "build", "critical"), ...mk(3, 3, "sonnet", "build", "critical")], { now: NOW });
r = pickModel(t, "build", "critical", { candidates: C4, fallback: "opus", critical: true });
check("critical work counts only proof in its own lane", r.model === "opus");
const v = (n, ok, ver, lane = "light") => mk(n, ok, "sonnet", "build", lane).map((x) => ({ ...x, version: ver }));
t = computeTable([...mk(40, 36, "opus"), ...v(40, 37, "claude-sonnet-5-5"), ...v(3, 3, "claude-sonnet-5-6")], { now: NOW });
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus", current: { sonnet: "claude-sonnet-5-6" } });
check("a new version starts on its family's record", r.model === "sonnet" && r.rows.find((x) => x.model === "sonnet").inherited === true);
t = computeTable([...mk(40, 36, "opus"), ...v(40, 37, "claude-sonnet-5-5"), ...v(20, 8, "claude-sonnet-5-6")], { now: NOW });
r = pickModel(t, "build", "light", { candidates: C4, fallback: "opus", current: { sonnet: "claude-sonnet-5-6" } });
check("then earns its own record", r.model === "opus" && r.rows.find((x) => x.model === "sonnet").version === "claude-sonnet-5-6");
t = computeTable([...mk(10, 10, "haiku", "build", "light", { trial: true }), ...mk(5, 5, "haiku", "build", "light", { trial: true, checked: true })], { now: NOW });
check("a trial counts only once a check judged it", t.cells["build|light"].haiku.runs === 5 && t.cells["build|light"].haiku.unchecked === 10);

// Old records fall out of the window.
t = computeTable(mk(20, 20, "sonnet").map((x) => ({ ...x, at: NOW - 90 * 86400_000 })), { now: NOW });
check("records older than the window are left out", !t.cells["build|light"]);

// route(): the legacy table's first model for a light build is opus; recorded results pick the cheapest proven one.
const cfg = { ...DEFAULTS, accounts: [{ key: "a", label: "A", configDir: "/a", tokenEnv: "" }], models: ["haiku", "sonnet", "opus"], floor: "sonnet", ceiling: "opus", first: { build: { "*": "opus" }, "*": { "*": "opus" } } };
const usage = { at: new Date(NOW).toISOString(), accounts: { a: { fiveHour: 0.1, week: 0.1, fiveResets: NOW + 2 * 3600_000, weekResets: NOW + 48 * 3600_000 } } };
t = computeTable([...mk(40, 36, "opus"), ...mk(40, 37, "sonnet"), ...mk(40, 40, "haiku")], { now: NOW });
let rr = route({ kind: "build", size: "light" }, { usage, config: cfg, now: NOW, history: [], results: t });
check("route picks the cheapest proven model, under the old floor too", rr.model === "haiku" && /^Haiku: the cheapest proven/.test(rr.why) && rr.modelData.questions === undefined);
rr = route({ kind: "build", size: "critical" }, { usage, config: cfg, now: NOW, history: [], results: computeTable([...mk(40, 36, "opus", "build", "critical"), ...mk(40, 37, "sonnet", "build", "critical")], { now: NOW }) });
check("critical work takes the cheapest proven in its own size", rr.model === "sonnet");
rr = route({ kind: "build", size: "light" }, { usage, config: cfg, now: NOW, history: [] });
check("no table: the first model, as before", rr.model === "opus" && !rr.modelData);
rr = route({ kind: "build", size: "light" }, { usage, config: { ...cfg, dataPick: false }, now: NOW, history: [], results: t });
check("dataPick false turns it off", rr.model === "opus" && !rr.modelData);

console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
