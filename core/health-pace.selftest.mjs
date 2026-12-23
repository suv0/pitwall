// node core/health-pace.selftest.mjs: calmer health checks (core/health-pace.mjs). Exits 1 on any failure.
import { calm, calmOverride, seconds } from "./health-pace.mjs";
let bad = 0;
const check = (name, ok) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}`); if (!ok) bad++; };
const hc = { test: ["CMD", "node", "-e", "fetch()"], interval: "10s", retries: 10 };
const c = calm(hc);
check("60 s steady, 2 s while starting", c.interval === "60s" && c.start_interval === "2s");
check("the start window covers the old interval x retries, twice", seconds(c.start_period) >= 200);
check("a check already at 60 s stays", calm({ interval: "1m0s" }).interval === "1m0s");
check("a disabled check stays", calm({ test: ["NONE"] }).test[0] === "NONE" && calm({ disable: true }).disable === true);
check("durations: compose strings and nanoseconds", seconds("1m30s") === 90 && seconds("500ms") === 0.5 && seconds(10e9) === 10 && seconds("") === null);
const o = calmOverride({ api: { healthcheck: hc }, db: { healthcheck: { interval: "60s" } }, web: {} });
check("override lists only services that change", Object.keys(o).join() === "api" && o.api.healthcheck.interval === "60s");
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
