// Merging a PR whose approval is on an older commit (merge.laterCommits). "approval", the default, waits for a person to
// approve the newest commit, as before. "check" lets a job read the commits made after the approval (fixes, base
// updates, folded stacked PRs) and merge when they add nothing nobody reviewed. Pure functions; tick.mjs does the rest.
import { createHash } from "node:crypto";

export const LATER_MODES = ["approval", "check"];
export const laterMode = (v) => (LATER_MODES.includes(v) ? v : "approval");

// The newest approval that still stands: each person's last approve, change request or dismissal counts, and only
// "approved" ones are kept. tick.mjs passes the trusted logins only.
export function standingApproval(reviews, isPerson) {
  const last = new Map();
  for (const r of reviews ?? []) if (isPerson(r.author) && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state)) last.set(r.author.login, r);
  return [...last.values()].filter((r) => r.state === "APPROVED" && r.commit?.oid).sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt))[0] ?? null;
}

// When the later-commits job is due: check mode, an approval that stands, and it is on an older commit or older than
// the last fold. An approval of the newest commit after any fold is an ordinary merge, never this job.
export function laterCheck({ mode, approval, head, lastFoldAt }) {
  if (laterMode(mode) !== "check" || !approval?.commit?.oid || !head) return null;
  const folded = !!lastFoldAt && !(Date.parse(approval.submittedAt) > Date.parse(lastFoldAt));
  if (approval.commit.oid === head && !folded) return null;
  return { approved: approval.commit.oid, by: approval.author?.login ?? null, folded };
}

// The merge rules a judgement was made under: the job prompts and the merge settings. A change to any of them is new rules.
export const rulesSig = (parts) => createHash("sha1").update(parts.map((x) => (typeof x === "string" ? x : JSON.stringify(x ?? null))).join("\u0000")).digest("hex").slice(0, 12);

// A hold judged under older rules is judged again, once per commit, unless you chose to keep holding that commit.
// Returns true when it cleared the judgement (the caller logs it).
// sig: { held, later }, the rules each kind of judgement is made under now.
export function judgeAgain(p, head, sig, kept) {
  if (!p || !head || kept || p.rejudgedHead === head) return false;
  const old = (judged, rules, now) => judged === head && !!rules && !!now && rules !== now;
  const held = old(p.holdJudgedHead, p.holdRules, sig.held), later = old(p.laterJudgedHead, p.laterRules, sig.later);
  if (!held && !later) return false;
  if (held) { delete p.holdJudgedHead; if (p.holdCard?.head === head && p.holdCard.level !== "ask") p.holdCard = null; }
  if (later) { delete p.laterJudgedHead; delete p.laterHold; }
  if (p.triesKey === `held:${head}` || p.triesKey === `later:${head}`) p.tries = { n: 0 };
  p.rejudgedHead = head;
  return true;
}
