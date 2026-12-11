#!/usr/bin/env node
// Usage router: which model and which Claude account a job runs on, from what is left of each account's limits.
//
//   node core/route.mjs <kind> [size] [--json] [--config file] [--running N]
//
// route({ kind, size }, { usage, config, now, running }) is a pure function (the reading is passed in). It returns
//   { model, account, accountLabel, configDir, tokenEnv, rung, hold, why, waitUntil, advice?, draftOnly? }
// The fallback ladder, tried in order:
//   1  same model, on the account with the most room (the first account listed wins a tie)
//   2  fewer jobs at once. Advisory only: `advice` says so when the account is close to its caps; nothing is held
//   3  one model step down at a time, never below config.floor, never for a size in config.noStepDown
//   4  another tool drafts (config.draftTool.enabled, off by default): hold the Claude job, say draftOnly
//   5  wait: hold until the earliest reset (`waitUntil`, ISO time)
// Pacing (config.pace, on by default, core/pace.mjs): each account's week is judged against a goal (98%) at its reset
// instead of the fixed week cap. "out" (at the goal) has no room; among accounts with room, one that is behind (its
// leftover would expire) gets the job first and one spending too fast gets it last; a job on an account that is behind
// uses config.ceiling (pace.liftModel). The 5 h caps and the reserve account are unchanged. Result: `pace` = that state.
// No fresh reading, or no readable account: rung 0, the first model and the first account, so a broken meter never
// stops work by itself.
import { loadRouteConfig } from "./config.mjs";
import { readUsage } from "./meter.mjs";
import { pacePlan, readHistory, SLOWNESS } from "./pace.mjs";
import { otherConfig, otherHasRoom, otherMatches } from "./other-builder.mjs";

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

