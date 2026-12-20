import net from "node:net";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export const MAX_EXCUSED = 3, HEAL_CAP_MS = 30 * 60_000;
export const GAP_MS = 45_000, MIN_CONTAINERS = 3, MAX_TARGETS = 6, PROBE_MS = 5_000, GRACE_MS = 5 * 60_000;
export const RESTART_ARGS = Object.freeze(["desktop", "restart", "--timeout", "900"]);
export const PORT_FAIL_RE = /ECONNRESET|ECONNREFUSED|Connection (?:was )?reset|connection refused|exit(?: code)? 56|port proxy|socket hang up|ERR_CONNECTION_(?:RESET|REFUSED)|Empty reply from server|Recv failure/i;
const FAIL = new Set(["reset", "refused", "timeout"]);

export const stateFile = () => process.env.PITWALL_DOCKER_PORTS_FILE || join(homedir(), ".claude", "control-panel", "docker-ports.json");

export function settings(cfg = {}) {
  const d = cfg.dockerPorts ?? {};
  const per = Number(d.maxPerHour);
  return { on: d.on === true, heal: d.heal !== false, maxPerHour: Number.isFinite(per) && per >= 1 ? Math.min(Math.floor(per), 6) : 2 };
}

export function parseBindings(text) {
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const [name, status, ports] = line.split("|");
    if (!name || !ports) continue;
    const seen = new Set();
    for (const m of ports.matchAll(/(?:(\d+\.\d+\.\d+\.\d+)|\[([^\]]+)\]):(\d+)(?:-\d+)?->/g)) {
      if (m[2] === "::") continue;
      const host = m[1] === "0.0.0.0" ? "127.0.0.1" : (m[1] ?? m[2]);
      const key = `${host}:${m[3]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, status: status ?? "", host, port: Number(m[3]), key });
    }
  }
  return out;
}

export const eligible = (status) => /^Up /.test(status) && !/^Up (Less than a second|\d+ seconds?|About a minute)/.test(status) && !/health: starting|unhealthy|Paused|Restarting/i.test(status);

export function pickTargets(bindings, known = {}, max = MAX_TARGETS) {
  const byName = new Map();
  for (const b of bindings.filter((x) => eligible(x.status)).sort((a, c) => (known[c.key] ?? 0) - (known[a.key] ?? 0))) if (!byName.has(b.name)) byName.set(b.name, b);
  const first = [...byName.values()];
  return [...first.filter((b) => known[b.key]), ...first.filter((b) => !known[b.key])].slice(0, max);
}

export function judgePass(results) {
  const answered = results.filter((r) => r.outcome === "data" || r.outcome === "closed");
  const failed = results.filter((r) => FAIL.has(r.outcome));
  const containers = new Set(failed.map((r) => r.name)).size;
  if (answered.length) return { verdict: "ok", hard: false, containers, failed: failed.length, answered: answered.length };
  if (failed.length && failed.length === results.length && containers >= MIN_CONTAINERS)
    return { verdict: "fail", hard: failed.some((r) => r.outcome !== "timeout"), containers, failed: failed.length, answered: 0 };
  return { verdict: "unknown", hard: false, containers, failed: failed.length, answered: 0 };
}

export function decide(st0, ctx) {
  const st = { status: "ok", fails: 0, hardSeen: false, firstFailAt: null, lastFailAt: null, since: null, episodes: [], ...st0 };
  st.episodes = [...(st.episodes ?? [])];
  const { now } = ctx;
  if (!ctx.engineUp || ctx.healRunning || (ctx.grace && ctx.pass?.verdict !== "ok")) return { st, action: "wait" };
  st.lastPassAt = now;
  const v = ctx.pass?.verdict;
  if (v === "ok") {
    const was = st.status === "broken";
    if (was) { const open = st.episodes.at(-1); if (open && open.to == null) open.to = now; st.healedAt = now; }
    Object.assign(st, { status: "ok", fails: 0, hardSeen: false, firstFailAt: null, lastFailAt: null, since: null });
    return { st, action: was ? "healed" : "none" };
  }
  if (v !== "fail") return { st, action: "none" };
  if (st.lastFailAt != null && now - st.lastFailAt < GAP_MS) return { st, action: "none" };
  st.fails += 1; st.lastFailAt = now; st.firstFailAt ??= now; st.hardSeen ||= !!ctx.pass.hard;
  if (!((st.fails >= 2 && st.hardSeen) || st.fails >= 4)) return { st, action: "none" };
  if (st.status !== "broken") { st.status = "broken"; st.since = st.firstFailAt; st.episodes.push({ from: st.firstFailAt, to: null }); st.episodes = st.episodes.slice(-20); }
  if (!ctx.on) return { st, action: "off" };
  const recent = (ctx.heals ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= ctx.maxPerHour) return { st, action: now - (ctx.cardAt ?? 0) > (ctx.realertMs ?? 6 * 3600_000) ? "card" : "capped" };
  return { st, action: "heal" };
}

export const overlaps = (episodes, from, to, openEnd = Date.now()) => (episodes ?? []).some((e) => e.from <= to && (e.to ?? openEnd) >= from);
export const healing = (s, now = Date.now()) => (s.healStartAt ?? 0) > (s.healEndAt ?? 0) && now - s.healStartAt < HEAL_CAP_MS;
export const openEnd = (s, now = Date.now()) => Math.max(s.lastFailAt ?? 0, healing(s, now) ? now : 0, s.since ?? 0);
export const isBroken = (s, now = Date.now()) => s.status === "broken" && (now - (s.lastFailAt ?? 0) < 10 * 60_000 || healing(s, now));
export function excuse(s, { startedAt, now = Date.now(), text = "", infra = false, count = 0 }) {
  return count < MAX_EXCUSED && overlaps(s.episodes, startedAt, now, openEnd(s, now)) && (infra || PORT_FAIL_RE.test(String(text)));
}

const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
export const readState = (file = stateFile()) => readJson(file, {});
export function writeState(st, file = stateFile()) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(st, null, 1));
  try { renameSync(tmp, file); } catch { try { renameSync(tmp, file); } catch { try { unlinkSync(tmp); } catch {} } }
}
export const brokenNow = (now = Date.now(), file = stateFile()) => isBroken(readState(file), now);
export const brokenDuring = (from, to = Date.now(), file = stateFile()) => { const s = readState(file); return overlaps(s.episodes, from, to, openEnd(s, to)); };

export function probe(host, port, ms = PROBE_MS) {
  return new Promise((res) => {
    let got = 0, done = false;
    const s = net.connect({ host, port });
    const end = (outcome) => { if (done) return; done = true; s.destroy(); res(outcome); };
    s.setTimeout(ms, () => end(got ? "data" : "timeout"));
    s.on("connect", () => s.write("HEAD / HTTP/1.0\r\nHost: localhost\r\n\r\n"));
    s.on("data", (b) => { got += b.length; end("data"); });
    s.on("error", (e) => end(e.code === "ECONNRESET" || e.code === "EPIPE" ? "reset" : e.code === "ECONNREFUSED" ? "refused" : e.code === "ETIMEDOUT" ? "timeout" : `error ${e.code}`));
    s.on("close", () => end(got ? "data" : "closed"));
  });
}

export const docker = (args, timeout) => new Promise((resolve) => execFile("docker", args, { timeout, windowsHide: true, encoding: "utf8", maxBuffer: 8 << 20 }, (err, stdout) => resolve({ ok: !err, out: String(stdout ?? ""), err })));

export async function runPass(known = {}, io = {}) {
  const run = io.docker ?? docker, check = io.probe ?? probe;
  const ps = await run(["ps", "--format", "{{.Names}}|{{.Status}}|{{.Ports}}"], 30_000);
  if (!ps.ok) return { pass: { verdict: "unknown", hard: false, containers: 0, failed: 0, answered: 0 }, results: [], known };
  const targets = pickTargets(parseBindings(ps.out), known);
  const results = await Promise.all(targets.map(async (t) => ({ ...t, outcome: await check(t.host, t.port) })));
  const next = { ...known }, now = Date.now();
  for (const r of results) if (r.outcome === "data") next[r.key] = now;
  for (const k of Object.keys(next)) if (now - next[k] > 7 * 86400_000) delete next[k];
  return { pass: judgePass(results), results, known: next };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let busy = false;

export async function heal({ known = {}, io = {}, log = () => {}, waitMs = 10 * 60_000, stepMs = 5_000 } = {}) {
  const run = io.docker ?? docker;
  const cli = await run(["desktop", "version"], 30_000);
  if (!cli.ok) { log("docker ports: broken, but this Docker has no `docker desktop` command; restart Docker yourself"); return { ok: false, reason: "no docker desktop", noDesktop: true }; }
  const before = (await run(["ps", "--format", "{{.Names}}"], 30_000)).out.split(/\r?\n/).filter(Boolean);
  const t0 = Date.now();
  const r = await run([...RESTART_ARGS], 16 * 60_000);
  log(`docker ports: docker desktop restart ${r.ok ? "returned" : "failed"} after ${Math.round((Date.now() - t0) / 1000)} s`);
  const w0 = Date.now();
  let gone = null;
  while (Date.now() - w0 < waitMs) {
    const up = (await run(["info", "--format", "{{.ServerVersion}}"], 15_000)).ok;
    if (up && gone == null) {
      const now = (await run(["ps", "--format", "{{.Names}}"], 30_000)).out.split(/\r?\n/).filter(Boolean);
      gone = before.filter((n) => !now.includes(n));
      if (gone.length) await run(["start", ...gone], 5 * 60_000);
    }
    if (up && (await runPass(known, io)).pass.verdict === "ok") {
      log(`docker ports: forwarded ports answer again${gone?.length ? `; started ${gone.length} container(s) that were up before` : ""}`);
      return { ok: true, started: gone ?? [] };
    }
    await sleep(stepMs);
  }
  log("docker ports: still broken after the restart");
  return { ok: false, reason: "still broken" };
}

export async function tick(cfg, { io = {}, log = () => {}, now = Date.now(), file = stateFile() } = {}) {
  const s = settings(cfg);
  if (!s.on) return { action: "disabled" };
  if (busy) return { action: "wait" };
  const prev = readState(file);
  const engineUp = (await (io.docker ?? docker)(["info", "--format", "{{.ServerVersion}}"], 20_000)).ok;
  const r = engineUp ? await runPass(prev.known ?? {}, io) : null;
  const grace = prev.status !== "broken" && now - (prev.healEndAt ?? 0) < GRACE_MS;
  const { st, action } = decide(prev, { now, engineUp, grace, healRunning: false, pass: r?.pass, on: s.heal && !prev.noDesktop, maxPerHour: s.maxPerHour, heals: prev.heals ?? [], cardAt: prev.cardAt ?? 0 });
  if (r) { st.known = r.known; st.lastPass = { at: now, ...r.pass, ports: r.results.map((x) => `${x.port} ${x.outcome}`) }; }
  if (st.status === "broken" && prev.status !== "broken") log(`docker ports: broken while the engine answers (${st.lastPass?.ports?.join(", ")})`);
  if (action === "healed") log("docker ports: forwarded ports answer again");
  if (action === "card") { st.cardAt = now; log(`docker ports: still broken after ${s.maxPerHour} restart(s) in the last hour; restart Docker yourself`); }
  if (action === "heal") { st.heals = [...(st.heals ?? []).filter((t) => now - t < 24 * 3600_000), now]; st.healStartAt = now; }
  writeState(st, file);
  if (action === "heal") {
    busy = true;
    try { const h = await heal({ known: st.known, io, log }); const after = readState(file); after.healEndAt = Math.max(Date.now(), now + 1); after.lastHeal = { at: now, ...h }; if (h.noDesktop) after.noDesktop = true; writeState(after, file); }
    finally { busy = false; }
  }
  return { action, status: st.status };
}
