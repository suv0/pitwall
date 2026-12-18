// node builder/holds.selftest.mjs: the owner's own answer lifts a hold (holds.liftOnAnswer). Pure checks, then the real
// tick against a fake gh: a dry run, and a real run that stops before any job because the checkout does not exist.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGh, rmDir, run, tempDir } from "../core/testkit.mjs";
import { answerLifts } from "./holds.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), MARK = "<!-- pitwall-builder -->";
const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });
const labeled = (name, at) => ({ event: "labeled", label: { name }, created_at: at });
const said = (login, at, body = "go ahead") => ({ author: { login }, createdAt: at, body });
const base = { labels: [{ name: "needs-okay" }], owner: "me", lift: ["needs-okay"], blocked: ["blocked", "needs-okay"], mark: MARK, isBot: (l) => /\[bot\]$/.test(l ?? ""), events: [labeled("needs-okay", "2026-01-02T00:00:00Z")] };

check("H1 your answer after the label lifts it", JSON.stringify(answerLifts({ ...base, comments: [said("me", "2026-01-03T00:00:00Z")] })) === '["needs-okay"]');
check("H2 an empty list lifts nothing (the default)", answerLifts({ ...base, lift: [], comments: [said("me", "2026-01-03T00:00:00Z")] }) === null);
check("H3 a comment from before the label is not an answer", answerLifts({ ...base, comments: [said("me", "2026-01-01T00:00:00Z")] }) === null);
check("H4 someone else's newer comment wins: no lift", answerLifts({ ...base, comments: [said("me", "2026-01-03T00:00:00Z"), said("ann", "2026-01-04T00:00:00Z")] }) === null);
check("H5 the builder's own marked post (a question sent from the decision page) is not your answer", answerLifts({ ...base, comments: [said("me", "2026-01-03T00:00:00Z", `@ann which one?\n\n${MARK}`)] }) === null);
check("H6 a bot after you does not hide your answer", answerLifts({ ...base, comments: [said("me", "2026-01-03T00:00:00Z"), said("ci[bot]", "2026-01-04T00:00:00Z")] }) !== null);
check("H7 a CI phrase is not an answer", answerLifts({ ...base, isCiPhrase: (b) => b === "/check", comments: [said("me", "2026-01-03T00:00:00Z", "/check")] }) === null);
check("H8 another hold label that is not in the list keeps the issue held", answerLifts({ ...base, labels: [{ name: "needs-okay" }, { name: "blocked" }], comments: [said("me", "2026-01-03T00:00:00Z")] }) === null);
check("H9 no labeled event to compare with: no lift", answerLifts({ ...base, events: [], comments: [said("me", "2026-01-03T00:00:00Z")] }) === null);
check("H10 the newest labeling counts (put on again after your answer)", answerLifts({ ...base, events: [labeled("needs-okay", "2026-01-02T00:00:00Z"), labeled("needs-okay", "2026-01-05T00:00:00Z")], comments: [said("me", "2026-01-03T00:00:00Z")] }) === null);

const root = tempDir("holds-selftest"), data = join(root, "data"), cfgFile = join(root, "builder.config.json");
mkdirSync(data, { recursive: true });
const gh = fakeGh(root);
const issue = { number: 5, title: "held one", updatedAt: "2026-01-03T00:00:00Z", author: { login: "me" }, labels: { nodes: [{ name: "needs-okay" }] } };
const go = (args, { lift = ["needs-okay"], comments = [said("me", "2026-01-03T00:00:00Z")], broken = false, keep = false } = {}) => {
  writeFileSync(cfgFile, JSON.stringify({ repo: "o/r", assignee: "me", dataDir: data, checkout: join(root, "missing"), blockedLabels: ["blocked", "needs-okay"], holds: { liftOnAnswer: lift } }));
  if (!keep) writeFileSync(join(data, "state.json"), JSON.stringify({ repo: "o/r" }));
  gh.clearCalls();
  gh.setReply({ reply: {
    "api graphql": { data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [issue] } } } },
    "pr list": [], "repo view": { defaultBranchRef: { name: "main" } },
    ...(broken ? {} : { "issue view 5": { comments } }),
    "api --paginate --slurp repos/o/r/issues/5/timeline": [[labeled("needs-okay", "2026-01-02T00:00:00Z")]],
    "issue edit 5": "",
  } });
  const r = run(join(HERE, "tick.mjs"), [...args, "--config", cfgFile], gh.env({ PITWALL_DATA: join(root, "pitwall") }));
  let plan = {}; try { plan = JSON.parse(r.out.slice(r.out.indexOf("{\n"))); } catch {}
  return { r, plan, calls: gh.calls() };
};
let d = go(["--dry"]);
check("T1 dry run: the answered issue would build, and nothing is written", d.plan.wouldStart?.target === "5" && !d.calls.some((c) => c.startsWith("issue edit")), { plan: d.plan, calls: d.calls });
d = go([]);
check("T2 a real tick takes the label off", d.calls.some((c) => c === "issue edit 5 -R o/r --remove-label needs-okay"), d.calls);
d = go(["--dry"], { lift: [] });
check("T3 default: no comment or timeline is read and the issue stays held", !d.calls.some((c) => c.startsWith("issue view") || c.includes("timeline")) && !d.plan.wouldStart && /blocked/.test(JSON.stringify(d.plan.report)), d);
d = go([], { comments: [said("me", "2026-01-03T00:00:00Z"), said("ann", "2026-01-04T00:00:00Z")] });
check("T4 someone else spoke last: the label stays", !d.calls.some((c) => c.startsWith("issue edit")), d.calls);

go([], { broken: true });
d = go([], { keep: true });
check("T5 a failed read is tried again on the next tick, not only after the issue changes", d.calls.some((c) => c.startsWith("issue edit 5")), d.calls);

try { rmDir(root); } catch {}
const failed = checks.filter((c) => !c.ok);
for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : `\n     got: ${JSON.stringify(c.got)?.slice(0, 800)}`}`);
console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
process.exit(failed.length ? 1 : 0);
