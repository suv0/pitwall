// Test double for the `gh` command, used only by the selftests (see core/testkit.mjs). The selftests copy the node
// binary to a folder as "gh" and start it with NODE_OPTIONS=--require=<this file>, so a program that runs `gh ...`
// reaches this code instead of GitHub. It only acts when the running binary is called gh, so it never touches a real run.
// Behaviour comes from FAKE_GH (a JSON file path): { "calls": "<log file>", "limit": ["pr view"], "reply": { "<args prefix>": <json> } }.
// "then": [{ "on": "<args prefix>", "reply": {...} }] answers differently once such a call was made; "fail": { "<args prefix>": "<stderr>" } fails.
// A call whose args start with a "limit" entry fails the way GitHub does when a rate limit is used up.
const path = require("node:path");
const fs = require("node:fs");
if (/^gh(\.exe)?$/i.test(path.basename(process.execPath))) {
  // node treats the first gh argument as a script path and resolves it; the real argument list is its basename plus the rest.
  const args = [path.basename(process.argv[1]), ...process.argv.slice(2)];
  const spec = JSON.parse(fs.readFileSync(process.env.FAKE_GH, "utf8"));
  const line = args.join(" ");
  fs.appendFileSync(spec.calls, line + "\n");
  const starts = (p) => line.startsWith(p);
  if ((spec.limit ?? []).some(starts) && !starts("api rate_limit")) { process.stderr.write("GraphQL: API rate limit already exceeded for user ID 1.\n"); process.exit(1); }
  for (const t of spec.then ?? []) if (fs.readFileSync(spec.calls, "utf8").split("\n").some((l) => l.startsWith(t.on))) spec.reply = { ...t.reply, ...Object.fromEntries(Object.entries(spec.reply ?? {}).filter(([k]) => !(k in t.reply))) };
  const bad = Object.keys(spec.fail ?? {}).find(starts);
  if (bad !== undefined) { process.stderr.write(spec.fail[bad] + "\n"); process.exit(1); }
  const key = Object.keys(spec.reply ?? {}).find(starts);
  if (key === undefined) { process.stderr.write(`fake gh: no reply for: ${line.slice(0, 200)}\n`); process.exit(1); }
  const r = spec.reply[key];
  process.stdout.write(typeof r === "string" ? r : JSON.stringify(r));
  process.exit(0);
}
