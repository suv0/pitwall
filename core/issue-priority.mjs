// Issue priority and deadlines (2.31): one order for the builder, one set of warnings for the panel. Pure: no GitHub,
// no files, no clock of its own. core/issue-priority-gh.mjs reads and writes GitHub; any brain may copy both files.
//
// A priority is urgent, high, normal or low; a deadline is a plain YYYY-MM-DD day. Both live on the GitHub issue:
// - GitHub's own issue fields (a single-select "Priority" and a date field) when the organization has them;
// - else a priority label and a line "Deadline: YYYY-MM-DD" in the issue text, which work on every repository.
// A field wins over a label or a line. Nothing here ever raises a priority by itself: a near deadline changes the order
// and the warnings, never the issue.
export const LEVELS = ["urgent", "high", "normal", "low"];
export const DEFAULTS = {
  source: "auto", // auto: fields where they exist, else labels and the line. labels: never use fields. off: old order.
  priorityField: "Priority",
  dateFields: ["Target date", "Due date", "Deadline"], // the first one the organization has
  labels: { urgent: ["urgent", "priority: urgent", "priority/urgent", "p0"], high: ["high", "priority: high", "priority/high", "p1"],
    normal: ["normal", "mid", "medium", "priority: medium", "priority/medium", "p2"], low: ["low", "priority: low", "priority/low", "p3"] },
  dueSoonDays: 3, // "due soon": it moves up in the order and the first warning shows
  urgentBeforeFixes: true, // an urgent (or Do next) build starts before fixes on other open PRs; merges still go first
};
export const settingsFrom = (s) => {
  const v = s && typeof s === "object" ? s : {}, days = Number(v.dueSoonDays ?? DEFAULTS.dueSoonDays);
  return { ...DEFAULTS, ...v, source: ["auto", "labels", "off"].includes(v.source) ? v.source : "auto",
    labels: { ...DEFAULTS.labels, ...(v.labels ?? {}) }, dueSoonDays: Number.isInteger(days) && days >= 1 && days <= 30 ? days : DEFAULTS.dueSoonDays,
    urgentBeforeFixes: v.urgentBeforeFixes !== false };
};

const lc = (s) => String(s ?? "").trim().toLowerCase();
const OPTION = { urgent: ["urgent", "critical", "p0"], high: ["high", "p1"], normal: ["medium", "normal", "mid", "p2"], low: ["low", "p3"] };
export const levelOfOption = (name) => LEVELS.find((l) => OPTION[l].includes(lc(name))) ?? null;
// With two priority labels on one issue, the higher one counts.
export const levelOfLabels = (labels, s = DEFAULTS) => { const have = new Set((labels ?? []).map(lc)); return LEVELS.find((l) => (s.labels[l] ?? []).some((x) => have.has(lc(x)))) ?? null; };

// ---- days ----
export function validDay(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d ?? "")); if (!m) return false;
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return +m[1] >= 2000 && t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3];
}
// The calendar day it is for the owner, not in UTC: a deadline on the 17th ends when the owner's 17th ends.
export const dayIn = (now = new Date(), timeZone) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(new Date(now));
export const daysLeft = (due, today) => (validDay(due) && validDay(today) ? Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000) : null);
export const dayText = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
// overdue, today, tomorrow, soon, or null (no deadline, or still far away).
export function stageOf(due, today, soon = DEFAULTS.dueSoonDays) {
  const n = daysLeft(due, today);
  return n == null || n > Math.max(soon, 1) ? null : n < 0 ? "overdue" : n === 0 ? "today" : n === 1 ? "tomorrow" : "soon";
}
export function dueText(due, today) {
  const n = daysLeft(due, today); if (n == null) return "";
  return n < 0 ? `overdue since ${dayText(due)}` : n === 0 ? "due today" : n === 1 ? "due tomorrow" : `due in ${n} days (${dayText(due)})`;
}
// The deadline line in an issue's text. Quoted text and code don't count. { due } or { bad } when a line is there but its date can't be read.
const LINE = /^[ \t]*(?:[-*+][ \t]+)?[*_]{0,2}(?:deadline|due date|target date)[*_]{0,2}[ \t]*:[*_]{0,2}[ \t]*(.*?)[ \t]*$/i;
function eachLine(body, fn) {
  let fence = false;
  return String(body ?? "").split(/\r?\n/).map((l) => { if (/^[ \t]*(```|~~~)/.test(l)) { fence = !fence; return l; } return fence || /^[ \t]*>/.test(l) ? l : fn(l); });
}
export function deadlineLine(body) {
  let out = {};
  eachLine(body, (l) => { const m = LINE.exec(l); if (m && out.due == null && out.bad == null) { const v = m[1].replace(/[*_`.]+$/g, "").trim(); if (validDay(v)) out = { due: v }; else if (v) out = { bad: v.slice(0, 40) }; } return l; });
  return out;
}
// The issue text with its deadline line set, changed or (due null) taken out. Everything else stays as it was.
export function withDeadline(body, due) {
  const eol = /\r\n/.test(body ?? "") ? "\r\n" : "\n"; let done = false;
  const lines = eachLine(body, (l) => { if (!LINE.test(l)) return l; if (done || !due) return null; done = true; return `Deadline: ${due}`; }).filter((l) => l !== null);
  const text = lines.join(eol);
  return !due || done ? text : text.trim() ? `${text.replace(/\s+$/, "")}${eol}${eol}Deadline: ${due}${eol}` : `Deadline: ${due}${eol}`;
}

