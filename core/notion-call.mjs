// The Notion call (2026-12-22): a small headless agent run on an account that has the Notion connector. Pitwall holds no
// Notion token. The command, the account folder and the model come from the local config only; it runs with an
// argument list (no shell) and a timeout. A read run may use only Notion's read tools: the write tools are refused on
// its command line. A write run is a separate run that only server/notion.mjs starts, after core/notion.mjs gate().
// The rows are taken from the tools' own results in the stream, never from the model's retelling.
import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { delimiter, extname, isAbsolute, join } from "node:path";

export const READ_TOOLS = ["query-data-sources", "fetch"];
export const WRITE_TOOLS = ["create-pages", "update-page", "move-pages", "delete-pages", "duplicate-page", "create-comment", "update-data-source", "create-database", "delete-databases", "create-view", "update-view"];

function findOnWindows(cmd) {
  const exts = ["", ...(process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";").filter(Boolean)];
  const dirs = /[\/\\]/.test(cmd) || isAbsolute(cmd) ? [""] : (process.env.PATH || "").split(delimiter).filter(Boolean);
  for (const ext of [...(extname(cmd) ? [""] : []), ".exe", ...exts]) for (const d of dirs) { const f = join(d, cmd + ext); try { if (statSync(f).isFile()) return f; } catch {} }
  return cmd;
}
// The command line of one run. allow: the Notion tools this run may use; every write tool not allowed is refused.
// known: every tool the agent listed at its start (toolList), so each connector tool that is not allowed is refused too.
let KNOWN = [];
export function runArgs(cfg, allow, known = KNOWN) {
  const p = cfg.toolPrefix, ok = new Set(allow.map((t) => p + t));
  const deny = [...new Set([...WRITE_TOOLS.map((t) => p + t), ...known.filter((t) => /^mcp__/.test(t))])].filter((t) => !ok.has(t));
  return ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "default", "--model", String(cfg.model || "haiku"), "--allowedTools", allow.map((t) => p + t).join(","),
    "--disallowedTools", ["Bash", "Edit", "Write", "NotebookEdit", "WebFetch", ...deny].join(","), "--settings", JSON.stringify({ disableAllHooks: true })];
}
// A large answer is not in the stream: the agent saves it to its own tool-results file and says where. Only such a
// file (tool-results/toolu_*.txt) is read; any other path in the text is ignored.
export function persisted(t, read = (f) => readFileSync(f, "utf8")) {
  const m = /^<persisted-output>[\s\S]*?saved to:\s*(\S+[\\/]tool-results[\\/]toolu_\w+\.txt)\s/.exec(String(t ?? "") + " ");
  if (!m) return t;
  try { return read(m[1]); } catch { return t; }
}
// Splits one stream-json transcript into tool calls with their results, and the init facts (is Notion connected?).
export function parseStream(out) {
  const uses = new Map(), calls = []; let notion = null, result = null;
  for (const line of String(out ?? "").split(/\r?\n/)) {
    if (!line.startsWith("{")) continue; let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type === "system" && o.subtype === "init") { const s = (o.mcp_servers ?? []).find((m) => /notion/i.test(m.name)); notion = { status: s?.status ?? "missing", tools: (o.tools ?? []).filter((t) => /notion/i.test(t)).length }; }
    if (o.type === "assistant") for (const c of o.message?.content ?? []) if (c.type === "tool_use") uses.set(c.id, { name: c.name, input: c.input ?? {} });
    if (o.type === "user") for (const c of o.message?.content ?? []) if (c.type === "tool_result" && uses.has(c.tool_use_id)) {
      const t = typeof c.content === "string" ? c.content : Array.isArray(c.content) ? c.content.filter((x) => x?.type === "text").map((x) => x.text).join("\n") : "";
      if (!t && Array.isArray(c.content) && c.content.some((x) => x?.type === "tool_reference")) continue; // the tool search step, not a Notion answer
      calls.push({ ...uses.get(c.tool_use_id), error: c.is_error === true, text: persisted(t) });
    }
    if (o.type === "result") result = { ok: o.subtype === "success" && !o.is_error, cost: o.total_cost_usd ?? null };
  }
  return { calls, notion, result };
}
const json = (t) => { try { return JSON.parse(t); } catch { const m = String(t).match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch { return null; } } };

