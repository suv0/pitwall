// Review scorecard: can a reviewer be relied on? A brain appends one JSON line per event to a ledger; this module turns
// the ledger into the panel's scorecard (state.scorecard). Lines:
//   review:  { "type": "review", "key": "owner/repo#12@<head>", "reviewer": "qwen", "model", "lane", "shadow": false,
//              "at": ISO (when it finished), "minutes", "verdict": "APPROVE" | "REQUEST_CHANGES" | "COMMENT",
//              "findings": [{ "path" | null, "line" | null, "severity": "must" | "should" | "nit" }],
//              "cost": { "credits"?: n, "usd"?: n }, "reviewId"?: "..." }
//   shadow:  the same with "shadow": true: a private second review of the same head, never posted.
//   outcome: { "type": "outcome", "reviewId", "at", "fixed", "dismissed", "open", "laterOthers", "final"? }
//            what happened to the posted findings (fixed = the code under it changed; dismissed = resolved or merged
//            with no change), and how many must-fix points people found after the review. final: false while the PR is still open; only settled
//            outcomes (final missing or true) count, so a day-old open PR never reads as a 0% catch rate.
//   skip:    { "type": "skip", "key", "at", "why" } a sampled shadow that could not run.
//   fail:    { "type": "fail", "key", "reviewer", "lane", "at", "minutes", "code", "cost" } a run that ended with an error
//            and posted nothing: it counts in the failure rate, and its cost is spread over the reviews that did post.
//   gate:    { "type": "gate", "key", "at", "result": "waiting" | "passed" | "held" | "held-no-shadow" | "refused" | "stale" | "closed",
//            "added"?: [findings] } the approval gate: a primary APPROVE waits for the shadow; passed = posted as the approval,
//            held = posted as a comment with the shadow's must and should points added. The last line per key counts.
// Settings (all optional): minReviews, minPairs, agreeLight, agreeCritical, falseAlarmMax, missLight, missCritical.
const DAY = 864e5;
export const SCORE_DEFAULTS = { minReviews: 10, minPairs: 5, agreeLight: 75, agreeCritical: 90, falseAlarmMax: 25, missLight: 0.5, missCritical: 0.2 };
export const CRITICAL_LANES = ['critical', 'screens', 'design'];
const pass = (v) => (v === 'REQUEST_CHANGES' ? 'block' : 'pass');
const median = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// Two findings are the same point when they name the same file and lines within 5 of each other (a body-level finding,
// path null, matches another body-level one).
export function sameFinding(a, b) {
  if (!a.path || !b.path) return !a.path && !b.path;
  return a.path === b.path && (a.line == null || b.line == null || Math.abs(a.line - b.line) <= 5);
}
// Verdict agreement and finding overlap for one primary review and its shadow.
export function comparePair(p, s) {
  const pf = p.findings ?? [], sf = s.findings ?? [], used = new Set();
  let matched = 0;
  for (const f of pf) { const i = sf.findIndex((g, j) => !used.has(j) && sameFinding(f, g)); if (i >= 0) { used.add(i); matched++; } }
  const union = pf.length + sf.length - matched;
  const shadowMustOnly = sf.filter((g, j) => !used.has(j) && g.severity === 'must').length;
  const primaryMustOnly = pf.filter((f) => f.severity === 'must' && !sf.some((g) => sameFinding(f, g))).length;
  return { agree: pass(p.verdict) === pass(s.verdict), overlap: union ? matched / union : 1, matched, union, shadowMustOnly, primaryMustOnly };
}

