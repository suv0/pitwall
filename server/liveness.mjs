export const SLOW_AFTER_MS = 20_000;
export const STALE_AFTER_MS = 5 * 60_000;

export function liveness({ now = Date.now(), hasData = false, lastGoodAt = 0, error = null, readingSince = null } = {}) {
  if (!hasData) return { stale: error ?? null, slow: null };
  const reading = readingSince != null && now - readingSince > SLOW_AFTER_MS;
  if (!error && !reading) return { stale: null, slow: null };
  const age = now - lastGoodAt;
  if (age >= STALE_AFTER_MS) return { stale: error ?? `the brain has not answered for ${Math.round(age / 60_000)} min`, slow: null };
  return { stale: null, slow: { since: new Date(lastGoodAt).toISOString(), why: error ? "failed" : "reading" } };
}