export function route({ kind, size }, { usage, config = loadRouteConfig(), now = Date.now(), running = 0, history } = {}) {
  const cfg = config;
  const accounts = cfg.accounts;
  let model = firstModel(cfg, kind, size);
  const base = (acc, extra) => ({ kind, size: size ?? null, builder: "claude", model, account: acc.key, accountLabel: acc.label, configDir: acc.configDir, tokenEnv: acc.tokenEnv || "", rung: 0, hold: false, waitUntil: null, ...extra });
  const other = otherConfig(cfg.otherBuilder);
  const canOther = otherMatches(other, { kind, size }) && otherHasRoom(other, usage, now, cfg.staleMinutes);
  const goOther = (why) => ({ kind, size, builder: "other", tool: other.tool, model: other.tool, account: null, configDir: "", tokenEnv: "", rung: 4, hold: false, waitUntil: null, why: `${other.tool} builds: ${why}` });
  if (canOther && other.when === "always") return goOther("enabled for this kind and size; its allowance is below its caps or has no meter");
  const fresh = usage?.at && now - Date.parse(usage.at) <= cfg.staleMinutes * 60_000;
  const reads = accounts.map((acc) => ({ acc, r: fresh ? room(usage.accounts?.[acc.key], now) : null }));
  const readable = reads.filter((x) => x.r);
  if (!readable.length) return base(accounts[0], { why: `${fresh ? "no account could be read" : "no fresh usage reading"}: first model, first account, no limit check` });
  let plan = null;
  try { plan = pacePlan(usage, { history: history ?? (cfg.pace?.enabled === false ? [] : readHistory(30)), now, pace: cfg.pace, caps: Object.fromEntries(accounts.map((a) => [a.key, a.key === cfg.reserve?.account ? cfg.reserve.week / 100 : 1])) }); } catch {}
  const st = (x) => plan?.[x.acc.key]?.state ?? null;
  if (canOther && other.when === "claudeLow" && readable.length === accounts.length && readable.every((x) => st(x) === "behind"))
    return goOther("every Claude account is behind its weekly pace");

  // Caps per model: a cheaper model uses less of a window, so config.caps.byModel may let it fill an account further.
  const capsFor = (m) => ({ ...cfg.caps, ...(cfg.caps.byModel?.[m] ?? {}) });
  // The reserved account is for your own sessions: jobs use it only while it is under the reserve levels.
  const reserveKey = cfg.reserve?.account;
  const limitsFor = (key, m) => (key === reserveKey ? [cfg.reserve.fiveHour / 100, cfg.reserve.week / 100] : [capsFor(m).fiveHour / 100, capsFor(m).week / 100]);
  // With pacing the week has room until it reaches its goal; the reserve account keeps its own week level.
  const fits = (m) => (x) => { const [lf, lw] = limitsFor(x.acc.key, m); const s = st(x); return x.r.five < lf && (s && x.acc.key !== reserveKey ? s !== "out" : x.r.week < lw); };
  const load = (x) => Math.max(x.r.five, x.r.week);
  const reading = (x) => `${x.acc.key} 5 h ${pct(x.r.five)}, week ${pct(x.r.week)}${st(x) ? ` (${st(x)})` : ""}`;
  const slow = (x) => SLOWNESS[st(x)] ?? 1;
  const best = (list) => list.reduce((b, x) => (slow(x) < slow(b) || (slow(x) === slow(b) && load(x) < load(b)) ? x : b));

  const go = (rung, m, x, why) => {
    const top = Math.max(...limitsFor(x.acc.key, m));
    const advice = load(x) >= 0.85 * top || (running > 0 && load(x) >= 0.7 * top)
      ? `rung 2 (advisory): ${x.acc.key} is close to its caps, run fewer jobs at once${running > 0 ? ` (${running} running)` : ""}` : null;
    const s = st(x);
    // Behind: the leftover would expire anyway, so the job may use the ceiling model.
    if (s === "behind" && (cfg.pace?.liftModel ?? true) && rung === 1 && cfg.models.indexOf(cfg.ceiling) > cfg.models.indexOf(m) && cfg.models.indexOf(m) >= 0) {
      why = `${why}; ${x.acc.key} is behind its pace, lifted ${m} to ${cfg.ceiling}`; m = cfg.ceiling;
    }
    return { ...base(x.acc, { why: `${why}; ${reading(x)}` }), model: m, rung, ...(s ? { pace: s } : {}), ...(advice ? { advice } : {}) };
  };

  // 1. the model the table asks for
  const fit1 = readable.filter(fits(model));
  if (fit1.length) return go(1, model, best(fit1), "fits");

  // 3. one step down at a time, never below the floor, never for a size that keeps its model
  const rank = cfg.models.indexOf(model), floor = Math.max(cfg.models.indexOf(cfg.floor), 0);
  if (rank > 0 && !(cfg.noStepDown ?? []).includes(size))
    for (let i = rank - 1; i >= floor; i--) {
      const fit3 = readable.filter(fits(cfg.models[i]));
      if (fit3.length) return go(3, cfg.models[i], best(fit3), `${model} has no room anywhere, stepped down to ${cfg.models[i]}`);
    }

  if (canOther && other.when === "claudeLow" && readable.length === accounts.length) return goOther("no Claude account has room for a permitted model");

  // when does an account fit again: the later of the reset times of the windows that block it
  const blockedUntil = (x) => {
    const [lf, lw] = limitsFor(x.acc.key, model);
    const weekFull = st(x) && x.acc.key !== reserveKey ? st(x) === "out" : x.r.week >= lw;
    const t = [x.r.five >= lf ? x.r.fiveResets : null, weekFull ? x.r.weekResets : null].filter((v) => Number.isFinite(v));
    return t.length ? Math.max(...t) : null;
  };
  const times = readable.map(blockedUntil).filter((t) => t && t > now);
  const waitUntil = times.length ? Math.min(...times) : now + 60 * 60_000;
  const soon = waitUntil - now <= cfg.waitIfResetWithinMinutes * 60_000;
  const why = readable.map(reading).join("; ");

  // 4. another tool drafts (off by default); a reset within minutes is cheaper to wait for
  const d = cfg.draftTool;
  if (d?.enabled && d.name && (d.kinds ?? []).includes(kind) && !soon)
    return { ...base(accounts[0], { why: `no Claude account has room (${why}); ${d.name} drafts, Claude checks after the reset` }), rung: 4, hold: true, draftOnly: d.name, waitUntil: iso(waitUntil) };

  // 5. wait for the reset
  return { ...base(readable[0].acc, { why: `no account has room (${why}); waits for the limit to reset at ${iso(waitUntil)}` }), rung: 5, hold: true, waitUntil: iso(waitUntil) };
}

// Convenience for a brain: read the meter (cached) and route. Never throws; any failure gives the no-reading answer.
export async function routeNow(job, { config, running = 0, force = false } = {}) {
  const cfg = config ?? loadRouteConfig();
  let usage = null;
  try { usage = await readUsage({ config: cfg, force }); } catch {}
  return route(job, { usage, config: cfg, running });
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
