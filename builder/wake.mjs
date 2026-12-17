// Red checks that come from the base branch. A fix job that finds "not this PR's fault, PR 12 repairs it" says so in
// result.json (baseRed, waitsFor, waitsForIssues). The PR then waits for PR 12, takes the base branch in once it merged,
// and CI runs again, with no model. Pure functions; tick.mjs does the GitHub part.
const DAY = 24 * 3600_000;
const numbers = (x, self) => [...new Set((Array.isArray(x) ? x : [x]).map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0 && n !== Number(self)).slice(0, 5);

// What a job named: the PRs this one waits for, and the red checks they explain. Only checks the tick itself saw red count.
export const waitsFor = (result, self) => numbers(result?.waitsFor ?? [], self);
export function causeFrom(result, { target, red = [] } = {}) {
  const checks = (Array.isArray(result?.baseRed) ? result.baseRed : []).map(String).filter((c) => red.includes(c));
  const prs = waitsFor(result, target), issues = numbers(result?.waitsForIssues ?? [], null);
  return checks.length && (prs.length || issues.length) ? { checks, prs, issues } : null;
}
// Every check that is red now was already explained. One new red check means a job has to look.
export const explains = (cause, red) => red.length > 0 && red.every((r) => (cause?.checks ?? []).includes(r));

// items: [{ n, state: "open"|"merged"|"closed"|"unknown", base, contained, via }]. base: the branch the fix lands on for
// this PR. contained: this PR's branch already holds it. via: the parent PR a stacked PR gets it through.
export function baseFix(items, base) {
  const on = items.filter((x) => x.base === base);
  const landed = on.filter((x) => x.state === "merged" && x.contained === false);
  if (landed.length) return { do: "update", prs: landed.map((x) => x.n) };
  const open = on.filter((x) => x.state === "open");
  return open.length ? { do: "wait", prs: open.map((x) => x.n), on: open[0].via ?? open[0].n } : null;
}
// Once per commit, at most twice a day per PR, so a moving base can never loop CI.
export const mayUpdate = (p, head, now = Date.now()) => p.baseUpdateHead !== head && (p.baseUpdates ?? []).filter((at) => now - Date.parse(at) < DAY).length < 2;

// How many open PRs wait on each PR, from what the tick wrote down (p.on).
export function waitersOf(prs) {
  const out = new Map();
  for (const p of Object.values(prs ?? {})) {
    const n = p.mergedAt || p.closedAt || p.on?.kind !== "pr" ? 0 : Number(p.on.n);
    if (n > 0) out.set(n, (out.get(n) ?? 0) + 1);
  }
  return out;
}

// When the wait for CI started: the commit's own time, but never before the commit can have reached GitHub (the last
// look that still saw the older commit, or the PR's creation). A commit made yesterday and pushed now is new.
export function pushedAt(commitDate, notBefore, now = Date.now()) {
  const c = Date.parse(commitDate ?? ""), floor = Date.parse(notBefore ?? "");
  return new Date(Number.isFinite(c) ? Math.min(now, Math.max(c, Number.isFinite(floor) ? floor : c)) : now).toISOString();
}
