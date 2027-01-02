# The brain contract

### Local desktop tools

The local-only Setup response (`GET /api/setup`) can return `desktopTools` with `state` (`unsupported`, `off`, or `verified`), a copyable local `setup` command and, when verified, a local `disable` command. `checks` only exposes verified IDs and display names. The panel never receives app requests, proof paths, model credentials or executable settings. Setup POSTs cannot configure or run a desktop tool.

### Review capacity

Optional `reviews.capacity` is null or an object with count (limited accounts), blocked (queue waiting on capacity), and until (ISO date of the next eligible check). Ignore expired deadlines. Manual pause and stop take precedence. Priority changes ordering only. This field is read-only.

The panel shows a state and runs a few commands. It doesn't decide anything itself. A **brain** is the program that knows your automation: it prints the state and carries out the commands. Anything that can print JSON can be a brain: a Node or Python script, a shell script, a wrapper around your CI.

Set it in `config.json`:

```json
{ "brain": ["node", "C:/path/to/my-brain.mjs"] }
```

Without `brain` the page opens its Setup screen. (One exception, for the author's own setup: if `~/.claude/autopilot/ap.mjs` exists, the panel uses that.) Every brain call gets the environment variable `AP_FROM=panel`, so the brain can tell panel calls apart from its own.

The brain is started **without a shell**: the first item is the program, the rest are its arguments, with no quoting, pipes or `%VAR%` expansion. On Windows use `node`, a `.exe` or a full path to one, not a `.cmd` or `.bat` file (npm's command shims are `.cmd` files: point at the `.js` or `.mjs` file with `node` instead). A call that runs past its time limit (2 minutes for `--json`, about 5 minutes for a verb) is killed together with everything it started.

## Two kinds of call

| Call | When | What the brain does |
| --- | --- | --- |
| `<brain> --json` | every 10 seconds, and right after any button press | Print one JSON object (the state) on stdout and exit 0. |
| `<brain> <verb> <args...>` | when someone presses a button | Do it, print one short line for the toast, exit 0 (done) or non-zero (refused). |

Keep `--json` fast: cache anything slow (API calls, `gh`, disk scans) for a minute or so. The panel waits at most 120 seconds, and never starts a second `--json` while one runs. If the output isn't valid JSON, the panel keeps the last good state and marks it as old.

## Verbs

The server checks every call against this list before it runs anything. A brain doesn't have to support every verb: it can refuse one with a non-zero exit and a reason.

| Verb | Arguments (exactly what the server accepts) | Meaning |
| --- | --- | --- |
| `pause` | one of `reviews`, `builder`, `base`, `docker`, `all` | Finish what's running, start nothing new. |
| `resume` | same | Back to normal. |
| `stop` | one of `reviews`, `builder`, `base`, `all` | End what's running now. The page asks first. |
| `start-part` | a part key from `background.parts` | Start that background part now (the Start button in Health). The brain refuses a part switched off in Pitwall. `autopilot` is answered by the panel itself (keep-alive). |
| `review` | a PR number (1 to 6 digits) | Review this PR next. |
| `review-stop` | a PR number | Stop that PR's running review, or skip it while it waits, until its next push. |
| `review-unskip` | a PR number (or the same target `review-stop` took) | Take back a skip: the PR is queued again at its current commit. The page sends it from the Undo button after **Skip this version**. A brain without it refuses, and the page says so. |
| `build` | an issue number | Build this issue next. |
| `jam-pick` | a PR number, an option number from 0 | The buttons of a jammed PR card: an agent looked into why the PR was stuck and left options. The brain starts the job that carries out the chosen one, and refuses an option that is no longer on the card. |
| `hold-merge` / `hold-keep` | a PR number | The buttons of a held-merge card: track the held point in an issue and merge (Merge and track), or leave the PR for its reviewer (Hold). The brain acts only on the commit the card was raised for. |
| `order` | `build` or `review`, then `none` or up to 50 numbers separated by commas, for example `build 409,418` | Put the queued builds or reviews in this order (`none` empties the list). The brain refuses a number that isn't queued. |
| `priority` | `owner/repo#n`, then `urgent`, `high`, `normal` or `low` | Set the issue's priority on GitHub. The brain checks that it watches the repository and that the issue is open and yours (assigned to you or opened by you). |
| `due` | `owner/repo#n`, then a real day as `YYYY-MM-DD`, or `none` | Set or clear the issue's deadline on GitHub, with the same checks. |
| `focus` | `none` or 1 to 10 GitHub logins separated by commas, then the hours: one of `0`, `1`, `2`, `4`, `8`, `24`, `72` (`0` = until you end it; `none` takes `0`) | Review only these people's PRs until the focus ends. The brain refuses a login it does not know as a PR author. Adding or removing people keeps the running focus's start and timer; a different number of hours restarts the timer. See "Team and review focus". |
| `okay` | an issue number | Take the "needs review" hold off an issue, so it can be built. The brain checks the issue on GitHub and refuses what doesn't fit. |
| `hide` / `unhide` | an issue number | Add the issue to the builder's skip list, or take it off. |
| `tell` | an issue number, then one text | Save an instruction for that issue's next build. |
| `close` | an issue number, then one text | Close the issue with that text as a one-line comment. The page confirms first. |
| `fix` | `docker` | Run the brain's own repair for that part. |
| `handoff` | an agent name the brain defines (1 to 20 lowercase letters, digits or dashes, such as `claude`, `codex` or `aider`) or `copy`, then a card key (12 lowercase hex characters) | Hand a "Needs you" card to that agent. The brain finds the card by its key in its own records (never from the page), writes a context pack, and starts the agent, or for `copy` prints the pack (which the page copies). The brain refuses an agent it doesn't offer. See "Hand-offs" below. |
| `note` | one free-text argument | Send a steering note to the running builder job. The brain appends it to a file in the job's run folder, which the job reads between steps. Only works while a job runs: otherwise refuse with a non-zero exit and a reason. |
| `meter` | none | Read usage limits again now. |
| `sync` | none | Start the check of your open issues now. The brain refuses a second one while one runs. |
| `sync-apply` | `<repo>:<number>`, for example `storefront:415` (repo: 1 to 40 letters, digits, dots, dashes or underscores) | Do the one comment or issue update that the last sync proposed, after the Okay step in the page. |
| `set` | key, then value | Change a setting. Allowed keys: the built-in `review.*`, `builder.*` and `route.*` keys, any listed in `config.json` `setKeys`, and `rule.<key>` for the brain's own settings (see Settings below; the brain checks the value against its catalog). `rule.panel.*` belongs to the panel server and never reaches the brain. A risky value (see `confirm` under Settings) needs a third argument, `confirmed`, which the server strips before calling the brain. The server and the starter brains refuse a value containing `{env:` (it would read this PC's environment); such a value goes in the local config file. |
| `defaults` | none | Put every `rule.*` setting back to its default. Keep a copy of the saved values first, and leave anything that is not a setting alone. Send `"reset": true` in `rules` so the page shows its Reset all button. |
| `log` | kind, id | Only for a custom brain, and optional: print `{"name": "...", "lines": ["..."]}` for a log the page asks for. |

Rules that apply to every argument:

- Every argument is a plain string. The brain is started without a shell, so nothing is expanded.
- Text arguments (`tell`, `close`, `note`) are 1 to 500 characters. Control characters become spaces, and a text that starts with `-` is refused, so it can never read as an option.
- A legacy `set` value is 1 to 80 characters: it starts with a letter, digit, dot or underscore, and may continue with letters, digits, `. _ - / :`. That lets a model name such as `vendor/model:free` through. A value never starts with `-`. Provider role picks instead must exactly match `auto` or a provider/model pair in the local route config.
- A call that doesn't match its row is answered with "not allowed" and the brain is not started.

## The state

Every field is optional. A section without its data stays empty or hidden, so start small and add fields as you go. The fields below are the ones the page reads.

### Parts and their switches

```json
"control": {
  "reviews": { "state": "on", "since": "2026-11-28T09:00:00Z" },
  "builder": { "state": "paused" },
  "prs":     { "state": "on" },
  "base":    { "state": "on" },
  "docker":  { "state": "on" }
}
```

An automatic pause can add `"by": "meter"` and a short `why` to a control. Use `by: "user"` for manual pauses. The panel distinguishes these states, directs people to Limits and does not offer Resume all when there is only a quota pause. The brain must preserve quota checks on every resume. The panel server reads the state again after a successful switch command; an acknowledgement alone does not mean jobs can run.

A brain with a separate local Codex worker can send `builderDetail.localWork`: `{ "state": "running", "target": "409", "unsubmitted": true }`. Other states are `review-patch-ready` and `idle`. Optional `providerLabel` names the worker and `readyCount` counts saved patches. A running job may be present while new starts are paused. This is a status only, never a submission, approval or merge. Omit it if not applicable.

`state` is `on`, `paused` or `stopped`. Report only the parts you have. `control` can also carry two lists of numbers, `buildFirst` (issue numbers) and `reviewFirst` (PR numbers): what was put first with Do next, in order. The page uses them to show which rows are queued. The top buttons (Resume all, Pause all, Stop all) and the switches work on the parts present, and the Builder page hides the base and Docker cards when those parts are missing.

### Needs you

The cards at the top of the Overview, one per thing a person may act on.

```json
"needsYou": [{
  "severity": "high",
  "owner": "you",
  "text": "Issue 409 failed 3 builds and is waiting.",
  "status": "The builder stopped retrying after 3 failures.",
  "since": "2026-11-28T08:10:00Z",
  "link": "https://github.com/owner/repo/issues/409",
  "actions": [
    { "label": "Build again now", "verb": "build", "args": ["409"] },
    { "label": "Open issue", "url": "https://github.com/owner/repo/issues/409" },
    { "label": "Show log", "log": "fix:repair.log" },
    { "label": "See activity", "go": "activity", "filter": "builder" }
  ]
}]
```

- `severity`: `high` gives a red bar, anything else amber.
- `owner`: who is on it. `auto` shows "Fixing itself", `waiting` shows "Waiting on someone", `you` shows "Needs you", `info` (2.28.0) is a heads-up. Only `you` counts as needing you (tab title, sidebar badge).
- Needs you rules (2.33, `core/needs-you.mjs`, run by the server on every card): a card with `waitingOn` (a name) or `assignees` (logins) that do not include `authors.me` becomes `waiting`, with "Waiting on <name>." first in its status; cards about the same PR or issue (from `link`, a button `url`, `subject` or an `issue-due:` key) with the same `owner` become one card, the newest (`at`, `since` or a time in `key`) first, the others in its `notes` and their buttons after its own; an `info` card that is not about an issue leaves `needsYou` for `headsUp` (the usage run-out warning then shows as the limit line). A brain may run the same function first; it gives the same result twice.
- `notes`: optional list of short lines under the status (2.28.0), for example what each button does. An action may carry `help`, shown as its tooltip.
- `noHandoff`: optional (2.28.0). `true` on a card no agent can fix (a usage heads-up, a sign-in only you can do): a brain adds no Fix with ... or Copy context buttons to it.
- Project board (optional): the starter builder's Settings catalog offers boolean `builder.board.on`, `builder.board.dryRun` and numbers `builder.board.everyMin` and `builder.board.maxWrites` (section "Project board"). The brain refuses `builder.board.on` `true` while the config file does not name the project; each board write is a builder.log line, so Activity shows it. `core/project-board.mjs` holds the rules and the GitHub reads and writes, and any brain can copy it.
- Self-heal (optional): a brain that fixes its own machinery changes the card it came from instead of adding one. While its job runs, and after a fix, `owner` is `auto` with `noHandoff`, the `status` says what happened (a fix also sets `severity` `low`), `notes` names the changed files, and an action opens the job's log. A try that did not fix it keeps `owner` `you` with the reason and the next try in `status`. The starter builder does this for its own alerts when its config file sets up `selfHeal` (see builder/README.md, Self-heal); its Settings catalog then offers boolean `builder.selfHeal.on`, which the brain refuses to set to `true` while the config file has no `selfHeal.command`.
- `will`: optional list of exact lines a card's main button would write (the Notion write cards use it). The page shows them under "Will write:", always open.
- `since`: optional. Without it, the server stamps the time it first saw the card (kept in `needs-seen.json`).
- `actions`: optional. Each one runs a verb, opens a URL, opens a log, or goes to a page. A verb action with `"primary": true` is drawn as the main button. One with `"copy": true` copies the verb's output to the clipboard instead of showing it (on a page that is not a secure origin, such as the phone address, the text opens selected in a window and is copied from there). One with `"confirm": "..."` asks that question first (title: the button's label), for actions that start something hard to take back.
- `handoff`: optional, the card's last hand-off to a model: `{ "to": "claude", "at": "...", "text": "Sent to Claude at 19:40 (opus, primary account)", "log": "handoff:12091940-5e1f0c.md", "logLabel": "Open the pack", "url": "https://claude.ai/code", "urlLabel": "Open the session" }`. The page shows `text` under the status with a "Handed off" mark, a log button and a link. Optional: `state` `"warn"` (it started, but something needs you, for example the agent's login ended and it fell back to another one) or `"bad"` (nothing was started), shown as an amber "Handed off" or a red "Not opened" mark (`stateLabel` overrides the words); `cmd`, one command for the person to run themselves (for example `claude auth login --email you@example.com`), shown with a Copy button and the label `cmdLabel` (default "Run this yourself"). The page only copies `cmd`; it never runs it.

#### Plain questions (2.34)

Everything that asks the owner something has one shape, whoever wrote it. The writing rule is `core/plain-question.md`; `core/plain.mjs` adds it to a prompt, checks a card against it with no model, and builds the shape from older cards. A brain may send it as `plain` on a `needsYou` card, on a held issue's `decision`, and on a repository lane's decision card. It is optional: a card without it still shows.

```json
"plain": { "ask": "Should the address stay on the box label?",
  "what": ["The label on each box is too full.", "The printer cuts off the last line."],
  "example": "One box last week had half a code on it.",
  "picture": { "before": "Name, address, half a code", "after": "Name and the full code" },
  "options": [{ "label": "Take the address off", "leadsTo": "The code always fits.", "risk": "A lost box is harder to send back." }, { "label": "Make the words smaller", "leadsTo": "Everything stays on the label.", "risk": null }],
  "pick": 0, "why": "The packer needs the code on every box.", "notChecked": ["how often a box gets lost"] }
```

