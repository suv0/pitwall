#!/usr/bin/env node
// A Pitwall brain for the issue builder (contract: ../docs/state-schema.md). It reads the builder's own files
// (state.json, builder.log, control.json) and never calls GitHub, so --json is fast.
//
//   node builder/brain.mjs --json
//   node builder/brain.mjs pause|resume|stop builder|all
//   node builder/brain.mjs build <issue number>
//   node builder/brain.mjs note <text>      steering note for the running job (it reads steer.md between steps)
//   node builder/brain.mjs set rule.builder.<key> <value>     the caps on the Settings page (see CATALOG)
//   node builder/brain.mjs hold-merge|hold-keep <PR>           the buttons of a held-merge card (Merge and track / Hold)
//   node builder/brain.mjs jam-pick <PR> <option>              a button of a jammed PR's card (options count from 0)
//   node builder/brain.mjs decide <issue> <option> <brief id>   a decision brief's button (decide-all n:i:id,..., decide-list, decide-drop <issue>)
//   node builder/brain.mjs defaults                           every cap back to its default (settings.json is copied first)
//
// Point Pitwall at it in config.json:  "brain": ["node", "/path/to/builder/brain.mjs"]
// Use the same --config / BUILDER_CONFIG as the scheduled tick if your config is not next to tick.mjs.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { readCache } from "../core/meter.mjs";
import { loadRouteConfig } from '../core/config.mjs';
import { routingState, pacingState, runOutCards } from '../core/route.mjs';
import { seatState } from '../core/seat-state.mjs';
import { USAGE_CATALOG, isUsageKey, setUsageSetting, resetUsageSettings, usageValues } from "../core/usage-settings.mjs";
import { annotate as selfHealCards, readState as selfHealState, settingsFrom as selfHealSettings } from "../core/self-heal.mjs";
import { gapOf } from "./work-source.mjs";
import { projectView, projectSetupView, projectMove, refreshProject, discoverProjects, selectProject, scheduleProjectTodo } from "./board.mjs";
import { setRoleSetting, resetRoleSettings } from '../core/provider-settings.mjs';
import { ciRows, commandText } from "../core/citrigger.mjs";
import { checkNeeds, checkValue, publicRow } from "../core/settings-rows.mjs";
import { execFileSync } from "node:child_process";
import { cutLine } from "../core/activity-line.mjs";
import { compareIssues, dayIn, parseSet, stageOf, tierOf, warningCards, whyNext, worthSending } from "../core/issue-priority.mjs";
import { writePriority } from "../core/issue-priority-gh.mjs";
import { limitCard } from "../core/ghlimit.mjs";
import { jamHoursOf, jammed, mayUnstick, pickedOption } from "./jam.mjs";
import { briefFor, briefsCanRun, decidedFor, decisionsOn, dropSent, enqueue, kickSender, sentView } from "./decisions.mjs";
import { appendLog, clearRisky, killTree, loadConfig, loadState, now, paths, pidUp, readJson, tailText, writeJsonAtomic } from "./common.mjs";

const cfg = loadConfig();
function builderRouting(usage) {
  const info = routingState({usage});
  if (cfg.setupRoute && info.roles) info.roles = {builder:info.roles.builder};
  return info;
}
const P = paths(cfg);
// --config, --repo and --assignee take a value: drop both the flag and its value (or the --flag=value form).
const REST = process.argv.slice(2).filter((a, i, all) => !/^--(config|repo|assignee)(=|$)/.test(a) && !/^--(config|repo|assignee)$/.test(all[i - 1] ?? ""));
const [verb, arg, arg2] = REST;
const control = readJson(P.control, {});
const state = loadState(cfg); // {} when state.json belongs to another repo
const say = (ok, text) => { console.log(text); process.exit(ok ? 0 : 1); };
const saveControl = (c) => { mkdirSync(cfg.dataDir, { recursive: true }); writeJsonAtomic(P.control, c); };

// ---- the settings the panel can change (Settings page, "rules") ------------------------------------------------------
// The caps and switches of the config. A row with `needs` can be turned on only when that part of the config file is
// there: commands, clones and projects are never set from the panel. A change is saved in <dataDir>/settings.json, which loadConfig merges over the file,
// so it applies from the next tick.
// When CI didn't run (core/citrigger.mjs ciRows): the method is a dropdown, and each method's own box shows under it
// (showWhen). The command is readOnly: set in the config file only; setRule refuses it, and so does the panel server.
const CI_KEY = "builder.ci.trigger.method";
const CI_ROWS = ciRows({ section: "CI that didn't run", keys: { method: CI_KEY, comment: "builder.ci.trigger.comment", workflow: "builder.ci.trigger.workflow", url: "builder.ci.trigger.url", command: "builder.ci.trigger.command", wait: "builder.ci.trigger.waitMinutes" },
  setIn: "the builder's config file, ci.trigger.command, for example [\"node\", \"start-ci.mjs\", \"{pr}\"]" });
