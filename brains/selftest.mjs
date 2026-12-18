// node brains/selftest.mjs: checks of the combined brain. Starts the real builder and reviewer brains on temp
// folders; calls no GitHub and no claude. Exits 1 on any failure.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rmDir, run, tempDir } from "../core/testkit.mjs";
import { mergeStates, route } from "./merge.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BOTH = join(HERE, "both.mjs");
const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });

// ---- routing ----
const names = (p) => (Array.isArray(p) ? p.map((x) => `${x.name}:${x.args.join(" ")}`).join(",") : JSON.stringify(p));
check("1 build and note go to the builder; review and review-stop to the reviewer", names(route("build", ["5"])) === "builder:build 5" && names(route("note", ["hi"])) === "builder:note hi" && names(route("review", ["7"])) === "reviewer:review 7" && names(route("review-stop", ["7"])) === "reviewer:review-stop 7");
check("2 pause/resume/stop with a part go to its owner, with all to both", names(route("pause", ["builder"])) === "builder:pause builder" && names(route("stop", ["reviews"])) === "reviewer:stop reviews" && names(route("resume", ["all"])) === "builder:resume all,reviewer:resume all");
check("3 a part this brain does not have, an unknown verb and an unknown key are refused", route("pause", ["docker"]).error && route("tell", ["1", "x"]).error && route("set", ["rule.other.x", "1"]).error);
check("4 set goes by the key's prefix", names(route("set", ["rule.reviewer.post", "true"])) === "reviewer:set rule.reviewer.post true" && names(route("set", ["rule.builder.caps.startsPer24h", "9"])) === "builder:set rule.builder.caps.startsPer24h 9");
check("4a every decision verb goes to the builder", names(route("decide", ["5", "0", "123"])) === "builder:decide 5 0 123" && names(route("decide-all", ["5:0:123"])) === "builder:decide-all 5:0:123" && names(route("decide-list", [])) === "builder:decide-list" && names(route("decide-drop", ["5"])) === "builder:decide-drop 5");
check("4b defaults goes to both parts", names(route("defaults", [])) === "builder:defaults,reviewer:defaults");
check("4c run-anyway goes by its kind; anything else is refused", names(route("run-anyway", ["review", "a/b#1@" + "f".repeat(40), "p"])) === `reviewer:run-anyway review a/b#1@${"f".repeat(40)} p` && names(route("run-anyway", ["build", "5"])) === "builder:run-anyway build 5" && names(route("run-anyway-cancel", ["review", "7"])) === "reviewer:run-anyway-cancel review 7" && !!route("run-anyway", ["merge", "5"]).error);

// ---- merging ----
const card = { severity: "low", owner: "auto", text: "GitHub limit", status: "paused" };
const m = mergeStates(
  { control: { builder: { state: "on" } }, builder: { eligible: 2 }, health: [{ name: "Builder tick" }], needsYou: [card, { severity: "high", owner: "you", text: "B" }], accounts: [{ key: "main", role: "builder", doingNow: ["build 5"] }], rules: { catalog: [{ key: "builder.x" }], values: { "builder.x": 1 } }, extra: { builds: [1], activity: [{ t: "2026-01-02T00:00:00Z", src: "builder", text: "b" }] } },
  { control: { reviews: { state: "paused" }, reviewFirst: [3] }, reviews: { headline: "h" }, health: [{ name: "Reviewer tick" }], needsYou: [card], accounts: [{ key: "main", role: "reviewer", doingNow: ["o/r#3"] }], rules: { catalog: [{ key: "reviewer.y" }], values: { "reviewer.y": 2 } }, extra: { verdicts: [2], activity: [{ t: "2026-01-03T00:00:00Z", src: "reviews", text: "r" }] } },
);
check("5 control, health and the two parts' own fields all appear", m.control.builder.state === "on" && m.control.reviews.state === "paused" && m.control.reviewFirst[0] === 3 && m.health.length === 2 && m.builder.eligible === 2 && m.reviews.headline === "h");
check("6 the shared card shows once and high severity comes first", m.needsYou.length === 2 && m.needsYou[0].text === "B", m.needsYou);
check("7 one account entry with both parts' work", m.accounts.length === 1 && m.accounts[0].doingNow.join() === "build 5,o/r#3", m.accounts);
check("8 one rules catalog and values; history keeps builds and verdicts; activity is one list, newest first", m.rules.catalog.length === 2 && m.rules.values["builder.x"] === 1 && m.rules.values["reviewer.y"] === 2 && m.extra.builds.length === 1 && m.extra.verdicts.length === 1 && m.extra.activity[0].src === "reviews", m);
check("9 a part that answered nothing still merges", mergeStates({}, { reviews: { headline: "h" } }).reviews.headline === "h" && mergeStates({}, {}).needsYou.length === 0);

