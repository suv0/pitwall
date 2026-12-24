// node --test builder/pr-setup.selftest.mjs
// The fixture is a real draft-delivery PR that was opened with no assignee, labels or reviewers; the expected plan is
// what was later added to it by hand. A fake transport stands in for GitHub, so no real PR is touched.
import test from "node:test";
import assert from "node:assert/strict";
import { applySetup, emptyPlan, parseMap, planSetup, settingsFrom, setupDue, wantedLabels } from "./pr-setup.mjs";
import { publishDraft } from "./draft-delivery.mjs";

const TEAM = {
  assignee: "owner1",
  reviewers: "SifatIbna/Shusmoy108/tanmoyAtb/iliasahmed/AquiburRKhan/bbbraihan",
  reviewersOnDrafts: false,
  skipHeads: "development/staging/main",
  areaLabels: "apps/=Frontend; packages/ui/=Frontend; packages/api/=Frontend; services/backend/=Backend; infrastructure/=Platform; .github/workflows/=Platform; Dockerfile=Platform; docs=documentation",
  moduleLabels: "payments=Payment Module; billing=Billing Module; listing=Listing Module; order=Order Module; checkout=Payment Module,Order Module; watch-references=Watch References Module",
  kindLabels: "fix=bug; feat=enhancement",
};
const REPO_LABELS = ["bug", "enhancement", "Backend", "Frontend", "Platform", "documentation", "Billing Module", "Payment Module", "Order Module", "Watch References Module", "Blocked"];
const bare = (over = {}) => ({
  number: 2935, author: { login: "owner1" }, isDraft: false,
  title: "[BE] Billing: compare the full protected fee (#2843)", headRefName: "fix/pitwall-draft-billing-quote-total-2843",
  files: ["services/backend/src/modules/billing/application/price-sale.use-case.ts", "services/backend/src/modules/billing/settings.ts"].map((path) => ({ path })),
  assignees: [], labels: [], reviewRequests: [], latestReviews: [{ author: { login: "kody-ai" } }], ...over,
});
const s = settingsFrom(TEAM);

function fakeGitHub(pr, { refuse = [] } = {}) {
  const calls = [];
  const t = {
    addAssignees: (xs) => { calls.push(["assignees", xs]); pr.assignees.push(...xs.map((login) => ({ login }))); },
    addLabels: (xs) => { calls.push(["labels", xs]); pr.labels.push(...xs.map((name) => ({ name }))); },
    addReviewers: (xs) => { calls.push(["reviewers", xs]); if (xs.some((x) => refuse.includes(x))) throw new Error("422 not a collaborator"); pr.reviewRequests.push(...xs.map((login) => ({ login }))); },
    read: () => structuredClone(pr),
  };
  return { t, calls, pr };
}

test("the stripped PR plans exactly what was added by hand, and a second run plans nothing", () => {
  const plan = planSetup(bare(), s, REPO_LABELS);
  assert.deepEqual(plan.assignees, ["owner1"]);
  assert.deepEqual([...plan.labels].sort(), ["Backend", "Billing Module", "bug"]);
  assert.deepEqual(plan.reviewers, ["SifatIbna", "Shusmoy108", "tanmoyAtb", "iliasahmed", "AquiburRKhan", "bbbraihan"]);
  const gh = fakeGitHub(bare());
  const r = applySetup(plan, gh.t);
  assert.equal(r.ok, true);
  assert.deepEqual(r.failed, []);
  assert.ok(emptyPlan(planSetup(gh.pr, s, REPO_LABELS)), "idempotent");
});

test("a draft gets the assignee and labels; reviewers wait until it is ready", () => {
  const plan = planSetup(bare({ isDraft: true }), s, REPO_LABELS);
  assert.deepEqual(plan.reviewers, []);
  assert.equal(plan.assignees.length, 1);
  assert.equal(plan.labels.length, 3);
  assert.ok(plan.notes.some((n) => /ready/.test(n)));
  assert.equal(planSetup(bare({ isDraft: true }), settingsFrom({ ...TEAM, reviewersOnDrafts: true }), REPO_LABELS).reviewers.length, 6);
});

