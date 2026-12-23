// node core/issue-priority.selftest.mjs: the order, the deadline days, the warnings and the GitHub writes (fake gh, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareIssues, dayIn, deadlineLine, dueText, parseSet, readPriority, settingsFrom, stageOf, tierOf, validDay, warningCards, whyNext, withDeadline, workKey } from "./issue-priority.mjs";
import { readIssues, writePriority } from "./issue-priority-gh.mjs";

const today = "2026-12-16", ctx = (pins = []) => ({ pins, today, soon: 3 });
const I = (n, priority = "normal", due = null, more = {}) => ({ repo: "acme/shop", n, title: `Issue ${n} title`, url: `https://github.com/acme/shop/issues/${n}`, priority, due, createdAt: new Date(Date.UTC(2026, 10, 1) + n * 864e5 / 10).toISOString(), mine: true, who: ["Maya"], ...more });

test("the order: Do next, urgent, overdue or due soon, high, normal, low; oldest first on a tie", () => {
  const list = [I(1, "low"), I(2), I(3, "high"), I(4, "low", "2026-12-19"), I(5, "urgent"), I(6), I(7, "normal", "2026-12-10"), I(8, "low"), I(9, "high"), I(10)];
  assert.deepEqual(list.sort(compareIssues(ctx([8, 6]))).map((i) => i.n), [8, 6, 5, 7, 4, 3, 9, 2, 10, 1]);
});
test("two urgent issues: the earlier deadline first, then the oldest; a far deadline changes nothing", () => {
  const list = [I(1, "urgent"), I(2, "urgent", "2027-01-15"), I(3, "urgent", "2026-12-17"), I(4, "urgent")];
  assert.deepEqual(list.sort(compareIssues(ctx())).map((i) => i.n), [3, 2, 1, 4]);
  assert.deepEqual([I(5, "normal", "2027-01-15"), I(4)].sort(compareIssues(ctx())).map((i) => i.n), [4, 5]);
});
test("age beats the number, and the number decides when the dates are missing", () => {
  const list = [I(2, "normal", null, { createdAt: "2026-12-02T00:00:00Z" }), I(9, "normal", null, { createdAt: "2026-12-01T00:00:00Z" })];
  assert.deepEqual(list.sort(compareIssues(ctx())).map((i) => i.n), [9, 2]);
  assert.deepEqual([{ n: 7 }, { n: 3 }].sort(compareIssues(ctx())).map((i) => i.n), [3, 7]);
});
test("work across kinds: merges, Do next, urgent, fixes, other builds", () => {
  const w = [["build", 4], ["fix", 4], ["build", 2], ["build", 1], ["merge", 5], ["build", 0], ["fix", 1], ["fix", 3]];
  assert.deepEqual([...w].sort((a, b) => workKey(...a) - workKey(...b)).map((x) => x.join(" ")), ["merge 5", "build 0", "fix 1", "build 1", "fix 3", "fix 4", "build 2", "build 4"]);
  assert.ok(workKey("fix", 4, { urgentBeforeFixes: false }) < workKey("build", 0, { urgentBeforeFixes: false }), "switched off: every fix first, as before");
});
test("deadline stages: 3 days, 1 day, the day, overdue", () => {
  const s = (d) => stageOf(d, today, 3);
  assert.deepEqual(["2026-12-20", "2026-12-19", "2026-12-18", "2026-12-17", "2026-12-16", "2026-12-15", null, "soon"].map(s), [null, "soon", "soon", "tomorrow", "today", "overdue", null, null]);
  assert.equal(stageOf("2026-12-18", today, 1), null); assert.equal(stageOf("2026-12-17", today, 1), "tomorrow");
  assert.equal(stageOf("2027-01-01", "2026-12-31", 3), "tomorrow", "across the year");
  assert.equal(dueText("2026-12-19", today), "due in 3 days (19 Dec)");
});
test("the day is the owner's day, not UTC's", () => {
  const t = "2026-12-16T18:30:00Z"; // 00:30 on the 17th in Dhaka, still the 16th in New York
  assert.equal(dayIn(t, "Asia/Dhaka"), "2026-12-17"); assert.equal(dayIn(t, "America/New_York"), "2026-12-16");
  assert.equal(stageOf("2026-12-16", dayIn("2026-12-16T17:59:00Z", "Asia/Dhaka")), "today");
  assert.equal(stageOf("2026-12-16", dayIn("2026-12-16T18:00:00Z", "Asia/Dhaka")), "overdue");
});
test("reading: a field wins over a label, a label over nothing, the higher of two labels counts", () => {
  const P = (option) => ({ name: "priority", option }), D = (date, name = "Target date") => ({ name, date });
  assert.deepEqual(readPriority({ fields: [P("Low"), D("2026-12-20")], labels: ["urgent"], body: "Deadline: 2026-12-01" }), { priority: "low", due: "2026-12-20", from: { priority: "field", due: "field" } });
  assert.equal(readPriority({ labels: ["low", "High"] }).priority, "high");
  assert.equal(readPriority({ labels: ["mid"] }).priority, "normal"); assert.equal(readPriority({ labels: ["highlight"] }).priority, "normal");
  assert.equal(readPriority({ fields: [P("Urgent"), D("2026-12-20")], labels: ["low"] }, { source: "labels" }).priority, "low");
  assert.equal(readPriority({ fields: [D("2026-12-20", "Start date")] }).due, null, "a start date is not a deadline");
});
test("the Deadline line: real dates only, never in code or quotes; a bad one is reported", () => {
  assert.equal(deadlineLine("Text\n\n**Deadline:** 2026-12-20\n").due, "2026-12-20"); assert.equal(deadlineLine("- Due date: 2026-12-20").due, "2026-12-20");
  assert.deepEqual(deadlineLine("```\nDeadline: 2026-12-20\n```\n> Deadline: 2026-12-21"), {});
  assert.deepEqual(deadlineLine("Deadline: 20 Dec"), { bad: "20 Dec" }); assert.deepEqual(deadlineLine("Deadline: 2026-02-30"), { bad: "2026-02-30" });
  assert.deepEqual(deadlineLine("The deadline: 2026-12-20 moved"), {});
  assert.ok(!validDay("2026-13-01") && !validDay("2026-2-1") && validDay("2028-02-29"));
});
test("writing the line keeps the rest of the text", () => {
  assert.equal(withDeadline("A\n\nDeadline: 2026-12-01\nB\n", "2026-12-20"), "A\n\nDeadline: 2026-12-20\nB\n");
  assert.equal(withDeadline("A\r\nB", "2026-12-20"), "A\r\nB\r\n\r\nDeadline: 2026-12-20\r\n");
  assert.equal(withDeadline("A\nDeadline: soon\nB", null), "A\nB"); assert.equal(withDeadline("A\nB", null), "A\nB"); assert.equal(withDeadline("", "2026-12-20"), "Deadline: 2026-12-20\n");
});