- `options` are the card's own options, in the same order (for a `needsYou` card: its `jam-pick` buttons). Another number of options means the text does not belong to the card, and it is not used. The pick is always the card's own `primary` button or `pick`; `plain.pick` never changes it.
- **The check** (no model): a line over 14 words (the rule asks for about 12), over 6 lines before the options, fewer than 2 or more than 4 options, no best option or no reason, an option that leads nowhere, a PR or issue number with no words beside it, a word from the rule's own list, a code, a section number or a file name.
- **`plainView`** is added by the server to every question it sends to the page: `{ "hash", "from": "writer|code|original|rewrite", "ok", "choice", "plain", "problems", "acts", "at", "rewrite", "nothing", "about" }`. `acts[i]` is the index in the card's `actions` that option `i` presses, or null for "leave it". `ok: false` means the card is shown in its first words with a line that says so; it is never hidden. `rewrite` then says why: `running`, `queued`, `can`, `room` (no model has room), `failed` (the simple version was refused), `limit`, `off` or `none` (no model set up). `nothing` is the sentence for a card that asks nothing. A brain does not send it.
- **Cards of fixed kinds** (a held merge, an urgent or dated issue, a build that failed three times, Pitwall's own failures, a Notion write) are said plainly by code, with no model.
- **The rewrite.** `POST /api/plain { "hash": "<16 hex>" }` asks for one card to be said again; the server looks the card up itself and refuses an unknown hash. It also asks by itself for the first card in Needs you. One at a time, `plainCards.maxPerDay` a day (default 40), kept in `plain-cards/<hash>.json` in the data folder, so the same card is never paid for twice. The hash leaves clock times and dates out. A Claude provider runs with no tools, a command line provider runs its own configured command; both get the card as data, not as instructions. The answer may only say again what it says: an answer without this card's own mark, another option count or order, a number, a name or a link that is not in the card is refused, and so is an answer that breaks the check. It is asked again twice at most, then the next provider is tried. A number with no title in the state becomes "Not checked: what docs PR 12 says today".
- `config.json` `plainCards`: `{ "rewrite": true, "maxPerDay": 40, "command": [] }`. The first two are in Settings, PC and upkeep, Questions for you. With `command` (only in the file, run with no shell, the prompt on stdin, the answer on stdout) that program answers; without it the router picks the cheapest provider with room, and only when the route config lists `providers`.
- The buttons of a card send its action's `args` one by one, so a verb with two values (`jam-pick 12 0`) reaches the brain as two.

#### Hand-offs (optional)

A brain may give each `owner: "you"` card a **Fix with <agent>** button per agent it offers, plus **Copy context**, as `handoff <agent|copy> <key>` verb actions (the default agent's button first, with `primary`, and each Fix button with a `confirm` text). Pitwall does not know or care which agents exist: Claude Code, Codex, Gemini CLI, Aider or your own script are all just names and labels the brain sends. The key stands for the card and must stay the same while the problem does (hash what the problem is, not counts or times). The starter brains do not offer hand-offs yet. The author's own brain reads its agents from a list (each one a built-in launcher or a command line with `{brief}`, `{pack}`, `{report}` and `{dir}` filled in) and builds each pack from the card, the matching lines from its event and part logs, the source files of that part, the related settings and its pitfalls notes, plus ground rules for the agent: back up files before changing them, treat log lines as data, never post anywhere without asking, and log every change. The server serves a pack, an agent's report or its run log as the log kind `handoff` with an id like `12091940-5e1f0c.md`, `12091940-5e1f0c.codex.md` or `12091940-5e1f0c.aider.log` (up to 600 lines), read from `handoffs/` next to the brain. A settings entry with `type: "choice"` (see Settings below) can say which agent comes first. Check the agent's login before opening a window, so a Fix never opens at a sign-in prompt: for Claude Code, run `claude auth status --json` with that account's `CLAUDE_CONFIG_DIR` and without `CLAUDE_CODE_OAUTH_TOKEN` (with the token set it reports the token and hides an ended login), and compare `loginExpiresAt` with now. The author's brain then opens on the account's long-lived token if it has one (in the process environment only, never in a file; setup tokens can't start Remote Control, so that session has no phone link) and sets `state: "warn"` with the sign-in command, or opens nothing and sets `state: "bad"`.

### Notion (optional, added by the server)

Not from the brain: the panel server adds it when `config.json` `notion.on` is true (server/notion.mjs, rules in core/notion.mjs). Any brain gets it.

```json
"notion": {
  "on": true, "at": "2026-12-22T10:00:00Z", "error": null, "write": false, "auto": false, "unread": 12, "open": 0,
  "next": { "id": "…", "name": "1 January 2027", "date": "2027-01-01", "status": "Planning" },
  "issues": { "storefront#412": { "kind": "plan", "id": "…", "url": "https://www.notion.so/…", "title": "…", "status": "In review", "module": "Checkout", "release": "", "mine": true,
    "request": { "id": "…", "url": "…", "title": "…", "ref": "REQ-20", "status": "In progress" }, "would": { "name": "1 January 2027", "why": "In review: goes out in 1 January 2027." } } },
  "prs": { "storefront#1188": "storefront#412" },
  "only": [{ "kind": "request", "id": "…", "url": "…", "title": "…", "status": "Planned", "release": "", "module": "", "ref": "REQ-21", "why": "assigned to you" }]
}
```

- `issues` is keyed by the repository's short name and the issue number, lowercase. `kind` is `plan` (a Release plan row) or `request`. A plan row wins over the request it carries.
- Write cards arrive in `needsYou` with `key` `notion-<12 hex>`, `will` and two actions: `notion-confirm` with `[key, hash]` and `notion-skip` with `[key]`. The server handles these two verbs itself and never passes them to the brain. Confirm with a hash that is not the card's current one is refused. `set` of any `notion.*` or `rule.notion.*` key is refused. The panel's own rows `rule.panel.notion.on`, `rule.panel.notion.sync.on`, their `everyMin` and `rule.panel.notion.sync.mergeUpdates.on` and `.starts` are the only Notion values the page can change (see Settings the panel keeps).

### Notion in step (optional, added by the server)

Not from the brain: the panel server adds it when `config.json` `notion.sync.on` or `notion.sync.mergeUpdates.on` is true (server/notion-sync.mjs, rules in core/notion-sync.mjs). It never holds the token or page text.

```json
"notionSync": {
  "on": true, "write": false, "ask": true, "merge": null, "stopped": null, "at": "2026-12-23T10:00:00Z", "error": null, "unread": 0, "issues": 40, "same": 4,
  "plans": { "n": 1, "list": [{ "id": "<id>", "kind": "update", "title": "…", "ref": "REQ-32", "url": "…", "why": "issue 409: PR 1188 is open", "lines": ["Status: Untriaged → In progress"] }] },
  "diffs": { "n": 1, "list": [{ "id": "…", "title": "…", "ref": "…", "url": "…", "items": [{ "field": "Status", "has": "Done", "says": "In progress", "why": "A status is never moved back. …" }] }] },
  "unsure": { "n": 1, "list": [{ "id": "…", "title": "…", "ref": "", "url": "…", "why": "more than one request names it: REQ-1, REQ-2" }] },
  "conflicts": { "n": 1, "list": [{ "id": "…", "title": "…", "ref": "…", "url": "…", "why": "your issue, but Notion names Sam" }] },
  "log": [{ "n": 3, "title": "…", "url": "…", "at": "…", "by": "you", "state": "written", "note": "", "lines": ["…"], "undo": true }]
}
```

- `kind` is `update` or `create`. Each list holds at most 200; `n` is the full count. `unread` counts pages and issues still to read. `by` is `you` or `auto`. `state` is `written`, `unsure` (the answer was lost), `failed`, `undone` or `writing`.
- `merge` is null, or `{ "starts": false, "since": "…", "halted": null }` while merge updates only is on: `starts` says that open pull requests and running builds count too, `halted` is the time a read back did not match, and nothing is written until `notion-sync-start`. `ask` is then false only when these updates go without a card, `issues` counts merged pull requests (and open ones with `starts`), and the one `needsYou` card of a halt has the key `notion-sync-halted`. `error` also names a request whose write was refused; its card says why.
- With writing on, each plan that waits for a yes is also a `needsYou` card: `key` `notion-sync-<page id>`, `will`, and `notion-sync-confirm` and `notion-sync-skip` with `[page id, hash]`. The page also sends `notion-sync-take` with `[page id]`, `notion-sync-undo` with `[n]`, and `notion-sync-stop` and `notion-sync-start`. The server handles them all and never passes them to the brain. A start only lifts a stop: it cannot turn on what the local config has off.

### Health chips

```json
"health": [{ "name": "GitHub", "color": "g", "text": "ok" }]
```

`color` is `g` (green), `a` (amber) or `r` (red). An optional `url` makes the chip a link. When `health` is missing, the page builds its own chips from these fields, showing only the chips whose data is present:

| Field | Shape | Chip |
| --- | --- | --- |
| `docker` | `"up"` (anything else is red "down") | Docker |
| `stack` | `{ "missing": ["web"], "unhealthy": [] }` | Build stack: red when something is missing, amber when unhealthy, green otherwise |
| `base` | `{ "status": "ready" \| "building" \| "failing", "at": "10:05 UTC" }` | Test copy: the shared copy of your app that reviews test in. `also` (optional) is one sentence shown while its switch is not on: what else that stops |
| `disk` | `{ "free": 62.4, "at": "...Z", "limits": { "tight": 15, "stop": 5 }, "history": [{ "at", "what", "gb", "error" }] }` (GB) | Disk: green, amber under `tight`, red under `stop` with the reason that new jobs wait. Builder, Upkeep shows what was cleared last and how much came back. Left out: nothing shows |
| `watch` | `{ "alive": true, "lastRunMin": 1 }` | Autopilot: green with "N min ago", or red "not running" with Start |
| `background` | `{ "on": true, "parts": [{ "key": "reviews", "name": "Review watcher", "state": "running", "text": "running", "start": false }] }` | Keep-alive: one Health chip per part; `state` `stopped` or `failed` makes a red row, and `start: true` adds a Start button that sends `start-part <key>`. `on: false` shows one "Keep-alive off" chip and stops the panel restarting the watch |
| `ci` | `{ "label": "CI", "color": "g", "text": "main green", "blocked": false }` | see below |
| `phone` | `{ "state": "ok" \| "fallback" \| "down" \| "starting" \| "off", "url": "http://my-pc", "port": 80 }` | Phone door (hidden when `off`) |

The `ci` chip works with any CI. Send `{ "label": "Jenkins CI", "color": "r", "text": "main red (3)", "blocked": false }` and the chip shows your CI's name, colour and words. A brain that sends only `{ "blocked": true }` gets the GitHub Actions wording ("GitHub CI", blocked or ok). `blocked` means the CI is not running jobs at all, and it also colours the "Builder PRs waiting" number red.

### Open the apps (optional)

```json
"places": [{ "group": "Dev mode", "name": "Web app", "port": 3000, "what": "reloads on save", "url": "http://localhost:3000", "up": true, "note": "branch feat/x" }]
```

A card on the Overview listing the apps and tools running on the machine, grouped by `group` in the order sent, each a link that opens in a new tab. `up` is `true` (green), `false` (red, "not running", not clickable) or `null` (amber, unknown). The first `note` in a group is shown beside its name. Without `places` the card is hidden.

### Reviewer scorecard (optional, 2.30)

- `scorecard`: `{ "primary", "label", "shadowOf", "shadowEvery", "at", "windows": [7 days, 30 days], "verdict": { "light", "critical", "text" } }`, built by `core/review-scorecard.mjs`'s `scorecard(rows, { primary, label, shadowOf, settings })` from a ledger the brain keeps (one JSON line per review, shadow review, outcome or skipped shadow; the line formats are at the top of that file). Each window: `{ "days", "byReviewer": { "<id>": { "reviews", "medianMinutes", "blocked", "findingsPerReview", "mustPerReview", "withOutcome", "fixed", "dismissed", "laterOthers", "catchRate", "falseAlarms", "costPerReview": { "credits" } | { "usd" } | null } }, "shadow": { "pairs", "agree", "overlap", "missedPerPair", "light": {...}, "critical": {...}, "skipped" } | null }`. `verdict.light` and `verdict.critical` are `"yes"`, `"no"` or `"unknown"`. `shadowEvery` is the brain's own sample setting (0 = off), shown as a note. Each reviewer also has `failed` and `failRate` (ledger lines of type `fail`; their cost is added into `costPerReview`). `trial` (2.31, optional): `{ "from", "until", "over", "result": "pass" | "fail" | "pending", "text", "needsPrice", "usdPerCredit", "reviews", "failed", "failRate", "shadows", "agree", "gate": { "passed", "held", "waiting", "refused", "added" } | null, "judged": { "pairs", "judges", "<reviewer id>": { "caught", "falseAlarms", "missed", "unsure", "catchShare", "precision", "minutes", "cost" }, "text" } | null (ledger lines of type `judge`), "checks": [{ "id": "catch" | "falseAlarm", "label", "value", "mark", "unit", "better", "pass", "settled" }, { "id": "cost", "lanes": [{ "lane", "reviews", "failed", "creditsPerReview", "usd", "mark", "pass" }], "pass" }] }`, from `scorecard(rows, { ..., trial: { from, until, passCatch, passFalseAlarm, claudeUsd: { lane: usd } }, usdPerCredit })`. Without `scorecard` the Reviews page shows no scorecard card.

### Who runs a job, the builder's queue, seats (optional)

- `builderDetail.jobs` (optional): every builder job running now, for a brain that runs more than one at once, each shaped like `builderDetail.job`. The page draws one row per job, says "Working on N jobs at once", and keeps `job` (the first) for the steering note. Without `jobs` the page uses `job` alone. The starter builder sends `jobs` when more than one runs (`parallel.maxJobs`).
- A running review (`watcher.prs[]`) and the builder's job (`builderDetail.job`) may carry `model` and `account`. The page shows them as "Fable on the review account" on the row and in the log's title.
- `builderDetail.queue`: `[{ "kind": "merge|fix|finish|build", "target": "2341", "title": "...", "why": "..." }]` in the order the builder will start them. The Builder page shows the first 8 as "Next in line".
- `upNext`: `{ "build": [{ "n": 2374, "title": "...", "why": "Starts when the builder is free.", "stuck": false }], "review": [{ "n": 1211, "repo": "docs", "title": "...", "why": "...", "status": "stuck" }] }`, what you picked with Do next, in your order. `why` says in plain words why it has not started yet (running now, waits for the running job or a running review, or what it waits on). The Builder and Reviews pages show it as "Up next" with up, down and remove, which send `order <build|review> <n,n,...|none>` (the brain refuses a number that isn't queued). With `upNext` present, issue rows and waiting review rows get a "Do next" button: `build <n>` or `review <n>`, which put the item first. `stuck: true` (or `status: "stuck"`) shows the line in amber (it won't start as things are). A review row may carry `repo`, for a PR of another repository with the same number: the link and a small repo name use it. The order verbs still go by number only, so two queued PRs with the same number in different repositories cannot be told apart. Without `upNext` the page shows neither.
- `modes` (optional, 2.32): In `builder`, `selective` limits new builds only: a brain keeps fixing, unblocking and merging the owner's open PRs. `{ "reviews": View, "builder": View }`, each part's mode and picks. View is `{ "mode": "auto" | "selective", "since", "picks": [{ "key", "n", "repo", "kind", "title", "state", "why", "at", "doneAt" }], "left", "running", "next", "held", "done", "finished", "line" }`. `key` is `owner/repo#n` for reviews and the number for the builder; `kind` (builder only) is `pr` or `issue`; `state` is `running`, `next`, `held` (can't start, `why` says why) or `done`. `line` is the plain sentence shown under the switch. In Selective a brain starts no model work that is not an open pick (the builder still merges approved green PRs and follows a picked issue's PR until it merges; a review's approval check still runs so a posted review can finish) and marks a pick done itself, also when its PR merges or closes first. The page sends `mode <reviews|builder> <auto|selective> <keep|empty>` (keep turns Up next into picks), `pick builder <n>`, `unpick <reviews|builder> <n|owner/repo#n>` and `picks-clear <reviews|builder> <done|all>`; while a part is Selective, `review` and `build` also add a pick. `core/modes.mjs` holds the rules for any brain that copies it; a brain keeps them in its own control file under `modes`. Without `modes` the page shows no mode control. A pick may carry `label`, a word or two shown instead of Next ("Waits"). A view may carry `also`: `{ "title", "line", "items": [{ "ref", "title", "url", "state": "moving|waits|parked|stuck|done", "why" }] }`, what the brain lets start beside the picks; `line` belongs in the view's own `line` too.
- `builder.enabled` (optional): `false` while `control.builder.state` is `on` means the brain's own setting keeps the builder off. The page then says Not working instead of On.
- `parts` (optional): `[{ "name": "Merges", "state": "on|off|waiting|paused|stopped", "line": "...", "page": "builder/prs" }]`, work without a switch of its own on the page. Each is one line under Running now on the Overview, after the switches; `line` says in plain words what it does or why it does nothing.
- `builderDetail.skipped`: the assigned issues the builder won't build now, under the queue, grouped by what you do with them:

  ```json
  { "issue": 490, "title": "...", "reason": "labelled Blocked", "group": "waiting", "who": "Maya",
    "line": "Blocked: waits on Maya to answer Spec 12.", "link": { "label": "Spec 12", "url": "https://..." },
    "actions": ["close", "hide"], "tell": null, "closeText": "Closing this, it's no longer needed." }
  ```

  `group` is `close` (nothing at all is left), `waiting` (a person, PR or docs issue acts first; `who` sub-groups them), `call` (you decide), `notcode` (a run, a setting or a bot report) or `hidden` (on your skip list). `line` is one plain sentence; `reason` is the full text behind the row's details toggle. `actions` are the buttons the row gets, each a verb the brain accepts: `build <n>`, `okay <n>` (take a hold label off, then build), `tell <n> <text>` (save an instruction for the issue's next build, then build), `close <n> <text>` (close with that comment; the page confirms first and lets you edit `closeText`), `hide <n>` and `unhide <n>`. The "close" group gets a "Close all" button with one confirm listing every issue. Only `issue`, `title` and `reason` are required: a row without `group` shows under "Needs your call" with no buttons.
  A `call` row may carry `note`: `{ "lines": [{ "k": "What it asks", "v": "..." }, ...], "stale": false }`, a short hint the brain had a model write from the issue. The page shows the last line (the recommendation) folded, with an expand for the rest, and says it is a hint. `stale: true` means the issue changed since and a new note is coming. A row whose `actions` hold both `okay` and `tell` gets a Tell form whose button reads Save and okay it: the brain's `tell <n> <text>` saves the instruction and okays the issue in one step.
  A `call` row may instead carry `decision`, a brief an agent researched, so you decide without opening the issue: `{ "id": "1765990000000", "what", "seen", "question", "why", "sure": "high|medium|low", "pick": 0, "stale": false, "by", "options": [{ "title", "what", "risk", "act": "build|ask|close|later", "text", "who", "whoName" }], "sources": [{ "quote", "file" }] }` with 2 to 4 options. The page shows the question and the best option (`pick`) with one button; See options opens them all. `sure: "high"` rows come first with a Build all button. A button sends `decide <issue> <option number> <id>`. `text` is the instruction for the builder, or the exact comment an `ask` or `close` posts; the page shows that comment and asks first. The brain only saves the choice and answers at once; it sends it in the background and tries again by itself. `decide-all <issue:option:id,...>` saves up to 40. `decide-drop <issue>` takes back one that failed. `decide-list` prints `builderDetail.decisions` as JSON, so the page can follow the sending without the whole state: `[{ "issue", "title", "choice", "act", "whoName", "id", "status": "waiting|sending|done|failed", "text", "at", "doneAt" }]`, where `text` says what happened or why not. The page shows them as Your decisions. The brain refuses an `id` that is not the current brief. `stale: true` (the issue changed) turns the buttons off until a new brief comes. The starter builder sends these rows only with `decisions.on` in its config (see builder/README.md, Decision briefs).
- `buildQueue` (optional): Up next and Next in line as one list, in the order the builder takes the work: what runs now, then PR jobs (a merge first), then your picks in your order, then the builder's own picks. Each row:

  ```json
  { "n": 433, "pr": null, "title": "...", "kind": "build", "source": "you", "status": "queued", "pos": 4,
    "when": "After the one above.", "what": "Builds issue 433." }
  ```

  `kind` is `build`, `fix`, `finish` or `merge`; `source` is `you` (from `buildFirst`) or `auto`; `status` is `running`, `queued` or `stuck` (a pick that won't start as things are: no `pos`, listed last, `what` says why). `when` says when it starts (the running job, running reviews, the account limit) and `what` is the builder's own reason. With `buildQueue` present the Builder page shows one "Build queue" card instead of "Up next" and the Next in line list: your picks get up, down and remove (`order build <list>`), the builder's own build picks get Do next, and the issues it won't build stay below under "Not building now".
- `issueSync`: the daily check of your open issues against the newest docs and code. The Builder page shows it as an "Issue sync" card with a Sync now button; without `issueSync` the card is hidden.

  ```json
  { "on": true, "post": true, "rewrite": true, "at": "07:30", "status": "done", "phase": "", "startedAt": "2026-12-07T01:30:03Z", "finishedAt": "2026-12-07T01:41:50Z",
    "dry": false, "line": "38 checked · 3 answered · 2 already done · 1 doc changed", "error": null, "docsSha": "a41c9e2", "devSha": "5be07d3c1",
    "counts": { "checked": 38, "answered": 3, "done": 2, "docchanged": 1 }, "previous": null,
    "items": [{ "id": "storefront:402", "repo": "storefront", "issue": 402, "title": "...", "url": "https://...", "his": true, "verdict": "answered",
      "why": "Spec 77 was answered.", "evidence": { "ref": "77", "url": "https://...", "label": "Spec 77" },
      "action": "done", "actionNote": "took Blocked off and commented", "kind": null, "newText": null, "comment": null, "carried": false }] }
  ```

  `status` is `running|done|waiting|failed|never` (`waiting`: the model step had no room on the accounts; `resumeAt` says when it runs again by itself and `line` says so in words); `phase` says the step while it runs; `at` is the daily time in the page's zone; `on` and `post` are the two Settings switches. Each item has a `verdict` (`answered`, `done`, `docchanged`, `failed`) and an `action`: `done` (it posted, `actionNote` says what), `proposed` (waits for the Okay button; `comment` holds the text), `close-proposed` (a finished issue of yours: it shows in Next in line under Close it, closing needs your Okay there), `skipped`, `failed` or `none`. The Okay button sends `sync-apply <repo>:<n>` (for example `storefront:415`) after a confirm that shows the comment; Sync now sends `sync`, and the brain refuses a second one while one runs. A proposal from an earlier run that still waits stays on the list with `carried: true`. `rewrite` is a third Settings switch. For an issue of yours whose docs line changed (`verdict: docchanged`), the issue text itself is rewritten: `kind` says what that means (`plain`: same ask, it builds normally; `look`: the ask changed, it also gets Needs review; `unblocked`: Blocked comes off; `close`: it moves to Close it), `actionNote` says what happened (for example "updated, builds normally"), and while the Okay is pending `newText` holds the new issue text.
- `issueAnalysis` (optional, 2.32): `{ "on": true, "screenedAt": ISO | null, "counts": { "direct", "action", "module", "aware" } | null, "analysed": 12, "running": false, "asked": 0, "cap": 0, "backfill": true, "backfilled": 10, "lastPass": ISO | null, "paused": "waiting for the builder's job to finish" | null, "stats": { "relevant", "analysed", "light", "deep", "remaining", "runs", "listUsd", "paidUsd", "paidRuns" } | null }` (`cap` is the backfill limit setting, 0 = no limit; `backfill` false = older issues are not analysed). `core/issue-analysis.mjs` `queueOf` takes the same two values. With it the Builder page shows the Analysis tab. The rows themselves are not in the state: the page asks `analysis-list` (no arguments; answers `{ ...the same fields, "groups": [{ "id", "name", "rows": [{ "key": "docs#12", "title", "url", "group", "why": [text], "updatedAt", "analysedAt", "class", "still", "next", "changed", "moved", "queued" }] }] }`), `analysis-get <key>` (`{ "ok", "key", "title", "url", "group", "why", "current": { "at", "by", "reason", "summary", "still", "findings": [{ "text" }], "actions": [{ "text", "who" }], "blockers": [{ "text", "who" }], "class", "classWhy", "sources": [{ "quote", "file", "ok" }] } | null, "history": [...], "queued", "moved": { "docs", "code" } | null, "changed" }`) and `analysis-redo <key>` (`{ "ok", "output" }`, saves the request only). A key is the repository name and the number, `<name>#<n>`. `core/issue-analysis.mjs` builds these shapes.
- `issuePriority` (optional, 2.31): `{ "at": ISO, "today": "2026-12-16", "dueSoonDays": 3, "repo": "owner/main", "repos": ["owner/main", "owner/docs"], "error": "..." (optional), "items": [...] }`. With it the Builder page shows a priority and a deadline on each issue and the Priorities and deadlines card. `today` is the calendar day in the owner's time zone and `repo` the repository of rows that name none. `items` holds only the issues with a priority other than normal or a deadline: `{ "repo", "n", "title", "url", "priority": "urgent|high|normal|low", "due": "2026-12-17" | null, "badDue" (a deadline line that can't be read), "stage": "overdue|today|tomorrow|soon" | null, "mine", "who": ["Maya"], "held": "why" | null, "working": "PR 12 is open" | null, "queued": "Number 2 in the build queue" | null, "why" }`. `buildQueue` rows may also carry `priority`, `due` and `whyNext` (one sentence shown under the row). `core/issue-priority.mjs` has the order, the stages and the warning cards (`warningCards`), and `core/issue-priority-gh.mjs` the GitHub reads and writes; a brain can copy both. Each card has a steady `key` and a `fix` that changes only with the stage, so the desktop app notifies once per stage.
- `seats` (2.29): `[{ "id", "label", "models": [ids], "meter": "none", "resting": { "until", "why" } | null, "endsAt", "daysLeft", "ended", "remindDays", "remind", "credits": {...} | null }]`, one per provider with a `seat` in the local route config (see core/README.md, Seats). The Accounts page draws one card per seat with no usage bar, unless `credits` is set (2.30, a seat with a credit allowance): `{ "total", "remaining", "used", "usedPct", "price": { "usd", "at" } | null, "usdPerCredit", "usedUsd", "source": "estimate" | "corrected", "calib", "reading": { "at", "remaining" } | null, "cycleStart", "resetAt", "daysToReset", "burnPerDay", "basisHours", "runOutAt", "lastsToReset", "unpricedTokens", "sourcesFound", "sources" }`, from `core/seat-credits.mjs`; `meter` is then `"credits"`. The panel saves a typed console reading itself (`/api/do` verb `seat-credits`, args `[provider id, number]`), and the seat price the same way (verb `seat-price`, args `[provider id, dollars for one cycle]`), so no brain needs to handle either. Its reminder cards go in `needsYou` (`core/seat-state.mjs` returns both). The OpenRouter card and the `route.openrouter.*` set keys were removed in 2.29; a brain that still sends `routing.prefs.openrouter` or `openrouter` is ignored.

### Running work

```json
"reviews": { "headline": "Reviewing 2 PRs side by side · 1 waiting", "checkedMin": 1, "held": 0 },
"watcher": { "prs": [
  { "n": 1203, "repo": "storefront", "title": "...", "status": "active", "step": "reading the diff",
    "lane": "standard", "elapsed": 14, "typical": 25, "by": "15:10", "over": false }
] },
"builder": { "eligible": 2, "checkedMin": 2, "buildFirst": [409], "pausedUntil": null },
"builderDetail": {
  "job": { "kind": "build", "target": 418, "title": "...", "step": "running tests", "elapsed": 23, "quietMin": 1, "runDir": "run-418",
    "receipt": { "chars": 18000, "lessons": 6 }, "notes": 0 },
  "openPrs": [{ "n": 1196, "issue": 411, "title": "...", "decision": "APPROVED", "wait": "CI on the latest push", "reviewWait": false, "held": null }]
}
```

`status: "active"` items get a progress bar (`elapsed` against `typical`). A `job` is the builder's one running job. `quietMin` of 20 or more shows a "may be stuck" warning. Optional `receipt` (`chars`, `lessons`: what the job was given) shows as "Given: 18k chars, 6 lessons", and `notes` counts the steering notes sent to it.

### Accounts, limits and settings (optional)

`accounts` (`key`, `dir` the account's config folder, `email`, `role`, `doingNow`, `login`, `loginExpires` a date (when the long-lived token or, with `signIn`, the interactive sign-in ends), `signIn` optional: the command that signs this account in again (an interactive login ends at its time limit; the page shows it with a Copy button and never runs it), `fiveHour`, `week`, `fiveResets`, `weekResets`, `readAt` when its limits were read), `usage` (`at`, `codex`), `routing` (`prefs`, `picks`, `isDefault`), `settings` (key to value) and `modelChoices` fill the Accounts and Settings pages. Leave them out and those pages show "No reading yet". The values are fractions from 0 to 1, and times are ISO strings or epoch milliseconds.

**This week** (top of Accounts, and the same rows on Overview) draws one row per account from these fields: `week` and `weekResets` for each of `accounts`, `usage.codex`, and `seats[].credits` (`usedPct`, `resetAt`, `burnPerDay`, `total`). Where it lands at its reset comes from `providerRouting.plan` when the brain sends it (`landsAt`, `runsOutAt` and the sentence `next`, matched to a row by provider id or label; `rule` shows once under the rows; see "The plan" below). Without a plan the page works it out from `extra.usageHistory` since the account's last reset (up to 24 hours, at least 3 hours of readings); with fewer readings the row shows only used now and the reset. A provider that only the plan lists, with `used` and `resetsAt`, still gets a row. Nothing here is required.

The starter builder (`builder/brain.mjs`) fills `accounts` itself when its config has `"router": true`: one entry per account in `core/route.config.json` with `key`, `dir`, `role: "builder"`, `doingNow` (an array), `fiveHour`, `week`, `fiveResets`, `weekResets` (epoch milliseconds) and `readAt`, taken from the usage meter cache (`core/meter.mjs`, see `core/README.md`). An account that could not be read has `usageError` (and `login: "expired"` when its login ran out). It adds no email and no `routing`.

The starter builder's Settings catalog also offers boolean `builder.merge.foldStacked` (default `true`), under Merging. It only acts when `merge.enabled` is on in the local builder config. Stacks fold into a same-repository open base PR with the ordinary green-check rule, known clean mergeability, no draft, unresolved thread, standing change request or hold; separate approval is not required. Fold attempts are saved once per head, and history/logs say `folded into PR N`. Refusals wait for a new commit. The base's earlier human reviewers are notified and requested again.

Shared routing returns the selected `provider`, `model`, `account`, `builder` (`claude` or `cli`), `rung`, `hold`, `why` and `waitUntil`. Every configured provider is eligible for every role when its models and tools meet the job's requirements. Runners resolve commands and arguments again from the local route config, run without a shell, and enforce the configured timeout. No command or argv belongs in panel state. CLI runs use the same `result.json`, heartbeat and `runner_exit` contract as Claude runs. Running jobs and history may carry `provider`, `builder` and `tool` provenance.

Existing account-only configs still work. Deprecated `otherBuilder` configs are adapted into a CLI provider with their existing kinds and sizes; older brains may still return `builder: "other"`. Starter jobs get a size only from exactly one label matched by local `sizeLabels`; missing or ambiguous sizes do not default to light. See [the builder guide](../builder/README.md#provider-routing).

### Who does the work (optional)

`providerRouting` adds four role choices to Settings and one summary line to Overview. Starter brains obtain it from `routingState({ config, usage, now, history })` in `core/route.mjs`:

```json
"providerRouting": {
  "providers": [
    {
      "id": "main", "label": "Claude", "kind": "claude",
      "models": [{ "id": "opus", "tier": 4 }, { "id": "sonnet", "tier": 3 }],
      "tools": ["pen", "browser"], "room": "room available"
    },
    {
      "id": "coding", "label": "Coding CLI", "kind": "cli",
      "models": [{ "id": "coding-model", "tier": 4 }],
      "tools": ["browser"], "room": "unknown"
    }
  ],
  "roles": {
    "builder": { "pick": "auto", "fallbackToAuto": false, "auto": { "provider": "main", "model": "opus", "hold": false, "why": "meets the job requirements" } },
    "reviewer": { "pick": "coding/coding-model", "fallbackToAuto": false, "auto": { "provider": "main", "model": "opus", "hold": false } },
    "quick": { "pick": "auto", "fallbackToAuto": false, "auto": { "provider": "main", "model": "sonnet", "hold": false } },
    "live": { "pick": "auto", "fallbackToAuto": false, "auto": { "provider": "main", "model": "opus", "hold": false } }
  }
}
```

- `providers` is a read-only inventory in configured order. It exposes only `id`, `label`, `kind`, `models` (`id`, tier 1–4), `tools` and plain-text `room`. Unknown or stale meter readings must say unknown, not claim available room. Commands, arguments, meter paths, account folders and credentials are omitted.
- All four roles default to `auto`. A fixed pick is `<provider>/<model>`; a model may itself contain `/`. `fallbackToAuto` defaults to false and appears only for fixed picks. A fixed choice waits when it cannot serve the job unless fallback is enabled. A removed fixed provider/model stays visible as unavailable rather than silently becoming Auto.
- `auto` is the router's result for a representative job with that role set to Auto. It describes what Auto would choose now, including `hold`, `why` and `waitUntil` when it would wait. A real job still checks its own size, required tools and model restrictions.
- Quick's Auto example uses synthetic check counts, not a merge decision. Provider room and Builder Auto reflect temporary builder quota pauses. A provider summary is advisory only; it never authorizes approval or merge.
- The page sends only `set route.roles.<builder|reviewer|quick|live>.pick <auto|provider/model>` or `set route.roles.<role>.fallbackToAuto <on|off>`. The server validates the key and pair against the local route config before starting the brain; starter brains validate again. Custom brains must enforce the same boundary. Setting fallback requires a fixed pick.
- Provider commands, paths, models, tiers, tools and meters are edited locally, never through panel settings, `setKeys`, `rule.*`, or saved role overrides. Role overrides are saved separately in `route-settings.json` under the Pitwall data folder; the local provider config remains authoritative.

Two optional fields (2.18.0) let a brain explain its choices:

```json
"providerRouting": {
  "readOnly": true,
  "providers": [ ... ], "roles": { "builder": { "pick": "auto", "auto": { "provider": "codex", "model": "gpt-6.2-sol", "hold": false, "why": "..." } } },
  "decisions": {
    "now": [{ "kind": "fix", "lane": "light", "label": "Light fix", "provider": "codex", "providerLabel": "Codex", "model": "codex-strong", "modelName": "gpt-6.2-sol high",
              "hold": false, "why": "Best fit with room: 8 of 10 at light work, on pace.", "candidates": ["Codex gpt-6.2-sol: 8 of 10 at light work, score 8 (...)", "Claude review: no room (...)"] }],
    "recent": [{ "at": "2026-12-11T05:12:08Z", "target": "2794", "kind": "fix", "lane": "light", "provider": "codex", "providerLabel": "Codex", "model": "codex-strong", "modelName": "gpt-6.2-sol high", "hold": false, "why": "...", "candidates": ["..."] }]
  }
}
```

- `decisions.now`: sample jobs routed now, in the order to show them. `recent`: the last real decisions, newest first (the page shows what it is sent; 15 is a good number). Each row has `kind`, optional `lane` and `label` (the page writes "Light fix" from them when `label` is missing), `provider`, `providerLabel`, `model`, `modelName` (shown instead of `model` when present), `hold` (true: no provider has room), `why` (one plain sentence) and `candidates` (one plain line per provider compared: its score, or why it could not take the job). Recent rows add `at` (ISO time, shown in the page's zone) and `target` (the issue or PR number, or null). All text is shown as text, never as HTML.
- The Overview line lists the role summary. Settings > Who does the work shows the sample jobs, folded; Activity shows `recent`, folded, as "Who got each job". Each row opens to its candidates.
- `readOnly: true`: the brain picks providers by itself. The page shows only the roles sent, as text with their `auto` choice and `why`, offers no role pickers or fallback switches, and keeps the account buttons, the Codex cap and the fallback ladder, which still steer that brain. Without `readOnly`, `roles` means the panel controls the roles, as below.
- Starter brains send `decisions` from `routingState()` when the route config has an `engine` (see [the core guide](../core/README.md#provider-engine-optional)); `recent` comes from `provider-decisions.jsonl` in the Pitwall data folder, which the starter builder appends to. `decisions` may be sent with or without `roles`.

With `providerRouting.roles` and no `readOnly`, the page hides the legacy model-ceiling controls, account steering controls and fallback ladder. Add `keepLimits: true` when the brain obeys the role picks but still reads those controls itself: the page then shows the role pickers and keeps the limit controls too. The new role previews and provider inventory describe peer routing. Brains that omit the field keep the older optional contracts below.

#### The plan: where each account lands (optional, 2.31)

`providerRouting.plan` (from `routingState()`, unless the route config has `"steer": false`) says in plain words how the work is shared across accounts. The rule is one sentence in `rule`. `accounts` has one row per provider with a usage meter:

```json
"plan": {
  "rule": "New work goes first to the account with the most unused limit for the time left before its reset, if it can do the job well.",
  "accounts": [
    { "id": "main", "label": "Claude", "used": 0.82, "resetsAt": 1797739200000, "landsAt": 1, "leaves": 0, "runsOutAt": 1797600000000,
      "keptForChats": 0.06, "need": 0.4, "rank": 2, "next": "Gets less new work: at this pace it runs out Thu 18:40, before its reset. Keeps 6% for your own chats." },
    { "id": "review", "label": "Claude review", "used": 0.22, "resetsAt": 1797876000000, "landsAt": 0.55, "leaves": 0.45, "runsOutAt": null,
      "keptForChats": 0, "need": 1.1, "rank": 1, "next": "First in line for new work: 78% left until Tue 00:00, about 45% would be lost at this pace." }
  ]
}
```

- `used`: share of the week used now (0 to 1; for a seat with credits, the share of its credits). `resetsAt`: epoch ms. `landsAt`: where the week ends at the recent pace. `leaves`: the share that would be lost at the reset. `runsOutAt`: when it would run out before its reset at the recent pace, else null.
- `keptForChats`: the share kept free for your own chats (route config `steer.ownUse`, share per hour). `need`: jobs per hour it has to take to use its week by its reset (the number the rule compares). `partial`: true = it takes only some kinds of work, so it cannot keep everything going alone. `rank`: 1 = first in line for new work, null = takes none now.
- `next`: one sentence for the page. All fields are optional; a page shows `next` under each account and the `rule` once.

Each route result may also carry `steerWhy`: one sentence on why that account got the job over the next one, for example "Claude review needs about 1.1 jobs an hour to use its week by its reset, more than Claude (10 jobs a day)". Route config `steer` (optional): `false` turns the rule off (the older order by pace state, then most room), or `{ closeBand, minHours, chatMargin, reserveHours, chatHardHours, rateHours, optionalBelow, ownUse: { <provider id>: share per hour } }` (defaults in `core/steer.mjs`). Nothing in it runs a program, and the panel cannot set it.

### Where it went (optional, its own call)

The Accounts page can show which jobs used each account's limits: "account one is at 70%, what took it?". This is not part of `--json`: scanning run logs is slow, and `--json` must stay fast. The server calls `<brain> usage --json` only while the Accounts page is open, at most once a minute, and keeps the last good answer. A brain that doesn't know the verb (any non-JSON answer) simply gets no section.

Print one object, `{ "usageBreakdown": { ... } }`:

- `at`: when this was worked out. `readingAt` (optional): when the limits were read.
- `accounts`: one entry per account or provider, in the order to show them. Each has `key`, `name` (shown as is, so the brain names its own providers), an optional `note` (one plain sentence on how the shares were worked out) and `windows`.
- A window has `label` (such as `5 h` or `Week`), `used` (the meter reading, a fraction from 0 to 1), `resetsAt`, `items`, `other` and `estimated` (true when the shares are estimates or were scaled down to fit the reading). For a window counted in dollars, add `usedUsd` and `capUsd`, and the page writes "$1.39 of $5".
- An item is one kind of work on one target: `label` (such as `PR 2666` or `Issue 2613`), `group` (the same for every item of one target, so a PR's review, fix and merge are listed together), `kind` (`review`, `build`, `fix`, `merge`, `chore`, or any short word), `model`, `share` (fraction of the window), `usd`, `link` (an `https:` URL or null), `runs` (how many runs) and `running` (true while one still runs).
- `other` is the rest: your own sessions and anything not logged. The brain makes the items plus `other` add up to `used`: when the logged jobs come to more than the reading, it scales them down and sets `estimated`.

The page draws one stacked bar per window, one colour per kind (the same colour on every bar) and grey for Other, then the targets ranked by share with their percent and dollars.

### If limits run low (optional, its own call)

The Overview shows one line under the limit tiles: "Limits fine: every job runs normally", or which jobs run differently and why, or that a window will run out before it resets. The Accounts and limits page lists the fallback steps in plain words, with the jobs that use each step now. Both come from `<brain> ladder --json`, which the server calls at most every 30 seconds and keeps the last good answer. A brain that doesn't know the verb (any non-JSON answer) gets no line and no card; the Overview tiles stay.

Print one object:

- `at`: when the limits were read.
- `rows`: what the router would pick now for each kind of job, one row per kind and size. A row has `kind` (`review`, `build`, `fix`, `merge` or any short word), `lane` (the size, or null), `rung` (the step, 1 to 5; 0 means no fresh reading, so the router used its default and the page says it can't tell), `model`, `account` (an account key), and optionally `draftOnly` (the tool that drafts on step 4), `waitUntil` (when a step 5 job may start), `after` (the account's 5 hour use after this job, a fraction) and `cause` (rows past step 1: `account`, `window` `"5 h"` or `"week"`, `used`, `resetsAt`: the window of the job's usual account that made it move; null when the brain can't tell, and the page says "an account is nearly full"). A row that could not be worked out has `error` instead, and the page says it could not be checked, never "fine".
- The legacy steps are: 1 the usual model on the account with the most room, 2 fewer jobs at once, 3 one model step down, 4 the brain's configured fallback, 5 wait for the reset. `steps` (optional, five short names) renames them. `draftOnly` still describes a draft when an older brain explicitly requests that behavior; it is not a restriction on provider roles.
- `names` (optional): a display name per account key, such as `{ "primary": "Primary" }`.
- `prs` (optional, top level): your open PRs, each `{ n, title, url, decision, draft, base, ci }` (`decision` as GitHub gives it, `base` the branch it merges into, `ci` one of `green`, `red`, `waiting`, `none`). The Overview shows one line counting them. Leave it out and there is no line.
- `pacing` (optional): `{ "target": 0.98, "windows": [...] }`, one window per paid week (an account, or another tool such as Codex): `key`, `name`, `state` (`"on"`, `"fast"` spending faster than its budget, `"behind"` its leftover would expire, `"out"` at its goal), `used`, `goal`, `line` (where an even spend would be now), `perHour` (the recent spend, or null), `budgetPerHour` (what is left to the goal over the hours to the reset), `projected` (where it ends at the recent pace), `expires` (the share that would go unused), `hoursLeft`, `resetsAt` and `why`. A row the daily allowance holds may carry `paceHold: true`: the page then says it waits for today's allowance, not for a reset. Windows also have `runsOut` (at the recent rate the week reaches 100%, or its lower cap, before it resets; a warning only), `runsOutAt` (when, epoch ms, or null), `earlyH` and `early` (more than a day before its reset: the page's run-out warning). Since 2.28.0 each window may carry `allowance`: `{ "share", "limit", "ahead", "spent", "left", "room", "reserve", "lastDay", "since", "nextAt", "nextClock", "resetsAt", "daysLeft", "next": { "build": { "fits", "at" }, "review": { "fits", "at" } } }` (shares of the week, 0 to 1; times epoch ms) and `unusedAtLastReset`: `{ "at", "unused" }` or null; and `pacing.allowance` is `{ "mode", "on" (true in spread), "aheadDays", "keepForChatsPct", "fixesWait", "buildsFirst", "chat", "since" }`. With them the Overview and Accounts show per provider "Today: used X of Y · resets in N days · next job fits / waits until HH:MM", and Accounts adds "Today you can use up to X (Y ahead of the even pace allowed)". The `brake` object of 2.26.0 is no longer read. Leave it out and the page shows the `forecasts` lines only. A brain without the `ladder` verb may send the same `pacing` object in its state instead (the starter brains do); the page then shows only the pace lines.
- `forecasts` (optional): one entry per account window: `account`, `name`, `window` (`"5 h"` or `"week"`), `used`, `limit` (where the router stops, 1 unless capped), `resetsAt`, `perHour` (the recent rise per hour, or null), `runsOutAt` (when it reaches `limit` at that pace, or null) and `basisHours` (how many hours of readings the pace comes from). The page warns only when `runsOutAt` comes before `resetsAt`. Send null rather than guess when there are too few readings. Leave `forecasts` out and the page shows no pace lines.
- `accounts` and `codex` (the readings) are accepted for older pages and not needed.

Values are fractions from 0 to 1, and times are ISO strings or epoch milliseconds.

### Settings the brain offers (optional)

```json
"rules": {
  "catalog": [
    { "key": "builder.capMin.fix", "group": "Builder", "section": "Time limits", "label": "Time cap for a fix",
      "help": "A fix job is stopped after this long.", "type": "num", "default": 50, "min": 5, "max": 600, "unit": "min" },
    { "key": "review.finishPopup", "group": "Reviews", "section": "Reviews", "label": "Pop-up when a review ends",
      "help": "A small window with a sound each time a review finishes.", "type": "bool", "default": true,
      "on": "You hear and see each finished review.", "off": "Reviews finish quietly." }
  ],
  "values": { "builder.capMin.fix": 40 },
  "reset": true
}
```

Each catalog entry with a `key` and a `section` becomes a row on the Settings page: the label, the help line, and a number box (`type: "num"`, with `min`, `max`, `unit` and an optional `zeroMeans` such as "no limit") or an On/Off switch (`type: "bool"`), a short text box (`type: "text"`; add `textKind: "phrase"` for one line with spaces such as a comment, or `textKind: "url"` for a web address of up to 400 characters, which the server passes on as one argument with no shell), or a row of buttons that picks one value (`type: "choice"`, with `choices` such as `["claude", "codex"]` and optional `choiceLabels` such as `{ "claude": "Claude" }`; the brain should refuse any other value). `values` holds what was changed; a missing value shows the `default`, and a changed one gets a "Changed" badge and its own Reset. A change sends `set rule.<key> <value>`, and the brain saves it where its agents read it.

Optional fields that make the page easier to read:

- `group`: the card the row sits in. Use a few plain groups (Builder, Reviews, Usage and accounts, ...); `section` then becomes a small heading inside the card. Without `group`, each `section` is its own card.
- `on` and `off`: one short sentence each, saying what happens when the switch is on and when it is off. The page shows the one that is true now under the label, and the other in the row's Details with `help`. Without them the page shows the first sentence of `help`. The page's search box matches `label`, `help`, `on`, `off`, `key`, `section`, `group` and the choice labels.
- `advanced`: `true` folds the row under "More settings" in its group, `false` keeps it in view when the group is opened. Groups start closed; a changed row is also listed under "You changed" at the top. Without it, numbers fold and switches, choices and text boxes show.
- `dropdown`: `true` shows a `choice` as a drop-down list instead of a row of buttons. Use it when there are more than about four choices.
- `choiceHelp`: one sentence per choice, such as `{ "empty": "Pushes an empty commit ..." }`. The page shows the sentence for the choice picked now, under the help line.
- `showWhen`: `{ "key": "<another row's key>", "is": ["comment"] }` shows the row only while that other row holds one of the listed values. The page puts it right under that row, indented, never under "More settings". A hidden row keeps its value, and **Reset all to defaults** still covers it. Use it for a box that only matters for one choice, such as the comment text under a method picker. An unknown `key` shows the row always.
- `readOnly`: `true` shows the value as text with no box, and `setIn` says where to change it (for example "the builder's config file, ci.trigger.command"). Use it for anything that runs on the PC, such as a command line: the page never sends a change for it, the server refuses `set` for a row the brain marks `readOnly` and for any key whose last part ends in `command`, and the brain must refuse it too.
- `confirm`: `{ "values": [...], "title": "...?", "text": "..." }` for a switch that acts in your name or runs something on the PC. On a `bool` entry it may also be just the sentence (`"confirm": "Turn on? The builder will merge approved PRs by itself."`): then turning it on is the risky value. Setting one of `values` asks first, with `text` as one plain sentence and Cancel as the default button; other values (turning it off) need no confirm. The page then sends `set <key> <value> confirmed`; the server refuses that value without the third argument, so an API call can't skip the step. Built in, whatever the brain sends: `reviewer.post` on, `builder.merge.whenHeld` `ai`, `builder.ci.trigger.method` `command`.

- `needs`: a sentence part naming what must be in a local config file before the switch can work, with the exact key: `"an agent command (selfHeal.command) in the builder's config file first"`. The page shows "Needs ...", and while the value is not `true` it disables the control. The server refuses any value but `false` for a row with `needs`, and the brain must refuse it too, reading its config again at that moment. Send the field only while something is missing. Use it for a command, a path, a login folder, a token or an address; never offer a row that takes one.
- `textKind: "repo"`: a text box for one repository as `owner/name`; the page checks the shape and the brain must check it again.

A Node brain can import `checkValue`, `checkNeeds` and `publicRow` from `core/settings-rows.mjs`: in its own catalog `needs` may then be a function of the config that returns the sentence or `null`. The starter brains do this.

#### Settings the panel keeps

Not from the brain: the server adds its own rows after the brain's, with keys that start with `panel.`; the rest of the key is the place in `config.json` (`panel.cleanup.on` is `cleanup.on`). They use the fields above. The server answers `set rule.panel.<path>` itself: it accepts only a listed row with an On/Off or a number in range, wants `confirmed` for a risky one, reads the file again, changes that one value and writes the file through a temporary file and a rename. A file that is not valid JSON is left alone. `defaults` also takes these keys out of the file, after a copy. A brain's own row whose key starts with `panel.` is dropped. The list is `ROWS` in `server/panel-settings.mjs`.

`"reset": true` in `rules` says the brain answers `defaults`, and the page shows **Reset all to defaults**. The page lists every change first and asks before it sends the command.

### Who opened what (optional)

```json
"authors": { "me": "octocat", "pr": { "1203": "alice" }, "issue": { "409": "octocat" } }
```

Every PR and issue link then shows its author, or "you" for `me`. `builder.capped` (`{ "starts": 20, "max": 20, "freesAt": "10:26 pm" }`) marks a builder that hit a daily job limit: the Builder page says when the next job can start, and each waiting PR says what happens to it next.

### History (`extra`)

A brain can send its own history. Otherwise the server reads the author's log folders (`paths` in `config.json`), which a new setup doesn't have.

```json
"extra": {
  "verdicts": [{ "t": "2026-11-28T08:00:00Z", "repo": "storefront", "n": 1190, "event": "APPROVE" }],
  "builds":   [{ "t": "...", "kind": "build", "target": 409, "outcome": "failed", "note": "tests failed", "minutes": 12,
                 "label": "run 123", "url": "https://..." }],
  "activity": [{ "t": "...", "src": "reviews", "text": "PR 1190: posted an approval" }],
  "activityAll": [],
  "usageHistory": [{ "at": "...", "primary": { "week": 0.4 }, "review": { "week": 0.3 }, "codex": 0.2 }],
  "stats": []
}
```

- `event`: `APPROVE`, `REQUEST_CHANGES` or `COMMENT` for actual GitHub events. The starter reviewer emits `SAVED` and `posted: false` when a review stays local, or `COMMENT` and `posted: true` after a successful comment. Its model's own `verdict` (`LOOKS_GOOD`, `CONCERNS`, `BLOCKERS`, or `HOLD` when docs first holds it for an open docs PR) is not a GitHub approval. Saved-only entries are excluded from posted review totals.
- `builds.outcome`: `failed`, `error`, `timeout` and `timed` (the page's word for "timed out") count as failed. `held`, `stopped`, `retry`, `skipped` and `cancelled` are not results and are left out of the daily counts. Anything else (`ok`, `finished`, `merged`, ...) counts as ok. `label` and `url` replace the default "issue N" or "PR N" link.
- `activity`: the last 2 days. `src` is `reviews`, `builder`, `autopilot` or `actions` (the page shows `actions` as "you"). A row may carry `tech: true` for an internal line (a file path, a process id, an exit code); the page hides those behind "Show technical lines", and also hides lines that look technical by themselves. The same line from the same source on one day is shown once with how many times it came, and days before today are folded. Put up to 30 days in `activityAll` and the "Show the last 7/30 days" button uses it.
- `stats`: 14 daily rows of `{ day, approve, changes, comment, ok, failed }`. Leave it out and the server works them out from `verdicts` and `builds`.
- `verdicts[]` may carry `round` (1 for the first review of that PR, 2 for the next, ...), `url` (the review on GitHub) and `author` (the PR's author). Review history groups verdicts by PR and shows "Round N" when a PR was reviewed more than once; without `round` it counts the verdicts it has. A row links to `url`, else to the PR. With no `author` the row shows none.

## Example

[`examples/minimal-brain.mjs`](../examples/minimal-brain.mjs) is about 100 lines. It watches one GitHub repository with `gh`:

- Failing checks become "Needs you" cards.
- PRs waiting for review more than two days become "Waiting on someone" cards.
- CI runs fill the builder chart and table.
- `pause`, `resume` and `stop` switch its two parts.

```powershell
$env:BRAIN_REPO = "cli/cli"
node examples/minimal-brain.mjs --json
```


## PR follow-up

**My PRs.** `control.prs` is its own switch: the builder's switch limits new builds, this one the work on the owner's open pull requests. A brain with one switch for both leaves it out; then the page shows no My PRs switch and no three blocks on the Overview. The parts and their order come from `core/lanes.mjs`.

`myPrs` (optional) fills the page: `{ "state", "at", "failed": [repositories GitHub did not answer for], "rows": [], "now": ["owner/repo#n"], "next": "owner/repo#n" or null, "off": [names of its parts switched off in Settings] }`. A row has `repo`, `n`, `title`, `url`, `draft`, `decision`, `status`, `waitsFor`, `by` (`pitwall`, `you`, `person`, `github`), `tone`, and optional `note`, `stillMin` (minutes with nothing changed, approved PRs only). `core/pr-line.mjs` works out the line and watches approved PRs that sit still.

`myPrs.jobs` (optional) contains the currently observed PR work: `repo`, numeric `target`, `kind` (fix, merge, finish, precheck or feedback), current `step`, `elapsed`, optional `model`, `account`, `runDir` for existing whitelisted logs, `events` (sanitized activity text), and `progress` with `elapsedSec`, optional measured `completed`/`total` and historical `samples`/`typicalMin`. Map by repo and PR number; do not infer percentage of work from time. An ETA is shown only with sufficient comparable results; otherwise report unknown. Other sessions remain separate.

`myPrs.focus` (optional): `{ "on": true, "line": "why", "offer": "the button's words" }`: while on, the brain starts no fix on PRs outside the owner's chosen work, and their rows have `by: "later"`. The page's button sends `prs-focus` with `on` or `off`. An approved PR that needs no work still merges.

For a brain with manual PR selection, report `myPrs.focus.mode: "manual"` and each row's `workSelected` boolean. Optional row `ownerHold` and `holdReason` explain explicit holds. The page can send `prs-focus` with one argument `pick:owner/repo#123` or `unpick:owner/repo#123`; the brain must validate its configured repository, current ownership and eligibility before changing future work. Older brains omit manual mode and retain the existing on/off controls. No pick changes GitHub approval or merge eligibility.