const FILE = "in the builder's config file first";
const CATALOG = [
  { key: "builder.selfHeal.on", section: "Self-heal", label: "Pitwall fixes its own problems", help: "A failure in Pitwall's own scripts gets one background fix job with the agent command from the config file, instead of a card for you. The command is set only in the builder's config file (selfHeal.command).", type: "bool", default: false,
    needs: (c) => (c.selfHealConfigured ? null : `an agent command (selfHeal.command) ${FILE}`),
    confirm: { values: [true], title: "Let an agent fix Pitwall itself?", text: "When one of Pitwall's own scripts fails, the agent command from your config file runs on this PC and may change Pitwall's code." } },
  { key: "builder.workFrom", section: "Priorities and deadlines", label: "Where new builds come from", help: "With My Notion requests, a new build starts only for an issue of your Notion requests, the coming release first, or one you put first with Do next. Fixes and merges of open PRs always go on.", type: "choice", default: "issues",
    choices: ["issues", "notion", "project"], choiceLabels: { issues: "Any issue assigned to me", notion: "My Notion requests", project: "My GitHub Project" } },
  { key: "builder.priority.urgentBeforeFixes", section: "Priorities and deadlines", label: "Urgent and Do next builds go before routine PR fixes", help: "Approved merges always go first. Off puts every PR fix before any new build.", type: "bool", default: true },
  { key: "builder.priority.askedFixesFirst", section: "Priorities and deadlines", label: "Fixes a reviewer asked for go before new builds", help: "A fix for a person's new review or change request goes before Do next and urgent builds. Merges and the PRs of Do next issues still go first.", type: "bool", default: true },
  { key: "builder.priority.dueSoonDays", section: "Priorities and deadlines", label: "Days before a deadline to warn and move it up", help: "The first warning shows this many days before. It is raised again 1 day before, on the day and when overdue.", type: "num", default: 3, min: 1, max: 30, unit: "days" },
  { key: "builder.caps.jobMinutes.build", section: "Builder time limits", label: "Time cap for a build", help: "A build job is stopped after this long.", type: "num", default: 90, min: 5, max: 600, unit: "min" },
  { key: "builder.caps.jobMinutes.fix", section: "Builder time limits", label: "Time cap for a fix", help: "A fix job is stopped after this long.", type: "num", default: 45, min: 5, max: 600, unit: "min" },
  { key: "builder.caps.fixRoundsPer24h", section: "Builder caps", label: "Fix rounds per PR in 24 hours", help: "After this many fix rounds on one PR in a day, it waits for a person.", type: "num", default: 3, min: 1, max: 20, unit: "rounds" },
  { key: "builder.caps.fixRoundsCeiling24h", section: "Builder caps", label: "Fix rounds per PR in 24 hours, new reviews included", help: "A person's review on the newest commit earns a fix round even after the daily cap; past this many rounds in a day even those wait for you.", type: "num", default: 8, min: 1, max: 30, unit: "rounds" },
  { key: "builder.caps.unfinishedFixRetries24h", section: "Builder caps", label: "Retries of a fix that did not finish", help: "A fix that was stopped, failed or ran out of time while a review still asks for changes is tried again after 30, 60, then 120 minutes, at most this many times a day and within Tries before it waits. 0 turns it off.", type: "num", default: 2, min: 0, max: 10, unit: "retries" },
  { key: "builder.caps.startsPer24h", section: "Builder caps", label: "Job starts in 24 hours", help: "No new job starts once this many started in the last 24 hours.", type: "num", default: 20, min: 1, max: 200, unit: "jobs" },
  { key: "builder.caps.triesPerHead", section: "Builder caps", label: "Tries before it waits", help: "Tries per PR commit (and per issue update) before the builder waits for something new.", type: "num", default: 2, min: 1, max: 10, unit: "tries" },
  { key: "builder.stuck.hours", section: "PRs that stop moving", label: "Hours without progress before the alarm", help: "A PR that shows the same state this long is jammed: a queued fix moves up, and a PR no rule can move gets a card, or a job when Unstick jobs is on. A PR that waits on people, on another PR or on running CI gets a day first. Approvals are never chased.", type: "num", default: 2, min: 1, max: 168, unit: "hours" },
  { key: "builder.stuck.unstick", section: "PRs that stop moving", label: "Unstick jobs", type: "bool", default: false,
    confirm: { values: [true], title: "Start jobs for stuck pull requests?", text: "The builder will start jobs nobody asked for on pull requests that stopped moving. They read other people's comments and can run commands in the builder's clone." },
    on: "A job looks into a PR that stopped moving, and fixes it or gives you options.", off: "A PR no rule can move only gets a card.", help: "Only your own PRs and those of trusted authors. It uses your provider's usage." },
  { key: "builder.fix.adoptOwnPrs", section: "PRs that stop moving", label: "Look after PRs I opened by hand", type: "bool", default: false,
    confirm: { values: [true], title: "Let the builder work on your own PRs?", text: "The builder will watch every open, ready PR you opened yourself in this repository, and push fixes to their branches when a review or a check asks for one." },
    on: "Your own open PRs get the same fixes as the builder's.", off: "The builder touches only the PRs it opened.", help: "Drafts are left alone." },
  { key: "builder.stuck.perDay", section: "PRs that stop moving", label: "Unstick jobs in 24 hours", help: "How many jobs may look into jammed PRs in a day, over all PRs. Used only while Unstick jobs is on.", type: "num", default: 6, min: 1, max: 50, unit: "jobs" },
  ...CI_ROWS,
  { key: "builder.merge.enabled", section: "Merging", label: "Merge approved PRs", type: "bool", default: false, needs: (c) => c.mergeNeeds,
    confirm: { values: [true], title: "Merge pull requests without you?", text: "The builder will merge pull requests that are approved, green and without an open thread, by itself." },
    on: "An approved, green PR with no open thread is merged at the next check.", off: "Approved PRs wait for you to merge them.", help: "GitHub's own branch rules still apply. A repository whose name says it holds docs can only be switched on in the builder's config file." },
  { key: "builder.merge.method", section: "Merging", label: "How PRs are merged", help: "GitHub must allow the method in this repository.", type: "choice", default: "squash", choices: ["squash", "merge", "rebase"], choiceLabels: { squash: "Squash", merge: "Merge commit", rebase: "Rebase" }, showWhen: { key: "builder.merge.enabled", is: ["true"] } },
  { key: "builder.docsFirst.repo", section: "Merging", label: "Docs repository that must merge first", help: "A PR whose text says it waits for a docs PR is not merged until that docs PR is merged there. Only holds merges back; it never merges anything in the docs repository. Empty turns it off.", type: "text", textKind: "repo", placeholder: "owner/name", default: "" },
  { key: "builder.merge.foldStacked", section: "Merging", label: "Fold stacked PRs into their base", help: "Squash a green, clean stacked PR into its open base PR, then ask the base PR's human reviewers to look again. Used only while Merge approved PRs is on.", type: "bool", default: true },
  { key: "builder.merge.whilePaused", section: "Merging", label: "Keep merging while paused", help: "Pausing the builder stops new builds and fixes. With this on, a paused builder still merges (and folds) PRs that are approved, green and clean; no model job runs. With it off, a pause stops merges too. Used only while Merge approved PRs is on.", type: "bool", default: false },
  // When a merge is held (2.12): what happens to an approved, green PR that a change request still stops after a fix try.
  { key: "builder.merge.whenHeld", confirm: { values: ["ai"], title: "Let an AI decide held merges?", text: "An AI will decide whether a held, approved PR gets merged, and may merge it without asking you." }, section: "Merging", label: "When a merge is held", help: "For a PR that someone approved, with every check green and no open thread, that a change request still stops after a fix was tried. Used only while Merge approved PRs is on.", type: "choice", dropdown: true, default: "hold",
    choices: ["hold", "ask", "ai"], choiceLabels: { hold: "Always hold", ask: "Always ask", ai: "AI decides" },
    choiceHelp: {
      hold: "The PR waits until the reviewer approves. No card.",
      ask: "A Needs you card shows the held point with Merge and track, Hold and Open PR. Nothing merges until you press one.",
      ai: "Claude reads the held point once per commit. Small (layout at one size, wording, naming, a docs answer that changes little, a follow-up): it opens or reuses a tracking issue, tells the reviewer, dismisses the change request and merges. Major (money, login and permissions, data loss, migrations, security, broken behaviour, a reviewer saying the change is wrong): it changes nothing and you get the card.",
    } },
  // Approved on an older commit (merge.laterCommits): wait for a new approval, or let a job check the commits since.
  { key: "builder.merge.laterCommits", confirm: { values: ["check"], title: "Merge without a new approval?", text: "When a PR was approved on an older commit, or before a stacked PR was folded in, a job reads the commits since the approval and may merge without asking anyone to approve again." }, section: "Merging", label: "Commits after an approval", help: "For a PR that a login in trustedAuthors approved, with every check green and no open thread, that got more commits after the approval (fixes, a base update, a folded stacked PR). Used only while Merge approved PRs is on. GitHub's own branch rules still apply.", type: "choice", dropdown: true, default: "approval",
    choices: ["approval", "check"], choiceLabels: { approval: "Wait for a new approval", check: "Check them and merge" },
    choiceHelp: {
      approval: "The PR waits until someone approves its newest commit. Folded stacked PRs ask the base PR's reviewers to look again.",
      check: "Once per commit, the selected model reads the commits since the approval. Fixes for review points, CI fixes, base updates, tests and folded PRs that pass its check: it merges, pinned to the head. New behaviour nobody reviewed: it holds, says why on the PR, and asks the approver to look.",
    } },
  { key: "builder.parallel.maxJobs", section: "Builder caps", label: "Jobs at once", help: "How many builder jobs may run at the same time. Each job past the first needs its own clone, listed in parallel.checkouts of the builder's config file; without them this stays 1.", type: "num", default: 1, min: 1, max: 6, unit: "jobs" },
  { key: "builder.parallel.fillSlots", section: "Builder caps", label: "Fill a free job slot right away", help: "After a job starts while another slot is still free, check again two minutes later instead of waiting for the next scheduled check. The CPU and usage limits for one more job still decide.", type: "bool", default: false },
  { key: "builder.parallel.mergeLane", section: "Builder caps", label: "Merge lane for approved PRs", help: "An approved PR gets a clone of its own (parallel.mergeLane in the builder's config file), outside Jobs at once, so its review notes, threads, red checks and conflicts never wait behind builds. The merge itself keeps the merge gate. The clone is named only in that file.", type: "bool", default: false,
    needs: (c) => (c.mergeLaneConfigured ? null : `a clone of its own (parallel.mergeLane.checkout) ${FILE}`) },
  { key: "builder.parallel.cpuPct", section: "Builder caps", label: "CPU limit for another job", help: "A job beside a running one starts only while the PC's CPU is at or under this.", type: "num", default: 80, min: 10, max: 100, unit: "%" },
  { key: "builder.board.on", section: "Project board", label: "Keep my project board rows current", help: "Writes Status, Blocked and Next action on the rows of your GitHub Projects board that are assigned to you, from what the builder knows: only when a value changes, never over a value a person set, never on Done or on statuses listed in board.status.personal. It reads Priority, Due date and Target release for the build order and writes no other field. The project is named only in the builder's config file.", type: "bool", default: false,
    needs: (c) => { const k = [!c.board.owner && "board.owner", !c.board.number && "board.number"].filter(Boolean); return k.length ? `your project (${k.join(", ")}) ${FILE}` : null; },
    confirm: { values: [true], title: "Keep your project board current?", text: "The builder will change Status, Blocked and Next action on your rows of the GitHub project, unless plan only (dry run) is on." } },
  { key: "builder.board.dryRun", section: "Project board", label: "Board: plan only (dry run)", help: "On: each pass works out the changes and logs how many, but writes nothing. Run node builder/board.mjs --dry-run to see every change.", type: "bool", default: true },
  { key:"builder.board.status.todo",section:"Project board",label:"Todo column",help:"Exact name from the selected GitHub Project.",type:"text",textKind:"phrase",default:"Todo" },
  { key:"builder.board.status.progress",section:"Project board",label:"In Progress column",help:"Exact name from the selected GitHub Project.",type:"text",textKind:"phrase",default:"In progress" },
  { key:"builder.board.status.ready",section:"Project board",label:"Ready for Release column",help:"Exact name from the selected GitHub Project.",type:"text",textKind:"phrase",default:"Ready for Release" },
  { key: "builder.board.readyBranch", section: "Project board", label: "PR target branch for Ready for Release", help: "Set the development/release integration branch. Empty disables automatic Ready for Release.", type:"text", textKind:"phrase", default:"" },
  { key: "builder.board.requireRelease", section: "Project board", label: "Only work on the selected release", help: "When on, no issue without the selected release date can start.", type: "bool", default: false },
  { key: "builder.board.releaseDate", section: "Project board", label: "Selected release date (YYYY-MM-DD)", help: "A blank date with release filtering enabled holds new builds.", type: "text", textKind: "phrase", default: "" },
  { key: "builder.board.everyMin", section: "Project board", label: "Board: minutes between passes", help: "One pass reads your open rows (one request per 100 rows) and writes only what changed.", type: "num", default: 10, min: 5, max: 120, unit: "min" },
  { key: "builder.board.maxWrites", section: "Project board", label: "Board: writes per pass", help: "At most this many field writes in one pass, sent 10 at a time; the rest wait for the next pass.", type: "num", default: 40, min: 1, max: 200, unit: "writes" },
  { key: "builder.decisions.on", section: "Builder extras", label: "Decision briefs for held issues", type: "bool", default: false,
    needs: (c) => (briefsCanRun(c) ? null : `a command (decisions.command) ${FILE}, or providers in core/route.config.json`),
    on: "A model reads each held issue and writes a short brief with options for you to pick.", off: "Held issues show only why they wait.", help: "Each brief is one model run. The model gets read-only tools; your pick is what acts." },
  { key: "builder.preCheck.enabled", section: "Builder extras", label: "Check the whole PR before asking for review", type: "bool", default: false,
    on: "Build, fix and finish jobs run Pitwall's own check on the whole PR first.", off: "Jobs ask for review after their own tests.", help: "Another model reads the whole PR and the job fixes what it finds. This uses more of your provider's usage." },
  { key: "builder.prSetup.on", section: "Builder extras", label: "Set up my PRs on GitHub", type: "bool", default: false,
    confirm: { values: [true], title: "Set up your PRs on GitHub?", text: "The builder will add the assignee, labels and reviewers from its config file to your open pull requests when they are missing. The reviewers get a request in your name." },
    on: "Your open PRs get their assignee, labels and reviewers when missing.", off: "The builder adds none of these.", help: "Who and which labels are listed in the builder's config file (prSetup). With none listed, the assignee and the kind labels are added." },
  { key: "builder.prSetup.reviewersOnDrafts", section: "Builder extras", label: "Ask reviewers on drafts too", type: "bool", default: false, showWhen: { key: "builder.prSetup.on", is: ["true"] },
    on: "Reviewers are asked while the PR is still a draft.", off: "Reviewers are asked once the PR is ready." },
  { key: "builder.router", section: "Builder extras", label: "Let Pitwall pick the account and model", type: "bool", default: false,
    on: "Each job runs on the account and model with room, by its size.", off: "Every job runs on the one model from the builder's config file.", help: "Accounts and providers come from core/route.config.json; without that file it uses your one Claude login. Turning it on also shows the usage settings." },
  { key: "builder.caps.quietDeadMinutes", section: "Builder caps", label: "Quiet minutes before a job counts as dead", help: "A running job with no heartbeat for this long is ended and counted as failed.", type: "num", default: 10, min: 3, max: 120, unit: "min" },
];
const ROWS = CATALOG.filter((r) => r.key !== "builder.router" || !cfg.setupRoute);
function setRule(key, raw) {
  if (cfg.router && isUsageKey(key)) { try { const v = setUsageSetting(key, raw); appendLog(cfg, `panel: set ${String(key).replace(/^rule\./, "")} ${v}`); say(true, `${USAGE_CATALOG.find((r) => r.key === String(key).replace(/^rule\./, "")).label}: ${v}`); } catch (e) { say(false, e.message); } }
  const k = String(key).replace(/^rule./, "");
  const r = ROWS.find((x) => x.key === k);
  if (!r) say(false, `${key} is not a setting of this brain`);
  if (r.readOnly) say(false, `${r.label} is set in ${r.setIn ?? "the config file"}, never from the panel`);
  const text = String(raw ?? "");
  if (/\{env:/i.test(text)) say(false, `${r.label} can't read this PC's environment from the panel: put a URL with {env:...} in ci.trigger.url of the builder config file`);
  let v;
  try { v = checkValue(r, text); checkNeeds(r, v, cfg); } catch (e) { say(false, e.message); }
  if (k === "builder.board.releaseDate" && v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0,10)!==v)) say(false,"Use a valid YYYY-MM-DD date.");
  if (k === "builder.workFrom" && v === "notion") { const gap = gapOf(); if (gap) say(false, `${r.label} needs ${gap}`); }
  if (k === "builder.docsFirst.repo" && v && v.toLowerCase() === String(cfg.repo).toLowerCase()) say(false, "That is the repository the builder works in. Name the docs repository.");
  const saved = readJson(P.settings, {});
  clearRisky(saved, cfg.repo);
  saved.confirmedFor = cfg.repo;
  let o = saved;
  const parts = k.replace(/^builder./, "").split(".");
  parts.slice(0, -1).forEach((p) => { o = o[p] = typeof o[p] === "object" && o[p] ? o[p] : {}; });
  o[parts.at(-1)] = v;
  mkdirSync(cfg.dataDir, { recursive: true });
  writeJsonAtomic(P.settings, saved);
  appendLog(cfg, `panel: set ${k} ${v}`);
  say(true, `${r.label}: ${v}`);
}

