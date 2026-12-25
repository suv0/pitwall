#!/usr/bin/env node
// A Pitwall brain for the starter reviewer (contract: ../docs/state-schema.md). It reads the reviewer's own files
// (state.json, reviewer.log, control.json, settings.json) and never calls GitHub, so --json is fast.
//
//   node reviewer/brain.mjs --json
//   node reviewer/brain.mjs pause|resume|stop reviews|all
//   node reviewer/brain.mjs review <PR number>          put this PR first on the next tick
//   node reviewer/brain.mjs review-stop <PR number>     end its running review, or skip it until its next push
//   node reviewer/brain.mjs review-unskip <PR number>   take a skip back (the Undo after Skip this version)
//   node reviewer/brain.mjs focus <login,login|none> <hours>  review only these people's PRs (0 h = until you end it)
//   node reviewer/brain.mjs set rule.reviewer.<key> <value>
//   node reviewer/brain.mjs defaults                         every setting back to its default (settings.json is copied first)
//
// Point Pitwall at it in config.json:  "brain": ["node", "/path/to/reviewer/brain.mjs"]
// Use the same --config / REVIEWER_CONFIG as the scheduled tick if your config is not next to tick.mjs.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { readCache } from "../core/meter.mjs";
import { loadRouteConfig } from '../core/config.mjs';
import { routingState, pacingState, runOutCards } from '../core/route.mjs';
import { seatState } from '../core/seat-state.mjs';
import { USAGE_CATALOG, isUsageKey, setUsageSetting, resetUsageSettings, usageValues } from "../core/usage-settings.mjs";
import { setRoleSetting, resetRoleSettings } from '../core/provider-settings.mjs';
import { limitCard } from "../core/ghlimit.mjs";
import { checkNeeds, checkValue, publicRow } from "../core/settings-rows.mjs";
import { names, nextFocus, parseFocusArgs, readFocus, teamView, writeFocus } from "../core/focus.mjs";
import { appendLog, killTree, loadConfig, now, paths, pidUp, readJson, readText, tailText, writeJsonAtomic } from "./common.mjs";

const cfg = loadConfig();
const P = paths(cfg);
const REST = process.argv.slice(2).filter((a, i, all) => a !== "--config" && all[i - 1] !== "--config" && !/^--config=/.test(a));
const [verb, arg, arg2, arg3] = REST;
const control = readJson(P.control, {});
const state = readJson(P.state, {});
const say = (ok, text) => { console.log(text); process.exit(ok ? 0 : 1); };
const saveControl = (c) => { mkdirSync(cfg.dataDir, { recursive: true }); writeJsonAtomic(P.control, c); };

