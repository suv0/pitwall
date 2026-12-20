// node builder/merge-check.selftest.mjs: an approval on an older commit (merge.laterCommits) and holds judged under
// older merge rules. Pure checks, then the real tick in a dry run against a fake gh. Exits 1 on any failure.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGh, rmDir, run, tempDir } from "../core/testkit.mjs";
import { judgeAgain, laterCheck, laterMode, rulesSig, standingApproval } from "./merge-check.mjs";
import { roleFor } from "../core/providers.mjs";
import { REQUIREMENTS } from "../core/peer-route.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });
const person = (a) => !!a?.login && a.login !== "me" && !/\[bot\]$/.test(a.login);
const old = "a".repeat(40), head = "b".repeat(40);
const rv = (login, state, oid, at) => ({ author: { login }, state, commit: { oid }, submittedAt: at });

// ---- pure parts ----
check("P1 default mode is approval; anything unknown is approval", laterMode(undefined) === "approval" && laterMode("yes") === "approval" && laterMode("check") === "check");
const a1 = standingApproval([rv("ann", "APPROVED", old, "2026-01-01T00:00:00Z"), rv("me", "APPROVED", head, "2026-01-03T00:00:00Z"), rv("bot[bot]", "APPROVED", head, "2026-01-03T00:00:00Z")], person);
check("P2 only someone else's approval counts, never yours or a bot's", a1?.author.login === "ann", a1);
check("P3 a later change request or dismissal takes the approval away", !standingApproval([rv("ann", "APPROVED", old, "2026-01-01T00:00:00Z"), rv("ann", "CHANGES_REQUESTED", old, "2026-01-02T00:00:00Z")], person) && !standingApproval([rv("ann", "APPROVED", old, "2026-01-01T00:00:00Z"), rv("ann", "DISMISSED", old, "2026-01-02T00:00:00Z")], person));
check("P4 approval mode never starts the job", laterCheck({ mode: "approval", approval: a1, head }) === null);
check("P5 check mode: an approval on an older commit starts it", laterCheck({ mode: "check", approval: a1, head })?.approved === old);
const onHead = rv("ann", "APPROVED", head, "2026-01-02T00:00:00Z");
check("P6 an approval of the newest commit is an ordinary merge", laterCheck({ mode: "check", approval: onHead, head }) === null);
check("P7 the newest commit approved before a fold is checked too", laterCheck({ mode: "check", approval: onHead, head, lastFoldAt: "2026-01-03T00:00:00Z" })?.folded === true);
check("P8 a fresh approval after the fold is an ordinary merge again", laterCheck({ mode: "check", approval: onHead, head, lastFoldAt: "2026-01-01T00:00:00Z" }) === null);
const s1 = rulesSig(["prompt", "squash"]), s2 = rulesSig(["prompt changed", "squash"]);
check("P9 the rules signature changes with the rules", s1 !== s2 && s1 === rulesSig(["prompt", "squash"]));
const p1 = { holdJudgedHead: head, holdRules: s1, holdCard: { head, level: "major" }, triesKey: `held:${head}`, tries: { n: 1 } };
const S2 = { held: s2, later: s1 };
check("P10 a hold under older rules is judged again once", judgeAgain(p1, head, S2, false) && !p1.holdJudgedHead && !p1.holdCard && p1.tries.n === 0 && !judgeAgain({ ...p1, holdJudgedHead: head, holdRules: s1 }, head, S2, false), p1);
check("P11 never when you chose to keep holding that commit, or when the rules are the same", !judgeAgain({ holdJudgedHead: head, holdRules: s1 }, head, S2, true) && !judgeAgain({ holdJudgedHead: head, holdRules: s2 }, head, S2, false));
check("P11b each kind has its own rules: a change to the later rules leaves a held-merge judgement alone", !judgeAgain({ holdJudgedHead: head, holdRules: s1, holdCard: { head, level: "major" } }, head, { held: s1, later: s2 }, false));
const p2 = { laterJudgedHead: head, laterRules: s1, laterHold: "x" };
check("P12 a later-commits hold is judged again the same way", judgeAgain(p2, head, { held: s1, later: s2 }, false) && !p2.laterJudgedHead && !p2.laterHold);

