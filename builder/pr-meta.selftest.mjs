// node --test builder/pr-meta.selftest.mjs
// The job-end PR check against a fake gh: no real PR is read or changed.
import test from "node:test";
import assert from "node:assert/strict";
import { auditJobPrs, checkJobPrs, jobPrRefs } from "./pr-meta.mjs";
import { settingsFrom } from "./pr-setup.mjs";

const MAIN = "acme/app", DOCS = "acme/docs";
const s = settingsFrom({ assignee: "owner1", reviewers: "alice/bob/carol/owner1", skipHeads: "main", areaLabels: "apps/=Frontend" });

// prs: { "repo#n": pr }. Every call is recorded; writes must be POST adds.
function fakeGh(prs, { open = {} } = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    if (args[0] === "pr" && args[1] === "view") return JSON.stringify(prs[`${args[4]}#${args[2]}`]);
    if (args[0] === "pr" && args[1] === "list") return JSON.stringify(open[args[3]] ?? []);
    if (args[0] === "api") {
      assert.equal(args[1], "-X"); assert.equal(args[2], "POST", "only POST adds, never a replace or delete");
      const m = /^repos\/(.+)\/(issues|pulls)\/(\d+)\/(assignees|labels|requested_reviewers)$/.exec(args[3]);
      assert.ok(m, `unexpected api path ${args[3]}`);
      const pr = prs[`${m[1]}#${m[3]}`], vals = args.slice(4).filter((_, i) => i % 2 === 1).map((v) => v.split("=")[1]);
      if (m[4] === "assignees") pr.assignees.push(...vals.map((login) => ({ login })));
      if (m[4] === "labels") pr.labels.push(...vals.map((name) => ({ name })));
      if (m[4] === "requested_reviewers") pr.reviewRequests.push(...vals.map((login) => ({ login })));
      return "{}";
    }
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  return { gh, calls, writes: () => calls.filter((a) => a[0] === "api") };
}
const pr = (over = {}) => ({ number: 7, state: "OPEN", isDraft: false, author: { login: "owner1" }, title: "Docs: a line", headRefName: "docs/x",
  files: [{ path: "apps/web/page.tsx" }], assignees: [{ login: "owner1" }], labels: [{ name: "documentation" }], reviewRequests: [{ login: "carol" }], latestReviews: [], ...over });

test("missing reviewers and assignee are added; the author is never asked; nothing is removed", () => {
  const prs = { [`${DOCS}#7`]: pr({ repo: DOCS, assignees: [], reviewRequests: [{ login: "carol" }] }) };
  const f = fakeGh(prs), lines = [];
  const out = auditJobPrs({ refs: [{ repo: DOCS, number: 7 }], settings: s, gh: f.gh, log: (l) => lines.push(l) });
  assert.deepEqual(out[0].plan.reviewers, ["alice", "bob"]);
  assert.deepEqual(out[0].plan.assignees, ["owner1"]);
  assert.ok(out[0].result.ok);
  assert.ok(!f.writes().some((a) => a.join(" ").includes("owner1") && a[3].endsWith("requested_reviewers")), "author not asked to review");
  assert.deepEqual(prs[`${DOCS}#7`].reviewRequests.map((r) => r.login).sort(), ["alice", "bob", "carol"]);
  assert.deepEqual(prs[`${DOCS}#7`].labels.map((l) => l.name), ["documentation"], "labels untouched");
});

test("someone who already reviewed is not asked again", () => {
  const prs = { [`${MAIN}#7`]: pr({ reviewRequests: [], latestReviews: [{ author: { login: "alice" } }] }) };
  const f = fakeGh(prs);
  const [e] = auditJobPrs({ refs: [{ repo: MAIN, number: 7 }], settings: s, gh: f.gh });
  assert.deepEqual(e.plan.reviewers, ["bob", "carol"]);
});

test("drafts, closed PRs, other people's PRs and skipped heads are left alone", () => {
  const prs = {
    [`${MAIN}#1`]: pr({ number: 1, isDraft: true, reviewRequests: [] }),
    [`${MAIN}#2`]: pr({ number: 2, state: "MERGED", reviewRequests: [] }),
    [`${MAIN}#3`]: pr({ number: 3, author: { login: "alice" }, reviewRequests: [] }),
    [`${MAIN}#4`]: pr({ number: 4, headRefName: "main", reviewRequests: [] }),
  };
  const f = fakeGh(prs);
  const out = auditJobPrs({ refs: [1, 2, 3, 4].map((number) => ({ repo: MAIN, number })), settings: s, gh: f.gh });
  assert.deepEqual(out.map((e) => e.skip), ["draft", "not open", "not the owner's PR", "head main is on the skip list"]);
  assert.equal(f.writes().length, 0);
});