// ---- the settings the panel can change (Settings page, "rules") ------------------------------------------------------
const CATALOG = [
  { key: "reviewer.post", confirm: { values: [true], title: "Post reviews to GitHub?", text: "The bot will post review verdicts on GitHub in your name." }, section: "Reviewer", label: "Post reviews to GitHub", help: "Off: each review is saved to a file and nothing is posted. On: it is posted as a plain comment (never an approval).", type: "bool", default: false },
  { key: "reviewer.statusComment", section: "Reviewer", label: "Status comment on each PR", type: "bool", default: false, showWhen: { key: "reviewer.post", is: ["true"] },
    confirm: { values: [true], title: "Comment on pull requests?", text: "The bot will keep one comment on each PR it reviews, in your name, saying where the review is." },
    on: "One comment on the PR says where its review is, edited in place.", off: "The PR shows only the finished review." },
  { key: "reviewer.startReaction", section: "Reviewer", label: "Eyes reaction when a review starts", type: "bool", default: false, showWhen: { key: "reviewer.post", is: ["true"] },
    confirm: { values: [true], title: "React on pull requests?", text: "The bot will add an eyes reaction, from your GitHub account, to each PR when its review starts." },
    on: "The PR gets an eyes reaction when its review starts.", off: "Nothing shows on the PR until the review is posted." },
  { key: "reviewer.docsFirst.repo", section: "Reviewer", label: "Docs repository that must merge first", help: "A review of a PR that waits for an open docs PR says so, and the PR is reviewed again once that docs PR is merged. Empty turns it off.", type: "text", textKind: "repo", placeholder: "owner/name", default: "" },
  { key: "reviewer.router", section: "Reviewer", label: "Let Pitwall pick the account and model", type: "bool", default: false,
    on: "Each review runs on the account and model with room, by its size.", off: "Reviews run on the models in the reviewer's config file.", help: "Accounts and providers come from core/route.config.json; without that file it uses your one Claude login. Turning it on also shows the usage settings." },
  { key: "reviewer.maxParallel", section: "Reviewer", label: "Reviews at once", help: "How many reviews may run side by side.", type: "num", default: 2, min: 1, max: 6 },
  { key: "reviewer.caps.quietDeadMinutes", section: "Reviewer", label: "Quiet minutes before a review counts as dead", help: "A running review with no heartbeat for this long is ended and retried.", type: "num", default: 10, min: 3, max: 120, unit: "min" },
  { key: "reviewer.caps.reReviewSettleMinutes", section: "Reviewer", label: "Re-review wait after a posted review", help: "A re-review starts only once the last review on that PR is this old, so a burst of pushes gets one review. A pick from the panel never waits. 0 = no wait.", type: "num", default: 20, min: 0, max: 240, unit: "min" },
  { key: "reviewer.triage.criticalMinLines", section: "Reviewer lanes", label: "Critical from this many lines", help: "A PR this big goes in the critical lane even without a risky path.", type: "num", default: 800, min: 50, max: 20000, unit: "lines" },
  { key: "reviewer.triage.hugeLines", section: "Reviewer lanes", label: "Huge from this many lines", help: "A PR this big is reviewed on its riskiest files only.", type: "num", default: 2000, min: 100, max: 100000, unit: "lines" },
  { key: "reviewer.codex.enabled", section: "Reviewer second look", label: "Codex second look", help: "A second model reads light and screens PRs while the Codex week is under the cap, and always reads critical ones.", type: "bool", default: false },
  { key: "reviewer.codex.weekCap", section: "Reviewer second look", label: "Codex weekly cap", help: "The only limit for light and screens PRs: no second look once the Codex week is this full.", type: "num", default: 60, min: 0, max: 100, unit: "%" },
  { key: "reviewer.prmap.enabled", section: "Reviewer PR map", label: "PR map from a cheap model", help: "A cheap model writes a short map of the diff in the background. Needs prmap.model and a key in the environment.", type: "bool", default: false },
  { key: "reviewer.prmap.weekCapUsd", section: "Reviewer PR map", label: "PR map weekly cap", help: "No new map once this much was spent in the last 7 days.", type: "num", default: 1, min: 0, max: 100, unit: "USD" },
];

const ROWS = CATALOG.filter((r) => r.key !== "reviewer.router" || !cfg.setupRoute);
function setRule(key, raw) {
  if (cfg.router && isUsageKey(key)) { try { const v = setUsageSetting(key, raw); appendLog(cfg, `panel: set ${String(key).replace(/^rule\./, "")} ${v}`); say(true, `${USAGE_CATALOG.find((r) => r.key === String(key).replace(/^rule\./, "")).label}: ${v}`); } catch (e) { say(false, e.message); } }
  const k = String(key).replace(/^rule\./, "");
  const r = ROWS.find((x) => x.key === k);
  if (!r) say(false, `${key} is not a setting of this brain`);
  let v;
  try { v = checkValue(r, raw, { whole: false }); checkNeeds(r, v, cfg); } catch (e) { say(false, e.message); }
  const saved = readJson(P.settings, {});
  let o = saved;
  const parts = k.replace(/^reviewer\./, "").split(".");
  parts.slice(0, -1).forEach((p) => { o = o[p] = typeof o[p] === "object" && o[p] ? o[p] : {}; });
  o[parts.at(-1)] = v;
  mkdirSync(cfg.dataDir, { recursive: true });
  writeJsonAtomic(P.settings, saved);
  appendLog(cfg, `panel: set ${k} ${v}`);
  say(true, k === "reviewer.post" ? (v ? "Reviews will be posted to GitHub as comments." : "Dry run: reviews are saved to files, nothing is posted.") : `${r.label}: ${v}`);
}

