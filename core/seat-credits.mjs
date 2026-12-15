// Seat credits: a seat paid by time that still has a credit allowance (a monthly token plan: "100,000 credits until the
// reset"). Most such plans have no usage API a key can read, so Pitwall estimates the credits from the token counts its
// own jobs already log, converted with the per-token rates the provider's console shows, and lets you correct the
// estimate by typing the number the console shows. Config, inside the provider's "seat":
//   "credits": {
//     "total": 100000,                         credits per cycle
//     "resetAt": "2027-03-01T09:00:00Z",       when the credits reset (the console's "Credits reset time")
//     "cycleStart": "2027-02-01T09:00:00Z"     optional; default one calendar month before resetAt
//     "stateFile": "/path/seat-credits.json",  where the typed console reading and the scan cache are kept
//     "factors": { "<model>": { "input": 0.0011, "cacheRead": 0.00005, "cacheWrite": 0.0014, "output": 0.0033 } },
//     "sources": [ { "type": "claude-transcripts", "dir": "~/.claude-seat/projects" },
//                  { "type": "codex-sessions", "dir": "~/.codex/sessions" },
//                  { "type": "jsonl", "file": "/path/usage.jsonl" } ]
//   }
// A claude-kind seat with no sources reads its own configDir's transcripts. Token types with no factor are not guessed:
// they are counted apart and shown as "not priced".
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const DAY = 864e5, HOUR = 36e5;
const TYPES = ['input', 'cacheRead', 'cacheWrite', 'output'];
const num = (x) => (Number.isFinite(x) && x >= 0 ? x : 0);
const time = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

export function validCredits(c) {
  if (c === undefined) return true;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  if (Object.keys(c).some((k) => !['total', 'resetAt', 'cycleStart', 'stateFile', 'factors', 'sources'].includes(k))) return false;
  if (!(Number.isFinite(c.total) && c.total > 0)) return false;
  if (typeof c.resetAt !== 'string' || time(c.resetAt) == null) return false;
  if (c.cycleStart !== undefined && (typeof c.cycleStart !== 'string' || time(c.cycleStart) == null)) return false;
  if (typeof c.stateFile !== 'string' || !c.stateFile.trim() || c.stateFile.includes('\0')) return false;
  if (!c.factors || typeof c.factors !== 'object' || Array.isArray(c.factors)) return false;
  for (const f of Object.values(c.factors)) {
    if (!f || typeof f !== 'object' || Object.keys(f).some((k) => !TYPES.includes(k) || !(Number.isFinite(f[k]) && f[k] >= 0))) return false;
  }
  if (c.sources !== undefined) {
    if (!Array.isArray(c.sources)) return false;
    for (const s of c.sources) {
      if (!s || !['claude-transcripts', 'codex-sessions', 'jsonl'].includes(s.type)) return false;
      if (s.type === 'jsonl' ? typeof s.file !== 'string' : typeof s.dir !== 'string') return false;
    }
  }
  return true;
}

// The cycle the clock is in: [start, reset). A reset in the past rolls forward a month at a time (a renewed plan).
export function cycleOf(c, now = Date.now()) {
  let reset = time(c.resetAt);
  const monthBack = (t) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() - 1); return d.getTime(); };
  const monthOn = (t) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + 1); return d.getTime(); };
  let start = c.cycleStart && time(c.cycleStart) < reset ? time(c.cycleStart) : monthBack(reset);
  let rolled = false;
  while (reset <= now) { start = reset; reset = monthOn(reset); rolled = true; }
  return { start, reset, rolled };
}

