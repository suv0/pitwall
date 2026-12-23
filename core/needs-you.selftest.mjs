import assert from "node:assert/strict";
import { settle, subjectOf, timeOf } from "./needs-you.mjs";
const url = (n, kind = "pull") => `https://github.com/acme/shop/${kind}/${n}`;
const me = "owner1";

// Rule 1: an issue someone else holds is waiting, never counted.
{
  const { cards } = settle([{ key: "issue-due:acme/shop#7", owner: "you", severity: "high", text: "Issue 7 (urgent)", assignees: ["teammate"], actions: [{ label: "Open issue", url: url(7, "issues") }] }], { me });
  assert.equal(cards[0].owner, "waiting");
  assert.match(cards[0].status, /^Waiting on teammate\./);
}
// Mine stays mine, even with a second assignee.
{
  const { cards } = settle([{ owner: "you", text: "x", assignees: ["OWNER1", "teammate"], link: url(8) }], { me });
  assert.equal(cards[0].owner, "you");
}
// waitingOn names the holder directly; an "auto" card is left alone.
{
  const { cards } = settle([{ owner: "you", text: "lane blocked", waitingOn: "teammate (issue 9)" }, { owner: "auto", text: "fixing", waitingOn: "x" }], { me });
  assert.equal(cards.find((c) => c.text === "lane blocked").owner, "waiting");
  assert.equal(cards.find((c) => c.text === "fixing").owner, "auto");
}
// The old "info" note about someone else's issue becomes waiting, not a heads-up.
{
  const { cards, headsUp } = settle([{ key: "issue-due:acme/shop#5", owner: "info", text: "Issue 5", status: "teammate has it." }], { me });
  assert.equal(cards[0].owner, "waiting"); assert.equal(headsUp.length, 0);
}
// Rule 3: a heads-up leaves the list.
{
  const { cards, headsUp } = settle([{ key: "usage-runout", owner: "info", text: "At this pace A runs out Fri." }, { owner: "you", text: "real" }], { me });
  assert.deepEqual(cards.map((c) => c.text), ["real"]); assert.equal(headsUp[0].key, "usage-runout");
}
// Rule 2: two cards about one PR become one; the newest leads, the other's words and buttons follow.
{
  const older = { owner: "you", severity: "high", text: "PR 4 is held on a major point", link: url(4), actions: [{ label: "Merge and track" }, { label: "Open PR", url: url(4) }] };
  const newer = { owner: "you", severity: "high", key: "jam:4:2026-12-21T15:21:15.153Z", text: "PR 4 needs your choice", link: url(4), actions: [{ label: "Option A" }, { label: "Open PR", url: url(4) }] };
  const { cards } = settle([older, { owner: "you", severity: "high", text: "other", link: url(5) }, newer], { me });
  assert.equal(cards.length, 2);
  const lead = cards.find((c) => subjectOf(c) === "acme/shop#4");
  assert.equal(lead.text, "PR 4 needs your choice");
  assert.deepEqual(lead.actions.map((a) => a.label), ["Option A", "Open PR", "Merge and track"]);
  assert.match(lead.notes.at(-1), /held on a major point/);
  // idempotent
  const again = settle(cards, { me }).cards;
  assert.deepEqual(again, settle(again, { me }).cards);
  assert.equal(again.length, 2);
}
// Different owners on one PR stay apart (a "you chose" card that runs by itself is not merged into a question).
{
  const { cards } = settle([{ owner: "auto", text: "running", link: url(6) }, { owner: "you", text: "ask", link: url(6) }], { me });
  assert.equal(cards.length, 2);
}
// Order: most serious first, then newest first.
{
  const { cards } = settle([
    { owner: "you", severity: "medium", text: "m", since: "2026-12-22T00:00:00Z" },
    { owner: "you", severity: "high", text: "h-old", since: "2026-12-20T00:00:00Z" },
    { owner: "you", severity: "high", text: "h-new", since: "2026-12-22T00:00:00Z" }], { me });
  assert.deepEqual(cards.map((c) => c.text), ["h-new", "h-old", "m"]);
}
assert.equal(timeOf({ key: "jam:4:2026-12-21T15:21:15.153Z" }), Date.parse("2026-12-21T15:21:15.153Z"));
assert.equal(subjectOf({ key: "issue-due:Acme/Shop#3" }), "acme/shop#3");
assert.equal(subjectOf({ text: "no item" }), null);
assert.deepEqual(settle(null).cards, []);
console.log("needs-you: all pass");