Workspace search uses only the already loaded catalog, queues, activities and settings. It sends the existing exact-head `review` action or default-repository `build` action only when an eligible result is explicitly selected; it makes no network calls while typing. Stale or monitor-only state exposes no queue action.

Without `myPrs`, these fields fill the list on the My PRs page (it used to be a page of its own, PR follow-up; `#follow-up` still opens it). Each optional `builderDetail.openPrs[]` record can include `progress` with a matching `head`, a `stage` (analysis, repair, tested, finding, waiting or failed), optional `provider`, `model`, `detail`, ISO timestamp `at`, and positive integer `passed` for tested work. Send short public summaries only. Omit local paths, commands, credentials and raw logs. Entries join to snapshot rows by PR URL and commit. No stage grants actions or proves GitHub readiness. A controller can set `control.builder.quotaLimited` with `light` and a plain-language `why` to explain partial availability while on.

A brain may supply `prs` as its separate open-PR snapshot. Each row has `n`, `title`, `url`, `base`, `head`, `draft` and any known `decision`, `ci`, or `changesBy`. Keep polling it when build work is paused. The current status rollup can show waiting or failing, but cannot prove required checks or permissions to merge.

Only report a fully verified candidate when the same head and base were checked recently (`checkedAt`, `checkedHead`), the PR is open and non-draft, and the host provides mergeability, unresolved thread count, required approvals and checks, and a positive protection verdict. Unknowns stay unknown. In compatibility mode `builderDetail.openPrs` is historical context only, and displays as a local record, not a live check. This page adds no write API, automation permission, approvals, pushes, or merges.

