// The jam alarm: a PR that shows the same state for hours is jammed, and somebody has to look at it. Pure functions, no
// files and no GitHub; tick.mjs, brain.mjs and never-stuck.selftest.mjs use them. Settings: "stuck" in the config.
import { shapePlain } from "../core/plain.mjs";
const H = 3600_000, DAY = 24 * H;

// What each wait line of tick.mjs means for the alarm. First match wins. The selftest reads every wait line out of
// tick.mjs and fails on one that is not listed here, so a new line can't be chased (or forgotten) by accident.
//   none     nothing to wait for, or a draft        owner    an approval, or your own decision: never chased
//   machine  the schedule: soon over by itself      people   a reviewer, a label or another PR
//   broken   CI or GitHub does not work: a card, but no job, because an agent can't repair it from a PR
//   running  CI works on it: a card after a day     stuck    no rule of the scheduler moves it
const KINDS = [
  ["none", /^nothing to do|^draft|^folded into PR/],
  ["owner", /^waits for an approval|waits for a fresh approval|waits for you\b|^stacked PR: merging is off|^stacked PR is held on this commit/],
  ["broken", /^the CI trigger|CI server may be down|^stuck CI re-trigger failed|check\(s\) failed within seconds|^no checks reported|^GitHub did not answer|^could not check on GitHub|^fold submitted/],
  ["running", /check\(s\) still running|^stacked PR: waits for every check|^no checks yet|^CI triggered|^stuck checks /],
  ["machine", /^would |^retry back-off|the builder is paused|^took |^a stacked PR was folded in: its commits are checked|\(docs first\) to merge into /],
  ["people", /^a reviewer asked for changes|^stacked PR: a reviewer asked|^Blocked label|^held: |^stacked PR: folding is off|^red checks come from|^waits for PR \d/],
  ["stuck", /^fix tried|already tried on this commit|fix rounds in 24 h|review threads |review thread\(s\)|^GitHub has not cleared|^GitHub refused the merge|^stacked PR: base branch|^stacked PR: merge conflict|^fold refused|^taking /],
];
export function kindOfWait(p, need) {
  if (need) return "queue"; // a job is due and waits its turn
  if (p.choice || p.on?.kind === "approval") return "owner";
  return KINDS.find(([, re]) => re.test(String(p.wait ?? "nothing to do")))?.[0] ?? "unknown";
}

// Same commit, same kind, same words (numbers aside) = no progress. The first reading starts from the last thing handled.
export function trackJam(p, head, need, now = Date.now()) {
  const kind = kindOfWait(p, need), words = ["stuck", "people"].includes(kind) ? String(p.wait).replace(/\d+/g, "N").slice(0, 80) : "";
  const sig = [head ?? "", kind, words].join("|");
  if (p.jam?.sig === sig) return p.jam;
  if (p.jam?.before?.sig === sig) return (p.jam = p.jam.before); // GitHub answers again and nothing changed: the clock went on
  const last = Date.parse(p.handledAt ?? p.openedAt ?? "") || now, unread = /^GitHub did not answer|^could not check on GitHub/.test(String(p.wait)) && !need;
  p.jam = { sig, kind, since: new Date(p.jam ? now : Math.min(last, now)).toISOString(), ...(unread && p.jam ? { before: p.jam } : {}) };
  return p.jam;
}
export const jamHoursOf = (p, now = Date.now()) => (p.jam ? (now - Date.parse(p.jam.since)) / H : 0);
export function jammed(p, { hours = 2, peopleHours = 24, now = Date.now() } = {}) {
  const h = jamHoursOf(p, now), k = p.jam?.kind;
  return ["queue", "stuck", "broken"].includes(k) ? h >= hours : ["people", "running"].includes(k) ? h >= Math.max(peopleHours, hours) : false;
}
// May an unstick job start: once per jam, perPr a day on one PR, perDay a day in all, and not while it waits for a PR that
// the last one named (that PR has its own alarm).
export function mayUnstick(p, prs, { hours = 2, peopleHours = 24, perPr = 2, perDay = 6, now = Date.now() } = {}) {
  if (p.waitsOn || !["stuck", "people"].includes(p.jam?.kind) || !jammed(p, { hours, peopleHours, now })) return false;
  const recent = (x) => (x.unstuck ?? []).filter((u) => now - Date.parse(u.at) < DAY).length;
  if ((p.unstuck ?? []).some((u) => u.sig === p.jam.sig) || recent(p) >= perPr) return false;
  return Object.values(prs).reduce((n, x) => n + recent(x), 0) < perDay;
}

// The options an agent left, cleaned for the card. Fewer than two is no choice.
export function choiceFrom(result, head, at = new Date().toISOString()) {
  const t = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const all = (Array.isArray(result?.options) ? result.options : [])
    .map((o, i) => ({ i, title: t(o?.title, 60), what: t(o?.what, 300), risk: t(o?.risk, 200) })).filter((o) => o.title && o.what).slice(0, 4);
  if (all.length < 2) return null;
  const at0 = all.findIndex((o) => o.i === result.pick), pick = at0 < 0 ? null : at0; // the pick follows its option; one that was dropped leaves none
  const said = shapePlain(result?.plain, (Array.isArray(result?.options) ? result.options : []).length);
  return { head, at, question: t(result.question || result.note, 300), options: all.map(({ i, ...o }) => o), pick, ...(said ? { plain: { ...said, options: all.map((o) => said.options[o.i]), pick } } : {}) };
}
// Your pick for the options on the card now, or null: none made, made for older options, or already carried out.
export function pickedOption(p, pick) {
  if (!p?.choice || !pick?.at || pick.of !== p.choice.at || pick.at === p.choiceDone) return null;
  const o = p.choice.options[pick.i];
  return o ? { at: pick.at, question: p.choice.question, ...o } : null;
}
