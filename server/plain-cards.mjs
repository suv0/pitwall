// Every question the panel shows gets one plain view (core/plain.mjs): the brain's cards, the held-issue briefs and the
// decisions on PRs in other repositories. A card that is not in plain words yet is shown as it is, with a line that says
// so, and is said again by a small model when it is first in Needs you or when you open it. One at a time, a daily limit,
// and the answer is kept under the card's own hash, so the same card is never paid for twice. The page sends only a hash.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadRouteConfig } from "../core/config.mjs";
import { hashOf, sourceOfBrief, sourceOfCard, sourceOfPick, viewOf } from "../core/plain.mjs";

const WORKER = fileURLToPath(new URL("../core/plain-rewrite.mjs", import.meta.url)), KEEP = 400, HASH = /^[0-9a-f]{16}$/;
const WAIT = { room: 20 * 60_000, bad: 60 * 60_000 };
export const settings = (cfg) => { const c = cfg?.plainCards ?? {}; return { on: c.rewrite !== false, command: Array.isArray(c.command) ? c.command.map(String) : [], maxPerDay: Math.max(1, Number(c.maxPerDay) || 40) }; };
const ON_IT = { auto: "Nothing to decide. Pitwall is on it. You may ignore this.", waiting: "Nothing to decide. Someone else acts first. You may ignore this.", info: "Nothing to decide. This is only news. You may ignore this." };
const day = (t) => new Date(t).toISOString().slice(0, 10);

const sideOf = (repo) => (/docs|specs/i.test(repo) ? "docs" : /infra/i.test(repo) ? "infra" : null);
// The titles the state already has, so a bare number can get its words: "pr 12" -> "Menu: the new icons".
export function namesOf(state) {
  const out = {}, put = (kind, n, title) => { if (n && title) out[`${kind} ${n}`] ??= String(title).slice(0, 120); };
  // Another repository's number is never taken for the main one's: it counts only as the docs or the infra repository.
  const main = state.issuePriority?.repo, kind = (repo, k) => (!repo || repo === main ? k : sideOf(repo));
  const add = (repo, k, x) => { const at = kind(repo, k); if (at) put(at, x.n, x.title); };
  for (const p of state.prs ?? []) add(p.repo, "pr", p);
  for (const p of state.projects ?? []) for (const [k, l] of [["pr", p.prs], ["issue", p.assigned]]) for (const x of l ?? []) add(p.repo, k, x);
  for (const i of state.issuePriority?.items ?? []) add(i.repo, "issue", i);
  for (const s of state.builderDetail?.skipped ?? []) put("issue", s.issue, s.title);
  return out;
}
const LINK = /github\.com\/([^/\s]+\/([^/\s]+))\/(pull|issues)\/(\d+)/;
function aboutOf(card, names, main) {
  const m = LINK.exec([card.link, ...(card.actions ?? []).map((a) => a?.url)].filter(Boolean).join(" "));
  if (!m) return null;
  const pr = m[3] === "pull", other = main && m[1] !== main, repo = other || !main ? sideOf(m[2]) : null;
  const own = /^(?:Issue|Specs|Docs) \d+(?: \([^)]*\))?:\s*(.+)$/.exec(String(card.text ?? ""))?.[1];
  return { label: `${repo ? `${repo} ` : ""}${pr ? "PR" : "issue"} ${m[4]}`, url: m[0].replace(/^/, "https://"), title: own ?? (other && !repo ? null : names[`${repo ?? (pr ? "pr" : "issue")} ${m[4]}`]) ?? null };
}