function stats(reviews, outcomes, fails = []) {
  const out = reviews.map((r) => (r.reviewId ? outcomes.get(r.reviewId) : null)).filter((o) => o && o.final !== false);
  const fixed = out.reduce((n, o) => n + (o.fixed ?? 0), 0), dismissed = out.reduce((n, o) => n + (o.dismissed ?? 0), 0);
  const later = out.reduce((n, o) => n + (o.laterOthers ?? 0), 0);
  const credits = reviews.map((r) => r.cost?.credits).filter(Number.isFinite), usd = reviews.map((r) => r.cost?.usd).filter(Number.isFinite);
  const failCredits = fails.map((r) => r.cost?.credits).filter(Number.isFinite).reduce((a, b) => a + b, 0);
  const failUsd = fails.map((r) => r.cost?.usd).filter(Number.isFinite).reduce((a, b) => a + b, 0);
  return {
    reviews: reviews.length, failed: fails.length, failRate: pct(fails.length, reviews.length + fails.length), medianMinutes: r1(median(reviews.map((r) => r.minutes))),
    blocked: pct(reviews.filter((r) => pass(r.verdict) === 'block').length, reviews.length),
    findingsPerReview: reviews.length ? r1(reviews.reduce((n, r) => n + (r.findings?.length ?? 0), 0) / reviews.length) : null,
    mustPerReview: reviews.length ? r1(reviews.reduce((n, r) => n + (r.findings ?? []).filter((f) => f.severity === 'must').length, 0) / reviews.length) : null,
    withOutcome: out.length, fixed, dismissed, laterOthers: later,
    // Catch rate: of the points that turned out real (fixed, or found later by someone else), the share this reviewer raised.
    catchRate: pct(fixed, fixed + later), falseAlarms: pct(dismissed, fixed + dismissed),
    // Cost per posted review, failed runs included: what one usable review really cost.
    costPerReview: credits.length ? { credits: Math.round((credits.reduce((a, b) => a + b, 0) + failCredits) / credits.length) } : usd.length ? { usd: Math.round(((usd.reduce((a, b) => a + b, 0) + failUsd) / usd.length) * 100) / 100 } : null,
  };
}

// The scorecard for one window: each reviewer's own numbers, and the primary's pairs with its shadow.
export function scoreWindow(rows, { now = Date.now(), days = 7, primary, shadowOf } = {}) {
  const since = now - days * DAY, inWin = (r) => Date.parse(r.at) >= since && Date.parse(r.at) <= now;
  const outcomes = new Map(rows.filter((r) => r.type === 'outcome' && r.reviewId).map((r) => [r.reviewId, r]));
  const reviews = rows.filter((r) => r.type === 'review' && inWin(r));
  const posted = reviews.filter((r) => !r.shadow), shadows = reviews.filter((r) => r.shadow);
  const fails = rows.filter((r) => r.type === 'fail' && inWin(r));
  const who = [...new Set([...posted, ...fails].map((r) => r.reviewer))].sort((a, b) => (a === primary ? -1 : b === primary ? 1 : a.localeCompare(b)));
  const byReviewer = Object.fromEntries(who.map((w) => [w, stats(posted.filter((r) => r.reviewer === w), outcomes, fails.filter((r) => r.reviewer === w))]));
  const pairs = [];
  for (const s of shadows) {
    const p = posted.find((r) => r.key === s.key && r.reviewer === primary);
    if (p) pairs.push({ key: s.key, lane: p.lane, ...comparePair(p, s), minutes: [p.minutes, s.minutes] });
  }
  const lanePairs = (crit) => pairs.filter((x) => CRITICAL_LANES.includes(x.lane) === crit);
  const sum = (ps) => ({ pairs: ps.length, agree: pct(ps.filter((x) => x.agree).length, ps.length),
    overlap: ps.length ? Math.round((ps.reduce((n, x) => n + x.overlap, 0) / ps.length) * 100) : null,
    missedPerPair: ps.length ? r1(ps.reduce((n, x) => n + x.shadowMustOnly, 0) / ps.length) : null });
  const skips = rows.filter((r) => r.type === 'skip' && inWin(r)).length;
  return { days, byReviewer, shadow: shadowOf ? { of: shadowOf, ...sum(pairs), light: sum(lanePairs(false)), critical: sum(lanePairs(true)), skipped: skips } : null };
}

