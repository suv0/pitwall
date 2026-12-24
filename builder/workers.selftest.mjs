// node builder/workers.selftest.mjs: parallel builder jobs (parallel.maxJobs). Pure checks, then the real tick against a
// fake gh with a "running" job that is this test process. No job is ever spawned: the second checkout does not exist.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGh, rmDir, run, tempDir } from "../core/testkit.mjs";
import { approvedByOthers, capOf, fillAfterStart, cpuPct, cpuRoom, freeSlot, laneCheckoutOf, laneOnOf, laneSlotOf, mergeLaneTakes, ownedByBuild, slotsOf } from "./workers.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });

check("W1 one job by default, and never more jobs than checkouts", capOf({ checkout: "a" }) === 1 && capOf({ checkout: "a", parallel: { maxJobs: 3 } }) === 1 && capOf({ checkout: "a", parallel: { maxJobs: 3, checkouts: ["b"] } }) === 2 && capOf({ checkout: "a", parallel: { maxJobs: 0, checkouts: ["b"] } }) === 1);
check("W2 slot 0 is the checkout, then the extra clones", JSON.stringify(slotsOf({ checkout: "a", parallel: { checkouts: ["b", "c"] } })) === '["a","b","c"]');
check("W3 the lowest free slot, none at the cap, none that a pending check reserves", freeSlot(new Set([0]), new Set(), 2, 3) === 1 && freeSlot(new Set([0, 1]), new Set(), 2, 3) === null && freeSlot(new Set([0]), new Set([1]), 3, 3) === 2 && freeSlot(new Set([0]), new Set([1]), 2, 2) === null);
check("W4 an unreadable CPU is no room; at or under the limit is room", !cpuRoom(null, 80).ok && cpuRoom(80, 80).ok && !cpuRoom(81, 80).ok);
let t = 0;
const fake = () => { t += 1; return [{ times: { user: 100 * t, nice: 0, sys: 0, idle: 300 * t, irq: 0 } }]; };
check("W5 the CPU is the busy share of the sampled window", cpuPct(1, fake) === 25 && cpuPct(1, () => { throw Error("no"); }) === null);
check("W6 a running build owns its issue and the PR it opens", ownedByBuild([{ target: 5 }], 9, { issue: 5 }) && ownedByBuild([{ target: 5 }], 9, { branch: "feat/issue-5" }) && !ownedByBuild([{ target: 5 }], 9, { branch: "feat/issue-55" }));

const lc = { checkout: "a", parallel: { maxJobs: 3, checkouts: ["b"], mergeLane: { enabled: true, checkout: "m" } } };
check("W7 the merge lane is one more slot after the clones, outside the cap; on only when enabled with a checkout; a paused lane keeps its slot", laneSlotOf(lc) === 2 && capOf(lc) === 2 && laneCheckoutOf(lc) === "m" && laneOnOf(lc) && !laneOnOf({ checkout: "a", parallel: { mergeLane: { checkout: "m" } } }) && laneSlotOf({ checkout: "a", parallel: { mergeLane: { checkout: "m" } } }) === 1 && laneSlotOf({ checkout: "a", parallel: { mergeLane: { enabled: true } } }) === null && !laneOnOf({ checkout: "a", parallel: { mergeLane: { enabled: true } } }));
const who = (a) => a.login !== "me", R = (login, state) => ({ author: { login }, state });
check("W8 approved = someone else's last say is APPROVED", approvedByOthers([R("sam", "APPROVED")], who) && !approvedByOthers([R("me", "APPROVED")], who) && !approvedByOthers([R("sam", "APPROVED"), R("sam", "DISMISSED")], who) && approvedByOthers([R("kim", "CHANGES_REQUESTED"), R("sam", "APPROVED")], who));
const lane = { on: true, approved: true };
check("W9 the lane takes plain fixes of approved, unblocked PRs, one at a time", mergeLaneTakes({ kind: "fix" }, lane).ok && !mergeLaneTakes({ kind: "fix" }, { ...lane, approved: false }).ok && !mergeLaneTakes({ kind: "fix" }, { ...lane, blocked: true }).ok && !mergeLaneTakes({ kind: "fix" }, { ...lane, busy: true }).ok && !mergeLaneTakes({ kind: "fix" }, { ...lane, on: false }).ok && !mergeLaneTakes({ kind: "build" }, lane).ok && !mergeLaneTakes({ kind: "merge" }, lane).ok && !mergeLaneTakes({ kind: "fix", unstick: "x" }, lane).ok);

