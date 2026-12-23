// model-results.mjs: which model does each kind of work best for its cost, from recorded results (Shuvo, 2026-12-22:
// "pick the model and provider for each job by the type of work, best output for the least cost; nothing pinned").
// Pure: no files, no clock unless given. The same file is Pitwall core/model-results.mjs; the local collector
// (model-results-data.mjs) turns run folders and the review scorecard into records.
//
// A record: { kind, lane, model: "claude/opus" | "codex/max" | "qwen/max" ... (by family), version (the exact id, when known), trial, checked, at (ms), result: "ok" | "fail" |
//   "neutral" | "env", rework (number), usd (Claude list dollars or null), minutes (or null), target }
//   ok = shipped (a PR, a fix, a merge, a review no person had to add to); fail = failed, timed out, silent, an
//   undeliverable local patch, a review a person found more in; neutral = nothing to do, a question asked, skipped;
//   env = Docker down, stack unreachable, a panel stop, a checkout that could not be made: never the model's fault.
//
// Nothing is pinned (Shuvo, 2026-12-23: "fix no model to any work; before each job see which AIs have room and take the
// cheapest one proven good enough"). pickModel():
//   - proven = at least minRuns judged runs for this kind of work (this lane, or every lane of the kind when the lane is
//     thin; critical work only counts its own lane). A new version starts from its family's record and earns its own:
//     once it has minRuns runs of its own, only those count.
//   - the reference = the proven model with the best lower bound. A model qualifies when its success rate is no more than
//     `margin` under the reference's, not worse beyond noise (two-sample, z one-sided), its rework not reworkMargin above,
//     and its last recentDays are not worse than that (a regress moves the work to the next best by itself).
//   - the pick = the cheapest qualified model that can run the job and has room; nobody qualified -> the fallback (Opus).
//   - exploration: a small, deterministic share of low-risk jobs (never critical work) goes to an unproven model with room,
//     cheaper ones first. The run is a trial; its result counts only once a later check judged it (record.checked).

export const LABEL = { "claude/opus": "Opus", "claude/fable": "Fable", "claude/sonnet": "Sonnet", "claude/haiku": "Haiku", "codex/max": "Codex Astra", "codex/strong": "Codex Sol", "qwen/max": "Qwen", "qwen/flash": "Qwen Flash", "qwen/qwen4-max": "Qwen" };
export const label = (m) => { const s = String(m), last = s.split("/").pop(); return LABEL[s] ?? LABEL[`claude/${s}`] ?? last.charAt(0).toUpperCase() + last.slice(1); };
export const providerOf = (m) => String(m).split("/")[0];
export const DEFAULTS = { windowDays: 45, minRuns: 15, z: 1.28, margin: 0.05, reworkMargin: 0.25, recentDays: 10, recentMin: 6, exploreShare: 0.1 };

