// Reads and writes an issue's priority and deadline on GitHub (the rules are in core/issue-priority.mjs). `gh` is the
// caller's function: (args: string[], input?: string) => stdout. It never runs a shell, and it writes only what one
// click asked for. Priority "urgent" is only ever written by that click.
import { LEVELS, levelOfLabels, levelOfOption, readPriority, settingsFrom, withDeadline } from "./issue-priority.mjs";

const lc = (s) => String(s ?? "").trim().toLowerCase();
export const VALUES = "issueFieldValues(first:30){nodes{__typename ... on IssueFieldSingleSelectValue{name field{... on IssueFieldSingleSelect{name}}} ... on IssueFieldDateValue{value field{... on IssueFieldDate{name}}}}}";
const NODE = (fields) => `id number title url body state createdAt updatedAt repository{nameWithOwner} author{login} assignees(first:10){nodes{login}} labels(first:50){nodes{name}} closedByPullRequestsReferences(first:5,includeClosedPrs:false){nodes{number state isDraft}} ${fields ? VALUES : ""}`;
const noFields = (e) => /issueFieldValues|IssueField\w+/.test(`${e?.message ?? ""} ${e?.stderr ?? ""} ${e?.stdout ?? ""}`); // an older GitHub server
const ask = (gh, query, vars) => { const r = JSON.parse(gh(["api", "graphql", "--input", "-"], JSON.stringify({ query, variables: vars }))); if (!r.data) throw Error(r.errors?.[0]?.message ?? "GitHub gave no answer"); return r.data; };
// Runs fn(true) with the field values in the query, and again without them when the server does not know them.
export const withFallback = (s, fn) => { if (s.source !== "auto") return fn(false); try { return fn(true); } catch (e) { if (noFields(e)) return fn(false); throw e; } };

export function shape(i, settings) {
  const fields = (i.issueFieldValues?.nodes ?? []).map((v) => ({ name: v.field?.name, ...(v.__typename === "IssueFieldDateValue" ? { date: String(v.value ?? "").slice(0, 10) } : { option: v.name }) }));
  const labels = (i.labels?.nodes ?? []).map((l) => l.name);
  return { repo: i.repository?.nameWithOwner, n: i.number, title: i.title, url: i.url, createdAt: i.createdAt, updatedAt: i.updatedAt, author: i.author?.login ?? null,
    assignees: (i.assignees?.nodes ?? []).map((a) => a.login), labels, prs: (i.closedByPullRequestsReferences?.nodes ?? []).filter((p) => p.state === "OPEN").map((p) => p.number),
    ...readPriority({ fields, labels, body: i.body }, settings) };
}
// Every open issue in `repos` that `me` is assigned to or opened (opened: false = assigned only). Throws when a repo can't be read.
export function readIssues(gh, { repos, me, settings, opened = true }) {
  const s = settingsFrom(settings), out = new Map();
  for (const repo of repos) {
    const [o, r] = repo.split("/");
    let a = null, c = null, moreA = true, moreC = opened;
    for (let page = 0; page < 20 && (moreA || moreC); page++) {
      const d = withFallback(s, (f) => {
        const list = (alias, by, v) => `${alias}:issues(first:50,after:$${v},states:OPEN,filterBy:{${by}:$me}){pageInfo{hasNextPage endCursor}nodes{${NODE(f)}}}`;
        return ask(gh, `query($o:String!,$r:String!,$me:String!${moreA ? ",$a:String" : ""}${moreC ? ",$c:String" : ""}){repository(owner:$o,name:$r){${moreA ? list("mine", "assignee", "a") : ""} ${moreC ? list("opened", "createdBy", "c") : ""}}}`,
          { o, r, me, ...(moreA ? { a } : {}), ...(moreC ? { c } : {}) });
      }).repository;
      if (!d) throw Error(`${repo} can't be read`);
      for (const n of [...(d.mine?.nodes ?? []), ...(d.opened?.nodes ?? [])]) { const i = shape(n, s); out.set(`${i.repo}#${i.n}`, i); }
      if (moreA) { moreA = d.mine.pageInfo.hasNextPage; a = d.mine.pageInfo.endCursor; }
      if (moreC) { moreC = d.opened.pageInfo.hasNextPage; c = d.opened.pageInfo.endCursor; }
    }
  }
  return [...out.values()];
}
export function readIssue(gh, { repo, n, settings }) {
  const s = settingsFrom(settings), [o, r] = repo.split("/");
  const raw = withFallback(s, (f) => ask(gh, `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){${NODE(f)}}}}`, { o, r, n })).repository?.issue;
  if (!raw) throw Error(`Issue ${n} was not found in ${repo}.`);
  return { raw, item: shape(raw, s) };
}
// The organization's own Priority and date fields, or nulls (a personal repository, an older server, or turned off).
function fieldsOf(gh, repo, s) {
  if (s.source !== "auto") return {};
  const [o, r] = repo.split("/"); let nodes = [];
  try { nodes = ask(gh, "query($o:String!,$r:String!){repository(owner:$o,name:$r){owner{... on Organization{issueFields(first:50){nodes{__typename ... on IssueFieldSingleSelect{id name options{id name}} ... on IssueFieldDate{id name}}}}}}}", { o, r }).repository?.owner?.issueFields?.nodes ?? []; }
  catch (e) { if (!/issueFields|IssueField\w+/.test(`${e?.message ?? ""} ${e?.stderr ?? ""} ${e?.stdout ?? ""}`)) throw e; }
  const p = nodes.find((f) => f.options && lc(f.name) === lc(s.priorityField));
  return { priority: p && LEVELS.every((l) => p.options.some((x) => levelOfOption(x.name) === l)) ? p : null,
    date: s.dateFields.map((n) => nodes.find((f) => f.__typename === "IssueFieldDate" && lc(f.name) === lc(n))).find(Boolean) ?? null };
}
const setField = (gh, issueId, field) => ask(gh, "mutation($i:SetIssueFieldValueInput!){setIssueFieldValue(input:$i){clientMutationId}}", { i: { issueId, issueFields: [field] } });

