// node server/buildlog.selftest.mjs: checks the builder.log line reader on made-up lines. No files, no network.
import { parseBuildLine, FAILED, NOT_RESULT } from "./buildlog.mjs";

let bad = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) { bad++; console.error(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); } };
const T = "2026-01-01T10:00:00Z";
const row = (line) => { const r = parseBuildLine(line); return r && [r.outcome, r.note, r.minutes]; };

eq("timed out", row(`${T} build 2634 ended: timed out (PR 2676): the job ran past its limit after 40 min`), ["timed", "(PR 2676): the job ran past its limit", 40]);
eq("nothing to do", row(`${T} build 12 ended: nothing to do (PR 77): already built`), ["nothing", "(PR 77): already built", null]);
eq("fixed", row(`${T} fix 5 ended: fixed after 9 min`), ["fixed", "", 9]);
eq("pr", row(`${T} build 7 ended: pr: opened PR 8 after 22 min`), ["pr", "opened PR 8", 22]);
eq("merged sha", row(`${T} merge 9 ended: merged 4f2a9c1`), ["merged", "4f2a9c1", null]);
eq("held", row(`${T} finish 3 ended: held: needs a person`), ["held", "needs a person", null]);
eq("failed colon", row(`${T} build 4 ended: failed: tests failed after 12 min`), ["failed", "tests failed", 12]);
eq("skipped", row(`${T} build 4 ended: skipped: bot report`), ["skipped", "bot report", null]);
eq("answered", row(`${T} build 6 ended: answered`), ["answered", "", null]);
eq("other line", parseBuildLine(`${T} build 6 started`), null);
eq("kind and target", (({ kind, target }) => [kind, target])(parseBuildLine(`${T} finish 31 ended: pr`)), ["finish", 31]);
eq("timed is failed", FAILED.has("timed"), true);
eq("nothing is not failed", FAILED.has("nothing") || NOT_RESULT.has("nothing"), false);

if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log("buildlog selftest: ok");