const cards = (items, o = {}) => warningCards(items, { today, soon: 3, builder: "on", ...o });
test("warnings: one card per issue with a stable key, and its notifier text changes only with the stage", () => {
  const at = (day) => cards([I(5, "normal", "2026-12-19", { queued: "Number 2 in the build queue" })], { today: day });
  assert.equal(at("2026-12-15").length, 0);
  const days = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-25"].map((d) => at(d)[0]);
  assert.equal(new Set(days.map((c) => c.key)).size, 1); assert.deepEqual(days.map((c) => c.stage), ["soon", "soon", "tomorrow", "today", "overdue", "overdue"]);
  assert.equal(days[0].fix, days[1].fix, "day 3 and day 2 are one warning"); assert.equal(new Set(days.map((c) => c.fix)).size, 4); assert.equal(days[4].fix, days[5].fix);
  assert.deepEqual(days.map((c) => c.severity), ["medium", "medium", "medium", "high", "high", "high"]);
});
test("warnings: an urgent issue that is held, or that nobody works on, and only then", () => {
  assert.equal(cards([I(1, "urgent", null, { queued: "Number 1 in the build queue" })]).length, 0, "it is next and the builder runs");
  assert.equal(cards([I(1, "urgent", null, { working: "PR 9 is open" })]).length, 0);
  assert.match(cards([I(1, "urgent", null, { queued: "Number 1" })], { builder: "paused" })[0].status, /Nobody is working on it: the builder is paused/);
  const held = cards([I(1, "urgent", null, { held: "waits on Sam" })])[0];
  assert.match(held.status, /^Held: waits on Sam\.$/); assert.equal(held.severity, "high"); assert.ok(!held.actions.some((a) => a.verb === "build"));
  assert.equal(cards([I(1, "high", null), I(2)], { builder: "paused" }).length, 0, "other priorities don't nag");
});
test("warnings: another person's issue is a heads-up that names them, with no Do next", () => {
  const c = cards([I(1, "urgent", "2026-12-17", { mine: false, canQueue: true })])[0];
  assert.equal(c.owner, "waiting"); assert.equal(c.waitingOn, "Maya"); assert.equal(c.severity, "medium", "someone else's issue never turns the tray red"); assert.match(c.status, /Maya has it/); assert.ok(!c.actions.some((a) => a.verb)); assert.match(c.text, /urgent, due tomorrow/);
  assert.equal(cards([I(1, "normal", "2026-12-17", { mine: true, canQueue: true })])[0].actions[1].verb, "build");
});
test("warnings: an unreadable deadline says so", () => assert.match(cards([I(1, "low", null, { badDue: "next Friday" })])[0].status, /next Friday.*YYYY-MM-DD/));
test("the reason it is next", () => {
  assert.equal(whyNext(I(1, "urgent", "2026-12-17"), ctx()), "Urgent, due tomorrow."); assert.equal(whyNext(I(1, "low", "2026-12-10"), ctx()), "Overdue since 10 Dec.");
  assert.equal(whyNext(I(1), ctx([1])), "You put it first with Do next."); assert.equal(whyNext(I(1), ctx()), "Normal priority, oldest first.");
  assert.equal(tierOf(I(1, "urgent"), ctx([1])), 0);
});
test("the verbs refuse anything but an issue, a level and a real day", () => {
  assert.deepEqual(parseSet("due", "acme/shop#12", "none"), { repo: "acme/shop", n: 12, value: null });
  for (const a of [["priority", "12", "high"], ["priority", "acme/shop#12", "max"], ["due", "acme/shop#12", "2026-02-30"], ["due", "acme/shop#0", "none"], ["due", "--x/y#1", "none"], ["label", "acme/shop#1", "high"]]) assert.throws(() => parseSet(...a));
  assert.equal(settingsFrom({ dueSoonDays: 0 }).dueSoonDays, 3); assert.equal(settingsFrom({ dueSoonDays: 5 }).dueSoonDays, 5);
});