// ---- token collection: hour buckets per model, cached per file by size and modified time ----
function* walk(dir, depth = 0) {
  let list = []; try { list = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of list) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth < 6) yield* walk(p, depth + 1);
    else if (e.isFile() && p.endsWith('.jsonl')) yield p;
  }
}
const add = (hours, t, model, v) => {
  const h = new Date(Math.floor(t / HOUR) * HOUR).toISOString();
  const m = ((hours[h] ??= {})[model] ??= [0, 0, 0, 0]);
  for (let i = 0; i < 4; i++) m[i] += num(v[i]);
};
// Claude Code transcripts: one assistant message can be written several times (one line per content block): count each id once.
function readClaude(text) {
  const hours = {}, seen = new Set();
  for (const l of text.split('\n')) {
    if (!l.includes('"usage"')) continue;
    let j; try { j = JSON.parse(l); } catch { continue; }
    const m = j.message, u = m?.usage, t = time(j.timestamp);
    if (!u || !m.model || t == null || m.model === '<synthetic>') continue;
    const id = `${m.id ?? ''}|${j.requestId ?? ''}`;
    if (id !== '|' && seen.has(id)) continue; seen.add(id);
    add(hours, t, m.model, [u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens, u.output_tokens]);
  }
  return hours;
}
// Codex sessions: running totals per token_count event; the difference between events is what each turn used.
function readCodex(text, models) {
  const hours = {};
  if (!models.some((m) => text.includes(`"model":"${m}"`))) return hours;
  let model = null, prev = [0, 0, 0];
  for (const l of text.split('\n')) {
    if (l.includes('"turn_context"') || l.includes('"session_meta"')) { const m = /"model":"([^"]+)"/.exec(l); if (m) model = m[1]; }
    if (!l.includes('"token_count"')) continue;
    let j; try { j = JSON.parse(l); } catch { continue; }
    const u = j.payload?.info?.total_token_usage, t = time(j.timestamp);
    if (!u || t == null) continue;
    const cur = [num(u.input_tokens) - num(u.cached_input_tokens), num(u.cached_input_tokens), num(u.output_tokens)];
    const d = cur.map((x, i) => Math.max(0, x - prev[i])); prev = cur;
    if (model && models.includes(model)) add(hours, t, model, [d[0], d[1], 0, d[2]]);
  }
  return hours;
}
// A plain ledger any brain can append to: {"at": ISO, "model": "...", "input": n, "cacheRead": n, "cacheWrite": n, "output": n}
function readLedger(text) {
  const hours = {};
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    let j; try { j = JSON.parse(l); } catch { continue; }
    const t = time(j.at); if (t == null || typeof j.model !== 'string') continue;
    add(hours, t, j.model, TYPES.map((k) => j[k]));
  }
  return hours;
}

