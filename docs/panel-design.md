# Panel design

One design for the whole panel. A change to a page starts here: if a new fact or button has no home in this file, decide its home first, then build it.

## Who reads it, and how

One owner, in short glances, often tired, on a large monitor or a phone. Anything off screen is forgotten. So a glance must give the answer, and one click must give everything.

## The five questions, in order

The owner opens the panel with these questions. The order is the order of the Overview, top to bottom.

| # | Question | Answered on Overview by | The full answer lives on |
|---|----------|-------------------------|--------------------------|
| 1 | What is on, what does it do now, what is next? | The three parts at the top: Reviews, Builder, My PRs, a few lines each | Each part's own page (its switch and its list) |
| 2 | Is anything waiting for me? | Needs you, right below; the menu count shows it from any page | Needs you itself (each card has its button) |
| 3 | Is work flowing, and if not, why? | The band under the header (only what stops work unexpectedly), the switch pills, Health | Reviews and Builder (switch, "why it waits" on each row) |
| 4 | Will my accounts last, and will anything expire unused? | This week: one sentence, then one row per account | Accounts |
| 5 | What got done? | Done in 7 days (one line, charts folded) | Activity, Review history, Recent jobs |

Status visibility: the header always shows whether the panel is live, and the switch pills say what is off. The menu count shows how many cards need you, from any page.

## Pages

