// node core/docs-wait.selftest.mjs: docs first. Which docs PRs a PR body waits on, their state, and when the wait is over.
import assert from "node:assert/strict";
import { declaredDocsPrs, docsFirstConfig, docsHold, docsOutcome, docsSettled, docsState, docsWaitLine, MISSING } from "./docs-wait.mjs";

let n = 0; const ok = (name, fn) => { fn(); n++; console.log(`ok ${n} ${name}`); };
const D = "acme/docs";

ok("the config is off unless a real owner/name is set", () => {
  assert.equal(docsFirstConfig(undefined).repo, "");
  assert.equal(docsFirstConfig({ repo: "not a repo" }).repo, "");
  assert.equal(docsFirstConfig({ repo: "acme/docs; rm -rf /" }).repo, "");
  assert.deepEqual(docsFirstConfig({ repo: " acme/docs " }), { repo: "acme/docs", base: "main" });
  assert.equal(docsFirstConfig({ repo: D, base: "master" }).base, "master");
});

ok("only dependency wording counts", () => {
  assert.deepEqual(declaredDocsPrs("Waits for Docs PR 12", D), [12]);
  assert.deepEqual(declaredDocsPrs("Depends on https://github.com/acme/docs/pull/7", D), [7]);
  assert.deepEqual(declaredDocsPrs("Blocked by Docs PR #3\nwaits on acme/docs/pull/4", D), [3, 4]);
  assert.deepEqual(declaredDocsPrs("Needs review, see Docs PR 5", D), [], "a plain 'needs' line is no dependency");
  assert.deepEqual(declaredDocsPrs("Waits for xacme/docs/pull/7", D), [], "another repository whose name ends the same is not the docs repository");
  assert.deepEqual(declaredDocsPrs("See Docs PR 12 for the background", D), [], "a cited docs PR holds nothing");
  assert.deepEqual(declaredDocsPrs("Waits for https://github.com/other/docs/pull/9", D), [], "another repository's PR is not the docs repository");
  assert.deepEqual(declaredDocsPrs("Waits for Docs PR 12", ""), [], "off");
  assert.deepEqual(declaredDocsPrs("Waits for Docs 12\nBlocked on Docs #13\nwaits for acme/docs#14", D), [12, 13, 14], "the short forms mean the docs repository too");
  assert.deepEqual(declaredDocsPrs("Waits for PR 3 and Docs PRs 4 and 5", D), [4, 5], "a code PR on the same line is not a docs PR");
  assert.deepEqual(declaredDocsPrs("Waits for Docs issue 6", D), [], "an issue is no PR");
});

ok("a docs PR is merged only into the docs base", () => {
  assert.equal(docsState({ state: "closed", merged_at: "t", base: { ref: "main" } }, "main"), "merged");
  assert.equal(docsState({ state: "closed", merged_at: "t", base: { ref: "draft" } }, "main"), "closed");
  assert.equal(docsState({ state: "closed", merged_at: null }, "main"), "closed");
  assert.equal(docsState({ state: "open" }, "main"), "open");
  assert.equal(docsState(null, "main"), "unknown");
});

const gh = { 1: { state: "open" }, 2: { state: "closed", merged_at: "t", base: { ref: "main" } }, 3: { state: "closed", merged_at: null } };
const fetchPr = (x) => gh[x] ?? null;

ok("open, closed and unreadable docs PRs hold; merged ones don't", () => {
  const cfg = { repo: D };
  assert.deepEqual(docsHold({ body: "Waits for Docs PR 1\nWaits for Docs PR 2", repo: "acme/app", cfg, fetchPr }).holding, [1]);
  assert.deepEqual(docsHold({ body: "Waits for Docs PR 3", repo: "acme/app", cfg, fetchPr }).closed, [3]);
  assert.deepEqual(docsHold({ body: "Waits for Docs PR 99", repo: "acme/app", cfg, fetchPr }).unknown, [99]);
  assert.deepEqual(docsHold({ body: "", repo: "acme/app", cfg, fetchPr, extra: [1, "x", -2] }).holding, [1]);
  assert.deepEqual(docsHold({ body: "Waits for Docs PR 1", repo: D, cfg, fetchPr }).holding, [], "the docs repository never waits on itself");
  assert.deepEqual(docsHold({ body: "Waits for Docs PR 1", repo: "acme/app", cfg: {}, fetchPr }).holding, [], "off");
});

ok("the wait is over once no docs PR is open", () => {
  assert.equal(docsSettled([2, 3], { repo: D }, fetchPr), true);
  assert.equal(docsSettled([1, 2], { repo: D }, fetchPr), false);
  assert.equal(docsSettled([99], { repo: D }, fetchPr), false, "an unreadable docs PR keeps the wait");
});

ok("the outcome: open while any is open or unreadable, closed when one was shut unmerged, merged when all are in", () => {
  assert.equal(docsOutcome([1, 2], { repo: D }, fetchPr), "open");
  assert.equal(docsOutcome([99], { repo: D }, fetchPr), "open");
  assert.equal(docsOutcome([2, 3], { repo: D }, fetchPr), "closed");
  assert.equal(docsOutcome([2], { repo: D }, fetchPr), "merged");
});

ok("the wait line says which kind of wait it is", () => {
  const cfg = { repo: D, base: "master" };
  assert.equal(docsWaitLine({ open: [1, 4], closed: [3] }, cfg), "waits for PR 1, 4 in acme/docs (docs first) to merge into master");
  assert.match(docsWaitLine({ open: [], closed: [3] }, cfg), /^docs PR 3 in acme\/docs was closed without merging.*waits for you$/);
  assert.match(docsWaitLine({ open: [], closed: [], unknown: [9] }, cfg), /^could not check on GitHub: docs PR 9/);
  assert.equal(docsWaitLine({ open: [], closed: [], unknown: [] }, cfg), "");
});

ok("a number GitHub says is no PR holds nothing", () => {
  assert.deepEqual(docsHold({ body: "Waits for Docs PR 5", repo: "acme/app", cfg: { repo: D }, fetchPr: () => MISSING }).holding, []);
  assert.equal(docsSettled([5], { repo: D }, () => MISSING), true);
});
console.log(`docs-wait: ${n} passed`);
