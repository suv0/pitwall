// The pure parts of brains/both.mjs: which part gets a verb, and how two states merge. No files, no processes.

// ---- which part gets which verb ------------------------------------------------------------------------------------------
const ROUTES = { "project-discover":"builder", "project-refresh":"builder", "project-select":"builder", "project-move":"builder", "project-schedule":"builder", build: "builder", priority: "builder", due: "builder", note: "builder", "hold-merge": "builder", "jam-pick": "builder", decide: "builder", "decide-all": "builder", "decide-list": "builder", "decide-drop": "builder", "hold-keep": "builder", review: "reviewer", "review-stop": "reviewer", "review-unskip": "reviewer", focus: "reviewer" };
const PART_NAMES = { builder: "builder", reviews: "reviewer" }; // the panel's part name -> the brain that owns it

export function route(verb, args) {
  if (["pause", "resume", "stop"].includes(verb)) {
    const part = args[0];
    if (part === "all") return [{ name: "builder", args: [verb, "all"] }, { name: "reviewer", args: [verb, "all"] }];
    if (PART_NAMES[part]) return [{ name: PART_NAMES[part], args: [verb, part] }];
    return { error: `this brain has the parts "builder" and "reviews" (or "all"), not "${part}"` };
  }
  if (verb === "set") {
    if (/^route\.roles\.(builder|reviewer|quick|live)\.(pick|fallbackToAuto)$/.test(args[0] ?? '')) return [{ name: 'builder', args: ['set', ...args] }];
    const m = /^(?:rule\.)?(builder|reviewer)\./.exec(args[0] ?? "");
    return m ? [{ name: m[1], args: ["set", ...args] }] : { error: `${args[0]} is not a setting of this brain (rule.builder.* or rule.reviewer.*)` };
  }
  if (verb === "defaults") return [{ name: "builder", args: ["defaults"] }, { name: "reviewer", args: ["defaults"] }];
  // Run anyway: the first argument names the kind of work, and so the part that owns it.
  if (verb === "run-anyway" || verb === "run-anyway-cancel") return args[0] === "build" ? [{ name: "builder", args: [verb, ...args] }] : args[0] === "review" ? [{ name: "reviewer", args: [verb, ...args] }] : { error: "run-anyway takes review or build first" };
  if (ROUTES[verb]) return [{ name: ROUTES[verb], args: [verb, ...args] }];
  if (verb === "meter") return { say: "This brain has no usage meters." };
  return { error: `${verb} is not supported by this brain` };
}

// ---- merging two states --------------------------------------------------------------------------------------------------
const isObj = (x) => x != null && typeof x === "object" && !Array.isArray(x);
const byTimeDesc = (a, b) => Date.parse(b.t ?? 0) - Date.parse(a.t ?? 0);

// Objects merge key by key, arrays join, anything else: the later part wins only when the earlier one has nothing.
function mergeValue(a, b) {
  if (a === undefined) return b;
  if (b === undefined) return a;
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
  if (isObj(a) && isObj(b)) { const o = { ...a }; for (const k of Object.keys(b)) o[k] = mergeValue(a[k], b[k]); return o; }
  return a ?? b;
}

export function mergeStates(b, r) {
  const out = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(r)])) out[k] = mergeValue(b[k], r[k]);
  // Both starter brains expose the same local route catalog; do not concatenate provider models.
  if (b.providerRouting || r.providerRouting) out.providerRouting = b.providerRouting ?? r.providerRouting;
  // needsYou: the same card from both (the shared GitHub-limit card) shows once, high severity first.
  const seen = new Set();
  out.needsYou = [...(b.needsYou ?? []), ...(r.needsYou ?? [])].filter((c) => !seen.has(c.text) && seen.add(c.text)).sort((x, y) => (y.severity === "high") - (x.severity === "high"));
  // accounts: both read the same usage meter, so one entry per account; what each part is doing is joined.
  const acc = new Map();
  for (const a of [...(b.accounts ?? []), ...(r.accounts ?? [])]) {
    const have = acc.get(a.key);
    acc.set(a.key, have ? { ...have, doingNow: [...(have.doingNow ?? []), ...(a.doingNow ?? [])] } : a);
  }
  if (acc.size) out.accounts = [...acc.values()]; else delete out.accounts;
  // rules: one catalog; values keep their full keys, so the two never clash.
  // Shared settings (core/usage-settings.mjs) come from both brains: each key shows once.
  const keys = new Set();
  out.rules = { reset: !!(b.rules?.reset && r.rules?.reset), catalog: [...(b.rules?.catalog ?? []), ...(r.rules?.catalog ?? [])].filter((x) => !keys.has(x?.key) && keys.add(x?.key)), values: { ...(b.rules?.values ?? {}), ...(r.rules?.values ?? {}) } };
  // Both read the same meter and history, so one pace plan.
  if (b.pacing || r.pacing) out.pacing = b.pacing ?? r.pacing;
  // history: the builder's builds, the reviewer's verdicts, and one activity list with both parts' lines.
  out.extra = { ...(b.extra ?? {}), ...(r.extra ?? {}), activity: [...(b.extra?.activity ?? []), ...(r.extra?.activity ?? [])].sort(byTimeDesc) };
  return out;
}