The optional `base.status` value `recovering` means a dependency is now up but the last base build failed and its scheduled retry has not succeeded. Do not show `ready` until the base actually reports it. Repeated attempts can stay in the Activity history without each becoming its own live alert.

Legacy brains can use core/build-work-selection.mjs to preserve follow-up priority when it can run, without letting a provider-specific pause starve other eligible issue builds. The picker changes no permissions, checks, or merge gates.

Legacy review send payloads are local intent, not evidence of a GitHub review. The fallback reader exposes them as `event: "SAVED", posted: false, publication: "unverified"`; they are excluded from posted-review totals and labelled as unverified.

## Starter review controls and monitoring

Starter watcher rows and queued reviews may include a target string of the form `owner/repo#123@<40 lowercase hex characters>`. Pass it as one argument to `review` or `review-stop`. A number alone is ambiguous across repositories and is refused there. A single-repo priority pick may still use a number. Skip applies to the selected commit, including while paused. A skipped commit remains in local state until superseded. The reviewer reads up to 10,000 open PRs per repository.

A monitoring-only controller may return `monitoring` with the watched repository name. The panel labels that mode and suppresses individual review controls. Guided Builder exposes only the Builder role. Setup keeps the local route file path out of panel input and returns only the preview choice and hold reason.

### Guided Auto in 2.21