// ---- the real tick, dry run, fake GitHub ----
const root = tempDir("merge-check-selftest"), data = join(root, "data"), cfgFile = join(root, "builder.config.json");
mkdirSync(data, { recursive: true });
const gh = fakeGh(root);
const pr = { number: 9, title: "pr 9", state: "OPEN", isDraft: false, headRefOid: head, headRefName: "feat/x", baseRefName: "main", reviewDecision: "APPROVED", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", comments: [], labels: [], statusCheckRollup: [], reviews: [rv("ann", "APPROVED", old, "2026-01-01T00:00:00Z")] };
const replies = (over = {}) => ({
  "pr view": { ...pr, ...over },
  "repo view": { defaultBranchRef: { name: "main" } },
  "pr list": [],
  "api graphql": { data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [] }, pullRequest: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } } } } } },
  "api --paginate repos/o/r/commits": JSON.stringify({ name: "CI", status: "completed", conclusion: "success" }) + "\n",
  "api repos/o/r/commits": "",
});
const dry = ({ mode, over, rec = {}, control = {}, trusted = ["ann", "bob"] } = {}) => {
  writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", trustedAuthors: trusted, dataDir: data, checkout: root, merge: { enabled: true, ...(mode ? { laterCommits: mode } : {}) } }));
  writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", prs: { 9: { openedAt: "2026-01-01T00:00:00Z", handledAt: "2099-01-01T00:00:00Z", ...rec } } }));
  writeFileSync(join(data, "control.json"), JSON.stringify(control));
  gh.clearCalls(); gh.setReply({ reply: replies(over) });
  const r = run(join(HERE, "tick.mjs"), ["--dry", "--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") }));
  let plan = {}; try { plan = JSON.parse(r.out.slice(r.out.indexOf("{\n"))); } catch {}
  return { r, plan, calls: gh.calls() };
};
let d = dry();
check("T1 default: an approval on an older commit waits for a new one, no job", !d.plan.wouldStart && /waits for an approval on this commit/.test(JSON.stringify(d.plan.report)), d.plan);
d = dry({ mode: "check" });
check("T2 check mode: the later job is due, with the approved commit", d.plan.wouldStart?.kind === "later" && d.plan.wouldStart.approved === old && !d.calls.some((c) => c.startsWith("pr merge")), d.plan);
d = dry({ mode: "check", trusted: [] });
check("T2b an approval from someone outside trustedAuthors never starts it", d.plan.wouldStart?.kind !== "later", d.plan);
d = dry({ mode: "check", over: { mergeStateStatus: "BLOCKED" } });
check("T3 GitHub's own rules still win: blocked means wait, no job", !d.plan.wouldStart && /GitHub has not cleared/.test(JSON.stringify(d.plan.report)), d.plan);
d = dry({ mode: "check", over: { reviewDecision: "CHANGES_REQUESTED", reviews: [rv("ann", "APPROVED", old, "2026-01-01T00:00:00Z"), rv("bob", "CHANGES_REQUESTED", old, "2026-01-02T00:00:00Z")] } });
check("T4 a standing change request: no later job", d.plan.wouldStart?.kind !== "later", d.plan);
d = dry({ mode: "check", rec: { laterJudgedHead: head, laterRules: "x", laterHold: "a new screen nobody reviewed" } });
check("T5 a hold under older rules is judged again", d.plan.wouldStart?.kind === "later", d.plan);
d = dry({ mode: "check", rec: { laterJudgedHead: head, laterRules: "x", laterHold: "a new screen", rejudgedHead: head } });
check("T6 only once per commit", !d.plan.wouldStart && /held: a new screen/.test(JSON.stringify(d.plan.report)), d.plan);
d = dry({ mode: "check", over: { reviews: [rv("ann", "APPROVED", head, "2026-01-01T00:00:00Z")] }, rec: { lastFoldAt: "2026-01-02T00:00:00Z" } });
check("T7 a fold after the approval goes through the job, never the instant merge", d.plan.wouldStart?.kind === "later" && d.plan.wouldStart.folded === true, d.plan);
d = dry({ over: { reviews: [rv("ann", "APPROVED", head, "2026-01-01T00:00:00Z")] }, rec: { lastFoldAt: "2026-01-02T00:00:00Z" } });
check("T8 default mode keeps asking for a fresh approval after a fold", !d.plan.wouldStart && /fresh approval/.test(JSON.stringify(d.plan.report)), d.plan);

