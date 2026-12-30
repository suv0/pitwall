# Changelog

What changed in each release. Installers for every version are on the [Releases](https://github.com/suv0/pitwall/releases) page. Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

- **One press merges your approved pull request, with older change requests still open.** For a repository where a person has to press merge, `builder/press-merge.mjs` holds the rules a brain needs: once your pull request is approved on its newest commit, one line says whose approval is still missing (file owners, or the one who merges files with no owner) or offers Merge. After the press the open points go to one follow-up draft, each older change request is dismissed with a note that names every open point and links that draft, and that exact commit is merged. A point is called done only when a check proved it. Nothing is dismissed before the press, and a new commit, review or thread after the press stops it.
- **One full read per pull request in the check before review.** A follow-up was short only when the base, the documents, the description and all comments stood exactly still, and the builder's own jobs read everything again after each fix. Now a merge of the base, a new comment, a changed description or a newer reference document no longer buys a second full read. The follow-up gets what the author changed since the last read (what a base merge brought in is taken out), what the base changed in the same files, the new words and the changed reference documents, and looks at everything these touch. A full read comes again when the author changed more than 150 lines and more than 30% of the pull request since the last full one; when the reader's rules in the config changed; when the pull request got another base; or when the read before was not finished. This is on by default; `incremental: false` in the config reads everything each time. This needs git 2.38 or newer; with an older git every read is a full one.
- **Earlier points end properly.** A point leaves the check when the reader calls it fixed and the second read agrees, and a point kept with a proof stays kept in later reads. An open point goes along into every later read, a full one and one after an unfinished read too.
- **A fresh reader outside the script counts.** `pr-check.mjs --prepare` writes down what to read for one commit and runs no model. `--answer file.md --by name` takes the reader's answer when it says it is complete, names every changed file and answers every earlier point.

- **A used-up check limit no longer stands in the way of a free read.** When a fresh reader's own read, or a proof for each point, is written down for the commit, the next pass sees it and asks the reviewers, also after a stopped check, an open point or a full limit. Without one nobody is asked and nothing is bought.
- **My PRs says who was answered but not asked again.** The status names each person whose points were answered and who is not in GitHub's list of requested reviewers. Someone who left points in a plain review, without a verdict, is asked again too once the content is checked; no check is started for that alone.

## 2.34.1

- **Running work is visible immediately on phones.** Overview shows active work and measured progress first, then the three work lanes and every decision title. Decision details and background controls start folded on small screens and remain available; desktop retains the open details. A paused test-copy rebuild is explicitly separate from review, Builder and My PRs switches.

## 2.34.0

- **Accurate waiting and account capacity.** A predicted quota-reset hold retains the exact PR commit, reason and next capacity check in Reviews and Team. Unavailable providers are omitted from capacity forecasts; an expired usage window shows its last reading until a fresh measurement arrives. Builder and My PRs give each running job one home, with an explicit source, and Reviews shows measured progress when available.

- **Optional clean verification before re-requesting review.** Repository policy `requireCleanReview: true` retains a verification blocker instead of asking reviewers without a completed check; an unrelated comment cannot clear unresolved findings. Explicitly waived checks continue to work.
- **Resume bounded work and request the right reviewers once.** Saved repair state and version-only evidence are retained, and an exact-head ledger tracks individual reviewer requests without hiding other reviewers.
- **Stable Notion property bindings.** Read release ownership through the bound property even after a label changes; only the intended task status and references are written.
- **Account availability and retry explanations.** Provider plans can show an unavailable reason without implying historical estimates are available for today's jobs; review waits and exact retry times are distinct from failures.

- **Optional focused follow-up review.** `incremental: true` keeps a completed first review's coverage proof. A small descendant diff with unchanged base, references and requirements can use a focused read and independent verification of all earlier findings. Incomplete evidence, a changed scope or larger diff still needs a full check; a short check never waives a reviewer or decision.

- **One working row per PR.** A fix and its independent pre-check appear together, with verification progress and ETA explicitly scoped to that phase. The log recognizes running repository PR fixes, not just Builder jobs.

- **My PRs has counted, keyboard-accessible tabs.** Working, Up next, Needs you, Waiting and All PRs are the five tabs; secondary filters distinguish Pitwall work, other sessions, paused work and drafts.  Running Pitwall jobs, work held by another session, the next PR, and waiting/paused work have separate groups. Even approved or draft PRs remain visible while being worked on. Last pre-check results, release badges and honest progress remain visible. No merge gates change.

- **Pause the other PRs for now.** A brain can put the work on some open pull requests off (`myPrs.focus`). My PRs says why, lists them as Paused for now, and one button starts them again. Nothing on them changes, and one that is approved and ready still merges.
- **The check before review can read in five parts (optional, off by default).** With `parts: true` in its config, five readers share a pull request, one job each: old facts elsewhere, values, recorded decisions, landing, and walking every branch. Each answer is saved, so a stop loses only what was running. A part that was not read to the end is read again, and a part where nothing was found is confirmed by a second model. `reader` lets Codex do the reading while your Claude model confirms every point. After one whole check, the next one of the same pull request reads only the earlier points and what changed since. Points the second read turned down stay in the report with their proof. `lowPriority` runs a check below your other programs.
- **The check before review goes on when an account reaches its limit.** It moves by itself to the other Claude account, with the same model (it needs a router for that: `routeCommand`, or no `models` list); a finished first read is not paid again. With `reader.provider: "codex"` in its config, Codex takes over when no Claude account has room; a point Codex turns down stays open, and Codex alone clears a change only with `reader.clears: true`. With no room anywhere the result says when to try again (`retryAt`). Before, the check stopped with "could not run: success". An answer that does not say it read everything never counts as a full check.
- **Fixed: a pull request with more than 12 open questions showed only 12.** The rest were left out without a word, and the counts on My PRs disagreed. Every open question shows now; answered ones are still kept short.
- **Reviews, Builder and My PRs are three parts, each with its own switch.** My PRs takes your open pull requests to the merge and goes on when Reviews or Builder is off. The Overview starts with one block per part: on or off, what it does now, what is next. For a brain that reports `control.prs`; the starter builder still has one switch for builds and PRs.
- **My PRs is a page of its own.** Every open PR has one status and the one thing it waits for. A PR that waits for another one shows the end of that chain ("Docs PR 88 to merge. There: your answer to 2 questions"). It replaces the Your PRs tab, Latest PR work and the PR line on the Overview, and the Pick button on PRs. Old links open it.
- **An approved PR that sits still is noticed** (`core/pr-line.mjs`): after 30 minutes with no job a check should start, after 2 hours it is a card with the reason.
- **One list of parts** (`core/lanes.mjs`) instead of a copy in the server, the page and the demo.
- **Only my picks limits new builds, not your open PRs.** On the Builder, the page and the brain contract now say that fixes, conflicts and merges of your open PRs go on in this mode.
- **An issue built in parts stays open.** When an issue is too big for one pull request, the build job writes `Part of #12` instead of `Closes #12` and lists what is left on the issue. The merge then leaves the issue open, and the builder takes the next part. Before, the first part closed the whole issue.
- **Fixed: a docs number is looked up in the docs repository.** With `docsFirst.repo` set, "Waits for Docs 12", "Docs #12" and "Docs PRs 12 and 13" now hold a PR like "Docs PR 12" does; before, they were missed. A shared reader (`core/refs.mjs`) says which repository a written PR or issue number belongs to, and gives none when the words don't make it clear.
- **The check before review has no cost cap any more.** It could stop a reader at a few dollars, before everything was read. Now it reads everything by default; `maxUsd` in its config still sets a cap for who wants one, and a check that did not read everything never counts as clean.
- **The panel says what is on in plain words.** The Overview has one line per part under Running now: on, paused or off, since when, why, and what turning it on does. "Selective" reads "Only my picks", and says which picks are open and what each waits for. "Review base" is now "Test copy", and while it is paused it says that reviews still run.
- **Reviews by hand.** With "Only my picks" on, the Reviews page lists the PRs waiting for your review, latest first, each with "Review this one now". The other open PRs are folded below (`reviewCatalog.open`).
- **Fixed: the builder said On when nothing could start.** When the brain's own setting keeps the builder off, the page now says Not working and how to turn it back on.
- **Disk space.** A brain that measures it can show how much is free, what was cleared last and how much came back, and when new jobs wait (`disk` in the state). It can also list its other parts, such as merges (`parts`), and what may start beside your picks (`modes.builder.also`).
- **Choose where new builds come from.** Settings, Priorities and deadlines, has "Where new builds come from". "Any issue assigned to me" stays the default. With "My Notion requests", a new build starts only for an issue of your Notion requests, the coming release first, or one you put first with Do next. Fixes and merges of open PRs always go on.
- **Fixed: unfinished work was lost in large repositories.** When a job stopped early, saving its work made git read every file again, ran out of time and kept nothing. The save now starts from what git already knows, so the next try can continue.
- **Notion: one pull request for several requests.** When every request links the pull request, or the request line of its issue names them all, each of them gets its links and status. Before, all of them were only listed. When a link and a request line disagree, nothing is written, as before.
- **Notion: a merge can update its request by itself (optional, off by default).** `notion.sync.mergeUpdates.unattended` can be `"merges"`: a request with a merged pull request of yours is written without a card, and work that has only started still asks. `mergeUpdates.done` set to `"merged"` gives Done once every pull request of the request is merged and every issue is closed, with no live branch to name. `notion.sync.ownerEmpty` set to `"assignee"` lets the assignee say whose request it is while the request has no row in the table `fields.owner` reads from; a row there that names nobody, or somebody else, still means nothing is written.
- **Notion while the work goes on (optional, off by default).** With `notion.sync.mergeUpdates.starts` on (Settings, Notion), a request no longer waits for the merge: it gets its issue link once an issue of yours has a line "Notion request: REQ-12", its PR link once the pull request is open, and In progress when a build is running or that pull request is open. The same limits hold: one request only, never back, never page text, and a card for each write unless `unattended` is on.
- **Notion: say where the owner is kept.** `notion.sync.fields.owner` names a property that is only read, such as a rollup of the assignee in your release plan. A request is then written only when it holds you and nobody else. When it is empty or cannot be read, nothing is written.
- **Fixed: a pull request that names an issue number its own repository does not have** (a documents PR with a code issue's number) was reported as unreadable on every Notion check and never written. The number is now left out.
- **A GitHub timeout on an overloaded computer says so.** When `gh` gets no answer in time, Pitwall times how long starting a program takes. Over 3 seconds, the line names the busy computer instead of only GitHub.
- **One more standing rule for every job:** do only what is sure and safe; when unsure, find out first, then ask, and go on with the rest.
- **Activity folds "waits for" lines** of a pull request that a label holds in with the other routine checks.
- **Every question in plain words.** Needs you, held issues, held merges and decisions on other repositories' PRs now look the same: short lines, a small example, today beside after, big answers with what each leads to, the best one and why, and what was not checked. The first text and the technical details are folded under Original words. One rule (`core/plain-question.md`) goes into every prompt that writes a question, and a check with no model marks a card that breaks it. An older card is said again by the cheapest model with room when you open it, once per card; it can't add an answer, a number or a name.
- **Fixed: a card button with two values did nothing.** Picking an option of a stuck PR on the Overview sent "12,0" as one value, and the server refused it with "not allowed: jam-pick". Card buttons now send their values apart.
- **Two standing rules lead every job:** never assume (what could not be matched at its source is said as "not checked"), and never be led by the owner's words when the data says something else. The rules file was a library before; now every builder, reviewer and quick job prompt starts with it, and a test fails for a new one without it.
- **Notion: merge updates only (optional, off by default).** With `notion.sync.mergeUpdates` on, a pull request of yours that is merged adds its missing links to the Notion request that names it or an issue it closes, and moves the status forward: In progress while work is open, In review when all is merged, Done when it is in the branch you name as live. It never creates a request, sets a name, moves a status back or counts a merge before your start time. When no request names them, or more than one does, nothing is written and the PR is listed. A merged revert is listed too. With `unattended` on in `config.json` these updates go without a card; each is read back, and a mismatch stops the mode with one Needs you line. A refused write waits longer before each new try and says why. All other Notion writes ask as before.
- **Switches that needed a config file are now in Settings.** PC and upkeep has keep-alive, the Docker engine and port watch, cleanup and the panel's priority; Notion has its two on/off switches. The starter builder adds merging and its method, docs first, unstick jobs, looking after your own PRs, decision briefs, the whole-PR check, PR setup, self-heal, the project board, the merge lane and the router. The starter reviewer adds the status comment, the start reaction, docs first and the router. Defaults are the same as before, and the config files still work.
- **A new repository starts careful.** Merging, unstick jobs, self-heal and the other builder switches that ask first count only for the repository you turned them on for. When the repository changes they go back to the config file's value, and Setup says which ones.
- **Reset all to defaults** now also takes the panel's own switches out of `config.json`, hand-written ones included. The page lists them first and a copy is kept.
- **Cleanup always leaves about 5 minutes between two looks**, also after a restart or a change in Settings, before it calls a program left over.
- **A switch that needs something first says so.** When a feature needs a command, a folder, a connection or a project from a file on your PC, its switch is disabled and names the exact key. Those values are still never set from the page.
- **These switches work without a restart.** The panel also picks up a hand edit of the same parts of `config.json` while it runs.
- **"Fixes a reviewer asked for go before new builds" now does what it says when turned off.** The builder saved the switch but never read it.

## 2.33.0 (2026-12-25)

- **A number setting saves once.** Pressing Enter in a number or text box in Settings sent the change twice. It now sends it once.
- **The Builder tabs fit a phone.** At phone width all six tabs show without sideways scrolling, with each count under its tab name.
- **The demo answers match its buttons.** Okay and build on a held issue now works in the demo, and Reset all to defaults shows the same number before and after.
- **Your own pull request shows as ready when GitHub's rule is met, and can merge itself (the merge is off by default).** With `holdPushes`, an approval on the newest commit that carries only small notes starts no fix job: the notes go to a follow-up list and old decision cards no longer hide a ready PR. A note that asks for a change, a change request or an open thread still counts. Where a person merges, the owner gate is now a note beside "ready". `ownAutoMerge` merges your own PR after a fresh check right before the merge, one per repository per pass, never a file on your `youMerge` list.
- **The whole pull request can be checked before anyone is asked to review it (optional, off by default).** `node scripts/pr-check.mjs --repo <checkout> --base <ref>` reads a PR with a model other than its writer, looks for the same old fact said elsewhere, unanswered "open" lines, missing places and holes in new rules, checks every finding again at its source, and leaves extra scope out with the reason. `--fix` repeats until a round finds nothing real, within a limit on rounds and cost. The builder (`preCheck.enabled`) and the repository lane (`reviewCheck`) can run it. A clean result is not an approval.
- **Repository lane, three more switches (all off by default).** `holdPushes` pushes nothing just for notes once enough approvals stand. `keepCards` merges near-repeat decision cards and never drops an open one. `reviewCheck` asks for review only after a clean check.
- **Builder jobs sort review points into settled, your decision, or extra scope (with `preCheck.enabled`).** A point that one written source already answers is fixed and quoted; anything that needs a choice is asked once; anything beyond what the pull request set out to do stays out.

- **Notion kept in step with GitHub (optional, off by default, writing off by default).** With `notion.sync` set up in `config.json`, Pitwall starts from the GitHub issues assigned to you: it updates the Notion request that names each one, or plans a new request when none does, and fills the status, your name and the issue and PR links. A merged PR counts as Done, live or not. Anything not certain, and any request naming someone else, is listed and never written. With writing on, each write waits for your yes, is checked again right before it, and can be undone. It never changes page text.
- **The Release plan is read only by default.** Pitwall prepares no release tag on the Release plan unless `notion.plan.readOnly` is `false`.
- **Docker's cost on the PC, in one line.** A brain that sends `dockerLoad` gets a line under Docker auto-start: how many cores Docker uses, the cause, and what it did. `core/health-pace.mjs` gives local stacks calmer health checks: every 2 s while a container starts, then every 60 s. On the author's PC, 16 services each started a Node process every 10 s for their check, about 0.45 of a core in all (`node core/health-pace.selftest.mjs`).

- **A job never runs twice at once.** The builder and the reviewer read their state before taking their tick lock. If a tick waited behind the one before it, it could save that old copy over the new state. That dropped the job the earlier tick had just started, so the next tick started the same job again in the same checkout. Now each tick takes the lock before it reads the state. Two ticks that start at the same moment also leave only one running.

- **Pitwall keeps itself running.** A brain's watch can start any background part that stopped with nobody asking (review watcher, builder checks, issue sync, the panel), and the panel runs the watch itself when its heartbeat is older than 3 minutes, until the scheduler is back (`keepAlive` in `config.json`). Your own switches win, at most 4 failed starts an hour, and no scheduled task is ever changed. Health shows one chip per part and a Start button on a stopped one.
- **No model is pinned to any work; nobody is asked to go below Opus.** Before each job the router (`pickModel` in `core/model-results.mjs`) takes the cheapest model with room that its recorded results prove good enough for that kind of work, judged against the strongest proven model. A model whose last 10 days got worse loses the work to the next best by itself; with nobody proven the default model runs. Untried models get a small, fixed share (10%) of low-risk jobs as trials, never critical work, and a trial counts only once a later check judged it. A new model version starts on its family's record and earns its own after 15 runs. The "Cheaper, if you allow it" and "Better, at more cost" questions are gone from Settings.
- **The improvement engine moves every model family to its newest version.** Newer versions are found by family for dashed and dated ids too (`claude-opus-5-6`, `qwen3.8-max-0902`), OpenRouter tiers move like Codex ones, and `cliPlan` updates a command-line tool that holds a version back only while no job runs.

- **New: a shared "another path when one is blocked" step, a fresh-source check and the standing rules, as a library with selftests.** `core/pathways.mjs` tries each path to a goal in order, then asks a model what went wrong; the model may only answer retry, wait or try a listed path, and a permission, login or approval refusal ends it at once (never worked around). `core/fresh-source.mjs` uses it to bring a checkout to the verified remote tip (fetch, fetch over https, another local checkout, a fresh clone) within one deadline, and on failure gives one needs-you line with the error that clears itself on the next good refresh. `core/standing-rules.md` with `withRules()` holds the rules a job prompt carries (find the best way, never stop on one blocked path, move to the latest, keep improving, order of truth). The job and prompt builders adopt them in a follow-up (`node core/pathways.selftest.mjs`).
- **Pitwall finds faster ways and keeps them.** A new improvement engine (`core/improve.mjs`) measures where job time goes, per kind of step, from the job logs. It tries a faster way only where a test proves the same result. The first trial is `npx <tool>` against the tool's own binary: the same version means the same program. A winner becomes the default, recorded and reversible. A newer version of a model family already in use goes first, and the old one stays as the fallback; Pitwall never adds a new family and never moves to a weaker tier. For the costliest step with no known trial, a model suggests ideas; installs and anything not proven equal come to you as questions. Settings, Who does the work, shows it all as "Making the work faster", with the engine's own running cost (`node core/improve.selftest.mjs`).

- **Notion beside GitHub (optional, off by default).** With `notion` set up in `config.json`, every issue the panel lists carries a small chip with its Notion request or Release plan row (topic, status, release), Your PRs show the chip of the issue a PR names, and the Issues tab lists Notion work of yours that has no GitHub issue yet. Pitwall reads Notion through a short headless agent run on an account that has the Notion connector (read tools only, saved views, a few pages per pass); it holds no token. Builds and reviews get the linked page's text in their prompt as data. Writes (a request for a new issue of yours, linked both ways; the release tag on your own Release plan rows by the 1st and 15th release rule) are off by default, and each one is a Needs you card with its exact words, Confirm and Skip.

- **Every log opens the same readable way.** Builder job logs (build, fix, merge, finish, docs PR fixes) now open like Review logs: what the job is doing now, then its steps in plain words (getting the branch ready, reading the issue, writing the change, tests, the fresh check, pushing, answering review points, merging) with their state and time, and the raw lines folded under Technical log. A job that ended reads its outcome from its `result.json`, so a job that said "success" but failed now says it failed, why, what happens next and the lesson saved. Finished jobs get a log button too, on Recent jobs and on their Activity end line. Self-heal runs get steps; Builder log, Watcher log, fix logs and hand-off packs get one plain summary line on top. One reader on the server (`server/log-steps.mjs`) and one view on the page serve them all (`node server/log-steps.selftest.mjs`).

- **Activity says what went wrong and what happens next.** Under a red line, and under a new grey "will retry" line (a job that stopped for a reason it retries by itself, or a review the step watchdog unstuck), one plain sentence says what went wrong, whether you need to do anything, what Pitwall does next and whether a lesson was saved. Activity lines keep their retry marker when they are shortened, so a retry is no longer shown as a failure. A "needs you" row is a normal table row again: the Needs you container rule was squashing it into a column, and an empty-table rule lost the cell padding the same way.

- **Decisions are answered by picking, and lists of work look one way.** A decision on your PR in another repository always offers its options to pick from, with the suggested one marked and the evidence under them; your own answer is one click away instead of two open boxes. A decision that came without options gets them worked out from its own words on the lane's next pass (a controller step, `io.recard`), and the same point no longer shows twice (the lane used to turn a decision's words back into a second card without its link or options). The Build queue, Up next, Next in line and Your picks now share one row: number, what it is, then the order control or Do next / Pick, Remove and More, always in that place. Your own order can be dragged, numbered or moved with arrows; the builder's own order says plainly that it is worked out from priority and deadline at each check and can't be moved. The Reviews Team line now starts with a capital letter.

- **A busy Docker is never restarted.** Docker that is building images or running on a starved computer can miss the 20-second check but still answer the same check given 2 minutes. Before a quit-and-start, and before the doctor quits anything, Pitwall now tries that longer check. If Docker answers, it leaves it running and doesn't count a try. It skips at most twice per outage, so an engine that is up but stuck still gets its tries.

- **The Issues tab reads like a to-do list, one repository at a time.** It was one long fold of small grey rows ("90 assigned issues it won't build now") in the builder's own words. Now a switch on top picks Monorepo, Docs or Infra, each with its count and how many need you; one line under it says what needs you first. Every issue says what it is, where it stands and what you can do, with one main button; the rest (Open on GitHub, close, hide, your own words, priority and date) sits in More. A question for you leads with the question, then the suggested answer. Docs and Infra issues assigned to you are listed here too, grouped as waits for your okay, the builder is on it, on hold on GitHub, the builder can take these, and not for the builder; Upkeep keeps one line that links here. Your sent answers fold into one line once they all went through. Text is 15 to 16 px, buttons 36 px (44 px on a phone). Every action that worked before still works; `scripts/dashboard-actions.cjs` now clicks each one and checks what it sends. The Activity page's "Who got each job" no longer borrows the issue list's row drawing, which had the same name.

- **Docker going down no longer stops the work.** With `dockerEngine.on` in `config.json`, the server checks Docker every minute. While it is down, reviews and builds that ended on Docker wait for it. They use no try and get no timer, and start again once it has been back for 3 minutes. Everything else keeps running. It recovers Docker in a fixed order: start it, or quit it, clear its socket folder and start it. After two failed tries it stops looping and asks the doctor you set (`dockerEngine.doctor.command`) for the cause. The doctor picks from actions that can't delete data or change Docker's limits. When Docker stops and Pitwall didn't stop it, the log names the cause from Docker's own logs.

- **A failed try continues from its saved work, and saved patches get fixed instead of waiting.** A build or fix that ends without its PR keeps its unfinished files and commits under a private local ref, and the next try is told to continue from them. A run that wrote its result but did not exit now counts with its result. A new saved-patch loop (`core/prepared-flow.mjs`) sends a checker's findings back to be fixed, has a different model recheck them, and stops with a card after 2 rounds. Why it works this way: [docs/issue-to-pr.md](docs/issue-to-pr.md).

- **Each kind of work runs on the model that does it best for its cost, by recorded results.** `core/model-results.mjs` turns finished jobs into a table per kind and lane (build light, fix screens, review critical, merge...): runs, percent good, later review rounds, dollars and minutes per model, with machine failures such as Docker down or a panel stop left out. A model qualifies when it has at least 15 runs and is not worse than today's pick beyond noise; the job runs on the cheapest qualified model inside your floor, ceiling and rules, and too little data keeps today's pick. What the data favours outside your rules (a cheaper model under the floor, a better one over the ceiling) is listed as a question with its numbers, never applied. Settings, Who does the work shows the model for each kind of work and why. A brain sends it as `modelResults`; the legacy route table uses it through `route(job, { results })` or `resultsFile` (`node core/model-results.selftest.mjs`).

- **The Builder page shows its jobs first again.** Needs you was 20 open decision cards above the tabs, 6375 px, and the first running job sat 6594 px down. Now each PR with decisions is one line (at most three, the rest under Show more), an opened line shows one decision with Show more for the others, and on a phone the card starts closed as one line with its count. The Build queue shows its first 6 jobs, jobs started and not finished fold into one line, and a running job with two pills (Fixing, Merge lane) keeps its layout. The Builder page went from 10523 px to 1357 px at 1440 wide; nothing was removed.

- **The Review log reads as steps.** It opens with what the review is doing now and a plain list of its steps (getting the code ready, reading the PR, the docs, Codex's draft, tests, the app and screenshots, posting), each with its state and its time; a running step also shows the usual time for that stage. When a review stops, it says which step failed and what happens next. The raw lines stay under "Technical log". A reviewer can name its own steps with a `step: ...` line (`server/review-steps.mjs`, `node server/review-steps.selftest.mjs`).

- **PC cleanup asks the router who judges a busy unknown program.** It no longer calls fixed Haiku and Opus models. The first look and the second opinion are quick jobs (`proc-judge`, `proc-judge-second` in `core/job-policy.mjs`): the router picks by room, pace, cost and tier, a provider that fails is set aside for the next, and the second opinion comes from another provider. A stop now needs both to say safe, because the cheapest qualified provider may be a weak one; a keep from either keeps it. Rule checks still come first; a model is asked only for a busy program that no rule decides, and no answer still means no stop. `cleanup.model` and `cleanup.strongModel` in `config.json` pin the old `claude` command line when you want fixed models.

- **A review can no longer sit on Reviewing with no reason.** A review step now counts only real progress (a new model step, a tool result with new output, the result line); heartbeats and repeated lines no longer keep a stuck step alive (`reviewer/progress.mjs`). A step whose process ended settles 45 s later even when a leftover process keeps its output pipe open, so its slot frees. `reviewRetry` in `core/job-policy.mjs` says what a stalled review does next: another eligible reviewer, a bounded wait when none has room, or a blocker when every eligible one already failed.

- **Build all takes only issues that are really clean.** Until now an issue joined Build all when the brief's agent said "sure" and one quote it gave was really in a file. Now it also needs a check that does not trust the model. GitHub: the issue is open, has no Blocked label, no open PR already names it, and no linked docs issue or PR (`decisions.docsRepo`) is still open. Files: the doc line that says what to build is in the docs folder, a named backend file exists, and a named frame id is in `decisions.designFile`. The brief: no other owner's part, the backend is not missing and the screen is drawn. An issue that misses a point shows it on its row ("Not in Build all yet: ...") and can still be built from its own row. The server refuses it in Build all too, not only the page. On 21 December two issues the agent called sure were already covered by open PRs, one of them waiting on an open docs issue.

- **Issue analysis: the issues that matter to you, and what each one needs.** A brain that sends `issueAnalysis` gets an Analysis tab on the Builder page. A cheap screen with no model reads every open issue in your repositories and keeps the ones that matter to you, in four groups: your responsibility (assigned to you or opened by you), needs your action (it mentions you), touches your areas (a label or an area your team table gives you, or named in its text) and for awareness (linked to your open issues or PRs). Each row says why it is shown. Open a row for the read-only analysis: summary, whether it is still true, findings, recommended next steps, blockers, a class with its reason (technical only, business, product, high risk, unclear; money or live data is never technical only, and no quote found in the files means unclear), the quoted sources, the last-analysed time and the history. Re-analyze queues it again. Each issue gets a light pass first and a deep one only where it would change the next step; the header shows coverage, what is left and the cost. Nothing is posted on GitHub and no build starts. `core/issue-analysis.mjs` holds the screen, the records, the skip rule and the checks; a brain can copy it.

- **Quick jobs move to the next provider that can run them.** A central policy (`core/job-policy.mjs`) lets each job family say what it needs (read files, or nothing), the router skips providers that cannot run that, and a provider that fails or gives an unusable answer is set aside so the job goes to the next one. Decision briefs use it when `decisions.command` is not set; a failure that was a capacity problem is retried after 20 minutes instead of 6 hours.

- **Decisions on your docs PRs: one clear next step.** They now sit in Needs you at the top of the Builder page instead of inside Upkeep, Additional repositories, where the PR's row keeps one line pointing up. Each PR has one header ("Docs PR 1313 · its title", how many decisions need you, how many are answered). Each decision has two steps: the question with its options as radio rows (the lane's pick marked Suggested, with its reason) and Review reply; then the exact words, read-only, with Post reply, Edit words and Back. "Write my own answer" opens the answer box only when you want it. A posted, answered or okayed decision shrinks to one line ("posted 23:40 · commit abc1234 · View on GitHub", "Posting…" with Cancel, or why it did not go through with Try again). The drafted words show at once, not on the next refresh. The rules underneath are unchanged: nothing posts before Post reply, and it posts once.

- **Pick buttons for decisions on your PRs in other repositories.** A decision the repository lane leaves (on docs PRs, every point with two possible answers) now shows its options with the lane's pick marked, the evidence, and a box for your own answer. A pick shows the reply's exact words first; your okay makes the lane write the decision into the PR and post the words once, with a hidden marker. A reply you write on GitHub is judged by a cheap model and clears the decision only when it really answers it; each decision clears on its own. Off switch: rule `builder.docsPicks` (the old wait comes back exactly).

- **PC cleanup: stop what slows the PC, safely.** With `cleanup.on` in `config.json`, every 5 minutes the server measures CPU and memory by owner and stops leftovers it can prove: the runner of a finished job and what it started, and helpers (MCP servers, shells) of a closed Claude or Codex session, each seen twice and 20 minutes old. A busy program on no list goes to a cheap model, then a stronger one when it is unsure, and is stopped only on a clear safe. Never: system parts, Docker, browsers, the apps you work in and what they run, running jobs, Pitwall, anything you started. `live: false` is a dry run. On 21 December a "63 node processes" alert turned out to be 26 node processes all in use, while Docker's VM and a design app were the real load.

- **Approved PRs get a merge lane of their own.** With `parallel.mergeLane` in the builder config file (`enabled` and a `checkout` clone), a PR someone you trust approved no longer waits behind builds: its review notes, threads, red checks and conflicts go to that clone, outside Jobs at once and before new builds. The merge itself still goes through the merge gate. Settings > Builder caps can pause it, and the Builder page marks its job "Merge lane". On 21 December an approved PR with review notes waited behind two fix jobs.

- **AI efficiency can tell whether TokenEconomizer saves anything.** A new setting under Usage, "Jobs that run without TokenEconomizer, to compare" (default 20%), runs that share of background jobs without it, on every provider, while it is on. Each job decides once, so its record says truthfully whether it ran. AI efficiency also keeps up to 2000 runs from the last 30 days instead of 200, which a busy PC filled in three days. On 21 December the 200 kept records reached back only to 18 December, and every one had it on, so there was nothing to compare with.

- **Reviews now says where the other PRs are.** Under the waiting list, one line counts the PRs you reviewed that wait on their authors and the ones you approved, with a link to Team, so a short queue no longer looks like missing work.
- **Auto and Selective modes for reviews and the builder.** Beside each On, Paused, Stopped switch, Auto starts work on its own as before, and Selective starts only what you pick, then idles when your picks are done. Do next reads Pick in Selective; Your picks shows each one as Running, Next, Can't start or Done. The builder follows a picked issue through its PR to the merge, and still merges approved green PRs you did not pick. A brain opts in by sending `modes` and taking the mode and pick verbs (`core/modes.mjs` holds the rules; see docs/state-schema.md). The starter reviewer and builder do not send it yet, so with them the page shows no mode control.
- **Reviews find every place a fact is stated in one round.** The review prompt now searches for the fact behind each finding with a few terms and paraphrases, across docs, code, copy and design files, not only the exact phrase. One measured PR took 7 rounds because the same promise sat in other words on dozens of lines.

- **Reviews cost less on busy PRs.** A re-review now waits until the last review on that PR is 20 minutes old (`caps.reReviewSettleMinutes`, 0 = no wait), so an author who pushes every few minutes gets one review of the newest head. The PR shows in the panel meanwhile and a pick reviews it at once. Words and light reviews use the 5-minute prompt cache (`cacheShortLanes`): they are one burst of calls, so the 1-hour cache only cost more. On one measured day this would have saved about 12% of review spend.

- **A broken Docker port proxy is noticed and healed.** With `dockerPorts.on` in `config.json`, the server tries a few forwarded localhost ports every minute. When they all fail across at least 3 containers in two checks while Docker itself answers, it restarts Docker Desktop (at most twice an hour by default) and waits for the ports. Builds, fixes and reviews wait meanwhile, and a run that failed inside the broken window is retried without counting as a try. Off by default.

- **Approved pull requests show when the builder still checks review feedback.** A fresh, approved and green PR reads "Waiting for review checks" instead of "Ready to merge" while the builder holds it for its review checks. The starter builder sends this as `reviewWait` on its open PRs. A check too old to trust still reads "Approved and green".

- **Update the installed desktop app from its tray menu.** Pitwall checks published releases, verifies the signed installer, and asks before restarting. Settings still handles Git checkout updates.

- **The panel stays live on a busy PC.** One slow or failed read of the brain now keeps the last data with an amber dot and "controller slow, retrying"; Not live shows only after 5 minutes without an answer. The server sends at least every 30 seconds while a read runs, and it and the brain run above normal priority. Optional `priority.lower` in `config.json` puts named heavy background jobs at idle priority every 5 minutes. Off until you list a job.

- **Docs first.** For a project whose docs live in a separate repository, set `docsFirst.repo` in the builder and reviewer configs. A PR whose body says it waits on an open docs PR ("Waits for Docs PR 12") is not merged until that docs PR is in, and its review is held with a line naming the docs PR, then runs again by itself once the docs PR merges. Builds open the docs PR first and add that line. Off by default.

- **Your rows on a GitHub Projects board stay current.** Set up `board` in the builder config file and the builder writes Status, Blocked and Next action on the board rows assigned to you, from what it already knows: a draft PR is In progress, a PR ready for review is In review, a merged PR or a closed issue is Done, a hold label sets Blocked, and Next action says in one sentence what happens next. It never undoes a person's change, never touches Done or Ready for QA, and writes no other field. The board's Priority, Due date and Target release now count in the build order. Off by default and a dry run first; see builder/README.md, Project board.

- Builder and Reviewer retry temporary provider overloads automatically. A busy provider waits five minutes when it gives no reset time. Other eligible providers can keep working.

- **Optional Freefall background checks on Windows x64.** Setup gives you a local command to try an offline test window. After verification, the starter builder can choose that check for desktop troubleshooting.

- **The starter builder can run several jobs at once.** List one extra clone per extra job in `parallel.checkouts` and raise Jobs at once in Settings. A job beside running ones starts only while a clone is free and the CPU is under the limit; two jobs never touch the same PR or issue. One job remains the default.

- **The starter builder writes decision briefs.** With `decisions.on` in the builder config, each issue held by a label gets a brief from a read-only agent you choose, checked before it shows: quotes must stand in your files, only listed people can be asked, and anything live or about money is never a clear answer. The decide buttons, Build all and Your decisions now work with the starter builder; choices are sent in the background. Off by default.

- Your answer can lift a hold. Labels listed in `holds.liftOnAnswer` come off by themselves when your own comment is the newest one on the issue, written after the label went on; then the issue builds. Off until you list a label.

- A fix job asked for screenshots attaches them itself: it pushes them to an orphan `assets/pr-<n>` branch, shows them in the PR body and answers the thread. It used to leave them for a person with an alert.

- **Approved PRs can merge after the builder checks the commits since.** Settings, Merging, "Commits after an approval": with **Check them and merge**, a PR that someone in `trustedAuthors` approved on an older commit (or before a stacked PR was folded in) gets one job per commit that reads the commits since the approval and merges, or holds and says why. The default, **Wait for a new approval**, keeps today's behaviour. A hold judged under older merge rules is judged again once when the rules change. In that mode fix jobs no longer re-ask an approver just because they pushed.

- **The builder can fix its own scripts.** Set up `selfHeal` in the builder config file and a failure in Pitwall's own machinery (one of its own scripts named in a builder alert) gets one background fix job with your coding agent instead of a card for you. Cards about a person's decision (a review, design, money, docs, production, a sign-in) are never touched. Every code file is copied first; a change that breaks `node --check` or a selftest, or touches a config, secret, test or guard file, is put back, and so is the work of a job that dies. One job at a time, 3 a day by default, one more try after a cool-down. Off by default; Settings can pause it but never switch it on. See builder/README.md, Self-heal.

- **Activity says "went wrong" only for real failures.** A job is judged by how it ended, not by words in its note. Slow answers that the controller retries by itself fold into the routine line. A card that waits for you counts as "needs you", in amber.

- **Every running builder job shows.** A controller that runs several builder jobs at once sends `builderDetail.jobs`; the Builder page, Running now, each PR's state and the account rows show all of them. It used to show only the first.

- **You see what happened to every decision.** A click on a held issue is saved at once and sent in the background, also when the PC is busy. Your decisions shows each one: waiting, sending, in the build queue, or why it failed, with Try again and Put back. Build all used to stop at the first slow answer and only said "0 of 7".

- **Held issues are decisions now, not a list to study.** Builder, Issues shows one plain question per issue with the best answer and one button. See options opens 2 to 4 choices with what happens and what it costs, why one is best, and the lines it was checked against. Clear answers come first and can be built all at once. A choice that posts on GitHub shows the exact words first. Your controller sends the briefs (`decision`, verb `decide`).

- A jammed PR can offer choices. When your controller finds a PR that stopped moving and more than one way out is valid, the card shows each option with its risk and one button per option (`jam-pick`).

- Links to finished reviews open again. When the link setting already held the first part of a repository name, the page added it twice and GitHub answered "not found". A sentence that says "docs PR 12" or "docs issue 12" now opens that repository, not the main one.

- **Every added repository keeps your PRs moving.** A repository in the new mode **Keep my PRs moving** (the default when you add one and your controller supports it) or in Build gets the same treatment: when a PR of yours conflicts, the base branch is taken in and the change is checked to be the same as before; each new review point gets one fix job; the reviewer is asked to look again; and an approved, green PR with no open thread merges. A repository where only a person may merge is set to stop at Ready. Points about business or money can be set to come to you first, and a fix job can leave any point as your decision: the PR then waits for you, and nobody is asked to look again before you answer. Each PR's next step shows under Additional repositories. At most 3 updates and 3 fix rounds a day per PR.

- Your PRs: "needs you" counts only PRs where the next move is yours. A PR blocked on someone, one whose reviewers are asked to look again, or one that needs a fresh approval now waits on that person by name, and a new red check the builder has not taken yet counts as moving. The PR a job is on right now leads Moving; it used to be missing from the list.

- Accounts: an account you switched off has **Turn on** on its row, and opening a row shows **Use for jobs** (auto, prefer, avoid, off) first. It was two folds deep.

- Builder: code an agent saved but has not pushed shows as **Started, not finished**, one row per issue: being finished now, queued, or what it waits on. It used to be said twice, without the issue or the reason, and hid after a day.

- Accounts and Overview: an account with a 5 hour limit and a weekly limit shows a bar for each, with its own reset time. Before, the 5 hour limit was only words.

- **Tabs inside long pages.** Reviews (Now, Team, History), Builder (Now, Your PRs, Issues, History, Upkeep), Settings (You changed, Who does the work, one tab per group, This panel) and How it works (Start here, Each part, Full guide) show one screen of what you came for instead of a long page. Overview, Accounts and Activity stay one page.
  - The part's switch and its state line stay above the tabs. A tab with something that needs you shows a count (Your PRs, Issues) or a word (Focus, Paused), and the Overview still shows it.
  - Each tab has its own address (`#builder/prs`), so Back and shared links work; old addresses such as `#follow-up` and `#builder/priorities` open the right tab and card. The menu reopens the tab you used last on a page for 30 minutes.
  - Settings search finds settings in every tab. A tab with nothing in it is hidden, and a page with one part left (a small brain, an empty first day) shows no tabs.
  - Keyboard: Left, Right, Home and End. On a phone the tabs scroll sideways with a fade at the edge, stick under the header and are 44 px tall. The 10 second refresh never changes the tab, the scroll, what is open or what you typed.
  - On a phone, Team rows are a tidy grid with Focus on the right, and "No jobs yet" is one line.
  - The reasons, and the sources they come from, are in [docs/panel-design.md](docs/panel-design.md), "Sections inside a page".

- **Starter builder: PRs don't stay stuck.** A PR that other PRs wait on is fixed first. A PR whose red checks come from the base branch waits for the PR that repairs it, then takes the base branch in and starts CI again, with no model job. The wait for CI counts from the commit, and a fix round that found nothing to do is free. A PR that has not moved for 2 hours gets a card (a day when it waits on people, another PR or running CI; never for an approval). With `stuck.unstick` on in the builder's config file (off by default), a job looks into it, and fixes it or leaves options to pick from.

## 2.31.0

- Accounts: If limits run low is folded, with the usage mode on its closed line, and no longer repeats the run-out warning that Needs you shows.

- **One clear panel.** One design for every page, written down in [docs/panel-design.md](docs/panel-design.md): the five questions the panel answers, in order, and one home for every fact.
  - **This week**, at the top of Accounts and on Overview: one row per account (Claude accounts, Codex, a seat with credits) with how much is used now, where it lands at its reset at the current pace, when it resets, and one sentence: on track, about how much would expire unused, or when it runs out before its reset. It uses the brain's plan (`providerRouting.plan`) when there is one, and the usage history otherwise. Weekly caps show as a tick on the bar. The per-account bars left the account cards, which now hold steering and sign-in.
  - **PR follow-up is now Your PRs on the Builder page.** It showed the same PR rows as the My PRs strip and the same jobs as the Build queue. Each PR is two lines (state and title, then what happens next); the rest is under Details. What needs you comes first, then what is moving; PRs waiting on someone else and drafts fold. Old `#follow-up` links open it.
  - **Accounts is one list.** One sentence on top says whether work goes on until each reset (and names an account that is used up). Each account row opens to its own controls and sign-in; the separate Steering and sign-in cards are gone. One forecast per account, from the brain's plan when it sends one.
  - **Settings**: a search box, then the settings you changed, then every group as one closed line with a summary. Each setting says in one sentence what it does now; the other position and the long text are under Details. **Who does the work** puts, per role, the pick, its Claude model limit and how many run at once in one place, with how Pitwall chooses and the configured providers folded inside. Look, Updates and Where this runs are one card, This panel.
  - **Activity** leads with what went wrong, then what got done. Job starts, restarts, the review base and PR check waits fold into one line per day with counts. A PR's review and its second review are one row; settings changed together are one row.
  - A choice you made (an account switched off) shows only on that account's row, not in the band on every page. Health is one line when every check is fine; a broken check gets its own row with what it means and its button.
  - No page scrolls sideways on a phone, even with long links and paths; a test checks every page.
  - Overview: Limits became This week; the per-day charts fold under "Done in 7 days".
  - Reviews: one list, Reviews now: running first, then your picks in order, then the first 6 waiting, with the add box on one line. Team is one line per person. Review history shows the last 8 PRs, one row each with its earlier rounds folded, and a button for more; the scorecard folds.
  - Builder: Tell this job something sits behind a button on the running job. Priority and date sit in each issue's More menu, with a small label when set; Priorities and deadlines is a fold. Issues on hold is one line with its counts; opened, Needs your call comes first. Recent jobs shows the last 6, one line each.
  - Plainer words: "Accounts" instead of "Accounts and limits", "waiting for room on an account" instead of "quota pause", "Starts work whenever an account has room", no "Heads-up" or "pace brake". A read-only monitor shows no Pause all.
  - The desktop app's page menu follows: "Accounts", and no separate PR follow-up item. Screenshots and the walkthrough in the README are new.
- **First run in two questions.** Setup checks the PC, offers the repositories you pushed to recently (or the one of the folder you started from), and asks: which repository, and Watch only or Build my issues. Build my issues copies the repository into `~/pitwall-work/<name>-builder`, saves safe defaults (your issues labelled `pitwall`, Auto agent) and shows the preview; nothing builds, posts or spends until you press Enable builder. Missing tools come first, each with the one command to run. Every other setting folds under Every setting. Cloning falls back to HTTPS with gh's sign-in when gh is set to SSH and the PC has no SSH key.
- **Work is shared across every account by one rule.** Each job goes to the account, able to do it well, that has to take the most jobs per hour to use its week by its reset, counting what it is already on course to use. A near reset with room left pulls work to it, an account spending too fast gets less, critical work stays on the strongest model, and a close call goes to the better model. An account that can take only some kinds of work (a review-only seat, a tool without the design tool) goes first while it is behind its pace. Extra work (drafts, second opinions) runs only on room that would otherwise expire. Nothing is held back by pace. Optional room for your own chats (`steer.ownUse`). New optional `providerRouting.plan` (per account: used, reset, where it lands, one sentence on what it does next) and `steerWhy` on route results. `"steer": false` keeps the old order. Checked with `scripts/steer-sim.mjs`, which replays two weeks of work against the old and the new rule.

- **Priorities and deadlines.** Set Urgent, High, Normal or Low and a deadline on any issue from the Builder page; it is saved on the GitHub issue, in the organization's own Priority and Target date fields or, without those, as a label and a `Deadline: YYYY-MM-DD` line. The builder takes Do next first, then urgent, then overdue or due soon, high, normal and low, and each row says why it is next. Do next and urgent builds now start before routine PR fixes (a switch in Settings; merges still go first). One warning card per issue 3 days before, 1 day before, on the day and overdue, plus a card for an urgent issue that is on hold or that nobody works on. New optional `issuePriority` state, `priority`, `due` and `whyNext` on `buildQueue` rows, and the verbs `priority` and `due` (docs/state-schema.md). The starter builder supports all of it.
- Reviews: the Reviews side by side setting is described as one total for all repositories (the author's own watcher no longer gives docs and infra PRs an extra lane), and the Reviews headline says "1 slot free" instead of "1 code slot free" when no one-at-a-time lane is running.

- **Builder: My PRs.** A strip at the top of the Builder page with one row per open PR of yours: its state in a few words (Fixing now, Fix queued, Ready to merge, CI red, Held, Needs approval, and so on), what happens next and when GitHub was last checked. PR follow-up uses the same words, says when it last checked, and its job list names queued jobs plainly.
- Builder: saved patches say when they were saved, what their check found and when, and what happens next ("The issue is on hold: ... When it is built again, the builder starts from this patch"), and say so when the agent's provider is out of limit. Patches older than a day fold away. New optional `builderChecks[].at`, `checkedAt` and `state`. The word "offline" is gone, and a saved patch no longer shows under Running now.
- Builder: Working on shows a PR job itself instead of a link, job pills say Building, Fixing or Merging, and the prompt size moved to the pill's tooltip.

- Builder: an approval whose text lists points under a plain heading ("Non-blocking nits:", "Nits:", "Suggestions:") now counts as approved with suggestions, like the bracket tags did, so the PR gets one fix job before it merges. The fix job fixes the small points in the PR and opens an issue, assigned to the builder's assignee, for each point that belongs in another PR.

- Builder: a PR that is already approved now gets the normal base update after a base fix lands, when the base branch keeps approvals on a new commit (no "dismiss stale approvals" and no "approval of the last push", read from GitHub's branch rules). Before, approved PRs stayed red until someone updated them by hand. If the rules cannot be read, approved PRs are still left alone.

- Judged scores: a cross-check's "split" points (the two reviewers' models disagree) count neither as caught nor as false alarms, and show in their own row.

- Reviewer trial: **judged blind**. Per reviewer, from a neutral judge's check of both reviewers' points (ledger lines of type `judge`): real problems caught, false alarms, real problems missed, minutes and cost per review, side by side, and one line on who is ahead (or too close, or too early under 10 pairs). Counts what proved true, never how many points were raised.

- Reviewer trial: a one-line count of the approval gate (main reviewer approvals that waited for the shadow: posted as approvals, held back as comments, points added, waiting), from ledger lines of type `gate`.

- **Reviews: a reviewer trial with pass marks.** A brain can send a time-boxed trial (`scorecard.trial`): until its end every main review gets a private shadow, and the scorecard shows each pass mark with where it stands (catch rate at least, false alarms at most, cost per review below the other reviewer's on every lane) and one result line: passing, failing on what, or not measured yet. Failed runs now count: a "Failed runs" row, and their cost is added to the cost per posted review. **Seat price:** a seat with a credit allowance asks what it costs a cycle; once typed, the card shows credits as dollars and the trial compares costs in dollars.

- Reviewer scorecard: catch rate, false alarms and found later count only PRs that are merged or closed (an outcome line with `"final": false` waits), so a reviewer whose PRs are all still open shows a dash, not 0%.

- Seat credits: a number typed from the console is never overwritten by a refresh that was already reading the logs. Reviewer scorecard help: a finding resolved after a new commit counts as fixed, and "found later" counts only points whose code then changed or a Request changes.

- **Accounts: credits for a seat with an allowance.** A token plan with a monthly credit allowance and no usage API now gets a bar on its card: credits left, percent used, days to the reset, use per day and whether it lasts to the reset. It is an estimate from the tokens Pitwall's own jobs logged (Claude Code transcripts, Codex sessions or a plain usage file), priced with the console's per-token rates, and says so. "Correct it from the console" saves the number the console shows; the estimate then starts from it, scaled by how much of the console's count the logs saw. Config: `seat.credits` (core/README.md). A seat without it still shows no meter.

- **Reviews: a reviewer scorecard.** Can the main reviewer be relied on? Per reviewer over 7 or 30 days: reviews posted, median time, how often it asked for changes, findings per review (must-fix apart), catch rate, false alarms, points people found later, and cost per review. A shadow comparison shows how often a private, blind second review of the same commit agrees on the verdict, how many findings they share and how many must-fix points the main reviewer missed, for light and critical reviews apart. One verdict line ("reliable for light reviews, not yet for critical ones") uses thresholds a brain sets, and says "Not enough data yet" until there is enough. `core/review-scorecard.mjs` does the maths from a ledger the brain keeps; `state.scorecard` (docs/state-schema.md).

- Activity: a failure line (failed, error, timed out, a non-zero exit) is never hidden as technical; its file paths are cut to the file name. A review that ended with an error says why ("Review of PR 3013 ended with an error: stopped (no longer needs a review)."). A sentence-only `confirm` no longer repeats "Turn on?" under the dialog's title. Setup: the page heading is Setup (the card below is Repositories), and the mode options wrap instead of cutting their line off.

- **Accounts and limits: limits first.** Meters and caps, then If limits run low, usage by task and weekly usage; AI efficiency is folded at the bottom, and the job examples are only on Settings. The sign-in command shows in the last 7 days before a sign-in ends (or when it failed); before that it is folded. When Settings > Who does what picks providers per role, an account's mode and caps sit under "Steering for Auto", which says that role picks come first.
- **Activity reads as events.** Common review lines are put in words ("Review of docs 1271 started."). Lines with file paths, process ids, exit codes, timings or raw commit lines hide behind "Show technical lines" (a brain may also send `activity[].tech`). The same line on the same day is one row with its count, even with other lines between, and days before today are folded. The routing decision log moved here from Settings, folded as "Who got each job".
- **Settings: your settings first.** The switch-count tile is gone; Changed only and Reset stay. Who does what comes after, with only the job examples. A catalog entry's `confirm` may now be just a sentence on a switch: turning it on asks first, and the server refuses it without the confirm (it used to need `{ values, text }`, so such switches turned on silently).
- Setup: the page is called Repositories once one is set; each repository shows Build and open PRs, Local drafts only and Monitor only as labelled options with one line each and the current one marked, and Disconnect is a small separate action that still asks first. "Check the tools" is "Check coding agents".
- Wording: the builder's Paused help says merges stop too unless Keep merging while paused is on, also for a brain that doesn't report it; demo help for light mode, the usage pause and Wait for running reviews says when each really applies; How it works no longer promises one job at a time or a daily cap for every brain (the starter builder has both; a brain may not).

- **Builder: what builds next comes first.** The page now reads: status, Working on, Build queue, Issues on hold, Recent jobs. Additional repositories and Issue sync are folded at the bottom (their summary line says how many repositories, or when the next sync runs). Issue sync says "next run tomorrow 07:30" once today's time has passed, instead of a time that reads as already gone.
- Builder: patches a coding agent wrote offline are full-width rows that say what happens next ("Codex wrote this patch offline. Not run yet: tests. Claude checks it before anything is pushed."), from the optional `builderChecks[].writtenOffline`, `missing`, `pushedBy` and `status`; the models moved into the row's Details. Issues on hold: each row has one main button, and Add instructions, Close and Hide sit in a small More menu (Close is no longer red on every row); a long list shows 5 rows and "Show all N". Recent job notes are cut at a word with "…" and open in place; Skipped and Stopped are grey, not green.
- PR follow-up: rows are grouped by repository, so each row says only "PR 3010" and its title. A long Latest update shows its first sentence, with the rest behind "more".
- **Every page: a calmer header.** Stop all moved into a small ⋯ menu beside Pause all (it still asks first). Resume names what it resumes when only one part is paused ("Resume builder"); "Resume all" is for two or more. The band under the header now shows one short line only for what you may act on that the header doesn't already say (a quota pause, an account turned off), links to the page where you act, and is hidden on that page.
- **One name per page** in the menu, the phone tab and the heading: PR follow-up, Accounts and limits, How it works (the phone tabs used PRs, Limits and Help).
- **PRs and issues are written one way everywhere**: "PR 3026" and "Issue 2792", with the repository's short name first only when it is not the main one ("docs PR 1231").
- Overview: a Needs you card is its headline, one line on what happens, and its buttons; what each button does is folded under "What each does", and the "Needs you" label inside Needs you is gone. A running review is one line ("Review · Claude review · opus · 4 of ~12 min"), its bar, and its step only when it names a real one ("Tool activity" is left out).
- Reviews: each person in Team has two counts in words ("2 wait for our review · 1 waits for bob to fix", approved in the fold), and the header says "7 PRs wait for our review". **Skip this push** is now **Skip this version**, with the hint "Reviews again after the next push" and an **Undo** in the message (new verb `review-unskip`; the starter reviewer supports it). Review history groups verdicts by PR with the round ("Round 4: changes requested"), links every row and shows an author only when one is sent (optional `verdicts[].round`, `url`, `author`). The preferred Codex models moved from under the Reviews switch to Settings > Who does what, beside the reviewer choice.

- **Seats: providers paid by time, with no usage meter.** Mark a provider with `seat` in the local route config (`endsAt`, `restFile`, `remindDays`). Accounts and limits shows one card per seat with no bar (a bar would show a false 0%): ready or resting (until when, why, and whether its jobs fall back to Auto or wait), the roles that use it and the end date. A Needs-you card appears `remindDays` (default 7) before the seat ends, and a red one once it has ended.
- **OpenRouter is no longer built in.** Its card, its `route.openrouter.*` settings and the name-based legwork rule are gone; `legworkOnly: true` still restricts any provider to bounded legwork. The starter reviewer's PR map takes any OpenAI-compatible endpoint (`prmap.endpoint`) and stays off until one is set.
- Who does what: a fixed pick says "Your pick: Team seat · seat-large. Falls back to Auto when it is unavailable." instead of what Auto would choose, review rows name a non-Claude provider by its label ("Team seat · seat-large"), and a provider list that fails to load says why instead of leaving the pickers empty.
- The builder selftest no longer resets role picks in your real panel folder.

- **Pausing the builder says it stops merges too.** The switch help and the Builder page say so, list the PRs that were ready to merge, and offer **Keep merging while paused** (a new setting, off by default; the starter builder's `builder.merge.whilePaused`). With it on, a paused builder still merges and folds ready PRs with no model job; Stopped still stops everything.
- The Builder page says why nothing builds in one line ("Paused since 19:09. If you resume: ..."), and "Working on" no longer shows saved local patches as running work. Saved patches show once, as "Codex wrote 2 patches offline. Its checks have not run yet".
- Reviews: queued docs and infra PRs say they wait for their one-at-a-time lane, the headline counts running reviews by lane and free code slots, and a used-up reviewer is named with where reviews run now.
- Accounts and limits: the pill says what an account does now ("3 reviews") instead of its fixed role, each meter shows how old its reading is (amber after 15 minutes), Codex's line comes from its meter, and OpenRouter says "Credit unknown" and "last run failed" instead of "$?".
- A provider at 100% reads "is used up until ...", not "reached its weekly target". Every time on the page uses the panel's time zone, 24-hour.
- How it works: a new "Why is nothing running?" card lists every reason work stops, in the words the pages use.

- Reviews remember provider usage limits, preserve queue priority and show the next capacity check. Other eligible providers can continue reviewing.
- PR follow-up shows current builder work alongside GitHub checks. Approved suggestions stay queued for review, ahead of ordinary fixes and new builds.
- **PR setup.** Your PRs get their assignee, labels and reviewers even when nobody opened them through the builder: draft delivery adds the assignee and labels as it opens a draft, and the builder's check adds whatever is missing on any open PR of yours, once as a draft and again when it turns ready (reviewers then). Additive only, never re-asks someone who already reviewed, and only labels your repository has. Settings: `prSetup` in the starter builder's config; Settings > Builder > PR setup on the author's own brain. A Settings text box can now hold a longer list (the label rules).
- The usage card keeps the same words for the rest of the day, even when the recent rate moves its dates, and only goes up from Heads-up to Needs you within a day. Its "since" time follows the card, not its words.
- "Would run out" is judged on the last 6 hours (with the reading before them when they are too few), not 24, so a quiet spell is not judged by yesterday's burst.
- Accounts and limits shows what each week left unused at its last reset in Run free too.
- Tests for the usage card: one card, Heads-up or Needs you, no hand-off, no main button, same words all day.

## 2.28.0 (2026-12-14)

- **Run free is the default: the pace brake is gone.** Nothing is slowed down or held by pace any more. Jobs run until a provider is really out (100% of its week or 5 hour window), then move to another provider with room. Fixes and merges, then builds, then reviews still go first when jobs compete for a slot.
- **A clear warning instead.** When a week, at the recent rate, would run out more than a day before its reset, the Overview, Accounts and limits and one Heads-up card (it shows on the phone too, is not counted as needing you unless a provider runs out within a day, and changes at most once a day) list every provider that would run out early ("Usage: at this rate Primary runs out on Wed 16 Dec (its week resets Sun 20 Dec)"), with plain **Pause all**, **Pause reviews only**, **Focus** and **Make it last until reset** buttons and a line saying what each one does. It has no Fix with ... buttons: nothing is broken.
- **Make it last until reset**, the other usage mode (Settings > Usage and pacing): each provider gets a daily share of its week, the room left divided by the days to its reset, with the day at your midnight. Unspent room rolls into the next days, **Spend ahead** (2 days) lets a busy day use more, and on the last day before a reset everything left may be spent, so nothing expires unused. When one provider's share is used, Auto gives the job to another with share left. Accounts and limits shows each provider as "Today: used X of Y · resets in N days · next job fits", plus "Today you can use up to X (Y ahead of the even pace allowed)". Optional: **Keep for my own chats** (0% by default) and **Fixes wait for the allowance too** (off). The share counts from when you switch it on, so a busy morning before that does not hold the rest of the day.
- Each provider shows what its week left unused at its last reset, so waste is visible.
- On a week's last day its goal is the whole week, so the last 2% are no longer left unused.
- Settings saved for the pace brake: "Also hold fixes" carries over to "Fixes wait for the allowance too"; the other brake switches are removed.
- A review or build you asked for never looks ignored: its row says it is held, why in plain words ("Today's allowance on Primary is used; it starts tomorrow at 00:00, when the next share opens"), when it is checked again and that nothing failed. The Overview names held reviews you picked.
- Run anyway: one held review can skip today's allowance once, after a confirm, on the provider with room (or a chosen one when several have room). It is logged, shown on the row until it starts, and can be cancelled. Usage limits still apply.
- Review, Do next and Build next answer at once (running, held and why, or put first), and a line under the input follows the click for 15 minutes.

## 2.27.0 (2026-12-14)

- **Team and review focus.** A Team card at the top of Reviews lists everyone whose PRs ask for your review: how many are pending, and each PR's state (reviewing, up next, to review, waiting for the pace, paused by focus, waiting on the author, approved). **Focus** on one or more people and only their PRs are reviewed, re-review requests included; everyone else's wait, shown as paused, until you end it or its timer (1 hour to 3 days) runs out. A PR you pick with Do next still runs during a focus. Running reviews finish, and the pace brake and limits still apply. The focus survives restarts and shows on every page ("Focus: ..."), on the Overview and in the Auto reviews headline. Brains: the `focus` verb and the `team` state, with the rules in `core/focus.mjs`.
- **Reviews page, reordered.** The On, Paused and Stopped switch comes first, then Team, Running now and Up next. Adding a PR now sits inside Up next as **Review next**, since that is where it goes.
- Clearer words: **Skip this push** (was Skip this version) says the PR comes back on its next push; the top bar says **All on** (was Switches on); Up next says Do next changes the order only.
- A queued review the pace brake holds now says so on its row, instead of "Waiting for a reviewer".
- Times a brain writes in UTC ("12-15 06:24Z", "07:24 UTC") show in your time zone, and AI efficiency's "Last run" uses the panel's time format.
- Review history shows each verdict once, instead of once more as "GitHub status not verified".
- The Overview no longer repeats the model selection examples (they stay on Settings and Accounts and limits). Recent decisions name a PR of another repository as "docs #12", not "#owner/docs#12". Settings hides the empty "Configured providers" table.
- If limits run low no longer says "waits for the reset" for jobs the pace brake holds: they show as waiting for the pace, in one Overview line.

## 2.26.0 (2026-12-14)

- **The pace brake: builds before reviews.** Each provider brakes on its own weekly pace. Spending too fast: new reviews on it wait and builds start one model down. On course to run out before its reset: new builds wait too, except issues you put first. Fixes, merges and the independent check of a build keep going. Six switches under Settings > Usage and pacing, all on except Also hold fixes.
- Held reviews show as waiting, with the reason ("builds go first"), on Reviews, the Overview and AI efficiency, never as failures. The Limits page reads each provider as on pace, spending fast or would run out at a time, and says what that does to reviews and builds.
- While the builder runs a job, the reviewer starts one review at a time. Priority is critical work, then fixes and merges, then builds, then reviews.
- Codex second looks follow Codex's own pace. Background jobs run without Claude's advisor tool except on critical work, and agents a job starts use the job's model. Reviews post every occurrence of a pattern in one round.
- **One-click update**: Settings > Updates checks GitHub and, after a confirm, fast-forwards this checkout, keeps your local edits and restarts the panel. It never merges or discards anything.
- **TokenEconomizer** (Microsoft's optional plugin) shows inside AI efficiency: installed per agent, sessions, tokens, overhead, facts, proposed prunes and loop-guard redirects, with a Set up action. AI efficiency records which agent ran each job and whether TokenEconomizer was active.

## 2.25.0 (2026-12-14)

- **Risky switches ask first.** Turning on Post reviews to GitHub, AI decides held merges, or CI started by a command shows one sentence on what will happen, with Cancel as the default. Turning them off and every other setting stay one click. The server refuses those values without the confirm step, so a direct API call can't skip it. Brains can mark their own switches with `confirm` in the catalog.

## 2.24.0 (2026-12-14)

- **Fix hand-offs show when a login got in the way.** A hand-off card can say it started but needs you (amber "Handed off") or that nothing was started (red "Not opened"), with one command to copy, such as the sign-in for the right account. The page only copies it. For brain authors: `handoff.state`, `handoff.cmd` and `handoff.cmdLabel` in docs/state-schema.md, plus how to check a Claude Code login first.

- Safer Settings: the panel refuses a value that reads this PC's environment (`{env:...}`, such as a CI token in a trigger URL). Put such a URL in the config file.

- Fixes: the Up next review buttons work for a queued review that has no commit yet; a card button whose value holds a ":" sends the whole value; the CI trigger URL is sent with curl's globbing off, so `[` and `{` in it pass as written; a custom `PITWALL_DATA` folder reaches the scheduled builder job too. "Prioritize" in the review queue is now "Do next", like the Up next list.

- Accounts and limits now shows AI efficiency. Choose Assist, Observe only or Off. Local checks can inform future jobs without removing tools or skipping verification.

- Support per-stage provider routing and independent model fallback for additional projects. Preserve every issue comment and reject incomplete pages.

- Build assigned issues across authorized repositories, including issues opened by teammates. Setup shows the target branch for each repository.

- Protect controller-managed primary repositories in Setup and identify design work that requires a separate tool.

- Connect additional repositories in local Setup. Track assigned issues and PRs by repository. Show review authors and exact run logs or activity on Overview and Reviews.

- Show issue sync scope, selected work, model use and new issue discovery. Add optional controller policies for bounded review, evidence checks and duplicate detection.

- Link identified Activity entries to their PRs and issues. Count confirmed GitHub review receipts in the 14-day chart and distinguish unverified submissions.

- Add an optional independent review recovery step. A different model can locate missing evidence for the original checker to verify.

- Pin active reviews above the queue. Show measured step counts or a clearly labeled time comparison, using successful job history instead of a fixed builder timer.

- Show elapsed review time, recent activity and a history-based estimate on active review cards when the controller provides measurements.

## 2.23.0 (2026-12-13)

- Keep failed submissions editable, prevent duplicate requests and check for changed reviews, issues and sync suggestions before acting. Confirm builder schedule changes and cloning. Stop bulk closes on failure and show progress.

- Separate active work, queues and missing checks. Show review outcomes and publication state first, with model names and evidence in Details. Shorten instructions across the dashboard.

- Share controller model selection, cooldown handling, review effort and queue summaries. Verify live branch tips before retrying reviews with older PR metadata.

- Show independent review progress and pending builder checks. Add a shared model selection and review agreement check for controllers.

- Keep the manual review form and priority reviews above long queues.

- Review now supports repository selection, PR links, commit-specific controls and draft progress when the controller supplies a review catalog.

- Builder checks later eligible issues when the first needs an unavailable tool. Automatic routing saves short-window capacity for checks and complex work. Optional title classification is off by default.

## 2.22.0

- Add all panel pages to the desktop tray and reflect provider limits, local reviews, offline status and confirmed switches.

- Show recent local PR work, provider, model, test counts and remaining steps when reported by the controller. Keep GitHub checks separate.
- Clarify quota limits, improve mobile PR rows and keyboard access, and keep read-only switches locked.
- Restore Activity and Help retries, confirm Stop even between scans and show Setup progress.

- Continue PR checks and eligible local merges during a Claude quota pause. Skip unavailable PR routes without changing the required checker.
- Wait for GitHub merge clearance and resolved threads even when a reviewer has approved. Honor blocked labels.
- Add reusable checks for known failures inherited from the base branch and for isolated follow-up drafts. Repository-specific controllers opt in locally.

## 2.21.0

- Guided Auto checks model availability and capacity before dispatch. It favors stronger eligible models, protects tight quotas and reconsiders providers after reset.
- Ask a second eligible provider for bounded suggestions when it has measured room. Record the outcome locally. Keep approval and required checks separate.
- Apply the same catalog to panel role validation and support provider pauses for routed reviews.

## 2.20.0

- Start in read-only GitHub monitoring or let Setup detect signed-in Codex and Claude Code. Auto respects existing local catalogs. Saving previews the selected route. Schedule changes require confirmation from the scheduler.
- Scope review controls to the repository and commit. Keep queued skips, reconcile existing comments and check the current head before posting.
- Separate PR follow-up from new builds. Keep verified publication independent of provider capacity. A trusted private draft policy may allow a clearly labelled self-review. Normal review publication still requires distinct models.
- Render the active screen on updates, wrap the phone header, and include starter workers and prompts in desktop resources.

- Builder distinguishes a pause on new jobs from work still running and can count saved local patches. Review history separates saved verdicts from actual GitHub comments. The PR summary no longer infers merge readiness. Settings shows only roles the controller offers.

- Resume all verifies the switches with the controller. Phone and desktop show quota pauses, accounts switched off and local work separately. Limits also shows current routing decisions and keeps the Codex cap when the brain supports it.

- A routed builder can keep working on another eligible account when a provider reports a quota reset. Pinned jobs and required checks still wait for their chosen provider.
- Quick now previews a synthetic task rather than a merge. The OpenRouter example accepts only bounded public or synthetic check counts, never repository jobs.

## 2.19.0

- Who does what: a brain can turn on the role pickers and keep its limit controls (`providerRouting.keepLimits`). Account steering, the Codex week cap, the fallback ladder and model ceilings stay on the page while Builder, Reviewer and Quick follow your picks.

## 2.18.0 (2026-12-11)

- **Why each job goes where.** Settings > Who does what and the Overview line show sample jobs (a light fix, a critical build, a screen fix) with the provider and model each would get and why, plus recent decisions with the time and the issue or PR. Open a line to see every provider compared, with its score or why it could not take the job.
- **Brains that route by themselves.** A brain can send `readOnly`: the panel shows its picks and reasons without role pickers and keeps the account buttons, the Codex cap and the fallback ladder.
- **Provider engine (optional).** With `engine` in the route config, models carry `capability` per kind of work (0 to 10). Weak models are skipped, heavy work takes each provider's top model, a job needs room for its size (`jobCost` x `sizeRoom`), and providers are ranked by capability x pace. Without it, routing is unchanged.
- **Checked providers.** `checkedBy` names who must check a provider's work before it is pushed. The provider is picked only when a checker has room; it commits only (git refuses its push through its own environment), then a check job on the checker reviews, fixes, pushes and opens the PR.

## 2.17.0 (2026-12-11)

- **Providers are peers.** Claude accounts, Codex, OpenRouter and other configured CLIs can take any suitable role. Auto considers required tools, editable model tiers, capacity and pacing, steps down only to the job's floor, and waits when no provider fits.
- **Who does what.** Settings offers Auto or a configured provider/model for Builder, Reviewer, Quick and Live, with a matching Overview summary. Fixed picks wait by default; their optional fallback switch appears only when it applies. Provider details show models, tiers, room and representative Auto choices.
- **Run the chosen provider.** The starter builder and reviewer pass the selected provider to their runners, keeping their normal logs and result contracts. CLI arguments, tools, login folders and meter paths stay local; panel choices cannot change them. Runs use argument arrays without a shell and have time limits.
- **Keep existing configurations.** Claude account and model tables remain supported. An enabled `otherBuilder` becomes a peer; its old `when` restrictions and the draft-only rung are deprecated. Providers without meters show unknown room; stale or unreadable configured meters make that provider wait.

## 2.16.0 (2026-12-11)

- After a stacked PR is folded in, the base PR waits for an approval of its current head submitted after the last fold.
- Fold green, clean stacked PRs into their open base PR, notify its human reviewers and request their review again. Enabled by default when merging is on; refused folds wait for a new commit.
- Let an explicitly configured local tool build or fix matching jobs, with kind/size allow-lists, Claude-usage routing, optional tool allowance caps and a timed runner that shares the usual logs and results. Off by default; executable settings stay local.

## 2.15.0 (2026-12-10)

- **Stuck checks get pushed again.** Checks that started but stay pending with no change for `ci.trigger.stuckMinutes` (30) get the CI trigger again, up to 3 times per commit. After the third try you get one alert that the CI server may be down. An empty-commit trigger re-triggers by comment instead, so the approval on the commit stays.
- **Stacked PRs wait.** A PR whose base is another PR's branch is never merged into that branch. It waits, with no card, until its base PR merges and GitHub moves it to the default branch.

## 2.14.0 (2026-12-10)

- **Open PRs in one line.** Under Limits on the Overview: how many of your PRs are open, and of the approved ones how many are ready to merge, stacked on another PR, or waiting on CI, plus those with changes asked, waiting for review, and drafts. It turns amber when more than three sit ready to merge.
- **For brain authors:** each `prs` entry may carry `base` (the branch it merges into) and `ci` (`green`, `red`, `waiting` or `none`).

## 2.13.0 (2026-12-10)

- **Pacing: use every paid week, not too early and not too late.** Weekly limits don't carry over, so a week that resets at 75% throws a quarter away, and one that hits 100% on day four stops work for three days. The router now judges each account's week against a goal (98% by default) at its reset: what is left, spread over the hours to the reset, is the daily budget.
- **Too fast slows down, behind speeds up.** An account spending faster than its budget gets jobs last, and when every account is too fast the work goes light. An account whose leftover would expire gets jobs first and runs them on the ceiling model. At the goal an account starts nothing new; the 5 h caps and the reserve account for your own sessions stay as they were.
- **See it on Accounts and limits.** One line per week: on pace, too fast (with the spend and the budget per day), behind (how much would expire), or at its goal. Behind and at-goal lines also show on the Overview.
- **For brain authors:** the meter now appends each reading to `usage-history.jsonl` in the data folder, `core/pace.mjs` turns it into a plan, and `ladder --json` may send `pacing` (see `docs/state-schema.md`). Settings: `pace` in the route config (`enabled`, `target`, `fastAt`, `behindBy`, `liftModel`). Set `pace.enabled` to false for the fixed week caps.

## 2.12.0 (2026-12-10)

- **When a merge is held.** A PR with an approval and green checks that one change request still stops, after a fix was tried, no longer just waits. Settings > Merging > When a merge is held picks what happens: **Always hold** (the default, as before), **Always ask** (a Needs you card), or **AI decides**.
- **AI decides tells small points from major ones.** Once per commit Claude reads the held point. A small one (layout at one screen size, wording, naming, a docs answer that changes little, a follow-up) gets a tracking issue, a comment to the reviewer with the issue link, the change request dismissed with that reason, and a merge pinned to the checked commit. A major one (money, login and permissions, data loss, migrations, security, broken behaviour, a reviewer saying the change is wrong, or any doubt) changes nothing on GitHub.
- **A card with three buttons.** Merge and track runs the small path without judging, Hold hides the card until the next commit, Open PR opens it. Both buttons act only on the commit the card was raised for, and the builder checks approval, checks and threads again before it starts. Never `--admin`.
- **For brain authors:** two new verbs, `hold-merge` and `hold-keep`, each with one PR number (see `docs/state-schema.md`). The combined brain sends them to the builder, and builder logs may now carry `held` jobs.

## 2.11.0 (2026-12-10)

- **Limits in one line.** The Overview no longer shows the "If limits run low" table. Under the limit tiles one line says "Limits fine: every job runs normally", or names which jobs changed and why, for example "Review 5 h is at 97%, resets 04:10, so 2 kinds of job changed: review (critical) uses Sonnet; build (critical) waits for the reset".
- **A warning before a limit runs out.** When your brain sends a pace forecast, the line also warns when a window would run out before it resets: "Primary week is at 89% and resets 13 Dec 10:00. At the recent pace it runs out about today 18:30". It stays quiet when the pace is fine.
- **The steps, in plain words, on Accounts and limits.** The five fallback steps are listed with one sentence each, and the jobs sit under the step they use now. Jobs with the same answer are grouped, with "after this job: Primary 5 h at 32%" instead of a percent of a window.
- **For brain authors: `ladder --json` is documented.** Rows can add `after` and `cause`, and the answer can add `forecasts`, `names` and `steps`. A brain without them hides those parts. See `docs/state-schema.md`. The demo shows a degraded case; `--limits normal` shows the everyday one.

## 2.10.0 (2026-12-10)

- **When CI didn't run: one dropdown, only the boxes you need.** Settings > CI that didn't run is now a dropdown, and only the picked method's own box shows under it, indented. A sentence under the dropdown says what the picked method does.
- **More ways to start CI.** Post a comment, GitHub Actions (re-runs what failed, or starts a named workflow when the commit has no run), call a URL, push an empty commit, close and reopen the PR, or run a command. `rerun` from 2.8 keeps working as GitHub Actions.
- **Run a command, safely.** The command line is set only in the builder's config file. The panel shows it read-only and can never change it: the server, the brain and `settings.json` all refuse it. It runs with no shell and a time limit, and its output goes to the builder log.
- **Its own /check is not a new comment.** A comment that only starts CI (the trigger phrase, or a bare `/check`, `/retest` or `/azp run`) no longer counts as someone asking for work, so it never queues a fix job.
- **Tokens stay out of Settings.** A CI URL can read `{env:PITWALL_...}` environment variables, and a failed call never shows the filled-in URL.
- **For brain authors: dependent and read-only rows.** A settings row can show only for one choice of another row (`showWhen`), show a value it can't change (`readOnly` with `setIn`), use a dropdown (`dropdown`) and explain each choice (`choiceHelp`). See `docs/state-schema.md`.
- **Text boxes on Settings take what they say.** A web address or a comment with spaces is no longer refused by the page's own check, and text boxes are wide enough to read.
- **AGENTS.md** says how to think a Pitwall feature through before building it.

## 2.9.1 (2026-12-10)

- **Dragging works in the desktop app.** The app's file-drop handler took every drag on Windows, so Up next rows could not be dragged there. It is off now; the page handles drags itself.
- **A typed position moves the row at once.** Picks that are waiting (Won't start) now move on the page right away too, not only at the next refresh.

## 2.9.0 (2026-12-10)

- **Reorder long Up next lists in one move.** Drag one of your picks onto another (a line shows where it lands), or type its new position in the box on its row and press Enter. The arrows stay for one-step moves. Builds and reviews both have it, and on a phone the position box does the job.

## 2.8.0 (2026-12-10)

- **CI that didn't run gets started.** When a PR's latest commit has no CI check, the builder starts CI by itself, once per commit, and moves the PR on when the checks pass. Settings > CI that didn't run picks how: post a comment (for example `/check`, `/retest` or `jenkins rebuild`), re-run the commit's GitHub Actions runs, or call a URL. It is off until you pick one. If CI still hasn't started, the wait line says the CI server may be down.
- **Waiting rows link what they wait on.** "PR 2338" or "issue 2677" in an Up next reason is now a link.
- **Settings read what really runs.** A review model is the most a review may use; code reviews never go below Opus, and the help line says which model each kind of review runs on.
- **Settings text boxes take a comment or a web address.** A brain setting with `textKind: "phrase"` takes one line with spaces, and `textKind: "url"` a web address of up to 400 characters (`docs/state-schema.md`, Settings).

## 2.7.0 (2026-12-09)

- **Where it went.** The Accounts and limits page answers "this account is at 70%: what took it?". For every account and provider the brain reports (Claude accounts, Codex, OpenRouter) and each window (5 hours, week), a bar splits the reading by kind of job, and the PRs and issues are ranked by how much they used, with percent and dollars. Your own sessions and anything not logged show as Other, and the parts always add up to the reading.
- **New brain call `usage --json`.** It is asked only while the page is open, at most once a minute, and never slows the main state read. See "Where it went" in `docs/state-schema.md`; a brain without it simply shows no card.

## 2.6.1 (2026-12-09)

- **Do next really goes next.** A PR you pick with Do next now starts in the next free review slot even while it waits out earlier failed runs. Before, the starter reviewer kept it waiting for its retry time or a new push.

## 2.6.0 (2026-12-09)

- **Any agent, not just Claude or Codex.** The Fix buttons come from the brain: each agent it offers (Claude Code, Codex, Gemini CLI, Aider, your own script) gets its own button, and the page asks the question the brain sends before starting it. The `handoff` verb accepts any agent name the brain defines.
- **Pitwall no longer gets stuck on Setup.** On a busy PC the first state read could run past its time limit; the panel took the stopped read for "the brain can't start" and showed Setup. A slow read now keeps the panel, and once the brain answers the page leaves Setup by itself (also after the app reopens).

## 2.5.1 (2026-12-09)

- **Open the pack shows all of it.** A hand-off pack opens whole (up to 600 lines), from the card at the top, and a Codex run that stopped without a report shows its own log.

## 2.5.0 (2026-12-09)

- **Hand a problem to a model.** Every "Needs you" card can get **Fix with Claude**, **Fix with Codex** and **Copy context**. The brain packs the card with its log lines, the code it comes from, the related settings and ground rules (back up first, never post without asking, log every change). Claude opens as a session you can watch on the PC or the phone; Codex works in the background. The card then says when it was sent, with the pack and the session one click away, and Activity records it.
- **Pick the main Fix button** in Settings > Hand-offs. Settings now support a choice row (`type: "choice"`).
- **Copy works on the phone.** Where the browser has no clipboard access (plain http), the text opens selected and is copied from there.
- Fixed: a text setting briefly showed as empty right after you changed it.

## 2.4.1 (2026-12-09)

- **Smaller, current desktop app.** The tray app talks to the panel with ureq 3 and no TLS stack (it only calls `127.0.0.1`), on the latest Tauri CLI, Tauri build and window-state plugin. Release builds use tauri-action v1, checkout v7 and setup-node v7.
- **Dependabot** now opens at most one grouped pull request per ecosystem a week, with major Rust updates kept apart.

## 2.4.0 (2026-12-09)

- **Quick colour switch.** A button under the page list goes Dark, Light, Match system in one click, and remembers the choice. The browser bar colour now matches the theme on load and follows the system when Match system is on.
- **Open-source housekeeping.** Contributing guide, code of conduct, security policy with private reporting, issue and pull request templates, code owners, Dependabot, and this changelog. `main` now only changes through pull requests that pass Check.
- **README.** Badges, install steps for the desktop app, and links to the new guides.

## 2.3.0 (2026-12-09)

- **How it works, in pictures.** The round from issue to merge with the lit step moving through it, who talks to whom, and one card per part: what it does, when it acts, which switch controls it. The "?" next to each heading jumps to its card.
- **Settings you can scan.** A summary of switches on and settings changed, one card per group, two-line On and Off texts, rare settings under More settings, a Reset per setting and **Reset all to defaults** that asks first.
- **Easier to read.** Bigger text, a light theme and Match system (Settings > Look), every colour pair checked against WCAG AA in both themes.
- **For brain authors.** A `defaults` verb and catalog fields `group`, `on`, `off` and `advanced` (see [docs/state-schema.md](docs/state-schema.md)).
- Also: a starter PR reviewer with lanes and delta re-reviews, the combined builder and reviewer brain, a GitHub rate-limit pause in every starter part, one Build queue on the Builder page, decision notes on rows you have to decide, one server with HTTPS for the phone, and job results such as "timed out" read correctly.

## 2.2.0 (2026-12-07)

First public release with installers.

- **Desktop app** for Windows, macOS and Linux: tray icon with a status dot, notifications, start at login, and it starts the bundled server when none is running.
- **Panel:** Needs you counts only what needs you, a not-live banner, a confirm before stopping a review, 44 px phone targets, readable charts and home-screen app tags.
- **Server:** runs on a fresh machine and on macOS and Linux, blocks framing, serves the home-screen icons and pushes only changes.
- **Builder:** a Setup page (tool checks, project form, dry run, turn on), issue sync with an Okay step before any comment, trusted authors only, and no second job in one checkout.
- **Core:** a generic usage meter and model router.


### PR follow-up and review-base health

Open PRs have their own read-only view, separate from the issue queue. Review and CI hints do not certify merge readiness. Review-base recovery can show as waiting for a retry rather than two identical active failure cards.
