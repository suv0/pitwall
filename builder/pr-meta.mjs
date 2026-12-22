// Job-end PR check: after a builder job ends, every PR it opened or touched that is open and not a draft gets the
// assignee and the reviewers from the PR setup settings (pr-setup.mjs) when they are missing. Labels are never guessed
// here: a PR with no labels at all raises one "needs you" line instead. Additive only, like pr-setup.mjs: it never
// removes anyone or anything, never asks the PR's author, and never re-asks someone who already reviewed.
//
// It covers PRs in every repository the builder writes to (the main repository and, e.g., the docs repository named in
// docsFirst.repo), which the tick's open-PR setup (setupOpenPrs) does not: that one looks at the main repository only.
import { applySetup, describePlan, emptyPlan, ghSetupTransport, planSetup, PR_FIELDS } from "./pr-setup.mjs";

const lc = (x) => String(x ?? "").toLowerCase();
const short = (e) => String(e?.stderr || e?.message || e).split(/\r?\n/).find((l) => l.trim())?.slice(0, 160) ?? "failed";
const keyOf = (r) => `${lc(r.repo)}#${Number(r.number)}`;

// Which PRs a job opened or touched. Nothing here trusts the model alone: besides what result.json names (`pr`, and an
// optional `prs: [{ repo, number }]`), every open PR of the owner created after the job started counts, in each repo.
// repos: the repositories to look in (the first is the main one). listOpen(repo) -> [{ number, author, createdAt }].
export function jobPrRefs({ result, job, repos, owner, listOpen = () => [], log = () => {}, rethrow = () => false }) {
  const [main] = repos, known = new Set(repos.map(lc)), out = new Map();
  const add = (repo, n) => { const number = Number(n); if (repo && known.has(lc(repo)) && Number.isInteger(number) && number > 0) out.set(keyOf({ repo, number }), { repo, number }); };
  if (result?.pr) add(main, result.pr);
  if (job?.kind && job.kind !== "build" && job.target) add(job.repo ?? main, job.target);
  for (const p of Array.isArray(result?.prs) ? result.prs : []) add(p?.repo ?? main, p?.number ?? p?.pr);
  const since = Date.parse(job?.startedAt ?? "");
  if (owner && Number.isFinite(since)) for (const repo of repos) {
    let list = [];
    try { list = listOpen(repo) ?? []; } catch (e) { if (rethrow(e)) throw e; log(`PR check: could not list ${repo}'s open PRs: ${short(e)}`); }
    for (const pr of list) if (lc(pr.author?.login) === lc(owner) && Date.parse(pr.createdAt) >= since - 60_000) add(repo, pr.number);
  }
  return [...out.values()];
}

// settings: settingsFrom(...) of pr-setup.mjs. gh(args) -> stdout. needsYou(key, text): one line for the owner.
// Returns one entry per PR: { repo, number, skip? , plan?, result?, needsLabels? }.
export function auditJobPrs({ refs, settings, gh, dry = false, log = () => {}, needsYou = () => {}, rethrow = () => false }) {
  if (!settings?.on) return [];
  // Assignee and reviewers only: the label maps are emptied so nothing is guessed from file paths here.
  const s = { ...settings, areaMap: [], moduleMap: [], kindMap: [] };
  const done = [];
  for (const { repo, number } of refs) {
    const entry = { repo, number };
    try {
      const t = ghSetupTransport({ repo, number, gh });
      const pr = JSON.parse(gh(["pr", "view", String(number), "--repo", repo, "--json", `${PR_FIELDS},state`]));
      if (pr.state && pr.state !== "OPEN") { done.push({ ...entry, skip: "not open" }); continue; }
      if (pr.isDraft) { done.push({ ...entry, skip: "draft" }); continue; }
      if (s.assignee && lc(pr.author?.login) !== lc(s.assignee)) { done.push({ ...entry, skip: "not the owner's PR" }); continue; }
      const plan = planSetup(pr, s, []);
      if (plan.skip) { done.push({ ...entry, skip: plan.skip }); continue; }
      entry.plan = plan;
      if (!(pr.labels ?? []).length) {
        entry.needsLabels = true;
        const text = `${repo} PR ${number} has no labels; it needs its area, module and kind labels (not guessed).`;
        if (dry) log(`needs you (dry run): ${text}`); else { log(`needs you: ${text}`); needsYou(`pr-labels-${repo}-${number}`, text); }
      }
      if (emptyPlan(plan)) { done.push(entry); continue; }
      if (dry) { log(`${repo} PR ${number}: the job-end check would add ${describePlan(plan)}`); done.push(entry); continue; }
      entry.result = applySetup(plan, t);
      log(`${repo} PR ${number}: the job-end check added ${describePlan(plan)}${entry.result.ok ? "" : ` (not all stuck: ${[...entry.result.failed, ...entry.result.missing].join("; ")})`}`);
      done.push(entry);
    } catch (e) {
      if (rethrow(e)) throw e;
      log(`${repo} PR ${number}: the job-end check could not run: ${short(e)}`);
      // Nothing retries this later for a PR outside the main repository, so the owner hears about it.
      if (!dry) needsYou(`pr-check-${repo}-${number}`, `${repo} PR ${number}: its assignee and reviewers could not be checked after the job (${short(e)}); please look.`);
      done.push({ ...entry, skip: `error: ${short(e)}` });
    }
  }
  return done;
}

// Both steps in one call, for a tick's job end. Never throws unless rethrow(e) says so.
export function checkJobPrs({ result, job, repos, settings, gh, dry, log, needsYou, rethrow = () => false }) {
  if (!settings?.on || !repos?.length) return [];
  const listOpen = (repo) => JSON.parse(gh(["pr", "list", "-R", repo, "--state", "open", "--limit", "100", "--json", "number,author,createdAt"]));
  const refs = jobPrRefs({ result, job, repos, owner: settings.assignee, listOpen, log, rethrow });
  return refs.length ? auditJobPrs({ refs, settings, gh, dry, log, needsYou, rethrow }) : [];
}
