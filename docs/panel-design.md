# Panel design

One design for the whole panel. A change to a page starts here: if a new fact or button has no home in this file, decide its home first, then build it.

## Who reads it, and how

One owner, in short glances, often tired, on a large monitor or a phone. Anything off screen is forgotten. So a glance must give the answer, and one click must give everything.

## The five questions, in order

The owner opens the panel with these questions. The order is the order of the Overview, top to bottom.

| # | Question | Answered on Overview by | The full answer lives on |
|---|----------|-------------------------|--------------------------|
| 1 | Is anything waiting for me? | Needs you | Needs you itself (each card has its button) |
| 2 | What is running? | Running now | Reviews and Builder (their lists, with Stop and Log) |
| 3 | Is work flowing, and if not, why? | The band under the header (only what stops work unexpectedly), the switch pills, Health | Reviews and Builder (switch, "why it waits" on each row) |
| 4 | Will my accounts last, and will anything expire unused? | This week: one sentence, then one row per account | Accounts |
| 5 | What got done? | Done in 7 days (one line, charts folded) | Activity, Review history, Recent jobs |

Status visibility: the header always shows whether the panel is live, and the switch pills say what is off. The menu count shows how many cards need you, from any page.

## Pages

Six pages and help. "PR follow-up" is merged into Builder: it showed the same PR rows, worked out by the same code, as Builder's My PRs strip, and its second card repeated the Build queue. One list, one home. The old address `#follow-up` opens Builder at Your PRs.

| Page | Leads with | Then | Folded (Details) |
|------|-----------|------|------------------|
| Overview | Needs you | Running now (idle parts in its heading), This week, Health (one line when fine), Open the apps (one row per group), Done in 7 days | Per-day charts; cards that fix themselves or wait; urgent issues with other people; apps not running |
| Reviews | The switch with its one-line state | Reviews now (running, your picks, the first 6 waiting, with the add box), Team (one line per person), Review history (8 PRs, one row each) | Older waiting PRs, earlier rounds of a PR, older PRs, Reviewer scorecard |
| Builder | The switch with the running job | Your PRs (needs you, moving; two lines each), Build queue (with Build next), Recent jobs (6) | PRs waiting on others, drafts, each PR's Details, priority and date in each row's More menu, Issues on hold (one line with counts), Priorities and deadlines, Additional repositories, Issue sync |
| Accounts | One sentence, then one row per account | Weekly usage | Each row's controls and sign-in, Usage by task, AI efficiency |
| Activity | What went wrong today, then what got done | Older days on request | Routine lines (one line per day with counts), technical lines, Who got each job |
| Settings | A search box, then You changed | Who does the work, the groups, This panel | Every group (one line with its summary), each setting's Details, More settings |

## The one home of every fact

A fact has one home. Elsewhere it gets at most one line that links to the home.

| Fact | Home | Elsewhere (one line, linked) |
|------|------|------------------------------|
| What needs you | Overview, Needs you | Menu count |
| A running review | Reviews, Running now | Overview, Running now (with Stop and Log, because it is question 2) |
| The running build or fix | Builder, under its switch | Overview, Running now |
| Latest work on a PR | Builder, Your PRs (on its row) | Overview: up to three lines under Running now |
| Each open PR's state | Builder, Your PRs | Overview: "Your open PRs: …" |
| Jobs queued on PRs | Builder, Build queue | The PR row says "Fix queued, number 3 in line" |
| Account use, reset, landing at reset | Accounts, This week | Overview, This week (the same rows, compact) |
| Account steering, caps and sign-in | Accounts, that account's row (opened) | none |
| A choice the owner made (an account off, a part paused) | That account's row or that part's switch | none: a choice is not news, so it never shows in the band or Needs you |
| Who does the work (role picks, model limits, reviews at once) | Settings, Who does the work | Overview: one line under Running now |
| A setting's value | Settings, its group | You changed, when it differs from the default |
| Switch state of each part | That part's page | Header pills |
| Why work waits | The waiting row itself | Header band names it once and links |
| Health checks | Overview, Health | none |
| Reviews and jobs per day | Overview, folded charts | none |
| Every event | Activity | none |
| Priority and deadline of an issue | The issue's own row (label; controls in More) | Priorities and deadlines lists the urgent and dated ones, folded |

## Principles, and what each one decided

- **Recognition over recall:** every row says its state in words, so nobody has to remember what a colour means. A PR row says "Fix queued, number 3 in line", not just a blue pill.
- **Progressive disclosure:** the front shows the answer; Details shows the evidence. The scorecard, usage by task and per-day charts fold. Details that someone opened stay open through the 10 second refresh.
- **Fitts:** the actions used most (Pause all, Do next, Stop, Fix with) are full-size buttons next to what they act on; 44 px tall on a phone.
- **Hick:** one obvious action per row; the rest sit in a More menu. Merging PR follow-up into Builder takes one choice out of the menu.
- **Proximity:** Read limits now sits next to the This week picture it refreshes; Stop sits on the running row.
- **Information scent:** a link says where it goes ("Accounts", "Your PRs"); the band under the header names the page that fixes it.
- **Status visibility:** "Updated 05:56", a dim page when the data is old, and no green all-clear while the page is not live.

## How each page keeps short