// "defaults": every setting back to its default. The saved changes are copied to settings.json.bak-<time> first,
// then only the keys of CATALOG are taken out of settings.json, so the file's other content stays. A value set in the
// config file itself is kept: the page then still shows it as changed.
function resetRules() {
  const saved = readJson(P.settings, {});
  const gone = cfg.router ? resetUsageSettings() : [];
  for (const r of ROWS.filter((x) => !x.readOnly)) {
    const parts = r.key.replace(/^builder./, "").split(".");
    const holder = parts.slice(0, -1).reduce((o, p) => (o && typeof o[p] === "object" ? o[p] : null), saved);
    if (holder && parts.at(-1) in holder) { delete holder[parts.at(-1)]; gone.push(r.label); }
  }
  if (!gone.length) say(true, "Every builder setting is already at its default.");
  const back = P.settings + ".bak-" + new Date().toISOString().replace(/[-:]/g, "").slice(0, 13);
  if (existsSync(P.settings)) copyFileSync(P.settings, back);
  mkdirSync(cfg.dataDir, { recursive: true });
  writeJsonAtomic(P.settings, saved);
  appendLog(cfg, `panel: defaults (${gone.length} back to default, copy in ${back})`);
  say(true, `${gone.length} builder setting${gone.length === 1 ? "" : "s"} back to default: ${gone.join(", ")}.`);
}

