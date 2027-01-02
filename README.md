# Pitwall: a local control panel for AI coding agents (Claude Code, Codex)

[![Check](https://github.com/suv0/pitwall/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/suv0/pitwall/actions/workflows/check.yml)
[![Latest release](https://img.shields.io/github/v/release/suv0/pitwall?sort=semver)](https://github.com/suv0/pitwall/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Windows, macOS, Linux](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)

**See what your background AI coding agents are doing, why work is waiting and where you need to step in.**

Pitwall is a local dashboard and tray app for agents that review pull requests and build GitHub issues in the background. It shows what needs you first, what is running, where each pull request stands and how close each AI account is to its usage limit, from your desk or your phone. It comes with a starter issue-to-PR builder and a starter PR reviewer that run on Claude Code or Codex, or you connect your own automation. Plain Node.js, no packages to install, MIT.

**[Try the demo with sample data](#quick-start-try-the-demo)** · [Connect your repository](#quick-start-your-repository-two-questions) · [Download the desktop app](https://github.com/suv0/pitwall/releases/latest) · [Everything it can do](#everything-it-can-do)

<p align="center"><img src="docs/work-center-current.png" alt="Current Pitwall work center using example data" width="900"></p>
<p align="center"><img src="docs/search-current.png" alt="Work search showing matching issues and pull requests, including repository and Review next" width="900"></p>
<p align="center"><sub>Current interface with made-up data. <a href="docs/phone/search-current.png">Phone search screenshot</a>.</sub></p>

<details><summary>Earlier interface walkthrough (video)</summary>

<p align="center"><img src="docs/demo.gif" alt="Walkthrough of the panel in demo mode: Overview with needs-you cards, Pause all and its Undo, a question on an issue answered by picking an option, Reviews in Selective mode with a pick, the Team tab, a running job's log as plain steps, the Builder's Issues and Analysis tabs, Accounts and limits, Activity, Settings with Who does the work, a number and Reset all, and the How it works page" width="900"></p>
<p align="center"><sub>Earlier interface demo, made-up data. Current workspace guide below. <a href="docs/demo.mp4">MP4 version</a>.</sub></p>

</details>

## What is Pitwall

Background coding agents are quiet until something goes wrong. Pitwall is the one place that says what they are doing and what they need from you.

- **The panel** is a page served from your own computer on `127.0.0.1`. It reads state and sends a short list of checked commands. It can't run anything else.
- **A brain** is the automation behind it: any command that prints its state as JSON and accepts those commands. Use the starters in this repository or [write your own](#write-your-own-brain).
- **The starters** are a builder that turns your labelled GitHub issues into pull requests and a reviewer that reviews open pull requests. Both do nothing until you turn them on, and both begin with a preview or a dry run.

> **Which version?** What is marked *main* in the list below is new since 2.31.0. It is in the installers from 2.33.0 on, and in a clone of this repository.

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

**GitHub Project workspace (synthetic demo data)**

![Personal Project Kanban with release scope and verified moves](docs/project-kanban-demo.png)

[Mobile view](docs/project-kanban-mobile-demo.png).

## Features

Core capabilities (availability depends on the connected brain):

1. **Needs you first.** Only things a person can act on, each saying who is on it (fixing itself, waiting on someone, needs you) with a button for the next step. A question can be answered by picking one of its options (*main*).
2. **Steer the agents.** Pause, resume or stop each part or all of them, with Undo on a pause. Stop or skip one review from its row, put a review or a build first, or send a note to a running job. A stop always asks first.
3. **GitHub issues to pull requests.** The starter builder takes issues assigned to you that carry your label and were opened by you or your `trustedAuthors`, builds each on a branch, reviews its own diff before it pushes, opens the PR, then answers review comments and failing checks. *Off until you press Enable after a preview.*
4. **AI code review for pull requests.** The starter reviewer sorts each PR into a lane, picks a model for it, reviews only what changed since its last review and takes a lighter pass on huge PRs. *A dry run until you set `"post": true`.*
5. **Claude Code and Codex together.** Builder, Reviewer, Quick and Live work can each use Auto or a provider and model you fixed. Auto weighs tools, model tier, room left and pace across your Claude accounts, Codex and other command-line agents you define. *The router is off by default in the starter builder (`router`).*
6. **Usage limits in one place.** Each account's 5-hour and weekly use and reset times, for the accounts your brain reports. With the starters you choose who does each kind of work in Settings; a brain of your own can also offer caps and Auto, Prefer, Avoid and Off per account.
7. **Set up with two questions.** Which repository, and watch only or build my issues. A preview shows what would be built before anything builds, posts or spends.
8. **Local and locked down.** The server listens on `127.0.0.1` only, checks `Host` and `Origin`, accepts only listed commands with checked arguments and starts programs without a shell. See the [security model](#security-model).
9. **From your phone.** The same panel over Tailscale, for your own devices only, and it can be added to the home screen. *Off by default (`phone`).*
10. **Demo mode.** One command runs the whole panel on made-up data. It writes no files and calls nothing outside.

### Everything it can do

"On" means it works as soon as the panel runs. "Off" names the key that turns it on. *main* means it is new since 2.31.0: update an older installed app to get it.

**The panel**

| It can | Default |
| --- | --- |
| Work center, Review inbox, Issue builds, PR lifecycle, Providers, History, Settings, How it works and Setup | On |
| Tabs inside pages (Reviews: Now, Team, History; Builder: Now, Issues, Analysis, History, Upkeep), with a count on a tab when something there needs you | On, *main* |
| Auto and Selective modes for Reviews and Builder: in Selective only the PRs or issues you pick are worked on | When your brain supports it (the demo shows it; the starters don't yet), *main* |
| Up next lists you can reorder by dragging, by number or with arrows | When your brain supports it (the demo shows it; the starters don't yet) |
| Every PR and issue shows who opened it, and each waiting PR says what happens next | On |
| Logs and Activity as plain steps: what the job is doing now, each step with its state and time, then what went wrong and what happens next | On, *main* |
| Settings: the brain's own rules as numbers and On/Off switches, with search, "You changed" and Reset all | On |
| Who does the work: a provider and model per kind of work, or Auto | On |
| Dark, Light or Match system, both checked for WCAG AA contrast | On |
| Says when it is not live: the page dims and shows when it last updated | On |
| Phone layout: bottom menu, stacked rows, 44-pixel buttons | On |
| Update from Settings (a fast-forward of your git checkout) | On |
| Desktop app: window, tray icon with a status dot, notifications, start at login | With the installer |

**The starter builder** ([guide](builder/README.md))

| It can | Default |
| --- | --- |
| Build labelled issues assigned to you into PRs, with its own review before pushing | Off until Enable |
| Fix its PRs after review comments and failing checks, using text only from you and `trustedAuthors` | With the builder |
| Order by GitHub Priority and target date fields | On (`priority.source` is `auto`) |
| Start new builds only for your Notion requests, the coming release first | Off (`workFrom`, a choice in Settings), *main* |
| Merge its own approved, green PRs; hold a merge and ask when unsure | Off (`merge.enabled`, a switch in Settings) |
| Run more than one job at once | Off (`parallel`), *main* |
| Ask you a decision as a brief with options and a suggested pick | Off (`decisions.on`), *main* |
| Check a whole PR with a second model before anyone is asked to review | Off (`preCheck.enabled`), *main* |
| Wait for a docs PR to merge before its code PR | Off (`docsFirst.repo`), *main* |
| Start CI that didn't run, by a comment, a re-run or a web address | Off (`ci.trigger.method`) |
| Add assignee, labels and reviewers to your PRs | Off (`prSetup`) |
| Personal GitHub Project Kanban: discover a project, view your assigned cards, move them with GitHub readback, and restrict new builds to the selected Todo/release | Off (choose My GitHub Project as the work source; board write permission and release scope are separate), *main* |
| Keep a GitHub Projects board in step | Off (`board.on`, and it only writes with `board.dryRun` set to `false`), *main* |
| Continue a failed try from its saved work | With the builder, *main* |
| Repair its own scripts in a background job | Off (`selfHeal`), *main* |

**The starter reviewer** ([guide](reviewer/README.md))

| It can | Default |
| --- | --- |
| Review open PRs on a schedule, by lane, with a model per lane | Dry run (`post: false`) |
| Review only the commits since its last review | On |
| Add a Codex second look under one weekly cap | Off |

**Keeping itself and the PC healthy** (switches in Settings, PC and upkeep; the same keys work in [`config.json`](#config))

| It can | Default |
| --- | --- |
| Start a background part that stopped with nobody asking | Off until `config.json` names the heartbeat file and the start command (`keepAlive`), *main* |
| Notice a stopped Docker engine or a broken Docker port proxy, make jobs wait and recover it | Off (`dockerEngine.on`, `dockerPorts.on`), *main* |
| Stop leftover processes of finished jobs that slow the PC | Off (`cleanup.on`), *main* |
| Run the panel above normal priority so a busy PC doesn't make it look dead | On (`priority.raise`), *main* |

**Works with**

| It can | Default |
| --- | --- |
| Notion beside GitHub: a chip per issue, and requests kept in step with issues; every write waits for your yes by default | Off (`notion`, `notion.sync`), *main* |
| Notion merge updates only: when your PR is merged, its links and the status go to the one request that names it or its issues, without a card if the config file says so | Off (`notion.sync.mergeUpdates`), *main* |
| Notion while the work goes on: the issue link, the PR link and In progress go to the request when the work starts, each after your yes | Off (`notion.sync.mergeUpdates.starts`), *main* |
| TokenEconomizer: set it up and compare jobs with and without it | Optional |
| Background desktop checks on Windows x64 | Off, *main* |
| Any CI: the health chip shows your CI's own name and words | From your brain |

**Building blocks for your own brain** ([`core/`](core/README.md), each with selftests; the starters don't run these by themselves)

| It can | Default |
| --- | --- |
| A repository lane that keeps your own PRs moving in other repositories; merging your own PR is off (`ownAutoMerge`) | Library, *main* |
| Issue analysis for the Builder's Analysis tab | Library, *main* |
| Pick the cheapest model that recorded results prove good enough for a kind of work | Library, *main* |
| An improvement engine that measures where job time goes and tries faster ways it can prove equal | Library, *main* |
| "Another path when one is blocked" and a fresh-source check for checkouts | Library, *main* |

<p align="center"><img src="docs/overview.png" alt="Overview in demo mode: needs-you cards, each with who is on it and its buttons" width="640">&nbsp;<img src="docs/phone.png" alt="Overview on a phone: needs-you cards with their buttons, and the page menu at the bottom of the screen" width="200"></p>
<p align="center"><img src="docs/builder.png" alt="Builder page in demo mode: the builder switch and its Auto or Selective mode on top, then the Now, Issues, Analysis, History and Upkeep tabs" width="430">&nbsp;<img src="docs/settings.png" alt="Settings page in demo mode: the search box and Reset all to defaults, then tabs for You changed, Who does the work, each group and This panel" width="430"></p>

## How it works

<p align="center"><img src="docs/loop.svg" alt="One round with the starters: an issue assigned to you is built on a branch, the builder reviews its own diff, the pull request opens, the reviewer posts a verdict, and the pull request is merged by you, or by the builder when you turned that on. A change request sends it back to the builder." width="900"></p>

The **How it works** page in the panel shows the round with the lit step moving through it (there the pull request starts as a draft, for a brain that opens a draft first), then one card per part with a sample of what it looks like and three short answers: what it does, when it acts, and which switch controls it. A small "?" next to each main heading in the panel jumps to its card. The full text is in [docs/how-it-works.md](docs/how-it-works.md).

<p align="center"><img src="docs/help.png" alt="How it works page in demo mode: the round from issue to merge, who talks to whom, and a card per part with a sample and what, when and which switch" width="640">&nbsp;<img src="docs/phone/help.png" alt="How it works on a phone: the round as a list of steps, each with who does it" width="200"></p>

<p align="center"><img src="docs/how-it-works.svg" alt="Animated diagram: the server reads the brain's state, the tray turns amber and the desktop shows a notification when something breaks, and a button press sends a checked command back" width="900"></p>

## Install on Windows, macOS and Linux

Two ways, and both need Node.js 20.11 or newer on the computer:

- **Clone and run** (newest, no install step): the two quick starts below.
- **Desktop app:** download the installer from the [latest release](https://github.com/suv0/pitwall/releases/latest). It adds a window, a tray icon and notifications. The installers are unsigned; [app/README.md](app/README.md) has the one-time step to open them.

GitHub access uses your own GitHub CLI sign-in. Builds use your own Claude Code or Codex sign-in, and AI usage counts toward your account limits.

## Quick start (your repository, two questions)

Needs Node 20.11 or newer, Git and the GitHub CLI signed in (`gh auth login`). No npm install.

```powershell
git clone https://github.com/suv0/pitwall
cd pitwall
node server/server.mjs
```

Open **http://127.0.0.1:47800**. Pitwall checks this PC (Node, Git, GitHub sign-in, Claude Code and Codex) and asks two things:

1. **Which repository?** It offers the repositories you pushed to recently, or the one of the folder you started it from. You can type another as owner/name.
2. **What should it do?** **Watch only** shows the repository's PRs and CI runs and changes nothing. **Build my issues** copies the repository into `~/pitwall-work/<name>-builder`, builds issues assigned to you with the label `pitwall`, and opens PRs.

Watch only starts at once. Build my issues first shows a preview of what it would build; nothing builds, posts or spends until you press **Enable builder**. If something is missing, Setup says what and the one command to run. Every other setting (label, teammates, agent, folder) is under **Every setting**.

## Quick start: try the demo

No GitHub sign-in, AI account, or `npm install` needed. Node.js 20.11 or newer is enough. The steps are the same on Windows, macOS and Linux.

If you're starting from this README, first get a copy of the repo. With Git installed, run:

```sh
git clone https://github.com/suv0/pitwall.git
cd pitwall
```

Already have a copy? Open a terminal in the Pitwall folder. Then run:

```powershell
node server/server.mjs --demo
```

Open **http://127.0.0.1:47810**. It must be `127.0.0.1`: the server turns away `localhost` on purpose (see Security model).

Demo mode serves a made-up but realistic state: needs-you cards, a running review and build, 14 days of history, accounts, activity and logs. The buttons change only that state, in memory. The demo writes no files, starts no phone access and doesn't touch any real panel running on 47800. `PITWALL_DEMO=1` does the same as `--demo`, and `--port 5000` picks another port.

## Write your own brain

A brain is any command that:

1. prints the state as one JSON object when called with `--json` (every 10 seconds, so cache slow calls), and
2. carries out the verbs it wants to support, such as `pause`, `resume`, `stop`, `review`, `review-stop`, `build`, `order`, `note`, `meter` and `set`, with checked arguments, printing one line for the toast. A brain that leaves a verb out simply doesn't send the state that shows its button. The [Verbs table](docs/state-schema.md#verbs) describes them.

Every field is optional. Start with a few cards and chips, then add more. The full contract is in [docs/state-schema.md](docs/state-schema.md).

[`examples/minimal-brain.mjs`](examples/minimal-brain.mjs) is a working brain of about 100 lines. It watches one GitHub repository through the `gh` CLI:

- Failing checks become "Needs you" cards.
- PRs that have waited a long time for review become "Waiting on someone" cards.
- CI runs fill the builder chart and table.

```powershell
$env:BRAIN_REPO = "cli/cli"
node examples/minimal-brain.mjs --json
```

Then point the panel at it in `config.json` (next section) and start `node server/server.mjs`.

## Turn GitHub issues into pull requests (starter builder)

The panel only shows state; the work is done by a **brain**. [`builder/`](builder/README.md) is a starter brain you can run on your own repository: a config-driven issue builder that builds issues into PRs and answers review comments and failing checks. It uses `gh` and a coding provider, with a `brain.mjs` that feeds the panel. Setup defaults to Auto. It respects a local [provider catalog](core/README.md), or builds a catalog from signed-in Codex and Claude Code installations. The starter monitor works without an AI agent.

Start the panel with `node server/server.mjs` and open http://127.0.0.1:47800. With no brain set, it opens on **Setup** with the two questions above. Under **Every setting** are the same steps in full, a button each:

1. **Check the tools.** Use Node 20.11 or newer and sign in with the GitHub CLI. Setup checks agent sign-in locally. It never asks for account tokens. A sign-in check cannot guarantee quota, model permissions or network access.
2. **Choose a repository.** Enter owner/name. Choose Monitor only to watch recent PRs and CI with read access. For Builder, use a dedicated clone and verify that you trust the selected providers to receive this repository and run tools. Stop an existing schedule before changing projects.
3. **Preview.** Saving starts a dry run. Auto uses a configured local catalog first, then detected agents if no catalog exists. Detected Codex uses its default model in workspace-write mode. GitHub access from the worker depends on its sandbox and network policy. Usage without a meter is unknown. Recheck and save to refresh detected accounts. A routing hold is shown separately from an empty queue.
4. **Turn it on.** Creates a 5-minute schedule (a hidden Windows task, or a crontab line on macOS and Linux) and points the panel at the builder's brain. The normal panel appears.

To keep the panel server itself running: on Windows run `scripts/install-task.ps1`, on macOS and Linux run `scripts/install-service.sh` (a launchd agent or a systemd user service; `--remove` takes it away).

## Automated AI code review for pull requests (starter reviewer)

[`reviewer/`](reviewer/README.md) reviews your open PRs on a schedule with token-saving defaults: it sorts each PR into a lane and picks a model for it, reviews only what changed since the last review, lightens huge PRs, and can add a Codex second look under one weekly cap. It is a dry run until you set `"post": true`. Try it with `node reviewer/tick.mjs --plan`.

Read the builder's [Safety section](builder/README.md) before you turn it on: it runs a coding provider with shell access on issue and review text, so by default it only acts on text from you and the people you list in `trustedAuthors`.

## Use Claude Code and Codex together: provider and model routing

Provider choices stay local. Define providers, models, editable tiers, tools, meters and CLI argument lists in the route config. Settings > Who does the work can select only a pair already defined there. Auto chooses suitable providers; a fixed pair waits if unavailable unless fallback is on. Existing Claude account configurations still work, and enabled `otherBuilder` configurations become peer providers. See [core/README.md](core/README.md) for examples and compatibility. Quick and Live are available to brains that route those kinds of work; the starters do not launch interactive sessions.

Setup works only on the PC itself, never over the phone door. To change the repo later or turn the builder off, open Settings, then Open setup. If you'd rather do it by hand, [builder/README.md](builder/README.md) has the same steps as commands.

## Config

`config.json` lives in the data folder, `~/.claude/control-panel` by default, or wherever `PITWALL_DATA` points. Runtime files go there too: `port.txt`, `door.json`, `usage-history.jsonl` and `needs-seen.json`. Setup adds `builder.config.json`, `setup.json` (the last dry run), `run-builder.cmd` on Windows, `builder-tick.out` and the builder's own `builder/` folder. [`config.example.json`](config.example.json) shows most keys with their defaults.

**What you can switch in Settings.** You don't need to edit a file for these. Settings, PC and upkeep, has the switches and numbers of `keepAlive`, `dockerEngine`, `dockerPorts` and `cleanup`, and `priority.raise`. Settings, Notion, has `notion.on`, `notion.sync.on`, `notion.sync.mergeUpdates.on` and `notion.sync.mergeUpdates.starts`, and how often they run. A change is written to `config.json` and used without a restart; everything else in the file stays. Editing these blocks by hand still works, and the running panel picks that up within about 10 seconds. The starters' own switches are saved by them (see the [builder](builder/README.md#config-keys) and the [reviewer](reviewer/README.md#config-keys)).

A command, a file or folder, a login folder, a token or a web address is still set only in the file. A switch that depends on one is disabled and names the key it needs first.

| Key | What it does |
| --- | --- |
| `brain` | The brain command as an array, e.g. `["node", "C:/tools/my-brain.mjs"]`. Setup's Turn it on writes it for you. Without it the panel uses the author's `~/.claude/autopilot/ap.mjs` if that file exists, and shows Setup otherwise. |
| `port` | First port to try (default 47800). The next free one is used if it's taken. |
| `ui.title` | The name in the menu, window and tab. |
| `ui.tzOffsetHours`, `ui.tzLabel`, `ui.tzName` | The fixed time zone used for every time on the page, e.g. `6`, `"BD"`, `"Bangladesh time"`. Default UTC. |
| `ui.links.pr`, `ui.links.issue` | Link templates with `{repo}` and `{n}`, e.g. `"https://github.com/your-org/{repo}/pull/{n}"`. Without them, numbers show as plain text. |
| `ui.links.defaultRepo`, `ui.links.stripPrefix` | The repo used when an item names none, and a prefix trimmed from repo names before they're shown. |
| `ui.tokenHint` | A command shown when an account's login has expired. `{dir}`, `{email}` and `{key}` are filled in. |
| `setKeys` | More setting keys the `set` verb may change, on top of the built-in ones. |
| `keeperTask` | Name of a Windows scheduled task whose last result shows as a health chip. |
| `phone` | Phone access over Tailscale (see Security model). Leave it out to turn phone access off. |
| `update` | Settings > Updates: `repo` (default `suv0/pitwall`, set it to your fork), `branch` (default `main`), `restartTask` (a Windows scheduled task that runs the panel, started again after an update) and `enabled` (`false` hides the action). |
| `tokenEconomizer` | Optional: `dir`, where Set up TokenEconomizer keeps its clone (default `~/tools/TokenEconomizer`), and `home`, its state folder (default `~/.tokeneconomizer`). |
| `priority` | `raise` (default `true`): the server and each brain read run above normal priority, so a busy PC does not make the panel look dead. Windows only in practice: Linux and macOS need root to raise a priority, and the server carries on without it. `lower`: an array of words from the command lines of heavy background jobs (an indexer, a backup); every 5 minutes those jobs, and what they started, are set to idle priority so they use only spare CPU. The panel's own processes are never lowered, and nothing is stopped. Works on Windows and Linux. Empty by default. |
| `dockerPorts` | `on` (default `false`): every minute the server tries a few forwarded localhost ports of running Docker containers. When every tried port fails across at least 3 containers, in two checks at least 45 seconds apart with a reset or refusal among them (four checks when they only time out), while `docker info` still answers, Docker's port proxy is broken: the server runs `docker desktop restart`, waits until the ports answer, and starts any container that was up before. `heal` (default `true`): set `false` to only notice it; jobs and reviews still wait while it is broken. `maxPerHour` (default 2, at most 6): restarts in an hour before it stops and logs that you should restart Docker yourself. A Docker without the `docker desktop` command is only noticed. While the proxy is broken, builds, fixes and reviews wait, and a job or review that failed on Docker inside the broken window runs again without counting as a try (at most 3 times). The state is one file per machine, `~/.claude/control-panel/docker-ports.json` (or `PITWALL_DOCKER_PORTS_FILE`), so the builder and reviewer see it whatever their data folder. Set only in `config.json`; the panel cannot change it. |
| `dockerEngine` | `on` (default `false`): every minute the server asks `docker info` and writes the engine's state for the queues. Reviews and builds that ended on Docker while it was down wait for it, with no try used, and start again 3 minutes after it is back. `recover` (default `true`): start a stopped Docker Desktop, or quit, clear the socket folder and start a silent one. Tries are 15 minutes apart, two at most, then one an hour. `doctor`: `{ on, command, timeoutMin }`. After two failed tries, `command` (an argument list, set only in this file) gets a brief on stdin and answers with the cause and actions from a fixed menu. The menu has no action that deletes data or changes Docker's settings. `timeoutMin` is 20 at most. It runs with no shell, so on Windows give an `.exe` or `node <script>`, not a `.cmd`. |
| `cleanup` | `on` (default `false`): every 5 minutes the server measures CPU and memory by owner and stops leftovers that slow the PC: the runner of a finished builder job (its run folder has `result.json` and no job holds it) and what it started, unless a tool still runs under it and only when its `run.log` has been quiet for 15 minutes; and idle helpers (node, shells, MCP servers) whose Claude or Codex session closed at least 20 minutes ago and that start nothing but helpers. Never: system parts, Docker, browsers, editors, the Claude and Codex apps and anything below them while they run, running jobs, Pitwall itself, anything you started, anything that (or whose child) listens on a port, or a command line with one of your `protect` words; when ports cannot be read, nothing is stopped by a rule. A process must be seen on two checks in a row and be 20 minutes old; at most 5 stops a check, each after checking the start time. `askModel` (default `true`): while the PC is above `busyPercent` (75), a process above `heavyPercent` of a core (50) or `heavyMB` (2048) that matched no rule is judged the way every quick job is routed: the router picks a provider by room, pace, cost and tier, and one that fails is set aside for the next; unless the first says keep, a second opinion comes from another provider. It is stopped only when both say safe, which is never reused; a keep answer is kept 24 hours. `model` and `strongModel` pin the `claude` command line to fixed models instead (leave them out to use the router); pinned answers then only keep or list a process, they never stop one. `live` (default `true`): `false` is a dry run that only logs what it would stop. Every stop is logged in the server log and in `~/.claude/control-panel/proc-cleanup.jsonl` (or next to `PITWALL_PROC_CLEANUP_FILE`). Set only in `config.json`. |
| `paths` | Log folders, read when the brain doesn't send its own history. `paths.reviewRunPattern` is a regex for review run folder names (group 1 the repo, group 2 the PR number; default `^(.+)-([0-9]+)$`). |

## Phone: add it to the home screen

With phone access on (see Security model), open the panel in Safari on iPhone or Chrome on Android and choose **Add to Home Screen**. It opens full screen with the Pitwall icon, like an app. There is no App Store app: the phone is a remote control for the server on your computer.

Every page on a phone (demo mode, made-up data):

<p align="center"><img src="docs/phone/overview.png" alt="Overview on a phone: needs-you cards with their buttons" width="180">&nbsp;<img src="docs/phone/reviews.png" alt="Reviews on a phone: the review switch, then the Now, Team and History tabs" width="180">&nbsp;<img src="docs/phone/builder.png" alt="Builder on a phone: the builder switch, then its six tabs in one row, starting with Now" width="180"></p>
<p align="center"><img src="docs/phone/accounts.png" alt="Accounts on a phone: each account's 5-hour and weekly use" width="180">&nbsp;<img src="docs/phone/activity.png" alt="Activity on a phone: what the agents did, newest first" width="180">&nbsp;<img src="docs/phone/settings.png" alt="Settings on a phone: the search box, then the You changed tab with its count" width="180"></p>

### Phone over HTTPS (optional)

The phone door is plain HTTP over Tailscale's encrypted tunnel. For `https://<your-pc>.<tailnet>.ts.net` (needed for some home-screen features), a tailnet admin first turns on **HTTPS Certificates** in the Tailscale admin console (DNS page, Enable HTTPS). Then run `node scripts/phone-https.mjs`: it checks the tailnet has a certificate domain and runs `tailscale serve --bg --https=443` to the panel. Without certificates it changes nothing and says what to enable. The server lets a request that comes through `tailscale serve` in only when its `Tailscale-User-Login` header equals `phone.ownerLogin`; anyone else gets 403. `node scripts/phone-https.mjs --off` turns it off.

## Optional Windows desktop checks

On Windows x64, open **Setup** and find **Background desktop checks** (under **Every setting** while the builder is not set up yet). The local command downloads a pinned Freefall preview, verifies its SHA-256 and extracts it into Pitwall's data folder. It tests background input in an isolated window without a hosted model. The starter builder can choose the check once Setup shows **Verified**. The first release verifies the test window only. See [the builder guide](builder/README.md#background-desktop-checks).

## Desktop app (Windows, macOS, Linux)

Download the installer for your system from the [latest release](https://github.com/suv0/pitwall/releases/latest). They are built by GitHub Actions on every `v*` tag: Windows `.exe`/`.msi`, one macOS `.dmg` for Apple silicon and Intel, Linux `.AppImage`, `.deb` and `.rpm`. They are unsigned; [app/README.md](app/README.md) has the one-time step to open them on Windows and macOS. The app needs Node 20.11+ on the machine and starts the bundled panel server if none is running.

### Build it yourself

The page works in any browser. The Tauri 2 shell in `app/` adds a window, a tray icon with a status dot, a tray menu, Windows notifications and start at logon. It needs Rust, Node and the platform build tools (MSVC on Windows, Xcode command line tools on macOS, WebKitGTK and libayatana-appindicator on Linux; see [app/README.md](app/README.md)).

```powershell
cd app; npm install; npx tauri build
```

A release build takes 10 to 25 minutes because of LTO. `cargo build` is quicker for trying changes. Keep the server running with the scheduled task in `scripts/install-task.ps1`.

The Windows installer is per-user (no admin). The app finds a running server through `port.txt` in the data folder (`~/.claude/control-panel`, or `PITWALL_DATA`), and otherwise starts one: `PITWALL_SERVER` if set, else the copy bundled in the app.

## Security model

- **Local only.** The server listens on 127.0.0.1. It refuses any request whose `Host` isn't exactly `127.0.0.1:<port>`, which blocks DNS-rebinding pages. It refuses a POST whose `Origin` doesn't match.
- **No framing.** Every response says `X-Frame-Options: DENY` and `frame-ancestors 'none'`, so another site can't put the panel in a hidden frame and trick a click.
- **Whitelisted commands.** The page can't run anything. `/api/do` accepts only the verbs on the server's own list (`argsCheck` in `server/server.mjs`; the [Verbs table](docs/state-schema.md#verbs) describes the ones a brain needs), and checks every argument (part names, numbers, known setting keys, short plain values) before it calls the brain. The brain is started without a shell, so arguments are never parsed as shell text.
- **Local provider configuration.** The panel can pick known provider/model pairs, but cannot supply commands, tools, login folders or meter paths. Runners resolve executable settings locally, pass argument arrays without a shell and enforce timeouts.
- **Settings can switch features, not say what they run.** The page can change listed On/Off switches, numbers, fixed choices and an `owner/name` repository. The server writes its own few to `config.json` itself. A command, a file or folder, a login folder, a token, phone access, or allowing writes to Notion without asking is refused by the server and by the starter brains; a switch that depends on one stays off until the file on the PC has it. The one web address a brain may take is the starter builder's CI trigger. Risky switches need a confirm step. Notion's **Merge updates only** can be turned on from the page; it writes without asking only when `write` and `mergeUpdates.unattended` are already on in the file.
- **No dangerous buttons.** No button approves or dismisses a review, and there is no plain merge button. A brain that merges does so by its own rules, which you turn on in its settings (the starter builder's `merge.enabled` is off by default); when it holds a merge it may offer you "Merge and track" or "Hold" on that one PR. Stop asks first, and a button that would do nothing is disabled.
- **Phone access is opt-in and owner-only.** With `phone` set, the same server also listens on this PC's Tailscale address. It asks `tailscale whois` who each caller is, and lets in only the owner's own untagged devices. Everyone else on the tailnet gets 403. Tailscale's WireGuard encrypts the traffic.
- **Setup runs only on this PC.** `/api/setup` refuses the phone door and any caller that isn't 127.0.0.1, checks Host and Origin like `/api/do`, accepts only its own listed steps (such as check, save, clone, dry, enable and disable) and checks every field (repo, login, label, model, folder) before it runs `gh`, `git`, `node` or `schtasks`/`crontab` with an argument array. One step runs at a time.
- **Logs are read only from known folders,** by names that are checked first.
- **The builder acts on other people's text.** Issue bodies and review comments go into prompts for an agent that can run commands. Only the owner's and `trustedAuthors`' text is used; see the builder's Safety section.
- **Demo mode writes nothing,** starts no phone access and calls no outside tools.

## What is in here

| Path | What it is |
| --- | --- |
| `server/server.mjs` | Plain Node server, no packages: the page, a JSON API, server-sent events and the brain calls. |
| `server/index.html` | The whole interface: Overview, Reviews (Now, Team, History), Builder (Now, Issues, Analysis, History, Upkeep), Accounts, Activity, Settings, How it works, and Setup on first run. |
| `server/buildlog.mjs` | Reads a `builder.log` line into a finished-job row (`node server/buildlog.selftest.mjs` checks it). |
| `server/setup.mjs` | The first-run Setup steps: tool checks, the project form, the dry run and the schedule. |
| `server/demo.mjs` | The made-up state for `--demo`. |
| `server/door.mjs` | The phone door on the Tailscale address. |
| `builder/` | The starter issue builder and its brain ([README](builder/README.md)). |
| `reviewer/` | The starter PR reviewer and its brain: lanes, delta re-reviews, an optional Codex second look ([README](reviewer/README.md)). |
| `core/` | Shared provider routing, role choices, usage meters and pacing ([README](core/README.md)). |
| `examples/minimal-brain.mjs` | A small working brain (GitHub PRs and CI through `gh`). |
| `docs/state-schema.md` | The brain contract. |
| `docs/how-it-works.md` | What each part does and what each button does. Also shown in the panel. |
| `app/` | The Tauri 2 desktop shell. |
| `scripts/` | Keep-alive installers (`install-task.ps1` for Windows, `install-service.sh` for macOS and Linux), the icon makers, the whole-PR check (`pr-check.mjs`), the test that clicks the panel's actions (`dashboard-actions.cjs`) and the demo recorder (`record-demo.mjs`, uses playwright-core and ffmpeg). |
| `server/static/` | The home-screen manifest icons. |
| `.github/workflows/` | `check.yml` on every push, `release.yml` builds the desktop installers on a tag. |

## The author's own setup

Pitwall runs my own automation every day: a PR review watcher, an issue builder and an autopilot supervisor (`ap.mjs`). Those aren't in this repo as they are; `builder/` and `reviewer/` are generic starters built on the same practices. My `config.json` sets my own title, Bangladesh time and my repository links. The server defaults (`brain`, `paths`) still point at that setup, so anyone else sets `brain`.

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: `main` only changes through pull requests that pass Check. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems privately as [SECURITY.md](SECURITY.md) explains. What changed in each version is in [CHANGELOG.md](CHANGELOG.md).

## License

MIT, see [LICENSE](LICENSE).