// What an issue says: { priority, due, badDue, from: { priority: field|label|null, due: field|line|null } }.
// `fields`: [{ name, option }] and [{ name, date }] as GitHub returned them.
export function readPriority({ fields = [], labels = [], body = "" }, settings) {
  const s = settingsFrom(settings), use = s.source === "auto";
  const pf = use ? fields.find((f) => lc(f.name) === lc(s.priorityField) && f.option) : null;
  const df = use ? s.dateFields.map((n) => fields.find((f) => lc(f.name) === lc(n) && validDay(f.date))).find(Boolean) : null;
  const byField = levelOfOption(pf?.option), byLabel = byField ? null : levelOfLabels(labels, s), line = df ? {} : deadlineLine(body);
  return { priority: byField ?? byLabel ?? "normal", due: df?.date ?? line.due ?? null, ...(line.bad ? { badDue: line.bad } : {}),
    from: { priority: byField ? "field" : byLabel ? "label" : null, due: df ? "field" : line.due ? "line" : null } };
}

// ---- the order ----
// 0 Do next, 1 urgent, 2 overdue or due soon, 3 high, 4 normal, 5 low.
export function tierOf(item, { pins = [], today, soon = DEFAULTS.dueSoonDays } = {}) {
  if (pins.map(Number).includes(Number(item.n))) return 0;
  const p = item.priority ?? "normal";
  return p === "urgent" ? 1 : stageOf(item.due, today, soon) ? 2 : p === "high" ? 3 : p === "low" ? 5 : 4;
}
export function compareIssues(ctx) {
  const pins = (ctx.pins ?? []).map(Number), far = "9999-99-99";
  return (a, b) => {
    const ta = tierOf(a, ctx), tb = tierOf(b, ctx);
    if (ta !== tb) return ta - tb;
    if (ta === 0) return pins.indexOf(Number(a.n)) - pins.indexOf(Number(b.n));
    // Two urgent or two near-deadline issues: the earlier deadline first. Everywhere else the oldest first.
    if (ta <= 2 && (a.due ?? far) !== (b.due ?? far)) return (a.due ?? far) < (b.due ?? far) ? -1 : 1;
    const ca = Date.parse(a.createdAt ?? "") || 0, cb = Date.parse(b.createdAt ?? "") || 0;
    return (ca && cb && ca !== cb ? ca - cb : 0) || Number(a.n) - Number(b.n);
  };
}
// One number for all the builder's work, so the starter and the panel can't disagree. Lower goes first: merges, then
// Do next and urgent (a PR of that issue before a new build), then fixes on open PRs, then the other builds.
// waiting: how many open PRs wait on this one. It goes after Do next and urgent work, before every other job.
// unstick: a job for a jammed PR. It goes before new builds, Do next ones too: it is capped per day, and a long row of
// queued builds would otherwise hold it for hours.
export function workKey(kind, tier, { urgentBeforeFixes = true, waiting = 0, unstick = false } = {}) {
  if (["merge", "fold"].includes(kind)) return 0;
  if (unstick) return 10.5;
  const build = kind === "build";
  if (waiting > 0 && !build && tier > 1) return 22 - Math.min(waiting, 50) / 100;
  return urgentBeforeFixes && tier <= 1 ? 10 + tier * 2 + (build ? 1 : 0) : (build ? 40 : 20) + tier;
}
export function whyNext(item, ctx) {
  const t = tierOf(item, ctx), due = item.due ? dueText(item.due, ctx.today) : "";
  return t === 0 ? "You put it first with Do next." : t === 1 ? `Urgent${due ? `, ${due}` : ""}.` : t === 2 ? `${due[0].toUpperCase()}${due.slice(1)}.`
    : `${{ 3: "High", 4: "Normal", 5: "Low" }[t]} priority${due ? `, ${due}` : ""}, oldest first.`;
}