Seven pages and help. The three parts that work on their own have a page each: Reviews (everyone's code), Builder (your issues) and My PRs (your open pull requests, to the merge). Each has its own switch, and turning one off never stops another (28 Dec 2026). One list, one home. The old addresses `#follow-up` and `#builder/prs` open My PRs.

| Page | Leads with | Then | Folded (Details) |
|------|-----------|------|------------------|
| Overview | The three parts, one block each: its state, what it does now, what is next | Needs you, Running now, This week, Health (one line when fine), Open the apps (one row per group), Done in 7 days | Per-day charts; cards that fix themselves or wait; urgent issues with other people; apps not running |
| Reviews | The switch with its one-line state, then the mode and (Selective) Your picks | Tabs: Now (running, your picks, the first 6 waiting, with the add box), Team (a top line that says whether anything waits on you, then one line per person; each PR names who acts next), History (8 PRs, one row each) | Older waiting PRs, earlier rounds of a PR, older PRs, Reviewer scorecard |
$1Issues (one repository at a time, what needs you first), Analysis (the issues that matter to you, grouped, each with why it is shown), History (6 recent jobs), Upkeep | Each PR's decisions (open its line), PRs past the first three, queue jobs past the first 6, jobs started and not finished, PRs waiting on others, drafts, each PR's Details, priority and date in each row's More menu, Priorities and deadlines, Additional repositories, Issue sync |
| My PRs | Live PR work and counted tabs | Working, Up next, Needs you, Waiting, All PRs; secondary filters for sessions, paused and drafts | Detailed controls and answers; each row shows its purpose, state, next action and last check |
| Activity | What went wrong today, then what got done | Older days on request | Routine lines (one line per day with counts), technical lines, Who got each job |
| Settings | A search box, then You changed | Tabs: You changed, Who does the work, one per group, This panel | Each setting's Details, More settings |

See [UI system](ui-system.md) for the component/token architecture and migration rules.

## Sections inside a page (tabs)

A long page is split into a few sections, each behind a tab, so a page shows one screen of what you came for. Decided on 16 Dec 2026 from the sources named below.

| Page | Above the tabs (always seen) | Tabs, in this order | Mark on the tab |
|------|------------------------------|---------------------|-----------------|
| Overview | everything | none: one glance | |
| Reviews | Auto reviews: switch, one state line, why reviews wait | **Now** (running, your picks, waiting, add a PR) · **Team** · **History** (review history, Reviewer scorecard) | Now: how many run or wait. Team: "Focus" while one is on |
| Builder | Issue builder: switch, one state line (it names the running job); Needs you, when a PR of yours in another repository has a decision for you: one line per PR, never the cards themselves until you open a line | **Now** (running job, note, saved patches, Build queue) · **Issues** (a repository switch, then the issues held back or assigned there, what needs you first; Priorities and deadlines) · **Analysis** (Issue analysis: four groups, a row opens the analysis with Re-analyze and History) · **History** (recent jobs) · **Upkeep** (Test copy, Docker auto-start, Disk space, Issue sync, Additional repositories) | Your PRs: how many need you. Issues: how many need you, in every repository. Upkeep: "Paused" or "Stopped" when a switch is not On |
| Accounts | everything | none: it fits about one and a half screens, and the chart is read against the rows | |
| Activity | everything | none: it has filters, and tabs over filters would be two rows of choices | |
| Settings | the search box, Reset all | **You changed** · **Who does the work** · one per group (Builder, Reviews, …) · **This panel** | You changed: how many |
| How it works | | **Start here** (one round, why nothing runs, how it connects) · **Each part** · **Full guide** | |

Rules:

- **When a page gets tabs.** Only when it is longer than about one and a half screens at 1440 with real data, and its parts are independent: nobody reads two of them side by side (NN/g "Tabs, used right"; GOV.UK tabs). One level only, never tabs inside tabs (menu breadth beats depth: Miller 1981, Kiger 1984, Larson and Czerwinski 1998). At most eight on a page (Carbon).
- **Nothing urgent only inside a closed tab.** Whatever needs the owner is above the tabs, on the tab as a count or a word, and on the Overview (Needs you, Running now, the band). The tab's count is in its accessible name in words ("Issues, 9 need you") (GOV.UK: hidden content goes unnoticed; Atlassian: page-wide information above the tab line).
- **The switch stays on top.** A part's On, Paused, Stopped switch and its one line of state sit above the tabs on every tab (Atlassian).
- **Which tab opens.** The first tab is the one used most: Now, You changed (or Who does the work when nothing is changed), Start here (NN/g: the default tab holds the high-use content). The menu opens a page at the tab you used last on it, for 30 minutes in this browser; after that, or without stored data, the first tab.
- **Addresses.** Every tab has its own address, `#page/tab` (`#builder/issues`, `#settings/who`), so Back steps through tabs and a link can be shared. An address that names a card (`#builder/priorities`, `#help/needs-you`) opens the tab that holds it, opens the card and scrolls to it. Old addresses keep working: `#follow-up` opens Builder at Your PRs.
- **Empty sections.** A tab whose section has nothing to show is hidden. When a page has one section with something in it, it shows no strip and draws the page as one list, empty lines included ("No review history yet"). The tab you are on is never hidden under you; it goes when you leave it.
- **The 10 second refresh** never changes the tab, never scrolls, never closes what is open and never touches typed text. It may update a count on a tab; it never adds or removes the strip while you are on the page (change blindness: Simons and Rensink 2005).
- **Search in Settings** looks in every tab: while the box has words, the strip steps aside and every match shows, from every tab, with its group name.
- **Computer and phone** get the same words in the same order. On a phone the strip scrolls sideways, with a fade at the cut edge that shows more tabs exist; each tab is 44 px tall. The Builder strip fits its six tabs on a phone instead: each count or word sits under its tab's name, and it scrolls only on a screen too narrow for that. The strip sticks under the header while you scroll, and a jump to a card leaves room for it (Carbon, Primer, Material scrollable tabs).
- **Keyboard and screen reader**: the W3C ARIA tabs pattern. Left and Right move between tabs (Up and Down still scroll), Home and End go to the first and last, Tab goes into the section. A tab shows itself as soon as it has focus, since its content is already drawn. The selected tab has two cues: bold text and an underline (NN/g).
- **Older brains**: a part the state does not send hides, and its tab with it. A page left with one section shows no strip.

Evidence disagrees on two points. NN/g prefers tabs on a computer and accordions on a phone; Carbon and Primer keep tabs on phones and let them scroll. GOV.UK prefers one long page with headings over tabs. The warnings that tabs hide content are expert advice, not experiments. Pitwall keeps one design for both widths (the owner uses both) and uses tabs only on the four pages that are long and made of independent parts.

## The one home of every fact

A fact has one home. Elsewhere it gets at most one line that links to the home.

| Fact | Home | Elsewhere (one line, linked) |
|------|------|------------------------------|
| What needs you | Overview, Needs you | Menu count |
| The state, the current work and the next work of Reviews, Builder and My PRs | That part's page | Overview, its block at the top |
| A running review | Reviews, Running now | Overview, Running now (with Stop and Log, because it is question 2) |
| The running build or fix | Builder, under its switch | Overview, Running now |
| Each open PR: its one status and the one thing it waits for | My PRs | Overview, My PRs block: what it does now and what is next |
| PRs paused for now, and why | My PRs, one line under the switch with its button, and a group of their own | none: a choice is not news |
| An approved PR that sits still | My PRs, its row (how long) | Needs you, only when Pitwall's own tries changed nothing for 2 hours |
| An approved, green PR the builder still checks review feedback on | My PRs: "Waiting for review checks" on its row, from the builder's `reviewWait`, only while the last check is fresh (an old check reads "Approved and green") | none |
| Jobs queued on PRs | Builder, Build queue | The PR row says "Fix queued, number 3 in line" |
| A decision on your PR in another repository | My PRs, Your answers (above the list) | Upkeep, Additional repositories: one line on the PR's row that points there |
| Account use, reset, landing at reset | Accounts, This week | Overview, This week (the same rows, compact) |
| Account steering, caps and sign-in | Accounts, that account's row (opened) | none |
| A choice the owner made (an account off, a part paused) | That account's row or that part's switch | none: a choice is not news, so it never shows in the band or Needs you |
| Who does the work (role picks, model limits, reviews at once) | Settings, Who does the work | Overview: one line under Running now |
| A setting's value | Settings, its group | You changed, when it differs from the default |
| Updating Pitwall | Settings, This panel, Updates: a Git checkout shows Check for updates and Update and restart; the installed desktop app shows Check for app updates, which checks the signed release and asks before installing; a browser on an installed copy shows Open latest release | The desktop tray menu: Check for app updates |
| Switch state of each part | That part's page | Header pills; Overview, one line per part under Running now |
| Free disk space | Builder, Upkeep, Disk space | Overview, Health (one check) |
| Auto or Selective, and the picks | That part's page, under its switch: the mode control, then Your picks (Selective only) | Header pill "Reviews: only your picks, 2 open" |
| Why work waits | The waiting row itself | Header band names it once and links |
| Health checks | Overview, Health | none |
| Reviews and jobs per day | Overview, folded charts | none |
| Every event | Activity | none |
| An issue assigned to you in another repository (Docs, Infra) | Builder, Issues, that repository on the switch | Upkeep, Additional repositories: one line with the count, linking there |
| Priority and deadline of an issue | The issue's own row (label; controls in More) | Priorities and deadlines lists the urgent and dated ones, folded |
| The Notion row linked to an issue (title, status, release, the tag the release rule would set) | A small chip right after that issue's link, wherever an issue is listed: Issues, Build queue, Next in line, picks, Recent jobs, Analysis, Priorities, Needs you cards that link an issue, and Your PRs (the chip of the issue the PR names) | none: the chip is the fact |
| Notion work of yours with no GitHub issue yet | Builder, Issues, "Only in Notion" | Overview: one line under Your open PRs ("Notion: 31 issues linked, 2 only in Notion, next release ...") |
| A write Pitwall would make to Notion | Overview, Needs you: one card per write with its exact words, Confirm and Skip | Overview Notion line: "N writes to confirm" |
| A Notion request to create or update from your issues | Builder, Issues, "Notion in step" (planned, different, conflicts, not certain, last writes) | Overview, Needs you: one card per request, only when writing is on |
| Background desktop checks (Windows x64 only) | Setup, its own card after Check coding agents: Verified, or the copyable local setup command; once verified, the verified check names and the copyable setup and disable commands. Never a button that runs a check | none |

## Principles, and what each one decided

- **Recognition over recall:** every row says its state in words, so nobody has to remember what a colour means. A PR row says "Fix queued, number 3 in line", not just a blue pill.
- **Progressive disclosure:** the front shows the answer; Details shows the evidence. The scorecard, usage by task and per-day charts fold. Details that someone opened stay open through the 10 second refresh.
- **Fitts:** the actions used most (Pause all, Do next, Stop, a question's own answer) are full-size buttons next to what they act on; 44 px tall on a phone.
- **Hick:** one obvious action per row; the rest sit in a More menu. Merging PR follow-up into Builder takes one choice out of the menu.
- **Proximity:** Read limits now sits next to the This week picture it refreshes; Stop sits on the running row.
- **Information scent:** a link says where it goes ("Accounts", "My PRs"); the band under the header names the page that fixes it.
- **Status visibility:** "Updated 05:56", a dim page when the data is old, and no green all-clear while the page is not live. One slow or failed read of the brain is not "Not live": the page keeps the last data, the dot turns amber and the header says "controller slow, retrying". Not live comes only after 5 minutes without an answer, or when the panel server itself stops answering. The server sends at least every 30 seconds, so a long read never looks like a dead page.

## How each page keeps short

Measured with the owner's real state at 1440 wide (live-state-2.json). Each page was cut by folding and merging; no fact or control was dropped.

| Page | Before | After | How |
|------|-------:|------:|-----|
| Overview | 1950 (17361 with a 116-issue project list) | 1424 | Needs you holds only what the owner can act on; health one line when fine; apps one row per group; idle parts in a word; the project list on Builder |
| Reviews | 2087 | 1235 | One Reviews now list; history 8 PRs, one row each; Team one line per person |
| Builder | 5599 (10523 on 22 Dec, with 20 open decision cards above the tabs) | 2364 (1357 on 22 Dec; the first running job 423 px from the top, was 6594) | Your PRs two lines each; priority in each row's menu; holds and priorities folded; 6 recent jobs; Needs you one line per PR; Build queue first 6; jobs started and not finished folded |
| Accounts | 1648 | 962 | One list; each row opens to its controls; one forecast; one sentence on top |
| Activity | 3955 | 1528 | Routine lines fold per day; review and second review one row; failures first |
| Settings | 10538 | 2126 | Search, You changed, groups closed; one sentence per setting; one Who does the work |

## Plain states (28 Dec 2026)

The owner read "Builder: Selective, 4 left" and "Review base paused" beside running reviews and could not tell what was on. So:

- **One line per part.** Under Running now the Overview has a line for every switch, and for the parts the brain names in `parts` (merges, conflict fixing, a scanner): On, Paused, Stopped or Off, then what it does now, since when, and why.
- **A part that is not on says what On does:** "Press On: the test copy is rebuilt for new code again." In words on the page, not only in a tooltip.
- **A paused part names a neighbour that goes on.** "It is not rebuilt for new code. Reviews still run, with the last copy." When reviews are off too, it says that instead.
- **On is only said when it is true.** If the brain's own setting keeps the builder off while its switch says On, the page says Not working, in red, and how to turn it back on.
- **No reason is made up.** A pause with a saved reason (`control.<part>.why`) shows it; one without says "with its switch", so it is clear that no limit did it.
- **Names.** The shared review copy is "Test copy". The mode is "Only my picks" on the page; "Selective" stays the word in the state, the verbs and these documents.
- **Reviews by hand.** While reviews run only your picks, the Reviews page says "Pitwall reviews only what you start here. Nothing starts by itself." and lists "Waiting for your review": the open PRs that ask for you or are assigned to you, latest first, each with one button, Review this one now. The other open PRs are folded below. There is no Skip there, because nothing starts by itself.
- **Old lines say so.** When the builder's last check is more than 15 minutes old, the picks say how old they are.
- **Disk space** is a Health check and a card in Upkeep: free space, what was cleared last and how much came back, and under how many GB new jobs wait. Nothing shows when the brain does not measure it.

## Auto and Selective

Reviews and the builder each run in one of two modes, beside their On, Paused, Stopped switch. The switch says whether anything may start; the mode says what may start.

- **Auto** (the default, and what an older brain means): starts work on its own whenever there is room, as before.
- **Selective**: only what the owner picks starts. Running work finishes, and a running review's approval check still runs so its approval can post. When every pick is done the part stays Selective and idles, and its line says so ("Only what you pick starts, and your 3 picks are done. Pick more, or switch to Auto."). That is his choice, so it never shows in the band or in Needs you.
- **The builder in Selective** limits new builds only. Your open PRs are the work of My PRs, which has no mode: it takes all of them, always.
- **Picks**: in Selective the Do next buttons read Pick (waiting reviews, the Build queue, Issues), and the Review next box reads Pick. A PR is never picked for the builder. Your picks sit under the mode control above the tabs, so they show on every tab: Running, Next, Can't start (with the reason) or Done (folded, with Clear done picks). Remove takes a pick out.
- **Switching to Selective** with items already in Up next asks once: keep them as picks, or start empty.
- **Phone**: the same rows in the same order; the two controls wrap onto their own lines.
- A brain that sends no `modes` shows no mode control and no Pick wording.

## Rows: two lines, then Details

A row is its state and title, then what happens next or who must act. Everything else (blockers, notes, evidence, times) is under Details on that row. Lists show what needs the owner first, then what moves, and fold what waits on someone else into one line with its count.

## One question, one look (26 Dec 2026)

The owner could not decide, because he could not understand what a card wanted. So every question on every page is drawn by one function from one shape (docs/state-schema.md, Plain questions), and every writer follows one rule (`core/plain-question.md`). It holds for Needs you, held issues, decisions on PRs in other repositories and held merges.

- **Order:** the question; what it is about (the number with its title); short lines with space between them; one small example; today beside after, as two boxes the page draws; the answers as big rows, each with what it leads to and its bad side after "But:"; the best one marked, with "Pitwall picks this." and why; one main button that says the picked answer; what was not checked; then **Original words**, folded, with the technical details and the other buttons.
- **Never hidden, never dressed up.** A card that breaks the rule shows its first words with "This card is not in plain words yet." and why. It is said again when you open it, or when it is first.
- **Nothing to decide says so,** and says it may be ignored.
- **Overview:** the first question starts open; the others are one line each with their best answer, and open on a click. A card you opened or closed stays so, and so does your picked answer.
- **Old facts are marked.** A question written more than a day ago says "Not checked: if this is still true", with the day.
- **Size:** 16 px lines, 15 px in the answers, at most 680 px wide; every answer and button is at least 44 px tall on a phone, and the two boxes stand under each other there.
- **Words:** "Best", never "recommended" or "suggested" on these cards.

## A held issue is a question, not a hint

The owner has not read the issue. So the row asks one question in everyday words, names the best answer and why, and has one button that does it. Everything else folds: the options (2 to 4, what happens and what it costs), what was checked, and the exact words that go out.

- **Order:** answers the docs or code already settle (one click, or Build all), then real choices, then the others (no brief yet, or a failed build).
- **Build all means clean, not only sure.** A row joins it only when the hard check passes too: nothing it waits on is still open (a PR, a docs item, Blocked), the doc line is there, no other owner's part, and the backend and drawing exist. A sure row that misses a point stays one click on its own row and names what is missing.
- **The button says what happens** ("Build it", "Ask Maya", "Close it"), never "OK". Building starts on one click because the hold can be put back; anything posted on GitHub shows its exact words and asks first.
- **No pick, no default:** when the agent is not sure enough to pick, nothing is preselected and the button waits for a choice.
- **Own words** stay one click away (Something else…).
- **A click is never lost and never silent.** The choice is saved first and shown at once in Your decisions, with its own state. Sending happens behind it and retries. A failure says why in words and offers Try again and Put back. Never report a group of actions as only a count.
- **An old brief can't be used:** when the issue changed, its buttons are off until the new brief is there.

## A decision on your PR in another repository

When the repository lane leaves a decision on a PR of yours (docs PRs keep only basics for the lane), it shows in **Your answers** on the My PRs page, between the switch and the list. The PR's row in Upkeep, Additional repositories keeps one line that points there. The card is built for one clear next action and few controls.

- **The jobs come first (22 Dec 2026).** Needs you never pushes the running jobs off the first screen. Twenty open cards once filled 6375 px above the tabs, and the first running job sat 6594 px down. So the cards stay behind one line per PR until opened.
- **One line per PR, closed.** "Docs PR 1313 · <its title, cut at a word>", a pill "2 decisions need you" (or "All answered"), "1 reply ready to post" when a drafted reply waits for Post reply, and "0 of 2 answered". The PRs that need you come first. At most three lines show; the rest sit under "Show 2 more PRs (6 decisions)". The lane's own wait reason is not repeated there.
- **Opened, one decision at a time.** An opened line shows Open on GitHub, then the first decision that needs you, then "Show 6 more" for the others, answered ones included. A decision with a drafted reply or typed words always shows, so nothing in progress is folded away.
- **On a phone** the whole Needs you card starts closed, as one line with its count ("20 decisions on 5 PRs in other repositories"), so the running job shows on the first screen. On a computer it starts open, showing the PR lines. Opened lines and typed words survive the refresh.
- **Step 1, the question.** A small line: "Step 1 of 2 · asked by @grace · open thread" (the thread link, else the PR). The question in one sentence. The options are radio rows; the lane's pick carries a "Best" pill with "Pitwall picks this." and its reason under it, and starts selected. The evidence lines sit under Original words, folded (26 Dec 2026, see One question, one look). "Write my own answer" opens one answer box (with "Use the options instead" to go back). One button: Review reply →.
- **Every decision is answered by picking (22 Dec 2026).** Typing into two empty boxes was slow and unclear. A decision that arrives with no options says "No options yet: Pitwall works them out from the point on its next pass" (or, when the lane has no such step, "This decision came without options. Write your own answer."), and "Write my own answer" stays one click away, never an open box. The lane works the options out from the point's own words (marked "Options worked out from the point's own words"), tries each card at most 3 times, and after that the card says so. The same point never shows twice: a card with the thread link and options and one with only the words are one decision. The same question asked on two threads stays two.
- **Step 2, the reply.** "Step 2 of 2 · this posts as you on GitHub, and Pitwall commits the change". The exact words, read-only, in a quiet box. Buttons: Post reply (the one main button), Edit words (the box becomes editable; Save words keeps the edit, and Post reply comes back with the saved words), and Back (cancels the draft). When the voice check refuses the words, it says why and Post reply waits for an edit.
- **Words first.** Nothing is written or posted until you press Post reply. The words show the moment the draft returns, not on the next refresh.
- **Once.** The okay is saved; a second click changes nothing. The lane writes the decision into the PR, pushes one commit and posts the words once, with a hidden marker, so the reply is never read as a second answer.
- **After.** The card is one line: a check mark, a short label, "posted 23:40 · commit abc1234" (Bangladesh time) and View on GitHub. Okayed and not yet posted: "Posting…" with Cancel. A pick that did not go through: one line of why, with Try again (it takes the okay back, drafts the same answer and opens step 2 for a fresh Post reply; if the decision changed meanwhile, it opens step 1 and says why). A new okay after Try again shows Posting… until the lane's next pass.
- **GitHub counts too.** A reply you write on GitHub is read by a cheap model; the card clears only when it really answers the question, and otherwise says why it is still open, on step 1.
- **Never under the cursor.** Typing, the selected option, an open answer box, edit mode and every opened line survive the 5-second refresh.
- **GitHub is the record.** The posted reply carries the decision, the reason and the evidence; the card only shows where it went. Off switch: rule builder.docsPicks.

## One row pattern for lists of work

The Build queue, Up next (Builder and Reviews), Next in line and Your picks use one row, decided on 22 Dec 2026 after the owner found some rows could be dragged, some had Do next and More, and some neither, with no reason given.

- **The row.** Grip, number, what it is and its line, then the actions in one place on the right: the order control or Do next / Pick, then Remove, then More (priority, date, Open on GitHub). On a phone the actions wrap under the row, right-aligned.
- **What can move, and why.** Only your own order can be changed, because it is the only order that is saved (`order build <list>`). Those rows carry the grip, a number box and up and down arrows. Drag does not work on touch, so the arrows and the number box are the phone's way.
- **What can't move says so.** The builder's own order is worked out again at each check from priority and deadline, so it has nothing to save: its rows keep an empty grip slot, and a heading says "The builder's order: worked out from priority and deadline at each check, so these rows don't move. Do next puts one into your order." A pick that won't start sits under "Won't start yet" and still moves with your order.
- **Selective.** Picks have no order of their own (they are added and removed, never moved), so in Selective the queue shows Pick or Remove on each row and no arrows; the heading says only picked issues start.
- **One word for one action.** Remove (never a cross) takes a row out of your order or your picks.

## Activity: what happened, not a log

Each line is one of four kinds. **Went wrong**: a failure or a job not handled; it leads its day with a red edge. **Needs you**: an alert card; amber edge. **Will retry**: a job that ended on a `[retryable: ...]` marker, or a review the step watchdog unstuck; it fixes itself, so it is muted (grey edge), not counted as went wrong, and not folded away. **Done**: anything a rule does not call routine, so an unknown line always shows. **Routine**: job starts, restarts and wake-ups, the review base, process counts, PRs waiting for checks; they fold into one line per day with their counts and open in place. The day line says how many things got done, how many went wrong and how many will retry by itself. Under a went-wrong or will-retry line, one plain sentence each says what went wrong, whether you need to do anything, what Pitwall does next (its place in the build queue, running again now, ran again at a time, tries again in N minutes, or does not try again), and the lesson saved with it, if one was saved within a minute of the line. It uses only what the page already has: the line's own marker, the build queue, Needs you and the later lines. Activity rows are table rows: a class on a row (`needs`, `wrong`, `retry`) only colours its edge, and no container rule may match a `tr` or `td` (the old `.needs` and `.empty` rules did, and squashed the row).

## Log windows: steps first, the technical log folded

Every log button opens the same window, and the server works out its top part in one place (`server/log-steps.mjs`, `plainFor` in `server.mjs`), so a change reaches every log at once.

- **Review logs** (a running review's Log button on Reviews and Overview): steps, as below.
- **Builder job logs** (build, fix, merge, finish and docs PR fix jobs: the running job on Builder > Now and Overview, and every finished job with a run folder on Recent jobs and on its Activity end line): the same steps view with the builder's own steps: getting the branch ready, reading the issue and its comments, the docs, the code, writing the change, tests, the fresh check of the draft, the app, screenshots, committing and pushing, answering review points, merging and writing up the result. A sub-agent's own lines count towards its step. The outcome comes from the job's `result.json`, so a job whose stream ended well but whose result says failed shows as failed, with the reason, what happens next (it tries again by itself, its place in the build queue, or it waits for you) and the lesson saved. There is no usual time per step yet: builder jobs record no stage timings. A log over 4 MB is read as its first megabyte and its last 3 MB, and says that steps from its middle are left out.
- **Self-heal and hand-off runs** (a card's log when it is a model's stream log): the same steps.
- **Logs with no phases** (Builder log, Watcher log, the autopilot's fix logs on cards, hand-off packs, a custom brain's logs): one plain line on top (for the builder and watcher logs, how many jobs or reviews ended in the last 24 hours, how many failed, and the newest line), with the raw lines folded the same way.

The Review log window answers "what is it doing, and is it slow?" before it shows any command. On top: one line with what the review is doing now (or, when it stopped, what failed and what happens next, taken from the review's row), then its steps in order, each with Done, Running, In the background, Failed or Stopped, the time it took, and for a running step the time so far against the usual time (the median of that stage over the last 30 reviews; amber when past one and a half times it). Below, folded, the raw lines as "Technical log". The steps come from the log itself (`server/review-steps.mjs`): known commands map to fixed step names, and a reviewer may write its own `step: ...` line. While a review or a builder job runs the window refreshes every 10 seconds.

## Settings: find, see what you changed, then groups

A search box finds any setting by its words. You changed lists every setting that differs from its default, with its controls. Each group is one closed line with how many settings it has, how many you changed and its parts. A setting says in one sentence what it does in its current position; the other position and the long text are in Details. Who does the work holds, per role, the pick, its Claude model limit and how many run at once; how Pitwall chooses and the configured providers fold inside it.

**Switches that live in config files.** The panel server's own switches are ordinary rows in PC and upkeep and in Notion, after the brain's rows of that group. Numbers and follow-up choices sit indented under their switch and show only while it is on. A switch that needs a value from a local file is disabled, with one amber line under its sentence: "Needs a command (dockerEngine.doctor.command) in config.json first." The line names the exact key; the page never offers a box for it. Such a row is never under You changed while it is off. Turning on anything that stops programs, restarts Docker, merges or writes in your name asks first, in plain words about what will happen.

**Where new builds come from** (28 Dec 2026) is one choice beside the priority settings, not a new page: it changes which issues may start, as the priorities do. An issue that it holds back shows its reason on its own row in the Build queue.

## No sideways scrolling

No page may be wider than the screen at 390, even with every fold open and long links and paths in the data. `scripts/dashboard-actions.cjs` checks it on every page. The page lets long words break anywhere, buttons wrap, dropdowns shrink to their row; column headings, times and pills stay whole.

## This week (Accounts)

The owner's first wish: every account used for its whole week, none expired unused, none empty days early. One sentence on top answers it, worked out from the rows: "Work goes on until about Thu 14:00, then waits until Fri 09:00, when Work resets", or "Claude primary is used up until 18 Dec 18:28; the others carry on." Only what needs attention is coloured. Then one row per account:

    Claude review   5 hour [███████░░░░░░░░░░░░░]   28% now   resets today 11:00 (in 2 h)
                    Week   [██████▒▒▒▒▒▒▒▒░░░░░]   22% now   resets Tue 22 Dec 00:00 (in 5 days)
                    Takes most reviews and builds now, because it has the most room left.

- Every limit that can stop the account has its own bar: the 5 hour limit above the week, on Overview and Accounts. Never merge them or put one only in words.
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
| Auto, Only my picks | A part's mode. Auto starts work on its own; Only my picks ("Selective" in the state) starts only your picks. On the Builder it limits new builds; fixes, conflicts and merges of your open PRs go on | Selective (on the page), manual mode, whitelist |
| Test copy | The shared copy of the app that reviews test in | review base, base |
| Not working | The switch says On, but the brain's own setting keeps the part off | idle |
| Pick | Something you chose for a Selective part to do | selection, allow-list |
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
  One exception, off unless `config.json` names the heartbeat and the start command in `keepAlive`: the server starts the brain's watch when its heartbeat is stale (Keep-alive, below).

## Issues tab (22 Dec 2026)

The owner found the tab unusable: one fold titled "90 assigned issues it won't build now", 13 px grey rows, and the builder's own words ("peer build", "skipped:", "brief"). Rebuilt from these sources:

- **One repository at a time.** A switch on top: Monorepo, Docs, Infra (any added repository), each with its count and "N need you". It is a segmented switch, not a second row of tabs, because Issues is already a tab (one level only, see above; NN/g "Tabs, used right": one row of tabs). Material 3 segmented buttons are for switching views with 2 to 5 segments; Material now prefers its connected button group for new work, and Pitwall's own `.seg` switch already is one. A repository with nothing says so in one line instead of hiding (NN/g empty states: say why it is empty). The choice stays for the browser tab's session.
- **What needs you first.** One line under the switch says it, the first part bold ("19 need your answer · 68 wait on someone else"). Groups in order: Needs your answer (open), Ready to close (open), Waiting on someone else, Not code work, Hidden (closed). Your answers fold to one line once all went through; anything sending or failed stays open. Docs and other repositories: Waits for your okay, The builder is on it (open), On hold on GitHub, The builder can take these, Not for the builder (closed). Users scan and read the start of lines (NN/g "How users read on the web"), so the answer leads.
- **Each issue: what, where, what next.** A question row leads with the question, then the issue number and area, then "Best: …" with its reason. Other rows: the title (the "[FE]" tags become a muted area word), the number, then one sentence of where it stands. The page puts brain codes in words ("skipped: …", "(skip.json …)" and "brief" never show); an unknown line shows as the brain wrote it.
- **One main button.** Build it, Ask someone, Okay and build, Do next (Pick in Selective), Unhide, Close issue (Ready to close) or Open on GitHub (Waits for your okay), filled in the accent colour; a second plain button only for Explain it (or Choose an answer when nothing is suggested). Everything else is under More: Open on GitHub, Write my own answer, Close issue, Hide from the builder, priority and date. Waiting rows have no main button: there is nothing to do yet. Show only the most important options first (NN/g progressive disclosure); primary gets the most emphasis and its own colour (NN/g button states; Gestalt similarity). The issue number stays a visible link, so a hidden menu is never the only way (NN/g contextual menus).
- **Text and targets.** Body 15 px, titles and questions 16 px, details 14 px (Material 3 body large 16, body medium 14). Buttons 36 px tall on a computer and 44 px on a phone (WCAG 2.2 2.5.8 asks 24 px, 2.5.5 asks 44 px; Apple's default iOS control is 44 pt). Rows have 16 px of space and no fixed heights, so text spacing and 200% zoom lose nothing (WCAG 1.4.12, 1.4.4).
- **Words.** Plain words the owner uses (NN/g plain language): "Needs your answer", "Waits for your okay", "On hold on GitHub", "Best", "Explain it", "More about this". Never: brief, clean check, gate, peer, lane, skipped, call.
- **Kept.** Every action of the old tab, with the same server verbs and confirms; `scripts/dashboard-actions.cjs` clicks each on the page and checks what it sends: okay, build, tell, hide, unhide, close, close all, decide, decide all, put back, try again, priority, the repository switch and the Upkeep link. A repository that fails one GitHub read keeps your choice and comes back on the next good read.

## Notion beside GitHub (22 Dec 2026)

- **Off by default.** Nothing shows, nothing is read and nothing is written until `notion.on` is on, in Settings or in the local config file. The page can change only the two on/off switches and how often they run; writing is allowed only in the file.
- **One chip, everywhere an issue is listed.** "Notion · <topic> · <status> · <release>" right after the issue link, in the same row, so the same work never shows twice. The chip links the Notion page; its tooltip has the request id and why the release rule says what it says. When the rule gives another release than the row has, the chip adds, in amber, "would set <release>" on a row Pitwall itself would tag, or "rule says <release>" on any other row.
- **Only in Notion** is a card on the Issues tab after the issues: open Release plan rows in your modules or assigned to you, and requests assigned to you, that link no GitHub issue. Each is one row: topic and kind, then status, release, module and why it is shown. First 8, then "N more" folded. A request whose page is not read yet is left out until it is (the note counts them), because it may link an issue.
- **Writes are Needs you cards** (owner "you", amber): the title says what (add a request, link a request, tag a release), the status says why, then "Will write:" and the exact lines, then **Confirm** (primary) and **Skip**. Confirm checks Notion again first; a card whose check fails says why and writes nothing. Skip keeps the card away while its words stay the same.
- **Phone**: the chip wraps under the link like any other inline label; cards and rows are the usual ones.

## Notion in step (23 Dec 2026)

- **One card on the Issues tab**, after Only in Notion. Its note says when it last checked and whether writing is off. Folds, each only when it has rows: what it would write, what differs because a person set it, requests that name somebody else (no button, because only a person settles it), what is not certain, and last writes. The differences and the conflicts start open. A long fold shows the first 200 and says how many there are.
- **Needs you** holds ten requests at a time.
- **Old value → new value** on every line, in the table's own column names, on the plan, the Needs you card and the log.
- **Buttons.** Stop or Start on the card; Use GitHub's value on a difference; Undo on a write, with a confirm. The sync itself is a switch in Settings, Notion; its writes are turned on only in the local config file.
- **Phone**: the same rows; the buttons go under their lines.

## Issue analysis (2.32)

- **Where**: Builder page, its own tab "Analysis" after Issues. Hidden (and the tab with it) when the brain sends no `issueAnalysis`.
- **Header line**: coverage in bold (analysed of relevant, percent), light and deep counts, issues left; cost (paid, and list price on plans; red when anything went to a paid provider); what the backfill does or waits on; when the screen last ran. A Refresh button.
- **Groups**, in this order, each folded under a summary with its count and how many are analysed: Your responsibility, Needs your action, Touches your areas, For awareness (folded by default). Analysed rows first. At most 150 rows a group.
- **Row**: the key and title (a button that opens the detail), the class pill (or "Not analysed yet"), "Re-analysing" or "Changed since" when true; one dim line "Shown because ..." with the analysed time and a GitHub link; one line with the next step or the blocker.
- **Detail** (inside the row): summary; still true or not, class pill and its reason; Findings, Recommended next (with who), Blockers; Sources and History folded; Re-analyze with the last-analysed time, who analysed it and why it ran, and "docs and code moved since" when they did. The words "Read only: nothing is posted and no build starts" stay next to the button.
- **Loading**: the list loads when the tab opens and every minute while it is open; a detail loads when its row opens. After Re-analyze the row says Re-analysing and the detail is read again every 20 seconds until a newer analysis is there (at most 15 minutes).

## What each kind of work runs on (2.33)

- **Where**: Settings, Who does the work, under the role picks. It is the one home of this fact; nothing else repeats it.
- **Row**: the kind of work (Build, light) with the model on the right, and one dim line saying why in numbers ("Opus: ships 90% of all builds over 135 runs at about $5.91"), plus "Not used: ..." for a provider whose results are worse. Two lines, like every row.
- **Details**: "Every model's numbers" folded: runs, percent good, dollars a job and later rounds per model, per kind of work.
- **Questions**: "Cheaper, if you allow it" and "Better, at more cost" list what the data favours outside the owner's floor, ceiling or rules, with the numbers and the rule that keeps it out. They never change anything by themselves.
- **No questions**: nothing is pinned, so the data decides and nobody is asked: the row names the cheapest proven model, the strongest one beside it, and a model that lost the work because its recent results got worse.
- **No data**: the section does not show. With nobody proven the row says so and names the default model.

## Keep-alive in Health (23 Dec 2026)

Background parts are health checks, not a new card or page. Each part the brain keeps running is one chip in Health's folded "N fine" line: "Review watcher running", "Issue sync on schedule". A stopped part is a broken row like any other, with one button, **Start**; the Autopilot row gets the same button, which the panel answers itself because the brain's watch is what stopped. A part switched off with its own switch stays a quiet chip ("switched off"): a choice is not news. The on/off for keep-alive is one setting in Settings ("Keep Pitwall's background parts running"; the panel's own half has its row in the same group), not a new switch in the top bar, so the cards keep their few buttons.
