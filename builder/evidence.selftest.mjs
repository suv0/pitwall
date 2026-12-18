// node builder/evidence.selftest.mjs: a fix job attaches the screenshots a reviewer asked for itself, on an orphan
// assets branch, and never hands them to a person. Reads the prompt only. Exits 1 on any failure.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const fix = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "prompts", "fix.md"), "utf8");
const step = fix.split(/\n(?=\d+\. )/).find((s) => /request for evidence/i.test(s)) ?? "";
const checks = [
  ["E1 the fix prompt has an evidence step", step.length > 0],
  ["E2 shots go to an orphan assets/pr-<n> branch through the git data API", /orphan branch `assets\/pr-<n>`/.test(step) && /git\/blobs/.test(step) && /no parents/.test(step)],
  ["E3 never onto the PR branch", /Never push them to the PR branch/.test(step)],
  ["E4 the PR body links them from that branch, the thread gets the commit SHA", /blob\/assets\/pr-<n>\/<file>\?raw=true/.test(step) && /commit SHA/.test(step)],
  ["E5 alert only when they could not be made, never because images are needed", /never because images are needed/.test(step)],
  ["E6 only a trusted reviewer's request counts", /trusted reviewer/.test(step)],
];
for (const [name, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
const failed = checks.filter(([, ok]) => !ok).length;
console.log(`\n${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
