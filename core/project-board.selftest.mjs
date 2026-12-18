// node --test core/project-board.selftest.mjs: the board sync's plan, its refusals and the GitHub calls (fake gh, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardSettings, boardValues, changeLine, configured, nextText, planBoard, planRow, prStates, readBoard, releaseDay, remember, usableChanges, withBoard, writeChanges } from "./project-board.mjs";

const s = boardSettings({ on: true, owner: "acme", number: 3, me: "maya", ownerName: "Maya" });
const R = (n, more = {}) => ({ item: `I${n}`, type: "issue", repo: "acme/shop", n, state: "open", draft: false, assignees: ["Maya"], labels: [], values: {}, ...more });
const st = (r, f = {}, led = {}) => planRow(r, f, led, s).changes.filter((c) => c.field === "status").map((c) => c.to);

test("settings: off and dry run by default, and nothing runs until the project and the login are named", () => {
  const d = boardSettings({});
  assert.equal(d.on, false); assert.equal(d.dryRun, true); assert.equal(configured(d), false);
  assert.equal(configured(s), true);
  assert.equal(boardSettings({ everyMin: 0 }).everyMin, 10, "out of range falls back");
  assert.equal(boardSettings({ everyMin: 3 }).everyMin, 10); assert.equal(boardSettings({ everyMin: 121 }).everyMin, 10); assert.equal(boardSettings({ everyMin: 5 }).everyMin, 5);
  assert.equal(boardSettings({ maxWrites: 300 }).maxWrites, 40); assert.equal(boardSettings({ maxWrites: 200 }).maxWrites, 200);
});
test("status follows the work forward", () => {
  assert.deepEqual(st(R(1, { values: { status: "Backlog" } }), { prs: [{ n: 9, draft: true }] }), ["In progress"]);
  assert.deepEqual(st(R(1, { values: { status: "In progress" } }), { prs: [{ n: 9, draft: false }] }), ["In review"]);
  assert.deepEqual(st(R(1, { values: { status: "Backlog" } }), { working: true }), ["In progress"]);
  assert.deepEqual(st(R(1, { state: "closed", values: { status: "In progress" } })), ["Done"]);
  assert.deepEqual(st(R(2, { type: "pr", state: "merged", values: { status: "In review" } })), ["Done"]);
  assert.deepEqual(st(R(2, { type: "pr", draft: true, values: { status: "Backlog" } })), ["In progress"]);
  assert.deepEqual(st(R(2, { type: "pr", state: "closed", values: { status: "In review" } })), [], "a closed, unmerged PR is left alone");
});
test("never touches Done or a person's status such as Ready for QA, even when the issue closes", () => {
  assert.deepEqual(st(R(1, { state: "closed", values: { status: "Ready for QA" } })), []);
  assert.deepEqual(st(R(1, { values: { status: "Done" } }), { prs: [{ n: 9 }] }), []);
  assert.deepEqual(st(R(1, { values: { status: "Some custom column" } }), { prs: [{ n: 9 }] }), [], "a status the board order does not list");
});
test("an untouched open issue stays where it is: no Backlog write on an empty status, no move back from a person's status", () => {
  assert.deepEqual(st(R(1)), []);
  assert.deepEqual(st(R(1, { values: { status: "In progress" } })), [], "a person put it in progress");
  assert.deepEqual(st(R(1, { values: { status: "Ready" } })), []);
});
test("a move back happens only from Pitwall's own value, and only when two passes agree", () => {
  const r = R(1, { values: { status: "In review" } }), facts = { prs: [{ n: 9, draft: true }] };
  const one = planRow(r, facts, { status: "In review" }, s);
  assert.deepEqual(one.changes.filter((c) => c.field === "status"), []); assert.equal(one.led.back, "In progress");
  assert.deepEqual(st(r, facts, one.led), ["In progress"]);
  assert.deepEqual(st(r, facts, { status: "In progress", back: "In progress" }), [], "In review was set by a person");
  assert.deepEqual(st(r, { prs: [{ n: 9 }] }, { status: "In review", back: "In progress" }), [], "a forward fact clears the pending move");
  assert.equal(planRow(r, { prs: [{ n: 9 }] }, { status: "In review", back: "In progress" }, s).led.back, undefined);
});
test("a person's change to Pitwall's value stays until the work points somewhere new", () => {
  const r = R(1, { values: { status: "In progress", blocked: "No" } }), led = { status: "In review", blocked: "Yes" };
  assert.deepEqual(planRow(r, { prs: [{ n: 9 }], blocked: { ref: "PR 4" } }, led, s).changes.filter((c) => c.field !== "next"), [], "same target as before: left alone");
  assert.deepEqual(st({ ...r, state: "closed" }, {}, led), ["Done"], "the issue closed: a new target");
});
test("once the work moves away from Pitwall's old value, a return to it is new again", () => {
  // Blocked: Pitwall said Yes, a person said No, the hold went, then a new hold came.
  const b1 = planRow(R(1, { values: { blocked: "No" } }), {}, { blocked: "Yes" }, s);
  assert.equal(b1.led.blocked, undefined);
  assert.deepEqual(planRow(R(1, { labels: ["Blocked"], values: { blocked: "No" } }), {}, b1.led, s).changes.filter((c) => c.field === "blocked").map((c) => c.to), ["Yes"]);
  // Status: Pitwall wrote In review, a person moved it to In progress, the PR went to draft, then ready again.
  const s1 = planRow(R(1, { values: { status: "In progress" } }), { prs: [{ n: 9, draft: true }] }, { status: "In review" }, s);
  assert.equal(s1.led.status, undefined);
  assert.deepEqual(st(R(1, { values: { status: "In progress" } }), { prs: [{ n: 9 }] }, s1.led), ["In review"]);
  // Done, reopened by a person, closed again.
  const d1 = planRow(R(1, { values: { status: "In progress" } }), {}, { status: "Done" }, s);
  assert.deepEqual(st(R(1, { state: "closed", values: { status: "In progress" } }), {}, d1.led), ["Done"]);
});
test("a merged PR on a still-open issue does not move the status: closing it is a person's call", () => {
  assert.deepEqual(st(R(1, { values: { status: "In review" } }), { wait: { kind: "mergedOpen", pr: 9 } }, { status: "In review", back: "Backlog" }), []);
  const fromBoard = R(1, { mergedPrs: [9], values: { status: "In review", next: "PR 9 is in review." } });
  assert.deepEqual(planRow(fromBoard, {}, { status: "In review", next: "PR 9 is in review.", back: "Backlog" }, s).changes.map((c) => [c.field, c.to]), [["next", "PR 9 merged; the issue waits to be closed."]], "the board's own link, with no builder facts");
});
test("rows not assigned to the owner are refused", () => {
  const p = planRow(R(1, { assignees: ["sam"] }), { prs: [{ n: 9 }] }, {}, s);
  assert.match(p.skip, /not assigned to maya/); assert.deepEqual(p.changes, []);
  assert.match(planRow(R(1), {}, {}, boardSettings({ owner: "acme", number: 3 })).skip, /not assigned/, "no login set: nothing");
  assert.match(planRow({ ...R(1), type: "draft" }, {}, {}, s).skip, /not an issue/);
});
test("Blocked: yes from a hold label or a wait fact, cleared only when Pitwall set it", () => {
  const b = (r, f = {}, led = {}) => planRow(r, f, led, s).changes.filter((c) => c.field === "blocked").map((c) => c.to);
  assert.deepEqual(b(R(1, { labels: ["blocked"] })), ["Yes"]);
  assert.deepEqual(b(R(1), { blocked: { ref: "PR 4" } }), ["Yes"]);
  assert.deepEqual(b(R(1, { values: { blocked: "Yes" } }), {}, { blocked: "Yes" }), ["No"]);
  assert.deepEqual(b(R(1, { values: { blocked: "Yes" } })), [], "a person's Yes stays");
  assert.deepEqual(b(R(1)), [], "never a mass write of No on empty rows");
  assert.deepEqual(b(R(1, { state: "closed", labels: ["Blocked"], values: { blocked: "Yes" } }), {}, { blocked: "Yes" }), ["No"]);
});
test("Next action: a fixed sentence, never over a person's text, cleared when the work is done", () => {
  const n = (r, f = {}, led = {}) => planRow(r, f, led, s).changes.filter((c) => c.field === "next").map((c) => c.to);
  assert.deepEqual(n(R(1), { prs: [{ n: 9 }], wait: { kind: "approval", pr: 9 } }), ["PR 9 waits for a review approval."]);
  assert.deepEqual(n(R(1, { values: { next: "Call the lab first" } }), { wait: { kind: "queued" } }), [], "a person wrote it");
  assert.deepEqual(n(R(1, { values: { next: "In the builder's queue." } }), { working: true, wait: { kind: "building" } }, { next: "In the builder's queue." }), ["The builder is building it now."]);
  assert.deepEqual(n(R(1, { state: "closed", values: { next: "PR 9 is in review." } }), {}, { next: "PR 9 is in review." }), [""]);
  assert.deepEqual(n(R(1, { state: "closed", values: { next: "Ship it" } })), [], "a person's text stays on a closed row");
  assert.deepEqual(n(R(1, { values: { next: "PR 9 is in review." } }), {}, { next: "PR 9 is in review." }), [""], "nothing known: Pitwall's old line goes");
});
test("the sentences", () => {
  const t = (f, more) => nextText(R(1, more), f, s);
  assert.equal(t({ blocked: { ref: "PR 4", who: "Sam" } }), "Blocked: waits for PR 4 (Sam).");
  assert.equal(t({ blocked: { who: "Sam" } }), "Blocked: waits on Sam.");
  assert.equal(t({}, { labels: ["Blocked"] }), "Blocked: the issue says what it waits on.");
  assert.equal(t({}, { labels: ["Needs review"] }), "Waits for Maya's okay (Needs review).");
  assert.equal(t({ wait: { kind: "okay" } }), "Waits for Maya's okay before it is built.");
  assert.equal(t({ wait: { kind: "manual" } }), "Maya does this one by hand.");
  assert.equal(t({ prs: [{ n: 7, draft: true }] }), "PR 7 is a draft.");
  assert.equal(t({ wait: { kind: "notTask" } }), null);
  assert.equal(nextText(R(1), { wait: { kind: "person" } }, boardSettings({ me: "maya" })), "Waits for the owner.");
  for (const k of ["approval", "ci", "notes", "merging", "draft", "queued", "answered", "mergedOpen", "noCode"]) assert.ok(t({ prs: [{ n: 7 }], wait: { kind: k, pr: 7 } }).length < 80, k);
});
test("planBoard and the ledger", () => {
  const rows = [R(1, { values: { status: "Backlog" } }), R(2, { assignees: ["sam"] })];
  const p = planBoard(rows, () => ({ prs: [{ n: 9 }] }), {}, s);
  assert.deepEqual(p.changes.map((c) => [c.n, c.field, c.to]), [[1, "status", "In review"], [1, "next", "PR 9 is in review."]]);
  assert.equal(p.skipped.length, 1);
  let led = p.ledger; for (const c of p.changes) led = remember(led, c);
  assert.deepEqual(led.I1, { status: "In review", next: "PR 9 is in review." });
  assert.equal(changeLine(p.changes[0]), 'Board: issue 1 Status "Backlog" -> "In review" (PR 9 is ready for review).');
});
test("release days and the board's values behind the issue's own fields", () => {
  assert.deepEqual(["1 Jan 2027", "Jan 15, 2027", "2027-02-03", "Release (2027-03-01)", "31 Feb 2027", "next sprint", null].map(releaseDay), ["2027-01-01", "2027-01-15", "2027-02-03", "2027-03-01", null, null, null]);
  const label = { n: 1, priority: "low", due: null, from: { priority: "label", due: null } };
  assert.deepEqual(withBoard(label, { priority: "High", target: "1 Jan 2027" }), { n: 1, priority: "high", due: "2027-01-01", from: { priority: "board", due: "release" } });
  const field = { n: 1, priority: "urgent", due: "2026-12-20", from: { priority: "field", due: "field" } };
  assert.deepEqual(withBoard(field, { priority: "Low", due: "2027-01-05" }), field, "the issue's own field wins");
  assert.equal(withBoard({ ...label, due: "2027-02-01", from: { due: "line" } }, { due: "2027-01-05", target: "15 Jan 2027" }).due, "2027-01-05", "Due date before Target release, both before a line");
  assert.deepEqual(boardValues([R(1, { values: { due: "2027-01-05" } }), R(2)]), { "acme/shop#1": { priority: null, due: "2027-01-05", target: null } });
});

