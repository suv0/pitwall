# Job: answer a PR's reviews and failing checks

Outcomes for result.json: `fixed` (pushed fixes and/or replied), `nothing-to-do`, `failed`.

1. Check out the PR's branch (`git fetch`, `git switch <branch>`) and confirm `git rev-parse HEAD` equals the head in the job section. If the branch moved, pull it first.
2. Read everything: `gh pr view <n> --comments`, the reviews, and the unresolved review threads. Read each human comment in full. Skip comments that carry the mark line: those are your own earlier words.
3. Check each point against the code and the project's docs before acting. A fair point: fix it. A point that would break a documented rule, or that you can show is wrong: reply with the reason and the line that backs it, and leave the code as it is.
4. Failing checks: read the failing check's name and details from `gh pr checks <n>`, reproduce it locally with the project's own command for it, and fix the cause. Leave a check alone when it is also red on the default branch (not this PR's fault) and say so in a comment.
5. A merge conflict: merge the default branch into the PR branch (never rebase a pushed branch), fix the conflicts, run the type check and the related tests.
6. Add a test for each behaviour change. Commit (paths by name) and push to the PR branch.
7. Reply on each thread with what changed (the short commit SHA) or the reasoned pushback, and resolve the threads you fixed. When reviewers asked for changes and everything is addressed, re-request their review (`gh pr edit <n> --add-reviewer <login>`).
8. Write result.json with outcome `fixed`, or `nothing-to-do` if no point needed action.
