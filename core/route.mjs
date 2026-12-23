#!/usr/bin/env node
// Route jobs across peer providers, or preserve the Claude-only legacy table.
// New configs select by role, model tier, required tools, room and weekly pace.
// Returns {provider, builder, model, account, rung, hold, why, waitUntil} plus account metadata.
// Local commands are resolved only by runners; no executable configuration leaves the catalog.
import { refreshAuto } from './auto.mjs';
import { DEFAULTS, loadRouteConfig } from "./config.mjs";
import { readCache, readUsage } from "./meter.mjs";
import { pacePlan, readHistory, SLOWNESS, brakeOf, priorityOf, allowanceSettings, unusedAtReset, clockOf, spreading } from "./pace.mjs";
export { priorityOf };
import { providersFor, roleFor, rolePick, localDecision } from './providers.mjs';
import { dirname } from "node:path";
import { pickModel } from "./model-results.mjs";
import { peerRoute, peerState, providerRooms, steerPlanState } from './peer-route.mjs';
import { readProviderUsage } from './provider-meter.mjs';
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dataDir } from "./config.mjs";

const pct = (x) => `${Math.round(x * 100)}%`;
const iso = (ms) => new Date(ms).toISOString();

export function firstModel(config, kind, size) {
  const t = config.first[kind] ?? config.first["*"] ?? {};
  const want = t[size] ?? t["*"] ?? config.first["*"]?.["*"] ?? config.models[0];
  const rank = (m) => config.models.indexOf(m);
  // Clip to the ceiling. A model that is not in the ladder is used as it is.
  return rank(want) >= 0 && rank(config.ceiling) >= 0 && rank(want) > rank(config.ceiling) ? config.ceiling : want;
}

// What one account has left, now: windows that already reset count as empty. null when it cannot be read.
function room(a, now) {
  if (!a || a.error) return null;
  const f = a.fiveHour == null ? null : a.fiveResets && a.fiveResets <= now ? 0 : a.fiveHour;
  const w = a.week == null ? null : a.weekResets && a.weekResets <= now ? 0 : a.week;
  if (f == null && w == null) return null;
  return { five: f ?? 0, week: w ?? 0, fiveResets: a.fiveResets ?? null, weekResets: a.weekResets ?? null };
}

// Recorded results (model-results.mjs pickModel): nothing pinned and no floor. Every model up to the ceiling is checked
// against its results for this kind and size; the cheapest one proven good enough takes the job, a model whose recent
// results got worse loses it, and with nobody proven the first model for this job runs. Critical work (size "critical"
// or in noStepDown) counts only proof in its own size and never runs a trial; a low-risk job (job.lowRisk) may be a
// trial on an unproven model (config.exploreShare, default 10%), counted once a later check judged it. The table comes
// from route()'s `results` option or config.resultsFile; config.dataPick false turns it off.
export function dataPick(cfg, kind, size, model, results, { lowRisk = false, seed = "", current = {} } = {}) {
  if (cfg.dataPick === false) return null;
  let t = results;
  if (t === undefined && cfg.resultsFile) try { t = JSON.parse(readFileSync(cfg.resultsFile, "utf8")); } catch { t = null; }
  if (!t?.cells || !Array.isArray(cfg.models)) return null;
  const top = cfg.models.indexOf(cfg.ceiling) >= 0 ? cfg.models.indexOf(cfg.ceiling) : cfg.models.length - 1;
  if (cfg.models.indexOf(model) < 0) return null;
  const critical = size === "critical" || (cfg.noStepDown ?? []).includes(size);
  return pickModel(t, kind, size, { candidates: cfg.models.slice(0, top + 1), critical, lowRisk: lowRisk && !critical, seed, current, fallback: model,
    ...(cfg.exploreShare != null ? { exploreShare: cfg.exploreShare } : {}) });
}