test("never re-requests a reviewer who already reviewed, never the author, never removes anything", () => {
  const pr = bare({ author: { login: "bbbraihan" }, labels: [{ name: "urgent" }], latestReviews: [{ author: { login: "SifatIbna" } }], reviewRequests: [{ login: "tanmoyAtb" }] });
  const plan = planSetup(pr, s, REPO_LABELS);
  assert.deepEqual(plan.reviewers, ["Shusmoy108", "iliasahmed", "AquiburRKhan"]);
  const gh = fakeGitHub(pr);
  applySetup(plan, gh.t);
  assert.ok(gh.pr.labels.some((l) => l.name === "urgent"));
});

test("labels that don't exist are named, not created; release heads and the off switch skip", () => {
  const plan = planSetup(bare(), settingsFrom({ ...TEAM, kindLabels: "fix=type: bug" }), REPO_LABELS);
  assert.ok(!plan.labels.includes("type: bug"));
  assert.ok(plan.notes.some((n) => n.includes("type: bug")));
  assert.ok(planSetup(bare({ headRefName: "development" }), s, REPO_LABELS).skip);
  assert.ok(planSetup(bare(), settingsFrom({ ...TEAM, on: false }), REPO_LABELS).skip);
});

test("one refused reviewer doesn't stop the others, and the read-back reports it", () => {
  const pr = bare();
  const gh = fakeGitHub(pr, { refuse: ["iliasahmed"] });
  const r = applySetup(planSetup(pr, s, REPO_LABELS), gh.t);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["reviewer iliasahmed"]);
  assert.equal(gh.pr.reviewRequests.length, 5);
});

test("a PR that already has a kind label gets no second one", () => {
  const plan = planSetup(bare({ labels: [{ name: "enhancement" }] }), s, REPO_LABELS);
  assert.ok(!plan.labels.includes("bug"));
  assert.deepEqual([...plan.labels].sort(), ["Backend", "Billing Module"]);
});

test("area, module and kind matching", () => {
  assert.deepEqual(parseMap("a/=X, Y; b=Z\nbad; =no"), [["a/", ["X", "Y"]], ["b", ["Z"]]]);
  const L = (files, title, branch) => wantedLabels({ files, title, headRefName: branch }, s).sort();
  assert.deepEqual(L(["apps/marketplace/src/a.tsx"], "[FE] Checkout: pay button", "feat/x"), ["Frontend", "Order Module", "Payment Module", "enhancement"]);
  assert.deepEqual(L(["docs"], "chore(docs): pin", "chore/pin"), ["documentation"]);
  assert.deepEqual(L(["scripts/docs-sync.mjs", "infrastructure/x/Dockerfile.dev"], "[Platform] Watch references: x", "fix/y"), ["Platform", "Watch References Module", "bug"]);
});

test("the tick looks at a PR once as a draft and once when ready", () => {
  assert.equal(setupDue(undefined, { isDraft: true }), true);
  assert.equal(setupDue({ draft: "t" }, { isDraft: true }), false);
  assert.equal(setupDue({ draft: "t" }, { isDraft: false }), true);
  assert.equal(setupDue({ ready: "t" }, { isDraft: false }), false);
  assert.equal(setupDue({ nextTry: new Date(Date.now() + 60_000).toISOString() }, { isDraft: false }), false);
});

test("draft delivery runs the setup after GitHub verifies the draft, and a setup failure does not fail the delivery", () => {
  const head = "a".repeat(40), baseSha = "b".repeat(40);
  const policy = { repo: "o/r", base: "main", prefix: "fix/", paths: ["src/a.mjs"], publication: "draft" };
  const request = { repo: "o/r", base: "main", branch: "fix/pitwall-draft-x", head, baseSha, title: "t", body: "b",
    checks: { head, passed: true }, codes: { provider: "codex", model: "m1" }, review: { provider: "claude", model: "m2", head, verdict: "pass" } };
  const snap = { repo: "o/r", visibility: "PRIVATE", remoteBase: baseSha, parents: [baseSha], localHead: head, clean: true, paths: ["src/a.mjs"] };
  const pr = { isDraft: true, state: "OPEN", headRefOid: head, headRefName: request.branch, baseRefName: "main", url: "https://github.com/o/r/pull/7" };
  let pushed = false;
  const transport = (setup) => ({ snapshot: () => snap, remoteHead: () => (pushed ? head : null), push: () => { pushed = true; }, find: () => null, create: () => pr, setup });
  const ok = publishDraft(policy, request, transport((p) => ({ ok: true, url: p.url })));
  assert.deepEqual(ok.setup, { ok: true, url: pr.url });
  pushed = false;
  const bad = publishDraft(policy, request, transport(() => { throw new Error("gh down"); }));
  assert.equal(bad.setup.ok, false);
  assert.match(bad.setup.error, /gh down/);
});