{
  writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", trustedAuthors: ["ann"], dataDir: data, checkout: join(root, "missing"), merge: { enabled: true } }));
  writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", prs: { 9: { openedAt: "2026-01-01T00:00:00Z", handledAt: "2099-01-01T00:00:00Z" } } }));
  writeFileSync(join(data, "control.json"), "{}");
  const paged = replies({ reviews: [rv("ann", "APPROVED", head, "2026-01-01T00:00:00Z")] });
  paged["api graphql"] = { data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [] }, pullRequest: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: true } } } } } };
  gh.clearCalls(); gh.setReply({ reply: paged });
  run(join(HERE, "tick.mjs"), ["--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") }));
  const p = JSON.parse(readFileSync(join(data, "state.json"), "utf8")).prs[9];
  const brainOut = JSON.parse(run(join(HERE, "brain.mjs"), ["--json"], { ...process.env, BUILDER_CONFIG: cfgFile, PITWALL_DATA: join(root, "pitwall-brain") }).out);
  const row = brainOut.builderDetail.openPrs.find((x) => x.n === 9);
  const later = { ...paged, "pr view": { ...paged["pr view"], reviews: [rv("ann", "APPROVED", old, "2026-01-01T00:00:00Z")] } };
  writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", trustedAuthors: ["ann"], dataDir: data, checkout: join(root, "missing"), merge: { enabled: true, laterCommits: "check" } }));
  writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", prs: { 9: { openedAt: "2026-01-01T00:00:00Z", handledAt: "2099-01-01T00:00:00Z" } } }));
  gh.setReply({ reply: later });
  run(join(HERE, "tick.mjs"), ["--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") }));
  const q = JSON.parse(readFileSync(join(data, "state.json"), "utf8")).prs[9];
  check("T15 the same wait on an approval of an older commit is a review wait too", q.reviewWait === q.wait && /review threads/.test(q.wait ?? ""), q);
  check("T14 an approved, green PR waiting on review threads tells the panel with reviewWait, and no merge starts", p.reviewWait === p.wait && /review threads/.test(p.wait) && row?.reviewWait === true && !gh.calls().some((c) => c.startsWith("pr merge")), { p, row });
}

check("T12 the later job is routed as builder work, never as a quick job", roleFor({ kind: "later" }) === "builder" && REQUIREMENTS.later === REQUIREMENTS.build);

// A later job that ended: its judgement, the commit and the rules it was made under are kept, and the PR waits.
{
  const runDir = join(root, "run-later");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "run.log"), '{"type":"runner_exit","code":0}\n');
  writeFileSync(join(runDir, "result.json"), JSON.stringify({ outcome: "held", holdPoint: "a new screen nobody reviewed" }));
  writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", trustedAuthors: ["ann"], dataDir: data, checkout: join(root, "missing"), merge: { enabled: true, laterCommits: "check" } }));
  const sig = rulesSig([readFileSync(join(HERE, "prompts", "later.md"), "utf8"), "squash", "check"]);
  writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r", job: { kind: "later", target: "9", title: "pr 9", head, rules: sig, runDir, log: join(runDir, "run.log"), pid: 2 ** 22 + 7, startedAt: new Date().toISOString() }, prs: { 9: { openedAt: "2026-01-01T00:00:00Z", handledAt: "2026-01-01T00:00:00Z" } } }));
  writeFileSync(join(data, "control.json"), "{}");
  gh.setReply({ reply: replies() });
  run(join(HERE, "tick.mjs"), ["--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") }));
  const p = JSON.parse(readFileSync(join(data, "state.json"), "utf8")).prs[9];
  check("T13 a finished later job keeps its judgement, commit and rules, and the PR says why it waits", p.laterJudgedHead === head && p.laterRules === sig && p.laterHold === "a new screen nobody reviewed" && /^held: a new screen/.test(p.wait ?? ""), { p, st: JSON.parse(readFileSync(join(data, "state.json"), "utf8")).waiting });
}

// ---- prompts and the brain ----
const later = readFileSync(join(HERE, "prompts", "later.md"), "utf8"), fix = readFileSync(join(HERE, "prompts", "fix.md"), "utf8");
check("T9 the later prompt merges pinned to the head and never with --admin", /match-head-commit/.test(later) && /Never `--admin`/.test(later));
check("T10 in check mode a fix job never re-asks an approver just because it pushed", /never re-request someone who approved just because you pushed/.test(fix));
const bEnv = { ...process.env, BUILDER_CONFIG: cfgFile, PITWALL_DATA: join(root, "pitwall-brain") };
const row = JSON.parse(run(join(HERE, "brain.mjs"), ["--json"], bEnv).out).rules.catalog.find((r) => r.key === "builder.merge.laterCommits");
const okSet = run(join(HERE, "brain.mjs"), ["set", "rule.builder.merge.laterCommits", "check"], bEnv), badSet = run(join(HERE, "brain.mjs"), ["set", "rule.builder.merge.laterCommits", "always"], bEnv);
check("T11 Settings: Wait for a new approval by default, Check needs a confirm, bad values refused", row?.default === "approval" && row.confirm?.values?.includes("check") && okSet.code === 0 && badSet.code === 1, { row, okSet, badSet });

try { rmDir(root); } catch {}
const failed = checks.filter((c) => !c.ok);
for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : `\n     got: ${JSON.stringify(c.got)?.slice(0, 800)}`}`);
console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
process.exit(failed.length ? 1 : 0);
