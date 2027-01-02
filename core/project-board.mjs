// Project board sync: keeps the owner's rows on a GitHub Projects board current from what the builder already knows,
// and reads the board's priority, due date and target release for the build order.
//
// It writes three fields only: Status, Blocked and Next action. It writes them only on rows whose issue or pull request
// is assigned to the owner, only when the value changes, and it never undoes a person's change:
// - Status moves forward with the work (a draft PR or a running build = in progress, a PR ready for review = in review,
//   a merged PR or a closed issue = done). It moves back only from a value Pitwall itself wrote, and only when two
//   passes in a row agree. Done and the statuses named in `status.personal` (for example "Ready for QA") are never touched.
// - Blocked is set to yes from a hold label or the builder's own wait facts, and cleared only when Pitwall set it.
// - Next action is one plain sentence picked from a fixed list, written only when the field is empty or still holds
//   Pitwall's last sentence.
// Pitwall keeps a ledger of what it last wrote per row; a value that differs from the ledger belongs to a person, and
// stays until the work itself moves on to a different value.
//
// The planning functions are pure. readBoard and writeChanges talk to GitHub through `gh`, the caller's function
// (args: string[], input?: string) => stdout; it never runs a shell.
import { levelOfOption, validDay } from "./issue-priority.mjs";

export const DEFAULTS = {
  on: false, // off until the owner turns it on
  dryRun: true, // plan and show, write nothing
  everyMin: 10, // minutes between passes
  maxWrites: 40, // field writes per pass; the rest wait for the next pass
  owner: "", // the organization or user that owns the project
  number: 0, // the project number in its URL
  me: "", // the GitHub login whose rows Pitwall may write
  ownerName: "", // how Next action names the owner; empty = "the owner"
  fields: { status: "Status", blocked: "Blocked", next: "Next action", priority: "Priority", due: "Due date", target: "Target release" },
  status: { backlog: "Backlog", progress: "In progress", review: "In review", done: "Done", personal: ["Ready for QA"] },
  order: ["Backlog", "Ready", "In progress", "In review", "Ready for QA", "Done"], // the board's columns, first to last
  blocked: { yes: "Yes", no: "No" },
  holdLabels: ["Blocked", "blocker"],
  okayLabels: ["Needs review"],
};
export const WRITABLE = ["status", "blocked", "next"];
// Open and draft state of pull requests by number, one request: { [n]: { open, draft } }. A number GitHub does not know
// counts as not open; any other error throws.
export function prStates(gh, repo, ns) {
  if (!ns.length) return {};
  const [o, r] = String(repo).split("/"), query = `query($o:String!,$r:String!){repository(owner:$o,name:$r){${ns.map((n) => `p${Number(n)}:pullRequest(number:${Number(n)}){state isDraft}`).join(" ")}}}`;
  let d;
  try { d = ask(gh, query, { o, r }).repository; } catch (e) { if (!e.partial?.repository || !/could not resolve|not found/i.test(e.message)) throw e; d = e.partial.repository; }
  return Object.fromEntries(ns.map((n) => [n, { open: d?.[`p${Number(n)}`]?.state === "OPEN", draft: !!d?.[`p${Number(n)}`]?.isDraft }]));
}
const lc = (s) => String(s ?? "").trim().toLowerCase();
const words = (v, d) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()) : d);
const text = (v, d) => (typeof v === "string" && v.trim() ? v.trim() : d);

export function boardSettings(v) {
  const o = v && typeof v === "object" ? v : {}, d = DEFAULTS, num = (x, dflt, lo, hi) => (Number.isInteger(Number(x)) && Number(x) >= lo && Number(x) <= hi ? Number(x) : dflt);
  const f = o.fields ?? {}, st = o.status ?? {}, b = o.blocked ?? {};
  return {
    on: o.on === true, dryRun: o.dryRun !== false, everyMin: num(o.everyMin, d.everyMin, 5, 120), maxWrites: num(o.maxWrites, d.maxWrites, 1, 200),
    readyBranch: text(o.readyBranch, ""), releaseDate: validDay(o.releaseDate) ? o.releaseDate : "", requireRelease: o.requireRelease === true, owner: text(o.owner, ""), number: num(o.number, 0, 1, 1e9), me: text(o.me, ""), ownerName: text(o.ownerName, ""),
    fields: Object.fromEntries(Object.entries(d.fields).map(([k, x]) => [k, text(f[k], x)])),
    status: { todo: text(st.todo, "Todo"), ready: text(st.ready, "Ready for Release"), backlog: text(st.backlog, d.status.backlog), progress: text(st.progress, d.status.progress), review: text(st.review, d.status.review), done: text(st.done, d.status.done), personal: words(st.personal, d.status.personal) },
    order: words(o.order, d.order), blocked: { yes: text(b.yes, d.blocked.yes), no: text(b.no, d.blocked.no) },
    holdLabels: words(o.holdLabels, d.holdLabels), okayLabels: words(o.okayLabels, d.okayLabels),
  };
}
// Ready to run: on, and the project and the owner's login are named.
export const configured = (s) => !!(s.owner && s.number && s.me);

