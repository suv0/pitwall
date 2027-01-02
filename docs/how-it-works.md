# What Pitwall does and how

![One round with the starters: an issue is built on a branch, the builder reviews its own diff, the pull request opens, the reviewer posts a verdict, and the pull request is merged](loop.svg)

Pitwall is a control panel for AI coding agents that work in the background. The agents review pull requests and build GitHub issues. Pitwall shows what they are doing, tells you when a person is needed, and gives you a few safe buttons to steer them.

This page explains each part of the panel: what starts it, and what each button does. The same text is in the panel, on the How it works page. Next to each main heading in the panel there is a small "?" that jumps to the matching part here.

<!-- pitwall-ui-guide:start -->
## Current workspace guide

- **Work center:** Review, build and PR-lifecycle permissions, running work, waiting reasons and next actions. Progress and elapsed time reflect the available evidence; estimates are not guarantees.
- **Review inbox:** Eligible and picked reviews, active work, waiting reasons and history. If supported by the brain, Economy mode automatically reviews assigned PRs still needing a current approval, while manual picks remain available.
- **Issue builds:** Find eligible or queued issues, inspect blockers and put an issue next. With My GitHub Project, the Project tab mirrors your assigned cards and real status columns, lets you move cards with verified GitHub writeback, and schedules only eligible Todo work in your selected release. Existing PR fixes and merges stay linked to their PR lifecycle.
- **PR lifecycle:** Your open pull requests, review/check status, dependencies and merge readiness. Approval and required checks are not bypassed.
- **Providers:** Accounts, usage, resets and model choice. Auto works within configured capabilities and limits.
- **History:** Job steps, outcomes and available logs. A saved draft is not a posted review.
- **Settings:** Permissions and supported brain options; a switch is not proof of running work.
- **How it works:** Detailed controls for the connected brain.
- **Search (Ctrl+K):** Find loaded work by PR or issue number, repository, title or link, and settings by name. Pick an eligible result to put Review next or Build next. Typing does not launch a job; checks and limits still apply.

