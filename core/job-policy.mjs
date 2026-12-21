// One routing policy for quick job families: the family says what the job needs, the router picks a provider that can
// run it, and a provider that fails (refuses, errors, or gives an unusable answer) is set aside so the job moves to the
// next provider that can run it. The job only holds when no qualified provider is left.
export const FAMILIES = {
  brief: { role: 'quick', needs: ['read'] },
  analysis: { role: 'quick', needs: ['read'] },
  judge: { role: 'quick', needs: [] },
  'picks-judge': { role: 'quick', needs: [] },
  'proc-judge': { role: 'quick', needs: [] },
};
export const familyOf = (name) => FAMILIES[name] ?? { role: 'quick', needs: [] };

const LIMIT_RE = /usage limit|hit your .{0,20}limit|rate.?limit|quota|insufficient.?(credit|balance)|\b429\b|capacity/i;
export const isLimit = (text) => LIMIT_RE.test(String(text ?? ''));

// route(job) -> plan ({ provider, hold, why, ... }); run(plan) -> { ok, error?, refused? }. Both are injected.
export function runWithFallback(job, { route, run, isLimit: limit = isLimit, maxTries = 4 }) {
  const exclude = [], tried = [];
  const capacity = () => tried.every((t) => t.refused);
  for (let i = 0; i < maxTries; i++) {
    const plan = route({ ...job, exclude: [...exclude] });
    if (!plan || plan.hold) return { ok: false, hold: true, why: plan?.why ?? 'no provider', tried, capacity: capacity() };
    let r;
    try { r = run(plan); } catch (e) { r = { ok: false, error: String(e?.message ?? e) }; }
    if (r?.ok) return { ...r, plan, tried };
    const error = String(r?.error ?? 'no usable answer').slice(0, 300);
    tried.push({ provider: plan.provider, model: plan.model, error, refused: !!r?.refused || limit(error) });
    exclude.push(plan.provider);
  }
  return { ok: false, hold: false, why: `tried ${tried.map((t) => t.provider).join(', ')}`, tried, capacity: capacity() };
}
