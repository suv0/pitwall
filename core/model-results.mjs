// model-results.mjs: which model does each kind of work best for its cost, from recorded results (Shuvo, 2026-12-22:
// "pick the model and provider for each job by the type of work, best output for the least cost; nothing pinned").
// Pure: no files, no clock unless given. The same file is Pitwall core/model-results.mjs; the local collector
// (model-results-data.mjs) turns run folders and the review scorecard into records.
//
// A record: { kind, lane, model: "claude/opus" | "codex/max" | "qwen/qwen4-max" ..., at (ms), result: "ok" | "fail" |
//   "neutral" | "env", rework (number), usd (Claude list dollars or null), minutes (or null), target }
//   ok = shipped (a PR, a fix, a merge, a review no person had to add to); fail = failed, timed out, silent, an
//   undeliverable local patch, a review a person found more in; neutral = nothing to do, a question asked, skipped;
//   env = Docker down, stack unreachable, a panel stop, a checkout that could not be made: never the model's fault.
//
// A model qualifies for a (kind, lane) when it has at least minRuns judged runs, its success rate is no more than `margin`
// under today's pick's, the gap is not beyond noise (two-sample test, z one-sided), and its rework is not reworkMargin above.
// The pick is the cheapest qualified model the caller allows; too little data keeps today's pick.

export const LABEL = { "claude/opus": "Opus", "claude/fable": "Fable", "claude/sonnet": "Sonnet", "claude/haiku": "Haiku", "codex/max": "Codex Astra", "codex/strong": "Codex Sol", "qwen/qwen4-max": "Qwen" };
export const label = (m) => { const s = String(m), last = s.split("/").pop(); return LABEL[s] ?? LABEL[`claude/${s}`] ?? last.charAt(0).toUpperCase() + last.slice(1); };
export const providerOf = (m) => String(m).split("/")[0];
export const DEFAULTS = { windowDays: 45, minRuns: 15, z: 1.28, margin: 0.05, reworkMargin: 0.25 };

// Wilson interval for k successes in n tries.
export function wilson(k, n, z = DEFAULTS.z) {
  if (!n) return { lb: 0, ub: 1 };
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), s = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { lb: Math.max(0, (c - s) / d), ub: Math.min(1, (c + s) / d) };
}
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// The table: per "kind|lane", per model: runs judged, ok, fail, env (left out), neutral, rate, bounds, rework, dollars, minutes.
export function computeTable(records, { now = Date.now(), ...o } = {}) {
  const opt = { ...DEFAULTS, ...o }, since = now - opt.windowDays * 86400_000, cells = {};
  for (const r of records ?? []) {
    if (!r || !r.kind || !r.model || !(r.at >= since)) continue;
    // Each record counts in its own cell and in the kind's pooled cell ("build|*"), the fallback baseline.
    for (const key of [`${r.kind}|${r.lane ?? "unknown"}`, `${r.kind}|*`]) {
      const c = (cells[key] ??= {}), m = (c[r.model] ??= { runs: 0, ok: 0, fail: 0, env: 0, neutral: 0, rw: [], usd: [], min: [], targets: new Set() });
      if (r.result === "env") { m.env++; continue; }
      if (r.result === "neutral") { m.neutral++; continue; }
      if (r.result !== "ok" && r.result !== "fail") continue;
      m.runs++; m[r.result]++; if (r.target != null) m.targets.add(String(r.target));
      if (r.result === "ok") m.rw.push(Number(r.rework) || 0);
      if (Number.isFinite(r.usd)) m.usd.push(r.usd);
      if (Number.isFinite(r.minutes)) m.min.push(r.minutes);
    }
  }
  const out = {};
  for (const [key, c] of Object.entries(cells)) {
    out[key] = {};
    for (const [model, m] of Object.entries(c)) {
      const w = wilson(m.ok, m.runs, opt.z);
      out[key][model] = { runs: m.runs, ok: m.ok, fail: m.fail, env: m.env, neutral: m.neutral, targets: m.targets.size, rate: m.runs ? m.ok / m.runs : null, lb: w.lb, ub: w.ub,
        rework: avg(m.rw), usd: avg(m.usd), minutes: avg(m.min) };
    }
  }
  return { at: new Date(now).toISOString(), opts: opt, cells: out };
}