// One plain sentence per lane group, from the 30-day window and the thresholds in Settings.
export function verdictLine(win, { primary, label = primary, settings = {} } = {}) {
  const t = { ...SCORE_DEFAULTS, ...settings }, me = win.byReviewer?.[primary], sh = win.shadow;
  const n = me?.reviews ?? 0, pairs = sh?.pairs ?? 0;
  if (n < t.minReviews || pairs < t.minPairs) return { light: 'unknown', critical: 'unknown', text: `Not enough data yet: ${n} ${label} review${n === 1 ? '' : 's'} and ${pairs} shadow comparison${pairs === 1 ? '' : 's'} in 30 days; the verdict needs ${t.minReviews} and ${t.minPairs}.` };
  const ok = (g, agree, miss) => g.pairs >= Math.max(1, Math.ceil(t.minPairs / 2)) ? (g.agree >= agree && g.missedPerPair <= miss && (me.falseAlarms == null || me.falseAlarms <= t.falseAlarmMax) ? 'yes' : 'no') : 'unknown';
  const light = ok(sh.light, t.agreeLight, t.missLight), critical = ok(sh.critical, t.agreeCritical, t.missCritical);
  const word = { yes: 'reliable', no: 'not yet reliable', unknown: 'not measured enough' };
  const why = [];
  if (light === 'no' || critical === 'no') {
    if (sh.agree != null) why.push(`it agrees with the shadow on ${sh.agree}% of verdicts`);
    if (sh.missedPerPair) why.push(`the shadow finds ${sh.missedPerPair} must-fix point${sh.missedPerPair === 1 ? '' : 's'} per PR it missed`);
    if (me.falseAlarms > t.falseAlarmMax) why.push(`${me.falseAlarms}% of its findings were dismissed`);
  }
  return { light, critical, text: `${label} is ${word[light]} for light reviews and ${word[critical]} for critical ones${why.length ? `: ${why.join(', ')}` : ''}.` };
}