// ---- the Next action sentences ----
// facts: { working, prs: [{ n, draft }], blocked: { ref?, who? } | null, wait: { kind, pr? } | null }
// wait.kind: building, approval, ci, notes, merging, draft, person, okay, queued, answered, mergedOpen, noCode, manual, notTask
export function nextText(row, facts = {}, s = boardSettings()) {
  if (row.state !== "open") return null;
  const who = s.ownerName || "the owner", Who = who[0].toUpperCase() + who.slice(1);
  const w = facts.wait ?? {}, prs = facts.prs ?? [], pr = w.pr ?? (row.type === "pr" ? row.n : prs.find((p) => !p.draft)?.n ?? prs[0]?.n);
  const has = (list) => list.find((l) => (row.labels ?? []).some((x) => lc(x) === lc(l)));
  const b = facts.blocked, held = has(s.holdLabels), okay = has(s.okayLabels);
  if (w.kind === "building") return "The builder is building it now.";
  if (b?.ref) return `Blocked: waits for ${b.ref}${b.who ? ` (${b.who})` : ""}.`;
  if (b?.who) return `Blocked: waits on ${b.who}.`;
  if (b || held) return "Blocked: the issue says what it waits on.";
  const say = {
    approval: pr && `PR ${pr} waits for a review approval.`, ci: pr && `PR ${pr} waits for its checks to finish.`,
    notes: pr && `PR ${pr} has review notes the builder is answering.`, merging: pr && `PR ${pr} is approved and merges next.`,
    draft: pr && `PR ${pr} is a draft; the builder finishes it.`, person: pr ? `PR ${pr} waits for ${who}.` : `Waits for ${who}.`,
    okay: `Waits for ${who}'s okay before it is built.`, queued: "In the builder's queue.", answered: "Answered on the issue; waits for a reply.",
    mergedOpen: pr ? `PR ${pr} merged; the issue waits to be closed.` : "Its PR merged; the issue waits to be closed.",
    noCode: "No code work left; waits to be closed.", manual: `${Who} does this one by hand.`, notTask: null,
  };
  if (w.kind && w.kind in say) return say[w.kind] || null;
  if (okay) return `Waits for ${who}'s okay (${okay}).`;
  if (pr) return (row.type === "pr" ? row.draft : prs.every((p) => p.draft)) ? `PR ${pr} is a draft.` : `PR ${pr} is in review.`;
  return null;
}

// ---- one row ----
// row: { item, type: "issue"|"pr", repo, n, state: "open"|"closed"|"merged", draft, assignees, labels, values: { status, blocked, next } }
// led: what Pitwall last wrote on this row ({ status, blocked, next }) and a backward move seen once ({ back }).
// Returns { changes: [{ field, from, to, why }], led: the ledger to keep (back updated) }, or { skip } with a reason.
export function planRow(row, facts = {}, led = {}, s = boardSettings()) {
  if (!row || !["issue", "pr"].includes(row.type)) return { skip: "not an issue or a pull request", changes: [], led };
  if (!(row.assignees ?? []).some((a) => lc(a) === lc(s.me)) || !s.me) return { skip: `not assigned to ${s.me || "the owner"}`, changes: [], led };
  const v = row.values ?? {}, out = [], next = { ...led };
  delete next.back;
  // A PR that merged while the issue stays open: closing the issue is a person's call, so the status stays.
  if (!facts.wait && row.type === "issue" && row.state === "open" && !(facts.prs ?? []).length && !facts.working && row.mergedPrs?.length) facts = { ...facts, wait: { kind: "mergedOpen", pr: row.mergedPrs[0] } };
  const rank = (name) => (name ? s.order.findIndex((o) => lc(o) === lc(name)) : -1);
  const cur = v.status ?? null, frozen = cur && (lc(cur) === lc(s.status.done) || s.status.personal.some((p) => lc(p) === lc(cur)));
  // Status
  const prs = facts.prs ?? [], ready = prs.find((p) => !p.draft), draft = prs.find((p) => p.draft);
  let want = null, why = "", weak = false;
  if (row.type === "issue") {
    if (row.state === "closed") [want, why] = [s.status.done, "the issue is closed"];
    else if (ready) [want, why] = [s.status.review, `PR ${ready.n} is ready for review`];
    else if (draft) [want, why] = [s.status.progress, `PR ${draft.n} is a draft`];
    else if (facts.working) [want, why] = [s.status.progress, "the builder is building it"];
    else if (!["mergedOpen", "noCode", "answered", "manual"].includes(facts.wait?.kind)) [want, why, weak] = [s.status.backlog, "no open PR and no job on it", true];
  } else if (row.state === "merged") [want, why] = [s.status.done, "the PR merged"];
  else if (row.state === "open") [want, why] = row.draft ? [s.status.progress, "the PR is a draft"] : [s.status.review, "the PR is ready for review"];
  // A person changed a value Pitwall wrote: theirs stays while the work still points at Pitwall's old value. Once the work
  // points elsewhere the ledger forgets that field, so a later return to the old value counts as new.
  const person = (f) => led[f] != null && lc(v[f]) !== lc(led[f]);
  const overridden = (f, to) => person(f) && lc(to) === lc(led[f]);
  const forget = (f, to) => { if (person(f) && lc(to) !== lc(led[f])) delete next[f]; };
  forget("status", want ?? "");
  if (want && !frozen && lc(want) !== lc(cur) && !overridden("status", want)) {
    const rw = rank(want), rc = rank(cur), ours = !!cur && lc(cur) === lc(led.status);
    if (rw < 0 || (cur && rc < 0)) {} // a status this board does not list: leave it
    else if (!cur) { if (!weak) out.push({ field: "status", from: null, to: want, why }); }
    else if (rw > rc) out.push({ field: "status", from: cur, to: want, why });
    else if (ours) { if (lc(led.back) === lc(want)) out.push({ field: "status", from: cur, to: want, why: `${why} (seen twice)` }); else next.back = want; }
  }
  const done = row.state !== "open";
  // Blocked
  const held = !done && (!!facts.blocked || (row.labels ?? []).some((l) => s.holdLabels.some((h) => lc(h) === lc(l))));
  forget("blocked", held ? s.blocked.yes : s.blocked.no);
  if (held && lc(v.blocked) !== lc(s.blocked.yes) && !overridden("blocked", s.blocked.yes)) out.push({ field: "blocked", from: v.blocked ?? null, to: s.blocked.yes, why: facts.blocked?.ref ? `waits for ${facts.blocked.ref}` : "it has a hold" });
  else if (!held && lc(v.blocked) === lc(s.blocked.yes) && lc(led.blocked) === lc(s.blocked.yes)) out.push({ field: "blocked", from: v.blocked, to: s.blocked.no, why: done ? "the work is done" : "nothing holds it any more" });
  // Next action
  const say = done ? null : nextText(row, facts, s), had = v.next ?? "", mine = !had || had === (led.next ?? "");
  if (say && say !== had && mine) out.push({ field: "next", from: had || null, to: say, why: "what happens next" });
  else if (!say && had && had === (led.next ?? "")) out.push({ field: "next", from: had, to: "", why: done ? "the work is done" : "nothing to say now" });
  return { changes: out, led: next };
}

