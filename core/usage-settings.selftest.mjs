// node core/usage-settings.selftest.mjs: the daily allowance settings, the job environment and the builds-first marker.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.PITWALL_DATA = mkdtempSync(join(tmpdir(), "pitwall-usage-"));
const U = await import("./usage-settings.mjs");
const { loadRouteConfig } = await import("./config.mjs");
const { codexDecision } = await import("../reviewer/plan.mjs");
const { mergeStates } = await import("../brains/merge.mjs");

const checks = [];
const check = (name, ok, got) => checks.push({ name, ok: Boolean(ok), got });
const refused = (key, value) => { try { U.setUsageSetting(key, value); return false; } catch { return true; } };

check("1 defaults: Run free, 2 days ahead and nothing kept for chats when spreading, fixes never wait, builds first, advisor for critical only", (() => { const v = U.usageValues(); return v["allowance.mode"] === "free" && v["allowance.aheadDays"] === 2 && v["allowance.keepForChatsPct"] === 0 && v["allowance.fixesWait"] === false && v["route.buildsFirst"] === true && v["jobs.advisor"] === "critical"; })());
check("2 a saved value reaches the route config", (() => { U.setUsageSetting("rule.allowance.mode", "spread"); U.setUsageSetting("rule.allowance.aheadDays", "0"); U.setUsageSetting("allowance.keepForChatsPct", "20"); U.setUsageSetting("route.buildsFirst", "false"); const c = loadRouteConfig(); return c.allowance.aheadDays === 0 && c.allowance.keepForChatsPct === 20 && c.allowance.mode === "spread" && c.buildsFirst === false && c.pace.target === 98; })());
check("3 refused: unknown and removed keys, a word for a switch, out of range, a fraction, a choice not offered", refused("pace.target", "50") && refused("pace.brake", "true") && refused("pace.runsOutMarginH", "6") && refused("allowance.on", "true") && refused("allowance.mode", "slow") && refused("allowance.aheadDays", "7") && refused("allowance.keepForChatsPct", "1.5") && refused("jobs.advisor", "sometimes") && refused("route.roles.builder.pick", "auto"));
writeFileSync(U.usageSettingsFile(), JSON.stringify({ "allowance.mode": "off", "allowance.aheadDays": 999, "providers": [{ id: "x" }], "jobs.advisor": "always" }));
check("4 a hand-edited file: wrong shapes and other keys are ignored", (() => { const s = U.readUsageSettings(); return !("allowance.mode" in s) && !("allowance.aheadDays" in s) && !("providers" in s) && s["jobs.advisor"] === "always"; })(), U.readUsageSettings());
writeFileSync(U.usageSettingsFile() + ".old", JSON.stringify({ "pace.brake": false, "pace.runsOutHoldsFixes": true, "pace.holdReviewsWhenFast": false, "pace.runsOutMarginH": 6 }));
check("4b settings saved before 2.28.0: hold fixes = fixes wait; the brake keys are dropped (Run free stays the mode)", (() => { const s = U.readUsageSettings(U.usageSettingsFile() + ".old"); return s["allowance.fixesWait"] === true && Object.keys(s).length === 1; })(), U.readUsageSettings(U.usageSettingsFile() + ".old"));
check("5 defaults resets only these keys and keeps a copy", (() => { const gone = U.resetUsageSettings(); const left = JSON.parse(readFileSync(U.usageSettingsFile(), "utf8")); return gone.length === 1 && left.providers && !("jobs.advisor" in left); })());
const d = { "jobs.advisor": "critical", "jobs.pinSubagents": true };
check("6 job env: no advisor outside critical work, subagents on the job's model", (() => { const a = U.jobEnv("sonnet", "light", d), b = U.jobEnv("opus", "critical", d), c = U.jobEnv("opus", "light", { ...d, "jobs.advisor": "always", "jobs.pinSubagents": false }); return a.CLAUDE_CODE_DISABLE_ADVISOR_TOOL === "1" && a.CLAUDE_CODE_SUBAGENT_MODEL === "sonnet" && !b.CLAUDE_CODE_DISABLE_ADVISOR_TOOL && !c.CLAUDE_CODE_DISABLE_ADVISOR_TOOL && !c.CLAUDE_CODE_SUBAGENT_MODEL; })());
check("6b TokenEconomizer off for jobs: TE_DISABLE=1; on: nothing added", U.jobEnv("opus", "light", { ...d, "jobs.tokenEconomizer": false }).TE_DISABLE === "1" && !U.jobEnv("opus", "light", { ...d, "jobs.tokenEconomizer": true }).TE_DISABLE);
check("6c holdout: the share of jobs without TokenEconomizer runs with TE_DISABLE=1, the rest without it, 0 keeps it in every job, off wins",
  U.teEnv({ ...d, "jobs.tokenEconomizer": true, "jobs.tokenEconomizerHoldout": 20 }, () => 0.1).TE_DISABLE === "1"
  && !U.teEnv({ ...d, "jobs.tokenEconomizer": true, "jobs.tokenEconomizerHoldout": 20 }, () => 0.5).TE_DISABLE
  && !U.teEnv({ ...d, "jobs.tokenEconomizer": true, "jobs.tokenEconomizerHoldout": 0 }, () => 0).TE_DISABLE
  && U.teEnv({ ...d, "jobs.tokenEconomizer": false, "jobs.tokenEconomizerHoldout": 0 }, () => 0.99).TE_DISABLE === "1");