Measured with the owner's real state at 1440 wide (live-state-2.json). Each page was cut by folding and merging; no fact or control was dropped.

| Page | Before | After | How |
|------|-------:|------:|-----|
| Overview | 1950 (17361 with a 116-issue project list) | 1424 | Needs you holds only what the owner can act on; health one line when fine; apps one row per group; idle parts in a word; the project list on Builder |
| Reviews | 2087 | 1235 | One Reviews now list; history 8 PRs, one row each; Team one line per person |
| Builder | 5599 | 2364 | Your PRs two lines each; priority in each row's menu; holds and priorities folded; 6 recent jobs |
| Accounts | 1648 | 962 | One list; each row opens to its controls; one forecast; one sentence on top |
| Activity | 3955 | 1528 | Routine lines fold per day; review and second review one row; failures first |
| Settings | 10538 | 2126 | Search, You changed, groups closed; one sentence per setting; one Who does the work |

## Rows: two lines, then Details

A row is its state and title, then what happens next or who must act. Everything else (blockers, notes, evidence, times) is under Details on that row. Lists show what needs the owner first, then what moves, and fold what waits on someone else into one line with its count.

## Activity: what happened, not a log

Each line is one of three kinds. **Went wrong**: a failure, an alert or a job not handled; it leads its day with a red edge. **Done**: anything a rule does not call routine, so an unknown line always shows. **Routine**: job starts, restarts and wake-ups, the review base, process counts, PRs waiting for checks; they fold into one line per day with their counts and open in place. The day line says how many things got done and how many went wrong.

## Settings: find, see what you changed, then groups

A search box finds any setting by its words. You changed lists every setting that differs from its default, with its controls. Each group is one closed line with how many settings it has, how many you changed and its parts. A setting says in one sentence what it does in its current position; the other position and the long text are in Details. Who does the work holds, per role, the pick, its Claude model limit and how many run at once; how Pitwall chooses and the configured providers fold inside it.

## No sideways scrolling

No page may be wider than the screen at 390, even with every fold open and long links and paths in the data. `scripts/dashboard-actions.cjs` checks it on every page. The page lets long words break anywhere, buttons wrap, dropdowns shrink to their row; column headings, times and pills stay whole.

## This week (Accounts)

The owner's first wish: every account used for its whole week, none expired unused, none empty days early. One sentence on top answers it, worked out from the rows: "Work goes on until about Thu 14:00, then waits until Fri 09:00, when Work resets", or "Claude primary is used up until 18 Dec 18:28; the others carry on." Only what needs attention is coloured. Then one row per account:

    Claude review   [██████░░░░░░▒▒▒▒▒░░░]   22% now · about 61% at reset   resets Tue 22 Dec 00:00 (in 5 days)
                    Takes most reviews and builds now, because it has the most room left.

- The solid bar is used now; the light part is where it will land at its reset at the current pace.
- The words say the verdict: "on track", "about 39% would expire unused", "runs out around Sat 19 Dec 22:00, 1 day early", "used up until 08:12".
- The sentence says what the account is doing and why. It comes from the brain when it sends one (`accounts[].plan`, see docs/state-schema.md) and otherwise from what it runs now and its mode ("Off for jobs: kept for your own chats").
- The forecast has one source: the brain's plan (`providerRouting.plan`) when it sends one, else the last 24 hours of readings. No readings: the row shows only used now and the reset.
- A seat with credits gets the same row. A seat with no meter says "No meter" instead of a bar. A seat's estimate says "Estimate. Type the number from the console to correct it."
- A row opens to its controls: mode, caps, sign-in state and the command to sign in again, seat credits and price.

## Vocabulary

One word per idea, everywhere. Texts say what happened, why, and what happens next.

| Word | Means | Not |
|------|-------|-----|
| On, Paused, Stopped | A part's switch. Paused finishes the running job and starts nothing new. Stopped ends it. | enabled, halted, braked |
| Running | A job that is working now | active, in progress |
| Up next | The order you set; Do next puts one first | priority queue |
| Waiting | It will start on its own when something frees up, and the row says what | pending, queued (as a state) |
| Held | A person or a rule keeps it back; the row says who and how to release it | gated, blocked (unless it is the GitHub label) |
| Used up | An account at 100% until its reset | exhausted, quota hit |
| Resets | When an account's window starts again | renews, rolls over |
| Allowance | Today's share of an account, only in Make it last until reset | pace brake, budget |
| Account | Something that runs jobs: a Claude login, Codex, a seat | provider (in text), lane, rung |
| Needs you | Only what a person can act on | alert, heads-up |
| Done | Finished work: reviews posted, PRs opened, merges | completed, success |

Never in the page: gate, lane, rung, shadow (say "second review"), slot (say "place" or "at once"), brake, heads-up, head, em dashes. Lines from the brain that use them are put in words where the page can (Activity), and listed for the brain's owner otherwise.

## Rules the page keeps

- Dependency free, dark and light, 1440, 768 and 390 wide, keyboard and screen reader, AA contrast.
- No layout jump on the 10 second refresh; a section is only redrawn when its HTML changed; open Details stay open.
- A missing field hides its part. Old state files and other brains keep working.
- The panel decides nothing and runs nothing on the PC: it sends whitelisted verbs only.
