// node core/refs.selftest.mjs: a number belongs to the repository its words name, and an unclear one to none.
import assert from "node:assert/strict";
import { blockersIn, refsIn } from "./refs.mjs";
let n = 0; const ok = (name, fn) => { fn(); n++; console.log(`ok ${n} ${name}`); };
const W = { code: "acme/app", names: { docs: "acme/app-docs", infra: "acme/app-infra" } };
const short = (l) => l.map((r) => r.person ? "@" + r.person : `${r.repo?.split("/")[1] ?? "?"} ${r.kind ?? "any"} ${r.n}`);
const b = (t) => short(blockersIn(t, W)), r = (t) => short(refsIn(t, W));

ok("a docs PR or issue is looked up in the docs repository", () => {
  assert.deepEqual(b("Blocked on: Docs PR 12 ([opening hours, from 9 to 5](https://github.com/acme/app-docs/pull/12))"), ["app-docs pr 12"]);
  for (const t of ["Blocked on Docs PR #7", "waits for docs pr 7", "Blocked by Docs pull request 7", "Depends on https://github.com/acme/app-docs/pull/7", "Blocked on: [PR 7](https://github.com/acme/app-docs/pull/7)", "Blocked on: [Docs PR 7](https://github.com/acme/app-docs/pull/7)"]) assert.deepEqual(b(t), ["app-docs pr 7"], t);
  assert.deepEqual(b("Blocked on Docs issue 658"), ["app-docs issue 658"]);
  for (const t of ["Blocked on Docs 7", "Blocked on Docs #7", "Blocked on acme/app-docs#7", "Blocked on app-docs#7"]) assert.deepEqual(b(t), ["app-docs any 7"], t);
});
ok("a plain number is the code repository's, other repositories keep theirs", () => {
  assert.deepEqual(b("Blocked on: PR 7"), ["app pr 7"]);
  assert.deepEqual(b("**Blocked on: issue 7** (the minimum). The docs are merged: Docs PR 9."), ["app issue 7"]);
  assert.deepEqual(b("Blocked on the docs pin PR 7"), ["app pr 7"]);
  assert.deepEqual(b("Blocked on Infra PR 7"), ["app-infra pr 7"]);
  assert.deepEqual(b("Blocked on https://github.com/other/tool/issues/7"), ["tool issue 7"]);
});
ok("an unclear repository is none, never a guess", () => {
  for (const t of ["Blocked on PR 7 in the docs repo", "Blocked on PR 7 (docs)", "Blocked on PR 7 in app-docs", "Blocked on the docs: PR 7", "Blocked on the docs repo's PR 7", "Waits for the docs answer in issue 7", "Blocked on unknown#7"]) assert.equal(blockersIn(t, W)[0]?.repo, null, t);
  assert.equal(blockersIn("Blocked on PR 7", {})[0].repo, null);
});
ok("every joined blocker counts", () => {
  assert.deepEqual(b("Blocked on PR 10 and Docs PR 20"), ["app pr 10", "app-docs pr 20"]);
  assert.deepEqual(b("Blocked on PR 10 (the route), Docs PR 20 ([line](https://github.com/acme/app-docs/pull/20)) and issue 30"), ["app pr 10", "app-docs pr 20", "app issue 30"]);
  assert.deepEqual(b("Waits for Docs PRs 1, 2 and 3"), ["app-docs pr 1", "app-docs pr 2", "app-docs pr 3"]);
  assert.deepEqual(b("Blocked on Docs issues 5 (the words) and 6"), ["app-docs issue 5", "app-docs issue 6"]);
  assert.deepEqual(b("Blocked on Docs PR 5 and PR 5"), ["app-docs pr 5", "app pr 5"], "one number in two repositories is two blockers");
  assert.deepEqual(b("Blocked on: PR 1\nBlocked on: Docs PR 2"), ["app pr 1", "app-docs pr 2"]);
});
ok("other ways to join and to mark them", () => {
  for (const t of ["Blocked on PR 1; Docs PR 2", "Blocked on PR 1 or Docs PR 2", "Blocked on PR 1 / Docs PR 2", "Blocked on **PR 1** and **Docs PR 2**", "**Blocked on:** `PR 1`, `Docs-PR 2`", "Blocked on PR 1 (merged), and on Docs PR 2", "Blocked on PR 1's merge and Docs PR 2"]) assert.deepEqual(b(t), ["app pr 1", "app-docs pr 2"], t);
});
ok("links, other hosts and other repositories", () => {
  assert.deepEqual(b("[Waits for Docs PR 17](https://github.com/acme/app-docs/pull/17)"), ["app-docs pr 17"]);
  assert.deepEqual(b('Blocked on [PR 7](https://github.com/acme/app-docs/pull/7 "docs")'), ["app-docs pr 7"]);
  assert.deepEqual(b("Blocked on Docs [PR 7]"), ["app-docs pr 7"]);
  assert.deepEqual(b("Blocked on PR 1 and [Docs PR 7](https://github.com/acme/app-docs/pull/7)"), ["app pr 1", "app-docs pr 7"]);
  assert.deepEqual(b("Blocked on acme/app/pull/1;blocked by acme/app/pull/2"), ["app pr 1", "app pr 2"]);
  assert.deepEqual(b("Blocked on https://github.com/acme/app/pull/1,https://github.com/acme/app-docs/pull/2#top"), ["app pr 1", "app-docs pr 2"]);
  assert.deepEqual(b("Blocked on PR 1; Blocked on Docs #7 of the rollout"), ["app pr 1", "app-docs any 7"]);
  assert.deepEqual(b("Blocked on [PR 7](https://github.com/acme/app-docs/pull/7 'docs')"), ["app-docs pr 7"]);
  assert.deepEqual(b("Blocked on PR 1; see https://tracker.example/ticket/42;Blocked on Docs PR 2"), ["app pr 1", "app-docs pr 2"]);
  assert.deepEqual(b("Waits for https://tracker.example/acme/app-docs/pull/17"), []);
  for (const t of ["Blocked on PR 7 in other/tools", "Blocked on PR 7 (other/tools)", "Blocked on PR 7 in the tools repo"]) assert.deepEqual(b(t), ["? pr 7"], t);
  for (const t of ["Blocked on PR 7 in acme/app", "Blocked on PR 7 in this repo"]) assert.deepEqual(b(t), ["app pr 7"], t);
  assert.deepEqual(b("Blocked on alpha/tools#7 and beta/tools#7").length, 2);
  assert.deepEqual(r("PR 31 and acme/app#31"), ["app pr 31"]); assert.deepEqual(r("acme/app#31 and PR 31"), ["app pr 31"]);
});
ok("a list of blockers", () => {
  for (const t of ["Blocked on PR 1\n- Docs PR 2", "Blocked on:\n\n- PR 1\n- Docs PR 2\n\nLater: PR 9", "Blocked on:\n1. PR 1\n2. [Docs PR 2](https://github.com/acme/app-docs/pull/2)"]) assert.deepEqual(b(t), ["app pr 1", "app-docs pr 2"], t);
  assert.deepEqual(b("Blocked on:\n- PR 1\n- [x] Tests passed\n- [ ] Docs PR 2"), ["app pr 1", "app-docs pr 2"], "a checklist");
  assert.deepEqual(b("Waits for Docs PR 1\n\n- Docs PR 2 is for background only."), ["app-docs pr 1"], "a later list is not the blockers");
  assert.deepEqual(b("Blocked on PR 1\nThen this.\n- PR 5 did that"), ["app pr 1"]);
});
ok("a very long text stays fast", () => {
  const at = Date.now();
  for (const t of ["blocked on docs ".repeat(8000), "Blocked on " + "Docs PR 1, ".repeat(8000), "a-".repeat(40000), "x".repeat(60000), "https://".repeat(9000), "blocked on PR 1 " + "(".repeat(40000) + " PR 2", "[".repeat(40000), "blocked on PR 1 " + "(a ".repeat(100) + ", PR 2"]) { blockersIn(t, W); refsIn(t, W); }
  assert.ok(Date.now() - at < 4000, `${Date.now() - at} ms`);
});
ok("a person, and text that names nothing", () => {
  assert.deepEqual(b("Waiting for @mia to answer in Docs 5"), ["@mia"]);
  assert.deepEqual(b("Blocked until the bank answers"), []);
  assert.deepEqual(b("See Docs PR 12 for the background"), []);
});
ok("all references of a text", () => {
  assert.deepEqual(r("not this PR's fault, PRs 3, 4 and 5 tests, Docs PR 6"), ["app pr 3", "app pr 4", "app-docs pr 6"]);
  assert.deepEqual(r("version 1.5 of docs 1.5"), []);
});
console.log(`refs: ${n} groups pass`);
