// The daily allowance and builds-first settings the panel can change (Settings > Usage and pacing). Shared by both starter
// brains: one catalog, one file (<data folder>/usage-settings.json), read by loadRouteConfig into config.allowance
// and config.buildsFirst. Only these keys and value shapes are accepted; nothing else in the file is ever merged.
import { readFileSync, mkdirSync, writeFileSync, renameSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const folder = () => process.env.PITWALL_DATA || join(homedir(), ".claude", "control-panel");
export const usageSettingsFile = () => join(folder(), "usage-settings.json");
const SECTION = "Usage and pacing";
export const USAGE_CATALOG = [
  { key: "allowance.mode", section: SECTION, type: "choice", default: "free", choices: ["free", "spread"], choiceLabels: { free: "Run free", spread: "Make it last until reset" }, label: "Usage mode",
    help: "Run free: nothing is slowed down by pace. Jobs run until a provider is really out (100% of its week or 5 hour window), or until a pause mark your brain sets (such as a usage pause at 95%), then move to another provider with room. If a week would run out more than a day before its reset, the Overview warns you and offers Pause all, Pause reviews, Focus and Make it last until reset. Make it last until reset: each provider gets a daily share of its week (the room left divided by the days to its reset); work starts while today's share has room, and unspent room rolls into the next days." },
  { key: "allowance.aheadDays", section: SECTION, type: "num", default: 2, min: 0, max: 6, unit: "days", label: "Spend ahead", showWhen: { key: "allowance.mode", is: ["spread"] },
    help: "On a busy day a provider may use today's share plus this many future days' shares; later days get less. On the last day before a reset the whole room is spendable, so nothing is left unused. 0 keeps every day to an even share." },
  { key: "allowance.keepForChatsPct", section: SECTION, type: "num", default: 0, min: 0, max: 50, unit: "%", label: "Keep for my own chats", showWhen: { key: "allowance.mode", is: ["spread"] },
    help: "Background jobs leave this much of the week free on the account your own chats use (the reserve account in the route config, else the first account). 0: off." },
  { key: "route.buildsFirst", section: SECTION, type: "bool", default: true, label: "Builds before reviews",
    help: "When jobs compete for a slot: critical work, then fixes and merges, then new builds, then reviews. While a build runs the reviewer starts one review at a time, and in Make it last until reset a review leaves the cost of one build in today's share." },
  { key: "allowance.fixesWait", section: SECTION, type: "bool", default: false, label: "Fixes wait for the allowance too", showWhen: { key: "allowance.mode", is: ["spread"] },
    help: "Off: fixes and finishes on open pull requests always start (their spend still counts). On: they wait like new builds when today's allowance is used." },
  { key: "jobs.advisor", section: SECTION, type: "choice", dropdown: true, default: "critical", choices: ["critical", "always", "never"],
    choiceLabels: { critical: "Critical work only", always: "Every job", never: "Never" }, label: "Claude advisor in background jobs",
    help: "Claude Code's advisor tool sends the whole conversation to a stronger model on every call, without the prompt cache, so it costs a lot in long unattended jobs. Critical work only: builds, fixes and reviews on the critical lane keep it; every other background job runs without it." },
  { key: "jobs.tokenEconomizer", section: SECTION, type: "bool", default: true, label: "Use TokenEconomizer in background jobs",
    help: "When Microsoft's TokenEconomizer plugin is installed (AI efficiency on the Limits page), the jobs Pitwall starts use it like your own sessions do; prune proposals stay proposals. Off: jobs run with TE_DISABLE=1. It was tested with Claude Code 2.1.300 to 2.1.329 and fails open, so a newer Claude Code only loses its help." },
  { key: "jobs.tokenEconomizerHoldout", section: SECTION, type: "num", default: 20, min: 0, max: 50, unit: "%", label: "Jobs that run without TokenEconomizer, to compare",
    showWhen: { key: "jobs.tokenEconomizer", is: [true] },
    help: "While TokenEconomizer is on, this share of background jobs, picked at random, runs without it (TE_DISABLE=1). AI efficiency on the Limits page then has runs with and without it for each job kind, so you can see whether it saves anything. 0: every job uses it." },
  { key: "jobs.pinSubagents", section: SECTION, type: "bool", default: true, label: "Subagents use the job's model",
    help: "Agents a background job starts (checks, cross-checks, challenges) run on the model the router picked for the job, never a stronger one." },
];
const byKey = Object.fromEntries(USAGE_CATALOG.map((r) => [r.key, r]));
export const isUsageKey = (key) => Object.hasOwn(byKey, String(key).replace(/^rule\./, ""));

// Settings saved before 2.28.0 (the pace brake): "also hold fixes" becomes "fixes wait too". The brake itself is gone
// (Run free is the default; Make it last until reset is the new way to slow down), so its other keys are ignored.
export const MIGRATED = { "pace.runsOutHoldsFixes": "allowance.fixesWait" };
export function readUsageSettings(file = usageSettingsFile()) {
  let saved; try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { return {}; }
  if (saved && typeof saved === "object") for (const [old, k] of Object.entries(MIGRATED)) if (!(k in saved) && typeof saved[old] === "boolean") saved = { ...saved, [k]: saved[old] };
  const out = {};
  for (const r of USAGE_CATALOG) {
    const v = saved?.[r.key];
    if (r.type === "bool" ? typeof v === "boolean" : r.type === "choice" ? r.choices.includes(v) : Number.isInteger(v) && v >= r.min && v <= r.max) out[r.key] = v;
  }
  return out;
}
// Current value of every key: saved, else the default.
export const usageValues = (file) => ({ ...Object.fromEntries(USAGE_CATALOG.map((r) => [r.key, r.default])), ...readUsageSettings(file) });

// { allowance: {...}, buildsFirst } for loadRouteConfig; only the keys that were saved, so a config file value still applies.
export function usageConfig(file) {
  const s = readUsageSettings(file), allowance = {};
  for (const [k, v] of Object.entries(s)) if (k.startsWith("allowance.")) allowance[k.slice(10)] = v;
  return { allowance, ...("route.buildsFirst" in s ? { buildsFirst: s["route.buildsFirst"] } : {}) };
}
// TokenEconomizer for one job, on every provider: off when the switch is off, and off in the holdout share of jobs
// while it is on (jobs.tokenEconomizerHoldout), so the AI efficiency records hold runs without it to compare with.
// Decide it once per job and pass the same result to jobEnv and to the run's record.
export function teEnv(values = usageValues(), rand = Math.random) {
  if (values["jobs.tokenEconomizer"] === false) return { TE_DISABLE: "1" };
  const share = Number(values["jobs.tokenEconomizerHoldout"] ?? 0);
  return share > 0 && rand() * 100 < share ? { TE_DISABLE: "1" } : {};
}

// The environment a background Claude job adds (jobs.advisor, jobs.pinSubagents, TokenEconomizer). size: the job's lane.
export function jobEnv(model, size, values = usageValues(), te = teEnv(values)) {
  const env = {};
  const adv = values["jobs.advisor"];
  if (adv === "never" || (adv !== "always" && size !== "critical")) env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL = "1";
  if (values["jobs.pinSubagents"] !== false && model) env.CLAUDE_CODE_SUBAGENT_MODEL = String(model);
  if (te?.TE_DISABLE === "1") env.TE_DISABLE = "1";
  return env;
}

// Validates one panel value; throws with a plain sentence when it does not fit. Returns the saved value.
export function setUsageSetting(key, raw, file = usageSettingsFile()) {
  const k = String(key).replace(/^rule\./, ""), r = byKey[k];
  if (!r) throw new Error(`${key} is not a usage setting`);
  const text = String(raw ?? "");
  let v;
  if (r.type === "bool") { if (!/^(true|false)$/.test(text)) throw new Error(`${r.label} is On or Off`); v = text === "true"; }
  else if (r.type === "choice") { if (!r.choices.includes(text)) throw new Error(`${r.label} is one of ${r.choices.join(", ")}`); v = text; }
  else { v = Number(text); if (!/^\d{1,3}$/.test(text) || !Number.isInteger(v) || v < r.min || v > r.max) throw new Error(`${r.label} is a whole number from ${r.min} to ${r.max}`); }
  let saved = {}; try { saved = JSON.parse(readFileSync(file, "utf8")); } catch {}
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) saved = {};
  saved[k] = v;
  mkdirSync(folder(), { recursive: true });
  writeFileSync(file + ".tmp", JSON.stringify(saved, null, 1)); renameSync(file + ".tmp", file);
  return v;
}
// Every usage setting back to its default; a copy of the old file is kept next to it. Returns the labels reset.
export function resetUsageSettings(file = usageSettingsFile()) {
  const s = readUsageSettings(file), gone = USAGE_CATALOG.filter((r) => r.key in s).map((r) => r.label);
  if (!gone.length || !existsSync(file)) return [];
  copyFileSync(file, file + ".bak-" + new Date().toISOString().replace(/[-:]/g, "").slice(0, 13));
  let saved = {}; try { saved = JSON.parse(readFileSync(file, "utf8")); } catch {}
  for (const r of USAGE_CATALOG) delete saved[r.key];
  writeFileSync(file + ".tmp", JSON.stringify(saved, null, 1)); renameSync(file + ".tmp", file);
  return gone;
}

// The builder's running-job marker, so the reviewer can give builds the room first (route.buildsFirst).
export const builderBusyFile = () => join(folder(), "builder-busy.json");
export function markBuilderBusy(job) {
  try {
    if (!job) { if (existsSync(builderBusyFile())) writeFileSync(builderBusyFile(), "{}"); return; }
    mkdirSync(folder(), { recursive: true });
    writeFileSync(builderBusyFile(), JSON.stringify({ kind: job.kind, target: String(job.target ?? ""), at: new Date().toISOString() }));
  } catch {}
}
// The builder's job when one ran within the last 15 minutes (its tick refreshes the marker), else null.
export function builderBusy(now = Date.now()) {
  try { const b = JSON.parse(readFileSync(builderBusyFile(), "utf8")); return b?.kind && now - Date.parse(b.at) < 15 * 60_000 ? b : null; } catch { return null; }
}