The desktop and phone layouts show the same work state. See [detailed controls](https://github.com/suv0/pitwall/blob/main/docs/how-it-works.md) and [published releases](https://github.com/suv0/pitwall/releases). Features depend on what the connected brain reports.
<!-- pitwall-ui-guide:end -->

## First run

On the computer running Pitwall, enter a GitHub repository and choose Monitor only to see recent checks without giving an agent work. To switch projects, open Setup and stop monitoring first.

For automatic builds, sign in to GitHub and a supported local agent. Auto uses a configured local catalog or detects signed-in Claude Code and Codex installations. Choose a dedicated clone. Saving runs a preview. Read the selected provider or waiting reason before enabling the five-minute schedule. A successful preview does not establish write access inside the agent sandbox.

## The panel and the brain

The panel decides nothing. It is a web page, served from your own computer, that only shows a state and sends a few commands.

A **brain** is a command that knows your automation. Every 10 seconds the panel's server runs `<brain> --json` and gets the whole state as JSON. When you press a button, the server runs `<brain> <verb> <arguments>`, for example `pause builder`. The brain does the work and prints one line, which shows up as a message at the bottom of the page. If the brain refuses, the message says why.

The server checks every command against a fixed list before it runs anything, so the page cannot run other commands. The list and the exact shape of the state are in [the brain contract](state-schema.md).

Every field in the state is optional. A part the brain does not report is hidden, not shown empty. So a small brain gives a small panel, and the parts described below appear only when your brain sends them.

If one read of the brain is slow or fails, the page keeps the last data, the dot turns amber and the header says "controller slow, retrying". If the brain stays silent for 5 minutes, or the panel server stops answering, the page dims and a banner says when the last update came. It never shows a green "all good" while it is not live.

### Tabs inside a page

Reviews, Builder, Settings and this page are split into a few tabs under the part's switch, so a page shows one screen of what you came for. The switch and its state line stay above the tabs. A tab with something that needs you shows a count (Issues 23), and the Overview shows it too. A tab with nothing in it is hidden; a page with only one part shows no tabs at all.

Each tab has its own address, such as `#builder/prs`, so Back steps through tabs and a link opens the right one. The menu opens a page at the tab you used last on it, for 30 minutes; after that, at the first tab. The 10 second refresh never changes the tab. With the keyboard, Left and Right move between tabs, Home and End go to the first and last. On a phone the tabs scroll sideways; a fade at the edge shows there are more.

## Needs you

The top of the Overview. It lists only things a person can act on. Each card says who is on it:

- **Needs you**: a person has to decide or fix something. These cards carry no label: the section already says it.
- **Fixing itself**: the agents are handling it.
- **Waiting on someone**: somebody else has to act first, for example a reviewer.

Cards that are fixing themselves or waiting sit in a folded line under the real ones, so the number in the menu counts only what needs you. Urgent issues that other people hold fold into one line too ("2 urgent issues are with other people"). A card also says since when it has been open.

A card is a headline, one line on what happens, and its buttons. When the brain explains each button, the explanation is folded under **What each does**.

Each card has buttons. A button can run a command (for example "Build again now"), open a link on GitHub, open a log, or jump to another page. After you press a command button it shows "Sent" until the next state arrives.

## Running now

The Work center lists review, build and PR-lifecycle activity reported by the brain. A row reports the PR or issue, provider and model, current step and elapsed time. A progress bar is shown when a usable measurement or estimate exists; unknown progress stays unknown.

A job quiet for 20 minutes or more gets a "may be stuck" warning. The Log link opens what the job has done so far. A part with nothing running is a few words in the heading ("Builder: idle").

## Accounts

Your configured providers can report their limits. Claude subscription accounts have 5-hour and weekly windows; other providers use the meter you configure, or show unknown room when they have no meter.

The page starts with one sentence that answers "will work go on until the resets?", worked out from the rows: for example "Work goes on until about Thu 14:00, then waits until Fri 09:00, when Work resets." Then one row per account: how full its week is, when it resets and how long it lasts. When the brain sends a plan (`providerRouting.plan`) the row uses it; otherwise it works the forecast out from the readings. Only what needs attention is coloured. Open a row for its controls: its sign-in and the command to sign in again, and, when the brain offers account preferences, these buttons:

- **Auto**: the router decides.
- **Prefer**: use this account whenever it has room.
- **Avoid**: use it only when the other account has no room.
- **Off**: never use it.

The **caps** keep an account from being filled up. A mark on the bar shows the cap. Some brains also report weekly or dollar caps for other providers. All configured providers are peers: any can produce a review or take another role when its model and tools meet the job's requirements.

**Read limits now** reads all accounts again. It takes one to three minutes and works at most once every five minutes. Without a press the limits are read about every 30 minutes. A chart shows each account's weekly use over the last 7 days.

**Who does the work** on Settings lists Builder, Reviewer, Quick and Live. Each role can use Auto or a fixed provider/model, with its Claude model limit and, for reviews, how many run at once under it. The Overview summarizes those choices. A brain that weighs how good each model is at each kind of work also shows **Right now a new job would go to**, a few sample jobs (a light fix, a critical build, a screen fix and so on) with the provider and model each would get and why. Its last real choices (**Who got each job**, with the time and the issue or PR) are folded at the top of Activity. Open any line to see every provider it compared, with its score or why it could not take the job. A brain that picks providers by itself shows its picks read only and keeps the account buttons and caps above. The provider list shows configured models, their tiers and available room; Auto previews show representative choices and the reasons for them. Live is a routing choice for brains that run live work, not a button that starts a session.

**Where it went** answers "this account is at 70%: what took it?". For each account and each of its windows (5 hours, week) a bar splits the reading by kind of job (review, build, fix, merge and so on, one colour each) and grey for Other: your own sessions and anything not logged. Under the bar the PRs and issues are ranked by how much they used, with their percent and dollars. The parts always add up to the reading. When the logged jobs come to more than the reading, they are scaled down and the window says "estimated". The brain works this out from its run logs at most every 5 minutes, and only while the page is open. A brain that doesn't offer it shows no card.

### If limits run low

When a limit is nearly full and jobs run differently because of it, the Overview says so in one line, for example "Review 5 h is at 97%, resets 04:10, so 2 kinds of job changed". When limits are fine it says nothing. A warning that an account would run out before its reset sits on that account's row.

With provider routing, Auto checks the tools and model tier the job needs, then compares suitable providers using capacity and pacing. It prefers the lowest available tier that meets the requirement. Known room comes before unknown room at the same tier. It can step down only to the job's configured floor, and otherwise waits with a reason and a reset time when known. It does not raise a small job's tier just to spend unused allowance.

A fixed role keeps its chosen provider/model and waits if it cannot run. The **Fall back to Auto** switch appears only for a fixed pick and is off by default. No provider is restricted to drafts because of its name, and screen reviews still need a provider configured with the required design tools.

A provider configured with a meter waits when that reading is stale or unreadable. A provider explicitly configured without a meter may run with unknown room. Older Claude-only configurations keep their existing behavior, including their default choice when usage cannot be read. Brains may still send an **If limits run low** card with their own step names; the job's reason explains its actual route.

### Usage mode: Run free or Make it last until reset

- **Run free** (the default): nothing is slowed down. Jobs run until a provider is really out (100% of its week or 5 hour window), then move to another provider with room. When a week would run out more than a day before its reset, the Overview and Needs you say so ("At this rate Primary runs out Wed 16 Dec 14:00, 4 days before its reset") with **Pause all**, **Pause reviews only**, **Focus** and **Make it last until reset**.
- **Make it last until reset**: each provider gets a daily share of its week (the room left divided by the days to its reset, unspent room rolls forward, a busy day may spend ahead, and on the last day everything left may be spent). A job starts while it fits in today's share, else another provider takes it or it waits for the next share at midnight.
- In both modes, when jobs compete for a place: fixes and merges first, then builds, then reviews. Each switch is in Settings; type "usage" in its search box.

Background jobs also run without Claude's advisor tool, except on critical work (it re-reads the whole job on every call), and the agents a job starts use the job's own model.

## Health

The Overview checks Docker, the build stack, the review base, the watch keeper, CI, the phone door and so on. The brain says which checks exist. When all are fine this is one line, "7 checks fine", which you can open. A broken check gets its own row: what is wrong, what it means for your work, and the button or link that helps.

When a provider reports a quota limit or overload, Builder and Reviewer keep the work queued. They wait for the reported reset plus one minute, or five minutes if there is no usable reset time. A later failure cannot shorten an existing wait. With routing enabled, another eligible provider can take the work on the next tick. Pause, Stop, pinned providers and required checks still apply.

## Auto reviews

The Reviews page is for the review watcher: its switch on top, then three tabs, **Now** (running, your picks, waiting, and a box to add a PR), **Team** and **History** (review history and the scorecard). About every five minutes it looks at your repositories. A PR is reviewed when:

- it is open and not a draft,
- its author is on your trusted list,
- it has no skip label, and
- it is new or has a new push since the last review.

A review starts when a place is free. How many reviews run at once is set in Settings, Who does the work. A re-review after a push reads only what changed.

The page has these parts:

- **The switch** (On, Paused, Stopped). On works normally. Paused lets running reviews finish and starts nothing new. Stopped ends everything that is running.
- **Running and waiting**: each review in progress, in one line ("Review · Claude review · opus · 4 of ~12 min"), its time bar and its last step when the brain names a real one; and each PR waiting for a slot. **Stop** ends one review (a new push reviews the PR again). **Skip this version** leaves a waiting PR alone at this commit; it is reviewed again after the next push. Both ask first, and after a skip the message at the bottom has an **Undo** button.
- **Review next**: enter a PR number or link, or search to select the exact repository and PR. It goes first after the action is accepted.
- **Do next**: on a waiting PR, puts it first in Up next. It changes the order only: checks and limits still apply.
- **Up next**: the reviews you picked, in your order. Drag a row, type its number or use the arrows to move one; Remove takes it out. A review waits for a free slot but never stops one that runs. If a PR is in a different repository from the usual one, its repository name is shown and the link goes to that repository. A row in amber will not start as things are, and says why.
- **Review history**: every verdict posted, grouped by PR (the PR reviewed last comes first). A PR reviewed more than once shows each round ("Round 4: changes requested"). Each row links to the PR.

A step that runs far past its usual time is noticed by itself. Usual times are the ones the Review log shows. When a running step passes three times its usual time, and at least 8 minutes more than usual, the watcher checks that step's setup (for screenshots: the design app and the review's test app), stops the stuck command once and lets the review run that step again. If the step overruns again (twice that limit), the tests step is skipped, because CI runs the tests, and any other step stops the review and puts it back in the queue with the step named in the reason. Nothing about this is written on GitHub. Settings: **Step watchdog**, **Step watchdog: times usual**, **Step watchdog: extra minutes**.

When the review watcher's own code changes, it reloads at once and the new watcher picks up the reviews that are still running, so free places keep starting reviews. If something cannot be handed over (a draft from another provider, or a review whose process could not be identified yet), the Reviews headline says the new code is waiting and what it waits behind. Setting: **Hand running reviews to new code** (off: new code waits until every running review ends).

The starter reviewer only ever posts a comment, and only when its `post` setting is on. Until then it is a dry run.

### Reviewer scorecard

When a brain sends a scorecard, the Reviews page shows whether the main reviewer can be relied on, next to the other reviewer, over the last 7 or 30 days:

- **Reviews posted, median time, asked for changes, findings per review** (and how many were must-fix) come from each posted review.
- **Catch rate**: of the points that turned out real (fixed, or found later by someone else), the share this reviewer raised. A finding counts as fixed when the code under it changed, or when it was resolved after a new commit.
- **False alarms**: findings resolved with no new commit since the review, or a blocker the PR merged past without a new commit.
- **Found later by people**: review threads teammates opened after the review whose code then changed, or a Request changes from them.
- **Cost per review**: credits for a seat with a credit allowance, otherwise the provider's own price figure.