// Wilson interval for k successes in n tries.
export function wilson(k, n, z = DEFAULTS.z) {
  if (!n) return { lb: 0, ub: 1 };
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), s = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { lb: Math.max(0, (c - s) / d), ub: Math.min(1, (c + s) / d) };
}
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// The table: per "kind|lane", per model: runs judged, ok, fail, env (left out), neutral, rate, bounds, rework, dollars, minutes,
// the last recentDays (recent) and, when records name it, each version (versions). A trial run that no later check judged
// yet (trial true, checked not true) is counted apart as unchecked.
const bucket = () => ({ runs: 0, ok: 0, fail: 0, env: 0, neutral: 0, unchecked: 0, rRuns: 0, rOk: 0, rw: [], usd: [], min: [], targets: new Set() });
function add(m, r, recentSince) {
  if (r.trial && r.checked !== true) { m.unchecked++; return; }
  if (r.result === "env") { m.env++; return; }
  if (r.result === "neutral") { m.neutral++; return; }
  if (r.result !== "ok" && r.result !== "fail") return;
  m.runs++; m[r.result]++; if (r.target != null) m.targets.add(String(r.target));
  if (r.at >= recentSince) { m.rRuns++; if (r.result === "ok") m.rOk++; }
  if (r.result === "ok") m.rw.push(Number(r.rework) || 0);
  if (Number.isFinite(r.usd)) m.usd.push(r.usd);
  if (Number.isFinite(r.minutes)) m.min.push(r.minutes);
}
function stats(m, z) {
  const w = wilson(m.ok, m.runs, z);
  const o = { runs: m.runs, ok: m.ok, fail: m.fail, env: m.env, neutral: m.neutral, targets: m.targets.size, rate: m.runs ? m.ok / m.runs : null, lb: w.lb, ub: w.ub,
    rework: avg(m.rw), usd: avg(m.usd), minutes: avg(m.min), recent: { runs: m.rRuns, ok: m.rOk, rate: m.rRuns ? m.rOk / m.rRuns : null } };
  if (m.unchecked) o.unchecked = m.unchecked;
  return o;
}
export function computeTable(records, { now = Date.now(), ...o } = {}) {
  const opt = { ...DEFAULTS, ...o }, since = now - opt.windowDays * 86400_000, recentSince = now - opt.recentDays * 86400_000, cells = {};
  for (const r of records ?? []) {
    if (!r || !r.kind || !r.model || !(r.at >= since)) continue;
    // Each record counts in its own cell and in the kind's pooled cell ("build|*"), the fallback baseline.
    for (const key of [`${r.kind}|${r.lane ?? "unknown"}`, `${r.kind}|*`]) {
      const c = (cells[key] ??= {}), m = (c[r.model] ??= { ...bucket(), ver: {} });
      add(m, r, recentSince);
      if (r.version) add((m.ver[String(r.version)] ??= bucket()), r, recentSince);
    }
  }
  const out = {};
  for (const [key, c] of Object.entries(cells)) {
    out[key] = {};
    for (const [model, m] of Object.entries(c)) {
      out[key][model] = stats(m, opt.z);
      const vs = Object.entries(m.ver);
      if (vs.length) out[key][model].versions = Object.fromEntries(vs.map(([v, b]) => [v, stats(b, opt.z)]));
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

// Today's pick against the others in one cell (the older call; pickModel below is the router's). today = the model in use;
// options = the models the caller may choose between; costOf(model) = expected dollars (falls back to the table).
export function decide(table, kind, lane, { today, options = [today], costOf = null, what = null, only = null } = {}) {
  const opt = { ...DEFAULTS, ...(table?.opts ?? {}) }, cell = table?.cells?.[`${kind}|${lane ?? "unknown"}`] ?? {};
  const work = what ?? `${lane ? lane + " " : ""}${plural(kind)}`;
  const base = baseline(table, kind, lane, today), cost = (m) => costOf?.(m) ?? cell[m]?.usd ?? base?.usd ?? null;
  const verdicts = {};
  for (const m of new Set([...options, ...Object.keys(cell)])) if (m !== today && (!only || only(m))) verdicts[m] = qualifies(cell[m], base, opt);
  const pool = [today, ...Object.keys(verdicts).filter((m) => verdicts[m].ok && options.includes(m))].filter((m) => cost(m) != null || m === today);
  pool.sort((a, b) => (cost(a) ?? Infinity) - (cost(b) ?? Infinity));
  const pick = pool[0] ?? today;
  let why;
  if (pick !== today) why = `${label(pick)}: ${ships(cell[pick].rate, work, kind)} (${label(today)} ${pc(base.rate)}) at ${usd(cost(pick))} a job against ${usd(cost(today))}`;
  else if (!base || base.runs < opt.minRuns) why = `too little data on ${label(today)} for ${work} (${runs(base?.runs ?? 0)}): kept ${label(today)}`;
  else why = `${label(today)}: ${ships(base.rate, base.scope === "kind" ? `all ${plural(kind)}` : work, kind)} over ${base.runs} runs${base.usd != null ? ` at about ${usd(base.usd)}` : ""}`;
  return { model: pick, why, verdicts, base: base ? { runs: base.runs, rate: base.rate, scope: base.scope } : null };
}

// ---- The router's pick: nothing pinned ---------------------------------------------------------------------------
// Dollars a job when the table has none: a prepaid seat (Qwen) costs next to nothing per job, Claude by tier.
export const DEFAULT_COST = { "claude/haiku": 0.15, "claude/sonnet": 0.35, "claude/opus": 1.5, "claude/fable": 5, qwen: 0.05, codex: 0.8 };
export function costGuess(table, kind, lane, m) {
  const c = table?.cells?.[`${kind}|${lane ?? "unknown"}`]?.[m]?.usd ?? table?.cells?.[`${kind}|*`]?.[m]?.usd;
  if (c != null) return c;
  const s = String(m);
  return DEFAULT_COST[s] ?? DEFAULT_COST[`claude/${s}`] ?? (s.includes("/") ? DEFAULT_COST[providerOf(s)] : null) ?? null;
}
// One model's numbers for a kind of work. Its own version's once that has minRuns of its own; before that the family's
// (inherited). The lane's when proven there, else (not for critical work) every lane of the kind. unproven: too few.
export function statsOf(table, kind, lane, model, { current = {}, critical = false } = {}) {
  const opt = { ...DEFAULTS, ...(table?.opts ?? {}) }, ver = current?.[model];
  const scopes = [["lane", `${kind}|${lane ?? "unknown"}`], ...(critical ? [] : [["kind", `${kind}|*`]])];
  for (const [scope, key] of scopes) {
    const fam = table?.cells?.[key]?.[model];
    if (!fam) continue;
    const own = ver ? fam.versions?.[ver] : null;
    if (own && own.runs >= opt.minRuns) return { ...own, scope, version: ver };
    if (fam.runs >= opt.minRuns) return { ...fam, scope, ...(ver ? { version: ver, inherited: true, ownRuns: own?.runs ?? 0 } : {}) };
  }
  const lane0 = table?.cells?.[`${kind}|${lane ?? "unknown"}`]?.[model];
  return { ...(lane0 ?? { runs: 0, rate: null }), scope: "lane", unproven: true };
}
// Its last recentDays worse than `ref` by more than the margin AND beyond noise: it regressed. (Both, so a few unlucky
// runs inside the noise never move the work.)
export function regressed(s, ref, opt = DEFAULTS) {
  const r = s?.recent;
  if (!r || r.runs < opt.recentMin || !ref || ref.rate == null || r.rate == null) return false;
  const gap = ref.rate - r.rate, se = Math.sqrt((ref.rate * (1 - ref.rate)) / ref.runs + (r.rate * (1 - r.rate)) / r.runs) || 1e-9;
  return gap > opt.margin && gap > opt.z * se;
}
// A stable number in [0, 1) from a job's key, so the same job always gets the same answer (no dice).
export function share(seed) {
  let h = 2166136261;
  for (const ch of String(seed ?? "")) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return (h >>> 0) / 4294967296;
}
// candidates = every model this brain could run for the job; canRun(m) and hasRoom(m) say which may take it now (both
// default true); costOf(m) = dollars a job (default costGuess). critical = money, login, database, security, design
// screens, merges or anything triage marks critical: only proof in its own lane counts, and no trials. lowRisk = triage
// said so (never together with critical). seed = the job's key for the exploration share.
export function pickModel(table, kind, lane, { candidates = [], canRun = () => true, hasRoom = () => true, costOf = null, critical = false, lowRisk = false,
  seed = "", fallback = "claude/opus", current = {}, exploreShare = null } = {}) {
  const opt = { ...DEFAULTS, ...(table?.opts ?? {}) }, work = `${lane ? lane + " " : ""}${plural(kind)}`;
  const cost = (m) => costOf?.(m) ?? costGuess(table, kind, lane, m);
  const rows = [...new Set(candidates)].map((m) => ({ model: m, s: statsOf(table, kind, lane, m, { current, critical }), cost: cost(m), can: !!canRun(m), room: !!hasRoom(m) }));
  const proven = rows.filter((x) => !x.s.unproven);
  for (const x of proven) x.down = regressed(x.s, x.s, opt);
  // The bar: the strongest proven model, even one that got worse lately (a dip never lowers the bar for the others).
  const ref = [...proven].sort((a, b) => b.s.lb - a.s.lb)[0] ?? null;
  for (const x of rows) {
    if (x.s.unproven) { x.verdict = { ok: null, reason: `too little data (${runs(x.s.runs ?? 0)} of ${opt.minRuns})` }; continue; }
    x.verdict = x === ref ? { ok: true, reason: `the strongest: ${pc(x.s.rate)} good over ${runs(x.s.runs)}` } : qualifies(x.s, ref.s, opt);
    if (x.verdict.ok && (x.down || regressed(x.s, ref.s, opt))) x.verdict = { ok: false, reason: `results got worse lately (${pc(x.s.recent.rate)} in the last ${opt.recentDays} days against ${pc(x.down ? x.s.rate : ref.s.rate)})` };
  }
  const byCost = (a, b) => (a.cost ?? Infinity) - (b.cost ?? Infinity);
  const good = rows.filter((x) => x.verdict.ok).sort(byCost), ready = good.filter((x) => x.can && x.room);
  const pick = ready[0] ?? null;
  const note = (x) => `${label(x.model)}${x.s.inherited ? ` (${x.s.version} on its family's record, ${x.s.ownRuns} of its own)` : ""}`;
  let model, why;
  if (pick) {
    model = pick.model;
    why = `${note(pick)}: the cheapest proven for ${work}, ${ships(pick.s.rate, pick.s.scope === "kind" ? `all ${plural(kind)}` : work, kind)} over ${runs(pick.s.runs)} at about ${usd(pick.cost)}`
      + (pick !== ref && ref ? ` (best: ${label(ref.model)} ${pc(ref.s.rate)} at ${usd(ref.cost)})` : "")
      + (good[0] && good[0] !== pick ? `; ${label(good[0].model)} is cheaper but ${good[0].can ? "has no room" : "cannot run this job"}` : "");
  } else {
    model = fallback;
    const out = rows.filter((x) => x.verdict.ok === false && /worse lately/.test(x.verdict.reason)).map((x) => label(x.model));
    why = `nobody proven with room for ${work}${out.length ? ` (${out.join(", ")} got worse lately)` : ""}: ${label(fallback)}`;
  }
  // Exploration: low-risk work only, never critical; an unproven model with room, cheaper first, then the least tried.
  const sh = exploreShare ?? opt.exploreShare;
  if (lowRisk && !critical && sh > 0 && share(`${kind}|${lane ?? ""}|${seed}`) < sh) {
    const base = cost(model) ?? Infinity;
    const t = rows.filter((x) => x.model !== model && x.can && x.room && x.verdict.ok === null)
      .sort((a, b) => ((a.cost ?? Infinity) < base ? 0 : 1) - ((b.cost ?? Infinity) < base ? 0 : 1) || (a.s.runs ?? 0) - (b.s.runs ?? 0) || byCost(a, b))[0];
    if (t) return { model: t.model, trial: true, checkBy: model, why: `trial on low-risk ${work}: ${label(t.model)} has ${runs(t.s.runs ?? 0)} of the ${opt.minRuns} it needs; the result counts once a check judged it (${label(model)} otherwise: ${why})`, rows: summary(rows), ref: ref?.model ?? null };
  }
  return { model, trial: false, why, rows: summary(rows), ref: ref?.model ?? null };
}
const summary = (rows) => rows.map((x) => ({ model: x.model, runs: x.s.runs ?? 0, rate: x.s.rate ?? null, scope: x.s.scope, version: x.s.version ?? null, inherited: !!x.s.inherited, cost: x.cost, can: x.can, room: x.room, ok: x.verdict.ok, why: x.verdict.reason }));

// Whether a provider may take this kind of work at all (Codex builds): ok true = qualified, false = worse beyond noise
// with enough data, null = too little data (the caller keeps today's behaviour).
export function providerVerdict(table, kind, lane, model, today) {
  const opt = { ...DEFAULTS, ...(table?.opts ?? {}) }, cell = table?.cells?.[`${kind}|${lane ?? "unknown"}`] ?? {};
  const base = baseline(table, kind, lane, today), v = qualifies(cell[model], base, opt);
  const what = `${lane ? lane + " " : ""}${plural(kind)}`;
  return { ...v, why: v.ok === null ? `too little data for ${label(model)} on ${what} (${runs(cell[model]?.runs ?? 0)}), kept today's rule` : `${label(model)} on ${what}: ${v.reason}${base?.scope === "kind" ? ` (${label(today)} over all ${plural(kind)})` : ""}` };
}