// ---- the warnings ----
// One card per issue: the deadline stage, or an urgent issue that is held or that nobody works on. The card keeps its
// key for as long as it is needed, so it is one card that changes, never a new one each day. `fix` changes only with
// the stage, which is what a notifier should compare.
// item: { repo, n, title, url, priority, due, badDue, mine, who: ["name"], held: "why" | null, working: "who or what" | null, queued: "its place" | null, canQueue }
export function warningCards(items, { today, soon = DEFAULTS.dueSoonDays, builder = "on", name = (i) => `Issue ${i.n}`, args = (i) => [String(i.n)] } = {}) {
  const out = [];
  for (const i of items) {
    const stage = stageOf(i.due, today, soon), urgent = i.priority === "urgent";
    const idle = !i.working && (!i.queued || builder !== "on"), alone = urgent && (!!i.held || idle);
    if (!stage && !alone && !i.badDue) continue;
    const label = name(i), people = (i.who ?? []).join(" and ");
    const when = stage ? dueText(i.due, today) : "";
    const lead = [urgent ? "urgent" : "", when || (urgent && i.due ? dueText(i.due, today) : "")].filter(Boolean).join(", ");
    const state = i.working ? `${i.working}.${i.held ? ` Held: ${i.held}.` : ""}` : i.held ? `Held: ${i.held}.`
      : !i.mine ? (people ? `${people} has it, with no open PR yet.` : "Nobody is assigned.")
      : builder !== "on" ? `Nobody is working on it: the builder is ${builder}.` : i.queued ? `${i.queued}.` : "Nobody is working on it.";
    const bad = i.badDue ? `Its deadline line can't be read ("${i.badDue}"). Write it as Deadline: YYYY-MM-DD.` : "";
    // "high" turns the tray red, so it is only for your own issues. Another person's is "waiting" on them (2.33): it sits in the
    // quiet fold, never in Needs you.
    const severity = !i.mine ? "medium" : ["overdue", "today"].includes(stage) || alone || (stage === "tomorrow" && idle) ? "high" : "medium";
    out.push({ key: `issue-due:${i.repo}#${i.n}`, severity, owner: i.mine ? "you" : "waiting", ...(i.mine ? {} : { waitingOn: people || "nobody (unassigned)" }), text: `${label}${lead ? ` (${lead})` : ""}: ${i.title}`,
      fix: `${label}: ${[stage ? `${stage === "soon" ? `due on ${dayText(i.due)}` : stage === "overdue" ? `overdue since ${dayText(i.due)}` : `due ${stage}, ${dayText(i.due)}`}` : "", alone ? "urgent and waiting" : "", bad ? "deadline not readable" : ""].filter(Boolean).join("; ")}.`,
      status: [state, bad].filter(Boolean).join(" "), stage: stage ?? null, due: i.due ?? null,
      actions: [{ label: "Open issue", url: i.url }, ...(i.canQueue && i.mine && !i.held && !i.working ? [{ label: "Do next", verb: "build", args: args(i) }] : []), { label: "Priority and date", go: "builder", filter: "priority" }],
      ...(i.mine ? {} : { noHandoff: true }) });
  }
  const rank = { overdue: 0, today: 1, tomorrow: 2, soon: 3 };
  return out.sort((a, b) => (a.severity === "high" ? 0 : 1) - (b.severity === "high" ? 0 : 1) || (rank[a.stage] ?? 4) - (rank[b.stage] ?? 4));
}

// ---- the panel's two verbs: priority <owner/repo#n> <level>, due <owner/repo#n> <YYYY-MM-DD|none> ----
// What the state carries: the issues that say something (a priority, a deadline). Every other issue is normal with no date.
export const worthSending = (i) => i.priority !== "normal" || !!i.due || !!i.badDue;
export const TARGET = /^([A-Za-z0-9][\w.-]{0,38}\/[\w.-]{1,100})#([1-9]\d{0,8})$/;
export function parseSet(verb, target, value) {
  const m = TARGET.exec(String(target ?? ""));
  if (!m) throw Error("Name the issue as owner/repo#number.");
  if (verb === "priority") { if (!LEVELS.includes(value)) throw Error(`Priority is one of ${LEVELS.join(", ")}.`); }
  else if (verb === "due") { if (value !== "none" && !validDay(value)) throw Error("The deadline is a real day as YYYY-MM-DD, or none."); }
  else throw Error(`${verb} is not a priority verb.`);
  return { repo: m[1], n: Number(m[2]), value: verb === "due" && value === "none" ? null : value };
}