// ---- the real tick ----
const root = tempDir("workers-selftest"), data = join(root, "data"), cfgFile = join(root, "builder.config.json"), main = join(root, "main"), runDir = join(root, "run1");
mkdirSync(data, { recursive: true }); mkdirSync(main, { recursive: true }); mkdirSync(runDir, { recursive: true });
const gh = fakeGh(root);
const env = gh.env({ PITWALL_DATA: join(root, "pitwall"), BUILDER_CONFIG: cfgFile });
const live = (over = {}) => {
  writeFileSync(join(runDir, "run.log"), "{}\n"); writeFileSync(join(runDir, "heartbeat.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  return { kind: "fix", target: "9", title: "pr 9", pid: process.pid, startedAt: new Date().toISOString(), runDir, log: join(runDir, "run.log"), slot: 0, checkout: main, ...over };
};
const tick = ({ parallel, state = {} }) => {
  writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", dataDir: data, checkout: main, claudeCommand: "pitwall-no-such-cli", parallel }));
  writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", job: live(), prs: { 9: { issue: 1, branch: "fix/x", openedAt: "2026-01-01T00:00:00Z", handledAt: "2026-01-01T00:00:00Z" } }, ...state }));
  writeFileSync(join(data, "control.json"), "{}");
  gh.clearCalls();
  gh.setReply({ reply: {
    "api graphql": { data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [{ number: 5, title: "issue 5", updatedAt: "2026-01-01T00:00:00Z", author: { login: "me" }, labels: { nodes: [] } }] } } } },
    "pr list": [], "repo view": { defaultBranchRef: { name: "main" } }, "issue view": { updatedAt: "2026-01-01T00:00:00Z" },
  } });
  const r = run(join(HERE, "tick.mjs"), ["--config", cfgFile], env);
  return { r, calls: gh.calls(), st: JSON.parse(readFileSync(join(data, "state.json"), "utf8")) };
};
let x = tick({});
check("T1 default (one job): a running job ends the tick before any GitHub call, as before", x.r.code === 0 && x.calls.length === 0 && x.st.job?.pid === process.pid, { calls: x.calls, err: x.r.err });
const second = join(root, "second-missing");
x = tick({ parallel: { maxJobs: 2, checkouts: [second], cpuPct: 100 } });
check("T2 two jobs: the tick goes on, skips the PR the running job works on, and gives the next job the second checkout", x.calls.some((c) => c.startsWith("api graphql")) && !x.calls.some((c) => c.startsWith("pr view 9")) && x.st.lastReport?.some((r) => r.pr === 9 && /works on it now/.test(r.need)) && /parallel\.checkouts\[0\]/.test(x.st.waiting ?? ""), { waiting: x.st.waiting, calls: x.calls, err: x.r.err.slice(0, 400) });
x = tick({ parallel: { maxJobs: 2, checkouts: [second], cpuPct: 100 }, state: { job: live({ kind: "build", target: "5" }), prs: {} } });
check("T3 the issue a running build works on is not built twice", x.st.lastReport?.some((r) => r.issue === 5 && r.reason === "being built now") && /nothing to start/.test(x.st.waiting ?? ""), { report: x.st.lastReport, waiting: x.st.waiting });
x = tick({ parallel: { maxJobs: 2, checkouts: [second], cpuPct: 100 }, state: { checks: [{ kind: "build", target: "7", checkout: second, madeBy: "p/m", checkBy: { provider: "p", model: "m" }, at: "2026-01-01T00:00:00Z" }], retry: { "build:7": { n: 1, until: "2099-01-01T00:00:00Z", reason: "x" } } } });
check("T4 a checkout holding work that waits for its check gets no other job", /waits for its check/.test(x.st.waiting ?? ""), x.st.waiting);

x = tick({ state: { job: null, checks: [{ kind: "fix", target: "9", checkout: main, madeBy: "p/m", checkBy: { provider: "p", model: "m" }, at: "2026-01-01T00:00:00Z" }], retry: { "fix:9": { n: 1, until: "2099-01-01T00:00:00Z", reason: "x" } } } });
check("T5 a PR whose committed fix waits for its check gets no other job", x.st.lastReport?.some((r) => r.pr === 9 && /works on it now/.test(r.need)) && !x.calls.some((c) => c.startsWith("pr view 9")), { report: x.st.lastReport, err: x.r.err.slice(0, 300) });

