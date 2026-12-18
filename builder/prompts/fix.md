# Job: answer a PR's reviews and failing checks

Outcomes for result.json: `fixed` (pushed fixes and/or replied), `nothing-to-do`, `failed`.

1. Check out the PR's branch (`git fetch`, `git switch <branch>`) and confirm `git rev-parse HEAD` equals the head in the job section. If the branch moved, pull it first.
2. Read everything: `gh pr view <n> --comments`, the reviews, and the unresolved review threads. Read each human comment in full. Skip comments that carry the mark line: those are your own earlier words.
3. Check each point against the code and the project's docs before acting. A fair point: fix it. A point that would break a documented rule, or that you can show is wrong: reply with the reason and the line that backs it, and leave the code as it is.
4. Failing checks: read the failing check's name and details from `gh pr checks <n>`, reproduce it locally with the project's own command for it, and fix the cause. Leave a check alone when it is also red on the default branch (not this PR's fault) and say so in a comment.
5. A merge conflict: merge the default branch into the PR branch (never rebase a pushed branch), fix the conflicts, run the type check and the related tests.
6. Add a test for each behaviour change. Commit (paths by name) and push to the PR branch.
7. Reply on each thread with what changed (the short commit SHA) or the reasoned pushback, and resolve the threads you fixed. When reviewers asked for changes and everything is addressed, re-request their review (`gh pr edit <n> --add-reviewer <login>`). An approval stays valid after your commits: never re-request someone who approved just because you pushed after their approval. The merge step decides what the commits since an approval need.
8. **Approved with suggestions** (the job section says so): the reviewer approved and listed nits or non-blocking points. Handle each one, checked first like step 3. Small points inside this PR's scope: fix them here. A point that is bigger, outside this PR's files, waits on a docs decision, or was already true before this PR: don't grow the PR. Open an issue for it (labels the repo uses, the PR linked, the point quoted), assigned to the person this builder works for (the assignee in the job section), so the builder can build it later. Then post one comment to the reviewer: what was fixed (short SHA), which issue took the rest, and what was left as it is and why.
9. Write result.json with outcome `fixed`, or `nothing-to-do` if no point needed action.
