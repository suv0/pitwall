// Where new builds come from (28 Dec 2026). "issues": any issue assigned to the owner, as before. "notion": only issues that
// belong to one of the owner's requests in Notion, the coming release first, and what the owner puts first by hand.
// Pure rules: no network, no files. It holds new builds only; fixes, conflicts and merges of open PRs never ask here.
import { requestLine } from "./notion-sync.mjs";
export const SOURCES = ["issues", "notion", "project"];
export const sourceOf = (v) => (SOURCES.includes(v) ? v : "issues");

// groups: the issue numbers of each release, in date order, the coming one first: [[12, 15], [20]].
export function rankOf(n, groups = []) { const i = groups.findIndex((g) => g.map(Number).includes(Number(n))); return i < 0 ? null : i; }

// items: the issues that could start now, [{ n, first }]; first = the owner put it first by hand. read: the requests are known.
// Gives a Map of n -> { code, why } for those that wait. A later release's issues start only when nothing of an earlier one can.
export function heldBySource(items, { source, groups = [], read = true } = {}) {
  const out = new Map();
  if (sourceOf(source) !== "notion") return out;
  const ranks = items.map((i) => ({ ...i, rank: read ? rankOf(i.n, groups) : null })), open = ranks.map((i) => i.rank).filter((r) => r != null), next = open.length ? Math.min(...open) : null;
  for (const i of ranks) {
    if (i.first) continue;
    if (!read) out.set(Number(i.n), { code: "notNotion", why: "your Notion requests could not be read, so only what you put first starts" });
    else if (i.rank == null) out.set(Number(i.n), { code: "notNotion", why: "not part of one of your Notion requests with a coming release" });
    else if (i.rank > next) out.set(Number(i.n), { code: "laterRelease", why: "belongs to a later release; an earlier one still has work that can start" });
  }
  return out;
}

// The day of a release from any property that can hold one: a date, a formula or rollup of a date, or the words Notion writes
// for a list of dates ("@January 1, 2027"). Several: the earliest. Nothing readable: "".
export function releaseDay(v) {
  const iso = (t) => {
    const d = /^\d{4}-\d{2}-\d{2}/.exec(String(t ?? "").trim())?.[0]; if (d) return [d];
    return [...String(t ?? "").matchAll(/([A-Z][a-z]+) (\d{1,2}), (\d{4})/g)].map((m) => Date.parse(`${m[1]} ${m[2]}, ${m[3]} 00:00 UTC`)).filter(Number.isFinite).map((x) => new Date(x).toISOString().slice(0, 10));
  };
  const all = (x) => (!x ? [] : [...iso(x.date?.start), ...iso(x.string), ...(x.rich_text ?? x.title ?? []).flatMap((t) => iso(t.plain_text)), ...(x.formula ? all(x.formula) : []), ...(x.rollup ? [...all(x.rollup), ...(x.rollup.array ?? []).flatMap(all)] : [])]);
  return all(v).sort()[0] ?? "";
}
// rows: the owner's requests, [{ id, ref, keys: ["owner/repo#12"], day }]. issues: the owner's open issues, [{ n, body }].
// Gives the issue numbers of each release from today on, in date order. A link in the request counts, and so does the issue's own
// line "Notion request: REQ-12". A request without a release day does not count.
export function groupsOf(rows, issues, { repo, today, words } = {}) {
  const days = [...new Set(rows.map((r) => r.day).filter((d) => d && d >= today))].sort();
  const said = new Map(issues.map((i) => [i.n, requestLine(i.body, words)]));
  const mine = (r, i) => { const a = said.get(i.n); return r.keys.includes(`${repo}#${i.n}`.toLowerCase()) || (!!a && ((!!r.id && a.pages.includes(r.id)) || (!!r.ref && a.refs.includes(r.ref.toLowerCase())))); };
  return days.map((d) => issues.filter((i) => rows.some((r) => r.day === d && mine(r, i))).map((i) => i.n));
}