export function makePlainCards({ cfg = {}, dataDir, demo = false, demoAnswers = {}, onDone = () => {}, log = () => {}, exec = execFile, providers = () => { try { return loadRouteConfig().providers?.length > 0; } catch { return false; } }, now = Date.now } = {}) {
  const dir = join(dataDir, "plain-cards"), file = (h) => join(dir, `${h}.json`), kept = new Map(), seen = new Map(), queue = [];
  let running = null, names = {}, day0 = null, used = 0;
  const read = (h) => { if (kept.has(h)) return kept.get(h); let v = null; if (!demo) try { v = JSON.parse(readFileSync(file(h), "utf8")); } catch {} kept.set(h, v); return v; };
  const canRun = () => demo || (settings(cfg).on && (settings(cfg).command.length > 0 || providers()));
  function count(add = 0) {
    const f = join(dir, "day.json"), d = day(now());
    if (day0 !== d) { day0 = d; used = 0; if (!demo) try { const j = JSON.parse(readFileSync(f, "utf8")); if (j.day === d) used = Number(j.used) || 0; } catch {} }
    if (add) { used += add; if (!demo) try { writeFileSync(f, JSON.stringify({ day: d, used })); } catch {} }
    return used;
  }
  // Why a card is not said again now, or null when it may be.
  function held(h, asked = false) {
    const k = read(h);
    if (!canRun()) return settings(cfg).on ? "none" : "off";
    if (k?.ok === false && now() - Date.parse(k.at) < WAIT[k.room === false ? "room" : "bad"] && !(asked && k.room !== false)) return k.room === false ? "room" : "failed";
    return count() >= settings(cfg).maxPerDay ? "limit" : null;
  }
  const stateOf = (h) => (running === h ? "running" : queue.includes(h) ? "queued" : held(h) ?? "can");
  // The panel reads the brain every 10 seconds and most cards stay the same, so a card is worked out again only when it,
  // its kept rewrite or a title changed.
  let memo = new Map(), fresh = new Map(), sig = "";
  function view(input, sourceOf, extra = {}) {
    const key = JSON.stringify(input) + sig; let m = memo.get(key) ?? fresh.get(key);
    if (!m || m.kept !== read(m.v.hash)) { const source = sourceOf(input), k = read(hashOf(source)); m = { source, kept: k, v: viewOf(source, { ...extra, saved: k?.ok ? k.plain : null, names }) }; }
    fresh.set(key, m); seen.set(m.v.hash, m.source);
    return m.v.ok ? m.v : { ...m.v, rewrite: stateOf(m.v.hash) };
  }
  const safe = (o, make) => { try { return { ...o, plainView: make() }; } catch (e) { log(`plain card: ${e.message}`); return o; } };
  // New objects only: some of these rows are kept by the code that made them.
  function attach(state) {
    names = namesOf(state); sig = createHash("sha1").update(JSON.stringify(names)).digest("hex"); seen.clear(); memo = fresh; fresh = new Map();
    const card = (c) => safe(c, () => ({ ...view(c, sourceOfCard, { writer: c.plain, nothing: ON_IT[c.owner] ?? null }), about: aboutOf(c, names, state.issuePriority?.repo) }));
    const out = { ...state, needsYou: (state.needsYou ?? []).map(card), headsUp: (state.headsUp ?? []).map(card) };
    if (Array.isArray(state.builderDetail?.skipped)) out.builderDetail = { ...state.builderDetail, skipped: state.builderDetail.skipped.map((s) => (s?.decision?.options?.length > 1 ? { ...s, decision: safe(s.decision, () => view(s.decision, sourceOfBrief, { writer: s.decision.plain })) } : s)) };
    if (Array.isArray(state.projects)) out.projects = state.projects.map((p) => (!p?.moves ? p : { ...p, moves: Object.fromEntries(Object.entries(p.moves).map(([n, m]) => [n, m?.cards?.length ? { ...m, cards: m.cards.map((c) => (c.status === "open" && c.options?.length ? safe(c, () => view(c, sourceOfPick, { writer: c.plain })) : c)) } : m])) }));
    const top = out.needsYou.find((c) => (c.owner ?? "you") === "you")?.plainView;
    if (top?.rewrite === "can" && !demo) { ask(top.hash, { auto: true }); top.rewrite = stateOf(top.hash); }
    return out;
  }
  function ask(hash, { auto = false } = {}) {
    if (!HASH.test(String(hash)) || !seen.has(hash)) return { ok: false, state: "gone" };
    if (read(hash)?.ok) return { ok: true, state: "done" };
    if (running === hash || queue.includes(hash)) return { ok: true, state: stateOf(hash) };
    const no = held(hash, !auto); if (no) return { ok: false, state: no };
    auto ? queue.push(hash) : queue.unshift(hash);
    queue.length = Math.min(queue.length, 5);
    next();
    return { ok: true, state: stateOf(hash) };
  }
  function done(hash, r) {
    const rec = { at: new Date(now()).toISOString(), ...r }; kept.set(hash, rec); running = null;
    if (!demo) try { writeFileSync(file(hash), JSON.stringify(rec)); prune(); } catch (e) { log(`plain card: ${e.message}`); }
    onDone(hash, rec); next();
  }
  function next() {
    if (running) return;
    const hash = queue.shift(); if (!hash) return;
    const source = seen.get(hash); if (!source) return next();
    running = hash;
    if (demo) { setTimeout(() => done(hash, demoAnswers[source.ask] ? { ok: true, plain: demoAnswers[source.ask], by: "demo" } : { ok: false, room: true, why: "demo" }), 700).unref?.(); return; }
    try {
      mkdirSync(dir, { recursive: true }); count(1);
      const job = join(dir, "job.json"), out = join(dir, "answer.json"); rmSync(out, { force: true });
      const { code, ...plainSource } = source;
      writeFileSync(job, JSON.stringify({ source: plainSource, names, command: settings(cfg).command, dataDir }));
      exec(process.execPath, [WORKER, job, out], { windowsHide: true, timeout: 12 * 60_000 }, (err) => {
        let r = null; try { r = JSON.parse(readFileSync(out, "utf8")); } catch {}
        done(hash, r ?? { ok: false, room: true, why: String(err?.message ?? "no answer").slice(0, 200) });
      });
    } catch (e) { done(hash, { ok: false, room: true, why: String(e.message).slice(0, 200) }); }
  }
  function prune() {
    const all = readdirSync(dir).filter((f) => HASH.test(f.replace(/\.json$/, ""))); if (all.length <= KEEP) return;
    for (const f of all.map((f) => [f, statSync(join(dir, f)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(KEEP)) { rmSync(join(dir, f[0]), { force: true }); kept.delete(f[0].slice(0, 16)); }
  }
  return { attach, ask, settings: () => settings(cfg), busy: () => ({ running, queue: [...queue] }) };
}