test("usableChanges: a board without Blocked or Next action, or without a status option, still gets the rest", () => {
  const project = { fields: { status: { name: "Status", options: [{ id: "a", name: "In review" }] }, blocked: null, next: null } };
  const u = usableChanges(project, [{ field: "status", to: "In review" }, { field: "status", to: "Done" }, { field: "blocked", to: "Yes" }, { field: "next", to: "x" }]);
  assert.deepEqual(u.ok, [{ field: "status", to: "In review" }]);
  assert.deepEqual(u.dropped, ["Status has no option Done", "no blocked field", "no next field"]);
});

// ---- GitHub, with a fake gh ----
const FIELDS = [{ id: "F1", name: "Status", dataType: "SINGLE_SELECT", options: ["Backlog", "Ready", "In progress", "In review", "Ready for QA", "Done"].map((n, i) => ({ id: `s${i}`, name: n })) },
  { id: "F2", name: "Blocked", dataType: "SINGLE_SELECT", options: [{ id: "y", name: "Yes" }, { id: "n", name: "No" }] }, { id: "F3", name: "Next action", dataType: "TEXT" },
  { id: "F4", name: "Scope", dataType: "SINGLE_SELECT", options: [{ id: "c", name: "Confirmed" }] }];
const item = (id, n, { who = ["maya"], status = "Backlog", typename = "Issue", archived = false } = {}) => ({ id, type: "ISSUE", isArchived: archived,
  fieldValues: { nodes: [{ name: status, field: { name: "Status" } }, { text: "x", field: { name: "Title" } }] },
  content: { __typename: typename, number: n, state: "OPEN", repository: { nameWithOwner: "acme/shop" }, assignees: { nodes: who.map((login) => ({ login })) }, labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [{ number: 50, state: "OPEN", isDraft: false }, { number: 51, state: "MERGED", isDraft: false }, { number: 52, state: "CLOSED", isDraft: false }] } } });
