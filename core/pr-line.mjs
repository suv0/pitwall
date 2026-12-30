// One status and one thing it waits for, per open pull request of the owner; and the watch over approved ones that sit still.
// Pure: the caller reads GitHub and the job files. Every place that shows a PR draws this answer, so two places never disagree.
const HOLD = /block|hold|do not merge/i;

// What the PR's own text says it waits for: "Waits for Docs PR 12", "Blocked on: Docs 12", "Blocked on: issue 30", "Blocked on: PR 5".
export function blockersIn(body, repo, docsRepo) {
  const out = [], seen = new Set();
  for (const m of String(body ?? "").matchAll(/(?:^|\n)\W*(?:waits for|blocked on)\s*:?\s*\[?\s*(docs(?:\s+pr)?|pr|issue)\W*#?(\d+)/gi)) {
    const docs = /^docs/i.test(m[1]), b = { kind: /^issue/i.test(m[1]) ? "issue" : "pr", repo: docs ? docsRepo : repo, n: Number(m[2]) };
    const key = `${b.kind}:${b.repo}#${b.n}`;
    if (!b.repo || seen.has(key)) continue;
    seen.add(key); out.push(b);
  }
  return out;
}

const refOf = (repo, n, home) => `${repo === home ? "" : /docs$/i.test(repo) ? "Docs " : repo.split("/").pop() + " "}PR ${n}`;
const names = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0] ?? "a reviewer");