// A time-boxed trial with fixed pass marks (2026-12-15): from `from` to `until`, every primary review gets a shadow, and
// the primary passes when, over the trial's reviews, its catch rate is at least passCatch, its false alarms at most
// passFalseAlarm, and on every lane its cost per review (credits turned into dollars at usdPerCredit, failed runs
// included) is below the other reviewer's cost on that lane (claudeUsd). A check with too little data stays pending.
export function trialVerdict(rows, { now = Date.now(), primary, label = primary, shadowOf, trial = {}, usdPerCredit = null } = {}) {
  const from = Date.parse(trial.from), until = Date.parse(trial.until);
  if (!Number.isFinite(from) || !Number.isFinite(until)) return null;
  const end = Math.min(now, until), inT = (r) => Date.parse(r.at) >= from && Date.parse(r.at) <= end;
  const outcomes = new Map(rows.filter((r) => r.type === 'outcome' && r.reviewId).map((r) => [r.reviewId, r]));
  const mine = rows.filter((r) => r.type === 'review' && !r.shadow && r.reviewer === primary && inT(r));
  const fails = rows.filter((r) => r.type === 'fail' && r.reviewer === primary && inT(r));
  const st = stats(mine, outcomes, fails);
  const shadows = rows.filter((r) => r.type === 'review' && r.shadow && inT(r));
  const pairs = shadows.map((sh) => { const p = mine.find((r) => r.key === sh.key); return p ? comparePair(p, sh) : null; }).filter(Boolean);
  const marks = { catch: trial.passCatch ?? 64, falseAlarm: trial.passFalseAlarm ?? 5, usd: trial.claudeUsd ?? {} };
  // Cost per lane: credits of the lane's posted reviews plus its failed runs, over the posted reviews.
  const lanes = [...new Set([...mine, ...fails].map((r) => r.lane ?? 'default'))].sort();
  const cost = lanes.map((lane) => {
    const rs = mine.filter((r) => (r.lane ?? 'default') === lane), fs = fails.filter((r) => (r.lane ?? 'default') === lane);
    const cr = [...rs, ...fs].map((r) => r.cost?.credits).filter(Number.isFinite).reduce((a, b) => a + b, 0);
    const per = rs.length ? cr / rs.length : null, usd = per != null && usdPerCredit ? Math.round(per * usdPerCredit * 100) / 100 : null;
    const mark = Number.isFinite(marks.usd[lane]) ? marks.usd[lane] : null;
    return { lane, reviews: rs.length, failed: fs.length, creditsPerReview: per == null ? null : Math.round(per), usd, mark, pass: usd == null || mark == null ? null : usd < mark };
  });
  const enough = st.withOutcome >= (trial.minSettled ?? 5);
  const checks = [
    { id: 'catch', label: 'Catch rate', value: enough ? st.catchRate : null, mark: marks.catch, unit: '%', better: 'higher', pass: enough && st.catchRate != null ? st.catchRate >= marks.catch : null, settled: st.withOutcome },
    { id: 'falseAlarm', label: 'False alarms', value: enough ? st.falseAlarms : null, mark: marks.falseAlarm, unit: '%', better: 'lower', pass: enough && st.falseAlarms != null ? st.falseAlarms <= marks.falseAlarm : null, settled: st.withOutcome },
    { id: 'cost', label: 'Cost per review', lanes: cost, pass: !usdPerCredit || !cost.some((c) => c.pass != null) ? null : cost.every((c) => c.pass !== false) },
  ];
  const failed = checks.filter((c) => c.pass === false), pending = checks.filter((c) => c.pass == null);
  const over = now >= until, result = failed.length ? 'fail' : pending.length ? 'pending' : 'pass';
  const name = { catch: 'catch rate', falseAlarm: 'false alarms', cost: 'cost per review' };
  const text = result === 'pass' ? `${label} passes the trial: it catches enough, raises few false alarms and costs less than ${shadowOf ?? 'the other reviewer'}.`
    : result === 'fail' ? `${label} ${over ? 'failed' : 'is failing'} the trial on ${failed.map((c) => name[c.id]).join(' and ')}${pending.length ? ` (${pending.map((c) => name[c.id]).join(' and ')} still open)` : ''}.`
    : `Trial ${over ? 'ended without enough data' : 'running'}: ${pending.map((c) => name[c.id]).join(', ')} ${pending.length === 1 ? 'is' : 'are'} not measured yet${!usdPerCredit ? '; the cost check needs the seat price' : ''}.`;
  // The approval gate over the same stretch: the last line per commit.
  const lastGate = new Map(rows.filter((r) => r.type === 'gate' && inT(r)).map((r) => [r.key, r]));
  const gs = [...lastGate.values()], gc = (...k) => gs.filter((r) => k.includes(r.result)).length;
  const gate = gs.length ? { passed: gc('passed'), held: gc('held', 'held-no-shadow'), waiting: gc('waiting'), refused: gc('refused'), added: gs.reduce((n, r) => n + (r.added?.length ?? 0), 0) } : null;
  return { from: new Date(from).toISOString(), until: new Date(until).toISOString(), over, result, text, needsPrice: !usdPerCredit, usdPerCredit, gate,
    reviews: st.reviews, failed: st.failed, failRate: st.failRate, shadows: pairs.length, agree: pairs.length ? pct(pairs.filter((x) => x.agree).length, pairs.length) : null, checks };
}

export function scorecard(rows, { now = Date.now(), primary, label, shadowOf, settings, trial = null, usdPerCredit = null } = {}) {
  const w7 = scoreWindow(rows, { now, days: 7, primary, shadowOf }), w30 = scoreWindow(rows, { now, days: 30, primary, shadowOf });
  const t = trial ? trialVerdict(rows, { now, primary, label: label ?? primary, shadowOf, trial, usdPerCredit }) : null;
  return { primary, label: label ?? primary, shadowOf: shadowOf ?? null, at: new Date(now).toISOString(), windows: [w7, w30], verdict: verdictLine(w30, { primary, label: label ?? primary, settings }), trial: t };
}
