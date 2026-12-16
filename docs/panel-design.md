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
| 3 | Is work flowing, and if not, why? | The band under the header, the switch pills, Health | Reviews and Builder (switch, "why it waits" on each row) |
| 4 | Will my accounts last, and will anything expire unused? | This week (one row per account) | Accounts |
| 5 | What got done? | Done in 7 days (one line, charts folded) | Activity, Review history, Recent jobs |

Status visibility: the header always shows whether the panel is live, and the switch pills say what is off. The menu count shows how many cards need you, from any page.

## Pages

Six pages and help. "PR follow-up" is merged into Builder: it showed the same PR rows, worked out by the same code, as Builder's My PRs strip, and its second card repeated the Build queue. One list, one home. The old address `#follow-up` opens Builder at Your PRs.

| Page | Leads with | Then | Folded (Details) |
|------|-----------|------|------------------|
| Overview | Needs you | Running now, This week, Health, Open the apps, Done in 7 days | Per-day charts; cards that fix themselves or wait on someone |
| Reviews | The switch with its one-line state | Running now, Up next, Review queue, Team, Review history | Reviewer scorecard |
| Builder | The switch, Working on | Your PRs, Build queue, Issues on hold, Priorities and deadlines, Recent jobs | Additional repositories, Issue sync, Review base and Docker |
| Accounts | This week: one row per account | Account cards with their steering, If limits run low, Weekly usage | Usage by task, Model selection examples, AI efficiency |
| Activity | Today, newest first | Older days on request | Technical lines, Who got each job |
| Settings | Your settings | Who does what, Look, Updates, Where this runs | More settings per group |

## The one home of every fact

A fact has one home. Elsewhere it gets at most one line that links to the home.

| Fact | Home | Elsewhere (one line, linked) |
|------|------|------------------------------|
| What needs you | Overview, Needs you | Menu count |
| A running review | Reviews, Running now | Overview, Running now (with Stop and Log, because it is question 2) |
| The running build or fix | Builder, Working on | Overview, Running now |
| Latest work on a PR | Builder, Your PRs (on its row) | Overview: up to three lines under Running now |
| Each open PR's state | Builder, Your PRs | Overview: "Your open PRs: …" |
| Jobs queued on PRs | Builder, Build queue | The PR row says "Fix queued, number 3 in line" |
| Account use, reset, landing at reset | Accounts, This week | Overview, This week (the same rows, compact) |
| Account steering and caps | Accounts, account card | none |
| Who does what (role picks) | Settings | Overview: one line under Running now |
| Switch state of each part | That part's page | Header pills |
| Why work waits | The waiting row itself | Header band names it once and links |
| Health checks | Overview, Health | none |
| Reviews and jobs per day | Overview, folded charts | none |
| Every event | Activity | none |

## Principles, and what each one decided

- **Recognition over recall:** every row says its state in words, so nobody has to remember what a colour means. A PR row says "Fix queued, number 3 in line", not just a blue pill.
- **Progressive disclosure:** the front shows the answer; Details shows the evidence. The scorecard, usage by task and per-day charts fold. Details that someone opened stay open through the 10 second refresh.
- **Fitts:** the actions used most (Pause all, Do next, Stop, Fix with) are full-size buttons next to what they act on; 44 px tall on a phone.
- **Hick:** one obvious action per row; the rest sit in a More menu. Merging PR follow-up into Builder takes one choice out of the menu.
- **Proximity:** Read limits now sits next to the This week picture it refreshes; Stop sits on the running row.
- **Information scent:** a link says where it goes ("Accounts", "Your PRs"); the band under the header names the page that fixes it.
- **Status visibility:** "Updated 05:56", a dim page when the data is old, and no green all-clear while the page is not live.

## This week (Accounts)

The owner's first wish: every account used for its whole week, none expired unused, none empty days early. One row per account:

    Claude review   [██████░░░░░░▒▒▒▒▒░░░]   22% now · about 61% at reset   resets Tue 22 Dec 00:00 (in 5 days)
                    Takes most reviews and builds now, because it has the most room left.

- The solid bar is used now; the light part is where it will land at its reset at the current pace.
- The words say the verdict: "on track", "about 39% would expire unused", "runs out around Sat 19 Dec 22:00, 1 day early", "used up until 08:12".
- The sentence says what the account is doing and why. It comes from the brain when it sends one (`accounts[].plan`, see docs/state-schema.md) and otherwise from what it runs now and its mode ("Off for jobs: kept for your own chats").
- The landing comes from the brain when it sends it, else from the last 24 hours of readings. No readings: the row shows only used now and the reset.
- A seat with credits gets the same row. A seat with no meter says "No meter" instead of a bar.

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

Never in the page: gate, lane, rung, shadow (outside the scorecard), brake, heads-up, head, em dashes.

## Rules the page keeps

- Dependency free, dark and light, 1440, 768 and 390 wide, keyboard and screen reader, AA contrast.
- No layout jump on the 10 second refresh; a section is only redrawn when its HTML changed; open Details stay open.
- A missing field hides its part. Old state files and other brains keep working.
- The panel decides nothing and runs nothing on the PC: it sends whitelisted verbs only.
