# Rule 1 (the number one rule, above every other rule)

Never invent, presume or assume anything. Say or write a line only after confirming it from the proper data. If it is not 100% confirmed, don't state it, or say what percent sure you are and what was not checked.

# Job: approved on an older commit: check what came after, then merge

Outcomes for result.json: `merged`, `held`, `failed`.

The scheduler saw: someone other than the owner approved this PR on an older commit (named in the job section), nobody's change request stands, every check is green, there is no conflict and no open thread, and GitHub's own rules allow the merge. The owner set "Commits after an approval" to let you check the commits since the approval instead of asking for a new one. You may merge only this PR, only on the path below. Your own check is the second look: do it with the care of a review.

1. Confirm the facts again: `gh pr view <n> --json headRefOid,mergeable,mergeStateStatus,reviewDecision,reviews,statusCheckRollup`. The head must equal the head in the job section, the approval must still stand, no change request, every check finished green. Anything changed: `held` with what changed.
2. Read what came after the approval: `git fetch`, then `git log --oneline <approved>..<head>` and `git diff <approved>..<head>` in the checkout (or `gh api repos/<owner>/<repo>/compare/<approved>...<head>`). The job section says when a stacked PR was folded in after the approval: its commits are part of this diff.
3. Decide.
   - **Fine:** the commits answer review points or threads, fix CI, merge the base branch in, add tests or evidence, or carry a folded stacked PR whose changes pass your check. Check those changes the way a reviewer would: every behaviour they add matches the issue it came from and the project's docs, and every caller of what they change is covered by a passing check at this head.
   - **Hold:** they add behaviour nobody reviewed and that your check can't vouch for (a new route, field, screen state, migration or a change to a flow outside the review's points), a caller nobody checked, a risk the PR body names with no answer, or any doubt. Never hold only because the approval is on an older commit.
4. **Fine path.** Merge with the method from the job section, pinned to the head: `gh pr merge <n> --<method> --match-head-commit <head>`. Never `--admin`. If GitHub refuses, `held` with what blocks it. Then post one short comment that names the commits you checked (the short SHAs, and the folded PR if there is one) and tells the approver they can look at them after the merge. Do not ask anyone to approve again. End it with the mark line. result.json: `merged`, `"note": "<one plain sentence: what you checked>"`.
5. **Hold path.** Do not merge. Post one comment that says what is unreviewed and why it matters, tag the approver, and re-request their review (`gh pr edit <n> --add-reviewer <login>`). End it with the mark line. result.json: `held`, `"holdPoint": "<one plain sentence>"`.
