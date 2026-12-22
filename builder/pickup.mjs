// Picking a PR up again by itself. Pure decisions, tested in pickup.selftest.mjs; tick.mjs wires them in.
//   1. A person's review on the current commit, newer than the last fix round, always earns a round, even at the
//      daily fix-round cap. The cap still stops rounds on the same feedback, and a hard ceiling still holds.
//   2. A fix that ended without finishing (stopped from the panel, failed, or the time cap) while a person's ask still
//      stands is tried again, after a back-off and at most a few times a day. A crash is already retried by the
//      retryable-end path (jobkit.mjs); this covers the final ends that used to count as handled.
//   3. A fix a person asked for goes before new builds in the pick order, Do next ones too.
const MIN = 60_000, DAY = 24 * 60 * MIN;
export const RETRY_AFTER_MIN = [30, 60, 120];
const t = (x) => Date.parse(x ?? "") || 0;

// The newest review by someone else on this exact commit, given after the last fix round started on the PR.
// Approvals do not ask for anything; an empty COMMENTED review from someone else is the wrapper of a thread comment.
export function freshAsk({ reviews = [], head, rounds = [], isOther, isHuman }) {
  const lastRound = Math.max(0, ...rounds.map((r) => t(r.at)));
  const asks = reviews.filter((r) => r?.commit?.oid === head && isOther(r.author) && isHuman(r.author, r.body) &&
    ["CHANGES_REQUESTED", "COMMENTED"].includes(r.state) && t(r.submittedAt) > lastRound);
  return asks.sort((a, b) => t(b.submittedAt) - t(a.submittedAt))[0] ?? null;
}

// May this fix start although the PR has had `cap` rounds in 24 hours? Only for a fresh ask, and under the ceiling.
export function capLift({ rounds = [], ask, cap, ceiling, now = Date.now() }) {
  const recent = rounds.filter((r) => now - t(r.at) < DAY).length;
  if (recent < cap) return { capped: false };
  if (!ask) return { capped: true, why: `${cap} fix rounds in 24 h and nothing new from a person since the last one` };
  if (ceiling > 0 && recent >= ceiling) return { capped: true, why: `${recent} fix rounds in 24 h: even a new review waits for a person now (ceiling ${ceiling})` };
  return { capped: false, lifted: true, why: `${ask.author?.login ?? "a reviewer"} reviewed this commit after the last fix round` };
}

// What the last fix job on this commit left behind. fixEnd is written by tick.mjs at the end of every fix job; for
// older state, a failed try counted on this commit stands in for it.
export function lastFixEnd(p, head) {
  if (p?.fixEnd?.head === head) return p.fixEnd;
  if (p?.triesKey === `fix:${head}` && (p.tries?.n ?? 0) > 0 && !p.held) return { head, ok: false, at: p.tries.lastAt, legacy: true };
  return null;
}

// Try again a fix that did not finish while a person's ask still stands on this commit.
//   askStands: a CHANGES_REQUESTED on this commit nobody answered, or an open thread of a person.
//   stoppedByHand: the job was stopped for this PR on purpose (not a stop of the whole builder); then only a new
//   review starts it again, and that path is the normal one.
export function retryFailedFix({ p, head, askStands, triedOut, now = Date.now(), perDay = 2 }) {
  const end = lastFixEnd(p, head);
  if (!end || end.ok || !askStands || triedOut) return null;
  if (end.stoppedByHand) return null;
  if (end.needsPerson) return null;
  const done = (p.fixRetries ?? []).filter((x) => now - t(x.at) < DAY);
  if (perDay > 0 && done.length >= perDay) return null;
  const wait = RETRY_AFTER_MIN[Math.min(done.length, RETRY_AFTER_MIN.length - 1)] * MIN;
  if (now - t(end.at) < wait) return { waitUntil: new Date(t(end.at) + wait).toISOString() };
  const how = end.stopped ? "was stopped from the panel" : end.reason ? `ended without finishing (${end.reason})` : "ended without finishing";
  return { retry: true, why: `the last fix on this commit ${how} while the review still stands: trying again (${done.length + 1} of ${perDay} today)` };
}

// The pick order: a fix a person asked for goes before Do next and urgent builds (11 and up in workKey), after
// merges, the PRs of Do next issues (10) and unstick jobs (10.5).
export const ASKED_KEY = 10.6;
export const pickKey = (key, job, on = true) => (on && job?.kind === "fix" && job.asked ? Math.min(key, ASKED_KEY) : key);
