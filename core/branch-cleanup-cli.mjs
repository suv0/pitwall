// Runs one branch-cleanup job in its own process, so a long scan never stops the panel server.
// stdin: {"mode":"tick"|"confirm","cfg":{...},"dataDir":"...","hash":"..."}   stdout: one JSON line {ok, output}
import { tick, confirm } from "./branch-cleanup.mjs";
let raw = ""; for await (const c of process.stdin) raw += c;
const a = JSON.parse(raw), log = (m) => console.error(m);
try {
  if (a.mode === "confirm") console.log(JSON.stringify(confirm(a.cfg, { dataDir: a.dataDir, hash: a.hash, log })));
  else { const st = await tick(a.cfg, { dataDir: a.dataDir, log, force: a.force === true }); console.log(JSON.stringify({ ok: true, output: st?.applied ? "cleaned" : "scanned" })); }
} catch (e) { console.log(JSON.stringify({ ok: false, output: String(e?.message ?? e).slice(0, 200) })); process.exitCode = 1; }
