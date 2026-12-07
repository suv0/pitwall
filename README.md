# Pitwall

The tray app and dashboard I built to run my AI coding agents at work: a PR review watcher, an issue builder, and a supervisor that heals both. It shows what needs me, what's running and how close each Claude, Codex and OpenRouter account is to its limit, with 14 days of history. I can pause, resume or stop each part with one click, from my desk or from my phone.

Like an F1 pit wall: the agents drive, the panel watches the live data, and I radio in only when something needs a person.

It's built for my own setup, so the recording below runs in demo mode on made-up data. The panel itself decides nothing: a **brain** command prints the state as JSON and carries out a few whitelisted verbs, so you can point it at your own automation (see [Write your own brain](#write-your-own-brain)).

<p align="center"><img src="docs/demo.gif" alt="Walkthrough of the panel in demo mode: Overview with needs-you cards, Pause all and its Undo, stopping one running review, the Builder page, and changing two settings" width="900"></p>
<p align="center"><sub>Demo mode, made-up data. <a href="docs/demo.mp4">MP4 version</a>.</sub></p>

What it does:

- **Needs you first.** Only things a person can act on, each with who is on it (fixing itself, waiting on someone, needs you) and one safe button. When every health check is fine they fold into one line.
- **Steer the agents.** Pause, resume or stop each part or all of them, with Undo on a pause. Stop or skip a single review from its row; a stop always asks first.
- **See who and why.** Every PR and issue shows who opened it, each waiting PR says what happens to it next, and a daily job limit shows when the next job can start.
- **Change how the agents work.** Settings lists the brain's own rules as plain settings (time limits, retries, how many reviews run at once, usage levels, pop-ups), each a number or an On/Off switch that the agents read on their next check.
- **Desk and phone.** On a phone the menu moves to the bottom, rows stack and every button is at least 44 pixels.

<p align="center"><img src="docs/settings.png" alt="Settings page in demo mode: groups of settings, each with a label, one line of help and a number box or an On/Off switch" width="640">&nbsp;<img src="docs/phone.png" alt="Overview on a phone: needs-you cards with their buttons, and the page menu at the bottom of the screen" width="200"></p>

<p align="center"><img src="docs/how-it-works.svg" alt="Animated diagram: the server reads the brain's state, the tray turns amber and Windows shows a notification when something breaks, and a button press sends a whitelisted command back" width="900"></p>

## Quick start (demo, one command)

Needs Node 20 or newer. No npm install.

```powershell
node server/server.mjs --demo
```

Open **http://127.0.0.1:47810**. It must be `127.0.0.1`: the server turns away `localhost` on purpose (see Security model).

Demo mode serves a made-up but realistic state: needs-you cards, a running review and build, 14 days of history, accounts, activity and logs. The buttons change only that state, in memory. The demo writes no files, starts no phone access and doesn't touch any real panel running on 47800. `PITWALL_DEMO=1` does the same as `--demo`, and `--port 5000` picks another port.

## Write your own brain

A brain is any command that:

1. prints the state as one JSON object when called with `--json` (every 5 seconds, so cache slow calls), and
2. carries out `pause`, `resume`, `stop`, `review`, `review-stop`, `build`, `fix`, `note`, `meter` or `set` with checked arguments, printing one line for the toast. For the Builder page's "won't build now" list it can also take `okay`, `tell`, `close`, `hide` and `unhide` (see `builderDetail.skipped`), and `order` for the Up next lists (see `upNext`). The optional Issue sync card (see `issueSync`) uses `sync` and `sync-apply`.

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

## Use it with your own repo

The panel only shows state; the work is done by a **brain**. [`builder/`](builder/README.md) is a starter brain you can run on your own repository: a config-driven issue builder (it builds issues into PRs and answers review comments and failing checks) that uses `gh` and the `claude` CLI, with a `brain.mjs` that feeds the panel.

Start the panel with `node server/server.mjs` and open http://127.0.0.1:47800. With no brain set, it opens on **Setup**, four steps with a button each:

1. **Check the tools.** Node 20+, Git, `gh` signed in, `claude` signed in. Anything missing shows the command to run and a Check again button. Pitwall never signs in for you.
2. **Your project.** Repository, your GitHub login (filled in from `gh`), label, model and a checkout folder. "Clone it for me" makes a fresh clone. Save checks the repo with GitHub and writes `builder.config.json` in the data folder.
3. **Dry run.** Shows what the builder would pick up and why it skips the rest. It starts nothing.
4. **Turn it on.** Creates a 5-minute schedule (a hidden Windows task, or a crontab line on macOS and Linux) and points the panel at the builder's brain. The normal panel appears.

