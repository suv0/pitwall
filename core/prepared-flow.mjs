// Saved-patch repair loop. A patch another model saved offline goes through one state machine:
// check -> repair -> recheck by a different model -> ready (the main builder verifies it on the current default branch, runs the
// full checks and opens the draft PR) or card (you decide). One step per peer-build run; rounds are counted per issue,
// so nothing loops. State lives in prepared/<n>.flow.json; saved patches and run folders are never deleted.
import {readFileSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {join} from "node:path";

export const FULL_CHECK = /\b(?:docker|postgres(?:ql)?|database|db|redis|kafka|integration|int-spec|e2e|end-to-end|playwright|browser|screenshots?|drawn frames?|pen app|network|github|ci|jenkins|staging|sandbox|manual(?:ly)?|live app|running app|migrations? run)\b|\.pen\b/i;

// Missing checks an offline Codex run can supply (a unit spec, a typecheck) go back to it; the rest need the full
// checker (Docker, the database, screenshots, GitHub) and pass forward to the Claude build, so they never loop.
export function classifyMissing(list = []) {
  const codex = [], full = [];
  for (const m of list) (FULL_CHECK.test(String(m)) ? full : codex).push(String(m));
  return {codex, full};
}

const family = (model) => String(model ?? "").toLowerCase().split("-").at(-1);
const modelOf = (name) => String(name ?? "").split(" ")[1] ?? "";

// The rechecker is never the model that wrote the revision. A different family (sol vs astra) comes first, then any
// other model; a model that already checked an earlier revision comes last, so each round gets fresh eyes.
export function pickChecker(pool, writer, used = []) {
  const w = modelOf(writer).toLowerCase();
  const seen = new Set(used.map((u) => modelOf(u).toLowerCase()));
  const others = pool.filter((x) => String(x.model).toLowerCase() !== w);
  const score = (x) => (family(x.model) !== family(w) ? 0 : 2) + (seen.has(String(x.model).toLowerCase()) ? 1 : 0);
  return [...others].sort((a, b) => score(a) - score(b))[0] ?? null;
}

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function sameFindings(a = [], b = []) {
  if (!a.length || a.length !== b.length) return false;
  const x = a.map(norm).sort(), y = b.map(norm).sort();
  return x.every((v, i) => v === y[i]);
}

// What happens next for one issue. flow.revisions[i] = {patch, sha256, by}; flow.checks[] = {rev, by, verdict, findings, missing}.
export function decide(flow, maxRounds = 2) {
  const rev = flow.revisions.length - 1;
  const check = [...flow.checks].reverse().find((c) => c.rev === rev);
  if (!check) return {state: "check", why: "the latest revision has not been checked yet"};
  const {codex, full} = classifyMissing(check.missing);
  if (!check.findings.length && (check.verdict === "pass" || !codex.length))
    return {state: "ready", why: full.length ? `no findings left; ${full.length} check(s) need the full run: ${full.join("; ").slice(0, 300)}` : "no findings left", full};
  const before = [...flow.checks].reverse().find((c) => c.rev === rev - 1);
  if (rev > 0 && before && sameFindings(before.findings, check.findings))
    return {state: "card", why: `the repair did not change the findings (${check.findings.length})`};
  if (rev >= maxRounds)
    return {state: "card", why: `${check.findings.length} finding(s) and ${codex.length} missing check(s) left after ${rev} repair round(s)`};
  return {state: "repair", why: `${check.findings.length} finding(s), ${codex.length} missing check(s) go back to be fixed (round ${rev + 1} of ${maxRounds})`, findings: check.findings, missing: codex, full};
}

export const flowFile = (dir, n) => join(dir, n + ".flow.json");
export function loadFlow(dir, n) {
  try { return JSON.parse(readFileSync(flowFile(dir, n), "utf8")); } catch { return null; }
}
export function saveFlow(dir, n, flow) {
  const f = flowFile(dir, n), t = f + "." + process.pid + ".tmp";
  writeFileSync(t, JSON.stringify(flow, null, 1));
  renameSync(t, f);
}
// A flow that is "ready" hands its newest revision to the Claude build; any other open state keeps the issue out of
// the pick list so a build never starts while a repair runs. "card" waits for you: deleting <n>.flow.json runs the
// loop again, and moving <n>.json aside lets the builder build the issue fresh.
export function priorFrom(flow, dir) {
  if (flow?.state !== "ready") return null;
  const r = flow.revisions.at(-1);
  return r && existsSync(r.patch) ? {patch: r.patch, sha256: r.sha256, base: flow.base, original: flow.receiptSha ?? flow.revisions[0].sha256, rounds: flow.revisions.length - 1, flow: flowFile(dir, flow.n), fullChecks: flow.full ?? []} : null;
}
export const holdsPick = (flow) => !!flow && !["ready", "delivered"].includes(flow.state);