// Every row of the board: the changes in a stable order, and the new ledger (backward moves seen once kept).
export function planBoard(rows, factsOf, ledger = {}, s = boardSettings()) {
  const changes = [], led = { ...ledger }, skipped = [];
  for (const r of rows) {
    const p = planRow(r, factsOf(r) ?? {}, ledger[r.item] ?? {}, s);
    if (p.skip) { skipped.push({ item: r.item, n: r.n, why: p.skip }); continue; }
    led[r.item] = p.led;
    for (const c of p.changes) changes.push({ item: r.item, repo: r.repo, n: r.n, type: r.type, ...c });
  }
  return { changes, ledger: led, skipped };
}
// After a write: the ledger remembers the value, so a later different value is known to be a person's.
export function remember(ledger, c) {
  const l = { ...(ledger[c.item] ?? {}) };
  l[c.field] = c.to === "" ? null : c.to;
  if (c.field === "status") delete l.back;
  return { ...ledger, [c.item]: l };
}
// One line for the activity log.
export function changeLine(c, name = (x) => `${x.type === "pr" ? "PR" : "issue"} ${x.n}`) {
  const field = { status: "Status", blocked: "Blocked", next: "Next action" }[c.field];
  const to = c.to === "" ? "cleared" : `"${c.to}"`;
  return `Board: ${name(c)} ${field} ${c.from ? `"${c.from}" -> ` : ""}${to} (${c.why}).`;
}