const readState = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return {}; } };
const writeState = (f, s) => { try { const tmp = `${f}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(s)); renameSync(tmp, f); } catch {} };
// The scan cache and the typed reading share the file: a scan keeps whatever reading is on disk when it writes, so a scan
// that began before a Save never writes the old reading back.
const writeCache = (f, s) => { const now = readState(f); writeState(f, { ...s, reading: now.reading ?? s.reading, price: now.price ?? s.price }); };

// Collects every source's hour buckets since `since`, reusing the cache for files that did not change.
export function collect(c, { since, sources, models, state }) {
  const cache = state.files ?? {}, next = {}, hours = {};
  const merge = (h) => { for (const [k, ms] of Object.entries(h)) if (time(k) >= since - HOUR) for (const [m, v] of Object.entries(ms)) { const r = ((hours[k] ??= {})[m] ??= [0, 0, 0, 0]); for (let i = 0; i < 4; i++) r[i] += v[i]; } };
  for (const s of sources) {
    const files = s.type === 'jsonl' ? [s.file] : [...walk(s.dir)];
    for (const f of files) {
      let st; try { st = statSync(f); } catch { continue; }
      if (st.mtimeMs < since) continue;
      const key = `${s.type}|${f}`, was = cache[key];
      let h = was && was.size === st.size && was.mtime === st.mtimeMs ? was.hours : null;
      if (!h) {
        let text = ''; try { text = readFileSync(f, 'utf8'); } catch { continue; }
        h = s.type === 'claude-transcripts' ? readClaude(text) : s.type === 'codex-sessions' ? readCodex(text, models) : readLedger(text);
      }
      next[key] = { size: st.size, mtime: st.mtimeMs, hours: h };
      merge(h);
    }
  }
  state.files = next;
  return hours;
}

// Credits in [from, to) from hour buckets; tokens on models or types with no factor are counted as not priced.
export function creditsIn(hours, factors, from, to) {
  let credits = 0, unpriced = 0;
  for (const [h, ms] of Object.entries(hours)) {
    const t = time(h); if (t < from - HOUR + 1 || t >= to) continue;
    // A partly covered hour counts by the share of it inside the window.
    const share = Math.max(0, Math.min(t + HOUR, to) - Math.max(t, from)) / HOUR;
    if (share <= 0) continue;
    for (const [m, v] of Object.entries(ms)) {
      const f = factors[m];
      TYPES.forEach((k, i) => { if (!v[i]) return; if (f && Number.isFinite(f[k])) credits += v[i] * f[k] * share; else unpriced += v[i] * share; });
    }
  }
  return { credits, unpriced: Math.round(unpriced) };
}

// The panel's view of a seat's credits. A typed console reading (state.reading) is the truth at its time; the estimate
// only carries it forward, scaled by how far the estimate fell short of the console over the same stretch.
export function seatCredits(c, { now = Date.now(), configDir = null, kind = null, models = [] } = {}) {
  const { start, reset, rolled } = cycleOf(c, now);
  const state = readState(c.stateFile);
  const sources = c.sources?.length ? c.sources : kind === 'claude' && configDir ? [{ type: 'claude-transcripts', dir: join(configDir, 'projects') }] : [];
  const hours = collect(c, { since: start, sources, models: [...new Set([...models, ...Object.keys(c.factors)])], state });
  writeCache(c.stateFile, state);
  const est = (a, b) => creditsIn(hours, c.factors, a, b);
  const r = state.reading && time(state.reading.at) >= start && time(state.reading.at) <= now && Number.isFinite(state.reading.remaining) ? state.reading : null;
  let calib = 1, remaining, source = 'estimate';
  if (r) {
    const before = est(start, time(r.at)).credits, realUsed = c.total - r.remaining;
    // Only trust the ratio once there is enough to compare; keep it in a sane band so one odd reading can't run away.
    if (before > c.total * 0.005 && realUsed > 0) calib = Math.min(3, Math.max(0.5, realUsed / before));
    remaining = r.remaining - est(time(r.at), now).credits * calib;
    source = 'corrected';
  } else remaining = c.total - est(start, now).credits;
  remaining = Math.max(0, remaining);
  const used = c.total - remaining;
  // Burn: the last 7 days, or the whole cycle so far when it is younger; under 6 hours of history is too little to say.
  const span = Math.min(7 * DAY, now - start), enough = span >= 6 * HOUR;
  const burnPerDay = enough ? (est(now - span, now).credits * calib) / (span / DAY) : null;
  const runOutAt = burnPerDay > 0 ? now + (remaining / burnPerDay) * DAY : null;
  const all = est(start, now);
  // The seat price (typed once, state.price) turns credits into money: what one credit costs on this plan.
  const price = Number.isFinite(state.price?.usd) && state.price.usd > 0 ? state.price : null, usdPerCredit = price ? price.usd / c.total : null;
  return {
    price: price ? { usd: price.usd, at: price.at } : null, usdPerCredit, usedUsd: usdPerCredit == null ? null : Math.round(used * usdPerCredit * 100) / 100,
    total: c.total, remaining: Math.round(remaining * 100) / 100, used: Math.round(used * 100) / 100,
    usedPct: Math.round((used / c.total) * 1000) / 10, source, calib: Math.round(calib * 100) / 100,
    reading: r ? { at: r.at, remaining: r.remaining } : null,
    cycleStart: new Date(start).toISOString(), resetAt: new Date(reset).toISOString(), rolled,
    daysToReset: Math.max(0, Math.round(((reset - now) / DAY) * 10) / 10),
    burnPerDay: burnPerDay == null ? null : Math.round(burnPerDay), basisHours: Math.round(span / HOUR),
    runOutAt: runOutAt == null ? null : new Date(runOutAt).toISOString(),
    lastsToReset: runOutAt == null ? null : runOutAt >= reset,
    unpricedTokens: all.unpriced, sourcesFound: sources.filter((s) => existsSync(s.type === 'jsonl' ? s.file : s.dir)).length, sources: sources.length,
  };
}

// Saves the number the provider's console shows now (the panel's "Set from console").
export function saveReading(c, remaining, now = Date.now()) {
  const v = Number(String(remaining).replace(/[, ]/g, ''));
  if (!Number.isFinite(v) || v < 0 || v > c.total) return { ok: false, output: `Type the console's remaining credits, a number from 0 to ${c.total}.` };
  const s = readState(c.stateFile);
  s.reading = { at: new Date(now).toISOString(), remaining: v };
  writeState(c.stateFile, s);
  return { ok: true, output: `Saved: ${v.toLocaleString('en-US')} credits left at ${s.reading.at}. The estimate now starts from this number.` };
}

// Saves what the seat costs for one cycle, in US dollars (the panel's "Seat price"), so credits read as money.
export function savePrice(c, usd, now = Date.now()) {
  const v = Number(String(usd).replace(/[$, ]/g, ''));
  if (!Number.isFinite(v) || v <= 0 || v > 100000) return { ok: false, output: 'Type the seat price for one cycle in US dollars, e.g. 200.' };
  const s = readState(c.stateFile);
  s.price = { at: new Date(now).toISOString(), usd: v };
  writeState(c.stateFile, s);
  return { ok: true, output: `Saved: the seat costs $${v.toLocaleString('en-US')} a cycle, so one credit is $${(v / c.total).toPrecision(2)}.` };
}
