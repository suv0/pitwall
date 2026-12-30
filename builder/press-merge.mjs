// press-merge.mjs: a repository where a person has to press merge. Once your own pull request is approved on its newest commit,
// Pitwall shows one line: a Merge button, or whose approval is still missing. Nothing is dismissed or merged before the press.
// After the press an older change request no longer holds it: its open points go to one follow-up pull request, the dismissal
// names each open point and links that pull request, and the merge follows. Never says that a point is made when it is not.
// Pure rules plus run(), whose reads and writes all go through io. Selftest: press-merge.selftest.mjs.
import { ownersGate, standing } from "./repo-prs.mjs";

const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const clip = (s, n) => (flat(s).length > n ? flat(s).slice(0, n - 1).trimEnd() + "…" : flat(s));
const names = (l) => { const u = [...new Set(l)]; return u.length > 1 ? `${u.slice(0, -1).join(", ")} and ${u.at(-1)}` : u[0] ?? ""; };
const tags = (l) => names(l.map((x) => "@" + x));
const green = (c) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.state);
export const TRIES = 3;

// pr: as the repository lane reads it (reviews with id, threads with id, owners, rules). checked: what a read-only job found about
// the standing change requests on this head: {head, finished, points:[{id, by, point, state, done}]}. waited: that job had its time.
// -> {state: "none" | "wait" | "ready", line, asks, points, threads, unlisted}
export function view(pr, { me, policy = {}, checked = null, waited = false, openDeps = [] }) {
  const none = { state: "none", line: null }, wait = (line) => ({ state: "wait", line });
  if (!pr || pr.author !== me || pr.draft || pr.fork || (policy.base && pr.base !== policy.base)) return none;
  if ((policy.ignore ?? []).map(Number).includes(Number(pr.n)) || (pr.labels ?? []).some((l) => /blocked|needs review|\bhold\b|do not merge/i.test(l))) return none;
  const { approvals, asked } = standing(pr, me), now = approvals.filter((r) => r.commit === pr.head);
  if (!now.length) return none;
  const by = `Approved by ${names(now.map((r) => r.by))}`;
  if (pr.partial) return wait(`${by}, but the pull request is too long to be read in full: look at it on GitHub`);
  // The written rules come first: the owners of the changed files, and files that only one person may merge.
  const gate = policy.ownersGate ? ownersGate(pr, approvals, policy) : null;
  if (gate) return wait(`${by}. ${gate.why}`);
  const lead = asked.find((r) => policy.cto && r.by === policy.cto);
  if (lead) return wait(`${by}. ${lead.by} asked for changes, and only ${lead.by} can lift that`);
  const fresh = asked.filter((r) => r.commit === pr.head);
  if (fresh.length) return wait(`${by}, but ${names(fresh.map((r) => r.by))} asked for changes on this same version`);
  const need = Math.max(1, pr.rules?.approvals ?? 1);
  if (approvals.length < need) return wait(`${by}. ${need - approvals.length} more approval${need - approvals.length > 1 ? "s" : ""} needed`);
  if (pr.rules?.codeOwners && pr.reviewDecision === "REVIEW_REQUIRED") return wait(`${by}. GitHub still asks for a code owner's approval`);
  if (openDeps.length) return wait(`${by}. It waits for ${names(openDeps.map((n) => "PR " + n))} to be merged first`);
  if (pr.mergeable === "CONFLICTING") return wait(`${by}, but it has a conflict with ${pr.base}`);
  if (pr.mergeable !== "MERGEABLE") return wait(`${by}. GitHub is still working out whether it can be merged`);
  if (pr.rules?.upToDate && pr.state === "BEHIND") return wait(`${by}, but it must take the newest ${pr.base} in first`);
  const red = [...(pr.rules?.checks ?? []).filter((n) => !(pr.checks ?? []).some((c) => c.name === n && green(c)))];
  if (red.length) return wait(`${by}. Required check not green yet: ${names(red)}`);
  const threads = (pr.threads ?? []).filter((t) => !t.resolved);
  if (asked.length && !(checked?.head === pr.head) && !waited) return wait(`${by}. Pitwall is listing which points of ${names(asked.map((r) => r.by))} are still open`);
  // A review the job did not go through point by point is open as a whole. A review with no id cannot be dismissed at all.
  if (asked.some((r) => !r.id)) return wait(`${by}, but GitHub gave no id for a change request: look at it on GitHub`);
  const known = checked?.head === pr.head && checked.finished ? checked.points ?? [] : [];
  const mine = (r) => known.filter((p) => String(p.id) === String(r.id));
  const unlisted = asked.filter((r) => !mine(r).length), points = asked.flatMap((r) => mine(r));
  const open = points.filter((p) => !p.done), left = open.length + threads.length + unlisted.length;
  return { state: "ready", approvals: now.map((r) => r.by), asks: asked, points, open, threads, unlisted,
    line: `${by}.${asked.length ? ` The change request of ${names(asked.map((r) => r.by))} is dismissed.` : ""}${left ? ` ${left} open point${left > 1 ? "s go" : " goes"} to a follow-up pull request.` : " No open point is left."}` };
}