check("6d one decision per job: jobEnv uses the answer it is given", U.jobEnv("opus", "light", { ...d, "jobs.tokenEconomizer": true }, { TE_DISABLE: "1" }).TE_DISABLE === "1" && !U.jobEnv("opus", "light", { ...d, "jobs.tokenEconomizer": true }, {}).TE_DISABLE);
check("6e holdout defaults to 20%, shows only while TokenEconomizer is on, and refuses more than 50", U.usageValues()["jobs.tokenEconomizerHoldout"] === 20 && U.USAGE_CATALOG.find((r) => r.key === "jobs.tokenEconomizerHoldout").showWhen.key === "jobs.tokenEconomizer" && refused("jobs.tokenEconomizerHoldout", "60"));
check("7 the builder's busy marker: set, read back, cleared", (() => { U.markBuilderBusy({ kind: "build", target: 12 }); const on = U.builderBusy(); U.markBuilderBusy(null); return on?.kind === "build" && on.target === "12" && U.builderBusy() === null; })());
check("8 an old busy marker counts as idle", (() => { writeFileSync(U.builderBusyFile(), JSON.stringify({ kind: "fix", at: new Date(Date.now() - 20 * 60_000).toISOString() })); return U.builderBusy() === null; })());
const cfg = { codex: { enabled: true, weekCap: 90 } };
const al = (left, nextClock = "00:00") => ({ on: true, allowance: { left, nextClock } });
check("9 Codex second look obeys the daily allowance (critical keeps one while any is left)", !codexDecision({ lane: "light", cfg, weekUsedPct: 30, pace: al(0.001) }).use
  && codexDecision({ lane: "critical", cfg, weekUsedPct: 30, pace: al(0.001) }).use
  && !codexDecision({ lane: "critical", cfg, weekUsedPct: 30, pace: al(0) }).use
  && /next share at 00:00/.test(codexDecision({ lane: "light", cfg, weekUsedPct: 30, pace: al(0) }).why)
  && codexDecision({ lane: "light", cfg, weekUsedPct: 30, pace: { on: false, allowance: { left: 0 } } }).use);
const both = mergeStates({ rules: { catalog: [{ key: "builder.a" }, ...U.USAGE_CATALOG], values: {} }, pacing: { windows: [{ key: "a" }] } }, { rules: { catalog: [{ key: "reviewer.b" }, ...U.USAGE_CATALOG], values: {} }, pacing: { windows: [{ key: "a" }] } });
check("10 the combined brain shows each shared setting once and one pace plan", both.rules.catalog.length === 2 + U.USAGE_CATALOG.length && both.pacing.windows.length === 1, both.rules.catalog.length);

let failed = 0;
for (const c of checks) { if (!c.ok) failed++; console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : "\n     got " + JSON.stringify(c.got)}`); }
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