// "defaults": every setting back to its default. The saved changes are copied to settings.json.bak-<time> first,
// then only the keys of CATALOG are taken out of settings.json, so the file's other content stays. A value set in the
// config file itself is kept: the page then still shows it as changed.
function resetRules() {
  const saved = readJson(P.settings, {});
  const gone = cfg.router ? resetUsageSettings() : [];
  for (const r of ROWS) {
    const parts = r.key.replace(/^reviewer./, "").split(".");
    const holder = parts.slice(0, -1).reduce((o, p) => (o && typeof o[p] === "object" ? o[p] : null), saved);
    if (holder && parts.at(-1) in holder) { delete holder[parts.at(-1)]; gone.push(r.label); }
  }
  if (!gone.length) say(true, "Every reviewer setting is already at its default.");
  const back = P.settings + ".bak-" + new Date().toISOString().replace(/[-:]/g, "").slice(0, 13);
  if (existsSync(P.settings)) copyFileSync(P.settings, back);
  mkdirSync(cfg.dataDir, { recursive: true });
  writeJsonAtomic(P.settings, saved);
  appendLog(cfg, `panel: defaults (${gone.length} back to default, copy in ${back})`);
  say(true, `${gone.length} reviewer setting${gone.length === 1 ? "" : "s"} back to default: ${gone.join(", ")}.`);
}

