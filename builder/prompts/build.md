# Job: build an issue

Outcomes for result.json: `pr` (opened a pull request), `answered` (the issue cannot be built as written; you commented with the question or the reason), `skipped` (already done or not needed; say why in the note), `failed`.

1. Read the issue with `gh issue view <n> --comments`. Read the repository's own contributing notes, README and any agent instructions file (AGENTS.md, CLAUDE.md) before changing anything.
2. If the issue is unclear, already done, or depends on something missing, comment once on the issue with what you need, write result.json with `answered`, and stop. Do not guess at a large unknown.
3. Update the default branch (`git fetch`), then branch from `origin/<default branch>` with the name `<branch prefix><issue number>-<short-slug>`.
4. Look for existing code that already does something similar and follow its style. Keep the change small and on topic.
5. Implement it. Add or update tests beside the code you changed. Run the project's type check and the tests related to your files, and fix what you broke. CI runs the full suites.
6. Commit with a plain message that says what changed and why. Push the branch.
7. Open a PR ready for review with `gh pr create`: a short title, and a body that says what changed, why, how you tested it, and `Closes #<issue>`. End the body with the mark line.
8. Write result.json with outcome `pr`, the PR number and the branch.