Setup works only on the PC itself, never over the phone door. To change the repo later or turn the builder off, open Settings, then Open setup. If you'd rather do it by hand, [builder/README.md](builder/README.md) has the same steps as commands.

## Config

`config.json` lives in the data folder, `~/.claude/control-panel` by default, or wherever `PITWALL_DATA` points. Runtime files go there too: `port.txt`, `door.json`, `usage-history.jsonl` and `needs-seen.json`. Setup adds `builder.config.json`, `setup.json` (the last dry run), `run-builder.cmd` on Windows, `builder-tick.out` and the builder's own `builder/` folder. [`config.example.json`](config.example.json) has every key.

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
| `paths` | Log folders, read when the brain doesn't send its own history. `paths.reviewRunPattern` is a regex for review run folder names (group 1 the repo, group 2 the PR number; default `^(.+)-([0-9]+)$`). |

## Build the desktop app

The page works in any browser. The Tauri 2 shell in `app/` adds a window, a tray icon with a status dot, a tray menu, Windows notifications and start at logon. It needs Rust, the MSVC build tools and Node.

```powershell
cd app; npm install; npx tauri build
```

A release build takes 10 to 25 minutes because of LTO. `cargo build` is quicker for trying changes. Keep the server running with the scheduled task in `scripts/install-task.ps1`.

The installer is per-user (no admin) and adds a Start menu entry, a desktop shortcut and start at logon: `app/target/release/bundle/nsis/Pitwall_<version>_x64-setup.exe /S`. The app finds the server through `port.txt` in the data folder (`~/.claude/control-panel`).

## Security model

- **Local only.** The server listens on 127.0.0.1. It refuses any request whose `Host` isn't exactly `127.0.0.1:<port>`, which blocks DNS-rebinding pages. It refuses a POST whose `Origin` doesn't match.
- **Whitelisted commands.** The page can't run anything. `/api/do` accepts only the verbs listed above, and checks every argument (part names, numbers, known setting keys, short plain values) before it calls the brain. The brain is started without a shell, so arguments are never parsed as shell text.
- **No dangerous buttons.** There's no approve, merge or dismiss. Stop asks first, and a button that would do nothing is disabled.
- **Phone access is opt-in and owner-only.** With `phone` set, the same server also listens on this PC's Tailscale address. It asks `tailscale whois` who each caller is, and lets in only the owner's own untagged devices. Everyone else on the tailnet gets 403. Tailscale's WireGuard encrypts the traffic.
- **Setup runs only on this PC.** `/api/setup` refuses the phone door and any caller that isn't 127.0.0.1, checks Host and Origin like `/api/do`, accepts only its six steps (check, save, clone, dry, enable, disable) and checks every field (repo, login, label, model, folder) before it runs `gh`, `git`, `node` or `schtasks`/`crontab` with an argument array. One step runs at a time.
- **Logs are read only from known folders,** by names that are checked first.
- **Demo mode writes nothing,** starts no phone access and calls no outside tools.

## What is in here

| Path | What it is |
| --- | --- |
| `server/server.mjs` | Plain Node server, no packages: the page, a JSON API, server-sent events and the brain calls. |
| `server/index.html` | The whole interface: Overview, Reviews, Builder, Accounts and limits, Activity, Settings, and Setup on first run. |
| `server/setup.mjs` | The first-run Setup steps: tool checks, the project form, the dry run and the schedule. |
| `server/demo.mjs` | The made-up state for `--demo`. |
| `server/door.mjs` | The phone door on the Tailscale address. |
| `builder/` | The starter issue builder and its brain ([README](builder/README.md)). |
| `examples/minimal-brain.mjs` | A small working brain (GitHub PRs and CI through `gh`). |
| `docs/state-schema.md` | The brain contract. |
| `app/` | The Tauri 2 desktop shell. |
| `scripts/` | The scheduled-task installer, the icon drawer and the demo recorder (`record-demo.mjs`, uses playwright-core). |

## The author's own setup

Pitwall runs my own automation every day: a PR review watcher, an issue builder and an autopilot supervisor (`ap.mjs`). Those aren't in this repo. My `config.json` sets my own title, Bangladesh time and my repository links. The server defaults (`brain`, `paths`) still point at that setup, so anyone else sets `brain`.

## License

MIT, see [LICENSE](LICENSE).