// Runs one agent call. run() is replaceable, so tests and the demo never start a real one.
export function spawnRun(cfg, args, prompt, { timeoutMs } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env, ...(cfg.configDir ? { CLAUDE_CONFIG_DIR: cfg.configDir } : {}) };
    const [cmd, ...pre] = cfg.command, file = process.platform === "win32" ? findOnWindows(cmd) : cmd;
    let out = "", err = "", done = false;
    const child = spawn(file, [...pre, ...args], { env, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    const end = (code, why) => { if (done) return; done = true; clearTimeout(t); resolve({ code, out, err: why ?? err.slice(-400) }); };
    const t = setTimeout(() => { try { if (process.platform === "win32") spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }); else child.kill("SIGKILL"); } catch {} end(124, "timed out"); }, timeoutMs ?? cfg.timeoutMin * 60_000);
    child.stdout.on("data", (d) => { out += d; if (out.length > 30e6) out = out.slice(-30e6); });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => end(127, e.message)); child.on("close", (c) => end(c ?? 1));
    child.stdin.on("error", () => {}); child.stdin.end(prompt);
  });
}
// Any connector tool used outside this run's own list fails the whole run, whatever it returned.
const strayCall = (p, cfg, allow) => { const ok = new Set(allow.map((t) => cfg.toolPrefix + t)); const bad = p.calls.find((c) => /^mcp__/.test(c.name) && !ok.has(c.name)); return bad ? `The Notion run used a tool it may not use (${bad.name}); nothing from it is kept.` : null; };
// One short run with no tools at all, to learn which connector tools the account has; kept for the server's life.
export async function toolList(cfg, run = spawnRun) {
  if (KNOWN.length) return KNOWN;
  const r = await run(cfg, ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "default", "--model", String(cfg.model || "haiku"), "--tools", "", "--settings", JSON.stringify({ disableAllHooks: true })], "Reply OK.");
  for (const line of String(r.out ?? "").split(/\r?\n/)) { try { const o = JSON.parse(line); if (o.type === "system" && o.subtype === "init") KNOWN = (o.tools ?? []).filter((t) => /^mcp__/.test(t)); } catch {} }
  return KNOWN;
}
const notConnected = (p) => p.notion && (p.notion.status !== "connected" || !p.notion.tools)
  ? `The account Pitwall uses for Notion has no working Notion connection (${p.notion.status}). Connect Notion on that account in claude.ai, or set notion.configDir to an account that has it.` : null;