Setup's generated Codex and Claude catalog enables quality-first routing. Local custom catalogs retain their policy and can enable `engine.qualityFirst` to rank by category capability and tier. The generated catalog checks Codex's recommended model and usage windows and Claude's known model aliases by CLI handshake. This does not test entitlement with a paid prompt. On older CLIs it can fall back to the configured models. Claude usage comes from recent structured rate events. Discovery is cached for one minute, measurements expire after an hour. Unknown capacity can run a primary job.

After compatibility checks, models within ten percentage points of a cap yield to alternatives in the same eligible band. On equal strength guided Auto favors Claude for reviews and text, then uses measured capacity, pace and catalog order. A reset makes a provider eligible on the next dispatch. Running work stays on its original provider. Required tools, floors, fixed picks and required checks still apply.

A routed starter reviewer can use the same local catalog with `router: true` and `setupRoute` pointing to the generated file. Enabling Builder alone does not enable Reviewer. A separate custom controller must adopt these routes itself.

A receipt's optional `advisor` is a request. The runner records `received`, `failed`, `timeout`, `oversize` or `skipped` in `guidance.json`. Only received suggestions are passed as untrusted context. This can spend a second provider call and share the task title and reason or up to 12,000 characters of the PR diff with the other configured coding provider. It requires measured headroom of at least ten percentage points. It never counts as verification, approval or permission to publish. To disable this, set `"guidance": false` at the top of the generated catalog. Setup preserves this opt-out when regenerating the catalog. Custom catalogs do not automatically share work.