// ---- verbs ---------------------------------------------------------------------------------------------------------------
if (verb && verb !== "--json") {
  if (verb === 'set' && String(arg).startsWith('route.')) {
    try { say(true, setRoleSetting(loadRouteConfig(), arg, arg2)); } catch (e) { say(false, e.message); }
  }
  if (verb === 'defaults') resetRoleSettings();
  if (["pause", "resume", "stop"].includes(verb)) {
    if (arg !== "reviews" && arg !== "all") say(false, `this brain has only the reviews part, not "${arg}"`);
    const c = { ...control, state: verb === "resume" ? "on" : verb === "pause" ? "paused" : "stopped", since: now() };
    if (verb === "stop") { c.stoppedAt = now(); for (const j of state.jobs ?? []) if (j.pid && pidUp(j.pid)) killTree(j.pid); }
    saveControl(c);
    appendLog(cfg, `panel: ${verb} reviews`);
    say(true, verb === "stop" ? "Reviewer stopped; running reviews were ended." : verb === "pause" ? "Reviewer paused: running reviews finish, nothing new starts." : "Reviewer is back on.");
  }
  if (verb === "review" || verb === "review-stop") {
    const stop = verb === "review-stop";
    const targets = new Set([
      ...(state.jobs ?? []).map(j => `${j.repo}#${j.number}@${j.head}`),
      ...(state.lastReport ?? []).filter(r => (r.ok || r.paused) && r.head).map(r => `${r.key}@${r.head}`), // a PR the focus pauses can still be picked
    ]);
    let target = arg;
    if (/^[1-9]\d{0,8}$/.test(arg) && cfg.repos.length === 1) {
      target = [...targets].find(x => x.startsWith(`${cfg.repos[0]}#${arg}@`)) ?? Number(arg);
    }
    if (!(typeof target === "number" && !stop) &&
        (!targets.has(target) || !cfg.repos.includes(target.split("#")[0]) || !/@[0-9a-f]{40}$/.test(target)))
      say(false, "Choose a current PR row with its repository and commit.");
    const key = stop ? "stopPr" : "reviewFirst";
    // reviewFirstAt: when each pick was made, so a pick made during a review focus can run past it (core/focus.mjs).
    saveControl({ ...control, [key]: [...new Set([target, ...(control[key] ?? [])])], ...(stop ? { unskip: (control.unskip ?? []).filter((x) => x !== target) } : { reviewFirstAt: { ...(control.reviewFirstAt ?? {}), [String(target)]: now() } }) });
    // A click always gets its answer at once: running, held by the daily allowance (and why), or put first.
    const pk = String(target).split("@")[0], held = state.paceHeld?.[pk];
    const runningNow = (state.jobs ?? []).some((j) => `${j.repo}#${j.number}` === pk);
    if (stop) say(true, `${pk}: stop or skip requested for this commit.`);
    if (runningNow) say(true, `${pk}: its review is already running.`);
    if (held && String(target).endsWith(`@${held.head}`)) say(true, `${pk}: put first, but held right now by the daily allowance (${String(held.why).replace(/^(pace brake|allowance): /, "")}). It starts on its own when the pace allows${(held.roomFor ?? []).length ? ", or press Run anyway on its row" : ""}. Nothing failed.`);
    say(true, `${pk}: put first. It starts at the next check if a slot and a provider are free.`);
  }
  // Undo a skip: the PR is queued again at its current commit. The skip comes off the list, and the commit goes on
  // control.unskip too, so a tick that read the skip before the undo (and recorded skipHead) clears it on its next run.
  if (verb === "review-unskip") {
    const stops = control.stopPr ?? [], st = readJson(P.state, {});
    const single = cfg.repos.length === 1 && /^[1-9]\d{0,8}$/.test(String(arg)) ? `${cfg.repos[0]}#${arg}` : null;
    const hit = (x) => String(x) === String(arg) || (single && (String(x) === String(arg) || String(x).startsWith(single + "@")));
    const recorded = Object.entries(st.prs ?? {}).filter(([k, v]) => v?.skipHead && (`${k}@${v.skipHead}` === String(arg) || k === single)).map(([k, v]) => `${k}@${v.skipHead}`);
    if (!stops.some(hit) && !recorded.length) say(false, "That PR is not skipped.");
    const pinned = stops.filter((x) => hit(x) && /@[0-9a-f]{40}$/.test(String(x))).map(String);
    saveControl({ ...control, stopPr: stops.filter((x) => !hit(x)), unskip: [...new Set([...(control.unskip ?? []), ...recorded, ...pinned])] });
    appendLog(cfg, `panel: review-unskip ${arg}`);
    say(true, `${String(recorded[0] ?? single ?? arg).split("@")[0]}: skip undone. It is queued again.`);
  }
  // Run anyway: let one held review skip the daily allowance, once, at this commit. Refused unless the allowance holds it
  // now and the router named a provider with room (the provider, if given, must be one of those). Usage limits still apply.
  if (verb === "run-anyway" || verb === "run-anyway-cancel") {
    if (arg !== "review") say(false, "This brain runs only reviews anyway. Builds you put first never wait for the pace.");
    let target = String(arg2 ?? "");
    if (/^[1-9]\d{0,8}$/.test(target) && cfg.repos.length === 1) { const h = state.paceHeld?.[`${cfg.repos[0]}#${target}`]; if (h?.head) target = `${cfg.repos[0]}#${target}@${h.head}`; }
    const m = /^([\w.-]+\/[\w.-]+)#([1-9]\d{0,8})@([0-9a-f]{40})$/.exec(target);
    if (!m || !cfg.repos.includes(m[1])) say(false, "Choose a held PR row with its repository and commit.");
    const key = `${m[1]}#${m[2]}`, name = `${m[1].split("/").pop()} #${m[2]}`;
    const list = (Array.isArray(control.runAnyway) ? control.runAnyway : []).filter((x) => x && Date.now() - Date.parse(x.at) < 24 * 3600_000);
    if (verb === "run-anyway-cancel") {
      if (!list.some((x) => x.target === target)) say(false, `${name}: Run anyway is not set for this commit.`);
      saveControl({ ...control, runAnyway: list.filter((x) => x.target !== target) });
      appendLog(cfg, `panel: run anyway cancelled for ${key}`);
      say(true, `${name}: Run anyway cancelled. It waits for the pace again.`);
    }
    if ((state.jobs ?? []).some((j) => `${j.repo}#${j.number}` === key)) say(false, `${name}: its review is already running.`);
    const held = state.paceHeld?.[key];
    if (!held || held.head !== m[3]) say(false, `${name} is not held by the daily allowance at this commit. Refresh and check its row.`);
    const room = Array.isArray(held.roomFor) ? held.roomFor : [];
    if (!room.length) say(false, `${name}: no provider has room for it now, so it would still wait. It starts on its own when one has room.`);
    if (arg3 && !room.some((r) => r.id === arg3)) say(false, `${name}: ${arg3} has no room for it now.`);
    saveControl({ ...control, runAnyway: [...list.filter((x) => x.target !== target), { kind: "review", target, ...(arg3 ? { provider: arg3 } : {}), at: now() }] });
    appendLog(cfg, `panel: run anyway ${key} at ${m[3].slice(0, 8)}${arg3 ? ` on ${arg3}` : ""}: skips the daily allowance once`);
    const on = arg3 ? ` on ${room.find((r) => r.id === arg3).label}` : "";
    say(true, `${name}: Run anyway set${on}. It skips the daily allowance once and starts at the reviewer's next check. Usage limits still apply.`);
  }
  if (verb === "focus") {
    // Only the team this reviewer may review (trustedAuthors) can be picked; the file is read by every tick.
    let f;
    try { f = parseFocusArgs(arg, arg2, cfg.trustedAuthors); } catch (e) { say(false, e.message); }
    const next = nextFocus(readFocus(P.focus), f.people, f.hours); // adding or removing people keeps its start and timer
    writeFocus(P.focus, next);
    appendLog(cfg, next ? `panel: focus on ${names(next.people)}${next.until ? ` until ${next.until}` : ""}` : "panel: focus ended");
    say(true, next ? `Focus on ${names(next.people)}${next.until ? ` for ${f.hours} h` : " until you end it"}. Other people's PRs wait; running reviews finish.` : "Focus ended. Every PR can be reviewed again.");
  }
  if (verb === "set") setRule(arg, arg2 ?? "");
  if (verb === "defaults") resetRules();
  if (verb === "meter") say(true, "This brain has no usage meters.");
  say(false, `${verb} is not supported by this brain`);
}

