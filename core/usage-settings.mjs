// The pace brake and builds-first settings the panel can change (Settings > Usage and pacing). Shared by both starter
// brains: one catalog, one file (<data folder>/usage-settings.json), read by loadRouteConfig into config.pace and
// config.buildsFirst. Only these keys and value shapes are accepted; nothing else in the file is ever merged.
import { readFileSync, mkdirSync, writeFileSync, renameSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const folder = () => process.env.PITWALL_DATA || join(homedir(), ".claude", "control-panel");
export const usageSettingsFile = () => join(folder(), "usage-settings.json");
const SECTION = "Usage and pacing";
export const USAGE_CATALOG = [
  { key: "pace.brake", section: SECTION, type: "bool", default: true, label: "Pace brake",
    help: "Each provider brakes on its own weekly pace. Spending too fast: new reviews on it wait and builds start one model down. On course to run out before its reset: new builds wait too, except issues you put first. Merges and the independent check of a build never brake." },
  { key: "pace.holdReviewsWhenFast", section: SECTION, type: "bool", default: true, label: "Hold reviews when spending too fast",
    help: "A review waits in the queue (never dropped) while the provider it would use spends too fast; another provider with room takes it. The Reviews page says why it waits." },
  { key: "pace.holdBuildsWhenRunsOut", section: SECTION, type: "bool", default: true, label: "Hold new builds when a week would run out",
    help: "At the last 24 hours' rate the week reaches 100% before it resets: new builds on that provider wait, except issues you put first. Fixes and finishes still start, one model down." },
  { key: "pace.runsOutHoldsFixes", section: SECTION, type: "bool", default: false, label: "Also hold fixes when a week would run out",
    help: "Off: fixes and finishes on open PRs still start, one model down. On: they wait like new builds." },
  { key: "pace.runsOutMarginH", section: SECTION, type: "num", default: 0, min: 0, max: 48, unit: "h", label: "Runs out margin",
    help: "Counts a week as running out when it would reach 100% at least this many hours before its reset. 0 means any time before the reset." },
  { key: "route.buildsFirst", section: SECTION, type: "bool", default: true, label: "Builds before reviews",
    help: "While the builder runs a job, the reviewer starts at most one review at a time, so builds keep their room. Critical work, then fixes and merges, then new builds, then reviews." },
  { key: "jobs.advisor", section: SECTION, type: "choice", dropdown: true, default: "critical", choices: ["critical", "always", "never"],
    choiceLabels: { critical: "Critical work only", always: "Every job", never: "Never" }, label: "Claude advisor in background jobs",
    help: "Claude Code's advisor tool sends the whole conversation to a stronger model on every call, without the prompt cache, so it costs a lot in long unattended jobs. Critical work only: builds, fixes and reviews on the critical lane keep it; every other background job runs without it." },
  { key: "jobs.tokenEconomizer", section: SECTION, type: "bool", default: true, label: "Use TokenEconomizer in background jobs",
    help: "When Microsoft's TokenEconomizer plugin is installed (AI efficiency on the Limits page), the jobs Pitwall starts use it like your own sessions do; prune proposals stay proposals. Off: jobs run with TE_DISABLE=1. It was tested with Claude Code 2.1.300 to 2.1.329 and fails open, so a newer Claude Code only loses its help." },
  { key: "jobs.pinSubagents", section: SECTION, type: "bool", default: true, label: "Subagents use the job's model",
    help: "Agents a background job starts (checks, cross-checks, challenges) run on the model the router picked for the job, never a stronger one." },
];
const byKey = Object.fromEntries(USAGE_CATALOG.map((r) => [r.key, r]));
export const isUsageKey = (key) => Object.hasOwn(byKey, String(key).replace(/^rule\./, ""));

export function readUsageSettings(file = usageSettingsFile()) {
  let saved; try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { return {}; }
  const out = {};
  for (const r of USAGE_CATALOG) {
    const v = saved?.[r.key];
    if (r.type === "bool" ? typeof v === "boolean" : r.type === "choice" ? r.choices.includes(v) : Number.isInteger(v) && v >= r.min && v <= r.max) out[r.key] = v;
  }
  return out;
}
// Current value of every key: saved, else the default.
export const usageValues = (file) => ({ ...Object.fromEntries(USAGE_CATALOG.map((r) => [r.key, r.default])), ...readUsageSettings(file) });

// { pace: {...}, buildsFirst } for loadRouteConfig; only the keys that were saved, so a config file value still applies.
export function usageConfig(file) {
  const s = readUsageSettings(file), pace = {};
  for (const [k, v] of Object.entries(s)) if (k.startsWith("pace.")) pace[k.slice(5)] = v;
  return { pace, ...("route.buildsFirst" in s ? { buildsFirst: s["route.buildsFirst"] } : {}) };
}
// The environment a background Claude job adds (jobs.advisor, jobs.pinSubagents). size: the job's lane.
export function jobEnv(model, size, values = usageValues()) {
  const env = {};
  const adv = values["jobs.advisor"];
  if (adv === "never" || (adv !== "always" && size !== "critical")) env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL = "1";
  if (values["jobs.pinSubagents"] !== false && model) env.CLAUDE_CODE_SUBAGENT_MODEL = String(model);
  if (values["jobs.tokenEconomizer"] === false) env.TE_DISABLE = "1";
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