// runAnyway: true = skip the daily allowance for this one job; a provider key = skip it and use only that account.
function legacyRoute({ kind, size, buildFirst = false, check = false, runAnyway = false }, { usage, config = loadRouteConfig(), now = Date.now(), running = 0, history, startModel } = {}) {
  const cfg = config;
  const paused = a => Date.parse(usage?.providerPauses?.[a.key]);
  const accounts = cfg.accounts.filter(a => !(paused(a) > now));
  const deadlines = cfg.accounts.map(paused).filter(t => t > now);
  let model = startModel ?? firstModel(cfg, kind, size);
  const base = (acc, extra) => ({ kind, size: size ?? null, role: roleFor({ kind }), provider: acc.key, builder: "claude", model, account: acc.key, accountLabel: acc.label, configDir: acc.configDir, tokenEnv: acc.tokenEnv || "", rung: 0, hold: false, waitUntil: null, ...extra });
  if (!accounts.length && deadlines.length) return base(cfg.accounts[0],
    {hold:true, rung:5, waitUntil:iso(Math.min(...deadlines)), why:"Reviewer usage limit"});
  // A stale reading used to send every job to the first account for hours while another sat almost unused. Week
  // figures move slowly, so a reading up to lateMinutes old still decides; only an older one (or none) falls back.
  const age = usage?.at ? now - Date.parse(usage.at) : Infinity;
  const fresh = age <= (cfg.lateMinutes ?? 720) * 60_000;
  // A late reading can't see your own sessions filling the reserve account, so a late reading leaves it out (Run anyway still pins it).
  const late = age > cfg.staleMinutes * 60_000;
  const pin = typeof runAnyway === "string" ? runAnyway : null;
  const reads = accounts.filter((acc) => !pin || acc.key === pin).filter((acc) => pin || !late || acc.key !== cfg.reserve?.account || accounts.length === 1).map((acc) => ({ acc, r: fresh ? room(usage.accounts?.[acc.key], now) : null }));
  const readable = reads.filter((x) => x.r);
  if (pin && !reads.length) return { ...base(accounts[0], { why: `Run anyway asked for ${pin}, which is not a configured account` }), rung: 5, hold: true, waitUntil: iso(now + 5 * 60_000) };
  if (!readable.length) return base(reads[0]?.acc ?? accounts[0], { why: `${fresh ? "no account could be read" : "no fresh usage reading"}: first model, first account, no limit check` });
  let plan = null;
  const al = allowanceSettings(cfg, Object.fromEntries(readable.map((x) => [x.acc.key, x.r.week])), { now, firstKey: accounts[0]?.key, persist: history === undefined });
  try { plan = pacePlan(usage, { history: history ?? (cfg.pace?.enabled === false ? [] : readHistory(30)), now, pace: cfg.pace, allowance: al, caps: Object.fromEntries(accounts.map((a) => [a.key, a.key === cfg.reserve?.account ? cfg.reserve.week / 100 : 1])) }); } catch {}
  const st = (x) => plan?.[x.acc.key]?.state ?? null;
  // Caps per model: a cheaper model uses less of a window, so config.caps.byModel may let it fill an account further.
  const capsFor = (m) => ({ ...cfg.caps, ...(cfg.caps.byModel?.[m] ?? {}) });
  // The reserved account is for your own sessions: jobs use it only while it is under the reserve levels.
  const reserveKey = cfg.reserve?.account;
  const limitsFor = (key, m) => (key === reserveKey ? [cfg.reserve.fiveHour / 100, cfg.reserve.week / 100] : [capsFor(m).fiveHour / 100, capsFor(m).week / 100]);
  // With pacing the week has room until it reaches its goal; the reserve account keeps its own week level.
  const fits = (m) => (x) => { const [lf, lw] = limitsFor(x.acc.key, m); const s = st(x); return x.r.five < lf && (s && x.acc.key !== reserveKey ? s !== "out" : x.r.week < lw); };
  // The daily allowance per account: an account whose allowance for today is used takes no new job of this kind.
  const brake = (x) => brakeOf(plan?.[x.acc.key], kind, { allowance: al, size, buildsFirst: cfg.buildsFirst !== false, buildFirst, check, runAnyway: !!runAnyway, now, name: x.acc.label });
  const unheld = readable.filter((x) => !brake(x).hold);
  if (!unheld.length) {
    const until = Math.min(...readable.map((x) => brake(x).waitUntil));
    // brakes: what holds each account; roomFor: the accounts only the allowance holds (they have room), which Run anyway may use.
    return { ...base(readable[0].acc, { why: readable.map((x) => brake(x).why).join("; ") }), rung: 5, hold: true, paceHold: true, priority: priorityOf(kind, size), waitUntil: iso(until),
      brakes: readable.map((x) => brake(x).brake).filter(Boolean), roomFor: readable.filter(fits(model)).map((x) => ({ id: x.acc.key, label: x.acc.label })) };
  }
  const load = (x) => Math.max(x.r.five, x.r.week);
  const reading = (x) => `${x.acc.key} 5 h ${pct(x.r.five)}, week ${pct(x.r.week)}${st(x) ? ` (${st(x)})` : ""}`;
  const slow = (x) => SLOWNESS[st(x)] ?? 1;
  const best = (list) => list.reduce((b, x) => (slow(x) < slow(b) || (slow(x) === slow(b) && load(x) < load(b)) ? x : b));

  const go = (rung, m, x, why) => {
    const top = Math.max(...limitsFor(x.acc.key, m));
    const advice = load(x) >= 0.85 * top || (running > 0 && load(x) >= 0.7 * top)
      ? `rung 2 (advisory): ${x.acc.key} is close to its caps, run fewer jobs at once${running > 0 ? ` (${running} running)` : ""}` : null;
    const s = st(x), b = brake(x), r0 = cfg.models.indexOf(m);
    if (b.stepDown) {
      const keep = size === "critical" || (cfg.noStepDown ?? []).includes(size), down = r0 - 1 >= Math.max(cfg.models.indexOf(cfg.floor), 0) ? cfg.models[r0 - 1] : null;
      why = `${why}; ${b.why}${keep ? " (critical work keeps its model)" : down ? `: ${m} -> ${down}` : ` (already at the ${m} floor)`}`;
      if (!keep && down) m = down;
    }
    // Behind: the leftover would expire anyway, so the job may use the ceiling model.
    else if (s === "behind" && (cfg.pace?.liftModel ?? true) && rung === 1 && cfg.models.indexOf(cfg.ceiling) > cfg.models.indexOf(m) && cfg.models.indexOf(m) >= 0) {
      why = `${why}; ${x.acc.key} is behind its pace, lifted ${m} to ${cfg.ceiling}`; m = cfg.ceiling;
    }
    return { ...base(x.acc, { why: `${why}; ${reading(x)}` }), model: m, rung, ...(s ? { pace: s } : {}), ...(advice ? { advice } : {}) };
  };

  // 1. the model the table asks for
  const fit1 = unheld.filter(fits(model));
  if (fit1.length) return go(1, model, best(fit1), "fits");

  // 3. one step down at a time, never below the floor, never for a size that keeps its model
  const rank = cfg.models.indexOf(model), floor = Math.max(cfg.models.indexOf(cfg.floor), 0);
  if (rank > 0 && !(cfg.noStepDown ?? []).includes(size))
    for (let i = rank - 1; i >= floor; i--) {
      const fit3 = unheld.filter(fits(cfg.models[i]));
      if (fit3.length) return go(3, cfg.models[i], best(fit3), `${model} has no room anywhere, stepped down to ${cfg.models[i]}`);
    }


  // when does an account fit again: the later of the reset times of the windows that block it
  const blockedUntil = (x) => {
    const [lf, lw] = limitsFor(x.acc.key, model);
    const weekFull = st(x) && x.acc.key !== reserveKey ? st(x) === "out" : x.r.week >= lw;
    const t = [x.r.five >= lf ? x.r.fiveResets : null, weekFull ? x.r.weekResets : null].filter((v) => Number.isFinite(v));
    return t.length ? Math.max(...t) : null;
  };
  const times = readable.map(blockedUntil).filter((t) => t && t > now);
  times.push(...deadlines);
  const waitUntil = times.length ? Math.min(...times) : now + 60 * 60_000;
  const why = [...readable.map(reading), ...readable.map((x) => brake(x).why).filter(Boolean)].join("; ");

  // 5. wait for the reset
  return { ...base(readable[0].acc, { why: `no account has room (${why}); waits for the limit to reset at ${iso(waitUntil)}` }), rung: 5, hold: true, waitUntil: iso(waitUntil) };
}