// ---- verbs --------------------------------------------------------------------------------------------------------
if (verb && verb !== "--json") {
  if (verb === 'set' && String(arg).startsWith('route.')) {
    try { say(true, setRoleSetting(loadRouteConfig(), arg, arg2)); } catch (e) { say(false, e.message); }
  }
  if (verb === 'defaults') resetRoleSettings();
  if (["pause", "resume", "stop"].includes(verb)) {
    if (arg !== "builder" && arg !== "all") say(false, `this brain has only the builder part, not "${arg}"`);
    const next = verb === "resume" ? "on" : verb === "pause" ? "paused" : "stopped";
    const c = { ...control, state: next, since: now() };
    if (verb === "stop") {
      c.stoppedAt = now();
      for (const j of [state.job, ...(state.more ?? [])]) if (j?.pid && pidUp(j.pid)) killTree(j.pid);
    }
    saveControl(c);
    appendLog(cfg, `panel: ${verb} builder`);
    say(true, verb === "stop" ? "Builder stopped; the running job was ended." : verb === "pause" ? "Builder paused: the running job finishes, nothing new starts." : "Builder is back on.");
  }
  if (["project-discover","project-refresh","project-select","project-move","project-schedule"].includes(verb)) {
    try {
      if (verb === "project-discover") say(true,"Discovered " + discoverProjects(cfg).projects.length + " projects.");
      if (verb === "project-refresh") say(true,refreshProject(cfg));
      if (verb === "project-select") {
        if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(arg ?? "") || !/^[1-9]\d{0,8}$/.test(arg2 ?? "")) throw Error("Invalid project selection.");
        const selected=selectProject(cfg,arg,Number(arg2)); say(true,"Selected " + selected.project.title + " (writes off until enabled).");
      }
      if (verb==="project-schedule") {
        const m=/^([A-Za-z0-9][\w.-]{0,99}\/[A-Za-z0-9][\w.-]{0,99})#([1-9]\d{0,8})$/.exec(arg??"");
        if(!m)throw Error("Name the repository and issue.");
        scheduleProjectTodo(cfg,Number(m[2]),undefined,m[1]);say(true,"Added to Todo on GitHub and verified.");
      }
      if (!/^[A-Za-z0-9_=-]{1,150}$/.test(arg ?? "") || !REST[3]) throw Error("Invalid project card or destination.");
      projectMove(cfg,{item:arg,from:arg2,to:REST[3]});
      appendLog(cfg,"panel: project card moved to " + REST[3]);
      say(true,"Moved on GitHub and verified.");
    } catch(e) { say(false,String(e.message).split(/\r?\n/)[0]); }
  }
  // build <n>, and run-anyway build <n>: an issue put first never waits for the daily allowance, so Run anyway on a
  // build is the same as putting it first. The answer says at once what happens to it.
  if (verb === "build" || (verb === "run-anyway" && arg === "build")) {
    const n = Number(verb === "build" ? arg : arg2);
    if (!Number.isInteger(n) || n <= 0) say(false, "build needs an issue number");
    if ([state.job, ...(state.more ?? [])].some((j) => j?.kind === "build" && Number(j.target) === n && j.pid && pidUp(j.pid))) say(true, `Issue ${n} is being built now.`);
    if (cfg.workFrom === "project") {
      try {
        scheduleProjectTodo(cfg,n);
        say(true,"Issue " + n + " is in Todo on GitHub. The builder will start only when the release and readiness checks allow it.");
      } catch(e) { say(false,String(e.message).split(/\r?\n/)[0]); }
    }
    saveControl({ ...control, buildFirst: [...new Set([...(control.buildFirst ?? []).map(Number), n])] });
    appendLog(cfg, `panel: build ${n} next${verb === "run-anyway" ? " (run anyway)" : ""}`);
    say(true, `Issue ${n} goes first at the next check${state.job ? `, after the running ${state.job.kind ?? "job"} finishes` : ""}. Issues put first skip the daily allowance; usage limits still apply.`);
  }
  if (verb === "run-anyway-cancel" && arg === "build") say(false, "Remove the issue from Up next instead.");
  if (verb === "note") {
    const text = REST.slice(1).join(" ").split("").map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("").replace(/\s+/g, " ").trim();
    if (!text) say(false, "note needs some text");
    if (text.length > 500) say(false, `the note is ${text.length} characters; the limit is 500`);
    const j = [state.job, ...(state.more ?? [])].find((x) => x?.runDir && x.pid && pidUp(x.pid));
    if (!j) say(false, "No job is running, so there is nobody to read a note. Try again while one runs.");
    appendFileSync(`${j.runDir}/steer.md`, `## ${now()} (note from the owner)

${text}

`);
    appendLog(cfg, `panel: note to ${j.kind} ${j.target}`);
    say(true, `Note sent to the ${j.kind} job for ${j.target}. It reads it between steps.`);
  }
  // Held-merge card buttons: they act only on the commit the card was raised for. The tick re-checks approval, green
  // checks, open threads and the head before it starts the held job.
  if (verb === "hold-merge" || verb === "hold-keep") {
    if (!/^\d{1,6}$/.test(arg ?? "")) say(false, `${verb} needs a PR number`);
    const head = state.prs?.[arg]?.holdCard?.head;
    if (!head) say(false, `PR ${arg} has no held-merge card right now.`);
    const [k, other] = verb === "hold-merge" ? ["holdGo", "holdKeep"] : ["holdKeep", "holdGo"];
    const c = { ...control, [k]: { ...(control[k] ?? {}), [arg]: head } };
    if (c[other]?.[arg]) { c[other] = { ...c[other] }; delete c[other][arg]; }
    saveControl(c);
    appendLog(cfg, `panel: PR ${arg} ${verb === "hold-merge" ? "merge and track" : "keep holding"} (${head.slice(0, 7)})`);
    say(true, verb === "hold-merge" ? `PR ${arg}: the builder tracks the held point in an issue and merges on its next tick.` : `PR ${arg} keeps waiting for its reviewer. The card comes back only on a new commit.`);
  }
  // A button of a jammed PR's card. Only the option's number and the card it was on are kept; the words stay in state.json.
  if (verb === "jam-pick") {
    if (!/^\d{1,6}$/.test(arg ?? "") || !/^[0-3]$/.test(arg2 ?? "")) say(false, "jam-pick needs a PR number and an option number");
    const p = state.prs?.[arg], o = p && !p.mergedAt && !p.closedAt ? p.choice?.options?.[Number(arg2)] : null;
    if (!o) say(false, `PR ${arg} has no such option right now.`);
    if (state.job?.chosen && String(state.job.target) === arg && state.job.pid && pidUp(state.job.pid)) say(false, `PR ${arg}: "${state.job.chosen.title}" is being carried out now.`);
    saveControl({ ...control, jamPick: { ...Object.fromEntries(Object.entries(control.jamPick ?? {}).filter(([, v]) => Date.now() - Date.parse(v.at) < 30 * 864e5)), [arg]: { i: Number(arg2), of: p.choice.at, at: now() } } });
    appendLog(cfg, `panel: PR ${arg} chose "${o.title}"`);
    say(true, `PR ${arg}: "${o.title}". The builder carries it out at its next check${control.state && control.state !== "on" ? " once it is back on" : ""}.`);
  }
  // Priority and deadline: one click writes the issue on GitHub (core/issue-priority-gh.mjs). Only this config's
  // repository, and only an open issue assigned to you or opened by you. No job ever calls these.
  if (verb === "priority" || verb === "due") {
    try {
      const q = parseSet(verb, arg, arg2);
      if (q.repo.toLowerCase() !== String(cfg.repo).toLowerCase()) throw Error(`${q.repo} is not the repository this builder watches.`);
      const me = String(cfg.assignee).toLowerCase(), ghIn = (args, input) => execFileSync("gh", args, { encoding: "utf8", input, timeout: 60_000, maxBuffer: 64 << 20, windowsHide: true });
      const r = writePriority(ghIn, { verb, ...q, settings: cfg.priority, allowed: (i) => [i.author, ...i.assignees].some((l) => String(l).toLowerCase() === me) });
      // Read back by the next state until the next tick has read the issue again.
      saveControl({ ...control, prioritySet: { ...Object.fromEntries(Object.entries(control.prioritySet ?? {}).filter(([, v]) => Date.now() - Date.parse(v.at) < 864e5)), [q.n]: { at: now(), item: r.item } } });
      appendLog(cfg, `panel: ${verb} ${q.repo}#${q.n} ${q.value ?? "none"}`);
      say(true, `Issue ${q.n} ${verb === "priority" ? `is ${q.value === "normal" ? "normal priority" : q.value}` : q.value ? `has the deadline ${q.value}` : "has no deadline"}${r.changed ? ` now (saved in ${r.where} on GitHub)` : " already; nothing changed"}.`);
    } catch (e) { say(false, `Not changed: ${String(e?.message ?? e).split(/\r?\n/)[0].slice(0, 300)}`); }
  }
  // Decision briefs: the choice is saved at once and sent in the background (decisions.mjs). The words come from the
  // saved brief, never from the panel; a pick for a brief that changed or went stale is refused.
  if (verb === "decide-list") say(true, JSON.stringify(sentView(cfg)));
  if (verb === "decide-drop") { if (!/^\d{1,6}$/.test(arg ?? "")) say(false, "decide-drop needs an issue number"); dropSent(cfg, Number(arg)); appendLog(cfg, `panel: decision on issue ${arg} taken back`); say(true, `Issue ${arg} is back in your list.`); }
  if (verb === "decide" || verb === "decide-all") {
    if (!decisionsOn(cfg)) say(false, "Decision briefs are off. Turn them on in Settings, Builder extras.");
    const raw = verb === "decide" ? [[arg, arg2, REST[3]]] : String(arg ?? "").split(",").map((x) => x.split(":"));
    if (!raw.length || raw.length > 40 || raw.some((x) => x.length !== 3 || !/^\d{1,6}$/.test(x[0] ?? "") || !/^[0-3]$/.test(x[1] ?? "") || !/^\d{1,15}$/.test(x[2] ?? ""))) say(false, "usage: decide <issue> <option> <brief id>, or decide-all <issue:option:id,...>");
    const titleOf = (n) => [...(state.heldRows ?? []), ...(state.lastReport ?? [])].find((x) => Number(x.issue) === n)?.title ?? "";
    const updatedOf = (n) => (state.heldRows ?? []).find((x) => Number(x.issue) === n)?.updatedAt;
    const r = enqueue(cfg, raw.map(([n, i, id]) => ({ n: Number(n), i: Number(i), id })), titleOf, updatedOf, { all: verb === "decide-all" });
    const notClean = r.unclean?.length ? ` Not clean any more, so not built: ${r.unclean.map((n) => `issue ${n}`).join(", ")}.` : "";
    for (const n of r.ok) appendLog(cfg, `panel: decision saved for issue ${n}`);
    if (!r.ok.length) say(false, `${r.bad.length ? `The brief for issue ${r.bad.join(", ")} changed since you opened the page. Look at it again.` : ""}${notClean}`.trim());
    kickSender(cfg);
    say(true, `Saved ${r.ok.length === 1 ? `your decision on issue ${r.ok[0]}` : `${r.ok.length} decisions`}. Sending now.${r.bad.length ? ` ${r.bad.length} changed since you opened the page: look at ${r.bad.map((n) => `issue ${n}`).join(", ")} again.` : ""}${notClean}`);
  }
  if (verb === "set") setRule(arg, arg2 ?? "");
  if (verb === "defaults") resetRules();
  if (verb === "meter") say(true, "This brain has no usage meters.");
  say(false, `${verb} is not supported by this brain`);
}