// Today's pick's numbers for a cell; too few runs in the lane -> the same model over every lane of the kind.
export function baseline(table, kind, lane, today) {
  const opt = { ...DEFAULTS, ...(table?.opts ?? {}) }, own = table?.cells?.[`${kind}|${lane ?? "unknown"}`]?.[today];
  if (own && own.runs >= opt.minRuns) return { ...own, scope: "lane" };
  const all = table?.cells?.[`${kind}|*`]?.[today];
  return all && all.runs >= opt.minRuns ? { ...all, scope: "kind" } : own ? { ...own, scope: "lane" } : null;
}

// Does `cand` qualify against `base` (today's pick) in one cell? { ok, reason }
export function qualifies(cand, base, opt = DEFAULTS) {
  if (!cand || cand.runs < opt.minRuns) return { ok: null, reason: `too little data (${runs(cand?.runs ?? 0)} of ${opt.minRuns})` };
  if (!base || base.runs < opt.minRuns) return { ok: null, reason: `too little data on today's pick (${runs(base?.runs ?? 0)} of ${opt.minRuns}) to compare` };
  // Worse = more than `margin` under today's rate on the face of it, or under it beyond noise (two-sample, z one-sided).
  const se = Math.sqrt((base.rate * (1 - base.rate)) / base.runs + (cand.rate * (1 - cand.rate)) / cand.runs) || 1e-9;
  if (cand.rate < base.rate - opt.margin) return { ok: false, reason: `${pc(cand.rate)} good against ${pc(base.rate)}` };
  if (base.rate - cand.rate > opt.z * se) return { ok: false, reason: `${pc(cand.rate)} good against ${pc(base.rate)}, worse beyond noise` };
  if (cand.rework != null && base.rework != null && cand.rework > base.rework + opt.reworkMargin) return { ok: false, reason: `needs ${cand.rework.toFixed(1)} later rounds against ${base.rework.toFixed(1)}` };
  return { ok: true, reason: `${pc(cand.rate)} good against ${pc(base.rate)}, ${cand.rate - base.rate > opt.margin ? "better" : "as good within noise"}` };
}
const pc = (x) => (x == null ? "?" : `${Math.round(x * 100)}%`);
const runs = (n) => `${n} run${n === 1 ? "" : "s"}`;
export const plural = (kind) => ({ fix: "fixes", finish: "finishes" })[kind] ?? `${kind}s`;
// "ships 90% of light builds"; a review "ships" when no person found more after it.
const ships = (rate, work, kind) => (kind === "review" ? `${pc(rate)} of ${work} left nothing for a person to add` : `ships ${pc(rate)} of ${work}`);
const usd = (x) => (x == null ? "?" : `$${x.toFixed(2)}`);