const localHold = (kind) => ({ kind, role: null, provider: null, model: null, account: null, builder: null, hold: true, rung: 5, waitUntil: null, why: 'Local decision only; no model can approve or merge.' });

export function route(job, { usage, config = loadRouteConfig(), now = Date.now(), running = 0, history, results } = {}) {
  if (localDecision(job.kind)) return localHold(job.kind);
  const cfg = { ...DEFAULTS, ...config };
  try {
    const legacy = cfg.providers === undefined && !cfg.otherBuilder?.enabled && !cfg.requirements && !cfg.engine && !job.needs?.length && !job.exclude?.length && rolePick(cfg, roleFor(job)) === 'auto';
    if (legacy) {
      let dp = null; try { dp = dataPick(cfg, job.kind, job.size, firstModel(cfg, job.kind, job.size), results, { lowRisk: job.lowRisk === true, seed: job.target ?? "" }); } catch {}
      const r = legacyRoute(job, { usage, config: cfg, now, running, history, startModel: dp?.model });
      return dp ? { ...r, why: r.why ? `${dp.why}; ${r.why}` : dp.why, modelData: { why: dp.why, rows: dp.rows }, ...(dp.trial ? { trial: true, checkBy: dp.checkBy } : {}) } : r;
    }
    return peerRoute(job, { usage, config: cfg, now, running, persist: history === undefined, history: history ?? (cfg.pace?.enabled === false ? [] : readHistory(30)) });
  } catch (e) {
    return { kind: job.kind, size: job.size ?? null, role: roleFor(job), provider: null, model: null, account: null, builder: 'claude', rung: 5, hold: true, waitUntil: null, why: `Route config needs attention: ${e.message}` };
  }
}