A controller that supports manual usage refresh with provider-based routing can set `usage.canRefresh` to true. Monitoring-only connections never show a refresh action.

### Build readiness

The optional local builder setting `inferBuildLane` defaults to false. Explicit size labels win. With inference enabled, narrowly identified frontend tests and copy fixes may use light or words routing. Visual and ambiguous frontend work retains screen requirements. Queue adapters may use `queueTiming` for the existing `when` string. A reset is an estimate, never permission to publish. No new remote controls.

### Review catalog

Optional reviewCatalog may also carry open: every open PR of others that is not a draft, `{ repo, n, target, title, author, url, createdAt, requested, assigned, handled }` (`requested`: it asks for your review; `assigned`: it is assigned to you; `handled`: this version was reviewed or skipped). While reviews run only your picks, the Reviews page lists those that ask you or are assigned to you first, latest first, each with a button that sends `review <target>`, and folds the others. For a handled PR that still asks you the brain should accept that `review` and review it again. Without open the waiting reviews are the list.

Optional reviewCatalog contains repos (trusted owner/repository names) and rows with repo, n, head, title and target (owner/repository#number@40-character-lowercase-commit). The controller rechecks repository, PR status and commit before acting. Ambiguous numbers require a repository. watcher.prs and upNext.review carry status, why and optional draft provider. A draft is local evidence only. No model or command can be supplied by the form. Without a catalog the number-only form is retained.

### Independent checks

A review row can set verifying to true while the independent checker runs. The why field describes its progress or the hold. Optional builderChecks lists prepared issues with n, title (optional), by, checker and phase. A row may also carry writtenOffline (true when a coding agent wrote the patch on this PC and has not pushed it), missing (the checks not run yet, such as ["tests", "typecheck"]), pushedBy (the label of the check that is allowed to push, such as "Claude") and status (the last check result in a few words). Three more optional fields say where the patch stands: at (ISO time it was saved), checkedAt (ISO time its own check finished) and state (one of waiting, checked, dropped or superseded). The page shows the row as saved past work, never as running: when it was saved, what its check found and when, and what happens next (from the issue's hold line in builderDetail.skipped, or its place in buildQueue). When the writer's provider is out of limit (Codex from usage.codex, a seat from seats[]) the row says so. A row older than a day, or dropped or superseded, folds under "Older saved patches". Without at the page shows no age; without checkedAt or state a writtenOffline row reads "Waiting for its check". Display values are advisory. Controllers retain exclusive responsibility for tests, evidence, permissions and publication.

### Controller policy

Controllers can import the pure helpers in core/controller-policy.mjs. The optional reviews.headline reports waiting and held counts and ordered preferences; the page shows the preferences (after " | Codex preferences: ") under Settings > Who does what, beside the reviewer choice. Jobs still report the model actually used. Only trusted local configuration supplies ordered strong and max tiers. The first eligible model wins, subject to fixed selections, explicit fallback and per-model or provider cooldowns. Review jobs inherit the configured effort.

For snapshot verification, pass an argument-based git runner bound to the isolated checkout and trusted origin. It must throw on failure. Supply the original head, current checkout, clean flag, branch, reported base and any previously pinned tip. Pin the returned tip for subsequent checks. A lagging base must be an ancestor with the same unique merge base. Recheck before publication. This check grants no publication rights.

### Review card text

Controllers may send label (current step), why (short summary), detail (list of plain-text facts) and blocked (required checks incomplete) on review rows. Only active jobs belong in Running now. A reset is a capacity estimate and must not imply a review will be published. Review status messages are display-only. A priority review can try a different checker once when new evidence is available, subject to the existing authorization, capacity, pause and publication checks.

### Optional review progress

Active review catalog rows can include `progress` in the catalog, watcher and priority lists. Send `startedAt` (ISO timestamp), `elapsedSec` (measured by the controller), optional `quietSec` since the latest output and a short `lastStep` label. Avoid sending raw logs. For estimates supply `typicalMin` and `samples` from at least five successful runs in that repository. These are estimates of total duration, never completion percentages. The optional local adapter in `core/review-progress.mjs` reads bounded log tails. Compute it once per refresh.

Active reviews, builder jobs and sync tasks may report integer `progress.completed` and `progress.total` for their current checklist. Active PR follow-up rows may report those counts alongside the stage in `progress`. The dashboard prefers these counts over duration comparisons. Time bars compare elapsed time to typical duration and can exceed 100%. They do not determine job status.

Controllers can use `verificationSteps` to report independent assessment, comparison, validation and submission. A helper collecting evidence does not count as a completed check. The optional `recoverEvidence` adapter in core/independent-check.mjs requires a read-only model runner, an eligibility guard and fresh context. It preserves the original checker and does not authorize publication.

### Confirmed review history

For local controllers without their own verdict history, append one JSON object per confirmed GitHub review to `review-receipts.jsonl` in the configured watcher directory. Include `repo` (repository folder prefix), `n` (PR number), `id` (review ID), `head` (40 character commit), `state` (APPROVED, CHANGES_REQUESTED or COMMENTED) and `t` (GitHub submission time in ISO format). Never log a pending request as a receipt. Duplicate IDs count once. Do not include review text or credentials.

### Scoped issue sync

Controllers may supply `issueSync.scope` as a short description, `scopeCounts` with focus, monitor and selected counts, `models` as display names, `progress` with completed and total, booleans `discover` and `create`, and a `discovery` object with status, pending file count, optional proposal and created entries (title and URL). Omit scope to use the original card. The dashboard never receives credentials or chooses a command.

The optional core/sync-policy.mjs functions classify issues using controller-supplied labels and patterns, distribute a finite budget, validate exact batch membership and check evidence. No function grants write access. Controllers must enforce their own permissions, freshness, independent checks, deduplication and safe retries. Discovery and creation require explicit controller configuration.

### Additional repositories

Local Setup stores a verified list in projects.json under the data directory. Each entry has repo (owner/name) and mode (monitor, draft, follow or build; every mode but monitor needs the locally configured projectDrafts adapter). Set primaryRepo for a custom controller. A controller must recheck permission, assignment, linked work, pause and claims before preparing local work. It can report project-work.json keyed by full repository with kind (issue or pr), n, at, stage and detail. This grants no publication rights. The panel refreshes up to 200 assigned issues and 200 open PRs per extra repository every three minutes, marking partial results. Each projects entry reports the default branch, assigned issues and the viewer's PRs. PR follow-up is informational.

A review may provide author and progress.logFile for an active run. Use the exact basename run-...-NUMBER.log from the configured watcher runs directory. A single active full repository, number and commit target must own the file. No number-only lookup is used on catalog rows.

Setup reports managedPrimary when primaryRepo is configured. Starter actions that would change the primary controller are then refused. Additional work requiring a design tool stays visible with a hold.

### Assigned builds

Local config projectBuildTargets maps owner/name to an integration branch. Only advertise entries supported by your installed adapter. With projectDrafts enabled, local Setup can switch those entries to build mode. The projects record includes base. The project worker requires a controller-supplied publish callback. It receives a job, folder, verified result and current() guard. The controller must verify identity, branch, claims, checks, assignment and no existing work again before pushing a new branch or creating a PR. Return a confirmed PR number. No merge is requested. A local-only result cannot be promoted automatically.

A repository in `follow` mode (Keep my PRs moving), or in `build` mode, can also be followed by a controller that runs `pass()` from `builder/repo-prs.mjs`. The decisions are the same for every repository; what differs is its policy: `base`, `merge` (`auto`, or `person` when only a person may merge there, with `mergeBy` as the name to show), `askFirst` (words in a title or label whose review points go to the owner first), `bots`, `updatesPerDay`, `updateGapHours`, `fixesPerDay` and `ignore` (PR numbers it never touches: their row says so and nothing else happens). Optional, per repository: `holdLabels` (more label names that hold a PR, like `Needs review`), `strictHolds` (a hold note anywhere holds it, in strong words only, like "don't merge", "hold this", "holding until" or "please hold", never inside code, a diagram, a quote line or quotation marks: any comment, review or thread, before the approvals too, and `pr.holdNotes`, which the controller fills from the PR body and its linked issues; it is lifted only when the same person approves later or writes a lifting word like "go ahead" later), `ownersGate` with `cto` and `unownedBy` (the controller fills `pr.owners` = `{ groups: [{ files, owners, secondary, away }], unowned, error }`: a group the author owns needs nothing more, any other group needs an approval from one of its owners, from a secondary owner only while `away` is true, or from `cto`; a file in `unowned` waits for `unownedBy`'s merge; a missing list or an `error` never merges), `precheck` (before a merge, or a ready row, the controller's `io.precheck(row, pr, policy)` runs once per PR head and base tip, `prs[key].pre`, and a failure holds the merge with its reason, in a dry run too) and `readyText` (the ready row's words when a person merges). Each pass reads the base branch's rule live (`pr.rules`: `approvals`, `lastPush`, `checks` for the required check names, `upToDate`, `codeOwners`) and `pr.reviewDecision`: a missing or red required check, a branch behind its base when the rule asks for it to be up to date, and GitHub's review decision `REVIEW_REQUIRED` or `CHANGES_REQUESTED` each hold the merge. Taking the base in is upkeep, not a fix round: when a conflicting PR's fix rounds wait (the daily cap, a tried fix, still red), a plain conflict still gets the base update within `updatesPerDay` and `updateGapHours`, and one that needs reading gets one merge-only job per commit (`prs[key].baseTried`), which is not counted in `fixes`, answers no point and leaves `handled` and the cards as they were. A fix job may return `decisions` (a list of texts, or of `{ "point" }`): points only the owner can settle. The PR then waits on the owner, with no review request and no merge, until the owner comments on it. A merge needs an approval from someone else on the newest commit (or on a commit that only base updates follow), the repository's own approval rules, at least one check and all of them green, and no open thread, change request or hold. The controller supplies `io`: reads, claims, the base update, the fix job, the merge and the review request. It must check that a base update leaves the PR's own change as it was (`samePatch()`) before it pushes. It reports `project-prs.json`: `checkedAt` and `prs` keyed `owner/name#n` with `n`, `why`, `on` (`you`, `person`, `job`, `ci`, `time` or `none`), `ready`, `at` and `head`. The panel shows it under the repository for an hour after `checkedAt`. With pick buttons on (`policy.cards`), each decision is a card in `prs[key].cards`: `id`, `point`, `question`, `label`, `link`, `raisedBy`, `options` (2 to 4, or none), `pick`, `why`, `evidence`, `derived` (true when its options were worked out from its own words), `optionsWait` (true once the controller can work out options for it), `optionsTried` (how often that failed, a failed call included, at most 3) and `status`. A card with the same words and no link (or the same link) as another is its twin and the two are one decision: the one kept has a pick in progress, else options, else the thread link, and takes over a posted state or a judged answer, never the old rule's "Answered before pick buttons" guess (`collapseCards()`). The same words on two threads stay two cards. A card with no options gets them through the optional `io.recard(row, pr, cards)`, which returns `[{ id, label, question, options, pick, why, evidence, raisedBy }]` for the cards it could read; a failed call backs off like the judge, and nothing is asked in a preview. Adding a repository picks `follow` when the local adapter is available, otherwise `monitor`.

The check before review (`scripts/pr-check.mjs`) writes `result.json` for each read: `short` (a follow-up), `coverageComplete`, `rules` (a key of what the readers are told to look for), `fullHead` (the commit of the last full read), `kept` (points kept with a proof, carried along) and `by` when a reader outside the script gave the answer. The next read is short only when `coverageComplete` is true and `rules` still matches.

More optional policy fields, all off by default: `holdPushes` (no push just for notes once enough approvals stand on the head), `keepCards` (near-repeat decision cards merge and an open one is never dropped), `reviewCheck` with `checkRounds` (default 3): review is asked only after `io.reviewCheck(row, pr, policy)` answers `{status: "clean"}`. It may also answer `findings` (with `findings`, each `severity`, `owner`, `risk`), `limit` or `error` (`retry: true` while it cannot run yet). Findings that are not the owner's start one fix job per head, given as `d.check`. The row keeps `check` and `checkRounds`. `io.reviewCheck` may answer `running` (nothing is kept) and `final: true` (no further try). A check that did not finish is never a pass: after `checkTries` (default 2) review is asked anyway, the row says it was not checked and the owner is told once. `checkIgnore` lists PR numbers the check leaves alone. `io.checkKey` gives a key for the PR's content (`patchKey` in core/pr-check.mjs), so a base merge or a new version number is not checked again. The preview says where a check would run.

The check's own config may also hold `references` (`[{repo, ref, paths, as}]`: documents kept in another repository, read only, shown to the readers under `_ref/<as>/`) and `brief` (lines naming what your own reviewers look for). There is no cost cap by default, so a reader reads everything; with `maxUsd` set, a reader it stops is asked once for what it has so far, and the run then counts as not full. In PR setup, `holdReviewers(pr)` in the settings keeps the reviewers of a ready PR waiting while it returns a reason.

**A check in parts (off by default).** `parts: true` shares one pull request among five readers, one job each, `readersAtOnce` (3) at a time. Each answer is saved in the check's folder as `part-<round>-<job>.json` and used again when a stopped check is started once more. A part that is not full is read again, then by the other model; a part with no finding is confirmed by the other model. `reader: {provider: "codex", command: ["codex"], model, effort}` lets Codex read, without a network and without writing; its sandbox can still read other files of your account, so use it for pull requests you trust. On Windows give `command` as the node program and Codex's `codex.js`. `--earlier <folder of the last check>` makes a check short when that one was whole and at most 30% of the change (or 150 lines) is new. `lowPriority: true` runs a check below your other programs. `result.json` then also holds `parts`, `short` and `partial`.

**An account at its usage limit.** The check, with or without parts, starts the stopped read again on the account the router names next, with the same model. When no Claude account has room and `reader.provider` is `codex`, Codex reads and does the second read. A point Codex turns down or calls extra stays open, and what Codex alone read counts as not full unless `reader.clears` is true. `result.json` says in `notes` what happened, and holds `retryAt` (a time) when the check needs an account that has no room now. A controller should start it again after `retryAt` and not count that run as a failed try: `io.reviewCheck` answers `{status: "error", retry: true, why}` until then.

Project adapters can use core/project-routing.mjs to validate paginated discussions and select independent routes for each stage. Supply eligible routes only, recheck controls inside the guard and report model, reason and coverage in the work detail. Keep prompts and discussions outside dashboard state.

### Usage mode, the run-out warning and held reviews (2.28.0, replaces the 2.26.0 pace brake)

`allowance.mode` is `free` (**Run free**, the default) or `spread` (**Make it last until reset**). In Run free nothing is held by pace: a job waits only when no provider has room (its week or 5 hour window full, or a cap). Each pacing window carries `earlyH` (hours between when it runs out at the recent rate and its reset) and `early` (more than 24 hours). `core/route.mjs` `runOutCards(pacing)` turns the early windows into one Needs you card ("Usage: at this rate Primary runs out on Wed 16 Dec (its week resets Sun 20 Dec), and Codex on ..."): owner `info` (Heads-up, not counted) unless one runs out within a day, `noHandoff: true`, `notes` saying what each button does, and the actions Pause all (`pause all`), Pause reviews only (`pause reviews`), Focus (go to Reviews) and, in Run free, Make it last until reset (`set rule.allowance.mode spread`), none of them primary; its words stay the same for the rest of the day (`memory`, `<data folder>/usage-card.json`) and the owner only goes up within a day; the server keys its "since" time on the card's `key`. The Overview and Accounts and limits show the same warning with the same buttons. The rest of this section applies in Make it last until reset.

`core/pace.mjs` `allowanceOf(window, opts)` works out one provider week's allowance for today (the day in `allowance.timeZone`, else this computer's): the room at the start of the day (or at the week's reset, or when the allowance was switched on, whichever is latest; `<data folder>/allowance-state.json` keeps that baseline), minus `keepForChatsPct` on the chat accounts (`allowance.chat`, default the reserve account, else the first account), divided by the days left to the reset, times 1 + `aheadDays`; on the last day before the reset, all of it. `allowanceGate(allowance, kind, { cost, buildCost, ... })` and the older name `brakeOf(window, kind, { allowance, size, buildsFirst, buildFirst, check, runAnyway })` say whether a job starts: a new build or review waits when its forecast cost (`jobWeekCost`, `allowance.costs` overrides) does not fit in what is left today; a review also leaves `buildCost` when builds go first; issues in Build first, fixes and finishes (unless `fixesWait`), merges, quick work and a builder's independent check never wait. A job bigger than a whole day's share starts as that day's first job. Both routers apply it per provider; when every provider that could take a job is held, the route answers `hold: true`, `paceHold: true`, `priority` (`priorityOf`: critical 1, fixes, finishes and merges 2, builds 3, reviews 4), `waitUntil` (at most 30 minutes ahead) and `brakes` with `state: "allowance"` (or `"reserve"`), `left`, `limit`, `spent`, `nextAt` and `forBuilds`. The meter keeps what a week left unused at each reset in `<data folder>/unused-at-reset.json`.

The settings live in `<data folder>/usage-settings.json`, written only through the brains' `set rule.<key>` with these keys: `allowance.mode` (`free` or `spread`), `allowance.fixesWait` (boolean), `allowance.aheadDays` (0 to 6), `allowance.keepForChatsPct` (0 to 50), `route.buildsFirst` (a review leaves room for one build, and while the builder runs a job the reviewer starts one review at a time), `jobs.advisor` (`critical`, `always` or `never`: Claude's advisor tool in background jobs), `jobs.tokenEconomizer` (off: jobs run with TE_DISABLE=1), `jobs.tokenEconomizerHoldout` (0 to 50, default 20: while it is on, that percent of jobs, picked at random, runs with TE_DISABLE=1 so AI efficiency can compare runs with and without it; the runner decides once per job and records the same answer) and `jobs.pinSubagents` (agents a job starts use the job's model). Each starter brain lists them once in `rules.catalog`.

`reviews.paceHeld` (optional): `[{ "repo", "n", "head", "why", "until" }]`, the reviews the daily allowance holds. They are queued, not failed: Reviews shows "N reviews waiting for today's allowance" with the reason, the Overview adds it to its review line, and AI efficiency does not count them as runs. Distinct from `reviews.capacity` (a provider's usage-limit refusal).

### Team and review focus (2.27.0, optional)

`team`: `{ "focus": null | { "people": ["login"], "hours": 4, "since": ISO, "until": ISO | null }, "people": [...], "timers": [0, 1, 2, 4, 8, 24, 72] }`. Each person is `{ "login", "focused", "counts": { "pending", "reviewing", "next", "needs", "held", "paused", "author", "approved" }, "prs": [{ "repo", "n", "title", "url", "target", "state", "why" }] }`, people in focus first, then by `pending`. `state` is one of `reviewing` (running now), `next` (picked with Do next), `needs` (waits for your review), `held` (the daily allowance holds it), `paused` (the focus pauses it), `author` (you reviewed this push; waits for the author) or `approved` (you approved this push). `pending` counts the first five. `target` (`owner/repo#n@<40 hex>`) is what the row's Do next sends; without a review catalog the number is sent. `core/focus.mjs` builds this from rows (`teamView`) and holds the rules, so another brain can copy it.

The page shows a Team card at the top of Reviews (each person with Focus or Add to focus, their PRs, and a timer), a "Focus: ..." pill on every page, a line in the Overview's Running now and in the Auto reviews headline. While a focus is active the brain starts only the focused people's PRs; the others stay queued with `state: "paused"` and the reason. A PR picked with Do next after the focus began still starts (keep the pick time; the starter reviewer stores it in `control.reviewFirstAt`); a pick from before it waits like the rest. Running reviews finish. The re-review rule, the daily allowance and every limit are unchanged: focus changes which PRs start, never how many or on which model. Keep the focus in its own small file written atomically (the starter reviewer: `<data folder>/focus.json`), so it survives restarts and every process reads the same one. Leave `team` out and the page shows no Team card.

### Held work and Run anyway

A job you asked for must never look ignored. Every queued row that waits can carry `hold`, and the page shows it on that row (Reviews, Up next, the Build queue, and the Overview for reviews you picked) with the reason, the next check in the panel's time zone and "Nothing failed".

`hold` (optional, on `upNext.review[]`, `upNext.build[]`, `buildQueue[]` and `watcher.prs[]` rows): `{ "reason", "why", "text", "until", "brakes", "roomFor", "picked", "actions", "runAnyway" }`.

- `reason`: `pace` (the daily allowance holds it) or anything else (`capacity` when no provider has room); for anything else the page shows `text` as it is.
- `brakes`: for `pace`, one entry per provider that holds it: `{ "provider", "label", "state": "allowance" | "reserve", "left", "limit", "spent", "nextAt", "forBuilds", "resetsAt" } (older brains: "fast" | "runsOut" with "runsOutAt")` (times in epoch ms). The page words the reason from these fields ("Today's allowance on Primary is used; it starts tomorrow at 00:00, when the next share opens"), so a brain never has to phrase it. `why` is the brain's own sentence, shown only when `brakes` is missing.
- `until`: when the brain checks it again (ISO). `picked`: a person asked for it (Do next, or a typed PR).
- `roomFor`: `[{ "id", "label" }]`, the providers that the allowance alone holds and that still have room. `actions` includes `"run-anyway"` when the brain accepts the override. With more than one provider the page also offers "Run on <label>".
- `runAnyway`: `{ "at", "provider"? }` while a Run anyway click waits for the next check; the page then shows "Run anyway is set" and Cancel.

`reviews.paceHeld[]` entries take the same optional fields (`brakes`, `roomFor`, `picked`, `actions`, `runAnyway`), so a brain that sends only that list still gets the held line and the buttons on the matching rows.

Verbs (both answer at once in plain words, and the server lets them through only in this shape):

- `run-anyway review <owner/name#n@commit | n> [provider]`: this one review skips the daily allowance once, at this commit. The provider, if given, must be one the brain listed in `roomFor` for that review; the server refuses any other, and the brain checks again. The brain refuses a review that is not held at that commit, or when no provider has room (it would still wait). It saves `control.runAnyway: [{ "kind": "review", "target", "provider"?, "at" }]`; its next check starts that review first, logs "run anyway, the daily allowance was skipped for this review", and drops the entry once it starts, when the PR moves to another commit, or after 24 hours. Usage limits, caps and the reserve still apply.
- `run-anyway-cancel review <target>`: takes a waiting Run anyway back.
- `run-anyway build <n>`: the same as putting the issue first, because issues put first never wait for the daily allowance.

Routers take `runAnyway` on the job: `true` (skip the allowance) or a provider id (skip it and use only that provider). An allowance hold answers `brakes` and `roomFor` as above. `core/pace.mjs` `brakeOf(..., { runAnyway: true })` never holds or steps down, and a hold carries `brake: { provider, label, state, runsOutAt, resetsAt }`.

The `review` and `build` verbs answer with what happens now: running, held by the daily allowance and why, or put first. After a click the page keeps a line under the input for 15 minutes: running, queued, held (with Run anyway), or not queued and why.

### Updates (2.26.0)

GET /api/update returns `{ repo, branch, current, latest, behind, ahead, dirty, can, why }` for the checkout the server runs from. POST /api/update takes exactly `{"action":"check"}` (fetch, then the same answer) or `{"action":"apply","confirm":"confirmed"}`; any other field is refused. Apply fetches the branch, refuses a checkout of another repository, another branch, or one with commits the branch lacks (diverged), stashes local edits to tracked files, fast-forwards only, restores the edits (a clash leaves them in the stash, named in the answer, never discarded) and restarts the panel: through `update.restartTask` (a Windows scheduled task) when config.json names one, else the same node command. The repository and branch come from config.json `update` only (default `suv0/pitwall` `main`; `"enabled": false` turns it off). An installed app that is not a git checkout shows why and does nothing.

### TokenEconomizer (2.26.0, optional)

GET /api/tokeneconomizer returns `{ installed, cloned, dir, stateDir, hosts: { claude, codex, codexHooksTrusted }, config, versions, notes, repos: [{ repo, host, sessions, effectiveTokens, overheadPct, redirects, facts, microskills, prune: { mode, proposal, applied }, loopguard, source }] }`, or `{ "pending": true }` while the first read runs. The server reads the agents' own plugin switches and the plugin's state folder, and runs the plugin's `status --json` with a fixed argument list and a timeout, cached ten minutes. POST /api/tokeneconomizer takes exactly `{"action":"setup","confirm":"confirmed"}`, only on this PC: it clones or fast-forwards https://github.com/microsoft/TokenEconomizer (to config.json `tokenEconomizer.dir`, default `~/tools/TokenEconomizer`), runs `plugin marketplace add` and `plugin install` / `plugin add` for Claude Code and Codex when found, sets TE_PYTHON on Windows when no Python is on PATH, and adds `{"toolprune":"propose","history_import":true}` to its config without replacing keys you set.

`recordRun` takes two more optional fields, `provider` (the agent that ran the job) and `te` (whether TokenEconomizer was active in it), and GET /api/efficiency adds `byAgent: [{ provider, te, runs, completed, metered, tokens, perRun }]` so runs with and without it can be compared per agent.

### Local AI efficiency

GET /api/efficiency returns mode, runs, assisted, at (last log time in milliseconds),
tokens (input including cached input plus output), cache (read tokens), metered,
cost (reported USD), priced, byModel counts and groups by repo and kind. Groups report run and
tool counts, repeated failure sequences, model labels, check hints and optional
tool candidates. Completed means the runner reported a successful model result.
Review approval and publication are tracked separately. No savings are inferred.

POST /api/efficiency takes exactly {"mode":"assist"}, {"mode":"observe"} or
{"mode":"off"} with the same origin and JSON requirements as other controls.
The demo uses memory. Assist is the default. Observe only collects summaries.
Off preserves existing summaries and suppresses new recording and hints.
In-flight prompts are unchanged. The mode is stored in efficiency-mode.json.

Runners can import hint(repo, kind) and recordRun({repo,kind,model,logFile,ok,assisted})
from core/efficiency.mjs. Use a unique final log per job. Pass a trusted repository
slug and job kind. The starter jobs include guidance before recording the prompt, for both
file and stdin providers. Claude stream-json and Codex JSONL usage are supported. Unreported usage
stays unknown. Logs above 8 MiB are skipped. Up to 2000 summaries from the last
30 days are used in PITWALL_DATA/efficiency-runs. Older entries are removed on
the next recording. Only fixed check names repeated across three successful runs
without a failure in the latest 30 qualify. Ten completed runs offering an unused
optional tool allow a suggestion. No tools, settings or job permissions change.

### PR follow-up activity

An optional plain-text `prs[].nextAction` describes queued or running work on the observed head. It is informational and carries no authority to merge. The builder reads classic branch protection and applicable rulesets, checks required contexts, and counts unresolved review threads. Incomplete, outdated or inaccessible evidence stays unverified. A current approval can prioritize feedback from that reviewer without dismissing it. A later push requires a new observation.

### Docker load (2.33, optional)

`dockerLoad` is one plain line under Docker auto-start: what Docker costs the PC now, the cause, and what the brain did about it.

```json
"dockerLoad": { "at": "2026-12-24T00:00:00Z", "line": "Docker 1.8 cores (PC 100%): health checks ran 85 times a minute; calmed the health checks of base (same images and data)." }
```

A brain can calm its own stacks with `calm(healthcheck)` and `calmOverride(services)` in `core/health-pace.mjs`: a check runs every 2 s while the container starts (`start_interval`), then every 60 s, so stacks come up as fast as before and an idle stack stops starting a check process every few seconds. Recreate only a stack nothing uses, with the same images and volumes.

### Recorded results per kind of work (2.33, optional)

`modelResults` fills "What each kind of work runs on" in Settings, Who does the work. Without it nothing shows. A brain builds it from its own records with `computeTable(records)` and `pickModel(table, kind, lane, { candidates, canRun, hasRoom, costOf, critical, lowRisk, seed, fallback, current })` in `core/model-results.mjs`; a record is `{ kind, lane, model, version?, at, result: "ok" | "fail" | "neutral" | "env", rework, usd, minutes, target, trial?, checked? }` (`model` is the family, `version` the exact id; a new version starts on its family's record and earns its own at `minRuns`; a trial counts only with `checked: true`), where `env` (Docker down, a panel stop) never counts against a model.

```json
"modelResults": {
  "at": "2026-12-22T00:00:00Z", "windowDays": 45, "minRuns": 15, "on": true,
  "rows": [
    { "kind": "build", "lane": "light", "model": "Opus",
      "why": "Opus: ships 90% of all builds over 135 runs at about $5.91",
      "others": [{ "model": "Coding CLI", "ok": false, "why": "Coding CLI on light builds: 22% good against 90%" }],
      "models": [{ "model": "Opus", "runs": 135, "items": 120, "rate": 0.9, "rework": 1.7, "usd": 5.91, "minutes": 40 }] }
  ]
}
```

`rows[].why` is one plain sentence; `others[].ok` is true (as good), false (worse, or worse lately, so not used) or null (too little data). Nothing is pinned and nothing is asked: the pick is the cheapest model with room whose results are as good as the best proven one's; nobody proven gives the fallback. Critical work counts only proof in its own lane and never runs a trial; a low-risk job may be a trial on an unproven model (`exploreShare`, 10%).

A starter brain with the legacy route table can pass the table to `route(job, { results })` (or set `resultsFile` in the route config): the job then runs on the cheapest model up to the `ceiling` whose results are as good as the best proven one's (no floor), `critical` and `noStepDown` sizes count only proof in their own size, a job with `lowRisk: true` may be a trial, and the result carries `modelData` (and `trial`, `checkBy`). `dataPick: false` turns it off.

### Improvement engine (optional)

`improve` fills "Making the work faster" in Settings, Who does the work. Without it nothing shows. A brain builds it with `core/improve.mjs`: `measure(logs)` and `stackPhases(lines)` for where the time goes, a trial such as `npxTrial` that proves the same result, `decide(trial)`, and `applyDefault` / `revert` for the defaults it keeps, `freshModels(tiers, available, tool)` and `newestOf(id, available)` for newer versions of the model families in use (each answers a test prompt before the brain switches), and `cliPlan` to update a command-line tool that holds a version back only while no job runs. Ideas from a model are shown only; installs and anything not proven equal are questions for the owner.

```json
"improve": {
  "at": "2026-12-22T23:09:04Z",
  "cost": { "total": { "calls": 1, "usd": 0, "seconds": 76 } },
  "steps": [{ "family": "npx tsc", "n": 132, "sec": 9300, "err": 4, "minutes": 155 }],
  "trials": [{ "step": "npx tsc", "ok": true, "same": true, "oldMs": 5121, "newMs": 332 }],
  "defaults": [{ "id": "npx-tsc", "on": true, "step": "npx tsc", "use": "the tool's own binary", "why": "same program, 5.1 s -> 0.3 s", "evidence": { "weekRuns": 132 } }],
  "models": [{ "tier": "strong", "from": "model-6.1", "to": "model-6.2" }],
  "suggestions": [{ "step": "sleep", "minutes": 297, "ideas": [{ "use": "...", "question": false, "why_question": "" }] }]
}
```

### What the page says when work stops (Truth pass, 14 Dec)

All optional; without them the page keeps its older wording.

- `builder.since` (ISO) and `builder.by`: when and by whom the builder's switch last changed. The Builder page says "Paused since ...".
- `builder.mergeWhilePaused` (boolean): whether a paused builder still merges ready PRs. With `false` the switch help says "Merges stop too", and `builder.readyToMerge` (PR numbers) with `builder.readyCheckedAt` (ISO, the check that found them) lists what waits, with a **Keep merging while paused** button that sends `set rule.builder.mergeWhilePaused true`. The starter builder offers the same as `builder.merge.whilePaused` (default off; Stopped always stops merges).
- `reviews.running`: `[{ "repo", "n", "account", "model", "startedAt" }]`, one per running review.
- `reviews.capacity.limited`: `[{ "account": "review", "until": "ISO" }]`, who is used up. The page says "Claude review is used up until 15 Dec 00:00. Reviews run on ..." with the reviewer role's current pick from `providerRouting.roles.reviewer.auto`.
- `watcher.prs[].sharedLane`: the name of a one-at-a-time lane the PR waits for (for example `docs`), or `null` for a general slot. With it the Reviews headline reads "3 running (2 code, 1 docs) · 2 code slots free · 5 queued" (with every lane `null` it reads "3 running · 1 slot free · 5 queued"); send the waiting row's `why`/`step` as "Waits for the docs lane: ...".
- `accounts[].label`: the account's display name ("Claude primary"). The pill shows what the account does now from `doingNow` ("3 reviews", "idle"); `role` shows as "default: builder".
- `prs[]` may carry `open`, `mergeState` (GitHub's merge state), `protectionsSatisfied` (`true` for CLEAN, `false` for BLOCKED), `requiredApprovals`, `requiredChecks` and `unresolvedThreads`, which `core/pr-readiness.mjs` needs to call a PR ready. GitHub answers `UNKNOWN` for mergeability until it has computed it; re-read once before reporting it.
- `builderDetail.localWork` with `state: "review-patch-ready"` shows once, on the Builder page, as "Codex saved 2 patches on this PC earlier", and only when no `builderChecks` rows list them; only `running` work appears under Running now (Overview included).
- **My PRs** (Builder page) and PR follow-up use the same short state per PR, worked out from fields only: the running `builderDetail.job` (kind `fix`, `merge`, `finish`), `builderDetail.openPrs[].held`, a PR job in `buildQueue` (by `pr`, with `pos`), then `prs[]` `draft`, `mergeable`, `ci`, `decision`, `changesBy`, `unresolvedThreads`, `approvedAtHead`, and `prFollowUp` `state` and `checkedAt`. `builderDetail.openPrs[].waitsOn` (optional) says whose move it is: `{ "kind": "blocker", "label": "issue 9", "who": "Sam" }`, `{ "kind": "person", "who": "Sam" }`, `{ "kind": "pr", "n": 5 }` (another PR fixes its red checks) and `{ "kind": "approval" }` move the PR to "waiting on someone else"; `{ "kind": "builder" }` (a new red check or conflict the builder has not taken yet) and `{ "kind": "ci" }` (checks about to start) to Moving; `{ "kind": "you" }`, or nothing, changes nothing. `prs[].askedAgain` (optional, logins) lists who asked for changes and has been asked to look again: when it covers all of `changesBy`, the PR reads "Asked again" and waits on them. A merge conflict or a red check still comes first. My PRs lists the rows whose `author` is `authors.me` (all rows when either is missing). `builderDetail.openPrs[].reviewWait` (optional, `true` or `false`) is `true` while the builder holds an approved, green PR until it has checked the review feedback (the starter builder: review threads not all verified and resolved). A fresh ready PR then reads "Waiting for review checks" instead of "Ready to merge"; a check too old to trust still reads "Approved and green". For brains that do not send the field, a few fixed `wait` sentences from a review-notes follow-up (notes not handled, a notes checker or provider awaited, the follow-up queued, the full merge checks after the notes) count as the same signal; a brain that sends it is believed. Any other `wait` or `held` sentence is shown as the builder's note, never parsed.

Optional `myPrs.rows[].lastCheck` is a summarized historical pre-check result (`at`, `currentHead`, `minutes`, `status`, `partial`, `findings`); it is never a substitute for exact-current-head verification. An external checker may send `source: "external"`. `releaseTags` is optional read-only metadata indexed by full `owner/repo#number`, separate `issues` and `prs` maps; each item can carry `ref`, `url`, `title`, `releaseDate` (ISO day), `mine`. It never authorizes a job or a merge.

### Notion release tags
When the optional Notion sync reads its configured requests table, `notionSync.releaseTags` contains read-only maps `issues` and `prs` keyed by lowercase full `owner/repo#number`. Only explicit typed references are included; ambiguous references are omitted. Each value has `ref`, `title`, `status`, `url`, `mine` and `releaseDate` (ISO date or empty). No token or page content is exposed. A brain-provided `releaseTags` may supplement these maps.

### Verified review requests and account availability
Repository policy can set `requireCleanReview: true` alongside `reviewCheck`. This is opt-in. A final verification error or unresolved finding holds a review request instead of relying on an arbitrary comment. An explicit configured check exclusion is still honored. Time-based retry budgets remain authoritative; a completed saved repair remains available for the next check.

`io.reviewEvidence` only looks and must never start a check. The lane calls it on each pass while a check stopped, left points, or waits for room under a limit (`budgetWait`), and goes on when it returns `clean` with `verified: true`. `io.fixAdmission` can hold a fix job; hold it only for work that already ran on the same commit and the same points (`tried[key]`), so a used-up check limit never stops new review points.

A steering plan row may contain `available: false` and an optional `unavailableReason`. This describes current assignment eligibility, not historical utilization; a historical usage estimate must not imply that an unavailable provider can run a job. Older brains may omit these fields.

- `capacity-reset` is an optional exact-commit forecast wait: use `why` for the measured reason, `until` for the next read, and no `run-anyway` pace action. The page labels this separately from a failure or daily allowance and ignores expired holds. The row's target identifies its repository and commit.
- A plan account may supply `available:false` and `unavailableReason` to mark capacity unverified or unavailable. Historical estimates are not evidence of present capacity. Such accounts are excluded from capacity forecasts until verified; expired five-hour/week meter readings remain historical until replaced by a fresh reading.
- Review `progress.stage` (`boot`, `work`, `post`, `finish`) and ISO `lastProgressAt` are optional measured tracker fields; the page shows current stage or a specific log step and the last measured progress without equating time to completion.

## Project work source

Optional `projectBoard`: `{owner, number, me, title, at, stale, error, canWrite, todo, releaseDate, requireRelease, columns: string[], projects: [{owner,number,title,url}], rows: [{item,type,repo,n,title,url,values:{status,target,priority},hold,local:{state,next,prs:[{repo,n,merged,closed}]}}]}`. All card identity is repo qualified. Only the authenticated viewer's assignments. Nothing moved optimistically: `project-discover` and `project-refresh` take no arguments; `project-select owner number` selects a discovered Project (writes off by default); `project-move item from to` validates current exact status and destination and returns success only after GitHub readback. `project-schedule owner/repo#n` schedules the exact personal issue in the selected release, never a number alone. Project source (builder.workFrom=project) excludes unselected, unassigned, stale, read-only, out-of-release and non-Todo issues; existing PR fixes/merges remain independent. A manual build writes Todo and selected release first, then follows normal readiness checks.