test("empty labels raise one needs-you line and no label is guessed", () => {
  const prs = { [`${MAIN}#7`]: pr({ labels: [], reviewRequests: [{ login: "alice" }, { login: "bob" }, { login: "carol" }] }) };
  const f = fakeGh(prs), needs = [];
  const [e] = auditJobPrs({ refs: [{ repo: MAIN, number: 7 }], settings: s, gh: f.gh, needsYou: (k, t) => needs.push([k, t]) });
  assert.equal(e.needsLabels, true);
  assert.equal(needs.length, 1);
  assert.match(needs[0][1], /no labels/);
  assert.equal(f.writes().length, 0, "apps/ would map to Frontend, but labels are never added here");
});

test("dry run and a switched-off setting change nothing", () => {
  const prs = { [`${MAIN}#7`]: pr({ reviewRequests: [] }) };
  const f = fakeGh(prs);
  const [e] = auditJobPrs({ refs: [{ repo: MAIN, number: 7 }], settings: s, gh: f.gh, dry: true });
  assert.deepEqual(e.plan.reviewers, ["alice", "bob", "carol"]);
  assert.equal(f.writes().length, 0);
  const needs = [];
  auditJobPrs({ refs: [{ repo: MAIN, number: 7 }], settings: s, gh: fakeGh({ [`${MAIN}#7`]: pr({ labels: [] }) }).gh, dry: true, needsYou: () => needs.push(1) });
  assert.equal(needs.length, 0, "a dry run raises no alert");
  assert.deepEqual(auditJobPrs({ refs: [{ repo: MAIN, number: 7 }], settings: { ...s, on: false }, gh: f.gh }), []);
});

test("a gh failure on one PR is logged and the next PR is still checked", () => {
  const prs = { [`${MAIN}#8`]: pr({ number: 8, reviewRequests: [] }) };
  const f = fakeGh(prs), lines = [];
  const out = auditJobPrs({ refs: [{ repo: MAIN, number: 99 }, { repo: MAIN, number: 8 }], settings: s, gh: f.gh, log: (l) => lines.push(l) });
  assert.match(out[0].skip, /^error/);
  const needs = [];
  auditJobPrs({ refs: [{ repo: MAIN, number: 99 }], settings: s, gh: f.gh, needsYou: (k) => needs.push(k) });
  assert.deepEqual(needs, [`pr-check-${MAIN}-99`], "a failed check raises one alert");
  assert.ok(out[1].result.ok);
});

test("the job's PRs: result.pr, the fix target, result.prs and any of the owner's PRs opened since the job started", () => {
  const job = { kind: "build", target: 3354, startedAt: "2026-01-02T10:00:00Z" };
  const open = {
    [MAIN]: [{ number: 50, author: { login: "owner1" }, createdAt: "2026-01-02T10:30:00Z" }],
    [DOCS]: [{ number: 9, author: { login: "owner1" }, createdAt: "2026-01-02T11:00:00Z" },
      { number: 8, author: { login: "owner1" }, createdAt: "2026-01-01T09:00:00Z" },
      { number: 10, author: { login: "alice" }, createdAt: "2026-01-02T11:00:00Z" }],
  };
  const refs = jobPrRefs({ result: { pr: 50, prs: [{ repo: DOCS, number: 9 }, { repo: "other/repo", number: 1 }] }, job, repos: [MAIN, DOCS], owner: "owner1", listOpen: (r) => open[r] });
  assert.deepEqual(refs, [{ repo: MAIN, number: 50 }, { repo: DOCS, number: 9 }], "older PRs, other people's and unknown repos are out");
  const fix = jobPrRefs({ result: { pr: null }, job: { kind: "fix", target: 12, startedAt: "x" }, repos: [MAIN, DOCS], owner: "owner1" });
  assert.deepEqual(fix, [{ repo: MAIN, number: 12 }]);
});

test("checkJobPrs end to end: the docs PR a build opened gets its reviewers", () => {
  const prs = { [`${MAIN}#50`]: pr({ number: 50, reviewRequests: [{ login: "alice" }, { login: "bob" }, { login: "carol" }] }),
    [`${DOCS}#9`]: pr({ number: 9, reviewRequests: [{ login: "carol" }] }) };
  const f = fakeGh(prs, { open: { [DOCS]: [{ number: 9, author: { login: "owner1" }, createdAt: "2026-01-02T11:00:00Z" }] } });
  const out = checkJobPrs({ result: { pr: 50 }, job: { kind: "build", target: 1, startedAt: "2026-01-02T10:00:00Z" }, repos: [MAIN, DOCS], settings: s, gh: f.gh });
  assert.equal(out.length, 2);
  assert.deepEqual(out.find((e) => e.repo === DOCS).plan.reviewers, ["alice", "bob"]);
  assert.ok(f.writes().every((a) => a[3].startsWith(`repos/${DOCS}/`)), "the complete main PR is not written to");
});