// ---- state --------------------------------------------------------------------------------------------------------
const min = (t) => (t ? Math.max(0, Math.round((Date.now() - Date.parse(t)) / 60_000)) : null);
const issueUrl = (n) => `https://github.com/${cfg.repo}/issues/${n}`;
const prUrl = (n) => `https://github.com/${cfg.repo}/pull/${n}`;

// Only the end of the file is read (the panel polls this), never the whole log.
const tailLines = (file, maxBytes = 65_536) => tailText(file, maxBytes).split(/\r?\n/).filter(Boolean);
// What the running job is doing: the last tool call or sentence in its run.log (stream-json).
function step(j) {
  const lines = tailLines(j.log, 60_000).reverse();
  for (const l of lines) {
    try {
      const m = JSON.parse(l);
      if (m.type !== "assistant") continue;
      for (const part of [...(m.message?.content ?? [])].reverse()) {
        if (part.type === "tool_use") return `${part.name}${part.input?.command ? `: ${String(part.input.command).slice(0, 80)}` : part.input?.file_path ? `: ${part.input.file_path}` : ""}`;
        if (part.type === "text" && part.text?.trim()) return part.text.trim().replace(/\s+/g, " ").slice(0, 100);
      }
    } catch {
      if (["other", "cli"].includes(j.builder) && l.trim()) return l.trim().replace(/\s+/g, " ").slice(0, 100);
    }
  }
  return ["other", "cli"].includes(j.builder) ? `${j.provider ?? j.tool ?? "CLI provider"} is running; see log` : "starting";
}

