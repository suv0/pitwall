// health-pace.mjs: calmer container health checks for Pitwall's local stacks (2026-12-24, Shuvo: "Pitwall should manage
// Docker on this PC"). Measured 24 Dec 05:00 BD: the review base and the build stack ran about 85 health-check commands
// a minute; one backend check (`node -e fetch(...)`, every 10 s on 16 services) costs 0.28 s of CPU, so about 0.45 core went to
// the backend checks alone, before Docker's own cost per exec. After a container is healthy nothing reads a 5-10 s check
// result except `depends_on: service_healthy` at start, so: check every 2 s while starting (start_interval, so stacks come
// up as fast as before), then every 60 s.
export const STEADY_S = 60, START_INTERVAL = "2s", START_PERIOD_S = 120;

// "1m30s" | "10s" | "500ms" | "2h" -> seconds (null when unreadable)
export function seconds(d) {
  if (typeof d === "number") return d / 1e9; // compose JSON from `config --format json` gives nanoseconds
  const s = String(d ?? "").trim();
  if (!s) return null;
  let total = 0, any = false;
  for (const [, n, u] of s.matchAll(/(\d+(?:\.\d+)?)(ms|us|ns|h|m|s)/g)) { any = true; total += Number(n) * { h: 3600, m: 60, s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9 }[u]; }
  return any ? total : null;
}

// A health check with a steady interval of at least STEADY_S and a fast start. Disabled or missing checks stay as they are.
export function calm(hc) {
  if (!hc || hc.disable || (Array.isArray(hc.test) && hc.test[0] === "NONE")) return hc;
  const iv = seconds(hc.interval) ?? 30, sp = seconds(hc.start_period) ?? 0;
  if (iv >= STEADY_S) return hc;
  const retries = Number(hc.retries) || 3;
  // The start window must cover what the old interval x retries gave, so a slow service still gets its time.
  const window = Math.max(sp, START_PERIOD_S, iv * retries * 2);
  return { ...hc, interval: `${STEADY_S}s`, start_period: `${Math.round(window)}s`, start_interval: START_INTERVAL };
}

// For a compose file's services: { name: { healthcheck } } with every check calmed, or {} when none needs it.
export function calmOverride(services) {
  const out = {};
  for (const [name, s] of Object.entries(services ?? {})) {
    const c = calm(s?.healthcheck);
    if (c && c !== s.healthcheck) out[name] = { healthcheck: c };
  }
  return out;
}
