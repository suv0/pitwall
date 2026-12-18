// node builder/self-heal-job.mjs --job <id> [--config file]: one self-heal job, started detached by tick.mjs through
// core/self-heal.mjs. It writes result.json in the job's run folder; the next tick reads it into the card.
import { loadConfig, appendLog, flag } from "./common.mjs";
import { runJob } from "../core/self-heal.mjs";

const id = flag("job");
if (!/^[\w-]{1,40}$/.test(id ?? "")) { console.error("usage: node builder/self-heal-job.mjs --job <id> [--config file]"); process.exit(2); }
const cfg = loadConfig();
const r = await runJob(cfg, id);
appendLog(cfg, `self-heal ${id}: ${r.state}${r.summary ? `: ${String(r.summary).slice(0, 200)}` : ""}`);
