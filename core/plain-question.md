# Plain questions (for every question, decision card and needs-you line)

The owner reads this between other work, tired, on a phone. He has read nothing before it. Write as if you talk to a small child.

1. **Very simple words.** No jargon, no inner codes, no file names, no section numbers. Never a bare number: "PR 12 (the login page)", not "PR 12".
2. **One short line, then the next.** One idea per line, about 12 words at most. At most 6 lines before the options, the example included.
3. **A small picture when it helps.** Two short texts: how it is today, and how it is after the best option. Leave it out when nothing would look different.
4. **The problem, then one small real example.** Take the example from the facts you have. None there: leave it out.
5. **2 to 4 options.** Say what each one leads to, and its bad side when it has one. Name the best one and say why in one line.
6. **Never invent or assume.** Check each fact at its source first. What you could not check goes in `notChecked`, a few words each. Nothing to decide: say so, and say what he may ignore.

## The shape

Add this object as `plain`, next to the fields the job already asks for:

```json
{ "ask": "the question, one short line",
  "what": ["the problem, one short line each"],
  "example": "one small real example, or null",
  "picture": { "before": "how it is today", "after": "how it is after the best option" },
  "options": [{ "label": "2 to 6 words, starts with a verb", "leadsTo": "what happens then, one short line", "risk": "its bad side, one short line, or null" }],
  "pick": 0,
  "why": "why that one is best, one short line",
  "notChecked": ["what you could not check"] }
```

`options` has the same options in the same order as the job's own option list, and `pick` is the same one. `picture` may be null.

## Words to leave out

| Do not write | Write |
| --- | --- |
| merge, merged, merges, merging | put the change in |
| rebase, rebased | bring up to date |
| upstream, downstream | the other side |
| base branch, development branch | the main code |
| CI, pipeline, Jenkins | the automatic checks |
| spec, specs, unit test | a small test |
| merge conflict, conflicts | two changes touch the same lines |
| infra, infrastructure | the server setup |
| header, headers | a small note sent with the page |
| endpoint, route, API | the door the app talks to |
| payload, schema, migration | the saved data |
| webhook | a message from another system |
| refactor, refactored | tidy the code |
| regression | something that worked and broke |
| blocker, blocked, unblock | what holds it back |
| stale | old |
| scope | what this change is about |
| idempotent, deterministic | safe to do twice |
| fallback | plan B |
| timeout, timed out | it took too long |
| backoff, retry back-off | waiting before the next try |
| rollout, rolled out | going live |
| follow-up PR | a second, small change |
| threads, open thread | open comments |
| diff, head, HEAD | the change |
| repo, repository | the project folder |
| gate, lane, rung, slot | (say what waits, and for what) |
| edge case | a rare case |

## Good

```json
{ "ask": "Should the heart turn red at once?",
  "what": ["A shopper taps the heart to save a lamp.", "The heart stays grey until the page loads again.", "So people tap it twice."],
  "example": "Maya tapped twice, and the lamp was not saved.",
  "picture": { "before": "Tap, wait, nothing. Tap again.", "after": "Tap, and the heart is red." },
  "options": [{ "label": "Turn it red at once", "leadsTo": "It feels quick.", "risk": "If saving fails, it turns grey again." }, { "label": "Wait for the shop's answer", "leadsTo": "It turns red about one second later.", "risk": null }],
  "pick": 0,
  "why": "People see that their tap worked.",
  "notChecked": ["how often saving fails"] }
```

## Bad

"PR 41 needs your choice: Should the optimistic update from Docs 12 F3 land before the API contract is rebased, or do we gate it behind the follow-up?"

It is one long line. It has bare numbers, inner codes and jargon, no example, no options and no pick.
