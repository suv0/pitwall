// Review focus (2.27.0): "review only these people's PRs until I end it". Pure helpers, shared by the starter
// reviewer (reviewer/tick.mjs, reviewer/brain.mjs) and by any other brain that copies this file. No GitHub, no models.
//
// A focus is { people: ["login", ...], since: ISO, until: ISO | null }. While it is active:
// - a PR whose author is in `people` is reviewed as usual (same re-review rule, same daily allowance, same limits);
// - every other PR waits, shown as "paused by focus", and starts again when the focus ends;
// - a PR you picked with Do next AFTER the focus began still runs: an explicit pick beats the focus. Picks made before
//   it (older Up next entries) wait like the rest, so a stale pick never slips past a fresh focus.
// Running reviews always finish. Focus changes which PRs start, never how many or on which model.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}(?:\[bot\])?$/;
export const MAX_PEOPLE = 10;
export const TIMERS = [0, 1, 2, 4, 8, 24, 72]; // hours; 0 = until you end it

const lc = (s) => String(s ?? "").toLowerCase();

// The verb's two arguments: "alice,bob" (or "none") and the hours from TIMERS. Returns { people, hours } or throws
// with one plain sentence. `known` (optional): the logins this brain can see; a login outside it is refused.
export function parseFocusArgs(people, hours, known = null) {
  const h = Number(hours);
  if (!/^\d{1,2}$/.test(String(hours ?? "")) || !TIMERS.includes(h)) throw new Error(`The focus timer is one of ${TIMERS.join(", ")} hours (0 = until you end it).`);
  if (people === "none") return { people: [], hours: 0 };
  const list = [...new Set(String(people ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (!list.length || list.length > MAX_PEOPLE || !list.every((l) => LOGIN.test(l))) throw new Error(`Focus takes 1 to ${MAX_PEOPLE} GitHub logins separated by commas, or none.`);
  if (known) {
    const k = new Set([...known].map(lc));
    const strangers = list.filter((l) => !k.has(lc(l)));
    if (strangers.length) throw new Error(`Not on the team list: ${strangers.join(", ")}. Only people with PRs in the watched repositories can be picked.`);
  }
  return { people: list, hours: h };
}

export function makeFocus(people, hours, nowMs = Date.now()) {
  if (!people?.length) return null;
  return { people: [...people], hours, since: new Date(nowMs).toISOString(), until: hours > 0 ? new Date(nowMs + hours * 3600_000).toISOString() : null };
}

// The focus after a change. Adding or removing people keeps the running focus: its start (so Do next picks made during it
// still count) and its timer, unless the timer itself was changed. Nobody left ends it.
export function nextFocus(was, people, hours, nowMs = Date.now()) {
  if (!people?.length) return null;
  const a = activeFocus(was, nowMs);
  if (!a) return makeFocus(people, hours, nowMs);
  const sameTimer = hours === (a.hours ?? (a.until ? null : 0));
  return { people: [...people], hours, since: a.since, until: sameTimer ? a.until ?? null : hours > 0 ? new Date(nowMs + hours * 3600_000).toISOString() : null };
}

// The focus in force now, or null (none set, nobody in it, or its timer ran out).
export function activeFocus(f, nowMs = Date.now()) {
  if (!f || !Array.isArray(f.people) || !f.people.length) return null;
  if (f.until && !(Date.parse(f.until) > nowMs)) return null;
  return f;
}

export const inFocus = (f, author) => !!f && f.people.some((p) => lc(p) === lc(author));

// Should this PR start now as far as the focus goes? pickedAt: when you picked it with Do next (ms or ISO), or null.
export function focusDecision({ focus, author, pickedAt = null, nowMs = Date.now() }) {
  const f = activeFocus(focus, nowMs);
  if (!f) return { ok: true, why: "" };
  if (inFocus(f, author)) return { ok: true, why: `in focus (${author})` };
  const at = typeof pickedAt === "number" ? pickedAt : Date.parse(pickedAt ?? "");
  if (Number.isFinite(at) && at >= Date.parse(f.since)) return { ok: true, why: "picked with Do next during the focus" };
  return { ok: false, why: `Paused: focus on ${names(f.people)}. Starts when the focus ends, or pick it with Do next.` };
}

export const names = (people) => people.length <= 2 ? people.join(" and ") : `${people.slice(0, -1).join(", ")} and ${people.at(-1)}`;

// ---- the Team view ------------------------------------------------------------------------------------------------------
// rows: one per open PR that asks for your review or that you reviewed, { repo, n, title, url, author, target, state, why }.
// state: "reviewing" (running now), "next" (picked with Do next), "needs" (waits for your review), "held" (the daily allowance
// holds it: builds go first), "paused" (focus pauses it), "author" (you reviewed this head; waits on the author),
// "approved" (you approved this head).
export const STATES = ["reviewing", "next", "needs", "held", "paused", "author", "approved"];
const PENDING = new Set(["reviewing", "next", "needs", "held", "paused"]);

export function teamView({ rows = [], focus = null, extraPeople = [], nowMs = Date.now() } = {}) {
  const f = activeFocus(focus, nowMs);
  const by = new Map();
  const person = (login) => { const k = lc(login); if (!by.has(k)) by.set(k, { login, prs: [] }); return by.get(k); };
  for (const r of rows) if (r?.author && STATES.includes(r.state)) person(r.author).prs.push({ repo: r.repo, n: r.n, title: String(r.title ?? ""), url: r.url ?? null, target: r.target ?? null, state: r.state, why: r.why ?? "" });
  for (const l of [...(f?.people ?? []), ...extraPeople]) if (LOGIN.test(l)) person(l);
  const order = (s) => STATES.indexOf(s);
  const people = [...by.values()].map((p) => {
    p.prs.sort((a, b) => order(a.state) - order(b.state) || b.n - a.n);
    const c = Object.fromEntries(STATES.map((s) => [s, p.prs.filter((x) => x.state === s).length]));
    return { ...p, focused: inFocus(f, p.login), counts: { ...c, pending: p.prs.filter((x) => PENDING.has(x.state)).length } };
  }).sort((a, b) => (b.focused - a.focused) || (b.counts.pending - a.counts.pending) || lc(a.login).localeCompare(lc(b.login)));
  return { focus: f ? { people: f.people, hours: f.hours ?? (f.until ? null : 0), since: f.since, until: f.until ?? null } : null, people, timers: TIMERS };
}

// One line for the Overview and the strip: "Focus: alice · 3 PRs; everyone else paused".
export function focusLine(team) {
  const f = team?.focus;
  if (!f) return "";
  const mine = (team.people ?? []).filter((p) => p.focused);
  const n = mine.reduce((s, p) => s + p.counts.pending, 0);
  return `Focus: ${names(f.people)} · ${n} PR${n === 1 ? "" : "s"}; everyone else paused`;
}

// ---- storage: one small file, written atomically (several processes read it) --------------------------------------------
export function readFocus(file) {
  try { const f = JSON.parse(readFileSync(file, "utf8")); return f && Array.isArray(f.people) ? f : null; } catch { return null; }
}
export function writeFocus(file, f) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(f ?? { people: [], since: new Date().toISOString(), until: null }, null, 1) + "\n");
  renameSync(tmp, file);
}