// ---- what the builder reads ----
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// "1 Jan 2027", "Jan 1, 2027", "2027-01-01", "v2 (2027-01-15)" -> "2027-01-01"; anything else -> null.
export function releaseDay(name) {
  const t = String(name ?? ""), iso = /(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso && validDay(iso[0])) return iso[0];
  const pad = (y, m, d) => { const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; return validDay(s) ? s : null; };
  const a = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,})\.?,?\s+(\d{4})\b/.exec(t), b = /\b([A-Za-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(t);
  const mon = (w) => MONTHS.indexOf(lc(w).slice(0, 3)) + 1;
  if (a && mon(a[2])) return pad(a[3], mon(a[2]), a[1]);
  if (b && mon(b[1])) return pad(b[3], mon(b[1]), b[2]);
  return null;
}
// An issue's priority and deadline (core/issue-priority.mjs readPriority) with the board's values behind its own
// fields: the issue's field wins, then the board's Priority over a label, the board's Due date (else its Target release)
// over a Deadline line.
export function withBoard(item, board) {
  if (!item || !board) return item;
  const out = { ...item, from: { ...(item.from ?? {}) } }, level = levelOfOption(board.priority);
  if (level && out.from.priority !== "field") { out.priority = level; out.from.priority = "board"; }
  const due = validDay(board.due) ? board.due : releaseDay(board.target);
  if (due && out.from.due !== "field") { out.due = due; out.from.due = validDay(board.due) ? "board" : "release"; delete out.badDue; }
  return out;
}
// "owner/repo#n" -> { priority, due, target } for every row that has one of them.
export function boardValues(rows) {
  const out = {};
  for (const r of rows) { const v = r.values ?? {}; if (v.priority || v.due || v.target) out[`${r.repo}#${r.n}`] = { priority: v.priority ?? null, due: v.due ?? null, target: v.target ?? null }; }
  return out;
}

// ---- GitHub ----
const ask = (gh, query, variables) => {
  let raw;
  try { raw = gh(["api", "graphql", "--input", "-"], JSON.stringify({ query, variables })); }
  catch (e) { const r = (() => { try { return JSON.parse(e?.stdout ?? ""); } catch { return null; } })(); if (r?.errors) { const x = Error(r.errors[0]?.message ?? "GitHub gave an error"); x.stderr = e?.stderr; x.partial = r.data ?? null; throw x; } throw e; }
  const r = JSON.parse(raw);
  if (r.errors?.length && !r.data) throw Error(r.errors[0]?.message ?? "GitHub gave no answer");
  if (r.errors?.length) { const x = Error(r.errors[0]?.message ?? "GitHub gave an error"); x.partial = r.data; throw x; }
  return r.data;
};
const FIELDS = "id title viewerCanUpdate fields(first:60){nodes{... on ProjectV2FieldCommon{id name dataType} ... on ProjectV2SingleSelectField{options{id name}}}}";
const VALUES = "fieldValues(first:60){nodes{__typename ... on ProjectV2ItemFieldSingleSelectValue{name field{... on ProjectV2FieldCommon{name}}} ... on ProjectV2ItemFieldTextValue{text field{... on ProjectV2FieldCommon{name}}} ... on ProjectV2ItemFieldDateValue{date field{... on ProjectV2FieldCommon{name}}} ... on ProjectV2ItemFieldNumberValue{number field{... on ProjectV2FieldCommon{name}}}}}";
const CONTENT = "content{__typename ... on DraftIssue{id title assignees(first:20){nodes{login}}} ... on Issue{id title number state url repository{nameWithOwner} assignees(first:20){nodes{login}} labels(first:40){nodes{name}} closedByPullRequestsReferences(first:20,includeClosedPrs:true){pageInfo{hasNextPage} nodes{number state isDraft baseRefName url repository{nameWithOwner}}}} ... on PullRequest{id title number state isDraft merged url repository{nameWithOwner} assignees(first:20){nodes{login}} labels(first:40){nodes{name}}}}";

export function projectOf(gh, s) {
  const q = (kind) => `query($o:String!,$n:Int!){${kind}(login:$o){projectV2(number:$n){${FIELDS}}}}`;
  let p = null;
  if(lc(s.owner)===lc(s.me))p=ask(gh,q("user"),{o:s.owner,n:s.number}).user?.projectV2;
  else try { p = ask(gh, q("organization"), { o: s.owner, n: s.number }).organization?.projectV2; }
  catch (e) { if (!/resolve to an Organization|NOT_FOUND/i.test(`${e.message}`)) throw e; }
  p ??= ask(gh, q("user"), { o: s.owner, n: s.number }).user?.projectV2;
  if (!p) throw Error(`Project ${s.number} of ${s.owner} was not found, or this login can't read it.`);
  return shapeProject(p,s);
}
function shapeProject(p,s) {
  const byName = (name) => p.fields.nodes.find((f) => f?.name && lc(f.name) === lc(name)) ?? null;
  const single = (f) => (f?.dataType === "SINGLE_SELECT" ? f : null);
  const fields = { status: single(byName(s.fields.status)), blocked: single(byName(s.fields.blocked)), next: byName(s.fields.next)?.dataType === "TEXT" ? byName(s.fields.next) : null };
  if (!fields.status) throw Error(`The project has no single-select field named ${s.fields.status}.`);
  if (fields.blocked && ![s.blocked.yes, s.blocked.no].every((o) => fields.blocked.options.some((x) => lc(x.name) === lc(o)))) fields.blocked = null;
  return { id: p.id, title: p.title, canUpdate:p.viewerCanUpdate === true, fields, releaseField: byName(s.fields.target) ?? byName("Release Date"), targetField: byName(s.fields.target)?.name ?? byName("Release Date")?.name ?? s.fields.target, priorityField: byName(s.fields.priority)?.name ?? byName("Priority Score")?.name ?? s.fields.priority };
}
function shapeItem(n, s) {
  const c = n.content ?? {}, vals = {};
  for (const v of n.fieldValues?.nodes ?? []) { const name = lc(v?.field?.name); if (!name) continue; for (const [k, f] of Object.entries(s.fields)) if (lc(f) === name) vals[k] = v.name ?? v.text ?? v.date ?? v.number ?? null; }
  const type = c.__typename === "Issue" ? "issue" : c.__typename === "PullRequest" ? "pr" : c.__typename === "DraftIssue" ? "draft" : null;
  const state = type === "pr" ? (c.merged || c.state === "MERGED" ? "merged" : lc(c.state)) : type === "draft" ? "draft" : lc(c.state);
  return { item: n.id, contentId: c.id ?? null, title: c.title ?? "", type, repo: c.repository?.nameWithOwner ?? null, n: c.number ?? null, url: c.url ?? null, state, draft: !!c.isDraft, archived: !!n.isArchived,
    assignees: (c.assignees?.nodes ?? []).map((a) => a.login), labels: (c.labels?.nodes ?? []).map((l) => l.name),
    prs: (c.closedByPullRequestsReferences?.nodes ?? []).filter((p) => p.state === "OPEN").map((p) => ({ n: p.number, draft: !!p.isDraft })),
    mergedPrs: (c.closedByPullRequestsReferences?.nodes ?? []).filter((p) => p.state === "MERGED").map((p) => p.number), linkedPrs: (c.closedByPullRequestsReferences?.nodes??[]).filter(p=>p.repository?.nameWithOwner).map(p=>({repo:p.repository.nameWithOwner,n:p.number,state:p.state,base:p.baseRefName,url:p.url,nativeLinked:true})), linksPartial:!!c.closedByPullRequestsReferences?.pageInfo?.hasNextPage, values: vals };
}
// The owner's rows that are not done yet. Uses the board's own filter; an older server without it gets every row,
// filtered here. Throws when the board can't be read.
export function readBoard(gh, s, { allStatuses = false } = {}) {
  const project = projectOf(gh, s), rows = [];
  if (allStatuses) s = {...s, fields:{...s.fields,target:project.targetField,priority:project.priorityField}};
  const page = (filter, after) => ask(gh, `query($p:ID!,$a:String${filter ? ",$q:String" : ""}){node(id:$p){... on ProjectV2{items(first:100,after:$a${filter ? ",query:$q" : ""}){pageInfo{hasNextPage endCursor} nodes{id type isArchived ${VALUES} ${CONTENT}}}}}}`,
    { p: project.id, a: after, ...(filter ? { q: allStatuses ? `assignee:${s.me}` : `assignee:${s.me} -status:"${s.status.done}"` } : {}) }).node.items;
  let filter = true, after = null;
  for (let i = 0; i < 60; i++) {
    let it;
    try { it = page(filter, after); } catch (e) { if (filter && i === 0 && /query/i.test(e.message) && /argument|field/i.test(e.message)) { filter = false; it = page(false, null); } else throw e; }
    for (const n of it.nodes) { const r = shapeItem(n, s); if (r.type && (allStatuses || r.type!=="draft") && !r.archived && r.assignees.some((a) => lc(a) === lc(s.me)) && (allStatuses || lc(r.values.status) !== lc(s.status.done))) rows.push(r); }
    if (!it.pageInfo.hasNextPage) break;
    if (i === 59) throw Error("Project pagination incomplete; refusing incomplete board.");
    if(!it.pageInfo.endCursor || it.pageInfo.endCursor===after)throw Error("Project pagination did not advance.");
    after = it.pageInfo.endCursor;
  }
  return { project, rows };
}
// The changes this project can take: a board without a Blocked or Next action field (or without a planned status
// option) still gets the rest. dropped: the fields and values it lacks, once each, for one log line.
export function usableChanges(project, changes) {
  const ok = [], dropped = new Set();
  for (const c of changes) {
    const f = project.fields?.[c.field];
    if (!f) { dropped.add(`no ${c.field} field`); continue; }
    if (c.field !== "next" && !f.options.some((x) => lc(x.name) === lc(c.to))) { dropped.add(`${f.name} has no option ${c.to}`); continue; }
    ok.push(c);
  }
  return { ok, dropped: [...dropped] };
}
// Writes the planned changes, `batch` at a time in one request each. Only Status, Blocked and Next action, only to an
// option the field has. Returns the changes written; on an error, throws with `written` holding what got through.
export function writeChanges(gh, project, changes, { batch = 10, pause = () => {} } = {}) {
  const written = [];
  for (const c of changes) {
    if (!WRITABLE.includes(c.field)) throw Error(`Pitwall never writes the ${c.field} field.`);
    const f = project.fields[c.field];
    if (!f) throw Error(`The project has no usable ${c.field} field.`);
    if (c.field !== "next" && !f.options.some((x) => lc(x.name) === lc(c.to))) throw Error(`${f.name} has no option ${c.to}.`);
  }
  for (let i = 0; i < changes.length; i += batch) {
    const part = changes.slice(i, i + batch), vars = { p: project.id }, defs = ["$p:ID!"], ops = [];
    part.forEach((c, k) => {
      const f = project.fields[c.field];
      vars[`i${k}`] = c.item; vars[`f${k}`] = f.id; defs.push(`$i${k}:ID!`, `$f${k}:ID!`);
      if (c.field === "next" && c.to === "") { ops.push(`m${k}:clearProjectV2ItemFieldValue(input:{projectId:$p,itemId:$i${k},fieldId:$f${k}}){clientMutationId}`); return; }
      if (c.field === "next") { vars[`v${k}`] = { text: String(c.to).slice(0, 250) }; }
      else vars[`v${k}`] = { singleSelectOptionId: f.options.find((x) => lc(x.name) === lc(c.to)).id };
      defs.push(`$v${k}:ProjectV2FieldValue!`);
      ops.push(`m${k}:updateProjectV2ItemFieldValue(input:{projectId:$p,itemId:$i${k},fieldId:$f${k},value:$v${k}}){clientMutationId}`);
    });
    try { ask(gh, `mutation(${defs.join(",")}){${ops.join(" ")}}`, vars); }
    catch (e) { e.written = [...written, ...part.filter((_, k) => e.partial?.[`m${k}`])]; throw e; }
    written.push(...part);
    if (i + batch < changes.length) pause();
  }
  return written;
}

// The actual authenticated GitHub identity, not a user-entered name.
export function viewerLogin(gh) {
  const login = ask(gh, "query{viewer{login}}", {}).viewer?.login;
  if (!login) throw Error("GitHub identity unavailable.");
  return login;
}
export function readProjectSnapshot(gh, s, now = Date.now()) {
  const viewer = viewerLogin(gh);
  if (lc(viewer) !== lc(s.me)) throw Error("GitHub identity does not match the configured builder.");
  const { project, rows } = readBoard(gh, s, { allStatuses: true });
  return { at: now, project, rows, viewer, owner: s.owner, number: s.number };
}
// A mutation only needs the exact current card, its project schema and viewer, not a full-board scan.
export function readProjectCard(gh,s,snapshot,item) {
  if(snapshot?.owner!==s.owner||snapshot?.number!==s.number||lc(snapshot?.viewer)!==lc(s.me)||!snapshot.project?.id)throw Error("Refresh the selected project first.");
  const d=ask(gh,`query($i:ID!){viewer{login} node(id:$i){... on ProjectV2Item{id isArchived project{${FIELDS}} ${VALUES} ${CONTENT}}}}`,{i:item});
  const node=d.node;
  if(!node||lc(d.viewer?.login)!==lc(s.me)||node.project?.id!==snapshot.project.id)throw Error("Project card or authenticated viewer changed.");
  const project=shapeProject(node.project,s);
  const row=shapeItem(node,{...s,fields:{...s.fields,target:project.targetField,priority:project.priorityField}});
  if(!row.type||!(row.assignees??[]).some(a=>lc(a)===lc(s.me)))throw Error("Card is not assigned to the authenticated viewer.");
  return {...snapshot,project,rows:[...snapshot.rows.filter(r=>r.item!==item),row]};
}
// A current, exact, personal Todo is necessary but not sufficient for execution.
// Manual picks cannot bypass these checks.
export function projectAdmission(snapshot, s, {repo, n}, at = Date.now()) {
  if (!s.on) return "Project automation is off.";
  if (s.dryRun) return "Project is plan-only; no build can start.";
  if (!snapshot || !Number.isFinite(snapshot.at) || at - snapshot.at > 600_000 || snapshot.at > at + 30_000) return "GitHub Project data is stale or unavailable.";
  if (lc(snapshot.viewer) !== lc(s.me) || lc(snapshot.owner) !== lc(s.owner) || snapshot.number !== s.number) return "GitHub Project identity or selection changed.";
  if (snapshot.project?.canUpdate === false) return "GitHub access is read-only.";
  if (!snapshot.project?.fields?.status?.options?.some(o => lc(o.name) === lc(s.status.todo))) return "The configured Todo column is missing.";
  const row = snapshot.rows?.find(r => lc(r.repo) === lc(repo) && r.n === Number(n) && r.type === "issue");
  if (!row) return "Issue is not on your selected GitHub Project.";
  if (!(row.assignees ?? []).some(a => lc(a) === lc(s.me))) return "Issue is not assigned to the authenticated user.";
  if (row.state !== "open" || row.archived) return "Only open, non-archived issues can start.";
  if (lc(row.values?.status) !== lc(s.status.todo)) return "Issue is not in Todo.";
  if ((s.requireRelease || s.releaseDate) && (!s.releaseDate || releaseDay(row.values?.target) !== s.releaseDate)) return "Issue is outside the selected release.";
  return null;
}
// A manual move is an explicit intent, not evidence of automation progress.
// Read before writing to reject stale drag/drop, and read again before reporting success.
export function moveProjectRow(read, write, s, {item, from, to}) {
  const before = read(), row = before.rows?.find(r => r.item === item);
  if (before.project?.canUpdate === false) throw Error("GitHub access is read-only.");
  if (lc(before.viewer) !== lc(s.me) || lc(before.owner) !== lc(s.owner) || before.number !== s.number) throw Error("GitHub project identity changed.");
  if (!row || !(row.assignees ?? []).some(a => lc(a) === lc(s.me))) throw Error("This card is not assigned to the authenticated user.");
  if (row.archived) throw Error("Archived card cannot be moved.");
  const options = before.project.fields.status.options;
  if (!options.some(o => o.name === to)) throw Error("Destination column no longer exists.");
  if ((row.values?.status ?? "") !== (from ?? "")) throw Error("The card changed on GitHub. Refresh before moving it.");
  if (row.values?.status === to) return before;
  write([{ item, repo: row.repo, n: row.n, type: row.type, field:"status", from: row.values?.status ?? null, to, why:"owner moved the card" }], before.project);
  const after = read();
  if (after.rows?.find(r => r.item === item)?.values?.status !== to) throw Error("Could not verify the destination on GitHub; refresh to reconcile.");
  return after;
}

// The work, not the presence of a PR, determines automatic progress.
// This policy never touches an arbitrary status or claims a production release.
export function projectProgress(row, facts, s) {
  if (row.type !== "issue" || !(row.assignees??[]).some(a=>lc(a)===lc(s.me))) return null;
  const current=row.values?.status;
  if (row.state==="open" && lc(current)===lc(s.status.todo) && facts.working && facts.ready) return s.status.progress;
  if (lc(current)===lc(s.status.progress) && facts.finalScope && facts.target && facts.prs?.length && facts.prs.every(p=>p.state==="MERGED"&&p.base===facts.target)) return s.status.ready;
  return null;
}

// Add a personal issue by exact repository and number. Never turn an unassigned issue into an automation candidate.
// Assigning a release date is explicit: the owner has selected that release before scheduling it.
export function addProjectTodo(gh,s,{repo,n,expectedStatus,snapshot}) {
  if (!s.on || s.dryRun) throw Error("Project writes are off or plan-only.");
  const full=()=>readProjectSnapshot(gh,s);
  let current=snapshot??full(), row=current.rows.find(r=>lc(r.repo)===lc(repo)&&r.n===Number(n)&&r.type==="issue");
  if(row&&snapshot){current=readProjectCard(gh,s,current,row.item);row=current.rows.find(r=>r.item===row.item);}
  if(!row&&snapshot){current=full();row=current.rows.find(r=>lc(r.repo)===lc(repo)&&r.n===Number(n)&&r.type==="issue");}
  const read=()=>row?readProjectCard(gh,s,current,row.item):full();
  if(current.project.canUpdate===false)throw Error("GitHub access is read-only.");
  if(expectedStatus!==undefined&&(!row||(row.values?.status??"")!==expectedStatus))throw Error("The card changed on GitHub. Refresh before moving it.");
  const todo=current.project.fields.status.options.find(o=>lc(o.name)===lc(s.status.todo))?.name;
  if(!todo) throw Error("The configured Todo column does not exist.");
  if(s.requireRelease&&!s.releaseDate) throw Error("Choose the release date before adding work to Todo.");
  if(!row) {
    const issue=JSON.parse(gh(["issue","view",String(n),"-R",repo,"--json","id,state,assignees"]));
    if(issue.state!=="OPEN" || !(issue.assignees??[]).some(a=>lc(a.login)===lc(s.me))) throw Error("Only an open issue assigned to you can be added.");
    ask(gh,"mutation($p:ID!,$i:ID!){addProjectV2ItemById(input:{projectId:$p,contentId:$i}){item{id}}}",{p:current.project.id,i:issue.id});
    current=read(); row=current.rows.find(r=>lc(r.repo)===lc(repo)&&r.n===Number(n)&&r.type==="issue");
  }
  if(!row || row.state!=="open" || !(row.assignees??[]).some(a=>lc(a)===lc(s.me))) throw Error("Could not verify your open issue on the project.");
  if(s.releaseDate && releaseDay(row.values.target)!==s.releaseDate) {
    const f=current.project.releaseField;
    if(f?.dataType!=="DATE") throw Error("Configured release field is not a date; set it in GitHub first.");
    ask(gh,"mutation($p:ID!,$i:ID!,$f:ID!,$v:ProjectV2FieldValue!){updateProjectV2ItemFieldValue(input:{projectId:$p,itemId:$i,fieldId:$f,value:$v}){clientMutationId}}",{p:current.project.id,i:row.item,f:f.id,v:{date:s.releaseDate}});
    current=read(); row=current.rows.find(r=>lc(r.repo)===lc(repo)&&r.n===Number(n)&&r.type==="issue");
    if(!row||releaseDay(row.values.target)!==s.releaseDate) throw Error("Could not verify the selected release; Todo was not changed.");
  }
  return moveProjectRow(read,(changes,project)=>writeChanges(gh,project,changes),s,{item:row.item,from:row.values.status??"",to:todo});
}
// Gap discovery only files an unscheduled personal backlog card. An existing card belongs to its planner.
// The marker and author are verified server-side before adding anything.
export function addDiscoveredGap(gh,s,{repo,n,marker}) {
  if(!s.on||s.dryRun)throw Error("Project writes are off or plan-only.");
  const read=()=>readProjectSnapshot(gh,s),before=read();
  if(before.project.canUpdate===false)throw Error("GitHub access is read-only.");
  if(before.rows.some(r=>lc(r.repo)===lc(repo)&&r.n===Number(n)&&r.type==="issue"))return before;
  const issue=JSON.parse(gh(["issue","view",String(n),"-R",repo,"--json","id,state,body,author,assignees"]));
  if(issue.state!=="OPEN"||lc(issue.author?.login)!==lc(s.me)||!(issue.assignees??[]).some(a=>lc(a.login)===lc(s.me))||!issue.body?.includes(marker))throw Error("No verified personal discovery issue.");
  const name=before.project.fields.status.options.find(o=>lc(o.name)===lc(s.status.backlog))?.name;
  if(!name||lc(name)===lc(s.status.todo))throw Error("Choose a separate discovery backlog column.");
  ask(gh,"mutation($p:ID!,$i:ID!){addProjectV2ItemById(input:{projectId:$p,contentId:$i}){item{id}}}",{p:before.project.id,i:issue.id});
  const added=read(),row=added.rows.find(r=>lc(r.repo)===lc(repo)&&r.n===Number(n)&&r.type==="issue");
  if(!row)throw Error("Could not verify the added gap card.");
  if(row.values?.target)throw Error("A release has already been assigned. Leave the owner's plan unchanged.");
  return moveProjectRow(read,(changes,project)=>writeChanges(gh,project,changes),s,{item:row.item,from:row.values?.status??"",to:name});
}

const PROGRESS_MARK="<!-- pitwall-project-progress:v1 -->";
// A single maintained issue comment; milestone facts, not estimated percent.
// Call only after exact personal project membership has been checked.
export function writeProjectProgress(gh, row, s, {stage,prs=[]}) {
  if(!s.on||s.dryRun||row.type!=="issue"||!row.assignees?.some(a=>lc(a)===lc(s.me)))throw Error("Project progress update not authorized.");
  const phrases={
    implementation:"Requirements checked; implementation in progress (1 of 3 milestones). Next: verified pull request.",
    pr:"Implementation PR opened (2 of 3 milestones). Next: review, checks and merge.",
    ready:"Implementation merged into the configured integration branch (3 of 3 milestones). Ready for release; not yet released.",
  };
  if(!phrases[stage])throw Error("Unknown progress milestone.");
  const ref=prs.filter(p=>/^[\w.-]+\/[\w.-]+$/.test(p.repo)&&Number.isSafeInteger(p.n)&&p.n>0).map(p=>"https://github.com/"+p.repo+"/pull/"+p.n);
  const body=[phrases[stage],...new Set(ref),PROGRESS_MARK].join("\n\n");
  const endpoint="repos/"+row.repo+"/issues/"+row.n+"/comments";
  const pages=JSON.parse(gh(["api",endpoint,"--paginate","--slurp"]));
  if(!Array.isArray(pages)||!pages.every(Array.isArray))throw Error("Could not read comment history.");
  const found=pages.flat().filter(c=>lc(c.user?.login)===lc(s.me)&&c.body?.endsWith(PROGRESS_MARK));
  if(found.length>1)throw Error("More than one progress comment; avoid duplicate writes.");
  if(found[0]?.body===body)return false;
  const args=found.length?["api","-X","PATCH","repos/"+row.repo+"/issues/comments/"+found[0].id,"--input","-"]:["api","-X","POST",endpoint,"--input","-"];
  const receipt=JSON.parse(gh(args,JSON.stringify({body})));
  if(receipt.body!==body)throw Error("Progress comment was not verified.");
  return true;
}

// Explicit repository-qualified linkage is required across repositories. A docs merge
// is a prerequisite, never proof that the implementation reached development.
export function releaseEvidence(issue, prs, {implementationRepo,target,branches={}}={}) {
  const escape=s=>String(s).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  if(!issue?.repo||!Number.isInteger(issue.n)||!implementationRepo||!target)return {ready:false,linked:[]};
  const full="(?:"+escape(issue.repo)+"#"+issue.n+"(?!\\d)|https://github\\.com/"+escape(issue.repo)+"/issues/"+issue.n+"(?!\\d))";
  const relevant=[],seen=new Set();
  for(const pr of prs??[]){
    if(!pr.repo||!Number.isInteger(pr.n)||seen.has(pr.repo+"#"+pr.n))continue;
    const ref=lc(pr.repo)===lc(issue.repo)?"(?:"+full+"|(?<![\\w./-])#"+issue.n+"(?!\\d))":full;
    const body=String(pr.body??"");
    if(!pr.nativeLinked&&!new RegExp(ref,"i").test(body))continue;
    const final=new RegExp("\\b(?:closes?|fix(?:es)?|resolves?)\\s+"+ref,"i").test(body);
    relevant.push({...pr,final});seen.add(pr.repo+"#"+pr.n);
  }
  const impl=relevant.filter(p=>lc(p.repo)===lc(implementationRepo));
  const merged=p=>p.state==="MERGED"&&(!branches[p.repo]||p.base===branches[p.repo]);
  return {ready:impl.some(p=>p.final)&&impl.every(p=>p.state==="MERGED"&&p.base===target)&&relevant.every(merged),linked:relevant};
}

// Resolve cross-repository evidence from exact issue links and the configured implementation
// repository. It does not treat a search hit as proof: every match is freshly read.
export function collectReleaseEvidence(gh, row, {implementationRepo,target,branches={},known=[]}={}) {
  if(row.linksPartial||!implementationRepo||!target)return null;
  const allowed=new Set([row.repo,implementationRepo,...Object.keys(branches)]),
    refs=new Map([...(row.linkedPrs??[]),...known].filter(p=>allowed.has(p.repo)&&Number.isInteger(p.n)).map(p=>[p.repo+"#"+p.n,p]));
  const raw=JSON.parse(gh(["api","repos/"+row.repo+"/issues/"+row.n]));
  const pages=JSON.parse(gh(["api","repos/"+row.repo+"/issues/"+row.n+"/comments","--paginate","--slurp"]));
  if(!Array.isArray(pages)||!pages.every(Array.isArray)||!Number.isSafeInteger(raw.comments))return null;
  const comments=pages.flat();if(comments.length!==raw.comments)return null;
  for(const text of [raw.body,...comments.map(c=>c.body)])for(const m of String(text??"").matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)){
    if(allowed.has(m[1])){const key=m[1]+"#"+m[2];refs.set(key,{...refs.get(key),repo:m[1],n:Number(m[2])});}
  }
  for(const ref of [row.repo+"#"+row.n,"https://github.com/"+row.repo+"/issues/"+row.n]){
    const list=JSON.parse(gh(["pr","list","-R",implementationRepo,"--state","all","--search",'"'+ref+'" in:body',"--limit","100","--json","number"]));
    if(!Array.isArray(list)||list.length>=100)return null;
    for(const pr of list){const key=implementationRepo+"#"+pr.number;refs.set(key,{...refs.get(key),repo:implementationRepo,n:pr.number});}
  }
  if(refs.size>80)return null;
  const prs=[...refs.values()].map(p=>{const q=JSON.parse(gh(["pr","view",String(p.n),"-R",p.repo,"--json","number,state,baseRefName,body,url"]));return {...q,repo:p.repo,n:q.number,base:q.baseRefName,nativeLinked:!!p.nativeLinked};});
  return releaseEvidence(row,prs,{implementationRepo,target,branches});
}
