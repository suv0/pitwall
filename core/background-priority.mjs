import { execFile } from "node:child_process";
import { getPriority, setPriority, constants } from "node:os";

export const PRIO = { idle: constants.priority.PRIORITY_LOW, aboveNormal: constants.priority.PRIORITY_ABOVE_NORMAL };
const SYSTEM = /^(system|idle|registry|smss|csrss|wininit|winlogon|services|lsass|svchost|dwm|explorer|memory compression|init|systemd|launchd|kernel_task)(\.exe)?$/i;
const norm = (c) => String(c ?? "").toLowerCase().replace(/\//g, "\\").replace(/\s+/g, " ");

export function listOf(value) {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\/,;]/) : [];
  return raw.map((s) => String(s).trim()).filter((s) => s.length >= 3);
}
export const matches = (cmd, list) => { const c = norm(cmd); return list.some((w) => c.includes(norm(w).trim())); };

export function lowerPlan(procs, words, prioOf, selfPid = process.pid) {
  const list = listOf(words);
  if (!list.length) return [];
  const kids = new Map();
  for (const p of procs) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
  const walk = (p, set) => { if (set.has(p.pid)) return; set.add(p.pid); for (const k of kids.get(p.pid) ?? []) if (k.startMs >= p.startMs) walk(k, set); };
  const own = new Set(), heavy = new Set();
  const me = procs.find((p) => p.pid === selfPid);
  if (me) walk(me, own);
  for (const p of procs) if (!own.has(p.pid) && matches(p.cmd, list)) walk(p, heavy);
  const plan = [];
  for (const p of procs) {
    if (!heavy.has(p.pid) || own.has(p.pid) || p.pid === selfPid || p.pid <= 4 || SYSTEM.test(String(p.name ?? ""))) continue;
    const now = prioOf(p.pid);
    if (now != null && now < PRIO.idle) plan.push({ pid: p.pid, name: p.name, from: now, to: PRIO.idle });
  }
  return plan;
}

const WIN_PS = "$ErrorActionPreference='SilentlyContinue'; @(Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { [pscustomobject]@{ p=[int]$_.ProcessId; pp=[int]$_.ParentProcessId; n=$_.Name; c=$_.CommandLine; s=([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } } }) | ConvertTo-Json -Compress";
export function parsePs(text, now = Date.now()) {
  return String(text).split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s?(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], startMs: now - +m[3] * 1000, name: m[4].split("/").pop(), cmd: `${m[4]} ${m[5]}`.trim() }));
}
export function listProcs(timeout = 60_000) {
  return new Promise((resolve) => {
    const win = process.platform === "win32";
    const [cmd, args] = win ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_PS]] : ["ps", ["-eo", "pid=,ppid=,etimes=,comm=,args="]];
    execFile(cmd, args, { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 50_000_000 }, (err, out) => {
      if (err) return resolve([]);
      if (!win) return resolve(parsePs(out));
      try { const d = JSON.parse(out); resolve((Array.isArray(d) ? d : [d]).map((x) => ({ pid: x.p, ppid: x.pp, name: x.n, cmd: x.c, startMs: x.s }))); } catch { resolve([]); }
    });
  });
}

const prioOf = (pid) => { try { return getPriority(pid); } catch { return null; } };
export async function lowerPass(words, { list = listProcs, get = prioOf, set = setPriority } = {}) {
  if (!listOf(words).length) return [];
  const done = [];
  for (const c of lowerPlan(await list(), words, get)) {
    try { set(c.pid, c.to); done.push({ ...c, ok: true }); } catch (e) { done.push({ ...c, ok: false, error: String(e.code ?? e.message) }); }
  }
  return done;
}
export function raiseSelf(pid = 0, set = setPriority) { try { set(pid, PRIO.aboveNormal); return true; } catch { return false; } }
export function normalSelf(pid = 0, set = setPriority) { try { set(pid, constants.priority.PRIORITY_NORMAL); return true; } catch { return false; } }