// ---- state ----------------------------------------------------------------------------------------------------------------
const min = (t) => (t ? Math.max(0, Math.round((Date.now() - Date.parse(t)) / 60_000)) : null);
const prUrl = (repo, n) => `https://github.com/${repo}/pull/${n}`;
const tailLines = (file, maxBytes = 65_536) => tailText(file, maxBytes).split(/\r?\n/).filter(Boolean);

function step(j) {
  for (const l of tailLines(j.log, 60_000).reverse()) {
    try {
      const m = JSON.parse(l);
      if (m.type !== "assistant") continue;
      for (const part of [...(m.message?.content ?? [])].reverse()) {
        if (part.type === "tool_use") return `${part.name}${part.input?.file_path ? `: ${String(part.input.file_path).split(/[\\/]/).pop()}` : ""}`;
        if (part.type === "text" && part.text?.trim()) return part.text.trim().replace(/\s+/g, " ").slice(0, 100);
      }
    } catch {}
  }
  return "starting";
}

const running = (state.jobs ?? []).filter((j) => j.pid && pidUp(j.pid));
const ctl = control.state ?? "on";
const checkedMin = min(state.checkedAt);
const history = state.history ?? [];

const logLines = tailLines(P.log, 256 * 1024);
const activity = logLines.map((l) => /^(\S+Z) (.*)$/.exec(l)).filter((m) => m && Date.parse(m[1]) > Date.now() - 2 * 864e5).map((m) => ({ t: m[1], src: "reviews", text: m[2].slice(0, 200) })).reverse();

const needsYou = Object.entries(state.alerts ?? {}).filter(([, a]) => Date.now() - Date.parse(a.at) < 2 * 864e5).map(([, a]) => ({ severity: "high", owner: "you", text: a.text, status: "The reviewer stopped on this and waits for a new push.", since: a.at }));
{ const card = limitCard(); if (card) needsYou.push(card); }
const pacingNow = cfg.router ? pacingState() : null; // the usage mode, pace and run-out warning (one read per state)
needsYou.push(...runOutCards(pacingNow, { memory: `${cfg.dataDir}/usage-card.json` }));
const seatsNow = cfg.router ? seatState() : { seats: [], cards: [] }; // paid seats: no meter, a rest state, an end-of-seat reminder
needsYou.push(...seatsNow.cards);
if (!cfg.repos.length || !cfg.trustedAuthors.length) needsYou.unshift({ severity: "high", owner: "you", text: `Set "repos" and "trustedAuthors" in ${cfg.configFile}.`, status: "The reviewer has nothing to watch yet." });
const unposted = !cfg.post ? history.filter((h) => !h.posted).length : 0;
if (unposted) needsYou.push({ severity: "low", owner: "you", text: `${unposted} review${unposted === 1 ? " is" : "s are"} saved and not posted (dry run).`, status: `Read them in ${cfg.runsDir}, then turn on Post reviews to GitHub in Settings if you like them.` });