// ctx: { on, home, docsRepo, prs: Map "owner/repo#n" -> pr, closed: Set of keys known merged or closed }
// pr: { repo, n, draft, decision, mergeable, merge, labels, body, changesBy, askedAgain, checks, job, questions, handsOff, claimedBy, stop, other, paused, note }
// paused: the owner put this PR's work off for now; the words say what goes first. An approved PR that is ready still merges.
// stop: the brain's own reason why it will not go on without the owner. other: a teammate's PR assigned to the owner.
// by: whose move it is: "pitwall", "you", "person", "github", or "later" (paused). target: the PR that move is on (the last one in a chain).
export function lineOf(pr, ctx, depth = 0, path = new Set()) {
  const l = plainLine(pr, ctx, depth, path);
  if (!pr.paused || pr.job || pr.claimedBy || pr.handsOff || pr.other || ctx.on === false || l.status === "Ready to merge") return l;
  return { ...l, status: pr.draft ? "Draft, paused" : pr.decision === "APPROVED" ? "Approved, paused" : "Paused for now", waitsFor: pr.paused, by: "later", tone: "mute", target: `${pr.repo}#${pr.n}` };
}
function plainLine(pr, ctx, depth, path) {
  const key = `${pr.repo}#${pr.n}`, s = (status, waitsFor, by, tone = "mute", target = key) => ({ status, waitsFor, by, tone, target });
  const approved = pr.decision === "APPROVED";
  if (pr.job) return s(pr.job === "merge" ? "Merging now" : "Being fixed now", "The job on it to finish.", "pitwall", "info");
  if (pr.other) return s("Assigned to you", "You to say that Pitwall may take it over. It never changes or merges a teammate's PR by itself.", "you");
  if (pr.handsOff) return s("Left alone", "You to take it off the hands-off list.", "you");
  if (ctx.on === false) return s("Paused", "You to switch My PRs on.", "you", "warn");
  if (pr.ownerHold) return s(pr.draft ? "Draft, paused" : "Paused for now", pr.ownerHold, "later");
  if (pr.claimedBy) return pr.claimActive ? s("Being fixed now", `The other session that works on it (${pr.claimedBy}).`, "person", "info") : s("Reserved by other session", `Reserved by ${pr.claimedBy}; active work is not confirmed.`, "person");
  const label = (pr.labels ?? []).find((l) => HOLD.test(l));
  if (label) {
    const open = blockersIn(pr.body, pr.repo, ctx.docsRepo).filter((b) => !ctx.closed?.has(`${b.repo}#${b.n}`));
    if (!open.length) return s("Blocked", `You to check the ${label} label. The PR's text names nothing that is still open.`, "you", "warn");
    path = new Set([...path, key]);
    const lines = open.map((b) => {
      const name = b.kind === "issue" ? `issue ${b.n}` : refOf(b.repo, b.n, ctx.home), next = b.kind === "pr" ? ctx.prs?.get(`${b.repo}#${b.n}`) : null;
      if (!next || depth >= 3) return { name, by: "person", text: `${name} to be done.` };
      if (path.has(`${b.repo}#${b.n}`)) return { name, by: "you", text: `${name}, which waits for this one. The two block each other.` };
      const l = lineOf(next, ctx, depth + 1, path);
      return { name, by: l.by, target: l.target, text: `${name} to merge. There: ${/^(Pitwall|GitHub|Docs|PR)\b/.test(l.waitsFor) ? l.waitsFor : l.waitsFor.charAt(0).toLowerCase() + l.waitsFor.slice(1)}` };
    });
    const first = lines.find((l) => l.by === "you") ?? lines.find((l) => l.by === "person") ?? lines[0];
    return s(approved ? "Approved, blocked" : "Blocked", first.text + (lines.length > 1 ? ` Also ${names(lines.filter((l) => l !== first).map((l) => l.name))}.` : ""), first.by, first.by === "you" ? "warn" : "mute", first.target);
  }
  if(pr.draft&&pr.autoReadyDraft&&/^Draft readiness: the check waits: A fix job still uses this clone \(([^)]+)#(\d+)\)/i.test(pr.stop??"")){
    const m=/A fix job still uses this clone \(([^)]+)#(\d+)\)/i.exec(pr.stop);
    return s("Draft verification", "Pitwall is finishing PR #"+m[2]+". This PR will be checked automatically next; nothing for you to do.", "pitwall", "info");
  }
  if (pr.draft) return pr.autoReadyDraft && pr.stop ? s("Draft verification blocked",pr.stop,"you","warn") : pr.autoReadyDraft ? s("Draft verification", "Pitwall to complete readiness checks before marking ready.", "pitwall", "info") : s("Draft", "You to mark it ready for review.", "you");
  const ask = pr.questions > 0 ? `your answer to ${pr.questions === 1 ? "1 question" : `${pr.questions} questions`}` : "";
  if (pr.stop) return s("Needs you", `${pr.stop}${ask ? ` Also ${ask}.` : ""}`, "you", "warn");
  if (pr.mergeable === "CONFLICTING") return s(approved ? "Approved, has a conflict" : "Has a conflict", `Pitwall to take the newest version in${ask ? `, and ${ask}` : ""}.`, ask ? "you" : "pitwall", ask ? "warn" : "info");
  if (ask) return s("Needs you", `Your${ask.slice(4)}.`, "you", "warn");
  if (pr.decision === "CHANGES_REQUESTED") {
    const by = pr.changesBy ?? [], again = by.length > 0 && by.every((x) => (pr.askedAgain ?? []).includes(x));
    return again ? s("Asked again", `${names(by)} to look again.`, "person") : s("Changes asked", `Pitwall to handle the points of ${names(by)}.`, "pitwall", "info");
  }
  if (pr.checks === "red") return s(approved ? "Approved, a check failed" : "A check failed", "Pitwall to fix the failed check.", "pitwall", "warn");
  if (pr.checks === "running") return s(approved ? "Approved" : "Checks run", "GitHub's checks to finish.", "github", "info");
  if (approved) return pr.points > 0 ? s("Approved", "Pitwall to handle the reviewers' last points.", "pitwall", "info")
    : ["CLEAN", "UNSTABLE", "HAS_HOOKS"].includes(pr.merge) ? s("Ready to merge", "Pitwall to merge it, within a few minutes.", "pitwall", "ok")
    : s("Approved", "GitHub to allow the merge. A rule of the branch is not met yet.", "github", "warn");
  return s("In review", "A reviewer to approve it.", "person");
}

// The watch. Only approved PRs. `since` restarts when the head, the status or the thing waited for changes.
// act: null, "push" (Pitwall's own move, nothing runs: start a check now) or "card" (still nothing after that: tell the owner).
// busy: repositories where a job runs now. A PR there waits its turn, so it gets no push, and a card only after busyCardAfterMin.
export function watchApproved(lines, before = {}, { now = Date.now(), pushAfterMin = 30, cardAfterMin = 120, busyCardAfterMin = 360, busy = new Set() } = {}) {
  const next = {};
  for (const l of lines) {
    if (l.decision !== "APPROVED" || l.draft) continue;
    const key = `${l.repo}#${l.n}`, sig = [l.head, l.status, l.waitsFor].join("|"), old = before[key], same = old?.sig === sig;
    const since = same ? old.since : now, min = Math.floor((now - since) / 60_000), running = /now$/.test(l.status);
    const mine = l.by === "pitwall" && !running;
    const turn = busy.has(String(l.target ?? key).split("#")[0]);
    const act = !mine ? null : min >= (turn ? busyCardAfterMin : cardAfterMin) ? "card" : !turn && min >= pushAfterMin ? "push" : null;
    next[key] = { sig, since, min, by: l.by, act, target: l.target ?? key, turn, pushedAt: same ? old.pushedAt ?? null : null };
  }
  return next;
}
