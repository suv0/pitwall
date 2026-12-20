import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("a brain read that takes long keeps the panel live with a calm note and pushes at least every 45 s", { timeout: 150_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "pitwall-live-"));
  const brain = join(dir, "brain.mjs");
  writeFileSync(brain, [
    "import { existsSync, writeFileSync } from 'node:fs';",
    "const flag = process.argv[2] + '/answered';",
    "const out = () => console.log(JSON.stringify({ needsYou: [], prs: [] }));",
    "if (!process.argv.includes('--json')) process.exit(0);",
    "if (!existsSync(flag)) { writeFileSync(flag, '1'); out(); } else setTimeout(out, 150_000);",
  ].join("\n"));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ brain: [process.execPath, brain, dir], port: 48000 + Math.floor(Math.random() * 900), priority: { raise: false } }));
  const server = spawn(process.execPath, [join(here, "server.mjs")], { env: { ...process.env, PITWALL_DATA: dir }, stdio: "ignore" });
  const ac = new AbortController();
  try {
    let port = null;
    for (let i = 0; i < 100 && !port; i++) { await sleep(200); try { port = Number(readFileSync(join(dir, "port.txt"), "utf8")) || null; } catch {} }
    assert.ok(port, "the server wrote port.txt");
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: ac.signal });
    const reader = res.body.getReader(), dec = new TextDecoder();
    const seen = [];
    let buf = "", slowAt = null;
    const start = Date.now();
    while (Date.now() - start < 110_000 && !(slowAt && Date.now() - slowAt > 50_000)) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!chunk.startsWith("data: ")) continue;
        const s = JSON.parse(chunk.slice(6));
        seen.push({ t: Date.now(), stale: s.stale, slow: s.brainSlow });
        if (s.brainSlow && !slowAt) slowAt = Date.now();
      }
    }
    assert.ok(slowAt, "brainSlow appeared while the read ran");
    assert.ok(seen.every((x) => x.stale == null), "never stale within the first minutes");
    const after = seen.filter((x) => x.t >= slowAt).map((x) => x.t);
    assert.ok(after.length >= 2, `pushed again while the read ran (${after.length})`);
    for (let k = 1; k < after.length; k++) assert.ok(after[k] - after[k - 1] <= 45_000, "no gap over 45 s");
  } finally {
    ac.abort();
    server.kill();
    await sleep(300);
    rmSync(dir, { recursive: true, force: true });
  }
});