// One click: sets the value, reads the issue again and returns what GitHub now says. Throws with one plain sentence.
export function writePriority(gh, { verb, repo, n, value, settings, allowed = () => true }) {
  const s = settingsFrom(settings);
  if (s.source === "off") throw Error("Priority and deadlines are turned off in the settings.");
  const { raw, item } = readIssue(gh, { repo, n, settings: s });
  if (raw.state !== "OPEN") throw Error(`Issue ${n} is closed.`);
  if (!allowed(item)) throw Error(`Issue ${n} is neither assigned to you nor opened by you.`);
  const f = fieldsOf(gh, repo, s), same = verb === "priority" ? item.priority === value : (item.due ?? null) === value && !item.badDue;
  if (same) return { item, changed: false, where: verb === "priority" ? item.from.priority : item.from.due };
  let where;
  if (verb === "priority") {
    const own = item.labels.filter((l) => levelOfLabels([l], s));
    if (f.priority) {
      where = `the ${f.priority.name} field`;
      // Normal means "no priority": the field is emptied, unless a label would then bring the old priority back.
      const clear = value === "normal" && (!own.length || levelOfLabels(own, s) === "normal");
      setField(gh, raw.id, clear ? { fieldId: f.priority.id, delete: true } : { fieldId: f.priority.id, singleSelectOptionId: f.priority.options.find((x) => levelOfOption(x.name) === value).id });
    } else {
      where = "a label";
      const want = value === "normal" ? null : s.labels[value][0];
      if (want && !item.labels.some((l) => lc(l) === lc(want))) {
        const there = JSON.parse(gh(["label", "list", "-R", repo, "--limit", "1000", "--json", "name"])).map((l) => l.name);
        const pick = s.labels[value].map((x) => there.find((t) => lc(t) === lc(x))).find(Boolean);
        if (!pick) gh(["label", "create", want, "-R", repo, "--color", { urgent: "B60205", high: "D93F0B", low: "C2E0C6" }[value], "--description", `${value[0].toUpperCase()}${value.slice(1)} priority`]);
        gh(["issue", "edit", String(n), "-R", repo, "--add-label", pick ?? want]);
      }
      const drop = own.filter((l) => levelOfLabels([l], s) !== value);
      if (drop.length) gh(["issue", "edit", String(n), "-R", repo, "--remove-label", drop.join(",")]);
    }
  } else {
    // A line in the text would come back once the field is empty, so clearing a deadline takes both away.
    if (f.date && (value || item.from.due === "field")) { where = `the ${f.date.name} field`; setField(gh, raw.id, value ? { fieldId: f.date.id, dateValue: value } : { fieldId: f.date.id, delete: true }); }
    const body = withDeadline(raw.body, f.date ? null : value);
    if ((!f.date || !value) && body !== raw.body) { where ??= "its Deadline line"; gh(["issue", "edit", String(n), "-R", repo, "--body-file", "-"], body); }
  }
  const after = readIssue(gh, { repo, n, settings: s }).item;
  if (verb === "priority" ? after.priority !== value : (after.due ?? null) !== value) throw Error(`GitHub took the change but still shows ${verb === "priority" ? after.priority : after.due ?? "no deadline"} on issue ${n}. Check the issue.`);
  return { item: after, changed: true, where };
}