const meterAccounts = () => {
  const u = readCache();
  if (!cfg.router || !u?.accounts) return undefined;
  const list = Object.entries(u.accounts).map(([key, a]) => ({
    key, dir: a.configDir, role: "reviewer", doingNow: running.filter((j) => j.account === key).map((j) => `${j.repo}#${j.number}`),
    fiveHour: a.error ? null : a.fiveHour ?? null, week: a.error ? null : a.week ?? null, fiveResets: a.fiveResets ?? null, weekResets: a.weekResets ?? null,
    readAt: a.readAt ?? u.at, ...(a.error ? { usageError: a.error, ...(a.loginExpired ? { login: "expired" } : {}) } : {}),
  }));
  return list.length ? list : undefined;
};
const accounts = meterAccounts();
// A Run anyway click still waiting for the tick: { at, provider? } for that exact commit.
function pendingAnyway(target) { const x = (Array.isArray(control.runAnyway) ? control.runAnyway : []).find((e) => e?.target === target && Date.now() - Date.parse(e.at) < 24 * 3600_000); return x ? { at: x.at, ...(x.provider ? { provider: x.provider } : {}) } : null; }
const queued = (state.lastReport ?? []).filter((r) => r.ok && !running.some((j) => prKeyOf(j) === r.key));
function prKeyOf(j) { return `${j.repo}#${j.number}`; }
// The Team view (core/focus.mjs): each trusted author with the PRs that wait on a review, what is running, and what waits
// on them. Built from the last tick, so it never calls GitHub.
function team() {
  const trusted = new Set(cfg.trustedAuthors.map((a) => String(a).toLowerCase()));
  const held = state.paceHeld ?? {}, picks = (control.reviewFirst ?? []).map(String);
  const verdictOf = (key) => history.find((h) => `${h.repo}#${h.number}` === key)?.verdict ?? "";
  const rows = [];
  for (const r of state.lastReport ?? []) {
    if (!r.key || !r.author || !trusted.has(String(r.author).toLowerCase())) continue;
    const [repo, n] = [r.key.split("#")[0], Number(r.key.split("#")[1])];
    const target = r.head ? `${r.key}@${r.head}` : null;
    const run = running.some((j) => prKeyOf(j) === r.key);
    const picked = picks.includes(String(target)) || (cfg.repos.length === 1 && picks.includes(String(n)));
    let st = null, why = r.wait ?? r.why ?? "";
    if (run) st = "reviewing";
    else if (r.paused === "focus") st = "paused"; // the focus wins: an unfocused PR never reaches the allowance
    else if (held[r.key]) { st = "held"; why = `Waiting for the pace: builds go first (${held[r.key].why})`; }
    else if (r.ok) st = picked ? "next" : "needs";
    else if (/^docs PR .* closed without merging/.test(r.why ?? "")) { st = "needs"; why = "Its docs PR was closed without merging: the review stays held until you decide."; }
    else if (/already reviewed/.test(r.why ?? "") && verdictOf(r.key) === "HOLD") { st = "author"; why = "Held until the docs PR it waits on merges; reviewed again by itself then."; }
    else if (/already reviewed/.test(r.why ?? "")) { const v = verdictOf(r.key); st = /APPROVE/i.test(v) ? "approved" : "author"; why = st === "approved" ? "You approved this push." : "You reviewed this push; waits for the author."; }
    else if (/skipped from the panel/.test(r.why ?? "")) { st = "author"; why = "Skipped until the author pushes again."; }
    else if (/runs failed|retry/.test(r.why ?? "")) st = "needs";
    else if (/^re-review waits/.test(r.why ?? "")) { st = "needs"; why = `New push: ${r.why}. Pick it to review now.`; }
    if (st) rows.push({ repo, n, title: r.title ?? "", url: prUrl(repo, n), author: r.author, target, state: st, why });
  }
  return teamView({ rows, focus: readFocus(P.focus), extraPeople: cfg.trustedAuthors });
}