// Read-only dashboard data: never probes a CLI and never includes executable configuration.
export function routingState({ config = loadRouteConfig(), usage = readCache(), now = Date.now(), history = readHistory(30), recent } = {}) {
  const cfg = { ...DEFAULTS, ...config };
  try { const pu = readProviderUsage(cfg, usage), st = peerState(cfg, pu, now, history, route); const decisions = cfg.engine ? decisionsState({ config: cfg, usage, now, history, recent }) : null; let plan = null; try { plan = steerPlanState(cfg, pu, now, history); } catch {} return { ...st, ...(decisions ? { decisions } : {}), ...(plan ? { plan } : {}) }; }
  catch (e) { return { providers: [], roles: {}, error: `Route config needs attention: ${e.message}` }; }
}

// Each provider week against its pace, and its daily allowance: the panel's "pacing" field (docs/state-schema.md).
// null when pacing is off or nothing was read. Read-only (the baseline file aside); never throws.
//   allowance per window: { share, limit, ahead, spent, left, lastDay, nextAt, resetsAt, daysLeft, reserve, since,
//   next: { build: { fits, at }, review: { fits, at } } } and unusedAtLastReset: { at, unused } | null.
export function pacingState({ config = loadRouteConfig(), usage = readCache(), now = Date.now(), history } = {}) {
  try {
    const cfg = { ...DEFAULTS, ...config };
    if (cfg.pace?.enabled === false) return null;
    const persist = history === undefined;
    const rows = providerRooms(cfg, readProviderUsage(cfg, usage), now, history ?? readHistory(30), { persist }).filter((r) => r.valid && r.pace && r.pace.used != null);
    if (!rows.length) return null;
    const al = rows[0].al ?? {}, unused = persist ? unusedAtReset() : {};
    const next = (row, kind) => { const g = brakeOf(row.pace, kind, { allowance: row.al, buildsFirst: cfg.buildsFirst !== false, now, name: row.p.label }); return { fits: !g.hold, at: g.hold ? g.brake?.nextAt ?? null : null }; };
    return { target: (cfg.pace?.target ?? 98) / 100,
      allowance: { mode: spreading(al) ? "spread" : "free", on: spreading(al), aheadDays: al.aheadDays, keepForChatsPct: al.keepForChatsPct, fixesWait: !!al.fixesWait, buildsFirst: cfg.buildsFirst !== false, chat: al.chat ?? [], since: al.baseline?.on ? al.baseline.at : null },
      windows: rows.map((row) => { const { p, pace: w } = row; return { key: p.id, name: p.label, state: w.state, used: w.used, goal: w.goal, line: w.line,
        perHour: w.perHour, budgetPerHour: w.budgetPerHour, projected: w.projected, expires: w.expires, hoursLeft: w.hoursLeft, resetsAt: w.resetsAt, runsOut: !!w.runsOut, runsOutAt: w.runsOutAt ?? null, earlyH: w.earlyH ?? 0, early: !!w.early, why: w.why,
        allowance: w.allowance ? { ...w.allowance, nextClock: clockOf(w.allowance.nextAt, al.timeZone), next: { build: next(row, "build"), review: next(row, "review") } } : null,
        unusedAtLastReset: unused?.[p.id] ?? null }; }) };
  } catch { return null; }
}

