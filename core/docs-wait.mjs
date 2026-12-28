// Docs first: a code PR whose documentation change lives on an open PR in a separate docs repository waits for it.
// The reviewer holds its verdict and reviews again once the docs PR is merged or closed; the builder does not merge it
// until then. A PR declares the docs PRs it needs on its own lines, e.g. "Waits for Docs PR 12" or
// "Depends on https://github.com/acme/docs/pull/12". Only dependency wording counts, so a docs PR cited as background
// holds nothing. Pure functions; the GitHub read is passed in. Off when docsFirst.repo is empty.

import { blockersIn } from "./refs.mjs";

export const DOCS_FIRST_DEFAULTS = { repo: "", base: "main" };

export function docsFirstConfig(raw) {
  const c = { ...DOCS_FIRST_DEFAULTS, ...(raw ?? {}) };
  const repo = String(c.repo ?? "").trim();
  return { repo: /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : "", base: String(c.base || "main") };
}

// The docs PR numbers a PR body depends on. "Docs PR <n>", "Docs <n>" and "Docs #<n>" always mean the configured docs
// repository; a docs issue is no PR and holds nothing here.
const DEPENDS = /\b(?:wait(?:s|ing)?|depend(?:s|ing)?|block(?:ed|s)?)\b/gi;
export function declaredDocsPrs(text, docsRepo) {
  if (!docsRepo) return [];
  const own = (r) => r.repo?.toLowerCase() === docsRepo.toLowerCase() && r.kind !== "issue";
  return [...new Set(blockersIn(text, { names: { docs: docsRepo, documentation: docsRepo } }, { lead: DEPENDS, reach: 80, only: own }).map((r) => r.n))];
}

// One docs PR as GitHub's REST answer: "merged" (into the docs base), "closed" (shut, or merged elsewhere), "open",
// "missing" (GitHub says there is no such PR: the number holds nothing) or "unknown" (no answer). Unknown holds, so
// nothing is approved or merged on a guess, but it is said as "could not check", never as a docs wait.
export const MISSING = { missing: true };
export function docsState(pr, base) {
  if (pr?.missing) return "missing";
  if (!pr || typeof pr !== "object") return "unknown";
  if (pr.merged_at) return pr.base?.ref === base ? "merged" : "closed";
  if (pr.state === "closed") return "closed";
  if (pr.state === "open") return "open";
  return "unknown";
}

// fetchPr(n) returns the docs PR's REST answer, MISSING, or null (no answer). Returns the declared docs PRs, each with
// its state; `holding` (open, closed or unknown: not merged into the docs base) and each of those three on its own.
// The docs repository's own PRs never wait on themselves.
export function docsHold({ body, repo, cfg, fetchPr, extra = [] }) {
  const c = docsFirstConfig(cfg);
  if (!c.repo || repo === c.repo) return { docs: [], holding: [], open: [], closed: [], unknown: [] };
  const nums = [...new Set([...declaredDocsPrs(body, c.repo), ...extra.map(Number).filter((x) => Number.isInteger(x) && x > 0)])];
  const docs = nums.map((n) => ({ n, state: docsState(fetchPr(n), c.base) }));
  const of = (...s) => docs.filter((d) => s.includes(d.state)).map((d) => d.n);
  return { docs, holding: of("open", "closed", "unknown"), open: of("open"), closed: of("closed"), unknown: of("unknown") };
}

// Waiting is over once no docs PR is open any more: merged (the doc is in), or closed (the review must look again).
export const docsSettled = (docs, cfg, fetchPr) => docsOutcome(docs, cfg, fetchPr) !== "open";
// "open" while any docs PR is open or unreadable, "closed" when none is open but one was closed without merging (a person
// decides: a review at the same commit would only hold again), "merged" when every one is in the docs base.
export function docsOutcome(docs, cfg, fetchPr) {
  const c = docsFirstConfig(cfg), states = docs.map((n) => docsState(fetchPr(n), c.base));
  if (states.some((s) => s === "open" || s === "unknown")) return "open";
  return states.includes("closed") ? "closed" : "merged";
}

// The short line a held review or a waiting merge shows: an open docs PR merges by itself later (the builder's wait
// classes call it "machine"); a closed one needs you; one GitHub would not show is a check that did not run.
export function docsWaitLine(hold, cfg) {
  const c = docsFirstConfig(cfg), list = (a) => a.join(", ");
  if (hold.open?.length) return `waits for PR ${list(hold.open)} in ${c.repo} (docs first) to merge into ${c.base}`;
  if (hold.closed?.length) return `docs PR ${list(hold.closed)} in ${c.repo} was closed without merging: its doc line is not in ${c.base}; waits for you`;
  if (hold.unknown?.length) return `could not check on GitHub: docs PR ${list(hold.unknown)} in ${c.repo} (docs first)`;
  return "";
}
