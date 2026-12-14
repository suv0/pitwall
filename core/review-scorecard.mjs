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

function stats(reviews, outcomes) {
  const out = reviews.map((r) => (r.reviewId ? outcomes.get(r.reviewId) : null)).filter((o) => o && o.final !== false);
  const fixed = out.reduce((n, o) => n + (o.fixed ?? 0), 0), dismissed = out.reduce((n, o) => n + (o.dismissed ?? 0), 0);
  const later = out.reduce((n, o) => n + (o.laterOthers ?? 0), 0);
  const credits = reviews.map((r) => r.cost?.credits).filter(Number.isFinite), usd = reviews.map((r) => r.cost?.usd).filter(Number.isFinite);
  return {
    reviews: reviews.length, medianMinutes: r1(median(reviews.map((r) => r.minutes))),
    blocked: pct(reviews.filter((r) => pass(r.verdict) === 'block').length, reviews.length),
    findingsPerReview: reviews.length ? r1(reviews.reduce((n, r) => n + (r.findings?.length ?? 0), 0) / reviews.length) : null,
    mustPerReview: reviews.length ? r1(reviews.reduce((n, r) => n + (r.findings ?? []).filter((f) => f.severity === 'must').length, 0) / reviews.length) : null,
    withOutcome: out.length, fixed, dismissed, laterOthers: later,
    // Catch rate: of the points that turned out real (fixed, or found later by someone else), the share this reviewer raised.
    catchRate: pct(fixed, fixed + later), falseAlarms: pct(dismissed, fixed + dismissed),
    costPerReview: credits.length ? { credits: Math.round(credits.reduce((a, b) => a + b, 0) / credits.length) } : usd.length ? { usd: Math.round((usd.reduce((a, b) => a + b, 0) / usd.length) * 100) / 100 } : null,
  };
}

// The scorecard for one window: each reviewer's own numbers, and the primary's pairs with its shadow.
export function scoreWindow(rows, { now = Date.now(), days = 7, primary, shadowOf } = {}) {
  const since = now - days * DAY, inWin = (r) => Date.parse(r.at) >= since && Date.parse(r.at) <= now;
  const outcomes = new Map(rows.filter((r) => r.type === 'outcome' && r.reviewId).map((r) => [r.reviewId, r]));
  const reviews = rows.filter((r) => r.type === 'review' && inWin(r));
  const posted = reviews.filter((r) => !r.shadow), shadows = reviews.filter((r) => r.shadow);
  const who = [...new Set(posted.map((r) => r.reviewer))].sort((a, b) => (a === primary ? -1 : b === primary ? 1 : a.localeCompare(b)));
  const byReviewer = Object.fromEntries(who.map((w) => [w, stats(posted.filter((r) => r.reviewer === w), outcomes)]));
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

export function scorecard(rows, { now = Date.now(), primary, label, shadowOf, settings } = {}) {
  const w7 = scoreWindow(rows, { now, days: 7, primary, shadowOf }), w30 = scoreWindow(rows, { now, days: 30, primary, shadowOf });
  return { primary, label: label ?? primary, shadowOf: shadowOf ?? null, at: new Date(now).toISOString(), windows: [w7, w30], verdict: verdictLine(w30, { primary, label: label ?? primary, settings }) };
}