// The run-out warning as ONE card for every provider whose week, at the recent rate, runs out more than a day before
// its reset. A heads-up (owner "info": shown, not counted as needing you) unless one runs out within a day (then
// owner "you"). Nothing in it is broken, so it carries no hand-off (noHandoff). The words change at most once a day.
// Buttons, each saying what it does: Pause all, Pause reviews only, Focus, and in Run free "Make it last until reset"
// (switches the usage mode; never styled as the main action).
// memory: a file that keeps the card's words for the rest of the day, so a moving 6 hour rate does not rewrite it
// (and re-raise it) on every reading: the same providers keep the same words until midnight, and the owner only
// goes up (Heads-up to Needs you) within a day.
export function runOutCards(pacing, { now = Date.now(), memory = null } = {}) {
  const cards = runOutCardsNow(pacing, { now });
  if (!memory) return cards;
  const day = new Date(now).toDateString(), c = cards[0];
  let saved = null; try { saved = JSON.parse(readFileSync(memory, "utf8")); } catch {}
  if (!c) { if (saved) try { writeFileSync(memory, "null"); } catch {} return []; }
  if (saved?.day === day && saved.providers === c.providers.join(",")) Object.assign(c, { text: saved.text, notes: saved.notes, actions: saved.actions, owner: saved.owner === "you" ? "you" : c.owner });
  try { writeFileSync(memory, JSON.stringify({ day, providers: c.providers.join(","), text: c.text, notes: c.notes, actions: c.actions, owner: c.owner })); } catch {}
  return cards;
}
export function runOutCardsNow(pacing, { now = Date.now() } = {}) {
  const ws = (pacing?.windows ?? []).filter((w) => w.early && w.runsOutAt && w.state !== "out");
  if (!ws.length) return [];
  const spread = pacing.allowance?.mode === "spread";
  const day = (t) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(t);
  const each = ws.map((w, i) => `${w.name}${i ? "" : " runs out"} on ${day(w.runsOutAt)} (its week resets ${day(w.resetsAt)})`);
  const lasts = ws.map((w) => `${w.name} lasts until ${day(w.resetsAt)}`).join(" and ");
  const soon = ws.some((w) => w.runsOutAt - now < 24 * 3600_000);
  const make = `Make it last until reset: new builds and reviews wait for each provider's daily share, so ${lasts}; fixes, merges and Build first issues still run. Switch back in Settings > Usage and pacing.`;
  return [{ severity: "medium", owner: soon ? "you" : "info", key: "usage-runout", noHandoff: true, providers: ws.map((w) => w.key),
    text: `Usage: at this rate ${each.join(", and ")}.`,
    status: spread ? "Make it last until reset is on, so new jobs already wait for each day's share." : "Nothing is slowed down now (Run free). If you want it to last:",
    notes: ["Pause all: stops new builds and reviews on every provider until you switch them on again; running jobs finish.",
      "Pause reviews only: stops new reviews on every provider; builds and fixes keep going.",
      "Focus: on the Reviews page, review only the people you pick; the others wait.", ...(spread ? [] : [make])],
    actions: [{ label: "Pause all", verb: "pause", args: ["all"], help: "Stops new builds and reviews on every provider; running jobs finish." },
      { label: "Pause reviews only", verb: "pause", args: ["reviews"], help: "Stops new reviews on every provider; builds and fixes keep going." },
      { label: "Focus", go: "reviews", help: "Opens Reviews, where you pick whose PRs to review." },
      ...(spread ? [] : [{ label: "Make it last until reset", verb: "set", args: ["rule.allowance.mode", "spread"], help: `Slows new jobs so ${lasts}; fixes and Build first still run.` }])] }];
}