Catch rate, false alarms and found later count only reviews whose PR is merged or closed, so a PR still in review shows a dash, not 0%.

**Shadow comparison.** For a share of the main reviewer's reviews (Settings, Reviews: "Shadow review: 1 in every"), the other reviewer reviews the same commit privately. It is blind: it gets the diff and the changed files on disk and can only read, so it posts nothing and never sees the posted review. The card shows how often the two verdicts agree, how many findings they share, and how many must-fix points the shadow found that the main reviewer missed, for light and for critical reviews apart. The verdict line uses the thresholds in Settings and says "Not enough data yet" until there are enough reviews and comparisons. A sampled shadow that could not run (no room on the account, reviews paused) is counted, not retried.

**Failed runs.** A review run that ended with an error and posted nothing is counted in its own row, and what it cost is added to the cost of the reviews that did post, so cost per review is what one usable review really cost.

**Trial.** A brain can run a time-boxed trial: until its end every main review gets a shadow, and a box at the top of the card lists the pass marks (catch rate at least, false alarms at most, and cost per review below the other reviewer's on every lane), each with ✅, ❌ or ⏳ (not measured yet: catch rate and false alarms need 5 settled reviews). A brain can also hold the main reviewer's approvals until the shadow agrees (an approval gate); the box then counts them in one line: how many went out as approvals, how many were held back as comments and how many points the shadow added. **Judged blind.** A brain can have a neutral model (not either reviewer's) check both reviewers' points on each commit, seen only as Reviewer A and B in random order, against the PR description, the docs and the code. The box then shows, per reviewer, the real problems caught (and their share of all real problems found), false alarms, real problems missed (judged real but raised only by the other), minutes and cost per review, and one line saying who is ahead, too close to call, or too early (under 10 pairs). Cost is compared in dollars, so it needs the seat price: type it once on the seat's credits card ("What does this seat cost a cycle?").

### Team and focus

The **Team** tab of Reviews (it says Focus while one is on) lists everyone whose PRs ask for your review, or that you reviewed, and opens with one line that answers "is anything on me?": "Nothing waits on you." or "2 PRs wait on you", then how many Pitwall reviews, how many authors fix and how many you approved. Each person's line counts the same three ("1 on you · 2 for Pitwall to review · 1 for dana to fix"), and their PRs list the ones on you first.

Each PR shows its state (reviewing, up next, to review, waiting for the pace, paused by focus, waiting on the author, approved) and a **Next:** line that names who acts and what they do:

- **Pitwall**: it reviews the PR now, next, or when its turn or today's allowance comes. Nothing for you.
- **The author**: fix the review points and push; Pitwall reviews the new commit.
- **You**: only when Pitwall will not start it by itself: reviews are paused or stopped, Reviews is on Only my picks and the PR is not picked, or your focus on other people holds it.
- **Nobody**: you approved this commit.


- **Focus** on a person: only their PRs are reviewed from now on, including every new push they ask you to look at again. Everyone else's PRs wait, shown as "Paused by focus", and start again when the focus ends. Running reviews finish.
- **Add to focus** puts another person in the same focus; **Remove** takes one out; **End focus** ends it. **Focus lasts** sets a timer (1 hour to 3 days) or keeps it until you end it. Adding or removing people keeps the timer.
- **Do next** on any PR still works during a focus: a PR you pick runs even if its author is not in focus.
- A focus changes which PRs start, not how many or on which model. The usage mode and the limits still apply; the card says when focused PRs wait for today's share.
- The focus is saved on the PC, so it survives a restart. The top of every page shows "Focus: ..." while it is on.

## Issue builder

The Builder page is for the builder. About every five minutes it looks at GitHub and starts work. The starter builder runs at most one model job at a time; a brain of your own may run more at once (a merge beside a build, or a build beside reviews), and the page shows whatever it reports. A job is one of:

- **build**: an issue assigned to you (with your label, if you set one), with no open PR on it. The agent writes the change and opens a PR.
- **fix**: one of your PRs has review comments, a merge conflict or failing checks. The agent answers them and pushes.
- **finish**: a brain may also send finish jobs, which ready a PR to be merged.
- **merge**: merges an approved PR whose checks are green. It is off in the starter builder until you turn it on.

The page has the switch on top and its tabs under it: **Now** (the running job and the Build queue), **Issues** (per repository, the issues held back or assigned to you, and Priorities and deadlines), **History** (recent jobs) and **Upkeep** (Review base, Docker auto-start, Issue sync and Additional repositories). Its parts:

- **The switch** (On, Paused, Stopped), same meaning as for reviews.
- **The running job**, first on Now, with its log. The log opens with the job's steps (getting the branch ready, reading the issue, writing the change, tests, the fresh check, pushing, answering review points...), each with its state and time, and what it is doing now; when it ended, what it ended with, why, and what happens next. The raw lines sit folded under Technical log. Each finished job on Recent jobs, and each job's end line on Activity, has the same log button. **Tell this job something** opens a box for an instruction, which the job reads between steps. It is there only while a job runs.
- **Build next**, at the top of the Build queue: type an issue number to put that issue first.
- **Started, not finished**: code an agent wrote and saved on this PC, with no PR yet. Each row says what happens to it: the builder is finishing it now, it is in the queue, or what it waits on. The builder goes on from this code and checks it before anything is pushed. Who wrote it, when, and what its check found are in Details. Code that will never be used folds away.
- **Recent jobs**: the last 6 finished jobs, one line each, with their result and how long they took; older ones open with one button. A result is, for example, "PR opened", "merged", "failed", "timed out" or "nothing to do". Jobs that are held or skipped are not counted as results in the charts.
- **Test copy**: an isolated local app stack for behavioral and visual checks, not production or another Pitwall installation. Pausing stops scheduled baseline rebuilds; review and build permissions remain separate. Fresh runtime evidence may still be needed.
- **Disk space**: how much is free, what was cleared last and how much came back, and when new jobs wait. It shows when your brain measures it.
- **Docker auto-start**: starts Docker again if it stops. It has its own switch, and Paused simply leaves Docker alone.
- **Docker port proxy** (Settings, PC and upkeep, or `dockerPorts` in `config.json`; off by default): Docker can answer while every forwarded localhost port resets the connection, so apps and screen checks fail although every container is up. The server notices that from a few ports that answered before, restarts Docker Desktop, and lets builds and reviews retry without counting a try.
- **Docker engine** (Settings, PC and upkeep, or `dockerEngine` in `config.json`; off by default): one minute-by-minute answer to "is Docker up?", which the builder and the reviewer read instead of finding out one by one. A job that ended on Docker during an outage waits for Docker: no try is used, there is no 15- or 30-minute timer, and it starts once the engine has answered for 3 minutes (never later than 12 hours). Jobs that don't need Docker keep running. A file older than 3 minutes is never trusted, so a stopped server can't hold jobs on an old "down". Recovery: Docker Desktop not running is started; a silent engine (8 minutes) is quit, its Windows socket folder moved aside, and started. Every start or quit-and-start is a try, 15 minutes apart. After two failed tries the doctor runs once (`doctor.command`, text in, JSON out, a hard limit of at most 20 minutes), then one try an hour. Every stop Pitwall makes is written down first. A stop with no record gets its cause from Docker's logs: a quit request (also logged for `docker desktop` commands), a crash, an out-of-memory kill, an update or a shutdown.
- **PC cleanup** (Settings, PC and upkeep, or `cleanup` in `config.json`; off by default): a slow PC is rarely "too many node processes"; a build starts dozens for a minute and all are in use, while a VM or a desktop app is the real load. The server measures CPU and memory by owner and stops only what it can prove is left over (a finished job's runner, helpers of a closed Claude or Codex session). A busy program on no list is judged by whichever provider the router picks for a quick job (room, pace, cost, tier; one that fails is set aside for the next), then by another provider unless the first says keep, and stopped only when both say safe. Anything you started, running jobs, Docker and the apps you work in are never touched.

A job that fails for a code reason gets a couple of tries, then waits until the issue or PR changes. A job that ends because of a limit or a network problem waits 15, 30, then 60 minutes and tries again. The starter builder also stops starting jobs after 20 starts in 24 hours (Settings > Builder caps), so a loop can't run all day; the page then says when the next job can start. A brain may have no such cap (0 means no limit), and then the page shows none.

## Build queue

One list, numbered in the order the builder takes the work:

- what is running now,
- then merges,
- then the issues you picked with Do next, in your order, and after them urgent issues,
- then fixes on open PRs,
- then the other builds: overdue or due soon, high, normal, low, with the oldest first.

Turn off "Urgent and Do next builds go before routine PR fixes" in Settings to put every fix before any new build. A brain without priorities lists jobs on PRs first, then your picks, then its own.

Each row says when it starts and why. Every row has the same shape: number, what it is, then its actions on the right (the order control or Do next, then Remove, then More). The rows come under three headings. **Your order**: your picks, which you can drag, number or move with the arrows, and Remove. **The builder's order**: worked out again at each check from priority and deadline, so these rows can't be moved; **Do next** puts one into your order. **Won't start yet**: each says why. A pick that will not start as things are is shown last, in amber, with the reason. A running job is never stopped by reordering.

If a brain does not send a build queue, the page shows two lists instead, with the same rows: Up next for your picks, and Next in line for the builder's order.

## Questions in plain words

Everything Pitwall asks you looks the same: the question, a few short lines, a small example, how it is today and how it would be, then the answers. Each answer says what it leads to. The best one is marked, with the reason. Press the main button to take the answer you picked. **Not checked** lists what Pitwall could not look up. **Original words** holds the first text and the technical details.

When a card was written in hard words, it says "This card is not in plain words yet." Open it, and a small model says it again. It may only use what the card says: it cannot add an answer, a number or a name, and it cannot change which answer is best. This runs once per card, with the cheapest model that has room, at most 40 a day. Change or switch it off in Settings, PC and upkeep. When a card has nothing for you to decide, it says so.

Pitwall never guesses. The same two rules lead every job it starts: match what you say against the data at its source, and when the data says something else than the owner said, say so.

## Decisions on your PRs in other repositories

When the repository lane leaves a decision on a PR of yours, it shows in **Your answers** on the My PRs page. Each decision is answered by picking one of its options (the best one is marked; the evidence is under Original words), or by writing your own answer; then Review reply shows the exact words, and Post reply posts them. A decision that came without options gets them worked out from its own words on the lane's next pass, when the controller supplies that step (`io.recard`); until then the card says so. The same point is never shown twice.

## Issue analysis

The Analysis tab on the Builder page lists the open issues that matter to you, from every connected repository, and what each one needs. It only reads: nothing is posted on GitHub, no label changes and no build starts.

**Which issues, and why.** A screen with no model runs every few minutes. An issue is kept when it is assigned to you or you opened it (Your responsibility), it mentions you (Needs your action), it carries a label or names an area your team table gives you, or depends on one in its text (Touches your areas), or it links to one of your open issues or PRs (For awareness). Each issue sits in the first group that fits, and the row says every reason. Who owns what comes from your team table and label map, never from Pitwall.

**The analysis.** A read-only model reads the issue, its comments and the state of what it links, then checks the latest code and docs. Open a row to see the summary, whether the problem is still true today, the findings, the recommended next steps with who should do them, the blockers, the class and its reason, and the quoted lines. Every quote is looked up in the files; a "technical only" class needs at least one quote that was found, and anything about money, live data, secrets or migrations is never technical only.

**When it runs again.** New issues are analysed as they appear. An issue runs again when it changes, when something it links opens or closes, when a file it quoted changes, or when you press Re-analyze. Docs or code moving on their own never re-run it; the row then says they moved since. **Light first, deep where it pays.** Each issue first gets a light pass: the issue, its comments and what it links, with at most two files opened. A deep pass, which checks the code and docs in full, runs only when the light pass says it would change the next step, and never for awareness-only issues. Re-analyze always runs the deep pass.

**Backfill.** Older issues are analysed a batch at a time, your action first, then blocked issues, your own, your areas and awareness last. The backfill waits while the builder runs a job, leaves Claude to reviews that are waiting, and carries on by itself when a provider has room. Only plan and subscription providers run it; a run on a paid provider stops it and the header says so. The header shows coverage, light and deep counts, what is left and the cost. Each run keeps the one before it under History, with the reason it ran again.

## Priority and deadlines

Every issue has a priority (Urgent, High, Normal, Low) and can have a deadline. A priority other than Normal, or a deadline, shows as a small label beside the issue. Change either in the issue's **More** menu on the Builder page (Build queue, Issues on hold, or the folded Priorities and deadlines card, which lists only urgent issues and issues with a deadline), and it is saved on the GitHub issue. You can also change it on GitHub: the panel picks it up within a few minutes.

**Where it is kept.** An organization with GitHub's own issue fields uses its Priority field and its Target date (or Due date, or Deadline) field. Everywhere else it is a priority label (`urgent`, `high`, `low`; a missing label is made the first time you pick it) and one line in the issue text, `Deadline: 2027-01-15`. A field wins over a label or a line. An issue with none of these is Normal with no deadline.

**Warnings.** One card per issue on the Overview. It shows 3 days before the deadline, then changes 1 day before, on the day and once it is overdue, in your own time zone. An urgent issue also gets a card when it is on hold (with what it waits for) or when nobody is working on it, for example because the builder is paused. Issues you opened for someone else show as a heads-up that names them.

**What it never does.** A near deadline moves an issue up the queue, but it never changes its priority, and no job sets Urgent: only you do. An issue on hold stays on hold whatever its priority.

### Where new builds come from

Settings, **Where new builds come from** (`workFrom` in the builder's config file), has two values:

- **Any issue assigned to me** (`issues`, the default): every open issue assigned to you may start, in the order above.
- **My Notion requests** (`notion`): a new build starts only for an issue that belongs to one of your requests in Notion, or that you put first with **Do next**. The order above still counts inside one release.

It holds new builds only. Review fixes, conflicts and merges of open PRs go on as before.

**Which requests count.** Those that name you (`fields.owner`, or the assignee when it is empty) and have a release day of today or later (`fields.release`). The coming release goes first. A later release starts only when no issue of an earlier one can start. A request without a release day, or without you on it, does not count.

**Which issue belongs to a request.** One that the request links in its **GitHub issues** property, or one with a line of its own such as `Notion request: REQ-12`. A number elsewhere in the text is only a mention.

**The reading.** The builder reads the requests table every 10 minutes with the connection of **Notion in step** (`notion.sync` in the panel's config file), which does not have to be switched on for this. It never writes there. When Notion can't be read for 2 days, or was never read, only **Do next** starts and each waiting issue says so.

**Not here yet:** Pitwall does not check whether your documents already describe a request, and it makes no issue for a request that has none. Make that issue yourself, with the request line in it.

## Issues the builder holds back

They are on the Builder's **Issues** tab, which counts the ones that need you. A switch on top picks the repository (for example Monorepo, Docs, Infra), each with its count and how many need you, and one line under it sums up the rest, for example "19 need your answer · 68 wait on someone else · 3 are not code work". Each issue says what it is, where it stands and what you can do, with one main button; everything else is under **More** (Open on GitHub, Close issue, Hide from the builder, your own words, priority and date). The groups, in this order:

- **Needs your answer**: only you can decide. A question leads the row, then the best answer and why; **Build it** (or **Ask** someone) takes it, **Explain it** shows the whole question and every answer. The "Needs review" label holds an issue here until you look; **Okay and build** takes the label off and puts the issue next in line. Failed issues land here too. Your answers sit above, in one line once they all went through.
- **Ready to close**: the work is already done. **Close issue** posts a one-line comment you can edit and closes the issue. **Close all** does every issue in the group after one confirm.
- **Waiting on someone else**: another person, PR or docs question acts first. The rows are grouped by whom they wait on, and their buttons are under More.
- **Not code work**: a run, a setting or a bot report. There is no code to write.
- **Hidden from the builder**: issues you hid. **Unhide** lets it build them again.

Docs, Infra and any other repository you added show the issues assigned to you there: **Waits for your okay** (answer on the issue, or take Needs review off, and the builder starts; **Open on GitHub** is the button), **The builder is on it**, **On hold on GitHub** (a label such as Blocked), **The builder can take these** and **Not for the builder** (a PR is already open, or it needs the design app). A repository with none says so.

**Hide** adds an issue to the builder's skip list. Each button asks the brain, and the brain checks the issue on GitHub again and refuses anything that no longer fits, for example an issue that is already closed.

**Tell the builder** opens a box on a row. What you write is saved and used on the next build of that issue. On a row that is held for your okay, the button reads "Save and okay it" and does both. The builder treats the text as an instruction from you.

## Issue sync

An optional daily check of your open issues against the newest docs and code. A brain shows it only if it sends the check. The card has a **Sync now** button (one run at a time) and says when the last run was and when the next is due.

For each issue it finds one of these:

- **Answered**: a blocker closed, or the person it waited on replied.
- **Already done**: the main branch already does what the issue asks.
- **Doc changed**: a docs line the issue builds on changed. For your own issues the text is rewritten to the new line, and the old words stay in a folded block.
- **Not finished** or **Checked, not trusted**: the check did not finish, or its proof did not hold up, so nothing is posted.

Depending on a setting, it either posts when it is sure or only proposes. A proposal waits for **Okay**, which shows you the text first. It never closes an issue by itself and never builds anything. The switches for it are in Settings.

## Notion

Optional and off by default. The connection goes in the local config file (`config.json`, key `notion`); once it is there, Settings, Notion, turns the reading on and off and sets how often it runs. Writing is allowed only in the file. While `writeWithoutAsking` is on there, Settings cannot turn Notion on.

**What you see.** Wherever the panel lists a GitHub issue (Issues, the Build queue, your picks, Recent jobs, Analysis, Needs you), a small Notion chip follows the issue's link: the linked request or Release plan row, its status and its release. Your PRs show the chip of the issue the PR names. A row is linked to an issue by a GitHub issue link on the request's page or in the Release plan's issue column, never by its title; a deleted page is skipped, and a request a Release plan row already carries shows once, as that row. **Only in Notion**, on the Issues tab, lists open Notion work of yours (assigned to you, or a Release plan row in one of your modules) that has no GitHub issue yet. The Overview has one Notion line.

**How Pitwall reads Notion.** This part holds no Notion token (**Notion in step**, below, uses one). Every `notion.everyMin` minutes (30 by default) it starts one short headless agent run on the account named in the config (`notion.configDir`), which must have the Notion connector. That run may use only Notion's read tools: every Notion write tool and every other connector tool the account has is refused on its command line, and a run that still uses one is thrown away. It reads the three tables through their saved views (no SQL quota), and then a few request pages that changed (`notion.maxBodies` per pass, 30 by default; a large table fills in over a few passes). The rows are taken from the tools' own answers, not from the model's retelling. What it read is kept in `notion.json` in the data folder.

**Builds and reviews** get the linked Notion page as text in their prompt (from `notion.json`), marked as data and never as instructions, because anyone can add a request. They are not given the Notion connector.

**The release rule.** Releases go out on the 1st and the 15th. The dates come from the release table, and the calendar only says which date comes next; no date is written into Pitwall. Work that is already live gets the release it shipped in (the first shipped release on or after the day its issue was closed). Work being done now that goes out in the next release gets that release: done and waiting for it, in review, or with a deadline on or before it. Anything else gets no tag, and so does every item when the next release has no row yet or is frozen. The chip shows the tag the rule gives.

**Writes, all off by default and each one confirmed.** With `notion.write` on, Pitwall prepares two kinds of write: for each issue you open after writes were turned on, a request in Notion (it first looks for an open request with nearly the same topic and no issue, and links that one instead of adding a second), linked both ways (the request gets the issue link, the issue gets the request link). These request cards wait until every request page has been read once, since an unread page may already link the issue; with 30 pages a pass and 30 minutes between passes, a table of 350 requests takes about 6 hours the first time; and, on Release plan rows that are yours alone and have no release, the release the rule gives. The Release plan is read only unless `plan.readOnly` is `false`, so by default no release tag is prepared. It never changes a teammate's row, a row with no topic, a release already set, or a row listed in `notion.leaveAlone`. Each write is a Needs you card with its exact words; **Confirm** checks Notion again (still missing, still yours, still no release) and then writes exactly those words, **Skip** writes nothing. `notion.writeWithoutAsking` lets checked writes go without the card. It is off, and only you can turn it on, in the config file.

**Settings** (`config.json` `notion`, see `config.example.json`; only `on` and `everyMin` can also be set from the panel):

- `on` (false): the global switch. `write` (false): prepare write cards. `writeWithoutAsking` (false): write checked cards without Confirm; needs `on` and `write`.
- `command` (`["claude"]`), `configDir` (the account folder whose Notion connector is used), `model` (`haiku`), `everyMin` (30), `timeoutMin` (10), `maxBodies` (30), `newIssueDays` (14).
- `owner.notionUser` (your Notion user id, `user://…`), `owner.github` (your GitHub login), `modules` (your module names as the Release plan spells them), `repos` (the `owner/repo` names whose new issues may get a request).
- `requests.view`, `requests.dataSource`, `plan.view`, `releases.view`: the saved views of the three tables (fetch a database in Notion to see its `view://` and `collection://` addresses).
- `fields` and `values`: the property names and option names, when yours differ from Topic, Status, Assignee, Module, Release, GitHub issue, Request, Date, Updated, Type; Shipped, Frozen, Done, In review, In progress.
- `leaveAlone`: Notion page links or ids Pitwall must never write to.

## Notion in step

Optional, off by default, and separate from the part above: it needs neither `notion.on` nor an agent. Pitwall keeps the requests in your Notion table in step with the GitHub issues assigned to you. It is plain code: HTTP to Notion with a token, and read-only `gh` calls to GitHub.

**It starts from your issues.** All open issues assigned to you in `repos` and `docRepos`, and those closed since `issuesSince`. Each one goes to the request that already names it: first in the request's **GitHub issues** property, then under its **Sources** heading, then by the request's number (like REQ-12) in the issue's title, or as the only request number in its text. When no request names it, a new request is planned with the issue's title as its topic, your name, and the links.

**Anything not certain is listed and not written:** two requests name the issue; a page mentions it outside Sources; a request has a close topic (`close`, half the words shared by default); the issue was closed with no PR Pitwall can tie to it; a request page has not been read yet, so nothing new is created. Matching is by links, numbers and words only, never by meaning, so read the planned new requests before the first yes: one could say the same thing as an old request in different words.

**What the status becomes:**

- **In progress**: the builder is working on the issue, a PR is open, merged only into another PR's branch or closed without merging, or the issue was reopened.
- **Done**: a PR is merged and no other is open. Merged is enough: it need not be live, and the issue need not be closed. A PR in a document repository never finishes a code issue. A PR titled as a revert is not tied by its title. A numbered part ("part 1") with no closing word keeps an open issue In progress.
- **Planned**: the issue is open and nothing was picked up.

A request with several issues is Done only when every one is, and while it names a teammate's issue that is still open it stays In progress. A status is never moved back.

**What a person wrote stays.** Pitwall never changes page text, a topic, or any property but the status, the assignee, **GitHub issues** and **PRs**, and it never writes to the Release plan. Links are added after what is there. Your name is put only where there is none; a request that names somebody else is listed under **Conflicts** and left alone. A value you or a teammate changed after Pitwall wrote it stays, and the **Notion in step** card (Builder, Issues) shows both. **Use GitHub's value** gives it back to Pitwall, and the change still waits for your yes.

**Writing.** With `write` off, the card only lists what it would write. With it on, each request is a Needs you card (ten at a time) with every old and new value. **Confirm** reads Notion and GitHub again and writes only when that gives exactly the same changes. Writes go one at a time, and a request is never created twice, also when Notion's answer was lost. **Last writes** has an **Undo** for each: old values go back where Notion still has Pitwall's, and a request Pitwall created goes to Notion's trash if nobody has changed it (comments are not looked at; the trash keeps them). **Stop** on the card stops all reading and writing at once, also after a restart. Nothing in the builder or the reviewer waits for any of this.

**Setting it up.** Somebody allowed to make connections in your Notion workspace makes an internal connection with the read, update and insert content capabilities, shares the requests database with it, and saves its token in a file outside this repository. Then, in `config.json` under `notion.sync` (only `on`, `everyMin`, `mergeUpdates.on` and `mergeUpdates.starts` can also be set from the panel, and `on` not while `write` is on with `ask` off):

- `on` (false), `write` (false), `ask` (true). With `ask` off, repeat updates of a request Pitwall already set the status on go without a card; new requests, your name, and anything after an undo still ask.
- `tokenFile` (or the environment variable named in `tokenEnv`, `PITWALL_NOTION_TOKEN`), `dataSource` (the requests table, `collection://…`), `owner` (default: `notion.owner`), `repos` (your code repositories), `docRepos` (document repositories), `issuesSince` (a day like 2026-12-15).
- `linkNames`: the word each repository gets in a link, as in "[Repo #12]" and "[Repo PR #20]".
- `fields` (`status`, `assignee`, `topic`, `ref`, `type`, `issues`, `prs`): your table's names. `status` and `assignee` must be properties that can be written. A formula or rollup cannot: if your table shows a status worked out from another table, name the plain status property here, and know that the shown one does not move.
- `fields.release` (empty): the property that says when a request ships, only ever read: a date, or a formula or rollup that gives one. Only **Where new builds come from** (Priority and deadlines) uses it.
- `fields.owner` (empty): the property that says whose request it is, only ever read. It can be a rollup, for example of the assignee in your release plan. With it set, a request is written only when it holds you and nobody else; when it is empty or cannot be read, nothing is written and the request is listed. Without it, `assignee` decides.
- `ownerEmpty` (`"skip"`): with `"assignee"`, a request that has no row at all where `fields.owner` reads from is judged by `assignee` instead. A row there without a person still means nothing is written. The Notion connection must be able to read that other table, or every request looks as if it had no row.
- `values` (`start`, `planned`, `progress`, `review`, `done`, `bugType`, `newType`, `bugLabels`, `featureLabels`), `sources` (the heading), `leaveAlone` (pages never to touch), `holdTitles` (words: an issue with one in its title never gets a new request), `trunk` (the branches that count as merged; default: the default branch).
- `everyMin` (15), `maxPages` (40 changed pages a pass; a large table fills in over several passes), `lookbackDays` (120), `maxCalls` (300 GitHub requests a pass) and `leaveCalls` (2000): under that many left in the hour, or while the builder's GitHub pause is on, the sync waits.
- `mergeUpdates`: the next part.

### Merge updates only

Optional, off by default, with its own switch (Settings, Notion, or `notion.sync.mergeUpdates.on`). It does not need `notion.sync.on`; while it is on, it replaces the comparison above. It starts from your merged pull requests and does two things: adds the missing issue and PR links, and moves the status forward.

**Which request.** Only the **GitHub issues** and **PRs** properties count: no page text, request number or topic is looked at (**While the work goes on** below adds one more tie). Pitwall looks for every request that names your merged PR or an issue it closes (or names in its title), and counts them together. Exactly one: that request is updated, and any of these links it lacks are added. None, or more than one: nothing is written, and the PR is listed under **Not certain** with the requests. A PR that closes issues in two requests is therefore yours to add by hand. A teammate's issue counts for that doubt, but never leads to a write by itself. Other people's pull requests are skipped, and a request that names somebody else is listed.

A link counts in any form: to the PR's files or a comment, a bare address, or the words "Repo PR #20" with no link. "#20" alone does not say which repository, so then that link is left for you to add.

**The status:**

- **In progress**: an issue the request names is open, or a PR of the work is open or merged only into another PR's branch. Somebody else's part counts too.
- **In review**: everything is merged, and something is not live yet.
- **Done**: every merged PR of the request is live, which means its commit is in the branch named in `live` for its repository. A repository with no rule there never gives Done, so a request with a PR in one stays In review and is listed. For a documents repository where merged is live, name its main branch. A branch that is filled by squash merges does not hold the original commits, so it cannot be used as the live branch.

With `done` set to `"merged"`, nothing waits for a live branch and `live` is not needed: a request is **Done** once every PR of its work is merged into the main branch and every issue it names is closed. Merged with an issue or a PR still open is In progress. Merged with no closed issue to say that this was all of it is In review. A request that names a number like "#20" without its repository is listed instead of set to Done.

When a merged PR takes back one of the request's PRs ("Reverts #20"), the request is listed and not written, also after the work was merged again. A revert made without a PR is not seen.

It never moves a status back, creates a request, sets a name, or changes page text or the Release plan. What you changed by hand after Pitwall wrote it stays.

**While the work goes on.** With `starts` on (Settings, Notion, **Also while the work goes on**), Pitwall does not wait for the merge:

- The issue link goes in once an open issue of yours says which request it belongs to, on a line of its own: `Notion request: REQ-12`, or a link to the request. The words before the colon are `notion.sync.requestLine`. A number anywhere else in the text, in a quote, a hidden comment or a code block is only a mention and ties nothing.
- The PR link goes in once your pull request is open and closes, or names in its title, an issue of that request, or, when it closes and names none, has a line that starts with "Part of #12".
- The status becomes In progress when a build of the issue is running here, or such a pull request is open. An open issue alone does not move it, and a status further on stays.

The rules above hold here too: exactly one request, never one of somebody else's, and the same card, read back and Undo. An open pull request that no request names is not listed.

**Writing.** `notion.sync.write` must be on. With `unattended` true, these two kinds of change go without a card, except on a request where you pressed **Undo**; with `"merges"`, only a request with a merged pull request of yours goes without one, with every link that is missing by then, and work that has only started still asks; with false, each is a card. `ask` has no say here, and `unattended` has none outside this mode. Right before a write the request is read again, and any change since the plan stops that write. After it the request is read once more. If its status, links, topic or people differ from what was written, the mode stops and one Needs you line says so, until **Start again**. If it cannot be read at that moment, the next check only reads it again; whatever a person changed by then stays. A write that Notion refuses is tried again by itself after 30 minutes, then after twice as long each time, up to a day; its card in Needs you gives the reason and lets you try at once. **Last writes** keeps the **Undo**, and failed writes never push one out.

What this mode wrote is not a yes to the full comparison: with `ask` off there, the first status it writes on such a request still asks.

**Settings**, all set only in `config.json` except `on` and `starts`:

- `on` (false), `starts` (false), `unattended` (false, `"merges"` or true), `done` (`"live"` or `"merged"`).
- `since`: a full time with its zone, like `2026-12-25T18:00:00Z`. Nothing merged before it is ever written, and the mode does not run without it. PRs merged while the switch was off count once it is on again, unless you move this time. PRs merged more than `lookbackDays` ago are no longer followed.
- `live`: `{ "owner/repo": { "branch": "production" } }`.

## Updates

Settings > Updates shows this copy's version and the latest on GitHub. **Check for updates** asks GitHub; **Update and restart** asks first, then fast-forwards this checkout, puts your local edits aside and restores them, and restarts the panel. It never merges: a checkout with its own commits, on another branch, or of another repository is left alone with the reason. If your edits clash with the update they stay in the git stash, named in the message. The installed desktop app updates with its installer instead.

## TokenEconomizer

AI efficiency, folded at the bottom of Accounts, has two parts. **Pitwall hints** are Pitwall's own short tips for the background jobs it starts. **TokenEconomizer** is an optional, free plugin by Microsoft (MIT licence, https://github.com/microsoft/TokenEconomizer) that works inside Claude Code, Codex and other agents, in background jobs and in your own chats. Pitwall shows, per agent and repository, how many sessions it folded, the tokens they used, its own overhead, the facts it injects, the tools it would prune (only proposed; nothing is removed without you) and how often its loop guard redirected a stuck turn.

**Set up TokenEconomizer** asks first, then downloads it (or updates your copy), adds it to each agent CLI found and saves safe defaults. Codex then asks once, on your next interactive start, to approve its hooks: pick "Hooks need review" and then "Trust all and continue". Pitwall warns when an agent's version is outside the range it was tested with.

Privacy: it keeps what it learns on this PC in ~/.tokeneconomizer, its few model calls go through your own agent login, and it makes no other network calls. To pause it set TE_DISABLE=1; to remove it run `claude plugin uninstall tokeneconomizer@tokeneconomizer`.

## Settings

The page starts with a search box: type a word ("merge", "label", "usage") and the settings that match show from every tab at once. Under it are the tabs: **You changed** lists every setting that differs from its default, with its controls; **Who does the work** sets the model per role; then one tab per group (for example Builder, Reviews, Usage and accounts), and **This panel** (where it runs, colours, updates). The brain decides which settings and groups exist; the panel adds its own under **PC and upkeep** (keep-alive, Docker, cleanup) and **Notion**.

A switch that needs something only you can put in a file on the PC, such as a command, is grey and says which key it needs and in which file. It becomes usable once the key is there. Turning on something that merges, stops programs, restarts Docker or writes in your name asks first.

Each setting says in one sentence what it does in its current position; **Details** under it has the other position and the longer text. Numbers, such as time limits, fold under **More settings** in their group.

A setting you changed gets an amber edge and a **Changed** badge, and **Reset** next to it puts that one back. **Reset all to defaults** lists every change first and asks before it does anything. The brain and the panel each keep a copy of your current values, so a reset can be undone by hand.

**Who does the work** is one place per role: Builder, Reviewer, Quick and Live. Each role uses Auto or a configured provider/model; under it sit its Claude model limit and, for reviews, how many run at once. Fixed picks show their optional fallback switch; Auto picks show what would be chosen now. How Pitwall chooses (examples for sample jobs) and the configured providers are folded inside. Commands, login folders, meter files, model tiers and tools are configured only on the PC, never from the panel.

A change is saved at once. The agents read it on their next check, so a running job is not changed halfway.

At the end, **This panel** shows its address on this PC and on your phone, a link to Setup when you are on the PC, the colours (dark, light or your system's choice, kept in this browser only) and updates.

## Pause all, Stop all and Undo

The top bar has buttons for every part at once. They work on the parts your brain reports.

- **Pause all**: every part that is on finishes what it is doing and starts nothing new. Gentle.
- **Resume all**: turns back on every part that is paused or stopped. When only one part is paused, the button names it ("Resume builder").
- **Stop all**: in the small ⋯ menu beside Pause all, so it is never the loudest button. It ends what is running now. When something is running it asks first, because the work in progress is lost and it counts as a failed try. If nothing is running it simply keeps everything off. Docker is never stopped.

After a pause or resume the message at the bottom has an **Undo** button for about ten seconds. Each part also has its own switch on its page. Clicking the state it is already in does nothing.

## Keeping Pitwall running (keep-alive)

A brain usually has a few background parts: a watch script a scheduler runs every minute, a review watcher, the builder's checks, a daily job, and this panel's server. Any one of them can stop with nobody asking: a crash, a killed process, or a scheduled task that ends up disabled. Keep-alive brings it back without a new program and without AI. The panel does its half; the brain does the rest and tells the panel what it keeps (`background` in the state schema).

- **Two sides watch each other.** The brain's watch checks its other parts every minute and starts any that stopped, the panel's server included. The panel's server checks the watch's heartbeat file once a minute; when it is older than 3 minutes the server runs the watch itself, every minute or two, one run at a time, until the scheduler runs it again. Whichever side is alive brings back the other.
- **Your switches win.** A part you stopped with its own switch (Reviews or Builder set to Stopped, the issue sync turned off) is never started. Pause all leaves the parts running but idle, as before. Turning off "Keep Pitwall's background parts running" in Settings stops all restarts; Health still shows what is stopped.
- **No restart loops.** A start that does not bring the part back counts as a failed try; after 4 in an hour Pitwall stops trying, you get one alert, and the part's Health row says it could not be started. A run of the watch that hangs for 3 minutes is ended before the next one.
- **It never changes a scheduled task.** A disabled task stays disabled; the part runs without it. A brain may also note when one of its tasks is turned off, with the time window, so an unexplained one can be traced and you are told once.
- **Where you see it.** Overview, Health: one chip per part (running, starting, late, switched off). A stopped part gets its own row with a **Start** button that tries at once.

The panel side is set in `config.json`:

```json
"keepAlive": { "heartbeat": "<file the watch writes on every run>", "start": ["<program>", "<script>"], "staleMin": 3, "maxPerHour": 4 }
```

With those two in the file, Settings, PC and upkeep, switches the panel side on and off (**Panel restarts the brain's watch**) and changes the two numbers.

`start` is an argument list run with no shell. Name the program itself (for example node and the script): on Windows a console wrapper such as `conhost --headless` started this way sometimes exits at once without running anything (seen on 23 Dec 2026: more than half of the tries). Without it the panel restarts nothing. The brain reports `background` (see the state schema) and answers `start-part <key>`.

## The GitHub limit pause

GitHub limits how many calls you may make. When a limit runs out, the starter builder and reviewer both stop asking GitHub until it resets. They write one line in their log, the panel shows one card ("GitHub's limit is used up, so GitHub checks pause until a time"), and the checks start again by themselves when the time comes. Jobs that are already running carry on. Without this pause, every five minute check would fail and write the same error.

There is one limit that is easy to miss. Search has its own small budget. `gh issue list --assignee X --label Y` and `gh pr list --author X` look like simple lists, but `gh` turns those filters into a GitHub search. The search budget runs out long before the main one, and it does not show as an empty bucket in `gh api rate_limit`. In that case the pause waits 15 minutes and then tries once.

That is why the starter brains avoid search. They ask GitHub's GraphQL API for the issues with the `filterBy` option, which counts against the main budget. For pull requests they list the open ones and keep your own in code, instead of using `--author`. If you write your own brain, do the same.

## Activity

What the agents and you did, newest first, grouped by day. Each day says how many things got done and how many went wrong; what went wrong comes first, with a red edge. Routine lines (a job starting, a restart, the review base, PRs waiting for checks) fold into one line per day with their counts, and open in place. A line Pitwall has no rule for always shows. A PR's review and its second review are one row, and settings you changed within a few minutes are one row. Filters: Everything, Reviews, Builder, Autopilot, and Your actions. The page shows the last two days. **Show 7 days** and **Show 30 days** load more. **Builder log** and **Watcher log** open the log in a window, with a one-line summary on top and the raw lines folded under Technical log.

A line that went wrong, or one that will retry by itself (a job that stopped for a reason it retries on its own, or a review that got stuck and was unstuck), says under it in plain words what went wrong, whether you need to do anything, what Pitwall does next and whether a lesson was saved. A will-retry line is grey, not red, and does not count as went wrong.

The agents check the same things every ten minutes, so a problem that stays would write the same line again and again. Identical lines from the same source on the same day are folded into one row. It shows the newest time, how many times it came, and the time span, for example "×11 · 04:44 to 06:23".

## Phone access

The panel can also be opened from your phone. It is opt-in: you set `phone` in the config with your Tailscale address and your Tailscale login. The server then listens on that address too, asks Tailscale who is calling, and lets in only your own devices. Everyone else on your tailnet gets a refusal. The phone door appears as a "Phone" chip in Health.

On a phone the menu moves to the bottom, rows stack, and every button is at least 44 pixels high. You can add the page to the home screen to open it full screen. Setup works only on the PC itself, never through the phone. The README has the steps, including the optional HTTPS.

## Setup and demo mode

With no brain set, the panel opens on **Setup**: check the tools, save your project, run a dry run that shows what the builder would pick up, then turn it on. Setup works only on 127.0.0.1.

`node server/server.mjs --demo` serves made-up data. Its buttons change only the demo, and nothing is written to disk.


## My PRs

A page of its own, with its own switch. My PRs takes every open pull request of yours to the merge: it fixes conflicts and red checks, handles what reviewers wrote, keeps the PR up to date and merges it once it is approved. **It goes on when Reviews or Builder is off.** Paused finishes the running job and then leaves your PRs alone; nothing merges. Stopped also ends the running job.

**What you see.** Each PR has one status and the one thing it waits for. When a PR waits for another one, the line follows that chain to its end: "Docs PR 88 to merge. There: your answer to 2 questions." The groups: approved and not merged yet, needs you, Pitwall's move, waits for someone else. Drafts fold at the end.

**An approved PR never sits still in silence.** Its row says how long nothing changed. When the next move is Pitwall's and nothing runs for 30 minutes, it starts a check by itself. When that changes nothing for 2 hours (6 hours while it waits its turn behind another job), it becomes a card in Needs you with the reason.

**What it never does.** It merges only your own pull requests. A Blocked label stays, with its reason shown. A point that needs a decision comes to you.

A brain that sends no `myPrs` shows the older list here: one state per PR, worked out from GitHub's answer and the builder's plan, and no switch when it reports none. The starter builder still does this: its one switch covers both builds and PRs.

**Some accounts full** (a note next to a switch) means some accounts have no room while the switch stays on. Depending on your controller, another provider can still inspect feedback or prepare local fixes. Required checks still apply before publication. Accounts shows the latest available usage. An unavailable reading does not mean zero usage.

- **Reviews** looks at other people's eligible pull requests and shows review work in progress.
- **Builder** picks up eligible issues assigned to you and prepares a change. An existing pull request belongs in My PRs instead of starting the same issue again.
- **My PRs** takes your open pull requests to the merge. See [My PRs](#my-prs).

Quick jobs such as decision briefs say what they need, the router picks a provider that can run it, and when that provider fails or gives an unusable answer the job moves to the next provider that can, holding only when none is left (`core/job-policy.mjs`).
