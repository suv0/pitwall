# From issue to PR: how saved work reaches a PR

This page records how Pitwall takes an issue to a draft PR when part of the work runs offline on a second model, and why it works this way. The normal review and merge rules come after the draft PR and are not changed here.

## What went wrong before (December 2026)

- **Work was built before anything could deliver it.** A second model built issues offline and saved a patch. The only step that could turn a patch into a PR was a full build on the main model, and that step waited behind every issue the owner had put first. Four patches sat for three days, and the saved-patch queue (4 places) stayed full, so no other offline build could start either.
- **Findings went nowhere.** An independent check read each patch and listed problems and missing tests, then stopped. Nothing sent those findings back to be fixed.
- **Failed tries started over.** A build that ended early lost its work: the next job's setup reset the checkout. The silence rule also counted a run as dead while it was busy in a long setup step, or after it had written its result, and left that runner going while the next job reset the same checkout.

## What Pitwall does now

**1. One state machine per saved patch** (`core/prepared-flow.mjs`): check, repair, recheck, then ready or a card.

- **Check.** A model that did not write the patch reads it against the issue. A check that already ran on the same patch counts, so it is not paid for twice.
- **Repair.** Findings, and missing tests the offline model can add (a unit spec, a typecheck), go back to the model that wrote the patch. It fixes them in the run's own isolated checkout. Each round saves a new patch file; the earlier ones stay.
- **Recheck by a different model.** The rechecker is never the model that wrote the revision. A different model family comes first, and a model that checked an earlier round comes last.
- **Ready.** No findings are left. Checks only a full run can do (Docker, a database, screenshots, GitHub) are not looped on: they pass forward. The main builder then rebases the patch onto the current default branch, confirms each earlier finding is fixed, runs those full checks and opens the PR as a draft. From there the usual self-check, review and merge rules apply.
- **Card.** The loop stops and asks you when the round limit is reached (2 by default, `builder.repairRounds`), when a repair changes nothing while findings are left (with no findings left, the missing proof goes forward to the full run instead), when the run's checkout cannot be put back to the checked patch, or after 3 failed steps in a row. It stays stopped until you choose: run the loop again, or build the issue fresh. Nothing loops.

**2. Finish before starting.** A patch that passed its recheck is built before new issues, including ones you put first (`builder.finishPreparedFirst`, on by default). It is nearly done, and while it waits it holds a place in the saved-patch queue.

**3. Resume from saved work** (`core/resume.mjs`). When a build or fix ends without its PR or push, its uncommitted files and unpushed commits are kept as one local commit under `refs/pitwall/wip/<kind>-<number>` before the checkout is reused. A fix or finish keeps only what that try added on top of its PR head. The same change is also written as a patch file in the run folder, and the next try of the same job applies it and continues instead of starting over. Nothing is pushed. The existing retry limit still ends the job after its tries and raises a card. Off switch: `resumeSavedWork: false`.

**4. A fairer silence rule.** A run that wrote its result but did not exit is closed with its result, not counted as a silent death. Only a recent result counts that way: after 30 quiet minutes the process number may belong to another program, so it is never ended on that alone, and a silent runner is ended only while its heartbeat stopped less than 30 minutes ago. In the owner's setup a long blocking step is also announced with its own time limit, and a silent runner is ended only when its command line is still that run's runner.

## Why this design

- **Generate, verify, repair is the established shape** for code made by models: produce a change, check it with an independent verifier, feed the concrete findings back, and stop after a small fixed number of rounds. Repair rounds help most early, and returns drop after one or two, so a low cap (with a card) beats retrying until it passes. The verifier must not be the author, which is why the rechecker is always a different model.
- **Gated pipelines fail fast and only promote what passed a stage.** Here the stages are check, repair, recheck and full build. A stage that cannot run offline (Docker, a database) is never faked: it passes to the stage that can run it.
- **Stop starting, start finishing.** Work-in-progress limits only help when finished work drains the queue. A checked patch that waits behind new work blocks the whole offline lane, so it goes first.
- **Checkpoints keep paid-for work.** Long jobs keep their partial state and resume from it. A local commit under a private ref is the cheapest checkpoint git offers, and it never reaches the remote.

## Considered and not chosen

- **Deliver patches straight from the offline queue** (`review-delivery`): it needs a hand-written policy per issue and a fully verified commit, and no step writes those. Making the offline model deliver would skip the full checks that only the main builder can run.
- **Retry until the checker passes:** it can loop and spend budget on the same finding. The round cap and the "repair changed nothing" rule stop it.
- **Let the offline model build only after the main builder has room:** it would leave the second model idle most of the time. The saved-patch queue limit (4) already keeps it from running far ahead.

## Where it lives

- `core/prepared-flow.mjs` (with its selftest): the state machine, the rechecker choice and the card rules. The offline lane that drives it (one step per tick, one patch at a time) runs in the owner's own setup, not yet in this repository.
- `core/resume.mjs` (with its selftest): keeps and hands over unfinished work. `builder/tick.mjs` uses it for every build, fix and finish job.
- `builder/common.mjs`: the silence rule. A result line now wins over a missing heartbeat.
