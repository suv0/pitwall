# core: usage meter and router

Two small, dependency-free scripts that decide **which Claude model and which Claude account a background job runs on**, from what is left of each account's 5-hour and weekly limits.

- `meter.mjs` reads the usage of one or more accounts.
- `route.mjs` turns a job (`kind`, `size`) plus that reading into a model, an account, and a "hold until" time when nothing has room.

Any brain can use them. The starter builder does when its config has `"router": true`.

## Meter

```
node core/meter.mjs --json [--force] [--config core/route.config.json]
node core/meter.mjs --show        # the cache only, never calls claude
```

For each account in the config it runs one tiny headless call (`claude -p ok --model haiku`, no tools, no MCP servers, nothing saved) with `CLAUDE_CONFIG_DIR` set to the account's folder. Claude Code's stream output includes the account's rate-limit windows, which the meter parses. This works for any subscription login; an API-key login has no windows and reads as an error. The call costs a few tokens, so the result is cached in `usage.json` in the Pitwall data folder (`$PITWALL_DATA`, else the panel's default) for 30 minutes.

Cache shape (fractions 0 to 1, times in epoch milliseconds):

```json
{ "at": "2026-01-01T12:00:00Z",
  "accounts": { "main": { "label": "Main account", "configDir": "/home/me/.claude",
    "fiveHour": 0.31, "week": 0.52, "fiveResets": 1767268800000, "weekResets": 1767700000000, "readAt": "..." } } }
```

A failed read has `error` instead of numbers (and `loginExpired: true` when the login needs renewing). `readUsage({ force })` is the same thing as a function.

## Router

```
node core/route.mjs <kind> [size] [--json] [--config file] [--running N]
```

`route({ kind, size }, { usage, config, now, running })` is a pure function. It returns:

```json
{ "model": "sonnet", "account": "main", "configDir": "...", "rung": 1, "hold": false,
  "why": "fits; main 5 h 31%, week 52%", "waitUntil": null }
```

When it holds: `hold: true`, `waitUntil` is the ISO time of the earliest reset, and `why` says "waits for the limit to reset at <time>".

### The ladder

| Rung | What happens |
| --- | --- |
| 1 | The model the table asks for, on the account with the most room. |
| 2 | Fewer jobs at once. Advice only (`advice` text when the account is close to its caps); the router never holds for it. |
| 3 | One model step down at a time, never below `floor`, never for a size in `noStepDown`. A cheaper model may fill an account further (`caps.byModel`). |
| 4 | Another tool builds when `otherBuilder` permits the kind/size and its usage has room: `builder: "other"`, `tool`, `hold: false`. Otherwise another tool may draft (`draftTool.enabled`, off by default): Claude is held and `draftOnly` names that tool. |
| 5 | Wait: hold until the earliest reset (a reset within `waitIfResetWithinMinutes` waits instead of drafting). |

No fresh reading (older than `staleMinutes`) or no readable account gives rung 0: the table's model on the first account, not held. A broken meter never stops work by itself. A window whose reset time has passed counts as empty.

## Config

Copy `route.config.example.json` to `route.config.json` (or set `PITWALL_ROUTE_CONFIG`). Every key is optional; the defaults are one account at `~/.claude` and the table below.

| Key | Meaning |
| --- | --- |
| `accounts` | `{ key, label, configDir, tokenEnv? }` each. `configDir` is `CLAUDE_CONFIG_DIR`. `tokenEnv` names an environment variable that holds a long-lived `CLAUDE_CODE_OAUTH_TOKEN` for unattended runs. |
| `models` | The ladder, cheapest first, for example `["haiku","sonnet","opus"]`. |
| `first` | First choice per kind, then size. `"*"` matches any size or kind. A model above `ceiling` is clipped to it. |
| `ceiling`, `floor` | Highest model ever picked; lowest model rung 3 steps down to. |
| `noStepDown` | Sizes that never step down (they wait instead), for example `["critical"]`. |
| `caps` | Percent at which an account is full for new jobs: `fiveHour`, `week`, and per-model `byModel`. |
| `reserve` | `{ account, fiveHour, week }`: an account kept for your own sessions. Jobs use it only while it is under these percentages. |
| `staleMinutes`, `waitIfResetWithinMinutes` | How old a reading may be; how soon a reset is worth waiting for. |
| `draftTool` | `{ enabled, name, kinds }` for rung 4. |
| `otherBuilder` | Local executable config, off by default: `{ enabled, tool, command, input, kinds, sizes, when, timeoutSeconds, caps }`. See [the builder guide](../builder/README.md#another-tool-can-build) for defaults, eligibility, allowance readings and safe argv templates. Never accept it from the panel. |

Sizes are yours to define; the examples use `words`, `light`, `screens` and `critical`. A job with no size uses `"*"`.

## How a brain uses it

```js
import { routeNow } from "../core/route.mjs";
const r = await routeNow({ kind: "build", size: "light" });   // reads the meter (cached), then routes
if (r.hold) { /* wait; say "waits for the limit to reset at " + r.waitUntil */ }
else if (r.builder === "other") { /* use the locally configured runner; r.tool names it, no command is sent */ }
else spawn("claude", ["-p", "--model", r.model, ...], { env: { ...process.env, CLAUDE_CONFIG_DIR: r.configDir } });
```

### Starter builder

Add `"router": true` to the builder config. Each tick then asks the router before starting a job: the job gets `r.model` and `CLAUDE_CONFIG_DIR` of the chosen account (and `CLAUDE_CODE_OAUTH_TOKEN` from `tokenEnv`). On a hold the tick starts nothing, sets "waits for the limit to reset at <time>" as the builder's waiting line, and logs it once per reset time. `node builder/tick.mjs --dry` prints the route. `builder/brain.mjs` adds `accounts` from the meter cache, so the Limits row on Overview works. Without `"router"` nothing changes.

## Check

`node core/route.selftest.mjs` runs the scenario checks with made-up usage and exits 1 on a failure.
