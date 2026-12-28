// node builder/parts.selftest.mjs: an issue too big for one PR stays open after its first part. Reads the prompt and the pick-up rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const here = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const step = here("./prompts/build.md").split(/\n(?=\d+\. )/).find((s) => /gh pr create/.test(s)) ?? "";
assert.match(step, /`Closes #<issue>`/, "a PR that does all of it closes the issue");
assert.match(step, /one part of it, write `Part of #<issue>` in place of `Closes #<issue>`/, "a part never closes it");
assert.match(step, /comment once on the issue with what is left/);
assert.match(step, /the PR of the last part says `Closes #<issue>`/);

// The builder holds an issue while its PR is open or was closed unmerged, and never because its PR merged.
const tick = here("./tick.mjs"), rules = tick.slice(tick.indexOf("function nextIssue("), tick.indexOf("report.push({ issue: n"));
assert.match(rules, /builtPr && !builtPr\.closedAt && !builtPr\.mergedAt \?/);
assert.ok(!/builtPr\??\.mergedAt \?/.test(rules.replace(/!builtPr\.mergedAt \?/g, "")), "a merged PR alone does not hold the issue");
console.log("parts selftest ok");
