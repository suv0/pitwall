#!/usr/bin/env node
// A Pitwall brain that runs the builder and the reviewer together. The panel runs one brain, so this one starts
// builder/brain.mjs and reviewer/brain.mjs, merges their state into one, and sends each button to the right part.
//
//   node brains/both.mjs [--builder-config file] [--reviewer-config file] --json
//   node brains/both.mjs pause|resume|stop builder|reviews|all
//   node brains/both.mjs build <issue>  |  note <text>          -> builder
//   node brains/both.mjs hold-merge <PR>  |  hold-keep <PR>     -> builder
//   node brains/both.mjs review <PR>  |  review-stop <PR>       -> reviewer
//   node brains/both.mjs review-unskip <PR>                    -> reviewer
//   node brains/both.mjs set rule.builder.<key> <value>         -> builder
//   node brains/both.mjs set rule.reviewer.<key> <value>        -> reviewer
//   node brains/both.mjs defaults                               -> both: every setting back to its default
//
// Point Pitwall at it in config.json:
//   "brain": ["node", "/path/to/brains/both.mjs", "--builder-config", "/path/builder.config.json", "--reviewer-config", "/path/reviewer.config.json"]
// A config flag is optional: without it that part reads BUILDER_CONFIG / REVIEWER_CONFIG or the default file next to its tick.
// If one part fails to answer, the other still shows, with a card saying which one is broken. Never calls GitHub itself.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeStates, route } from "./merge.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PARTS = {
  builder: { script: join(HERE, "..", "builder", "brain.mjs"), flag: "builder-config", label: "Builder" },
  reviewer: { script: join(HERE, "..", "reviewer", "brain.mjs"), flag: "reviewer-config", label: "Reviewer" },
};

// Own flags (--builder-config / --reviewer-config, "--flag value" or "--flag=value") come out; the rest is the call.
const own = {};
const REST = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const m = /^--(builder-config|reviewer-config)(?:=(.*))?$/.exec(argv[i]);
  if (!m) { REST.push(argv[i]); continue; }
  own[m[1]] = m[2] ?? argv[++i];
}
const argsFor = (name) => (own[PARTS[name].flag] ? ["--config", own[PARTS[name].flag]] : []);

function call(name, args, timeout) {
  const r = spawnSync(process.execPath, [PARTS[name].script, ...argsFor(name), ...args], { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 64 << 20, env: process.env });
  return { ok: r.status === 0, out: String(r.stdout ?? "").trim(), err: String(r.stderr ?? "").trim() || (r.error ? String(r.error.message) : "") };
}

const broken = (name, why) => ({ severity: "high", owner: "you", text: `The ${PARTS[name].label.toLowerCase()} part did not answer.`, status: `${why || "no output"}. The other part still works; run "node ${PARTS[name].script.split(String.fromCharCode(92)).join("/")} --json" yourself to see the error.` });

// ---- main ----------------------------------------------------------------------------------------------------------------
{
  const [verb, ...args] = REST;
  if (!verb || verb === "--json") {
    const states = {}, problems = [];
    for (const name of ["builder", "reviewer"]) {
      const r = call(name, ["--json"], 110_000);
      try { states[name] = JSON.parse(r.out); }
      catch { states[name] = {}; problems.push(broken(name, r.err.split(/\r?\n/)[0].slice(0, 200))); }
    }
    const merged = mergeStates(states.builder, states.reviewer);
    merged.needsYou = [...problems, ...merged.needsYou];
    console.log(JSON.stringify(merged));
    process.exit(0);
  }
  const plan = route(verb, args);
  if (plan.say) { console.log(plan.say); process.exit(0); }
  if (plan.error) { console.log(plan.error); process.exit(1); }
  const results = plan.map((p) => ({ ...p, ...call(p.name, p.args, 5 * 60_000) }));
  console.log(results.map((x) => x.out || x.err || `${x.name} gave no answer`).join(" "));
  process.exit(results.every((x) => x.ok) ? 0 : 1);
}
