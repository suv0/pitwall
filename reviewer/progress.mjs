// Real progress for a running review step, and the stall rules built on it.
//
// A step is only "alive" when it makes progress, not when it prints. Progress is a new model step (text, thinking, a
// tool call not already repeated twice), a tool result with new content, the result line, or, for providers that
// print plain text, a line not seen before. Heartbeats (tool_progress), hook pings, thinking counters, task bookkeeping
// and repeated identical lines never count, so a step that only waits or loops is stopped at its deadline instead of
// running until the hard time limit.
import { createHash } from "node:crypto";

const h = (s) => createHash("sha1").update(String(s)).digest("hex").slice(0, 16);
const short = (s, n = 70) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export function classify(line) {
  let e; try { e = JSON.parse(line); } catch { return String(line).trim() ? { progress: true, steps: [{ kind: "text", sig: `plain:${h(line)}`, what: short(line, 40) }] } : { progress: false }; }
  if (!e || typeof e !== "object") return { progress: false };
  if (e.type === "result") return { progress: true, result: true, what: "the result line" };
  if (e.type === "assistant") {
    const out = [];
    for (const c of e.message?.content ?? []) {
      if (c.type === "tool_use") out.push({ kind: "tool", id: c.id, sig: `tool:${c.name}:${h(JSON.stringify(c.input ?? {}))}`, what: `${c.name} ${short(c.input?.command ?? c.input?.file_path ?? "")}`.trim() });
      else if (c.type === "text" && String(c.text ?? "").trim()) out.push({ kind: "text", sig: `text:${h(c.text)}`, what: "wrote text" });
      else if (c.type === "thinking" && String(c.thinking ?? "").trim()) out.push({ kind: "think", sig: `think:${h(c.thinking)}`, what: "thought" });
    }
    return { progress: out.length > 0, steps: out };
  }
  if (e.type === "user") {
    const out = [];
    for (const c of e.message?.content ?? []) if (c.type === "tool_result") out.push({ kind: "res", id: c.tool_use_id, body: h(JSON.stringify(c.content ?? "")) });
    return { progress: out.length > 0, steps: out };
  }
  return { progress: false };
}

export function tracker({ now = () => Date.now() } = {}) {
  const st = { startedAt: now(), lastProgress: null, lastWhat: null, steps: 0 };
  const sigCount = new Map(), toolSig = new Map(), seen = new Set();
  const mark = (what) => { st.lastProgress = now(); st.lastWhat = what; st.steps++; };
  let partial = "";
  function feedLine(line) {
    const c = classify(line);
    if (!c.progress) return false;
    if (c.result) { mark(c.what); return true; }
    let moved = false;
    for (const s of c.steps) {
      if (s.kind === "res") { const k = `${toolSig.get(s.id) ?? s.id}:${s.body}`; if (seen.has(k)) continue; seen.add(k); mark("a tool result"); moved = true; continue; }
      const n = (sigCount.get(s.sig) ?? 0) + 1; sigCount.set(s.sig, n);
      if (s.id) toolSig.set(s.id, s.sig);
      if (n > 2) continue;
      mark(s.what); moved = true;
    }
    return moved;
  }
  // Raw output chunks; lines may be split across chunks.
  function feed(chunk) { const parts = (partial + chunk).split("\n"); partial = parts.pop(); let moved = false; for (const l of parts) if (l.trim() && feedLine(l)) moved = true; return moved; }
  const idleMs = () => now() - (st.lastProgress ?? st.startedAt);
  return { feed, feedLine, idleMs, st };
}

// The run's own error lines (result line, API retry notices, plain stderr), never tool output.
const FAULT = /API Error:? ?(5\d\d|529|Overloaded|Connection|Request timed out)|overloaded_error|"api_error"|ECONNRESET|socket hang up|fetch failed|Connection error|Internal server error|Service Unavailable|Bad Gateway/i;
export function providerFault(text) {
  for (const l of String(text ?? "").split("\n").slice(-300).reverse()) {
    if (!l.trim()) continue;
    let e = null; try { e = JSON.parse(l); } catch {}
    if (!e) { const m = FAULT.exec(l); if (m) return m[0]; continue; }
    if (e.type === "result" && e.is_error) { const m = FAULT.exec(String(e.result ?? e.error ?? e.subtype ?? "")); if (m) return m[0]; }
  }
  return null;
}
