// Checks the "Where it went" demo payload against the contract in docs/state-schema.md: every window's items plus
// `other` add up to `used`, shares are fractions, links are https or null, and an item's group is set.
import { usage } from "./demo.mjs";

const fail = (m) => { console.error(`FAIL ${m}`); process.exit(1); };
const u = usage().usageBreakdown;
if (!u || !Array.isArray(u.accounts) || !u.accounts.length) fail("no accounts");
for (const a of u.accounts) {
  if (!a.key || !a.name || !Array.isArray(a.windows)) fail(`account ${a.key} is missing key, name or windows`);
  for (const w of a.windows) {
    const sum = w.items.reduce((s, i) => s + i.share, 0) + w.other;
    if (Math.abs(sum - w.used) > 1e-9) fail(`${a.name} ${w.label}: items + other = ${sum}, reading ${w.used}`);
    if (!(w.used >= 0 && w.used <= 1)) fail(`${a.name} ${w.label}: used ${w.used} is not a fraction`);
    for (const i of w.items) {
      if (!(i.share >= 0) || !i.label || !i.group || !i.kind) fail(`${a.name} ${w.label}: bad item ${JSON.stringify(i)}`);
      if (i.link != null && !/^https:\/\//.test(i.link)) fail(`${a.name} ${w.label}: link ${i.link} is not https`);
    }
    for (let k = 1; k < w.items.length; k++) if (w.items[k].share > w.items[k - 1].share) fail(`${a.name} ${w.label}: items not ranked`);
  }
}
console.log(`usage breakdown selftest: ok (${u.accounts.length} accounts)`);