// builder.log: "<ISO> <kind> <n> ended: <outcome>[ (PR n)][: note][ after <m> min]" is one finished job.
const logLines = tailLines(P.log, 256 * 1024); // about the last 2 000 lines
const builds = [], activity = [];
for (const l of logLines) {
  const m = /^(\S+Z) (build|fix|merge|held|later) (\d+) ended: (\S+)(.*?)(?: after (\d+) min)?$/.exec(l);
  if (m) {
    const pr = /^ \(PR (\d+)\)/.exec(m[5]);
    builds.push({ t: m[1], kind: m[2], target: Number(m[3]), outcome: m[4].replace(/:$/, ""), note: m[5].replace(/^ \(PR \d+\)/, "").replace(/^[:\s]+/, "").slice(0, 300), minutes: m[6] == null ? null : Number(m[6]), label: `${m[2] === "build" ? "issue" : "PR"} ${m[3]}`, url: m[2] === "build" ? (pr ? prUrl(pr[1]) : issueUrl(m[3])) : prUrl(m[3]) });
  }
  const t = /^(\S+Z) (.*)$/.exec(l);
  if (t && Date.parse(t[1]) > Date.now() - 2 * 864e5) activity.push({ t: t[1], src: "builder", text: cutLine(t[2], 200) });
}
builds.sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
activity.sort((a, b) => Date.parse(b.t) - Date.parse(a.t));

const runningAll = [state.job, ...(state.more ?? [])].filter((j) => j?.pid && existsSync(j.log ?? "") && pidUp(j.pid));
const running = runningAll[0] ?? null;
const ctl = control.state ?? "on";
const report = state.lastReport ?? [];
const eligible = report.filter((r) => r.pick).length;
import { followUpText } from "../core/pr-follow-up.mjs";
const openPrs = Object.entries(state.prs ?? {}).filter(([, p]) => !p.mergedAt && !p.closedAt).map(([n, p]) => ({ n: Number(n), issue: p.issue, title: p.title ?? `PR ${n}`, decision: p.decision ?? "REVIEW_REQUIRED", wait: p.wait ?? null, reviewWait: !!p.wait && p.wait === p.reviewWait, held: null }));

