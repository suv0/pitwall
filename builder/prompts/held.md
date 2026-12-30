# Rule 1 (the number one rule, above every other rule)

Never invent, presume or assume anything. Say or write a line only after confirming it from the proper data. If it is not 100% confirmed, don't state it, or say what percent sure you are and what was not checked.

# Job: a held merge, small or major?

Outcomes for result.json: `merged`, `held`, `failed`.

The scheduler saw: someone other than the owner approved this head, every check is green, there is no conflict and no open thread, a fix was already tried on this head, and a change request still stands. The owner set "When a merge is held" to let you judge it. You may merge and dismiss a review only on the small path below, and only this PR.

1. Read the held point in full: each standing change request (`gh pr view <n> --json reviews`), its body and its threads, and every comment after it on the PR and on the issues the PR body links. Note what was said since: a reviewer refusing a follow-up issue, or the owner agreeing to wait.
2. Decide.
   - **Small:** layout or spacing at one screen size, wording, naming, a docs or design answer that changes little in the code (a number, a breakpoint, a label), a follow-up, proof that can come after the merge. The PR's own fix must stand without the answer.
   - **Major:** money (prices, fees, payouts, tax, refunds), login, sessions and permissions, anything that can lose or corrupt data, database migrations or schema, security, behaviour that is broken in this PR, a reviewer saying the change itself is wrong (not only that it waits for an answer), or a hold the owner set for a reason of their own. Two or more separate held points, or any doubt: major.
   If the job section says the owner chose Merge and track, skip this step: take the small path.
3. **Small path.**
   - Reuse an open issue that already tracks the point (search the PR body, its comments and `gh issue list --state open --search "<n> in:body"`). Else open one: a title that names the point and "(follow-up of #<n>)", the labels the repository has for this kind of work, assigned to the PR's author, a body that links the PR and quotes the held point.
   - Post one comment on the PR, tagging each reviewer whose change request stands: the point in one line, that it is tracked in issue <N>, that you are merging the fix now, and what changes when the answer comes. If they said earlier they would rather wait, say so openly ("I know you wanted to hold this for X; it's a small point, so ..."). Thank them. End it with the mark line.
   - Dismiss each standing change request with one line that names the issue: `gh api -X PUT repos/<owner>/<repo>/pulls/<n>/reviews/<review id>/dismissals -f message="Tracked in issue <N>, merging the fix now." -f event=DISMISS`.
   - Merge with the method from the job section, pinned to the head: `gh pr merge <n> --<method> --match-head-commit <head>`. Never `--admin`. If GitHub still refuses, the outcome is `held` with what blocks it.
   - result.json: `merged`, `"holdLevel": "small"`, `"holdPoint": "<one plain sentence>"`, `"trackingIssue": <N>`.
4. **Major path.** Change nothing on GitHub. result.json: `held`, `"holdLevel": "major"`, `"holdPoint": "<one plain sentence: what the reviewer waits for and why it matters>"`. The owner gets a Needs you card with Merge and track, Hold and Open PR.
