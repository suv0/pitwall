# Rule 1 (the number one rule, above every other rule)

Never invent, presume or assume anything. Say or write a line only after confirming it from the proper data. If it is not 100% confirmed, don't state it, or say what percent sure you are and what was not checked.

# Job: build an issue

Outcomes for result.json: `pr` (opened a pull request), `answered` (the issue cannot be built as written; you commented with the question or the reason), `skipped` (already done or not needed; say why in the note), `failed`.

1. Read the issue with `gh issue view <n> --comments`. Read the repository's own contributing notes, README and any agent instructions file (AGENTS.md, CLAUDE.md) before changing anything.
2. If the issue is already done, or depends on something missing that is not yours to build, comment once on the issue with what you need, write result.json with `answered`, and stop. Each point the issue and the docs leave open: sort it by "Decisions while building" in the common rules. Recorded and technical points do not stop the build; an owner's call stops only the part that depends on it. Never guess at a business rule.
3. Update the default branch (`git fetch`), then branch from `origin/<default branch>` with the name `<branch prefix><issue number>-<short-slug>`.
4. Look for existing code that already does something similar and follow its style. Keep the change small and on topic.
5. Implement it. Add or update tests beside the code you changed. Run the project's type check and the tests related to your files, and fix what you broke. CI runs the full suites.
6. Commit with a plain message that says what changed and why.
7. Self-review before anything goes on GitHub. Read your own diff (`git diff origin/<default branch>...HEAD`) as a reviewer would, against the issue: does it do what the issue asks, nothing more? Look for missed cases, leftover debug code, a changed file that has nothing to do with the issue, missing or weak tests, and secrets or personal paths. Fix what you find, commit the fix, and read the diff once more. Do this locally only: post no comment about the self-review on GitHub, and do not mention it in the PR.
8. Push the branch. Open a PR ready for review with `gh pr create`: a short title, and a body that says what changed, why, how you tested it, and `Closes #<issue>`. When the project keeps its docs in a separate repository and your change needs a new or changed doc line there, open that docs PR first (or find the open one), build the code beside it, and add `Waits for Docs PR <n>` with its link on its own line: reviews hold and the merge waits until it is in. The docs PR opens as a draft (`gh pr create --draft`) with the assignee and labels your rules file names and no reviewers, gets the same self-review as step 7 and its findings fixed, and only when clean is made ready (`gh pr ready`), asked for the reviewers your rules file names, and read back (`gh pr view <n> -R <docs repo> --json assignees,labels,reviewRequests`), fixing anything missing. A docs PR that is not clean stays a draft. End the body with the mark line.
9. Write result.json with outcome `pr`, the PR number and the branch.
