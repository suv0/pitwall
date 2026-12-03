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
2. carries out `pause`, `resume`, `stop`, `review`, `review-stop`, `build`, `fix`, `note`, `meter` or `set` with checked arguments, printing one line for the toast.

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

The panel only shows state; the work is done by a **brain**. [`builder/`](builder/README.md) is a starter brain you can run on your own repository: a config-driven issue builder (it builds issues into PRs and answers review comments and failing checks) that uses `gh` and the `claude` CLI, with a `brain.mjs` that feeds the panel. Setup is five steps, and `node builder/tick.mjs --dry` shows what it would do without starting anything.

## Config

`config.json` lives in the data folder, `~/.claude/control-panel` by default, or wherever `PITWALL_DATA` points. Runtime files go there too: `port.txt`, `door.json`, `usage-history.jsonl` and `needs-seen.json`. [`config.example.json`](config.example.json) has every key.

| Key | What it does |
| --- | --- |
| `brain` | The brain command as an array, e.g. `["node", "C:/tools/my-brain.mjs"]`. Default: the author's `~/.claude/autopilot/ap.mjs`. |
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
- **Logs are read only from known folders,** by names that are checked first.
- **Demo mode writes nothing,** starts no phone access and calls no outside tools.

## What is in here

| Path | What it is |
| --- | --- |
| `server/server.mjs` | Plain Node server, no packages: the page, a JSON API, server-sent events and the brain calls. |
| `server/index.html` | The whole interface: Overview, Reviews, Builder, Accounts and limits, Activity, Settings. |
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
