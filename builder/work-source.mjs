// The owner's Notion requests for the builder's setting "Where new builds come from" (rules: core/work-source.mjs). It reads the
// requests table by plain HTTP with the connection of "Notion in step" (the panel's config.json, notion.sync) and keeps a copy in
// <dataDir>/work-source.json, so a builder check never waits for Notion. Read only: nothing here writes to Notion or GitHub.
//   node builder/work-source.mjs refresh [--config <file>]
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, readJson, writeJsonAtomic } from "./common.mjs";
import { dataDir } from "../core/config.mjs";
import { settings } from "../core/notion-sync.mjs";
import { notionApi, readToken } from "../core/notion-api.mjs";

const EVERY_MS = 10 * 60_000, OLD_MS = 2 * 864e5, fileOf = (cfg) => join(cfg.dataDir, "work-source.json");
const notion = (env) => { try { return settings(JSON.parse(readFileSync(join(env.PITWALL_DATA || dataDir(), "config.json"), "utf8"))); } catch { return settings({}); } };
// What the connection lacks, as words for Settings; null when the requests can be read.
export function gapOf(env = process.env) {
  const s = notion(env), no = [!s.dataSource && "dataSource", !s.me.notion && "owner.notionUser", !s.fields.release && "fields.release", !readToken(s, env) && "a token"].filter(Boolean);
  return no.length ? `the Notion connection in the local config file first (notion.sync: ${no.join(", ")})` : null;
}
// The copy a check uses. One that is older than 2 days is not used: read is false, and only what the owner put first starts.
export function workNow(cfg, nowMs = Date.now()) {
  const c = readJson(fileOf(cfg), {}), read = Array.isArray(c.rows) && nowMs - Date.parse(c.at) < OLD_MS;
  return { read, rows: read ? c.rows : [], words: c.words, error: c.error ?? null, due: !(nowMs - Date.parse(c.triedAt) < EVERY_MS) };
}
export async function refresh(cfg, { env = process.env, fetch } = {}) {
  const old = readJson(fileOf(cfg), {}), triedAt = new Date().toISOString(), keep = (error) => { const c = { ...old, triedAt, error }; writeJsonAtomic(fileOf(cfg), c); return c; };
  const gap = gapOf(env); if (gap) return keep(`needs ${gap}`);
  const s = notion(env);
  try {
    const rows = (await notionApi(s, { token: readToken(s, env), fetch }).rows()).filter((r) => !r.gone && ((s.fields.owner ? r.owners : r.assignees) ?? []).includes(s.me.notion))
      .map((r) => ({ id: r.id, ref: r.ref, keys: [...new Set([...r.issueKeys, ...r.refs.filter((x) => x.kind === "issue").map((x) => x.key)])], day: r.release }));
    const c = { at: triedAt, triedAt, error: null, words: s.requestLine, rows }; writeJsonAtomic(fileOf(cfg), c); return c;
  } catch (e) { return keep(String(e.message).slice(0, 200)); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== "refresh") { console.log("Usage: node builder/work-source.mjs refresh [--config <file>]"); process.exit(1); }
  const c = await refresh(loadConfig());
  console.log(c.error ? `not read: ${c.error}` : `read ${c.rows.length} of your requests, ${c.rows.filter((r) => r.day).length} with a release day`);
  if (c.error) process.exitCode = 1;
}