// Read the three views, page by page. Gives { releases, plan, requests } rows exactly as Notion returned them.
export async function readViews(cfg, run = spawnRun) {
  const V = { releases: cfg.releases.view, plan: cfg.plan.view, requests: cfg.requests.view }, tool = cfg.toolPrefix + "query-data-sources";
  const prompt = `Read-only task. Use only the tool ${tool}. For each view below call it with {"data":{"mode":"view","view_url":"<view>","page_size":100}}. ` +
    `While a result has "has_more": true, call it again with the same arguments plus "start_cursor": <its next_cursor>. If a result was saved to a file, search that file only for "has_more" and "next_cursor". Do nothing else and do not summarise. Reply DONE at the end.\n` +
    Object.values(V).map((v, i) => `${i + 1}. ${v}`).join("\n");
  await toolList(cfg, run);
  const r = await run(cfg, runArgs(cfg, ["query-data-sources"]), prompt);
  const p = parseStream(r.out), nc = notConnected(p) ?? strayCall(p, cfg, ["query-data-sources"]); if (nc) return { ok: false, why: nc };
  const rows = { releases: [], plan: [], requests: [] }, seen = new Set(), pages = { releases: 0, plan: 0, requests: 0 };
  for (const c of p.calls) {
    if (c.name !== tool || c.error) continue;
    const which = Object.keys(V).find((k) => V[k] === c.input?.data?.view_url), d = json(c.text);
    if (!which || !Array.isArray(d?.results)) continue;
    pages[which]++;
    for (const row of d.results) { const k = which + ":" + row.url; if (!seen.has(k)) { seen.add(k); rows[which].push(row); } }
  }
  const missing = Object.keys(V).filter((k) => !pages[k]);
  if (missing.length) return { ok: false, why: r.code === 124 ? "The Notion read timed out." : `Notion gave no rows for ${missing.join(", ")}${r.err ? ": " + r.err.slice(0, 160) : ""}.` };
  return { ok: true, rows, cost: p.result?.cost ?? null };
}
// The page text between <content> tags; a page Notion cannot give (deleted, in the trash, no access) is gone.
// A failed read that is not a plain "not found" is no answer (null): it is tried again on the next pass.
export function pageText(c) {
  if (!c) return null;
  if (c.error) return /not found|could not find|does not exist|object_not_found|404|deleted|trash/i.test(c.text) ? { gone: true, text: "" } : null;
  const d = json(c.text), t = typeof d?.text === "string" ? d.text : String(c.text ?? "");
  if (!/<page\b/.test(t)) return null;
  if (/<page\b[^>]*\s(?:deleted|archived|in_trash)\b/.test(t) || /"(?:in_trash|archived|is_archived)"\s*:\s*true/.test(c.text)) return { gone: true, text: "" };
  const m = t.match(/<content>([\s\S]*?)<\/content>/), pm = t.match(/<properties>\s*([\s\S]*?)\s*<\/properties>/);
  let props = null; try { props = pm ? JSON.parse(pm[1]) : null; } catch {}
  return { gone: false, text: (m ? m[1] : t).trim().slice(0, 12000), props };
}
// Read these pages (ids); gives { <id>: { text, gone } }. A page whose read was not even tried is left out.
export async function readPages(cfg, idList, run = spawnRun) {
  if (!idList.length) return { ok: true, pages: {} };
  const tool = cfg.toolPrefix + "fetch";
  const prompt = `Read-only task. Use only the tool ${tool}. Call it once for each id below with {"id":"<id>"}, one call per id. Do nothing else and do not summarise. Reply DONE at the end.\n` + idList.join("\n");
  await toolList(cfg, run);
  const r = await run(cfg, runArgs(cfg, ["fetch"]), prompt);
  const p = parseStream(r.out), nc = notConnected(p) ?? strayCall(p, cfg, ["fetch"]); if (nc) return { ok: false, why: nc };
  const pages = {};
  for (const c of p.calls) { if (c.name !== tool) continue; const id = String(c.input?.id ?? "").toLowerCase().replace(/-/g, "").match(/[0-9a-f]{32}/)?.[0]; const pg = pageText(c); if (id && idList.includes(id) && pg) pages[id] = pg; }
  return { ok: true, pages };
}
// One confirmed write. The prompt says exactly what to write, then reads the page back so the result is checked.
export async function writeRun(cfg, c, run = spawnRun) {
  const p = cfg.toolPrefix, F = cfg.fields, pl = c.payload;
  let allow, ask;
  if (c.kind === "tag") { allow = ["fetch", "update-page"]; ask = `Use ${p}update-page on page ${pl.row.id} to set its relation property "${F.release}" to exactly this one page: ${pl.release.url}. Change no other property and no content. Then call ${p}fetch on ${pl.row.id}.`; }
  else if (c.kind === "link") { allow = ["fetch", "update-page"]; ask = `Use ${p}update-page on page ${pl.request.id} to add one new paragraph at the very end of its content: "GitHub issue: ${pl.issue.url}". Change nothing else. Then call ${p}fetch on ${pl.request.id}.`; }
  else if (c.kind === "new") { allow = ["fetch", "create-pages"]; ask = `Use ${p}create-pages once to add one page to the data source ${c.target} with the properties ${JSON.stringify({ [F.topic]: pl.request.topic, [F.type]: pl.request.type, [F.assignee]: pl.request.assignee ? [`user://${pl.request.assignee}`] : [] })} and the content "GitHub issue: ${pl.issue.url}". Create nothing else. Then call ${p}fetch on the new page.`; }
  else return { ok: false, why: "unknown kind" };
  await toolList(cfg, run);
  const r = await run(cfg, runArgs(cfg, allow), `You make one exact change in Notion for the owner, who confirmed these words: ${c.will.join(" / ")}.\n${ask}\nReply DONE.`);
  const s = parseStream(r.out), nc = notConnected(s) ?? strayCall(s, cfg, allow); if (nc) return { ok: false, why: nc };
  const back = [...s.calls].reverse().find((x) => x.name === p + "fetch" && !x.error);
  const page = back ? pageText(back) : null, raw = back?.text ?? "";
  if (c.kind === "tag") return raw.includes(pl.release.id) || raw.includes(pl.release.url) ? { ok: true, note: `Release set to ${pl.release.name}.` } : { ok: false, why: "the row did not show the new release when read back" };
  if (c.kind === "link") return page && page.text.includes(pl.issue.url) ? { ok: true, note: "Link added." } : { ok: false, why: "the page did not show the link when read back" };
  const url = (raw.match(/https:\/\/[\w.]*notion\.(?:so|com)\/[^\s"<>)]*[0-9a-f]{32}/i) ?? [])[0];
  return page && !page.gone && page.text.includes(pl.issue.url) && url ? { ok: true, url, note: "Request added." } : { ok: false, why: "the new request could not be read back" };
}