x = tick({ parallel: { maxJobs: 2, checkouts: [second], cpuPct: 100 }, state: { job: null, checks: [{ kind: "build", target: "7", checkout: second, madeBy: "p/m", checkBy: { provider: "p", model: "m" }, at: "2026-01-01T00:00:00Z" }] } });
check("T6 a check runs in the clone that holds its commits, even when the first one is free", /parallel\.checkouts\[0\]/.test(x.st.waiting ?? "") && !x.st.job, { waiting: x.st.waiting, job: x.st.job });

const laneDir = join(root, "lane-missing");
x = tick({ parallel: { maxJobs: 1, mergeLane: { enabled: true, checkout: laneDir } } });
check("T7 every slot busy, merge lane on: the tick still reads GitHub for an approved PR, and starts nothing else", x.r.code === 0 && x.calls.some((c) => c.startsWith("api graphql")) && x.st.job?.pid === process.pid && !x.st.more?.length, { waiting: x.st.waiting, calls: x.calls, err: x.r.err.slice(0, 400) });
const laneReal = join(root, "lane"); mkdirSync(laneReal, { recursive: true });
x = tick({ parallel: { maxJobs: 2, checkouts: [second], cpuPct: 100, mergeLane: { enabled: true, checkout: laneReal } }, state: { more: [live({ target: "11", slot: 2, checkout: laneReal, mergeLane: true })] } });
check("T9 a running lane job does not use up a normal slot: the next job still gets the second checkout", /parallel\.checkouts\[0\]/.test(x.st.waiting ?? ""), { waiting: x.st.waiting, err: x.r.err.slice(0, 400) });
x = tick({ parallel: { maxJobs: 1, checkouts: [second], cpuPct: 100, mergeLane: { enabled: true, checkout: laneReal } }, state: { checks: [{ kind: "build", target: "7", checkout: second, madeBy: "p/m", checkBy: { provider: "p", model: "m" }, at: "2026-01-01T00:00:00Z" }] } });
check("T10 at the cap with the lane free, a check queued in another clone still waits", !x.st.more?.length && !/parallel\.checkouts\[0\]/.test(x.st.waiting ?? "") && x.st.job?.pid === process.pid, { waiting: x.st.waiting, more: x.st.more, err: x.r.err.slice(0, 400) });
x = tick({ parallel: { maxJobs: 1, mergeLane: { enabled: false, checkout: laneDir } } });
check("T8 merge lane off: a running job ends the tick before any GitHub call, as before", x.r.code === 0 && x.calls.length === 0, { calls: x.calls });

const fill = (on, busy, started, cap = 2) => fillAfterStart({ parallel: { fillSlots: on } }, new Set(busy), new Set(), started, 2, cap, 2);
check("F1 the first of two starts: one more check; the second: none; the lane never counts", fill(true, [], 0) && !fill(true, [0], 1) && fill(true, [2], 0) && fill(true, [0], 2));
check("F2 off, or one job at a time: no extra check", !fill(false, [], 0) && !fill(true, [], 0, 1));

// ---- the brain ----
writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", dataDir: data, checkout: main, parallel: { checkouts: [second] } }));
writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", job: live(), more: [live({ kind: "build", target: "5", slot: 1, checkout: second })] }));
const out = JSON.parse(run(join(HERE, "brain.mjs"), ["--json"], env).out);
check("B1 the brain sends every running job, the first stays the job", out.builderDetail.jobs?.length === 2 && out.builderDetail.job?.target === "9" && out.builderDetail.jobs[1].target === "5", out.builderDetail);
const vals = () => JSON.parse(run(join(HERE, "brain.mjs"), ["--json"], env).out).rules.values;
check("B3 filling a free slot is off by default and the panel can switch it on", vals()["builder.parallel.fillSlots"] === false && run(join(HERE, "brain.mjs"), ["set", "rule.builder.parallel.fillSlots", "true"], env).code === 0 && vals()["builder.parallel.fillSlots"] === true);
check("B2 Jobs at once is 1 by default; the panel can change it and the CPU limit, never the checkouts", vals()["builder.parallel.maxJobs"] === 1 && run(join(HERE, "brain.mjs"), ["set", "rule.builder.parallel.maxJobs", "3"], env).code === 0 && vals()["builder.parallel.maxJobs"] === 3 && run(join(HERE, "brain.mjs"), ["set", "rule.builder.parallel.checkouts", "/tmp/x"], env).code === 1 && run(join(HERE, "brain.mjs"), ["set", "rule.builder.parallel.cpuPct", "0"], env).code === 1);

try { rmDir(root); } catch {}
const failed = checks.filter((c) => !c.ok);
for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : `\n     got: ${JSON.stringify(c.got)?.slice(0, 900)}`}`);
console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
process.exit(failed.length ? 1 : 0);