const values = Object.fromEntries(CATALOG.map((r) => [r.key, r.key.replace(/^reviewer\./, "").split(".").reduce((o, p) => o?.[p], cfg)]).filter(([, v]) => v !== undefined));

const out = {
  ...(cfg.router ? { providerRouting: routingState({ usage: { ...readCache(), providerPauses: state.providerPauses } }) } : {}),
  ...(seatsNow.seats.length ? { seats: seatsNow.seats } : {}),
  control: { reviews: { state: ctl, since: control.since ?? null }, reviewFirst: (control.reviewFirst ?? []).filter(Number.isInteger) },
  reviews: {
    capacity: Date.parse(state.reviewCapacity?.until) > Date.now() ? state.reviewCapacity : null,
    headline: ctl !== "on" ? `Reviewer ${ctl}` : running.length ? `Reviewing ${running.length} PR${running.length === 1 ? "" : "s"}${queued.length ? ` · ${queued.length} waiting` : ""}` : queued.length ? `${queued.length} waiting to start` : "Nothing to review",
    checkedMin, held: 0,
    // Reviews the daily allowance holds (queued, never failed): docs/state-schema.md reviews.paceHeld.
    paceHeld: Object.entries(state.paceHeld ?? {}).filter(([, v]) => !v.until || Date.parse(v.until) > Date.now() - 15 * 60_000).map(([key, v]) => ({ repo: key.split("#")[0], n: Number(key.split("#")[1]), head: v.head ?? null, why: v.why, until: v.until ?? null,
      brakes: v.brakes ?? [], roomFor: v.roomFor ?? [], picked: !!v.picked, actions: (v.roomFor ?? []).length ? ["run-anyway"] : [], ...(pendingAnyway(`${key}@${v.head}`) ? { runAnyway: pendingAnyway(`${key}@${v.head}`) } : {}) })),
  },
  watcher: { prs: running.map((j) => ({ n: j.number, repo: j.repo, target: `${j.repo}#${j.number}@${j.head}`, title: j.title, status: "active", step: step(j), lane: j.lane, provider: j.provider ?? j.account ?? null, builder: j.builder ?? 'claude', model: j.model, ...(j.account ? { account: j.account } : {}), elapsed: min(j.startedAt), typical: j.minutes, over: (min(j.startedAt) ?? 0) > j.minutes, by: null, url: prUrl(j.repo, j.number) })) },
  upNext: { review: queued.slice(0, 8).map((r) => { const target = r.head ? `${r.key}@${r.head}` : null, ra = target ? pendingAnyway(target) : null;
    return { repo: r.key.split("#")[0], target, n: Number(String(r.key).split("#")[1]), title: r.title ?? "", author: r.author ?? null, why: r.wait ?? (ra ? "Run anyway is set: starts at the next check." : "Starts on the next tick."), stuck: false,
      ...(r.hold || ra ? { hold: { ...(r.hold ?? { reason: "pace" }), ...(ra ? { runAnyway: ra } : {}) } } : {}) }; }) },
  team: team(),
  health: [
    { name: "Reviewer tick", color: checkedMin == null ? "a" : checkedMin > 30 ? "r" : "g", text: checkedMin == null ? "no tick yet" : `${checkedMin} min ago` },
    { name: "Posting", color: cfg.post ? "g" : "a", text: cfg.post ? "on: comments are posted" : "dry run: nothing is posted" },
    { name: "Reviews started (24 h)", color: "g", text: `${(state.starts ?? []).filter((t) => Date.now() - Date.parse(t) < 864e5).length} of ${cfg.caps.startsPer24h}` },
  ],
  needsYou,
  ...(accounts ? { accounts } : {}),
  rules: { reset: true, catalog: [...ROWS.map((r) => publicRow(r, cfg)), ...(cfg.router ? USAGE_CATALOG : [])], values: { ...values, ...(cfg.router ? usageValues() : {}) } },
  ...(cfg.router ? { pacing: pacingNow } : {}),
  settings: {},
  extra: {
    verdicts: history.map((h) => ({ t: h.at, repo: h.repo, n: h.number, verdict: h.verdict, posted: h.posted === true, event: h.posted ? "COMMENT" : "SAVED" })),
    activity,
  },
};
console.log(JSON.stringify(out));