// The pick for one job. today = today's model ("claude/opus"); options = the models the caller may choose between
// (floor, ceiling and quality rules already applied); costOf(model) = expected dollars (falls back to the table).
// Models the data favours that the caller may not choose come back as questions, with their numbers.
export function decide(table, kind, lane, { today, options = [today], costOf = null, blocked = {}, what = null, only = null } = {}) {
  const opt = { ...DEFAULTS, ...(table?.opts ?? {}) }, cell = table?.cells?.[`${kind}|${lane ?? "unknown"}`] ?? {};
  const work = what ?? `${lane ? lane + " " : ""}${plural(kind)}`;
  const base = baseline(table, kind, lane, today), cost = (m) => costOf?.(m) ?? cell[m]?.usd ?? base?.usd ?? null;
  const verdicts = {}, questions = [];
  for (const m of new Set([...options, ...Object.keys(cell)])) if (m !== today && (!only || only(m))) verdicts[m] = qualifies(cell[m], base, opt);
  const cheaper = (m) => cost(m) != null && cost(today) != null && cost(m) < cost(today);
  // The data's favourite: the cheapest qualified model, among all it has seen.
  const pool = [today, ...Object.keys(verdicts).filter((m) => verdicts[m].ok)].filter((m) => cost(m) != null || m === today);
  pool.sort((a, b) => (cost(a) ?? Infinity) - (cost(b) ?? Infinity));
  for (const m of pool) if (m !== today && cheaper(m) && !options.includes(m))
    questions.push({ kind, lane: lane ?? null, model: m, today, why: blocked[m] ?? "outside the models this job may use",
      numbers: `${label(m)} ${verdicts[m].reason} over ${cell[m].runs} runs (${cell[m].targets} items), ${usd(cost(m))} a job against ${label(today)} ${usd(cost(today))}` });
  // A pricier model that ships more beyond noise: a note for the owner (the Settings ceiling decides, not the data).
  const better = [];
  for (const m of Object.keys(verdicts)) {
    const c = cell[m];
    if (!c || !base || c.runs < opt.minRuns || base.runs < opt.minRuns || options.includes(m)) continue;
    const se = Math.sqrt((base.rate * (1 - base.rate)) / base.runs + (c.rate * (1 - c.rate)) / c.runs) || 1e-9;
    if (c.rate - base.rate > opt.margin && c.rate - base.rate > opt.z * se)
      better.push({ kind, lane: lane ?? null, model: m, today, why: blocked[m] ?? "outside the models this job may use", numbers: `${label(m)} ships ${pc(c.rate)} over ${c.runs} runs against ${label(today)} ${pc(base.rate)}, at ${usd(cost(m))} a job against ${usd(cost(today))}` });
  }
  const pick = pool.find((m) => options.includes(m)) ?? today;
  let why;
  if (pick !== today) why = `${label(pick)}: ${ships(cell[pick].rate, work, kind)} (${label(today)} ${pc(base.rate)}) at ${usd(cost(pick))} a job against ${usd(cost(today))}`;
  else if (!base || base.runs < opt.minRuns) why = `too little data on ${label(today)} for ${work} (${runs(base?.runs ?? 0)}): kept ${label(today)}`;
  else {
    const others = Object.entries(verdicts).filter(([m]) => options.includes(m));
    const note = others.map(([m, v]) => `${label(m)} ${v.ok === null ? "too little data" : v.ok ? "not cheaper" : v.reason}`).join("; ");
    why = `${label(today)}: ${ships(base.rate, base.scope === "kind" ? `all ${plural(kind)}` : work, kind)} over ${base.runs} runs${base.usd != null ? ` at about ${usd(base.usd)}` : ""}${note ? ` (${note})` : ""}`;
  }
  return { model: pick, why, verdicts, questions, better, base: base ? { runs: base.runs, rate: base.rate, scope: base.scope } : null };
}

// Whether a provider may take this kind of work at all (Codex builds): ok true = qualified, false = worse beyond noise
// with enough data, null = too little data (the caller keeps today's behaviour).
export function providerVerdict(table, kind, lane, model, today) {
  const opt = { ...DEFAULTS, ...(table?.opts ?? {}) }, cell = table?.cells?.[`${kind}|${lane ?? "unknown"}`] ?? {};
  const base = baseline(table, kind, lane, today), v = qualifies(cell[model], base, opt);
  const what = `${lane ? lane + " " : ""}${plural(kind)}`;
  return { ...v, why: v.ok === null ? `too little data for ${label(model)} on ${what} (${runs(cell[model]?.runs ?? 0)}), kept today's rule` : `${label(model)} on ${what}: ${v.reason}${base?.scope === "kind" ? ` (${label(today)} over all ${plural(kind)})` : ""}` };
}