const SAYS = { "not done": "not done", refused: "we answered no", question: "still needs an answer", unsure: "not confirmed as done" };
const says = (p) => SAYS[p.state] ?? "not confirmed as done";

// The words of one dismissal. followUp: {n, url}, always there when anything is open.
export function noteFor(ask, v, followUp) {
  const mine = v.points.filter((p) => String(p.id) === String(ask.id)), open = mine.filter((p) => !p.done), done = mine.filter((p) => p.done);
  const out = [`@${ask.by} I'm merging this on the approval of ${tags(v.approvals)}.`];
  if (!mine.length) out.push(`I have not gone through this review point by point, so all of it counts as open. It is followed up in ${followUp.url}`);
  if (open.length) out.push(`Not done in this PR, followed up in ${followUp.url}:`, ...open.map((p) => `- ${clip(p.point, 160)} (${says(p)})`));
  if (done.length) out.push("In the newest version:", ...done.map((p) => `- ${clip(p.point, 160)}`));
  return out.join("\n");
}
export const threadNote = (followUp) => `This thread was still open when the PR was merged. It is followed up in ${followUp.url}`;
export const followUpTitle = (pr) => `Follow-up of PR ${pr.n}: open review points`;
export const needsFollowUp = (v) => v.open.length + v.threads.length + v.unlisted.length > 0;
export function followUpBody(pr, v) {
  const out = [`Follow-up of ${pr.url}, which was merged with these review points still open. Nothing here is done yet.`, ""];
  for (const p of v.open) out.push(`- [ ] @${p.by}: ${flat(p.point)} (${says(p)})`);
  for (const r of v.unlisted) out.push(`- [ ] @${r.by}: every point of ${r.url ?? "the review"} (not gone through one by one yet)`);
  for (const t of v.threads) { const c = t.comments?.[0]; out.push(`- [ ] @${c?.by ?? "unknown"}: open thread on \`${t.path}\`: ${clip(c?.body, 300)}${c?.url ? ` ${c.url}` : ""}`); }
  return out.join("\n");
}

// One press, start to end. job: {n, head, tries, followUp, v} is saved after each step, so a stop in between goes on where it was and
// never opens a second follow-up. Order: everything is read and checked again, the follow-up is opened, and only then, last, come the
// dismissals, which GitHub cannot take back, and the merge on that exact commit.
// io: read() -> {pr, opts}, allowed(), openFollowUp(pr, title, body), answerThread(id, text), dismiss(id, text), merge(pr), save(job), log(text)
export async function run(job, io) {
  const stop = (why) => ({ do: "stop", why }), look = async () => {
    const { pr, opts, state } = await io.read();
    if (state === "MERGED") return { merged: true };
    if (!pr) return { why: "it is not open any more" };
    if (pr.head !== job.head) return { why: "a new commit came in after the press" };
    const v = view(pr, opts);
    return v.state === "ready" ? { pr, v } : { why: v.line ?? "it is not approved on its newest commit any more" };
  };
  if (!io.allowed()) return { do: "later", why: "switched off" };
  let now = await look();
  if (now.merged) return { do: "merged", followUp: job.followUp ?? null };
  if (now.why) return stop(now.why);
  // What was open at the first try counts: a thread answered before a stop is not forgotten.
  if (!job.v) { job.v = now.v; io.save(job); }
  if (needsFollowUp(job.v) && !job.followUp) {
    job.followUp = await io.openFollowUp(now.pr, followUpTitle(now.pr), followUpBody(now.pr, job.v));
    if (!job.followUp?.url) return stop("the follow-up pull request could not be opened");
    io.save(job); io.log(`PR ${job.n}: follow-up PR ${job.followUp.n} opened with the open points`);
    now = await look();
    if (now.merged) return { do: "merged", followUp: job.followUp };
    if (now.why) return stop(now.why);
  }
  // Something new was said between the list and now: it is not in the follow-up, so nobody is waved through.
  const had = new Set([...job.v.asks.map((r) => "r" + r.id), ...job.v.threads.map((t) => "t" + t.id)]);
  if (now.v.asks.some((r) => !had.has("r" + r.id)) || now.v.threads.some((t) => !had.has("t" + t.id))) return stop("a new review point came in after the press");
  if (!io.allowed()) return { do: "later", why: "switched off" };
  for (const t of now.v.threads) await io.answerThread(t.id, threadNote(job.followUp));
  for (const r of now.v.asks) { await io.dismiss(r.id, noteFor(r, job.v, job.followUp)); io.log(`PR ${job.n}: dismissed the change request of ${r.by}`); }
  try { await io.merge(now.pr); } catch (e) {
    const after = await io.read().catch(() => ({}));
    if (after.state !== "MERGED") {
      job.tries = (job.tries ?? 0) + 1; io.save(job);
      const why = `GitHub refused the merge: ${clip(e.stderr || e.message, 160)}`;
      return job.tries >= TRIES ? stop(`${why} (${TRIES} tries)`) : { do: "later", why };
    }
  }
  return { do: "merged", followUp: job.followUp ?? null };
}
