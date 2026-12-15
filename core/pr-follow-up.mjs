// Scheduling and display only. Never substitute these observations for merge checks.
const login = r => r.author?.login?.toLowerCase();
const time = r => Date.parse(r.submittedAt ?? r.createdAt);
const tagged = /\[(?:minor|nit|suggestion|non-blocking)\]/i;
// Plain headings count too ("Non-blocking nits:", "Nits:", "Suggestions:"): reviewers rarely tag each point.
const notesHeading = /(?:^|\n)[ \t#*_-]*(?:non-?blocking(?:[ \t]+(?:nits?|notes?|points?|suggestions?))?|nits?|suggestions?|follow-?ups?)[ \t*_]*:/i;
const suggests = body => tagged.test(body ?? "") || notesHeading.test(body ?? "");
const blocking = /\[(?:blocker|blocking|critical|major|high|medium|p[012])\]|\b(?:do not merge|don't merge|must fix|before merg(?:e|ing)|hold off|needs? changes)\b/i;

export function feedback(pr, since, human, other) {
  const votes = new Map();
  for (const r of pr.reviews ?? []) {
    if (!login(r) || !other(r.author) || !Number.isFinite(time(r)) ||
        !["APPROVED","DISMISSED","CHANGES_REQUESTED"].includes(r.state)) continue;
    const prior = votes.get(login(r));
    if (!prior || time(r) > time(prior) || (time(r) === time(prior) && r.state !== "APPROVED"))
      votes.set(login(r), r);
  }
  const current = r => r?.state === "APPROVED" && !!pr.headRefOid && r.commit?.oid === pr.headRefOid;
  const approved = pr.reviewDecision === "APPROVED" && [...votes.values()].some(current)
    && ![...votes.values()].some(r => r.state === "CHANGES_REQUESTED");
  const fresh = r => human(r.author,r.body) && time(r) > since;
  const comments = (pr.comments ?? []).filter(fresh);
  const reviews = (pr.reviews ?? []).filter(r => r.submittedAt && fresh(r) &&
    (other(r.author) || r.body?.trim()) && (r.state !== "APPROVED" || suggests(r.body) || blocking.test(r.body)));
  const entries = [...comments,...reviews];
  const minor = approved && entries.length > 0 && entries.every(r => {
    const vote = votes.get(login(r));
    return current(vote) && (time(vote) > time(r) || vote === r) && r.state !== "CHANGES_REQUESTED"
      && suggests(r.body) && !blocking.test(r.body);
  });
  const reason = minor ? "approved with suggestions. Review each point, fix applicable items and record any deferral"
    : [reviews.length && "new review", comments.length && "new comment"].filter(Boolean).join(", ");
  return { approved, minor, reason };
}

export function followUpText(n, state, head) {
  const item = state.prs?.[n];
  const job = [state.job,state.quickJob].find(j => j && ["fix","merge","finish","fold"].includes(j.kind)
    && String(j.target) === String(n) && (!j.head || j.head === head));
  if (job) return job.kind === "fix" ? "Working on feedback now. CI and approvals will be checked again." : "Processing "+job.kind+" now.";
  if (!item || item.observedHead !== head) return null;
  if (item.followUp?.head === head && item.followUp?.pid && Date.now()-Date.parse(item.followUp.at)<900000) return "A local check is running. Pitwall will verify its result.";
  if (item.wait) return item.wait;
  if (!item.pendingAction) return null;
  return item.pendingAction + (state.job ? " Waiting for the current job to finish." : " Rechecked on the next scan.");
}

export function snapshot(pr, repo, other, observedAt) {
  const votes = new Map();
  for (const r of [...(pr.reviews ?? [])].sort((a,b) => time(a)-time(b))) {
    if (login(r) && other(r.author) && ["APPROVED","DISMISSED","CHANGES_REQUESTED"].includes(r.state))
      votes.set(login(r),r);
  }
  const names = pred => [...votes.values()].filter(pred).map(r=>r.author.login);
  const states = (pr.statusCheckRollup ?? []).map(c=>c.conclusion || c.state || c.status);
  return {repo,n:pr.number,url:"https://github.com/"+repo+"/pull/"+pr.number,title:pr.title,
    base:pr.baseRefName,head:pr.headRefOid,checkedBase:pr.baseRefName,checkedHead:pr.headRefOid,
    checkedAt:observedAt,open:pr.state==="OPEN",draft:pr.isDraft,decision:pr.reviewDecision,
    mergeable:pr.mergeable,approvedAtHead:names(r=>r.state==="APPROVED" && r.commit?.oid===pr.headRefOid),
    staleApprovers:names(r=>r.state==="APPROVED" && r.commit?.oid!==pr.headRefOid),
    changesBy:names(r=>r.state==="CHANGES_REQUESTED"),
    ci:!states.length?"none":states.some(x=>["FAILURE","ERROR","CANCELLED","TIMED_OUT","ACTION_REQUIRED"].includes(x))?"red":
      states.every(x=>["SUCCESS","NEUTRAL","SKIPPED"].includes(x))?"green":"waiting"};
}


export function prioritizeFollowUps(queue) {
  return queue.sort((a,b) => Number(!!b.approvedFollowUp) - Number(!!a.approvedFollowUp));
}