// A small GitHub: one issue, with or without the organization's fields.
function hub({ org = true, old = false, labels = [], body = "Hello", repoLabels = ["bug"], priority = null, due = null, state = "OPEN", assignee = "me", stuck = false } = {}) {
  const db = { labels: [...labels], body, repoLabels: [...repoLabels], priority, due, calls: [] };
  const opts = ["Urgent", "High", "Medium", "Low"].map((name) => ({ id: "O" + name, name }));
  const node = () => ({ id: "I1", number: 1, title: "T", url: "u", body: db.body, state, createdAt: "2026-12-01T00:00:00Z", updatedAt: "x", repository: { nameWithOwner: "acme/shop" }, author: { login: "boss" }, assignees: { nodes: [{ login: assignee }] }, labels: { nodes: db.labels.map((name) => ({ name })) }, closedByPullRequestsReferences: { nodes: [{ number: 7, state: "OPEN" }, { number: 6, state: "MERGED" }] },
    issueFieldValues: old ? undefined : { nodes: [...(db.priority ? [{ __typename: "IssueFieldSingleSelectValue", name: db.priority, field: { name: "Priority" } }] : []), ...(db.due ? [{ __typename: "IssueFieldDateValue", value: db.due, field: { name: "Target date" } }] : [])] } });
  const gh = (a, input) => {
    db.calls.push(a.slice(0, 3).join(" "));
    if (a[0] === "api") {
      const { query, variables: v } = JSON.parse(input);
      if (old && /issueFieldValues|issueFields/.test(query)) throw Object.assign(Error("gh failed"), { stdout: "Field 'issueFieldValues' doesn't exist on type 'Issue'. Field 'issueFields' doesn't exist" });
      if (query.startsWith("mutation")) { if (stuck) return '{"data":{}}'; const f = v.i.issueFields[0]; if (f.fieldId === "FP") db.priority = f.delete ? null : opts.find((o) => o.id === f.singleSelectOptionId).name; else db.due = f.delete ? null : f.dateValue; return '{"data":{}}'; }
      if (query.includes("owner{...")) return JSON.stringify({ data: { repository: { owner: org ? { issueFields: { nodes: [{ __typename: "IssueFieldSingleSelect", id: "FP", name: "Priority", options: opts }, { __typename: "IssueFieldDate", id: "FS", name: "Start date" }, { __typename: "IssueFieldDate", id: "FD", name: "Target date" }] } } : {} } } });
      if (query.includes("issue(number")) return JSON.stringify({ data: { repository: { issue: node() } } });
      const page = (next) => ({ pageInfo: { hasNextPage: next, endCursor: "c2" }, nodes: [{ ...node(), number: v.a ? 2 : 1 }] });
      return JSON.stringify({ data: { repository: { ...(query.includes("mine:") ? { mine: page(!v.a) } : {}), ...(query.includes("opened:") ? { opened: page(false) } : {}) } } });
    }
    if (a[0] === "label" && a[1] === "list") return JSON.stringify(db.repoLabels.map((name) => ({ name })));
    if (a[0] === "label" && a[1] === "create") { db.repoLabels.push(a[2]); return ""; }
    if (a.includes("--add-label")) db.labels.push(a[a.indexOf("--add-label") + 1]);
    if (a.includes("--remove-label")) { const d = a[a.indexOf("--remove-label") + 1].split(","); db.labels = db.labels.filter((l) => !d.includes(l)); }
    if (a.includes("--body-file")) db.body = input;
    return "";
  };
  return { db, gh, set: (verb, value, more = {}) => writePriority(gh, { verb, repo: "acme/shop", n: 1, value, ...more }) };
}
test("write: the organization's fields are used, and no label or text is touched", () => {
  const h = hub({ labels: ["bug"] });
  assert.equal(h.set("priority", "urgent").item.priority, "urgent"); assert.equal(h.set("due", "2026-12-20").item.due, "2026-12-20");
  assert.deepEqual([h.db.priority, h.db.due, h.db.labels, h.db.body], ["Urgent", "2026-12-20", ["bug"], "Hello"]);
  h.set("priority", "normal"); h.set("due", null); assert.deepEqual([h.db.priority, h.db.due], [null, null]);
  assert.equal(h.set("priority", "normal").changed, false);
});
test("write: Normal beats an old priority label that would come back", () => { const h = hub({ labels: ["urgent"] }); assert.equal(h.set("priority", "normal").item.priority, "normal"); assert.equal(h.db.priority, "Medium"); });
test("write: without fields it uses one label (made when missing) and the Deadline line", () => {
  for (const o of [{ org: false }, { old: true }]) {
    const h = hub({ ...o, labels: ["low", "bug"], repoLabels: ["bug", "low", "P1"] });
    h.set("priority", "high"); assert.deepEqual(h.db.labels, ["bug", "P1"], "the repository's own name for it");
    h.set("priority", "urgent"); assert.deepEqual(h.db.labels, ["bug", "urgent"]); assert.ok(h.db.repoLabels.includes("urgent"));
    h.set("priority", "normal"); assert.deepEqual(h.db.labels, ["bug"]);
    h.set("due", "2026-12-20"); assert.equal(h.db.body, "Hello\n\nDeadline: 2026-12-20\n"); assert.equal(h.set("due", null).item.due, null); assert.ok(!/Deadline/.test(h.db.body));
  }
});
test("write: a cleared deadline takes the old line away too", () => { const h = hub({ due: "2026-12-20", body: "A\nDeadline: 2026-12-01" }); assert.equal(h.set("due", null).item.due, null); assert.equal(h.db.body, "A"); });
test("write: refused for a closed issue, someone else's, when off, and when GitHub did not keep it", () => {
  assert.throws(() => hub({ state: "CLOSED" }).set("priority", "high"), /closed/);
  assert.throws(() => hub().set("priority", "high", { allowed: (i) => i.assignees.includes("zed") }), /neither/);
  assert.throws(() => hub().set("priority", "high", { settings: { source: "off" } }), /turned off/);
  assert.throws(() => hub({ stuck: true }).set("priority", "high"), /still shows normal/);
});
test("read: every page, assigned and opened once each, only open PRs; an older server falls back to labels", () => {
  for (const old of [false, true]) {
    const l = readIssues(hub({ old, priority: "High", labels: ["low"] }).gh, { repos: ["acme/shop"], me: "me" });
    assert.deepEqual(l.map((i) => i.n), [1, 2]); assert.deepEqual(l[0].prs, [7]); assert.equal(l[0].priority, old ? "low" : "high");
  }
});
