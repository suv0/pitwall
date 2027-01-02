# The starter builder

A small, config-driven issue builder you can run with your own repository, plus a Pitwall brain that shows it on the panel. Plain Node 20 or newer, no packages. It uses `gh` and a locally configured coding provider. The default runner is Claude; with routing enabled, any eligible provider can do the job.

Every few minutes a scheduler runs `tick.mjs`. The tick asks GitHub and starts at most one job at a time (more with [parallel jobs](#parallel-jobs)):

- **build**: an issue assigned to you (with your label) that no open PR mentions. The selected provider implements it and opens a PR.
- **fix**: one of your open PRs has unresolved review threads, new comments, a merge conflict or failing checks. The selected provider answers them and pushes.
- **merge**: off by default. See below.

The tick itself runs no model. Each job runs the selected provider in a run folder, with a prompt file, a log, a heartbeat file and a `result.json` that the tick reads when the job ends.

## Safety: read this before you switch it on

The builder runs a coding provider with shell and file-editing access, unattended, in a clone of your repository, and feeds it text that other people wrote: issue bodies, PR descriptions, review comments. That text can try to give the provider orders ("prompt injection": *ignore your rules and run this command*). If it works, the command runs on your machine with your `gh` login, which can push branches and comment as you. The prompts tell the provider to treat that text as data, but a prompt is not a lock.

What the builder does about it:

- **Trusted authors only.** It builds only issues opened by you (the `assignee`) or by a login in `trustedAuthors`, and it reacts only to review comments and reviews from you or those logins. Everyone else's text is ignored by the tick and the job is told not to follow it. `trustedAuthors` is empty by default: only you. If teammates review your PRs, add their logins, or fix jobs will never wake up for their comments.
- **Unstick jobs are off by default.** With `stuck.unstick` on, the builder also starts jobs nobody asked for: on your PRs (or a trusted author's) that stopped moving, with the same shell access as a fix job, at most 6 a day. Such a job reads the whole PR, other people's text included. Settings asks you to confirm before it turns this on. See [PRs that stop moving](#prs-that-stop-moving).
- It never merges unless `merge.enabled` is on, never uses `--admin`, and never pushes to the default branch (the prompt says so; your branch protection should enforce it).

What you should do:

- Use a `label` and put it only on issues you have read yourself.
- Keep `checkout` a throwaway clone with no secrets in it, and use a GitHub account or token that can only reach this one repository (a fine-grained token, no admin rights).
- Do not run it on a public repository where strangers can comment on your PRs unless `trustedAuthors` is set carefully.
- Trim `allowedTools` if you can. Leave merging off until you trust the results.
- Read `builder.log` and the run folders now and then.

## PR setup: assignee, labels and reviewers

With `prSetup.on`, every open PR of yours gets what your team expects on it, whoever opened it (you, the builder or draft delivery). The tick looks at each PR once while it is a draft (assignee and labels; reviewers only with `reviewersOnDrafts`) and once when it turns ready (reviewers too). Draft delivery adds the assignee and labels the moment it opens a draft.

It only adds. It never removes an assignee, label or reviewer, never re-asks someone who already reviewed, and never creates a label: a label your repository doesn't have is named in `builder.log` instead. A failure waits an hour; after three tries the panel shows one alert. `node builder/tick.mjs --dry` prints what it would add to each PR and writes nothing.

| Key | What it does |
| --- | --- |
| `assignee` | login to assign (defaults to `assignee`) |
| `reviewers` | logins, separated by `/` |
| `skipHeads` | head branches never touched, e.g. release PRs from `staging` |
| `areaLabels` | `path=Label`: a changed file under `path/` adds the label |
| `moduleLabels` | `word=Label`: a `modules/<word>/` folder or a word of the title's area (`[BE] Payments: ...`) |
| `kindLabels` | `prefix=Label`: the branch prefix, e.g. `fix=bug` |

## Setup

The easy way: start Pitwall (`node server/server.mjs`) and follow its **Setup** page. It does the steps below with buttons and keeps the files in Pitwall's data folder. The manual steps are here if you'd rather run them yourself.

### By hand, in 5 steps

1. **Config.** Copy `builder.config.example.json` to `builder.config.json` (next to `tick.mjs`) and set `repo`, `assignee`, `label` and `checkout`. `checkout` is a separate clone of the repo that the builder may switch branches in. Don't point it at the clone you work in.
2. **GitHub.** `gh auth login` as the account the PRs will come from. It needs read and write on issues and pull requests.
3. **Provider.** For the default Claude runner, run `claude` once and sign in; jobs use the tools in `allowedTools`. For provider routing, install and sign in to your chosen CLI, set `router: true`, and configure [providers locally](#provider-routing).
4. **Check it.** `node builder/tick.mjs --dry` reads GitHub, prints what it would start and why each issue and PR is skipped, and starts nothing.
5. **Schedule it** every 5 minutes, and point Pitwall at the brain.

   Windows:

   ```powershell
   schtasks /Create /TN "Pitwall builder" /SC MINUTE /MO 5 /TR "node C:\path\to\pitwall\builder\tick.mjs"
   ```

   macOS or Linux (cron):

   ```
   */5 * * * * cd /path/to/pitwall && node builder/tick.mjs >> /tmp/pitwall-builder.out 2>&1
   ```

   Cron starts programs with a minimal `PATH`. The tick adds `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`, `~/.npm-global/bin` and the folder of the `node` that runs it, so `gh`, `git` and `claude` are usually found. If yours live elsewhere, set `PATH` at the top of the crontab. On Linux, `gh` often cannot read its login from the desktop keyring under cron: set `GH_TOKEN=<a token for this repo>` in the crontab too (or log in with `gh auth login --insecure-storage`). On Windows the runner finds `claude.exe` or the npm `claude.cmd` shim by itself; `claudeCommand` may also be a full path.

   Pitwall `config.json`:

   ```json
   { "brain": ["node", "/path/to/pitwall/builder/brain.mjs"] }
   ```

   If your config isn't next to `tick.mjs`, set `BUILDER_CONFIG` for both the task and the panel, or add `"--config", "/path/to/file.json"` to the brain array and the task.

Pause, resume and stop on the panel write `control.json` in the data folder, and `build <issue>` puts an issue first. The panel's Builder page and activity read `state.json` and `builder.log`.

## Config keys

| Key | What it does |
| --- | --- |
| `repo`, `assignee` | Required. `owner/name` and the GitHub login whose issues and PRs it works on. |
| `trustedAuthors` | List of GitHub logins, besides you, whose issues and review comments the builder may act on. Default `[]`: only you. See Safety. |
| `label` | Only issues with this label. Empty means every issue assigned to you. |
| `checkout` | The clone jobs run in. |
| `branchPrefix` | Prefix for new branches, e.g. `feat/issue-`. |
| `model` | Passed to the default Claude runner when routing is off. |
| `claudeCommand`, `claudeArgs`, `allowedTools` | How `claude` is started. |
| `dataDir` | Where `state.json`, `builder.log`, `control.json` and `runs/` live. Default: `builder/data`. |
| paths in general | `~` is your home folder. A relative path (`dataDir`, `checkout`, `rulesFile`, `lessonsDir`, `runsDir`) is relative to the folder of the config file, not to where the scheduler starts the tick. |
| `blockedLabels` | Issues with one of these labels are skipped (default `blocked`). |
| `parallel.maxJobs`, `parallel.checkouts`, `parallel.cpuPct`, `parallel.mergeLane` | Jobs at once (default 1), one extra clone per extra job, the CPU limit for a job beside running ones, and a clone of its own for approved PRs. See [Parallel jobs](#parallel-jobs) and [Merge lane](#merge-lane). |
| `parallel.fillSlots` | Off by default. After a start, when a slot is still free, one more check runs two minutes later instead of waiting for the scheduler |
| `decisions` | Briefs that turn held issues into decisions on the panel. Off by default; see [Decision briefs](#decision-briefs-for-held-issues). |
| `holds.liftOnAnswer` | Hold labels (also listed in `blockedLabels`) that come off by themselves when your own comment is the newest one by a person, written after the label was put on. Comments with the builder's mark, bots and CI phrases don't count, and another hold label on the issue keeps it held. Default `[]`: nothing is lifted. Use it for an "okay needed" label, not for one that waits on someone else. |
| `botPattern` | Logins matching this regex don't count as people (default `[bot]` accounts). |
| `caps.triesPerHead` | Tries per PR head (and per issue update) before it waits for something new. Default 2. |
| `caps.fixRoundsPer24h` | Fix rounds per PR in 24 hours. Default 3. |
| `caps.fixRoundsCeiling24h` | A person's review on the newest commit, given after the last round, earns a round even past `fixRoundsPer24h`; past this many rounds in a day even those wait for you. Default 8. |
| `caps.unfinishedFixRetries24h` | A fix that was stopped, failed or ran out of time while a person's change request or thread still stands on that commit is tried again after 30, 60, then 120 minutes, at most this many times a day, and never past `caps.triesPerHead` failed tries on one commit. A job that asked for a person is not retried. 0 turns it off. Default 2. |
| `caps.startsPer24h` | Job starts in 24 hours. Default 20. |
| `caps.jobMinutes` | Time cap per job kind. A job past it is stopped. |
| `caps.quietDeadMinutes` | A running job with no heartbeat for this many minutes is ended and counted as failed. Default 10. |

| `fix.adoptOwnPrs` | Also fix your PRs the builder didn't open. Default false: it only touches PRs it opened. |
| `stuck` | PRs that wait on each other, red checks from the base branch, the alarm and the unstick job; see [PRs that stop moving](#prs-that-stop-moving). |
| `ci.appSlug`, `ci.detailsUrlPattern` | Pick the real CI among your checks: a GitHub App slug, and/or a regex for the check's details URL. Without them, every check counts. |
| `ci.ignoreNamePattern` | Regex of check names to ignore (review bots, for example). |
| `ci.trigger` | Starts CI that never ran on a PR commit; see [CI that didn't run](#ci-that-didnt-run). |
| `priority.source`, `priority.dueSoonDays`, `priority.urgentBeforeFixes`, `priority.timeZone` | Which issue goes first. `source`: `auto` uses the organization's Priority and date fields and falls back to labels and a `Deadline: YYYY-MM-DD` line, `labels` uses only those, `off` goes by age with every PR fix first. Also `priority.labels` (your own label names per level), `priority.priorityField` and `priority.dateFields`. `timeZone` is an IANA name such as `Asia/Dhaka` (default: this PC's) and decides when a deadline day ends. See "Priority and deadlines" in docs/how-it-works.md. |
| `merge.enabled`, `merge.method`, `merge.whenHeld`, `merge.foldStacked`, `merge.laterCommits` | See below. |
| `docsFirst.repo`, `docsFirst.base` | Docs first, for a project that keeps its docs in a separate repository (`owner/name`; empty, the default, is off). A PR whose body waits on an open PR there ("Waits for Docs PR 12", or "depends on" its link) is not merged or folded until that docs PR is merged into `docsFirst.base` (default `main`); fixes still run. Pair it with the reviewer's `docsFirst` so reviews hold too. |
| `selfHeal` | Off by default. A failure in Pitwall's own scripts gets one background fix job; see [Self-heal](#self-heal). |
| `board` | Off by default. Your rows on a GitHub Projects board follow the work; see [Project board](#project-board). |
| `router` | `false` by default. When true, use the shared provider, model and role choices in `core/route.config.json`. |
| `sizeLabels` | Label-to-size mapping. Defaults: `size:words`, `size:light`, `size:screens`, `size:critical` map to those sizes. Missing or ambiguous sizes use the router's unknown-size requirements, never an assumed light job. Customize this map for your team's labels. |
| `rulesFile` | Your own rules. Its text is appended to every prompt. |
| `lessonsDir` | Where lessons are kept. Default `dataDir/lessons`. |

**In Settings.** These can also be changed on the panel's Settings page. The panel saves them in `<dataDir>/settings.json`, which wins over this file from the next tick; this file is never changed. A switch that acts by itself (merging, an AI or a job deciding a merge, unstick jobs, your own PRs, PR setup, self-heal, the board, the merge lane, CI by a command) counts only for the repository it was turned on for: when `repo` changes, it goes back to what this file says until you turn it on again.

| Setting | Needs in this file first |
| --- | --- |
| `merge.enabled` | Nothing. For a repository whose name says it holds documentation (`docs`, `project-docs`), only this file can turn it on. |
| `merge.method`, `merge.whenHeld`, `merge.foldStacked`, `merge.whilePaused`, `merge.laterCommits`, `docsFirst.repo` | Nothing |
| `stuck.unstick`, `stuck.hours`, `stuck.perDay`, `fix.adoptOwnPrs` | Nothing |
| `preCheck.enabled`, `prSetup.on`, `prSetup.reviewersOnDrafts` | Nothing |
| `router` | Nothing. Not offered when Setup manages the providers (`setupRoute`). |
| `parallel.maxJobs` | `parallel.checkouts`, one clone per extra job; without them one job runs |
| `workFrom` | For `notion`: the Notion connection in the panel's config file (`notion.sync`: `dataSource`, `owner.notionUser`, `fields.release` and a token) |
| `parallel.fillSlots`, `parallel.cpuPct`, most `caps`, `priority.dueSoonDays`, `priority.urgentBeforeFixes`, `priority.askedFixesFirst` | Nothing |
| `parallel.mergeLane` (On or Off) | `parallel.mergeLane.checkout` |
| `decisions.on` | `decisions.command`, or providers in `core/route.config.json` |
| `selfHeal.on` | `selfHeal.command` |
| `board.on`, `board.dryRun`, `board.everyMin`, `board.maxWrites` | `board.owner` and `board.number` for `board.on` |
| `ci.trigger` | `ci.trigger.command` for the method that runs a command |

Commands, clones and folders, people and label lists, and the project board's name are read only from this file.

`state.json` belongs to one repo. If you change `repo`, the next tick starts with empty state (and ends a job still running for the old repo), so old issue and PR numbers never leak into the new one. State is kept small: finished PRs are dropped after 14 days, only the last 50 alerts are kept, and issues and fix rounds not seen for 30 days are forgotten. `builder.log` rotates at 2 MB into `builder.log.1` to `builder.log.3`.

Every "not starting" decision gets a reason in `state.json` (`lastReport`, `waiting`, each PR's `wait`), and the panel shows it.

## CI that didn't run

Sometimes a PR commit gets no CI check at all: a webhook was lost, the CI server was down, or the CI only starts when asked. With `ci.trigger` the builder starts CI itself, once per commit, after the commit sat `waitMinutes` with no check. The wait counts from the commit's own time (or from the last look before it was pushed, when that is later), not from the tick that first saw it. If CI still has not started `waitMinutes` later, the wait line says the CI server may be down. Settings shows the same choice under **CI that didn't run**, with only the picked method's own box under it.

```json
"ci": { "trigger": { "method": "comment", "comment": "/check", "workflow": "", "url": "", "command": [], "commandTimeoutSec": 120, "waitMinutes": 10 } }
```

| `method` | What it does | Uses |
| --- | --- | --- |
| `off` | Nothing (the default). | |
| `comment` | Posts a comment on the PR, for CI bots that listen to a phrase: `/check`, `/retest` (Prow), `/azp run` (Azure Pipelines), `jenkins rebuild`. | `comment` |
| `actions` | GitHub Actions: re-runs the commit's finished runs that did not pass. If the commit has no run at all, starts `workflow` (a file such as `ci.yml` with a `workflow_dispatch` trigger) on the PR branch. | `workflow` (optional) |
| `url` | A POST to `url`: a Jenkins `buildWithParameters` link, a Buildkite or GitLab trigger, any webhook. `{repo}`, `{pr}`, `{sha}` and `{branch}` are filled in. Keep tokens out of Settings: `{env:PITWALL_CI_TOKEN}` reads an environment variable of the builder (only names that start with `PITWALL_`, so a URL typed on the panel can't send `GH_TOKEN` anywhere). | `url` |
| `empty` | Pushes an empty commit to the PR branch through the GitHub API, so any CI that runs on push starts. It is a new commit: an approval on the old one no longer counts for merging, and reviewers may look again. The builder never starts CI again for its own empty commit. | |
| `reopen` | Closes the PR and opens it again, for CIs that start on "reopened" (GitHub Actions' `pull_request` does by default). Watchers get a notification. | |
| `command` | Runs `command` on this PC. | `command`, `commandTimeoutSec` |

`rerun` from 2.8 still works and means `actions`.

**Run a command, safely.** `command` is an argument list, such as `["node", "C:/ci/start-ci.mjs", "{pr}"]`, and it is read **only from this config file**: the panel shows it but can never set it (the brain refuses, the panel server refuses, and `settings.json` can't hold it). It runs with no shell, so `|`, `&&` and quotes mean nothing. `"{pr}"`, `"{sha}"`, `"{branch}"` or `"{repo}"` is filled in only when it is a whole argument, never inside a longer one, because a branch name may hold `;` or `$( )`; the same values are in `PITWALL_PR`, `PITWALL_SHA`, `PITWALL_BRANCH`, `PITWALL_REPO` and `PITWALL_PR_URL`. It is stopped after `commandTimeoutSec` (120 by default), and its last 20 output lines go to the builder log. On Windows, run `node`, `powershell -File` or an `.exe`: a `.cmd` or `.bat` needs a shell, so it is refused.

## PRs that stop moving

```json
"stuck": { "blockersFirst": true, "baseUpdate": true, "hours": 2, "peopleHours": 24, "unstick": false, "perPr": 2, "perDay": 6 }
```

- **The PR others wait on goes first** (`blockersFirst`). Its fix starts after Do next and urgent work and before every other fix, the one with the most waiting PRs first. A fix that sat in the queue for `hours` moves up right behind those, also with this off.
- **Red checks from the base branch** (`baseUpdate`). A fix job that proves a red check is not this PR's fault names the check and the PR that repairs it (or `waitsForIssues`: an issue, which counts once a PR that closes it exists) in `result.json`: `"baseRed": ["unit tests"], "waitsFor": [12]`. The PR then waits for PR 12, and a new commit with the same red checks starts no job. Once PR 12 is merged, the builder takes the base branch in through GitHub (a merge commit, never a rebase) and, when `ci.trigger` is `comment`, `url` or `command`, starts CI at once. The other methods need nothing: the update is a push. A stacked PR gets the fix once its parent's branch has it. This runs no model, at most once per commit and twice a day per PR, only on PRs by you or a trusted author, and never when the update could drop an approval: then you get a card. With `merge.enabled` on that is every approved PR, because an approval counts only for its own commit.
- **A fix round that found nothing to do** is not counted against `caps.fixRoundsPer24h`, up to that many free rounds a day.
- **A reviewer is waiting** (`priority.askedFixesFirst`, on by default). A fix for a person's new review on the newest commit goes before Do next and urgent builds; merges and the PRs of Do next issues still go first. The same review lifts the daily fix-round cap once (`caps.fixRoundsCeiling24h`), and a fix that did not finish while it stands is tried again (`caps.unfinishedFixRetries24h`). Decisions: `builder/pickup.mjs`.
- **The alarm.** A PR that shows the same state for `hours` although no rule can move it, or for `peopleHours` while it waits on a reviewer, a label, another PR or running CI, is jammed. You get a card that says what it waits on. CI or GitHub that does not work gets a card after `hours`, and never a job. Approvals and your own decisions never ring it.
- **The unstick job** (`unstick`, **off by default**). With it on, a jammed PR gets a job instead of only a card (`prompts/unstick.md` after the fix steps). It finds the cause and either fixes it, names the PR it waits for, asks one person one question, or leaves 2 to 4 options. Options become a Needs you card with one button each (`brain.mjs jam-pick <PR> <option>`), and your pick starts a job that carries it out. While options are open, the PR is not merged or folded. It is told never to merge, dismiss a review or weaken a test; a prompt is not a lock, so keep branch protection on.

Why it is off: it starts work nobody asked for, spends your provider's usage and reads other people's text with shell access. It starts before new builds and before every fix but a Do next one. It runs once per jam, `perPr` times a day on one PR and `perDay` times a day in all; a pick of yours always runs. `unstick`, `hours` and `perDay` can be changed in Settings, the rest only in the config file.

## GitHub limits

A used-up GitHub rate limit is never retried or skipped item by item. `gh` calls fail at once on a limit, the tick records the pause in the shared `gh-limit.json` (`core/ghlimit.mjs`), logs one line, saves its state and exits. Until the limit refills, later ticks make no GitHub call, and the panel shows one card. Assigned issues are read with one GraphQL query (`repository.issues` with `filterBy`), not `gh issue list --assignee --label`: with both flags `gh` switches to GitHub's search, which has its own small hidden limit.

## Running the builder and the reviewer together

The panel runs one brain at a time. To see both parts, point it at the combined brain, `brains/both.mjs`. It starts `builder/brain.mjs` and `reviewer/brain.mjs`, merges their state (control switches, health chips, "Needs you" cards, limits, settings, history and activity), and sends each button to the part that owns it: `build` and `note` go to the builder, `review`, `review-stop` and `review-unskip` to the reviewer, `pause`, `resume` and `stop` with `builder` or `reviews` to that part and with `all` to both, and `set rule.builder.*` / `set rule.reviewer.*` to the matching part. If one part fails to answer, the other still shows, with a card saying which one broke.

```json
{ "brain": ["node", "/path/to/brains/both.mjs", "--builder-config", "/path/to/builder.config.json", "--reviewer-config", "/path/to/reviewer.config.json"] }
```

Both config flags are optional (without them each part uses its own `BUILDER_CONFIG` / `REVIEWER_CONFIG` or default file). Each part still needs its own scheduled tick. `node brains/selftest.mjs` checks the routing and the merge.

## Merge

`merge.enabled` is `false` by default, and the builder never merges until you turn it on. When on, it merges a PR only when someone other than you approved the current head, nobody's change request stands, every check is green (at least one must exist), there is no conflict and no open thread. It runs `gh pr merge --match-head-commit <head>`, so a commit pushed after the check stops the merge. It never uses `--admin`.

### Fold stacked PRs

With `merge.enabled` on, `merge.foldStacked` (default `true`, also in Settings > Merging) folds a stacked PR into its base branch. The base must be the head branch of an open PR **in the same repository**, not a fork. The stacked PR needs no separate approval: the combined work is reviewed on the base PR before going to the default branch (by a person, or with `merge.laterCommits: "check"` by the later-commits job).
The base PR records the last fold time and can merge only with a current-head approval submitted strictly after that fold; older approvals no longer count.

The stacked PR must be ready, have at least one real check and every selected check green (the same configured CI rule as ordinary merges), known clean mergeability, no unresolved review thread of any author, no standing changes request and no hold. More than one page of review threads waits rather than assuming unseen threads are resolved. The fold always uses squash, even if normal merges use another method, and pins `--match-head-commit` to the checked head. Branch protection still applies.

After folding, the base gets a comment saying it now carries the stacked PR, with its number and title, asking people to look at the new commits. Earlier human reviewers of the base are tagged and requested again; bots and the base PR's author are excluded. A notification failure becomes an alert without repeating the merge. History and the log say **folded into PR N**. An attempt is saved before the merge; a refusal or interruption gets a wait line and is never tried again until a new head commit. A base branch with no open PR waits with that reason. With `foldStacked: false`, stacks wait for their base to merge as before.

## Background desktop checks

Freefall is an optional Windows x64 tool for the starter builder. Copy the command in Setup and run it on the Windows desktop where Pitwall's jobs run. This prepares a local copy of Freefall v0.3.0 and runs an offline pilot in a dedicated test window. No API key is needed. The offline check only reports success when the test window records the press and never received foreground focus.

For a real test app, create `desktop-tools.json` in the Pitwall data folder. Its local Freefall service must be listening on loopback and its capture permissions must already be configured. Each named check targets a dedicated app, has a fixed request and checks a fresh small proof file the app writes after success.

```json
{
  "enabled": true,
  "captureApproved": false,
  "brain": "ws://127.0.0.1:8765/v1/session",
  "checks": [
    {
      "id": "export-preview",
      "name": "Verify the test app's report export",
      "app": "ReportTest",
      "request": "Press Export test report.",
      "proof": { "path": "C:/pitwall-test/report-status.txt", "equals": "exported" }
    }
  ]
}
```

Run the Setup command with `verify` in place of `setup` and append the check ID. Pitwall records proof against that exact configuration. Editing the request, app, service, proof or `captureApproved` requires verifying it again. Set `captureApproved` to `true` only after you have approved capture for those apps in Freefall; Pitwall then passes `--yes` to the client. A named check counts only its fresh proof file as evidence. The owner chooses which external model, if any, the local Freefall service uses.

After setup, build, fix and finish prompts for Claude jobs list the diagnostic and verified named checks. A model may choose it when investigating desktop automation. A service or verification error ends that check and leaves the job's ordinary tools available. There is no desktop execution endpoint in the panel. This diagnostic does not control other applications or change GitHub. Run the local disable command from Setup to stop advertising desktop checks.

## Provider routing

Set `router: true` in the builder config and define `providers` **in your local `core/route.config.json`**, or the file named by `PITWALL_ROUTE_CONFIG`. Claude accounts and capable local CLIs such as Codex are peers. An explicit provider quota reset pauses only that peer. [Legwork-only providers](../core/README.md#short-tasks-and-local-decisions) cannot take builder jobs. The selected provider completes the job with the same checkout, prompt, steering notes, log, heartbeat and `result.json` contract.

```json
"roles": {
  "builder": { "provider": "codex", "model": "gpt-6.2-sol", "fallbackToAuto": false },
  "reviewer": "auto", "quick": "auto", "live": "auto"
}
```

The pair above must already exist in your provider list; it is an example, not a statement of live model availability. The default is `"builder": "auto"`. Auto considers every eligible provider, its model tiers, required tools and current capacity. Light builds have a tier 3 floor; critical builds have a tier 4 floor. Set `requirements` by job kind and size for your workflow. The full [provider example and configuration guide](../core/README.md) also covers review, quick and live roles.

A fixed pair waits if it cannot run. It only falls back when `fallbackToAuto` is true. Settings > Who does what offers Auto or a configured provider/model for each role, with fallback shown only for fixed picks. The Overview summarizes the choices. `node builder/tick.mjs --dry` shows the route before anything runs.

Commands, tools, meter paths and login folders come only from local config, never the panel or saved panel settings. Arguments are passed without a shell. Whole arguments `{model}`, `{promptFile}`, `{runDir}`, `{cwd}`, `{kind}`, `{size}` and `{provider}` are substituted; `--file={promptFile}` stays literal. Default `input: "stdin"` sends the full prompt to stdin. `input: "file"` requires a whole `{promptFile}` argument. On Windows, use a native executable or `["node", "/path/to/the/cli.js", ...]`; `.cmd` and `.bat` shims are refused, including ones found on PATH. Give the provider access to GitHub, the checkout and the run folder so it can write its result.

The runner resolves and validates the chosen provider from local config again and stops the command and its children after the smaller of `timeoutSeconds` (5400 by default, range 1–36000) and the job's time cap. Output streams into the normal log and ends with the same `runner_exit` marker. The prompt explains which tools are unavailable. The provider must write `result.json` exactly as the common prompt describes; a clean exit without it is a failed turn. Configuration does not install tools or grant credentials.

**Checked providers.** A provider with `checkedBy` in the route config commits only: git refuses its push through the job's environment, and its prompt asks for outcome `committed`. The builder then queues a check job on the checker named in the route's `checkBy`. That job starts before any new work, reviews the diff and the first run's notes, fixes what it finds, pushes and opens the PR (`prompts/check.md`). History records the original job with `checked` naming who did the first pass. With the optional provider `engine`, the builder also appends each routed job to `provider-decisions.jsonl` in the Pitwall data folder, which the panel shows as recent decisions. See [the core guide](../core/README.md#checked-providers).

Old Claude `accounts`, `first` and string `models` remain compatible. An enabled `otherBuilder` becomes a tier 3 peer while keeping its kind/size allow-lists. The deprecated `when: "always"` maps to a fixed Builder pick with Auto fallback when there is no role override; `claudeLow` joins Auto selection. Migrate to `providers` to declare models, tiers and tools explicitly. Provider routing has no draft-only rung and does not change the merge checks below.

### Commits after an approval

A PR approved on an older commit waits for someone to approve the newest one, and a base PR that took a folded stacked PR waits for an approval given after the fold. `merge.laterCommits` (Settings > Merging > Commits after an approval) can change that:

| Value | What the builder does |
| --- | --- |
| `approval` (default) | Waits for a new approval, as before. |
| `check` | Starts one `later` job per commit (`prompts/later.md`) when an approval by a login in `trustedAuthors` stands (with an empty list nothing starts), nobody's change request stands, every check is green, there is no conflict or open thread, and GitHub reports the merge as clean. The job reads `git diff <approved>..<head>`. Fixes for review points, CI fixes, base updates, tests and folded stacked PRs that pass its own check: it merges pinned to the head and tells the approver which commits it checked. New behaviour nobody reviewed: it holds, says why on the PR and asks the approver to look. A fold then comments on the base PR without re-requesting its reviewers. |

GitHub's branch rules still decide: with "dismiss stale approvals" on, or more approvals required, GitHub reports the PR as blocked and the builder waits. The job never uses `--admin`. Its time cap is `caps.jobMinutes.later` (30 minutes).

A `held` or `later` judgement remembers the merge rules it was made under (the two prompts and the merge settings). When those change, a PR still held on the same commit is judged again once. A commit you chose to keep holding is never judged again.

### When a merge is held

Sometimes a PR has an approval and green checks, a fix was already tried on it, and one reviewer's change request still stands: often a small point that waits on someone else's answer. `merge.whenHeld` (Settings > Merging > When a merge is held) says what happens then:

| Value | What the builder does |
| --- | --- |
| `hold` (default) | Waits until the reviewer approves. Same as before 2.12. |
| `ask` | Shows a Needs you card with the held point and three buttons: Merge and track, Hold, Open PR. |
| `ai` | Starts one `held` job per commit (`prompts/held.md`). The selected provider reads the held point. **Small** (layout at one size, wording, naming, a docs answer that changes little, a follow-up): it opens or reuses a tracking issue, comments to the reviewer with the issue link, dismisses the change request and merges. **Major** (money, login and permissions, data loss, migrations, security, broken behaviour, a reviewer saying the change is wrong, or any doubt): it changes nothing and you get the card. |

Merge and track (`brain.mjs hold-merge <PR>`) runs the small path without judging. Hold (`hold-keep <PR>`) hides the card until a new commit. Both act only on the commit the card was raised for, and the tick checks approval, green checks and open threads again before it starts the job. It only works with `merge.enabled` on, and it never uses `--admin`: if branch protection still refuses, the job stops and the card says so. The `held` job has its own time cap, `caps.jobMinutes.held` (30 minutes).

## Parallel jobs

One job at a time is the default. To run more, make one extra clone of the repository per extra job (each a throwaway clone like `checkout`) and list them in the config file:

```json
"parallel": { "maxJobs": 2, "checkouts": ["~/work/your-repo-builder-2"], "cpuPct": 80 }
```

Each job gets its own clone, so two jobs never share a working tree, and its prompt names the clones the others use. A job beside running ones starts only while a clone is free, the PC's CPU is at or under `cpuPct`, and the router has room for it (a hold waits, as for any job). Two jobs never work on the same PR, and a running build owns its issue and the PR it opens. A check of committed-only work (`checkedBy`) runs in the clone that holds those commits, and no other job takes that clone until it ran. `maxJobs` and `cpuPct` can also be changed in Settings > Builder caps; `checkouts` comes from the config file only, and `maxJobs` never goes past the number of clones. Stop ends every running job.

### Merge lane

An approved PR should not wait behind builds. Give it one more clone of its own:

```json
"parallel": { "maxJobs": 2, "checkouts": ["~/work/your-repo-builder-2"], "mergeLane": { "enabled": true, "checkout": "~/work/your-repo-builder-merge" } }
```

The lane takes only fixes of PRs that someone in `trustedAuthors` approved (their last review says APPROVED) and that carry no `blockedLabels` label: review notes, open threads, red checks, conflicts. It sits outside `maxJobs`, so it starts even while every other clone is busy, and it goes before new builds, one start per check. Its job works the PR out like any fix (the reviewer's point, the root cause of a red check or a conflict) on the model the router picks. When the right fix is large or needs your decision, it stops, adds your first `blockedLabels` label and raises a card instead. It never merges: once the PR is aligned, the next check merges it through the usual merge gate (approval on the head, green checks, no open thread, holds and docs-first waits). `"enabled": false`, or no `checkout`, turns it off.

## Decision briefs for held issues

An issue with a `blockedLabels` label waits for you. With `decisions.on`, each one becomes a decision on the panel (Builder, Issues): one plain question, the best answer with one button, and See options for 2 to 4 choices. After each tick, a detached worker (`decisions.mjs run`) gives every held issue without a current brief to `decisions.command`, a read-only agent of your choice, and checks its answer:

- Only your words and `trustedAuthors`' reach the agent; other people's comments are counted, never shown. Posts with the builder's mark are left out.
- Every quote must stand in a file under `decisions.readDirs` (default: the checkout), or it is dropped. "Clear answer" (`sure: high`, the rows Build all takes) needs such a quote.
- `ask` may only tag a login in `decisions.askable`. A pick that touches anything live, money or stored data is never a clear answer.

A click saves your choice at once and a background sender (`decisions.mjs send`) carries it out, trying again up to 5 times: **build** takes the hold label off and gives the next build your instruction, **ask** posts one comment (with the mark, so it never counts as your answer), **close** closes with the comment, **later** hides it until the issue changes. The sender checks first that the issue is still open, still held and unchanged since the brief.

```json
"decisions": { "on": true, "command": ["claude", "-p", "--model", "sonnet", "--tools", "Read,Grep,Glob", "--allowedTools", "Read,Grep,Glob", "--add-dir", "/path/to/docs", "--output-format", "json"], "timeoutSec": 600, "readDirs": ["/path/to/docs", "/path/to/checkout"], "askable": { "teammate": "Sam (design)" } }
```

`command` is any CLI that reads the prompt on stdin and prints the JSON answer (bare, or Claude's `--output-format json` wrapper). It runs with no shell and a timeout; give it read-only tools. `command`, `readDirs` and `askable` come from this config file only: the panel can't set them and `settings.json` is never read for them. Off by default.

## Project board

Teams that plan on a GitHub Projects board want each person's rows to say where the work is. With `board` set up, the builder keeps **your** rows current by itself, from what it already knows:

```json
"board": { "on": true, "owner": "your-org", "number": 1, "ownerName": "Maya", "dryRun": true }
```

- **What it writes.** Three fields, on rows whose issue or PR is assigned to `board.me` (default: `assignee`), and only when the value changes:
  - **Status** moves forward with the work: a draft PR or a running build is In progress, a PR ready for review is In review, a merged PR or a closed issue is Done. A merged PR on a still-open issue leaves the status alone: closing the issue is a person's call.
  - **Blocked** turns Yes from a hold label (`board.holdLabels`) and back to No only when Pitwall set it.
  - **Next action** gets one plain sentence from a fixed list ("PR 12 is in review.", "Blocked: waits for PR 9.", "Waits for Maya's okay (Needs review).").
- **What it never does.** It never undoes a person's change: it keeps a ledger of what it last wrote, and when a person changes that value, theirs stays until the work itself points somewhere new (a PR opens or merges, the issue closes). It moves a status back only from its own value and only when two passes in a row agree; a status a person set further along stays. It never touches Done or a status listed in `board.status.personal` (default `Ready for QA`). It writes no other field: a write to any other field is refused before anything is sent.
- **What it reads.** The board's Priority, Due date and Target release (an option such as `1 Jan 2027`) count in the build order behind the issue's own priority and date fields, and ahead of labels and a `Deadline:` line.
- **Names.** Your board's field and status names go in `board.fields`, `board.status`, `board.order` (the columns, first to last) and `board.blocked`. The defaults are GitHub's Backlog, Ready, In progress, In review and Done columns plus a single-select Blocked (Yes, No) and a text Next action field; a board without Blocked or Next action still gets its Status, and the log says once what was left out.
- **Pace and limits.** A pass runs every `board.everyMin` minutes (default 10) from the tick, reads your rows with the board's own filter (one request per 100 rows) and sends at most `board.maxWrites` writes (default 40), 10 per request. A GitHub limit pauses it with the rest of the builder.
- **Trying it.** It starts as a dry run: each pass logs how many changes it would make. Run `node builder/board.mjs --dry-run` to see every one, then turn **Board: plan only** off in Settings, Project board. Settings also switches it on and off, once the config file names the project.

## Self-heal

When the builder stops on a failure in Pitwall's own scripts (a script that does not know a lane, or crashes on a missing file), it normally raises a card and waits for you. With self-heal set up, it starts one background fix job instead, and the card says what happened.

```json
"selfHeal": {
  "on": true,
  "command": ["claude", "-p", "--allowedTools", "Read,Edit,Write,Grep,Glob,Bash(node *)"],
  "timeoutSec": 1800,
  "dailyCap": 3,
  "coolDownHours": 6,
  "checks": [["node", "builder/selftest.mjs"]]
}
```

- **Which cards.** Only the builder's own alerts, and only when the text names one of Pitwall's own scripts (a file name that exists in the Pitwall folder, such as `tick.mjs`). A failure that quotes your repository's files (`ENOENT in scripts/seed.mjs`) stays a card, and so do error words alone (`ETIMEDOUT`, a port). Words that mean a person's decision win over everything: a review or re-review, an approval, a nudge, design, docs, money, billing, production, a release, a sign-in or a secret, a held or blocked PR, fix rounds. Those cards stay yours. Text with neither stays a card too. The PR or issue title is ignored. Alerts older than 12 hours never start a job.
- **One job per problem.** A problem is its machinery words, so a broken script seen on five PRs starts one job. One job runs at a time, none while the builder is paused or stopped, at most `dailyCap` a day (1 to 20, default 3). A try that did not fix it gets one more after `coolDownHours` (1 to 72, default 6); never a third.
- **The agent.** `command` is an argument list, run with no shell, in the Pitwall folder (`dir`, default the folder this repository is in), with a timeout (`timeoutSec`, 60 to 7200). `{brief}`, `{report}` and `{dir}` are filled in per argument, and the brief also goes to its standard input. Any coding agent with a headless mode works: Claude Code (`claude -p`), Codex (`codex exec`), Aider or your own script. On Windows, name a real program (an `.exe`, or `node` with the script), not a `.cmd` shim, since nothing runs through a shell. Give it the narrowest tools it accepts. The brief tells it to change only Pitwall's code, stop or kill nothing, post nothing, and end its report with one `RESULT:` line (`fixed`, `already fixed`, `not-fixed`, `not-code` or `owner`).
- **The wrapper checks, not the agent.** Before the job, every code file in the Pitwall folder is copied into the job's run folder (`<runsDir>/selfheal-<id>/snap`). After it: a change to a file a job may never touch (any `*config*.json`, `settings.json`, `.env`, keys, `.github/`, git's config and hooks, `package.json`, every `*.selftest.mjs`, and the guards: the self-heal files, `builder/common.mjs`, `builder/brain.mjs`, `server/server.mjs`, `core/testkit.mjs`) is put back; every changed script gets `node --check`; the changed module's own `<name>.selftest.mjs` and your `checks` run. When one fails, and it passed on the old files, every change is put back and the job's version is kept beside it as `<file>.selfheal-rejected`. A secret file (`.env`, `*.pem`, `*.key`) is only fingerprinted, never copied; if it changes, the try fails and the file is left as it is. A job that dies (a crash, a reboot) has its changes put back by the next tick. If the Pitwall folder moved to another commit during the job (an update, a `git pull`, or a commit the job must not make), a file that equals the new commit's copy is left alone, any other change goes back to the new commit's copy, and the try does not count as fixed. The report and the wrapper's summary are in the job's `run.log`, which the card links to.
- **The card.** While the job runs and after a fix, the card is Pitwall's ("Fixing itself", then "Pitwall fixed this itself" with the changed files). A try that did not fix it stays yours with the reason and when it tries again.
- **Switching it on and off.** Settings, Self-heal, switches it once this config file has the command, and asks you to confirm before it turns it on. The command is set only in this file; the panel server refuses any `command` value.

What it cannot promise, so you can decide:

- The agent runs with your account's rights. The wrapper checks and undoes changes **inside the Pitwall folder only**. Limit the agent itself to that folder where it can (Claude Code permissions, Codex's workspace-write sandbox).
- A kept fix is a local edit in your clone. The panel's one-click update puts local edits aside and restores them after the update; when one clashes with the update, it stays in the git stash and the update says so. Send a fix that works upstream as a pull request, or drop it with `git checkout -- <file>` after updating.
- The agent edits the live folder, so a builder tick that starts while the job is halfway can load a half-edited script; the job's checks or the dead-job rule put it right afterwards. Pause the builder if that matters more to you than speed.
- A file name counts as Pitwall's own when a file of that name exists in the Pitwall folder, so a common name (`server.mjs`) in your repository's failure can still start a job; the job then answers `not-code`.
- The checks are only as good as the tests: a change with no selftest beside it is checked for syntax only. A check program that cannot start is named in the report, not counted as passed or failed.

## Lessons

A job can add `"lessons"` to its `result.json`: up to 3 notes with a slug, title, body and evidence. A note without evidence, or with words like skip, ignore, bypass, disable, approve or merge, is thrown away. The rest are saved as `.md` files in `lessonsDir`. The newest 40 are listed at the end of later prompts as notes, not instructions, and notes untouched for 30 days move to `archive/`.

## Failure classes, notes, receipt, prompt order

- **Retry or final.** When a job ends badly, `jobkit.mjs` sorts it. Retryable: a usage or API limit, Docker or the network down, a runner that died silently, a time cap with a draft PR pushed, or a job that sets `"retry": "<reason>"` in `result.json` because a tool was down. A retryable end uses no try, waits 15, 30, then 60 minutes (the 24 hour start cap still counts it), and goes in the log with its class; after 4 in a row it counts as final. A job that reports failed for a code reason, needs a person or was stopped is final, as before. Every job starts a fresh provider run; nothing resumes an old one.
- **Steering note.** `node builder/brain.mjs note <text>` (or the panel's "Send a note" box) appends to `steer.md` in the running job's run folder. The prompt tells the job to check it between steps. It is refused when no job runs.
- **Context receipt.** `receipt.json` in each run folder lists the prompt parts and their sizes, the lessons included, model, checkout and head. The panel shows "Given: 18k chars, 6 lessons" on the job card.
- **Prompt order.** Common, kind prompt, your rules and the lessons index come first and stay identical between jobs, so providers that support prompt caching can reuse them. The per-job header comes last under "## This job".

## Files

| File | What it is |
| --- | --- |
| `tick.mjs` | One scheduler tick. |
| `runner.mjs` | Runs the selected provider, writes its log and heartbeat. |
| `brain.mjs` | The Pitwall brain (`--json`, pause, resume, stop, build, note, set). |
| `selftest.mjs` | `node builder/selftest.mjs`: the issue query, the limit pause, the Settings caps and the self-review step, with a fake `gh` (no GitHub, no Claude). |
| `lessons.mjs`, `common.mjs`, `jobkit.mjs` | Lessons, shared helpers, failure classes, prompt assembly and the receipt. |
| `wake.mjs`, `jam.mjs` | PRs that stop moving: red checks from the base branch, who waits on whom, the alarm and the options. Tests: `never-stuck.selftest.mjs`. |
| `merge-check.mjs`, `holds.mjs`, `workers.mjs` | Commits after an approval and holds judged again; your answer lifting a hold; parallel jobs. |
| `decisions.mjs` | Decision briefs for held issues: the brief worker (`run`) and the sender (`send`). |
| `board.mjs` | The project board pass: this builder's facts for `core/project-board.mjs`. `--dry-run` prints every change. |
| `prompts/` | `common.md`, `build.md`, `fix.md`, `held.md`, `later.md` and `unstick.md`. Edit them to taste. |


## Open a verified PR for review automatically

The Builder tick can use a separate delivery queue. It can open a normal PR as soon as a trusted verification process hands it a checked commit. This step never approves, merges, promotes an existing draft, changes an issue's label, or asks specific people to review. Your normal GitHub review and CI requirements still apply. It works during model quota holds because this step does not call a model.

1. Create `review-delivery/` in the Builder data directory, with subdirectories `policies/`, `verified/`, `worktrees/` and `results/`. Keep it outside all model-writable job sandboxes. Do not give provider prompts direct write access to it. Only a trusted local verifier should put files in `verified/`.
2. In `config.json`, set `{"enabled":true,"repo":"YOUR-OWNER/YOUR-PRIVATE-REPO"}`. For each supported issue, put its separately approved policy in `policies/ISSUE.json`: `repo`, `base`, `prefix: "fix/"`, exact `paths`, `owner`, `issue` and `publication: "review"`. The issue must still be open and assigned to that owner, with no blocking label.
3. The verifier stages a clean single-commit checkout at `worktrees/ISSUE-HEAD12`. Only after real checks and a different review model both pass on that exact commit does it save `verified/ISSUE.json`. See the existing draft receipt format. Add the numeric `issue`, ISO `verifiedAt`, branch `fix/pitwall-review-ISSUE-SLUG`, and a factual description that references `Part of #ISSUE.` without mentions or auto-closing the issue. An old base or a changed commit needs new checks.
4. The scheduled tick does the GitHub work and saves `results/ISSUE.json`. It refuses duplicates, a moved base, a changed branch, an existing draft, or an out-of-scope edit. Unverified legacy patches stay local; do not turn them into receipts just because a model reported it finished. Manual Pause and Stop still stop delivery.

### Provider-neutral draft delivery (local opt-in)

`node builder/draft-delivery-cli.mjs <trusted-policy.json> <trusted-receipt.json> <checkout>` checks a candidate without pushing. Append `--execute` only in a trusted runner with prior repository/branch authority. The endpoint is intentionally **not wired to the panel** or enabled for existing jobs. Keep the policy and receipt outside the model's writable checkout. Never trust a model-authored JSON as a passing test or review receipt: the runner must observe the real required test command and the separate review output against the immutable candidate. Different models on one provider are valid; selecting two aliases of the same model is not the intended policy.

The trusted policy specifies `repo`, `base`, `prefix: "pitwall/draft/"`, (or a repository-approved conventional prefix such as `fix/`), and exact allowlisted changed `paths`. The trusted receipt binds `repo, base, branch, baseSha, head, codes:{provider,model}, checks:{head,passed}, review:{provider,model,head,verdict}, title, body`. Draft delivery rechecks the private repo, both Git remotes, one-parent commit, allowed changed paths, clean tree, exact reviewed head and base before mutation, then verifies the remote head and resulting draft. It never approves, merges, writes to the base, or overwrites a different draft head. This first transport only acts on private GitHub repos; normal jobs remain unchanged until a trusted integration is enabled.

Run `node builder/draft-delivery.selftest.mjs` for the same-provider/two-model acceptance and all blocking cases.

For a private draft only, a trusted policy may explicitly opt into a single writer by setting `publication` to `draft` and `allowSelfReview` to true. The receipt must record the identical provider and model under codes and review, with review.mode set to self. Checks and review must pass on the pinned head. The draft is labelled self-reviewed. The default still requires different models, as do policies with requireIndependentReview and all ready-for-review publications.

## Checking a whole pull request before review (off by default)

`node scripts/pr-check.mjs --repo <checkout> --base <ref> [--head <ref>] [--config file.json] [--fix]`

What it does, in order: a free search for leads (old wording that still stands elsewhere, lines that call something open, places a change must also reach, a version note that opens with an old number), one or two readers that are not the writer, a second read of every finding at its source, then a scope check. Findings that would make the pull request bigger than its goal are listed and left out. The readers get Read, Grep and Glob inside an exported copy with no git history, in safe mode, so none of your own instructions or hooks reach them. Exit code: 0 clean, 1 findings left, 2 a limit was reached, 3 it could not run.

The config file (every field optional):

| Field | Default | What it is |
| --- | --- | --- |
| `kind` | `code` | `code` or `docs` |
| `authority` | none | files that record decisions, best first |
| `rules` | none | your instruction files inside the repository |
| `landing` | none | `[{when, needs, what}]`: a change in a file matching `when` must be checked against `needs` |
| `version` | off | `{line, noteLine, noteNumber}` regular expressions: the note must open with the file's version |
| `openWords` | open, undecided, pending and the like | words that mark a line as unanswered |
| `models` | none | the other readers, by model name |
| `routeCommand` | Pitwall's router | a command that prints `{model, account, hold}` for `precheck critical --json`. To move the check at a usage limit, `account` (or `configDir`) must be the account's config folder. After a refusal it is called again with `--refused <folder>@<ms when it opens>,...` (`@0`: only one model's limit) and must name another account, or answer `hold: true` with `waitUntil` and `codex: true` when Codex has room |
| `reader` | none | `{provider: "codex", command, model, effort, clears}`: Codex takes over when no Claude account has room. `clears: true` lets its reading alone clear a change |
| `writer` | none | the model that wrote the change: it never checks it |
| `finders` | 2 | how many readers |
| `incremental` | `true` | one full read per pull request, then only what the author changed since and what it touches. `false` reads everything each time |
| `maxRounds`, `maxUsd` | 3, 8 | the limits of one run: a builder job that runs it 3 times can spend 3 times `maxUsd` |
| `minutes` | 20 | the longest one reader may run |
| `claudeCommand`, `routeConfig` | `claude`, Pitwall's | the CLI to start and the router's config file |

In the builder, `preCheck: { "enabled": true, "config": "<file>", "base": "main" }` tells build, fix and finish jobs to run it before asking for review, with `--remember` so that a rerun after a fix is a short read, also in a later job on the same branch (`base` is the branch PRs go into). In the repository lane, `reviewCheck: true` in a repository's policy holds the review request until the controller's `io.reviewCheck(row, pr, policy)` answers `{status: "clean"}`. The other answers are `findings` (each with `severity`, `owner`, `risk`), `limit` and `error` (with `retry: true` while it cannot run yet).


For `workFrom: "project"`, select a GitHub Project and configure its Todo, In Progress and Ready for Release columns. The private builder config may specify `board.implementationRepo` and `board.requiredBranches` (repo-to-branch map) where a Docs issue requires a code PR in another repository; `board.readyBranch` is the required integration branch. Cross-repo release readiness requires explicit linked implementation PR evidence, not a docs-only merge.