const needsYou = Object.entries(state.alerts ?? {}).filter(([, a]) => Date.now() - Date.parse(a.at) < 2 * 864e5).map(([k, a]) => ({
  severity: "high", owner: "you", text: a.text, status: "The builder stopped on this and waits for you.", since: a.at,
  actions: (/(?:issue|run-build)-(\d+)/.exec(k) ? [{ label: "Open issue", url: issueUrl(/(\d+)/.exec(k)[1]) }] : (/-(\d+)-/.exec(k) ? [{ label: "Open PR", url: prUrl(/-(\d+)-/.exec(k)[1]) }] : [])),
}));
// Held merges (merge.whenHeld): a card per PR the builder left a holdCard on, unless you pressed Hold for that commit.
for (const [n, p] of Object.entries(state.prs ?? {})) {
  const hc = p.holdCard;
  if (!hc?.head || p.mergedAt || p.closedAt || control.holdKeep?.[n] === hc.head) continue;
  const lead = hc.level === "major" ? "is held on a major point" : hc.level === "failed" ? "was judged small, but the track-and-merge did not finish" : "is approved and green but held";
  if (control.holdGo?.[n] === hc.head) needsYou.push({ severity: "medium", owner: "auto", text: `PR ${n} ${lead}: ${hc.point}`, status: "You chose Merge and track: the builder opens or reuses a tracking issue, tells the reviewer, dismisses the change request and merges on its next tick.", since: hc.at, actions: [{ label: "Open PR", url: prUrl(n) }] });
  else needsYou.push({ severity: "high", owner: "you", text: `PR ${n} ${lead}: ${hc.point}`, since: hc.at,
    status: `Approved, every check green, no open thread. ${hc.level === "major" ? "The selected model judged the held point major, so it did not merge." : hc.level === "ask" ? "When a merge is held is set to Always ask." : "The builder log says what stopped it."} Merge and track opens a tracking issue, tells the reviewer, dismisses the change request and merges. Hold leaves it for the reviewer.`,
    actions: [{ label: "Merge and track", verb: "hold-merge", args: [String(n)] }, { label: "Hold", verb: "hold-keep", args: [String(n)] }, { label: "Open PR", url: prUrl(n) }] });
}
// Jammed PRs (jam.mjs): the options a job left, one button each, or the alarm itself when no job looks into it.
for (const [n, p] of Object.entries(state.prs ?? {})) {
  if (p.mergedAt || p.closedAt) continue;
  const open = { label: "Open PR", url: prUrl(n) }, c = p.choice, busy = running && String(running.target) === n && running.kind !== "build";
  if (c?.options?.length) {
    const mine = pickedOption(p, control.jamPick?.[n]);
    if (mine) needsYou.push({ severity: "medium", owner: "auto", text: `PR ${n}: you chose "${mine.title}".`, status: `${mine.what} ${busy ? "A job is on it now." : "The builder carries it out at its next check."}`, since: mine.at, actions: [open] });
    else needsYou.push({ key: `jam:${cfg.repo}#${n}:${c.at}`, severity: "high", owner: "you", text: `PR ${n} needs your choice: ${c.question}`, since: c.at,
      status: `A job looked into why this PR was stuck and found more than one way out. Your other PRs keep moving.${p.unstuckNote?.failed ? ` The last pick did not work out: ${p.unstuckNote.text}` : ""}`,
      ...(c.plain ? { plain: c.plain } : {}),
      notes: c.options.map((o, i) => `${i + 1}. ${o.title}${i === c.pick ? " (recommended)" : ""}: ${o.what}${o.risk ? ` Risk: ${o.risk}` : ""}`),
      actions: [...c.options.map((o, i) => ({ label: o.title, verb: "jam-pick", args: [n, String(i)], ...(i === c.pick ? { primary: true } : {}) })), open] });
    continue;
  }
  // No card while a job is on it or about to be, for a queued fix, or beside an alert about the same PR.
  const kind = p.jam?.kind, alerted = Object.entries(state.alerts ?? {}).some(([k, a]) => new RegExp(`^(?!issue-|run-build-)[a-z-]+-${n}-`).test(k) && Date.now() - Date.parse(a.at) < 2 * 864e5);
  if (kind === "queue" || !jammed(p, cfg.stuck) || busy || alerted || (cfg.stuck.unstick === true && p.trusted && mayUnstick(p, state.prs, cfg.stuck))) continue;
  const looked = p.unstuckNote?.head === p.head ? `A job looked into it: ${p.unstuckNote.text}` : cfg.stuck.unstick === true || !["stuck", "people"].includes(kind) ? "" : "No job looks into it: Unstick jobs (stuck.unstick) is off in Settings.";
  needsYou.push({ key: `jam:${cfg.repo}#${n}`, severity: "medium", owner: ["people", "running"].includes(kind) ? "info" : "you", text: `PR ${n} has not moved for ${Math.floor(jamHoursOf(p))} hours: ${p.title ?? ""}`, status: [`It says: ${p.wait}.`, looked].filter(Boolean).join(" "), since: p.jam.since, actions: [open] });
}
// Priorities and deadlines, from the last tick plus what you set since (no GitHub call here).
let issuePriority;
if (cfg.priority.source !== "off" && state.issuePriority) {
  const today = dayIn(new Date(), cfg.priority.timeZone), soon = cfg.priority.dueSoonDays, pins = (control.buildFirst ?? []).map(Number), ctx = { pins, today, soon }, me = String(cfg.assignee).toLowerCase();
  const by = new Map(state.issuePriority.items.map((i) => [i.n, i]));
  for (const [n, v] of Object.entries(control.prioritySet ?? {})) if (Date.parse(v.at) > Date.parse(state.issuePriority.at)) by.set(Number(n), { ...(by.get(Number(n)) ?? {}), ...v.item });
  const order = [...by.values()].sort(compareIssues(ctx)), line = order.filter((i) => report.some((r) => Number(r.issue) === i.n && r.pick)).map((i) => i.n);
  const items = order.filter(worthSending).map((i) => {
    const mine = (i.assignees ?? []).some((a) => a.toLowerCase() === me), pr = i.pr ?? i.prs?.[0] ?? null, at = line.indexOf(i.n);
    return { repo: cfg.repo, n: i.n, title: i.title, url: i.url ?? issueUrl(i.n), priority: i.priority, due: i.due ?? null, ...(i.badDue ? { badDue: i.badDue } : {}), stage: stageOf(i.due, today, soon), from: i.from, mine, who: (i.assignees ?? []).map((a) => (a.toLowerCase() === me ? "you" : a)),
      held: pr ? null : i.held ?? null, working: runningAll.some((j) => Number(j.target) === i.n && j.kind === "build") ? "The builder is working on it now" : pr ? `PR ${pr} is open` : null,
      queued: at >= 0 ? `Number ${at + 1} of the issues to build` : null, canQueue: mine && !pins.includes(i.n), tier: tierOf(i, ctx), why: whyNext(i, ctx) };
  });
  issuePriority = { at: state.issuePriority.at, today, dueSoonDays: soon, repo: cfg.repo, repos: [cfg.repo], items };
  needsYou.push(...warningCards(items, { today, soon, builder: ctl }));
}
// Held issues as decisions (decisions.on): one row each, with the brief once the worker wrote it.
const skipped = !decisionsOn(cfg) ? null : (state.heldRows ?? report.filter((r) => r.held)).filter((r) => r.issue).map((r) => {
  const done = decidedFor(cfg, r.issue, r.updatedAt), decision = done ? null : briefFor(cfg, r.issue, r.updatedAt);
  const base = { issue: r.issue, title: r.title ?? `issue ${r.issue}`, reason: r.reason, link: issueUrl(r.issue) };
  if (done) return { ...base, group: "waiting", who: done.act === "ask" ? cfg.decisions.askable?.[done.who] ?? done.who : "You, later", line: done.act === "ask" ? "You asked. It comes back when the issue changes." : "You kept this for later. It comes back when the issue changes." };
  return { ...base, group: "call", line: decision ? decision.question : "Held by a label. A brief with options is being prepared.", ...(decision ? { decision } : {}) };
});
const checkedMin = min(state.checkedAt);
const configProblem = !cfg.repo || !cfg.assignee;
if (configProblem) needsYou.unshift({ severity: "high", owner: "you", text: `Set "repo" and "assignee" in ${cfg.configFile}.`, status: "The builder has nothing to watch yet." });
{ const card = limitCard(); if (card) needsYou.push(card); }
const pacingNow = cfg.router ? pacingState() : null; // the usage mode, pace and run-out warning (one read per state)
needsYou.push(...runOutCards(pacingNow, { memory: `${cfg.dataDir}/usage-card.json` }));
const seatsNow = cfg.router ? seatState() : { seats: [], cards: [] }; // paid seats: no meter, a rest state, an end-of-seat reminder
needsYou.push(...seatsNow.cards);
try { const sh = selfHealSettings(cfg); if (sh.configured) selfHealCards(needsYou, selfHealState(cfg), { coolMs: sh.coolMs, maxTries: sh.maxTries }); } catch {} // a self-heal job's state on its card (core/self-heal.mjs)

