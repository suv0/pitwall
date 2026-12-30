// Job-end PR check: after a builder job ends, every PR it opened or touched that is open and not a draft gets the
// assignee and the reviewers from the PR setup settings (pr-setup.mjs) when they are missing. Labels are never guessed
// here: a PR with no labels at all raises one "needs you" line instead. Additive only, like pr-setup.mjs: it never
// removes anyone or anything, never asks the PR's author, and never re-asks someone who already reviewed.
//
// It covers PRs in every repository the builder writes to (the main repository and, e.g., the docs repository named in
// docsFirst.repo), which the tick's open-PR setup (setupOpenPrs) does not: that one looks at the main repository only.
import { applySetup, describePlan, emptyPlan, ghSetupTransport, planSetup, settingsForRepo, PR_FIELDS } from "./pr-setup.mjs";

const lc = (x) => String(x ?? "").toLowerCase();
const short = (e) => String(e?.stderr || e?.message || e).split(/\r?\n/).find((l) => l.trim())?.slice(0, 160) ?? "failed";
const keyOf = (r) => `${lc(r.repo)}#${Number(r.number)}`;

// Which PRs the job itself opened or pushed to, and nothing else (a PR a hand session opened meanwhile is not the job's):
// result.json `pr` for a build, the optional `prs: [{ repo, number }]`, and the PR a fix or finish job ran on, but only when
// its head moved away from job.head (the job pushed). repos: the repositories it may name (the first is the main one).
export function jobPrRefs({ result, job, repos }) {
  const [main] = repos, known = new Set(repos.map(lc)), out = new Map();
  const add = (repo, n, extra = {}) => { const number = Number(n); if (repo && known.has(lc(repo)) && Number.isInteger(number) && number > 0) out.set(keyOf({ repo, number }), { repo, number, ...extra }); };
  const target = job?.kind && job.kind !== "build" ? Number(job.target) : null;
  if (result?.pr && Number(result.pr) !== target) add(main, result.pr);
  for (const p of Array.isArray(result?.prs) ? result.prs : []) if (!(lc(p?.repo ?? main) === lc(job?.repo ?? main) && Number(p?.number ?? p?.pr) === target)) add(p?.repo ?? main, p?.number ?? p?.pr);
  // The PR the job ran on counts only when its head moved (checked when it is read); without a known start head it is left out.
  if (target && job.head) add(job.repo ?? main, target, { movedFrom: job.head });
  return [...out.values()];
}

// settings: settingsFrom(...) of pr-setup.mjs. gh(args) -> stdout. needsYou(key, text): one line for the owner.
// Returns one entry per PR: { repo, number, skip? , plan?, result?, needsLabels? }.
export function auditJobPrs({ refs, settings, gh, dry = false, log = () => {}, needsYou = () => {}, rethrow = () => false }) {
  if (!settings?.on) return [];
  // Assignee and reviewers only: the label maps are emptied so nothing is guessed from file paths here.
  const s = { ...settings, areaMap: [], moduleMap: [], kindMap: [] };
  const done = [];
  for (const { repo, number, movedFrom } of refs) {
    const entry = { repo, number };
    try {
      const t = ghSetupTransport({ repo, number, gh });
      const pr = JSON.parse(gh(["pr", "view", String(number), "--repo", repo, "--json", `${PR_FIELDS},state,headRefOid`]));
      if (pr.state && pr.state !== "OPEN") { done.push({ ...entry, skip: "not open" }); continue; }
      if (movedFrom && pr.headRefOid === movedFrom) { done.push({ ...entry, skip: "the job pushed nothing" }); continue; }
      if (pr.isDraft) { done.push({ ...entry, skip: "draft" }); continue; }
      if (s.assignee && lc(pr.author?.login) !== lc(s.assignee)) { done.push({ ...entry, skip: "not the owner's PR" }); continue; }
      const plan = planSetup(pr, settingsForRepo(s,repo), []);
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
  const refs = jobPrRefs({ result, job, repos });
  return refs.length ? auditJobPrs({ refs, settings, gh, dry, log, needsYou, rethrow }) : [];
}