test("the tick step: dry run writes nothing, a real run marks the phase, three failures raise one alert", async () => {
  const { setupOpenPrs } = await import("./pr-setup.mjs");
  const pr = bare();
  const writes = [];
  const gh = (args) => {
    if (args[0] === "label") return JSON.stringify(REPO_LABELS.map((name) => ({ name })));
    if (args[0] === "pr" && args[1] === "view") return JSON.stringify(pr);
    if (args[0] === "api") { writes.push(args); const kind = args[3].split("/").pop(), vals = args.filter((a, i) => args[i - 1] === "-f").map((a) => a.split("=")[1]);
      if (kind === "assignees") pr.assignees.push(...vals.map((login) => ({ login })));
      if (kind === "labels") pr.labels.push(...vals.map((name) => ({ name })));
      if (kind === "requested_reviewers") pr.reviewRequests.push(...vals.map((login) => ({ login })));
      return "{}"; }
    throw new Error("unexpected " + args.join(" "));
  };
  const store = { 999: { ready: "old" } }, logs = [];
  setupOpenPrs({ prs: [{ number: 2935, isDraft: false, headRefName: pr.headRefName }], store, repo: "o/r", settings: s, gh, dry: true, log: (l) => logs.push(l) });
  assert.equal(writes.length, 0);
  assert.ok(!store[2935]?.ready && !store[999], "dry marks nothing; closed PRs are dropped");
  assert.match(logs[0], /would add assignee owner1; labels .*; reviewers SifatIbna/);
  setupOpenPrs({ prs: [{ number: 2935, isDraft: false, headRefName: pr.headRefName }], store, repo: "o/r", settings: s, gh, log: (l) => logs.push(l) });
  assert.equal(writes.length, 3);
  assert.ok(store[2935].ready);
  setupOpenPrs({ prs: [{ number: 2935, isDraft: false }], store, repo: "o/r", settings: s, gh });
  assert.equal(writes.length, 3, "nothing again once ready");

  const alerts = [], st = {};
  const broken = (args) => { if (args[0] === "label") return "[]"; if (args[1] === "view") return JSON.stringify(bare()); throw new Error("HTTP 500"); };
  for (let i = 0; i < 3; i++) { if (st[1]) delete st[1].nextTry; setupOpenPrs({ prs: [{ number: 1, isDraft: false }], store: st, repo: "o/r", settings: s, gh: broken, alert: (k, t) => alerts.push(k) }); }
  assert.equal(st[1].fails, 3);
  assert.deepEqual(alerts, ["pr-setup-1"]);
});

test("reviewers can be held for a ready PR; a held one stays due", async () => {
  const { setupOpenPrs } = await import("./pr-setup.mjs");
  const s = settingsFrom(TEAM), pr = { number: 7, isDraft: false, headRefName: "fix/x", author: { login: "owner1" }, files: [], assignees: [], labels: [], reviewRequests: [], latestReviews: [] };
  const plan = planSetup(pr, { ...s, holdReviewers: () => "the check is running" }, []);
  assert.deepEqual(plan.reviewers, []);
  assert.equal(plan.held, "the check is running");
  assert.ok(planSetup(pr, { ...s, holdReviewers: () => null }, []).reviewers.length);
  const store = {};
  const gh = (args) => args[0] === "label" ? "[]" : args[1] === "view" ? JSON.stringify({ ...pr, assignees: [{ login: "owner1" }] }) : "";
  setupOpenPrs({ prs: [pr], store, repo: "o/r", settings: { ...s, holdReviewers: () => "waiting" }, gh });
  assert.equal(store[7].ready, undefined);
  assert.ok(Date.parse(store[7].nextTry) > Date.now());
});