function hub({ org = true, filter = true } = {}) {
  const calls = [];
  const gh = (args, input) => {
    assert.deepEqual(args, ["api", "graphql", "--input", "-"]);
    const { query, variables } = JSON.parse(input); calls.push({ query, variables });
    if (/organization\(login/.test(query)) { if (!org) { const e = Error("gh failed"); e.stdout = JSON.stringify({ errors: [{ message: "Could not resolve to an Organization with the login of 'acme'." }] }); throw e; } return JSON.stringify({ data: { organization: { projectV2: { id: "P1", title: "Plan", fields: { nodes: FIELDS } } } } }); }
    if (/user\(login/.test(query)) return JSON.stringify({ data: { user: { projectV2: { id: "P1", title: "Plan", fields: { nodes: FIELDS } } } } });
    if (/items\(/.test(query)) {
      if (/query:\$q/.test(query) && !filter) { const e = Error("gh failed"); e.stdout = JSON.stringify({ errors: [{ message: "Field 'items' doesn't accept argument 'query'" }] }); throw e; }
      const first = !variables.a;
      const nodes = first ? [item("A", 1), item("B", 2, { who: ["sam"] }), item("C", 3, { status: "Done" })] : [item("D", 4, { typename: "DraftIssue" }), item("E", 5, { archived: true }), item("F", 6)];
      return JSON.stringify({ data: { node: { items: { pageInfo: { hasNextPage: first, endCursor: "c1" }, nodes } } } });
    }
    if (/^mutation/.test(query)) return JSON.stringify({ data: {} });
    throw Error(`unexpected ${query}`);
  };
  return { gh, calls };
}
test("readBoard: the owner's rows that are not done, through the board's filter", () => {
  const h = hub(), b = readBoard(h.gh, s);
  assert.deepEqual(b.rows.map((r) => r.n), [1, 6]);
  assert.deepEqual(b.rows[0].prs, [{ n: 50, draft: false }]); assert.deepEqual(b.rows[0].mergedPrs, [51]);
  assert.match(h.calls.find((c) => /items\(/.test(c.query)).query, /includeClosedPrs:true/);
  assert.equal(h.calls.filter((c) => /items\(/.test(c.query))[0].variables.q, 'assignee:maya -status:"Done"');
  assert.equal(b.project.fields.status.id, "F1"); assert.equal(b.project.fields.next.id, "F3");
});
test("readBoard: a user's project, and a server without the filter", () => {
  assert.deepEqual(readBoard(hub({ org: false }).gh, s).rows.map((r) => r.n), [1, 6]);
  const h = hub({ filter: false });
  assert.deepEqual(readBoard(h.gh, s).rows.map((r) => r.n), [1, 6]);
});
test("writeChanges: three fields only, real options only, batched, values as variables", () => {
  const h = hub(), { project } = readBoard(h.gh, s); h.calls.length = 0;
  for (const field of ["scope", "priority", "due", "target", "Status"]) assert.throws(() => writeChanges(h.gh, project, [{ item: "A", field, to: "x" }]), /never writes/);
  assert.throws(() => writeChanges(h.gh, project, [{ item: "A", field: "status", to: "Shipped" }]), /no option Shipped/);
  assert.equal(h.calls.length, 0, "a refused plan sends nothing");
  const many = Array.from({ length: 12 }, (_, k) => ({ item: `I${k}`, field: k % 3 === 0 ? "status" : k % 3 === 1 ? "blocked" : "next", to: k % 3 === 0 ? "In review" : k % 3 === 1 ? "Yes" : k === 2 ? "" : `Say "${k}"` }));
  let paused = 0;
  const done = writeChanges(h.gh, project, many, { batch: 5, pause: () => paused++ });
  assert.equal(done.length, 12); assert.equal(h.calls.length, 3); assert.equal(paused, 2);
  const first = h.calls[0];
  assert.match(first.query, /m2:clearProjectV2ItemFieldValue/); assert.match(first.query, /m0:updateProjectV2ItemFieldValue/);
  assert.deepEqual(first.variables.v0, { singleSelectOptionId: "s3" }); assert.deepEqual(first.variables.v1, { singleSelectOptionId: "y" });
  assert.deepEqual(h.calls[1].variables.v0, { text: 'Say "5"' }); assert.ok(!/Say/.test(h.calls[1].query), "text never inside the query");
});
test("writeChanges: the mutations that went through inside a failing request are kept", () => {
  const { project } = readBoard(hub().gh, s);
  const gh = () => { const e = Error("gh failed"); e.stdout = JSON.stringify({ data: { m0: { clientMutationId: null }, m1: null }, errors: [{ message: "Something went wrong" }] }); throw e; };
  try { writeChanges(gh, project, [1, 2].map((k) => ({ item: `I${k}`, field: "status", to: "Done" }))); assert.fail("should throw"); }
  catch (e) { assert.deepEqual(e.written.map((c) => c.item), ["I1"]); }
});
test("prStates: open and draft by number; a number GitHub does not know counts as not open", () => {
  const ok = () => JSON.stringify({ data: { repository: { p5: { state: "OPEN", isDraft: true }, p6: { state: "MERGED", isDraft: false } } } });
  assert.deepEqual(prStates(ok, "acme/shop", [5, 6]), { 5: { open: true, draft: true }, 6: { open: false, draft: false } });
  const gone = () => { const e = Error("gh failed"); e.stdout = JSON.stringify({ data: { repository: { p5: { state: "OPEN", isDraft: false }, p7: null } }, errors: [{ message: "Could not resolve to a PullRequest with the number of 7." }] }); throw e; };
  assert.deepEqual(prStates(gone, "acme/shop", [5, 7]), { 5: { open: true, draft: false }, 7: { open: false, draft: false } });
  assert.deepEqual(prStates(() => assert.fail("no call"), "acme/shop", []), {});
});
test("writeChanges: an error keeps what got through", () => {
  const { project } = readBoard(hub().gh, s); let n = 0;
  const gh = () => { if (++n > 1) { const e = Error("gh failed"); e.stdout = JSON.stringify({ errors: [{ message: "API rate limit exceeded" }] }); throw e; } return JSON.stringify({ data: {} }); };
  try { writeChanges(gh, project, [1, 2, 3].map((k) => ({ item: `I${k}`, field: "status", to: "Done" })), { batch: 2 }); assert.fail("should throw"); }
  catch (e) { assert.match(e.message, /rate limit/); assert.equal(e.written.length, 2); }
});