// ---- Provider engine view (config.engine): what sample jobs would get now, and the last real decisions. --------------
// The panel shows them in Who does what as providerRouting.decisions (docs/state-schema.md).
export const SAMPLE_JOBS = [{ kind: "build" }, { kind: "fix", size: "light" }, { kind: "fix", size: "critical" }, { kind: "build", size: "critical" }, { kind: "fix", size: "screens" }];
export const decisionsFile = () => `${dataDir()}/provider-decisions.jsonl`;
const nameOf = (config, provider, model) => { try { return providersFor(config).find((p) => p.id === provider)?.models.find((m) => m.id === model)?.name ?? model; } catch { return model; } };
export const decisionBrief = (config, r) => ({ provider: r.provider ?? null, providerLabel: r.accountLabel ?? r.provider ?? null, model: r.model ?? null, modelName: r.model ? nameOf(config, r.provider, r.model) : null, hold: !!r.hold, why: r.why ?? null, candidates: r.candidates ?? [] });
// Appends one routed job (engine on) to the decisions log; trims it past 2 MB. Never throws.
export function recordDecision(r, target = null, { file = decisionsFile(), config = loadRouteConfig(), at = new Date().toISOString() } = {}) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify({ at, target: target == null ? null : String(target), kind: r.kind, lane: r.size ?? null, ...decisionBrief(config, r) }) + "\n");
    if (statSync(file).size > 2_000_000) writeFileSync(file, readFileSync(file, "utf8").trim().split("\n").slice(-2000).join("\n") + "\n");
  } catch {}
}
// { now: [one line per sample job], recent: [newest first, up to 15] }, or null when the config has no engine. Pure apart
// from reading the decisions log; never throws.
// `recent`: pass a list to use instead of the log (the demo does).
export function decisionsState({ config = loadRouteConfig(), usage = readCache(), now = Date.now(), history = readHistory(30), file = decisionsFile(), limit = 15, recent: given } = {}) {
  const cfg = { ...DEFAULTS, ...config };
  if (!cfg.engine) return null;
  try {
    const u = readProviderUsage(cfg, usage);
    const rows = SAMPLE_JOBS.map((job) => ({ kind: job.kind, lane: job.size ?? null, ...decisionBrief(cfg, route(job, { usage: u, config: cfg, now, history })) }));
    let recent = Array.isArray(given) ? given.slice(0, limit) : [];
    if (!Array.isArray(given)) try { recent = readFileSync(file, "utf8").trim().split("\n").slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse(); } catch {}
    return { now: rows, recent };
  } catch (e) { return { now: [], recent: [], error: `Route config needs attention: ${e.message}` }; }
}

// Convenience for a brain: read the meter (cached) and route. Never throws; any failure gives the no-reading answer.
export async function routeNow(job, { config, running = 0, force = false, providerPauses } = {}) {
  if (localDecision(job.kind)) return localHold(job.kind);
  const cfg = config ?? loadRouteConfig();
  let usage = null;
  try { usage = readProviderUsage(cfg, await readUsage({ config: cfg, force })); await refreshAuto(cfg, usage); }
  catch (e) { return { kind: job.kind, role: roleFor(job), provider: null, model: null, account: null, builder: 'claude', rung: 5, hold: true, waitUntil: null, why: `Route config or meter needs attention: ${e.message}` }; }
  return route(job, { usage: { ...usage, providerPauses }, config: cfg, running });
}

if (/route\.mjs$/.test(process.argv[1] ?? "")) {
  const args = process.argv.slice(2);
  const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const skip = new Set(["--config", "--running"].flatMap((n) => { const i = args.indexOf(n); return i >= 0 ? [i, i + 1] : []; }));
  const pos = args.filter((a, i) => !a.startsWith("--") && !skip.has(i));
  if (!pos[0]) { console.error("usage: node core/route.mjs <kind> [size] [--json] [--config file] [--running N]"); process.exit(2); }
  const r = await routeNow({ kind: pos[0], size: pos[1] }, { config: loadRouteConfig(val("--config")), running: Number(val("--running") ?? 0) });
  console.log(args.includes("--json") ? JSON.stringify(r, null, 1) : `${r.hold ? (r.draftOnly ? `DRAFT (${r.draftOnly}), ` : "HOLD, ") : ""}${r.model} on ${r.account} (rung ${r.rung}): ${r.why}`);
}