// ---- the real brains, on temp folders ----
const root = tempDir("both-brain");
const bData = join(root, "b"), rData = join(root, "r");
mkdirSync(bData, { recursive: true }); mkdirSync(rData, { recursive: true });
const bCfg = join(root, "builder.json"), rCfg = join(root, "reviewer.json");
writeFileSync(bCfg, JSON.stringify({ repo: "o/r", assignee: "me", dataDir: bData }));
writeFileSync(rCfg, JSON.stringify({ repos: ["o/r"], trustedAuthors: ["me"], dataDir: rData }));
const flags = ["--builder-config", bCfg, "--reviewer-config", rCfg];
const env = { ...process.env, PITWALL_DATA: join(root, "pitwall") };
const read = (d) => { try { return JSON.parse(readFileSync(join(d, "control.json"), "utf8")); } catch { return {}; } };
let r = run(BOTH, [...flags, "--json"], env);
let s = {}; try { s = JSON.parse(r.out); } catch {}
check("10 --json: both parts in one state", r.code === 0 && s.control?.builder?.state === "on" && s.control?.reviews?.state === "on" && s.builder && s.reviews && s.health?.length >= 4 && s.rules?.catalog?.length >= 15, { code: r.code, err: r.err.slice(0, 300), out: r.out.slice(0, 200) });
r = run(BOTH, [...flags, "pause", "all"], env);
check("11 pause all pauses both", r.code === 0 && read(bData).state === "paused" && read(rData).state === "paused", { r, b: read(bData), rv: read(rData) });
r = run(BOTH, [...flags, "resume", "reviews"], env);
check("12 resume reviews wakes only the reviewer", r.code === 0 && read(rData).state === "on" && read(bData).state === "paused", { b: read(bData), rv: read(rData) });
run(BOTH, [...flags, "build", "12"], env); run(BOTH, [...flags, "review", "34"], env);
check("13 build goes to the builder's control file, review to the reviewer's", read(bData).buildFirst?.[0] === 12 && read(rData).reviewFirst?.[0] === 34 && !read(bData).reviewFirst && !read(rData).buildFirst, { b: read(bData), rv: read(rData) });
r = run(BOTH, [...flags, "set", "rule.reviewer.maxParallel", "3"], env);
const r2 = run(BOTH, [...flags, "set", "rule.builder.caps.startsPer24h", "9"], env);
const s2 = JSON.parse(run(BOTH, [...flags, "--json"], env).out);
check("14 set reaches the right part and shows in the merged values", r.code === 0 && r2.code === 0 && s2.rules.values["reviewer.maxParallel"] === 3 && s2.rules.values["builder.caps.startsPer24h"] === 9, s2.rules?.values);
check("15 a refused verb exits non-zero with a reason", (r = run(BOTH, [...flags, "pause", "docker"], env)).code === 1 && /builder/.test(r.out), r);
rmDir(root);

for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : ` got ${JSON.stringify(c.got)}`}`);
const bad = checks.filter((c) => !c.ok).length;
console.log(`${checks.length - bad}/${checks.length} passed`);
process.exit(bad ? 1 : 0);
