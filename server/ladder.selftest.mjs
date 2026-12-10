// Checks the "If limits run low" demo payloads against the contract in docs/state-schema.md (`<brain> ladder --json`):
// rows carry a step 1 to 5, `after` and `cause` are fractions, forecasts carry the window, the reading and a reset.
// The everyday case must read as fine (every row on step 1, nothing runs out before its reset); the degraded case
// must have a row past step 1 and a window that runs out before it resets, so the demo shows both states.
import { ladder } from "./demo.mjs";

const fail = (m) => { console.error(`FAIL ${m}`); process.exit(1); };
const frac = (x) => typeof x === "number" && x >= 0 && x <= 1;
function check(d, name) {
  if (!d || !Array.isArray(d.rows) || !d.rows.length) fail(`${name}: no rows`);
  for (const r of d.rows) {
    if (!r.kind || !(r.rung >= 1 && r.rung <= 5) || !r.model || !r.account) fail(`${name}: bad row ${JSON.stringify(r)}`);
    if (r.after != null && !frac(r.after)) fail(`${name}: ${r.kind} ${r.lane}: after ${r.after} is not a fraction`);
    if (r.cause != null && (!r.cause.account || !["5 h", "week"].includes(r.cause.window) || !frac(r.cause.used))) fail(`${name}: bad cause ${JSON.stringify(r.cause)}`);
    if (r.rung === 5 && r.waitUntil == null) fail(`${name}: a step 5 row needs waitUntil`);
  }
  if (!Array.isArray(d.forecasts)) fail(`${name}: no forecasts`);
  for (const f of d.forecasts) {
    if (!f.account || !["5 h", "week"].includes(f.window) || !frac(f.used) || !frac(f.limit) || !f.resetsAt) fail(`${name}: bad forecast ${JSON.stringify(f)}`);
    if (f.runsOutAt != null && !(f.perHour > 0)) fail(`${name}: runsOutAt without a rising pace ${JSON.stringify(f)}`);
  }
  return { moved: d.rows.filter((r) => r.rung > 1).length, short: d.forecasts.filter((f) => f.runsOutAt && f.runsOutAt < f.resetsAt).length };
}
const n = check(ladder(true), "normal"), b = check(ladder(false), "degraded");
if (n.moved || n.short) fail(`normal case is not fine: ${n.moved} rows past step 1, ${n.short} windows run out early`);
if (!b.moved || !b.short) fail(`degraded case shows nothing: ${b.moved} rows past step 1, ${b.short} windows run out early`);
console.log(`ladder selftest: ok (degraded: ${b.moved} rows moved, ${b.short} window runs out early)`);