// What the running job was given (receipt.json, written by tick.mjs) and how many steering notes it has.
const extras = (dir) => {
  const o = {};
  const r = readJson(`${dir}/receipt.json`, null);
  if (r) o.receipt = { chars: r.totalChars ?? null, lessons: (r.lessons ?? []).length, parts: r.parts ?? null, model: r.model ?? null };
  try { o.notes = (readFileSync(`${dir}/steer.md`, "utf8").match(/^## /gm) ?? []).length; } catch { o.notes = 0; }
  return o;
};

// Limits row on Overview: with "router": true, the usage meter's cache (core/meter.mjs, refreshed by the tick's router
// call) is shown as accounts. Cache only: this script stays fast and never starts claude.
const meterAccounts = () => {
  const u = readCache();
  if (!cfg.router || !u?.accounts) return undefined;
  const list = Object.entries(u.accounts).map(([key, a]) => ({
    key, dir: a.configDir, role: "builder", doingNow: runningAll.filter((j) => j.account === key).map((j) => `${j.kind} ${j.target}`),
    fiveHour: a.error ? null : a.fiveHour ?? null, week: a.error ? null : a.week ?? null, fiveResets: a.fiveResets ?? null, weekResets: a.weekResets ?? null,
    readAt: a.readAt ?? u.at, ...(a.error ? { usageError: a.error, ...(a.loginExpired ? { login: "expired" } : {}) } : {}),
  }));
  return list.length ? list : undefined;
};
const accounts = meterAccounts();

function jobRow(j) {
  const hb = readJson(`${j.runDir}/heartbeat.json`, null);
  return { kind: j.kind, repo: cfg.repo, mergeLane: !!j.mergeLane, target: j.target, title: j.title, builder: j.builder ?? "claude", provider: j.provider ?? j.account ?? null, model: j.model ?? null, account: j.account ?? null, tool: j.tool ?? null, step: step(j), elapsed: min(j.startedAt), quietMin: Math.round(min(hb?.at ?? j.startedAt) ?? 0), runDir: j.runDir, ...extras(j.runDir) };
}
const observations = openPrs.map(({n}) => {
  const row = state.prs[n].observation;
  if (!row) return null;
  return {...row, nextAction:followUpText(n,{...state,job:running},row.head)};
});
const out = {
  ...(cfg.workFrom === "project" ? {projectBoard:projectView(cfg)} : {projectSetup:projectSetupView(cfg)}),
  ...(observations.every(Boolean) ? {prs:observations} : {}),
  ...(cfg.router ? { providerRouting: builderRouting({ ...readCache(), providerPauses: state.providerPauses }) } : {}),
  ...(seatsNow.seats.length ? { seats: seatsNow.seats } : {}),
  control: { builder: { state: ctl, since: control.since ?? null } },
  builder: { state: ctl, eligible, checkedMin, buildFirst: (control.buildFirst ?? []).map(Number), pausedUntil: state.pausedUntil && Date.parse(state.pausedUntil) > Date.now() ? state.pausedUntil : null, waiting: state.waiting ?? null },
  builderDetail: {
    job: running ? jobRow(running) : null,
    ...(runningAll.length > 1 ? { jobs: runningAll.map(jobRow) } : {}),
    openPrs,
    ...(skipped ? { skipped, decisions: sentView(cfg) } : {}),
  },
  health: [
    { name: "Builder tick", color: checkedMin == null ? "a" : checkedMin > 30 ? "r" : "g", text: checkedMin == null ? "no tick yet" : `${checkedMin} min ago` },
    { name: "Job starts (24 h)", color: "g", text: `${(state.starts ?? []).filter((t) => Date.now() - Date.parse(t) < 864e5).length} of ${cfg.caps.startsPer24h}` },
  ],
  needsYou,
  ...(issuePriority ? { issuePriority } : {}),
  rules: { reset: true, catalog: [...ROWS.map((r) => publicRow(r, cfg)), ...(cfg.router ? USAGE_CATALOG : [])], values: { ...Object.fromEntries(ROWS.map((r) => [r.key, r.key === "builder.ci.trigger.command" ? commandText(cfg.ci.trigger.command) : r.key === CI_KEY && cfg.ci.trigger.method === "rerun" ? "actions" : r.key === "builder.parallel.mergeLane" ? cfg.parallel?.mergeLane?.enabled === true : r.key.replace(/^builder./, "").split(".").reduce((o, p) => o?.[p], cfg)])), ...(cfg.router ? usageValues() : {}) } },
  ...(cfg.router ? { pacing: pacingNow } : {}),
  ...(accounts ? { accounts } : {}),
  extra: { builds: builds.slice(0, 300), activity },
};
console.log(JSON.stringify(out));
